# CLAUDE.md

Guidance for working in this repository.

## What this is

A [Hugo](https://gohugo.io/) **extended** static site — the **Brain Regeneration Observatory**, an expansion of [GregoryMS](https://gregory-ms.com). It tracks research into brain regeneration and myelin repair (multiple sclerosis, Alzheimer's, Parkinson's, and other neuro-degenerative diseases), surfacing articles and clinical trials.

- **Production domain:** `brain-regeneration.com` (`baseURL` in `hugo.toml`)
- **Git remote:** `Human-Singularity/brain-regeneration`
- **Hugo:** extended required (themes/styling). Minimum **v0.170.1** (the `+withdeploy` build; Homebrew's `hugo` is one), declared in `hugo.toml` as `[module.hugoVersion] min` (an older Hugo prints a "not compatible" WARN but still builds, so watch for it). The Cloudflare Pages build is pinned to `HUGO_VERSION=0.170.1` (updated 2026-11-30). Keep the two in step.

## We work on the frontend; the backend is GregoryAi

This repo is the **frontend** Hugo site. The **backend is GregoryAi**, a *separate project* (not in this repo) that exposes the data API. The site fetches articles/trials **client-side** from that API at runtime — Hugo does not bake the research data into the build.

- `params.apiBase` in `hugo.toml` is `https://api.brain-regeneration.com`, overridable for local work via the `HUGO_PARAMS_APIBASE` env var (see `make hugo-dev-local`).
- **Gotcha:** the JS does **not** read `params.apiBase` directly. Templates must pass the endpoint to each mount element via `data-*` attributes (`data-api-base`, `data-endpoint`, `data-team-id`, `data-subject-id`). When an attribute is missing, the scripts **fall back to a hard-coded `https://api.brain-regeneration.com`** (and read an optional `window.__API_BASE__` global). So if data isn't loading or is coming from the wrong host, check the data attributes the template emits — not just `apiBase`.

So: missing/wrong/duplicated articles, author info, relevance scores, or API response shape → that's a **GregoryAi** concern, not this repo. Layout, rendering, styling, and how the data is displayed → this repo (mostly the theme, below).

## Where the frontend actually lives: the theme

Most of the real frontend — templates, partials, shortcodes, CSS, and JS — is in the **theme** directory:

```
themes/brain-regeneration/
```

> **Default assumption:** "change the homepage", "fix the article card", "edit a color/layout", "tweak the data feed" → you're working in **`themes/brain-regeneration/`**, not the repo root.

Notes on the theme's git state:
- It is **not** a Hugo Module and **not** a git submodule (`.gitmodules` is empty).
- It is **committed directly into this repo** (the theme files are tracked here, not pulled from a separate repo or submodule). So theme edits are committed and shipped through this repo's normal flow, alongside content/config changes.

There is currently no repo-root `layouts/` override directory — all templates live in the theme. If a change must be site-specific rather than theme-wide, create `layouts/` at the repo root to override the theme; Hugo prefers root `layouts/` over the theme's.

Per-article and per-author SEO metadata is injected server-side by Cloudflare Pages Functions in `functions/` (see below), not by a template override.

## Running locally

```bash
make hugo-dev        # hugo server -F -O -N -D  (drafts/future/expired, fast render)
make hugo-dev-local  # same, but HUGO_PARAMS_APIBASE=http://localhost:8000 (local backend)
make hugo-build-local # hugo --minify → ./public (Cloudflare Pages builds production on push)
make help            # list all Make targets
```

### Optional local backend (usually not needed)

`docker-compose.yml` + `django/` + `postgres-data/` can run a **local** GregoryAi (Postgres + the `amaralbruno/gregory-ai` Django image) for testing against unreleased API changes. By default the site uses the live API, so you rarely need this.

```bash
make start-gregory / stop-gregory / logs-gregory / status-gregory / clean-gregory
make dev             # start local backend + hugo server together
```

Requires a `.env` (gitignored) with `POSTGRES_*`, `EMAIL_*`, `SECRET_KEY`, `FERNET_SECRET_KEY`.

Build artifacts (`public/`, `resources/_gen/`, `hugo_stats.json`, `.hugo_build.lock`), `node_modules/`, `.env`, and `brain-regeneration-benchmark/` are gitignored.

## Layout of this repo

```
hugo.toml             Single root config (see below)
content/              Page content by section:
  observatory/  research-areas/  conditions/  news/
  supporters/   curators/        articles/
  + standalone pages (about.html, donate.html, contact.html, subscribe.md,
    transparency.html, privacy-policy.md, relevancy-scores.md, thank-you.md, …)
  connect/  ("Connect your AI assistant": install tutorial for the public MCP server; the quick start is
    layouts/_default/connect.html, the address and starter questions are front matter, the rest is Markdown)
archetypes/           New-content templates per section
data/                 social.json
static/               Verbatim assets, incl. _redirects (Cloudflare Pages rules)
themes/brain-regeneration/   The active theme — most frontend lives here
django/, postgres-data/, docker-compose.yml   Optional local GregoryAi backend
functions/            Cloudflare Pages Functions — server-side head injection for /articles/{id}/
                      and /authors/{orcid}/ (see below); deploys automatically with Pages, no
                      separate build step or dashboard config
.github/skills/hugo/  In-repo Hugo reference (setup, patterns, errors) worth consulting
.github/workflows/nightly-rebuild.yml   Daily cron (03:00 UTC) that POSTs to a Cloudflare
                      Pages deploy hook (secret: CF_PAGES_DEPLOY_HOOK) to refresh build-time
                      data (e.g. homepage hero stats) even without a code push
.github/workflows/purge-cache.yml   After each production deploy (push to main or the
                      nightly rebuild), waits for the Pages build to go live, then purges the
                      Cloudflare cache for the site's hostname. Needed because a zone Cache Rule
                      keeps some HTML (e.g. /authors/*) at the edge for a day and a deploy
                      doesn't clear it. Secrets: CLOUDFLARE_CACHE_PURGE_TOKEN (Zone Read +
                      Cache Purge) and CLOUDFLARE_PAGES_TOKEN (Pages Read; optional if the
                      purge token has it). Run it by hand to purge without a deploy.
```

### Contact page (`/contact/`)

`layouts/_default/contact.html`, styled by `contact.css`. The text and the "How can we help?" rows are front matter in `content/contact.html`. The email and phone come from `contacts` in `content/press/_index.md`, which the press page and annual reports also read, so change them there.

### Annual reports (`/annual-reports/YYYY/`)

- **Web page:** `layouts/annual-reports/single.html` → `partials/accounts/hero.html` and `report-web.html`, styled by `annual-reports-web.css`.
- **Accounts page** (`/annual-reports/YYYY/accounts/`): `layouts/annual-reports/accounts.html`, one content file per year (`content/annual-reports/accounts-YYYY.md`).
- **PDF edition:** `single.print.html` → `partials/accounts/report-print.html`. It has its own body, so web changes don't reach it. It shares the foreword, portrait, highlights, research counts, pies, tables and method notes. Run `make annual-report-pdf YEAR=YYYY` after changing any of those.
- **Figures** come from `data/accounts/`, `data/visitors/` and `data/research/` (`YYYY.yaml`). The year's own words are in the front matter of `content/annual-reports/YYYY/index.md`: `portrait`, `visitors_note`, `highlights`, and `shortfall` (`label`, `text`) in a year that ends short (how the difference was paid), and `bank_note` (what else sets the bank account apart from the report). `project` (`name`, `note`) sets what the report calls the project, and so the PDF's file name (2025 is Gregory MS; leave it out for today's name, see `partials/accounts/project.html`). `<!--more-->` in the foreword sets where "Keep reading" cuts it.

### Inside the theme (`themes/brain-regeneration/`)

```
layouts/
  _default/   baseof, single, list, sectioned-page, prose-page,
              subscribe, thankyou, communication-tools, error
  partials/   head, nav, footer, research-papers-feed, api-endpoint, condition-tabs
    feeds/    stats-bar, download-dropdown, trials-pagination, trials-mobile-filters
    forms/    newsletter-inline, country-datalist, multi-check (pick one or more trial statuses/phases)
    data/     trial-filter-options (the trials API's status/phase values and labels)
  shortcodes/ figure
  conditions/ list, single, research-papers, patents, medicines, research-groups   (tabs come from partials/condition-tabs; a missing sibling page shows "Coming soon"; the tabs share ?category=)
  research-areas/ list, single
  search/ research-papers, single   (advanced search: papers landing + clinical-trials view)
  news/ list, single      supporters/ list, single
  curators/ list, single, list.curatorlabs.json   (scientific curators; data from partials/curators/*, see below)
  observatory/ list       index.html      404.html
static/
  css/  article-single.css   (per-page; loaded via extra-head — main.css, feeds-mobile.css and
                      news-single.css live in the repo-root assets/css/, not here)
  js/   br-utils.js             (shared helpers on window.BR: escHtml/decodeEntities/stripHtml/truncate/debounce/formatDate/slugify/safeLink + makeCache; loaded first, synchronously, in head)
        feed-ui.js              (window.BR.feedUI — shared feed UI machinery: buildToken, setActiveChip, wireDownloadDropdown, wireMoreFilters, wireHintTags; loaded in head after br-utils)
        research-feed.js        (conditions + research-area + advanced-search papers feed: category filter, server-side sort, ML/expert badges, CSV, URL state, mobile sheet)
        trials-feed.js          (conditions clinical-trials feed + stats bar)
        patents-feed.js         (conditions patents feed: category/modality/applicant filters, filter-aware stats + filings-by-year chart; no CSV — EPO licence forbids bulk export and requires keeping the Espacenet link)
        article-single.js       (renders /articles/{id}/ detail from the API)
        citation-meta.js        (Zotero/Mendeley metadata, no DOM: Highwire citation_* tags for the article
                                 Function and COinS spans for the papers + patents feeds; one file for both
                                 runtimes — window.BR.citation in the browser, CommonJS import in functions/)
        research-spotlight.js   (homepage/area "spotlight" of top relevant papers)
        (news-single.js — news article UX: reading progress, TOC, code copy buttons, lightbox —
         lives in the repo-root assets/js/ and is fingerprinted, like news-single.css)
        subscribe.js            (all subscribe forms — full page #subscribe-form, inline [data-inline-subscribe] widgets, homepage digest — one POST→redirect flow + profile persistence)
        donor-transparency.js   (donate page → Stripe transparency Cloudflare Worker)
        curator-page.js         (the Research tabs on /curators/{slug}/; the rest of that page is built by Hugo)
        labs-table.js           (conditions Research Groups tab: the /labs/ directory for one subject as a table; needs labs-common.js)
```

Each script is self-invoking and **no-ops unless its mount element exists** (e.g. `#paper-list`, `#papers-list`, `#trials-list`, `#patents-list`, `#article-shell`, `#spotlight-papers`), so they're safe to load site-wide. Config comes from `data-*` attributes on those mounts.

## Server-side metadata: `functions/` (Cloudflare Pages Functions)

```
functions/
  _middleware.js         Every request: pages.dev → custom domain, Basic Auth on non-production
                          hosts, and RSS feed links (/?kind=…) → the page the feed comes from
  _shared/meta.js       Entity decoding, HTML-escaping HTMLRewriter handlers, JSON-LD helpers.
                         Underscore prefix excludes it from Pages' file-based routing.
  _shared/feed-link.js  Maps a feed link to its page, using /feed-routes.json (see below)
  articles/[id].js       GET /articles/{id}/ → rewrites <head> with real title/description/
                          canonical/OG/Twitter/ScholarlyArticle JSON-LD, plus citation_* tags
                          for reference managers (from the theme's js/citation-meta.js)
  authors/[orcid].js     GET /authors/{orcid}/ → same pattern for author Person JSON-LD
  labs/[id].js           GET /labs/{id}/ → same pattern for a research group; a lab that is a
                          scientific curator (in /curators/labs.json) 301s to its /curators/ page
```

This is **Cloudflare Pages Functions**, not a standalone Cloudflare Worker — it ships as part of this repo and deploys automatically whenever Pages builds (same push-to-deploy flow as everything else here). No `wrangler.toml`, no separate `wrangler deploy`, and nothing to configure in the Cloudflare dashboard. It is unrelated to the donation Stripe Worker described above, which *is* a separately deployed Worker.

How it works: each function fetches the static shell via `env.ASSETS.fetch()`, fetches the matching record from the GregoryAi API, and uses `HTMLRewriter` to replace the `<title>`, `<meta name="description">`, canonical `<link>`, OG/Twitter tags, and appends JSON-LD — before the response reaches the browser. `article-single.js`/`author-profile.js` still hydrate the page body client-side exactly as before; only the `<head>` is server-rendered. Cloudflare Pages Functions take precedence over `static/_redirects` for matching routes, so the `_redirects` rewrite for `/articles/*` / `/authors/*` still serves as the fallback for paths the functions don't touch (non-numeric IDs, malformed ORCIDs, IDs the API doesn't recognize) — in those cases the function returns the unmodified shell (fail-open).

Test locally with `wrangler pages dev public` after `hugo --minify` (not via `make hugo-dev`, which is a plain Hugo server with no Functions runtime). Unit tests for the plain-JS helpers: `node --test tests/`.

**Reference managers (Zotero, Mendeley).** Article pages carry Highwire `citation_*` tags, so a saved item is the paper itself (authors, journal, DOI, PMID, cleaned abstract) with *our* page as its URL (`citation_public_url`). Open-access papers with a PMCID also get `citation_pdf_url` (PubMed Central). The item type comes from the record: preprints (PubMed type "Preprint", preprint DOI prefixes or servers) omit the journal tag and add `DC.type=preprint`, which only works because the Function also sets `og:type=article` (the shell says "website", and Zotero ranks that above `DC.type`); "Congress"/"Conference Proceedings" records end with `citation_conference_title`, since the last container tag decides the type. The papers and patents feeds put a hidden `<span class="Z3988">` (COinS) in each card and fire `ZoteroItemUpdated` after each render, so Zotero re-scans the client-rendered list. Patents link to Espacenet (we have no patent page). The rules come from Zotero's "Embedded Metadata" and "COinS" translators. Read those before changing tag names or their order.

**RSS feed links.** GregoryAi links each RSS feed's title to the homepage with the feed's scope in the query string (`/?kind=articles&subject_id=1&category_id=111&…&utm_medium=rss&utm_source=…`). The middleware 302s those to the page that shows the same thing, translating feed parameters into the page's own (`category_id` → `category`, `search` → `q`, `recruitment_status_normalized` → `status`, …) and keeping the `utm_*` parameters. Which page shows which subject comes from `/feed-routes.json`, built by `layouts/index.feedroutes.json` from every page's `api.subject_id` and `api.endpoint`, so a new condition or research-area page is picked up without touching the function. A subject with no page goes to `/search/` or `/search/clinical-trials/`; a link nothing matches serves the homepage as before.

## Scientific curators (`/curators/`)

Curators are research labs that curate a research area. Unlike the client-rendered labs pages, their pages are **built by Hugo at build time**: `partials/curators/data.html` fetches the curated area's paper count and latest papers, the GregoryAi lab (`lab_id` in front matter: team and research focus) and the lab head's papers through `resources.GetRemote`, and the nightly rebuild keeps them fresh. Every fetch fails soft (a warning), and the page hides what's missing, so a curator with no `lab_id` (REGENERAR today) shows no team or "From the lab" tab. Front matter also takes `brand_color` (tints the page), `short_name`, `initials` (shown when there's no `logo`), `logo_wide` and `country`. Styles are in the theme's `static/css/curators.css` (all `cu-` prefixed); the approved design is `docs/curators-design/curators-mockup.html`.

A curator's lab is pointed at its curator page across the research-groups section: `partials/curators/lab-map.html` goes into each labs mount as `data-curators` (labs directory and condition blocks link to the curator page and show a "Scientific curator" badge; `lab-page.js` redirects) and into `/curators/labs.json`, which `functions/labs/[id].js` reads to 301.

**Local builds can't fetch from a localhost API:** Hugo's default `security.http.urls` policy blocks it, so with `make pages-dev` these pages (and the homepage stats) build without API data. Add a config with `[security.http] urls = [".*"]` via `--config hugo.toml,that.toml` to test with data.

## Author photos

The API has no author images, so a hand-picked few authors get a portrait from this repo: `data/author_avatars.yaml` maps an ORCID iD to an image under `assets/images/authors/` (plus optional `credit` and crop `anchor`). `partials/authors/avatar-map.html` turns it into `{ORCID: {src, src2x, credit}}` (square 112/224 px WebP, fingerprinted). The author profile and lab pages get that map as `data-avatars` and draw discs with `BR.avatarHtml` (`br-utils.js`); the curator pages use `partials/authors/avatar.html`. Everyone else keeps their initials. The papers/trials feeds don't show avatars.

## Configuration (`hugo.toml`)

Single root file. Highlights:

- `baseURL`, `title`, `theme = "brain-regeneration"`, `timeZone = "Europe/Lisbon"`, `enableGitInfo`.
- `[params] apiBase` — the API base URL (overridable via `HUGO_PARAMS_APIBASE`); plus `author`, `defaultAuthor`, `og_image`, and site copy.
- `[outputs]` — `home`/`section`/`term` are `HTML` + `RSS`; a custom `Search` output format is defined (`baseName = "index"`, JSON, `path = "search"`).
- `[taxonomies]` — `tags`, `categories`, `authors`.
- `[permalinks]` — `post → /research/:slug/`, `news → /news/:title/`.
- `[markup.goldmark]` — `unsafe = true` (raw HTML in Markdown allowed), `linkify = false`.
- `[params.subscriptions]` — newsletter wiring; global list **"Project News"** is `list_id = 10`, `team_id = 1`.

## Key frontend patterns

- **Client-side data, not built content.** Articles/trials/charts are fetched from the GregoryAi API in the browser. The flow: a Hugo template renders a mount element with `data-*` attributes (endpoint, `team_id`, `subject_id`, etc.) → the matching script reads them → `fetch()` → renders HTML into the mount. Responses are paginated (`results`, `count`, `current_page`, `total_pages`) and queried with params like `team_id`, `subject_id`, `relevant`, `category_id`, `subjects`, `has_clinical_trials`, `ordering`, `page`, `format=json|csv`, `all_results=true`.
- **Article detail is a client-rendered shell, with server-side SEO metadata.** `static/_redirects` rewrites `/articles/* → /articles/ 200` so any `/articles/{id}/` path serves the shell; `article-single.js` parses the numeric ID from the URL and fetches `/articles/{id}/?format=json` to render the body. Cloudflare Pages Functions (`functions/articles/[id].js`, `functions/authors/[orcid].js`) take precedence over that `_redirects` rewrite and run first — they fetch the same API record and rewrite the shell's `<head>` (title, meta description, canonical, OG/Twitter tags, JSON-LD) before the response reaches the browser, so crawlers see real per-page metadata even without executing JS. Both fail open: on any API error, timeout, or unknown ID they return the unmodified shell rather than a 5xx. Internal article links use `/articles/{id}/`; external links go straight to the publisher/DOI.
- **Aggressive localStorage caching.** All feeds/widgets cache through `BR.makeCache(prefix, ttl)` (in `br-utils.js`) under keys like `brPapers:`, `brTrialsFeed:`, `brTrialsStats:`, `brTrialStats:`, `brSpotlight:`, `brObsStats*` with TTLs (1–12h). If you're testing fresh API data and not seeing changes, clear localStorage.
- **ML relevance + curator badges** are rendered client-side from `ml_predictions` (threshold 0.8) and `article_subject_relevances`; the explainer lives at `/relevancy-scores/`.
- **Subscribe forms** (all handled by `subscribe.js`) POST `FormData` to the endpoint in `data-api` with `redirect: 'manual'`, treat an opaque redirect as success, and redirect to the `data-thank-you` / `data-error` URLs (configured via `[params.subscriptions]`). The chosen profile is remembered in `localStorage` under `br_subscriber_profile`.
- **Donations** use a separate, independently-deployed Cloudflare Worker (`donor-transparency.js` → `https://stripe-transparency.human-singularity.workers.dev/`), not the GregoryAi API and not a Pages Function in this repo — its source is documented for reference in `content/cloudflare-worker.md`, but changing it means editing/deploying that Worker directly (its own repo/dashboard), not anything under `functions/`.
- **Styling** is plain CSS, not SCSS. Site-wide `main.css` + `feeds-mobile.css` live in the repo-root `assets/css/` and go through Hugo Pipes (`resources.Get | minify | fingerprint`, with `assets/css/critical.css` inlined for above-the-fold); `news-single.css` and `news-single.js` are there too (`assets/css/`, `assets/js/`), fingerprinted by `news/single.html` so a deploy never leaves visitors on a cached old copy; `article-single.css` still lives under the theme's `themes/.../static/css/` and loads via `extra-head`. News posts' Markdown images go through `themes/.../layouts/news/_markup/render-image.html` (resized, lazy, lightbox), and code blocks use Chroma classes (`markup.highlight.noClasses = false`) styled in `news-single.css`. Edit whichever matches the file you're touching.

## Conventions

- Frontend changes (templates/CSS/JS) → `themes/brain-regeneration/`. Content/config → repo root. Override the theme via root `layouts/` only when the change must be site-specific.
- Server-side per-page metadata for client-rendered detail pages → `functions/` (Cloudflare Pages Functions), not a template override.
- Keep API/team/list identifiers consistent (`apiBase`, subscription `list_id`/`team_id`) with what GregoryAi expects.
- Don't commit build output, `node_modules`, or `.env`.
- When unsure about Hugo specifics, check `.github/skills/hugo/references/`.
