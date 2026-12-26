#!/usr/bin/env python3
"""Snapshot the non-profit's documents from Paperless for build_ledger.py.

Reads PAPERLESS_URL and PAPERLESS_TOKEN from the environment (an API token from
Paperless > My profile), takes every document with the rules' tag created on or
after --since, and writes reports/inputs/paperless-nonprofit.json.

The snapshot stays out of git (reports/inputs/ is ignored): it holds Paperless
document IDs and invoice text. Only the yearly ledgers in data/accounts/ are committed.

    PAPERLESS_URL=https://paperless.example PAPERLESS_TOKEN=... \
        python3 scripts/accounts/fetch_paperless.py --since 2025-01-01
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
RULES = yaml.safe_load((Path(__file__).parent / "rules.yaml").read_text())

# Paperless custom fields filled by the e-fatura import.
FIELD_TOTAL = "Total_Documento_Com_Impostos"
FIELD_BUYER = "NIF_Adquirente"

TOTAL_RE = re.compile(
    # "Amount paid ... $15.00" (Postmark), "Payment (mastercard ending in 8690): -$33.20"
    # (DigitalOcean receipts), "Total: $33.20" (invoices). Not Stripe's "1 card payment
    # totaling €20.00", "Card payments - Stripe fee €0.27" or "Total VAT €0.00".
    r"\b(?:Amount paid|Total paid|Amount due|Payment(?= \()|Total\b(?! VAT))[^$€\n]{0,40}?:?\s*-?(US\$|\$|€|EUR|USD)\s?([\d.,]+)",
    re.IGNORECASE,
)

DATE_RE = re.compile(r"(?:Date of issue|Invoice date|Payment date):?\s+([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})", re.IGNORECASE)
# Banco Montepio's monthly invoices: "Fatura FT CEMG2025B1/0000742170", the period and
# then the issue date ("2025-01-01 a 2025-01-31 2025-01-31"), "Total da Fatura 7,38 EUR".
PT_NUMBER_RE = re.compile(r"\bFatura (FT \w+/\d+)")
PT_DATE_RE = re.compile(r"\d{4}-\d\d-\d\d a \d{4}-\d\d-\d\d\s+(\d{4}-\d\d-\d\d)")
PT_TOTAL_RE = re.compile(r"\bTotal da Fatura\s+(\d[\d.]*,\d\d)\s+EUR\b")

NUMBER_RE = re.compile(r"(?:Invoice number|\bID):?\s+((?=[A-Z0-9-]*\d)[A-Z0-9-]{6,})", re.IGNORECASE)


def get(base, token, path):
    url = path if path.startswith("http") else urllib.parse.urljoin(base, path)
    req = urllib.request.Request(url, headers={"Authorization": f"Token {token}", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def get_all(base, token, path):
    out = []
    while path:
        page = get(base, token, path)
        out += page["results"]
        nxt = page.get("next")
        # Paperless behind a proxy can hand back http:// next links; keep our scheme and host.
        path = urllib.parse.urlsplit(nxt)._replace(scheme="", netloc="").geturl() if nxt else None
    return out


def parse_total(text):
    m = PT_TOTAL_RE.search(text or "")
    if m:
        return f"EUR{float(m.group(1).replace('.', '').replace(',', '.')):.2f}"
    m = TOTAL_RE.search(text or "")
    if not m:
        return None
    cur = "EUR" if m.group(1) in ("€", "EUR") else "USD"
    num = m.group(2)
    # 1,234.56 or 1.234,56 or 15.00
    if "," in num and "." in num:
        num = num.replace(",", "") if num.rfind(".") > num.rfind(",") else num.replace(".", "").replace(",", ".")
    elif "," in num:
        num = num.replace(",", ".")
    return f"{cur}{float(num):.2f}"


def parse_date(text):
    """The date printed on the document. Paperless's own date is often the day it was filed."""
    m = PT_DATE_RE.search(text or "")
    if m:
        return m.group(1)
    m = DATE_RE.search(text or "")
    return dt.datetime.strptime(" ".join(m.groups()).title(), "%b %d %Y").date().isoformat() if m else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2025-01-01")
    ap.add_argument("--out", default=str(ROOT / "reports/inputs/paperless-nonprofit.json"))
    args = ap.parse_args()

    base = os.environ.get("PAPERLESS_URL", "").rstrip("/") + "/"
    token = os.environ.get("PAPERLESS_TOKEN")
    if not token or base == "/":
        sys.exit("Set PAPERLESS_URL and PAPERLESS_TOKEN.")

    tags = get_all(base, token, f"api/tags/?page_size=500&name__iexact={RULES['paperless_tag']}")
    if not tags:
        sys.exit(f"No tag named {RULES['paperless_tag']!r}.")
    corr = {c["id"]: c["name"] for c in get_all(base, token, "api/correspondents/?page_size=500")}
    types = {t["id"]: t["name"] for t in get_all(base, token, "api/document_types/?page_size=500")}
    fields = {f["id"]: f["name"] for f in get_all(base, token, "api/custom_fields/?page_size=500")}

    docs = get_all(
        base, token,
        f"api/documents/?page_size=100&tags__id__all={tags[0]['id']}&created__date__gte={args.since}"
        "&ordering=created&fields=id,title,created,correspondent,document_type,custom_fields,content",
    )

    # Documents outside the tag that rules.yaml says to include.
    have = {d["id"] for d in docs}
    for doc_id, rule in (RULES.get("documents") or {}).items():
        if rule.get("include") and doc_id not in have:
            docs.append(get(base, token, f"api/documents/{doc_id}/"
                            "?fields=id,title,created,correspondent,document_type,custom_fields,content"))

    out = []
    for d in docs:
        cf = {fields.get(f["field"]): f["value"] for f in d.get("custom_fields") or []}
        content = d.get("content") or ""
        # The document's own text wins over the custom field: the field was typed by
        # hand on some receipts and is wrong on at least one (DigitalOcean, August 2025).
        total = parse_total(content) or cf.get(FIELD_TOTAL)
        buyer = cf.get(FIELD_BUYER)
        if not buyer and content:
            digits = re.sub(r"\s", "", content)
            # "" means the text was read and names none of our tax IDs (another
            # account's invoice); None means there was no text to read.
            buyer = next((t for t in RULES["known_tax_ids"] if t in digits), "")
        out.append({
            "id": d["id"],
            "created": parse_date(content) or d["created"][:10],
            "filed": d["created"][:10],
            "number": (PT_NUMBER_RE.search(content) or NUMBER_RE.search(content) or [None, None])[1],
            "correspondent": corr.get(d["correspondent"], ""),
            "document_type": types.get(d["document_type"], ""),
            "title": d["title"],
            "total": total,
            "buyer_tax_id": str(buyer) if buyer is not None else None,
        })

    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps({
        "source": f"Paperless tag {RULES['paperless_tag']}",
        "pulled": dt.date.today().isoformat(),
        "documents": out,
    }, indent=1))
    print(f"{len(out)} documents → {args.out}")


if __name__ == "__main__":
    main()
