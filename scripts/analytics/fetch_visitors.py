#!/usr/bin/env python3
"""Build the yearly visitor figures for the annual reports, from Umami.

Reads UMAMI_URL and UMAMI_API_TOKEN from the environment (an API key from
Umami > Settings > API keys; a view-only user is enough) and writes, per year,
data/visitors/YYYY.yaml, read by Hugo for /annual-reports/YYYY/.

The five figures are the ones of the earlier reports: views, visits, visitors, bounce rate
and visit duration, with the year before counted the same way (up to the same day, for a
year that isn't over).

Umami's raw totals include automated traffic. The script reads the anonymous visitor and
page view records of the live sites, drops the visitors that match EXCLUDED_DAYS or
BOT_RULES, and counts the rest as Umami does: a visit with one page view and no click it tracks is a
bounce, and a visit that sees one page lasts 0 seconds. Only totals go into the data file, never the records.
Bots change, so look for new patterns each year; every rule applies to every year, so
that years stay comparable. Umami counts a returning person again each month, so a
year's visitors are the sum of its months.

    python3 scripts/analytics/fetch_visitors.py 2025
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

import yaml

ROOT = Path(__file__).resolve().parents[2]
LISBON = ZoneInfo("Europe/Lisbon")
SITES = ["gregory-ms.com", "brain-regeneration.com"]

# Bursts of automated visits: (first day, last day), both included.
EXCLUDED_DAYS = [(dt.date(2026, 9, 4), dt.date(2026, 9, 8))]

# Countries where readers can't be told from automated traffic: over 90% of visitors see
# one page, against about 70% elsewhere. This drops the real readers there too.
EXCLUDED_COUNTRIES = {"CN": "China", "HK": "Hong Kong", "SG": "Singapore"}


def desktop(v):
    return v["device"] not in ("mobile", "tablet")


# Someone who opens this many pages in a month is probably working on the site.
TEAM_PAGES = 100

# What automated visitors look like, from the December 2026 check. A visitor counts under
# the first rule it matches. One-page visits are no test: most real phone visits are too.
BOT_RULES = [
    ("From " + ", ".join(EXCLUDED_COUNTRIES.values()),
     lambda v: v["country"] in EXCLUDED_COUNTRIES),
    ("Screen of 800x600, the default of automated browsers",
     lambda v: v["screen"] in ("800x600", "600x800")),
    # 5 to 9 pages per visitor, against 2 to 3 for the same setup in Britain and Germany
    ("Crawler in the Netherlands and Ireland (Chrome, 1280x960 or 1920x1080)",
     lambda v: v["country"] in ("NL", "IE") and v["browser"] == "chrome"
     and v["screen"] in ("1280x960", "1920x1080")),
    # November 2026: from many countries, nearly every one with its own random screen size
    ("Desktop browser set to Chinese, outside those countries",
     lambda v: desktop(v) and (v["language"] or "").startswith("zh")),
    # From October 2026: hosting centres in New Jersey, London and Frankfurt
    ("Linux server (Chrome, 1536x960)",
     lambda v: v["os"] == "Linux" and v["browser"] == "chrome" and v["screen"] == "1536x960"),
    # The September 2026 burst from 23 August, and half of November and December 2026: 2% to 6%
    # of 1920x1080 visitors came from a link or search, against 75% in autumn 2025
    ("Desktop at 1920x1080 that opened one page, coming from nowhere",
     lambda v: desktop(v) and v["screen"] == "1920x1080" and v["pages"] == 1 and not v["source"]),
    # Not a bot: 13 such visitors, 12 of them in Portugal, were 42% of the time on site in 2026
    (f"Probably our own team ({TEAM_PAGES} or more pages in a month)",
     lambda v: v["pages"] >= TEAM_PAGES),
]


def get(path, **query):
    url = f"{os.environ['UMAMI_URL'].rstrip('/')}/api{path}?{urllib.parse.urlencode(query)}"
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {os.environ['UMAMI_API_TOKEN']}",
        "User-Agent": "annual-report-script",
    })
    for wait in (2, 5, 0):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code < 500 or not wait:
                raise
            time.sleep(wait)


def spans(year, month):
    """The month as [first day, day after the last) ranges, without EXCLUDED_DAYS."""
    out = [(dt.date(year, month, 1), dt.date(year + month // 12, month % 12 + 1, 1))]
    for first, last in EXCLUDED_DAYS:
        after = last + dt.timedelta(days=1)
        out = [s for a, b in out for s in ((a, min(b, first)), (max(a, after), b)) if s[0] < s[1]]
    return out


def ms(day):
    return int(dt.datetime(day.year, day.month, day.day, tzinfo=LISBON).timestamp() * 1000)


def records(kind, website_id, domain, first, after):
    """Every "sessions" (visitors) or "events" (page views) record of the range, by id."""
    found, page = {}, 1
    while True:
        r = get(f"/websites/{website_id}/{kind}", startAt=ms(first), endAt=ms(after) - 1,
                hostname=domain, page=page, pageSize=500)
        found.update({x["id"]: x for x in r["data"]})
        if not r["data"] or page * 500 >= r["count"]:
            break
        page += 1
    if len(found) < r["count"] * 0.99:
        sys.exit(f"{domain}, {first}: read {len(found)} of {r['count']} {kind}. Try again.")
    return found


def span_figures(website_id, domain, first, after):
    """The five figures of one span, and how many visitors each rule dropped."""
    people = records("sessions", website_id, domain, first, after)
    views, clicked = {}, set()
    for e in records("events", website_id, domain, first, after).values():
        if e["eventType"] == 1:
            views.setdefault(e["sessionId"], []).append(e)
        else:  # a custom event: a tracked click, not a view
            clicked.add((e["sessionId"], e["visitId"]))

    visits, dropped = {}, dict.fromkeys((name for name, _ in BOT_RULES), 0)
    for who, seen in views.items():
        arrival = min(seen, key=lambda e: e["createdAt"])
        source = arrival["referrerDomain"] or "utm_" in (arrival["urlQuery"] or "")
        person = {**people[who], "pages": len(seen), "source": bool(source)} if who in people else None
        rule = person and next((name for name, matches in BOT_RULES if matches(person)), None)
        if rule:
            dropped[rule] += 1
            continue
        for e in seen:
            at = dt.datetime.fromisoformat(e["createdAt"].replace("Z", "+00:00"))
            visits.setdefault((who, e["visitId"]), []).append(at)
    return {
        "views": sum(map(len, visits.values())),
        "visits": len(visits),
        "visitors": len({who for who, _ in visits}),
        "bounces": sum(len(v) == 1 and k not in clicked for k, v in visits.items()),
        "seconds": sum(int((max(v) - min(v)).total_seconds()) for v in visits.values()),
    }, dropped


def year_figures(ids, year, until):
    """Figures before the day `until`: totals, visitors per month, sites, visitors dropped."""
    jobs = [(site, m, a, min(b, until)) for site in ids for m in range(1, 13)
            for a, b in spans(year, m) if a < until]
    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(lambda j: span_figures(ids[j[0]], j[0], j[2], j[3]), jobs))
    totals = {k: sum(figures[k] for figures, _ in results) for k in results[0][0]}
    dropped = {name: sum(d[name] for _, d in results) for name, _ in BOT_RULES}
    months = [{"month": f"{year}-{m:02d}",
               "visitors": sum(f["visitors"] for job, (f, _) in zip(jobs, results) if job[1] == m)}
              for m in range(1, 13)]
    active = {job[0] for job, (f, _) in zip(jobs, results) if f["visitors"]}
    return totals, months, [s for s in SITES if s in active], dropped


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("years", nargs="+", type=int)
    args = ap.parse_args()
    if not (os.environ.get("UMAMI_URL") and os.environ.get("UMAMI_API_TOKEN")):
        sys.exit("Set UMAMI_URL and UMAMI_API_TOKEN first.")

    found = {w["domain"]: w["id"] for w in get("/me/websites", includeTeams="true", pageSize=100)["data"]}
    missing = [s for s in SITES if s not in found]
    if missing:
        sys.exit(f"This key can't see {', '.join(missing)}.")
    ids = {s: found[s] for s in SITES}

    today = dt.date.today()
    for year in args.years:
        until = min(dt.date(year + 1, 1, 1), today)  # today isn't over, so it doesn't count
        totals, months, sites, dropped = year_figures(ids, year, until)
        if not totals["visitors"]:
            sys.exit(f"{year}: Umami has no visitors for this year.")
        before = dt.date(until.year - 1, until.month, min(until.day, 28) if until.month == 2 else until.day)
        previous, _, previous_sites, _ = year_figures(ids, year - 1, before)
        out = ROOT / f"data/visitors/{year}.yaml"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(
            f"# Generated by scripts/analytics/fetch_visitors.py on {today}. Do not edit by hand.\n"
            + yaml.safe_dump({
                "year": year,
                "pulled": str(today),
                "complete": today.year > year,
                "data_through": str(until - dt.timedelta(days=1)),
                "sites": sites,
                "totals": totals,
                "previous": previous,
                "previous_sites": previous_sites,
                "months": months,
                "excluded_countries": list(EXCLUDED_COUNTRIES.values()),
                "team_pages": TEAM_PAGES,
                "excluded_patterns": [{"what": k, "visitors": n} for k, n in dropped.items() if n],
                "excluded_days": [{"first": str(a), "last": str(b)} for a, b in EXCLUDED_DAYS if a.year == year],
            }, sort_keys=False, allow_unicode=True)
        )
        print(f"{year}: {totals}\n{year - 1}: {previous}")
        for name, n in dropped.items():
            print(f"   left out {n}: {name}")


if __name__ == "__main__":
    main()
