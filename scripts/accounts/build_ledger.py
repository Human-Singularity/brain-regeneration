#!/usr/bin/env python3
"""Build the yearly accounts for the annual reports.

Inputs (both in reports/inputs/, which git ignores):
  paperless-nonprofit.json   snapshot from fetch_paperless.py
  stripe-payments.csv        Stripe > Payments > Export (all columns)

Outputs, per year:
  data/accounts/YYYY.yaml   read by Hugo for /annual-reports/YYYY/
  reports/inputs/invoice-files-YYYY.json   which Paperless document each invoice_file
                            is, for fetch_invoices.py; the IDs stay out of the public ledger

Rules (which suppliers count, which accounts to leave out) live in rules.yaml.
Dollar invoices are converted at the ECB reference rate for the invoice date.

    python3 scripts/accounts/build_ledger.py 2025 2026
"""
import argparse
import csv
import datetime as dt
import json
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).parent
INPUTS = ROOT / "reports/inputs"
RULES = yaml.safe_load((HERE / "rules.yaml").read_text())
FX_CACHE = INPUTS / "fx-cache.json"
CATEGORIES = ["hosting", "email", "domain", "fees", "bank"]


# ── Helpers ──────────────────────────────────────────────────────────────────

def money(s):
    """'USD33.17' → ('USD', 33.17); '0,84' → 0.84."""
    s = str(s).strip()
    cur = None
    if s[:3].isalpha():
        cur, s = s[:3].upper(), s[3:]
    return cur, float(s.replace(",", "."))


def fx_rate(date, cache):
    """EUR per USD on `date` (ECB reference rate, previous working day if none)."""
    if date in cache:
        return cache[date]
    for host in ("https://api.frankfurter.dev/v1/", "https://api.frankfurter.app/"):
        try:
            with urllib.request.urlopen(f"{host}{date}?from=USD&to=EUR", timeout=30) as r:
                cache[date] = round(json.load(r)["rates"]["EUR"], 6)
                return cache[date]
        except Exception:  # try the next host
            continue
    raise SystemExit(f"Could not fetch the USD→EUR rate for {date}")


def obfuscate(email):
    email = (email or "").strip().lower()
    if "@" not in email:
        return "Anonymous"
    local, domain = email.split("@", 1)
    for org_domain, name in RULES["organisation_donors"].items():
        if domain == org_domain:
            return name
    shown_local = local[:2] + "•••"
    if domain in RULES["public_mail_domains"]:
        return f"{shown_local}@{domain}"
    tld = domain.rsplit(".", 1)[-1]
    return f"{shown_local}@{domain[0]}•••.{tld}"


def r2(x):
    return round(x + 1e-9, 2)


# ── Donations (Stripe, plus the bank transfers in rules.yaml) ────────────────

def donations_for(year, stripe_csv):
    rows = []
    with open(stripe_csv, newline="", encoding="utf-8-sig") as f:
        for p in csv.DictReader(f):
            if p["Status"] != "Paid" or not p["Created date (UTC)"].startswith(str(year)):
                continue
            _, amount = money(p["Amount"])
            _, refunded = money(p["Amount Refunded"] or "0")
            net = amount - refunded
            if net <= 0:
                continue
            donor = obfuscate(p["Customer Email"])
            rows.append({
                "date": p["Created date (UTC)"][:10],
                "amount": r2(net),
                "currency": p["Currency"].upper(),
                "donor": donor,
                "organisation": donor in RULES["organisation_donors"].values(),
                "kind": "monthly" if p["Description"].startswith("Subscription") else "one-off",
            })
    for p in RULES.get("bank_donations") or []:
        if p["date"].year == year:
            rows.append({
                "date": p["date"].isoformat(),
                "amount": r2(p["amount"]),
                "currency": "EUR",
                "donor": p["donor"],
                "organisation": p["donor"] in RULES["organisation_donors"].values(),
                "kind": "one-off",
                "via": "bank",
            })
    rows.sort(key=lambda r: r["date"])
    return rows


# ── Expenses (Paperless) ─────────────────────────────────────────────────────

