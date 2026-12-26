#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["pymupdf==1.26.*"]
# ///
"""Save a cleaned copy of every document in a year's ledger, for the report page to offer.

    uv run scripts/accounts/fetch_invoices.py 2025 2026

Reads reports/inputs/invoice-files-YYYY.json (written by build_ledger.py),
downloads each document from Paperless (PAPERLESS_URL, PAPERLESS_TOKEN) and
writes static/reports/invoices/YYYY/<invoice_file>.

These files are public, so the originals are never saved. Addresses, email
addresses, card digits, account IDs, barcodes, links and metadata are removed from the copy
(not just covered). A document is refused if any of them is still there
afterwards, or if no address was found in it: every invoice has one, so that
means its layout is new and someone has to look at it.
"""
import concurrent.futures
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[2]

ADDRESS = [
    r"\brua\b.*",                                      # street
    r"\br/?c\.? d(?:to|ir)\b.*",                       # floor and side
    r"(?:[^\W\d]+, )?(?:[^\W\d]+,? )?\b\d{4}-\d{3}\b(?: [^\W\d]+)?",  # Portuguese postcode and town
]
PRIVATE = [
    r"<?[\w.+-]+@(?!cloudflare\.com|stripe\.com)[\w-]+(?:\.[\w-]+)+>?",
    r"(?:mastercard|visa|amex|american express)\D{0,20}(\d{4})\b",
    r"\bacct_\w+",
    r"\bdo:team:[\w-]+",
    r"\b\d{12,}\b",                                    # bank account numbers
    r"\b\d{3}\.\d{2}\.\d{6}-\d\b",                     # Banco Montepio account number
    r"(?<![-/\d])0\d{9}\b",                            # and client number (not the invoice number)
    r"\(\d{10,}[A-Z]\d+\)",                           # and the postal code bars: postcode and door
]
# The line printed under Banco Montepio's barcode, which holds the client number
BARCODE = re.compile(r"^\s*\d{3} \d{10} \d\d\b")
# Two random numbers in every PDF, new each time it is saved
FILE_ID = re.compile(rb"/ID\s*\[(?:\s*(?:<[0-9A-Fa-f]*>|\((?:\\.|[^\\)])*\))){2}\s*\]", re.S)
RULES = [(re.compile(p, re.I), i < len(ADDRESS)) for i, p in enumerate(ADDRESS + PRIVATE)]


def lines(page):
    """Each line of text with the box of every character."""
    for block in page.get_text("rawdict")["blocks"]:
        for line in block.get("lines", []):
            chars = [c for span in line["spans"] for c in span["chars"]]
            yield "".join(c["c"] for c in chars), [pymupdf.Rect(c["bbox"]) for c in chars]


def clean(data, title):
    doc = pymupdf.open(stream=data, filetype="pdf")
    addresses, barcodes = 0, []
    for page in doc:
        for text, boxes in lines(page):
            if BARCODE.search(text):
                # Everything on the line, and the bars just above it
                bars = pymupdf.Rect(boxes[0].x0 - 5, boxes[0].y0 - 6, page.rect.x1, boxes[0].y1)
                page.add_redact_annot(bars, fill=(.85, .85, .85))
                barcodes.append((page.number, bars))
            for rule, is_address in RULES:
                for m in rule.finditer(text):
                    start, end = m.span(m.lastindex or 0)
                    box = pymupdf.Rect()
                    for b in boxes[start:end]:
                        box |= b
                    # Shrunk a little so that the lines above and below stay
                    page.add_redact_annot(box + (0, box.height * .15, 0, -box.height * .15), fill=(.85, .85, .85))
                    addresses += is_address
        page.apply_redactions()
        for link in page.get_links():
            page.delete_link(link)
        for annot in list(page.annots()):
            page.delete_annot(annot)
        for field in list(page.widgets()):
            page.delete_widget(field)
    for name in doc.embfile_names():
        doc.embfile_del(name)
    if doc.xref_get_key(doc.pdf_catalog(), "AcroForm")[0] != "null":
        doc.xref_set_key(doc.pdf_catalog(), "AcroForm", "null")  # a digital signature, void once the file changes
    doc.set_metadata({"title": title})
    doc.del_xml_metadata()
    out = doc.tobytes(garbage=4, deflate=True, clean=True)

    # Read the finished file back
    again = pymupdf.open(stream=out, filetype="pdf")
    left = [rule.pattern for page in again for text, _ in lines(page) for rule, _ in RULES if rule.search(text)]
    left += ["link" for page in again if page.get_links()]
    left += ["barcode" for n, bars in barcodes if again[n].get_text(clip=bars).strip()]
    if not addresses:
        left.append("no address found")
    return out, left


def main():
    base = os.environ.get("PAPERLESS_URL", "").rstrip("/") + "/"
    token = os.environ.get("PAPERLESS_TOKEN")
    if base == "/" or not token:
        sys.exit("Set PAPERLESS_URL and PAPERLESS_TOKEN.")

    def fetch(document):
        url = urllib.parse.urljoin(base, f"api/documents/{document}/download/?original=true")
        req = urllib.request.Request(url, headers={"Authorization": f"Token {token}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()

    refused = 0
    for year in sys.argv[1:] or sys.exit(__doc__):
        files = json.loads((ROOT / f"reports/inputs/invoice-files-{year}.json").read_text())
        folder = ROOT / "static/reports/invoices" / year
        folder.mkdir(parents=True, exist_ok=True)
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            originals = list(pool.map(fetch, files.values()))
        written = 0
        for (name, document), data in zip(files.items(), originals):
            out, left = clean(data, name.removesuffix(".pdf"))
            if left:
                refused += 1
                (folder / name).unlink(missing_ok=True)
                print(f"REFUSED {name} (Paperless {document}): {', '.join(sorted(set(left)))}")
                continue
            written += 1
            # Leave a published copy alone unless something in it changed
            old = folder / name
            if not old.exists() or FILE_ID.sub(b"", old.read_bytes()) != FILE_ID.sub(b"", out):
                old.write_bytes(out)
        for old in folder.glob("*.pdf"):
            if old.name not in files:
                print(f"not in the ledger, delete it by hand: {old.relative_to(ROOT)}")
        print(f"{year}: {written} of {len(files)} documents in {folder.relative_to(ROOT)}/")
    sys.exit(1 if refused else 0)


if __name__ == "__main__":
    main()