def expenses_for(year, snapshot, last_month, fx_cache):
    suppliers = RULES["suppliers"]
    docs = [d for d in snapshot["documents"] if d["created"].startswith(str(year))]

    # Keep only this project's documents.
    kept, seen = [], set()
    for d in docs:
        rule = suppliers.get(d["correspondent"])
        if not rule or d["correspondent"] in RULES["excluded_correspondents"]:
            continue
        if any(x in d["title"] for x in rule.get("title_excludes", [])):
            continue
        if (RULES.get("documents") or {}).get(d["id"], {}).get("exclude"):
            continue
        if rule.get("buyer_tax_id"):
            if d.get("buyer_tax_id") is None:
                d["_unresolved"] = True
            elif d["buyer_tax_id"] != rule["buyer_tax_id"]:
                continue
        # The same document filed twice: same number or, without one, same date and amount.
        key = (d["correspondent"], d["document_type"], d.get("number") or (d["created"], d["total"]))
        if key in seen:
            continue
        seen.add(key)
        kept.append(d)

    # Per supplier and month: invoices with an amount win, then receipts with one.
    by_month = defaultdict(list)
    for d in kept:
        by_month[(d["correspondent"], d["created"][:7])].append(d)

    expenses, gaps, files = [], [], {}
    for (supplier, month), group in sorted(by_month.items()):
        priced = [d for d in group if d["total"] and money(d["total"])[1] > 0 and not d.get("_unresolved")]
        invoices = [d for d in priced if d["document_type"] == "invoice"]
        chosen = invoices or priced[:1]
        if not chosen:
            if any(d.get("_unresolved") for d in group):
                gaps.append({"supplier": supplier, "month": month,
                             "note": "account not yet identified (buyer tax ID missing)"})
            elif any(d["document_type"] == "receipt" for d in group) and suppliers[supplier].get("monthly"):
                gaps.append({"supplier": supplier, "month": month,
                             "note": "receipt without an amount; invoice not in Paperless"})
            continue
        for d in chosen:
            cur, amount = money(d["total"])
            rate = 1.0 if cur == "EUR" else fx_rate(d["created"], fx_cache)
            # Lines split out of the invoice (rules.yaml line_items), then the rest.
            doc_rule = (RULES.get("documents") or {}).get(d["id"], {})
            # Name of its public copy (fetch_invoices.py); numbered if two share a date
            stem = f"{d['created']}-{supplier.lower().replace(' ', '-')}-{d['document_type']}"
            name, n = f"{stem}.pdf", 2
            while name in files:
                name, n = f"{stem}-{n}.pdf", n + 1
            files[name] = d["id"]
            lines = [(i["category"], i["description"], float(i["amount"]), i.get("chart_label"))
                     for i in doc_rule.get("lines", [])]
            rest = amount - sum(line[2] for line in lines)
            if rest < -0.005:
                sys.exit(f"lines for document {d['id']} add up to more than its total {d['total']}")
            if rest > 0.005:
                lines.append((suppliers[supplier]["category"],
                              doc_rule.get("description", suppliers[supplier]["description"]), rest, None))
            for category, description, part, chart_label in lines:
                extra = {"chart_label": chart_label} if chart_label else {}
                expenses.append({**extra,
                    "date": d["created"],
                    "month": month,
                    "supplier": supplier,
                    "category": category,
                    "description": description,
                    "document": d["document_type"],
                    "invoice_file": name,
                    "currency": cur,
                    "amount": r2(part),
                    "rate": rate,
                    "amount_eur": r2(part * rate),
                })

    # Monthly suppliers with no document at all in a month.
    for supplier, rule in suppliers.items():
        if not rule.get("monthly"):
            continue
        for m in range(1, last_month + 1):
            month = f"{year}-{m:02d}"
            if (supplier, month) not in by_month:
                gaps.append({"supplier": supplier, "month": month, "note": "no document in Paperless"})

    expenses.sort(key=lambda e: (e["date"], e["supplier"]))
    gaps.sort(key=lambda g: (g["month"], g["supplier"]))
    return expenses, gaps, files


# ── Summary ──────────────────────────────────────────────────────────────────

def donors_top(donations, slices=5):
    """Donors by amount for the "Money in" pie: the largest, with the tail folded
    into one "other donors" slice so the pie has at most `slices` parts."""
    totals = defaultdict(float)
    for d in donations:
        totals[d["donor"]] += d["amount"]
    ranked = sorted(totals.items(), key=lambda kv: -kv[1])
    if len(ranked) > slices:
        head, tail = ranked[:slices - 1], ranked[slices - 1:]
        ranked = head + [(f"{len(tail)} other donors", sum(v for _, v in tail))]
    return [{"label": k, "eur": r2(v)} for k, v in ranked]


def summarise(year, donations, expenses):
    d_total = sum(d["amount"] for d in donations)
    d_org = sum(d["amount"] for d in donations if d["organisation"])
    e_total = sum(e["amount_eur"] for e in expenses)

    by_cat = {c: {"eur": 0.0, "usd": 0.0} for c in CATEGORIES}
    for e in expenses:
        by_cat[e["category"]]["eur"] += e["amount_eur"]
        if e["currency"] == "USD":
            by_cat[e["category"]]["usd"] += e["amount"]

    months = []
    for m in range(1, 13):
        key = f"{year}-{m:02d}"
        row = {"month": key, "donations": r2(sum(d["amount"] for d in donations if d["date"].startswith(key)))}
        for c in CATEGORIES:
            row[c] = r2(sum(e["amount_eur"] for e in expenses if e["month"] == key and e["category"] == c))
        row["expenses"] = r2(sum(row[c] for c in CATEGORIES))
        labels = [{"category": e["category"], "text": e["chart_label"]}
                  for e in expenses if e["month"] == key and e.get("chart_label")]
        if labels:
            row["labels"] = labels
        months.append(row)

    return {
        "donations_total": r2(d_total),
        "donations_count": len(donations),
        "donors_count": len({d["donor"] for d in donations}),
        "donors_top": donors_top(donations),
        "donations_organisation": r2(d_org),
        "donations_individual": r2(d_total - d_org),
        "donations_monthly": r2(sum(d["amount"] for d in donations if d["kind"] == "monthly")),
        "expenses_total": r2(e_total),
        # Documents, not rows: one invoice can be split over several (rules.yaml lines)
        "invoices_count": len({e["invoice_file"] for e in expenses}),
        "expenses_by_category": [
            {"category": c, "eur": r2(v["eur"]), "usd": r2(v["usd"])} for c, v in by_cat.items()
        ],
        "balance": r2(d_total - e_total),
        "covered": d_total >= e_total,
        "months": months,
        "max_month": max([1.0] + [max(m["donations"], m["expenses"]) for m in months]),
    }


# ── Main ─────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("years", nargs="+", type=int)
    ap.add_argument("--paperless", default=str(INPUTS / "paperless-nonprofit.json"))
    ap.add_argument("--stripe", default=str(INPUTS / "stripe-payments.csv"))
    args = ap.parse_args()

    snapshot = json.loads(Path(args.paperless).read_text())
    fx_cache = json.loads(FX_CACHE.read_text()) if FX_CACHE.exists() else {}
    pulled = dt.date.fromisoformat(snapshot["pulled"])
    today = dt.date.today()

    for year in args.years:
        complete = pulled > dt.date(year, 12, 31)
        last_month = 12 if complete else pulled.month
        donations = donations_for(year, args.stripe)
        expenses, gaps, files = expenses_for(year, snapshot, last_month, fx_cache)
        ledger = {
            "year": year,
            "organisation": RULES["organisation"]["name"],
            "tax_id": "PT" + RULES["organisation"]["tax_id"],
            "pulled": today.isoformat(),
            "invoices_pulled": snapshot["pulled"],
            "complete": complete,
            # The Stripe export can be newer than the Paperless snapshot: run to whichever is later.
            "data_through": f"{year}-12-31" if complete else max([snapshot["pulled"]] + [d["date"] for d in donations]),
            "currency": "EUR",
            "fx_source": "European Central Bank reference rate on the invoice date",
            "summary": summarise(year, donations, expenses),
            "donations": donations,
            "expenses": expenses,
            "gaps": gaps,
        }

        bank = (RULES.get("bank_account") or {}).get(year)
        if bank:
            if abs(bank["opening"] + bank["money_in"] - bank["money_out"] - bank["closing"]) > 0.005:
                sys.exit(f"bank_account {year} in rules.yaml does not add up")
            before = RULES["bank_account"].get(year - 1)
            if before and before["closing"] != bank["opening"]:
                sys.exit(f"bank_account {year} does not open with the closing balance of {year - 1}")
            ledger["bank_account"] = {**bank, "through": bank["through"].isoformat()}
            if bank["through"] == dt.date(year, 12, 31):
                ledger["summary"]["closing_balance"] = r2(bank["closing"])

        out = ROOT / f"data/accounts/{year}.yaml"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(
            f"# Generated by scripts/accounts/build_ledger.py on {today}. Do not edit by hand:\n"
            "# fix the inputs or rules.yaml and run it again.\n"
            + yaml.safe_dump(ledger, sort_keys=False, allow_unicode=True, width=120)
        )

        (INPUTS / f"invoice-files-{year}.json").write_text(json.dumps(files, indent=1))

        s = ledger["summary"]
        print(f"{year}: donations €{s['donations_total']:.2f} ({s['donations_count']}), "
              f"expenses €{s['expenses_total']:.2f}, balance €{s['balance']:.2f}, {len(gaps)} gaps")
        for g in gaps:
            print(f"   gap {g['month']} {g['supplier']}: {g['note']}")

    FX_CACHE.parent.mkdir(parents=True, exist_ok=True)
    FX_CACHE.write_text(json.dumps(fx_cache, indent=1, sort_keys=True))


if __name__ == "__main__":
    main()
