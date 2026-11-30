/* article-single.js — Single article view (Option B: Two-column, sticky sidebar)
 * Extracts the article ID from the URL path (/articles/{id}/),
 * fetches from the Gregory MS API, and renders the two-column layout.
 */
(function () {
	'use strict';

	// ── Mount points ──────────────────────────────────────────────────────
	var shell        = document.getElementById('article-shell');
	if (!shell) return;

	var loading      = document.getElementById('article-loading');
	var errorEl      = document.getElementById('article-error');
	var retryBtn     = document.getElementById('article-retry-btn');
	var content      = document.getElementById('article-content');
	var apiBase      = (shell.dataset.apiBase || window.__API_BASE__ || 'https://api.brain-regeneration.com').replace(/\/$/, '');
	var siteTitle    = shell.dataset.siteTitle || 'Brain Regeneration Observatory';
	var siteDesc     = shell.dataset.siteDescription || 'Brain Regeneration Observatory';

	// ── Extract article ID from URL ───────────────────────────────────────
	// Supports: /articles/28491/ and /articles/28491
	function parseArticleId() {
		var parts = window.location.pathname.replace(/\/$/, '').split('/');
		var id = parts[parts.length - 1];
		return /^\d+$/.test(id) ? id : null;
	}

	var articleId = parseArticleId();

	// ── Helpers ───────────────────────────────────────────────────────────

	// Safe local fallbacks mirroring br-utils.js, in case window.BR isn't
	// present — these must not be no-ops, since API data is rendered via
	// innerHTML below and unescaped values would be an XSS/open-redirect risk.
	function fallbackEscHtml(str) {
		if (str == null) return '';
		return String(str)
			.replace(/&/g,  '&amp;')
			.replace(/</g,  '&lt;')
			.replace(/>/g,  '&gt;')
			.replace(/"/g,  '&quot;')
			.replace(/'/g,  '&#39;');
	}

	// Escape like escHtml, but let a small allowlist of attribute-free inline
	// tags through unescaped (titles sometimes carry <i>/<sup>/<sub>/<s>/<b>/
	// <scp> for species names, isotopes, corrections, small-caps acronyms).
	// Safe by construction: escape everything first, then unescape only exact
	// "&lt;tag&gt;"/"&lt;/tag&gt;" sequences — no attributes can slip through.
	var FALLBACK_SAFE_INLINE_TAGS = ['b', 'i', 's', 'sup', 'sub', 'scp'];
	var fallbackSafeInlineTagPattern = new RegExp('&lt;(/?)(' + FALLBACK_SAFE_INLINE_TAGS.join('|') + ')&gt;', 'gi');
	function fallbackEscHtmlAllowSafeTags(str) {
		return fallbackEscHtml(str).replace(fallbackSafeInlineTagPattern, '<$1$2>');
	}

	// Decode HTML entities in API-provided text (the API returns e.g. journal
	// names as "Leukemia &amp; Lymphoma"). Run this BEFORE escHtml at the
	// insertion point — escaping a raw API value directly would double-encode it
	// and render the literal "&amp;". Uses a detached <textarea>, which is safe:
	// it is never inserted into the document and the result is always re-escaped.
	var _fallbackDecodeEl;
	function fallbackDecodeEntities(str) {
		if (str == null || str === '') return '';
		if (!_fallbackDecodeEl) _fallbackDecodeEl = document.createElement('textarea');
		_fallbackDecodeEl.innerHTML = String(str);
		return _fallbackDecodeEl.value;
	}

	var BR                   = window.BR || {};
	var subjectUrl  = BR.subjectUrl  || function () { return null; };
	var primarySubject = BR.primarySubject || function () { return null; };
	var categoryUrl = BR.categoryUrl || function () { return null; };
	var escHtml              = BR.escHtml              || fallbackEscHtml;
	var escHtmlAllowSafeTags = BR.escHtmlAllowSafeTags || fallbackEscHtmlAllowSafeTags;
	var decodeEntities       = BR.decodeEntities       || fallbackDecodeEntities;
	// No fallback copies of the list helpers: with a stale cached br-utils.js
	// the editorial text takes the pre-lists path (sanitiser only), and the meta
	// description drops plain "- "/"1. " markers with a simpler rule.
	var markdownLists        = BR.markdownLists;
	var hasHtml              = BR.hasHtml;
	var stripListMarkers     = BR.stripListMarkers     || function (s) {
		return String(s == null ? '' : s).replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/gm, '');
	};

	function safeLink(url) {
		if (!url) return '#';
		try {
			var parsed = new URL(String(url));
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '#';
			return parsed.href;
		} catch (e) { return '#'; }
	}

	// Date-only values ("2025-01-01") are calendar dates: handle them in UTC so
	// they never shift a day. Full timestamps are shown in the viewer's timezone;
	// the <time datetime> value uses the same basis so both always agree.
	function dateParts(iso) {
		if (!iso) return null;
		var dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(iso));
		var d = new Date(iso);
		if (isNaN(d.getTime())) return null;
		var pad = function (n) { return (n < 10 ? '0' : '') + n; };
		var y = dateOnly ? d.getUTCFullYear() : d.getFullYear();
		var m = (dateOnly ? d.getUTCMonth() : d.getMonth()) + 1;
		var day = dateOnly ? d.getUTCDate() : d.getDate();
		return { date: d, utc: dateOnly, iso: y + '-' + pad(m) + '-' + pad(day) };
	}

	function formatDate(iso) {
		var p = dateParts(iso);
		if (!p) return '—';
		var opts = { day: 'numeric', month: 'short', year: 'numeric' };
		if (p.utc) opts.timeZone = 'UTC';
		return p.date.toLocaleDateString('en-GB', opts);
	}

	function dateTag(iso) {
		var p = dateParts(iso);
		if (!p) return '—';
		return '<time datetime="' + p.iso + '">' + escHtml(formatDate(iso)) + '</time>';
	}

	function displayName(a) {
		var credit = a && a.credit_name ? String(a.credit_name).trim() : '';
		var full = a && a.full_name ? String(a.full_name).trim() : '';
		return credit || full || '';
	}

	function formatAuthors(authors) {
		if (!authors || !authors.length) return '';
		return authors.map(function (a) { return displayName(a); }).filter(Boolean).join(', ');
	}

	// Same as formatAuthors, but links each name to its author profile page
	// when the article's author record carries an ORCID (unlinked otherwise).
	function formatAuthorsLinked(authors) {
		if (!authors || !authors.length) return '';
		return authors.map(function (a) {
			var name = escHtml(decodeEntities(displayName(a)));
			if (!name) return '';
			if (a.ORCID) {
				return '<a href="/authors/' + encodeURIComponent(a.ORCID) + '/">' + name + '</a>';
			}
			return name;
		}).filter(Boolean).join(', ');
	}

	function stripHtml(str) {
		if (str == null) return '';
		return String(str)
			.replace(/<[^>]*>/g, ' ')
			.replace(/&amp;/g, '&')
			.replace(/&lt;/g, '<')
			.replace(/&gt;/g, '>')
			.replace(/&quot;/g, '"')
			.replace(/&#39;/g, "'")
			.replace(/&nbsp;/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
	}

	function truncate(str, maxLen) {
		if (!str) return '';
		if (str.length <= maxLen) return str;
		return str.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
	}

	function yearFromDate(iso) {
		if (!iso) return '';
		var y = new Date(iso).getFullYear();
		return Number.isFinite(y) && y > 1900 ? String(y) : '';
	}

	function toISOStringSafe(value) {
		if (!value) return '';
		var d = new Date(value);
		if (!Number.isFinite(d.getTime())) return '';
		return d.toISOString();
	}

	function upsertMetaByName(name, value) {
		if (!value) return;
		var el = document.querySelector('meta[name="' + name + '"]');
		if (!el) {
			el = document.createElement('meta');
			el.setAttribute('name', name);
			document.head.appendChild(el);
		}
		el.setAttribute('content', value);
	}

	function upsertMetaByProperty(property, value) {
		if (!value) return;
		var el = document.querySelector('meta[property="' + property + '"]');
		if (!el) {
			el = document.createElement('meta');
			el.setAttribute('property', property);
			document.head.appendChild(el);
		}
		el.setAttribute('content', value);
	}

	function upsertCanonical(url) {
		if (!url) return;
		var el = document.querySelector('link[rel="canonical"]');
		if (!el) {
			el = document.createElement('link');
			el.setAttribute('rel', 'canonical');
			document.head.appendChild(el);
		}
		el.setAttribute('href', url);
	}

	// Normalized page URL: origin + pathname (with trailing slash), stripped of
	// query strings and hash fragments so canonical/og:url/JSON-LD stay stable
	// across ?utm_* or other tracking-param variants.
	function normalizedPageUrl() {
		var path = window.location.pathname;
		if (path.charAt(path.length - 1) !== '/') path += '/';
		return window.location.origin + path;
	}

	// Editorial content is opt-in (?include=editorial) and nested; fall back to
	// the legacy top-level field until the API change is confirmed deployed.
	function editorialSummary(a) {
		var e = a.editorial && a.editorial[0];
		return (e && e.summary_plain_english) || a.summary_plain_english || '';
	}

	function editorialTakeaways(a) {
		var e = a.editorial && a.editorial[0];
		return (e && e.takeaways) || '';
	}

	// Tags stripped and entities decoded in either order, like toPlainText() in
	// functions/_shared/meta.js, so the meta description this script sets matches
	// the one the Pages Function served.
	function plainText(str) {
		return stripHtml(decodeEntities(stripHtml(str)));
	}

	// Truncate on a word boundary. Same as truncate() in functions/_shared/meta.js.
	function truncateAtWord(text, maxLen) {
		var clean = String(text || '').replace(/\s+/g, ' ').trim();
		if (clean.length <= maxLen) return clean;
		var cut = clean.slice(0, maxLen);
		var lastSpace = cut.lastIndexOf(' ');
		return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim() + '…';
	}

	// First <p> long enough to read as a sentence (skips leading headings such as
	// "About this page"). Same as leadText() in functions/_shared/meta.js.
	function leadText(html) {
		var str = String(html || '');
		var re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
		var m;
		while ((m = re.exec(str))) {
			var text = plainText(m[1]);
			if (text.length >= 40) return text;
		}
		return plainText(str);
	}

	// Plain-English summary → takeaways → abstract. Same order as
	// descriptionSource() in functions/articles/[id].js.
	function articleDescriptionSource(a) {
		var e = a.editorial && a.editorial[0];
		var plain = leadText(stripListMarkers((e && e.summary_plain_english) || a.summary_plain_english));
		if (plain) return plain;
		var takeaways = plainText(stripListMarkers(e && e.takeaways));
		if (takeaways) return takeaways;
		return plainText(a.summary);
	}

	var META_DESCRIPTION_LEN = 160; // same as the Pages Function

	function articleDescription(a) {
		var summary = articleDescriptionSource(a);
		if (summary) return truncateAtWord(summary, META_DESCRIPTION_LEN);
		var subject = (a.subjects && a.subjects[0] && (a.subjects[0].subject_name || a.subjects[0].name)) || '';
		var fallback = 'Read this research article on ' + (subject || 'brain regeneration') +
			': summary, source details, related trials, and relevance signals.';
		return truncateAtWord(fallback, META_DESCRIPTION_LEN);
	}

	function browserTitle(a) {
		var title = stripHtml(a.title || 'Article');
		var context = [];
		if (a.container_title) context.push(stripHtml(a.container_title));
		var year = yearFromDate(a.published_date);
		if (year) context.push(year);
		var contextText = context.slice(0, 2).join(' · ');
		var parts = [title];
		if (contextText) parts.push(contextText);
		parts.push(siteTitle);
		return parts.filter(Boolean).join(' | ');
	}

	// Only runs when the Pages Function failed open (no server JSON-LD). Mirrors the
	// core of its ScholarlyArticle, so a fail-open page never contradicts a normal
	// one: the journal's publisher (not this site), DOI/PMID/PMCID identifiers, and
	// no dateModified (the API has none; discovery_date is when we indexed it).
	function updateStructuredData(a, pageUrl, descriptionText) {
		var existing = document.querySelectorAll('script[type="application/ld+json"]:not(#article-jsonld-dynamic)');
		for (var i = 0; i < existing.length; i++) {
			if (/"@type"\s*:\s*"ScholarlyArticle"/.test(existing[i].textContent)) return;
		}
		var el = document.getElementById('article-jsonld-dynamic');
		if (!el) {
			el = document.createElement('script');
			el.type = 'application/ld+json';
			el.id = 'article-jsonld-dynamic';
			document.head.appendChild(el);
		}

		var authors = (a.authors || []).map(function (author) {
			var name = plainText(displayName(author));
			if (!name) return null;
			var person = { '@type': 'Person', 'name': name };
			if (author.ORCID && /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(author.ORCID)) {
				person.url = window.location.origin + '/authors/' + author.ORCID.toUpperCase() + '/';
				person.sameAs = 'https://orcid.org/' + author.ORCID.toUpperCase();
			}
			return person;
		}).filter(Boolean);

		var data = {
			'@context': 'https://schema.org',
			'@type': 'ScholarlyArticle',
			'headline': plainText(a.title || ''),
			'url': pageUrl,
			'mainEntityOfPage': pageUrl
		};
		if (descriptionText) data.description = descriptionText;

		var publishedIso = toISOStringSafe(a.published_date);
		if (publishedIso) data.datePublished = publishedIso;
		if (authors.length) data.author = authors;
		if (a.publisher) data.publisher = { '@type': 'Organization', 'name': plainText(a.publisher) };
		if (a.container_title) data.isPartOf = { '@type': 'Periodical', 'name': plainText(a.container_title) };

		var identifiers = [['DOI', a.doi], ['PMID', a.pmid], ['PMCID', a.pmcid]]
			.filter(function (p) { return p[1]; })
			.map(function (p) { return { '@type': 'PropertyValue', 'propertyID': p[0], 'value': String(p[1]).trim() }; });
		if (identifiers.length) data.identifier = identifiers;

		var sourceLink = safeLink(a.link);
		if (sourceLink && sourceLink !== '#') data.sameAs = sourceLink;
		if (a.access) data.isAccessibleForFree = a.access === 'open';

		el.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
	}

	function updateRuntimeMetadata(a) {
		var pageUrl = normalizedPageUrl();
		var title = browserTitle(a);
		var descriptionText = articleDescription(a) || siteDesc;

		document.title = title;
		upsertCanonical(pageUrl);

		upsertMetaByName('description', descriptionText);
		upsertMetaByName('twitter:title', title);
		upsertMetaByName('twitter:description', descriptionText);
		upsertMetaByName('twitter:url', pageUrl);

		upsertMetaByProperty('og:title', title);
		upsertMetaByProperty('og:description', descriptionText);
		upsertMetaByProperty('og:url', pageUrl);
		upsertMetaByProperty('og:type', 'article');

		var publishedIso = toISOStringSafe(a.published_date);
		if (publishedIso) upsertMetaByProperty('article:published_time', publishedIso);
		// No article:modified_time — see updateStructuredData().

		updateStructuredData(a, pageUrl, descriptionText);
	}

	// ── SVG icons (inline, matches the mockup icon set) ──────────────────

	function icon(name, size) {
		size = size || 16;
		var paths = {
			external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
			quote:    '<path d="M3 21c3 0 7-1 7-8V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3"/><path d="M14 21c3 0 7-1 7-8V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3"/>',
			bookmark: '<path d="M19 21V5a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v16l7-4 7 4z"/>',
			share:    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/>',
			bell:     '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
			calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
			file:     '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
			lock:     '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
			unlock:   '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
			cpu:      '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
			flask:    '<path d="M9 2v6L4 18a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-5-10V2"/><path d="M9 2h6"/>',
			pin:      '<path d="M12 21s-7-7.5-7-12a7 7 0 0 1 14 0c0 4.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
			sparkle:  '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
			history:  '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
			alert:    '<path d="M10.3 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
		};
		var d = paths[name] || '';
		return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" ' +
			'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ' +
			'aria-hidden="true" style="display:inline-block;vertical-align:-2px;flex-shrink:0">' +
			d + '</svg>';
	}

	// ── ML predictions processing ─────────────────────────────────────────
	// The API returns a flat list of predictions: { algorithm, probability_score, predicted_relevant, subject: {name} }
	// We group by subject name and render one row per subject.
	function groupPredictions(preds) {
		if (!preds || !preds.length) return [];
		var bySubject = {};
		var subjectOrder = [];
		preds.forEach(function (p) {
			var subjectName = (p.subject && (p.subject.subject_name || p.subject.name)) || 'General';
			if (!bySubject[subjectName]) {
				bySubject[subjectName] = [];
				subjectOrder.push(subjectName);
			}
			bySubject[subjectName].push(p);
		});
		return subjectOrder.map(function (name) {
			var algos = bySubject[name];
			// Sort by id descending to get latest run per algo
			var latestByAlgo = {};
			algos.forEach(function (p) {
				var algo = p.algorithm || 'ML';
				var existing = latestByAlgo[algo];
				if (!existing || (p.id || 0) > (existing.id || 0)) {
					latestByAlgo[algo] = p;
				}
			});
			var latest = Object.keys(latestByAlgo).map(function (k) { return latestByAlgo[k]; });
			var passCount = latest.filter(function (p) { return p.predicted_relevant && (p.probability_score || 0) >= 0.8; }).length;
			var passes = passCount >= Math.ceil(latest.length / 2);
			return { subject: name, algorithms: latest, passes: passes };
		});
	}

	// ── Render blocks ─────────────────────────────────────────────────────

	function renderRetractedBanner() {
		return '<div class="retracted-banner" role="alert">' +
			'<span class="retracted-banner__icon">' + icon('alert', 22) + '</span>' +
			'<div>' +
				'<p class="retracted-banner__title">Retracted</p>' +
				'<p class="retracted-banner__body">This article has been retracted by the publisher. ' +
				'The findings should not be cited as evidence.</p>' +
			'</div></div>';
	}

	function renderArticleHeader(a) {
		var kind = a.article_type || a.kind || 'article';
		var kindLabel = kind === 'science paper' || kind === 'science_paper' ? 'Science paper' : 'Article';
		var authors   = formatAuthorsLinked(a.authors);
		return '<header>' +
			'<div class="article-eyebrow">' +
				'<span>' + escHtml(kindLabel) + '</span>' +
				'<span class="dot" aria-hidden="true"></span>' +
				'<span class="muted">Indexed ' + dateTag(a.discovery_date || a.added_date) + '</span>' +
				'<span class="dot" aria-hidden="true"></span>' +
				'<span class="muted">ID #' + escHtml(String(a.article_id || a.id || '')) + '</span>' +
			'</div>' +
			'<h1 class="article-title">' + escHtmlAllowSafeTags(decodeEntities(a.title)) + '</h1>' +
			(authors ? '<p class="article-authors">' + authors + '</p>' : '') +
			'<p class="article-source">' +
				(a.container_title ? '<strong>' + escHtml(decodeEntities(a.container_title)) + '</strong> · ' : '') +
				(a.publisher ? escHtml(decodeEntities(a.publisher)) + ' · ' : '') +
				'Published ' + dateTag(a.published_date) +
			'</p>' +
		'</header>';
	}

	function renderMetaInline(a) {
		var accessIcon = a.access === 'open' ? icon('unlock', 14) : icon('lock', 14);
		var accessBadge = a.access === 'open'
			? '<span class="badge access-badge open">Open access</span>'
			: '<span class="badge access-badge restricted">Restricted</span>';
		return '<div class="meta-inline">' +
			(a.doi ? '<span class="meta-inline__cell">' + icon('file', 14) + ' DOI <span class="mono">' + escHtml(a.doi) + '</span></span>' : '') +
			'<span class="meta-inline__cell">' + icon('calendar', 14) + ' Published <strong>' + dateTag(a.published_date) + '</strong></span>' +
			'<span class="meta-inline__cell">' + icon('history', 14) + ' Indexed <strong>' + dateTag(a.discovery_date || a.added_date) + '</strong></span>' +
			'<span class="meta-inline__cell">' + accessIcon + ' ' + accessBadge + '</span>' +
		'</div>';
	}

	function renderActionRow(a) {
		var doiHref = a.doi ? 'https://doi.org/' + encodeURIComponent(a.doi) : safeLink(a.link);
		return '<div class="action-row">' +
			'<a class="btn-amber" href="' + escHtml(safeLink(a.link)) + '" target="_blank" rel="noopener noreferrer">' +
				icon('external', 16) + ' Read full article' +
			'</a>' +
			(a.doi ? '<a class="btn btn--ghost" href="' + escHtml(doiHref) + '" target="_blank" rel="noopener noreferrer">' + icon('file', 14) + ' DOI</a>' : '') +
			'<button class="btn btn--ghost" id="article-share-btn" aria-label="Share">' + icon('share', 14) + ' Share</button>' +
		'</div>';
	}

	// Allowlist sanitiser for API-supplied HTML (editorial summaries).
	var SUMMARY_TAGS = {
		H2: 1, H3: 1, H4: 1, H5: 1, P: 1, BR: 1, UL: 1, OL: 1, LI: 1, STRONG: 1, B: 1, EM: 1, I: 1,
		A: 1, TABLE: 1, CAPTION: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, BLOCKQUOTE: 1, SUP: 1, SUB: 1
	};
	var SUMMARY_DROP = { SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, SVG: 1, MATH: 1, TEMPLATE: 1, FORM: 1 };

	function sanitizeSummaryHtml(html) {
		var doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
		var out = document.createElement('div');
		(function walk(src, dest) {
			Array.prototype.forEach.call(src.childNodes, function (node) {
				if (node.nodeType === 3) { dest.appendChild(document.createTextNode(node.nodeValue)); return; }
				if (node.nodeType !== 1) return;
				var tag = node.tagName.toUpperCase();
				if (SUMMARY_DROP[tag]) return;
				if (!SUMMARY_TAGS[tag]) { walk(node, dest); return; } // unwrap unknown tags, keep text
				var el = document.createElement(tag.toLowerCase());
				if (tag === 'A') {
					var href = safeLink(node.getAttribute('href'));
					if (href === '#') { walk(node, dest); return; }
					el.setAttribute('href', href);
					el.setAttribute('target', '_blank');
					el.setAttribute('rel', 'noopener noreferrer nofollow');
				} else if (tag === 'OL') {
					if (/^\d{1,9}$/.test(node.getAttribute('start') || '')) el.setAttribute('start', node.getAttribute('start'));
				} else if (tag === 'TH' || tag === 'TD') {
					['colspan', 'rowspan'].forEach(function (n) {
						if (/^\d{1,2}$/.test(node.getAttribute(n) || '')) el.setAttribute(n, node.getAttribute(n));
					});
				}
				walk(node, el);
				dest.appendChild(el);
			});
		})(doc.body, out);
		// Wrap tables so wide ones scroll on mobile instead of breaking layout.
		Array.prototype.forEach.call(out.querySelectorAll('table'), function (t) {
			var w = document.createElement('div');
			w.className = 'plain-english__table';
			t.parentNode.insertBefore(w, t);
			w.appendChild(t);
		});
		return out.innerHTML;
	}

	// Editorial text is either HTML (block tags, links, attributes: kept as is,
	// through the sanitiser) or plain text, possibly with inline <i>/<sup>/…,
	// where editors may write Markdown lists: escaped, then lists only
	// (BR.markdownLists), then the same sanitiser.
	function editorialHtml(value) {
		var str = String(value);
		if (markdownLists && hasHtml && !hasHtml(str)) str = markdownLists(str);
		return sanitizeSummaryHtml(str);
	}

	function renderPlainEnglish(summary, takeaways) {
		if (!summary && !takeaways) return '';
		return '<div class="plain-english">' +
			'<span class="plain-english__label">' + icon('sparkle', 12) + ' AI generated</span>' +
			(takeaways ?
				'<div class="plain-english__takeaways">' +
					'<h3 class="plain-english__subhead">Key takeaways</h3>' +
					'<div class="plain-english__body">' + editorialHtml(takeaways) + '</div>' +
				'</div>' : '') +
			(summary ? '<div class="plain-english__summary">' +
				(takeaways ? '<h3 class="plain-english__subhead">Summary</h3>' : '') +
				'<div class="plain-english__body">' + editorialHtml(summary) + '</div>' +
			'</div>' : '') +
		'</div>';
	}

	// Subjects link to their page; categories link to the research-papers table
	// filtered by that category (BR.subjectUrl / BR.categoryUrl, br-utils.js).
	function renderSubjects(a) {
		var subjects   = a.subjects   || [];
		var categories = a.categories || a.team_categories || [];
		if (!subjects.length && !categories.length) return '';
		var out = '';
		if (subjects.length) {
			out += '<div class="tag-list">';
			subjects.forEach(function (s) {
				var name = escHtml(decodeEntities(s.subject_name || s.name || s));
				var url  = subjectUrl(s);
				if (url) {
					out += '<a class="tag-item" href="' + escHtml(url) + '">' + name + '</a>';
				} else {
					out += '<span class="tag-item">' + name + '</span>';
				}
			});
			out += '</div>';
		}
		if (categories.length) {
			out += '<div class="tag-list">';
			categories.forEach(function (c) {
				var name = escHtml(decodeEntities(c.category_name || c.slug || c));
				var url  = categoryUrl(c.id, subjects, 'papers');
				if (url) {
					out += '<a class="tag-item tag-item--team" href="' + escHtml(url) + '" title="Research papers in ' + name + '"># ' + name + '</a>';
				} else {
					out += '<span class="tag-item tag-item--team"># ' + name + '</span>';
				}
			});
			out += '</div>';
		}
		return out;
	}

	function renderMLWidget(grouped) {
		if (!grouped || !grouped.length) return '';
		var rows = grouped.map(function (g) {
			var verdictCls = g.passes ? 'ml-row__verdict--pass' : 'ml-row__verdict--fail';
			var verdictLabel = g.passes ? 'Relevant' : 'Below threshold';
			var algos = g.algorithms.map(function (al) {
				var score = al.probability_score || 0;
				var pct   = Math.round(score * 100);
				var low   = score < 0.8;
				return '<div class="ml-algo">' +
					'<span>' + escHtml(decodeEntities(al.algorithm || 'ML')) + '</span>' +
					'<span class="ml-algo__bar"><span class="ml-algo__bar-fill' + (low ? ' ml-algo__bar-fill--low' : '') + '" style="width:' + pct + '%"></span></span>' +
					'<span class="ml-algo__pct' + (low ? ' ml-algo__pct--low' : '') + '">' + pct + '%</span>' +
				'</div>';
			}).join('');
			return '<div class="ml-row">' +
				'<div class="ml-row__head"><p class="ml-row__subject">' + escHtml(decodeEntities(g.subject)) + '</p></div>' +
				'<span class="ml-row__verdict ' + verdictCls + '">' +
					'<span class="dot" aria-hidden="true"></span>' + escHtml(verdictLabel) +
				'</span>' +
				(algos ? '<div class="ml-algos">' + algos + '</div>' : '') +
			'</div>';
		}).join('');

		return '<div class="ml-widget">' +
			'<div class="ml-widget__head">' +
				'<p class="ml-widget__title">' + icon('cpu', 12) + ' ML relevance</p>' +
			'</div>' +
			'<p class="ml-widget__caption">Scored by independent algorithms. Threshold 0.8.</p>' +
			'<a class="ml-widget__help" href="/relevancy-scores/">How these scores are calculated</a>' +
			rows +
		'</div>';
	}

	function renderAsideCitation(a) {
		var rows = '';
		if (a.doi) {
			rows += '<dt>DOI</dt><dd class="mono"><a href="https://doi.org/' + encodeURIComponent(a.doi) + '" target="_blank" rel="noopener noreferrer">' + escHtml(a.doi) + '</a></dd>';
		}
		if (a.container_title) {
			rows += '<dt>Journal</dt><dd style="font-style:italic">' + escHtml(decodeEntities(a.container_title)) + '</dd>';
		}
		if (a.publisher) {
			rows += '<dt>Publisher</dt><dd>' + escHtml(decodeEntities(a.publisher)) + '</dd>';
		}
		if (a.sources && a.sources.length) {
			rows += '<dt>Sources</dt><dd>' + escHtml(decodeEntities(a.sources.join(' · '))) + '</dd>';
		}
		return '<div class="aside-card">' +
			'<p class="aside-card__label">Citation &amp; access</p>' +
			'<dl>' + rows + '</dl>' +
		'</div>';
	}

	function renderSubscribeCTA(a) {
		var areaName = (a.subjects && a.subjects[0] && (a.subjects[0].subject_name || a.subjects[0].name)) || 'this area';
		return '<div class="aside-card aside-card--tint">' +
			'<p class="aside-card__label">' + icon('bell', 12) + ' Stay informed</p>' +
			'<p class="aside-card__body">Get a weekly digest of new <strong>' + escHtml(decodeEntities(areaName)) + '</strong> papers.</p>' +
			'<a href="/subscribe/" class="btn-outline-teal" style="font-size:13px;padding:7px 16px;">Subscribe to digest ' + icon('external', 14) + '</a>' +
		'</div>';
	}

	function renderRelatedTrials(trials) {
		if (!trials || !trials.length) return '';
		var cards = trials.map(function (t) {
			var title  = t.title || '';
			// Prefer our own trial page; fall back to the registry link for
			// records without a trial_id.
			var internal = t.trial_id != null && /^\d+$/.test(String(t.trial_id));
			var href   = internal ? '/trials/' + t.trial_id + '/' : (safeLink(t.link) || '#');
			// Extract NCT ID from the ClinicalTrials.gov link if present
			var nct    = '';
			if (t.link) {
				var m = String(t.link).match(/NCT\d+/i);
				if (m) nct = m[0].toUpperCase();
			}

			return '<a class="related-trial" href="' + escHtml(href) + '"' + (internal ? '' : ' target="_blank" rel="noopener noreferrer"') + '>' +
				'<div class="related-trial__head">' +
					'<p class="related-trial__title">' + escHtmlAllowSafeTags(decodeEntities(title)) + '</p>' +
				'</div>' +
				(nct ? '<p class="related-trial__nct">' + escHtml(nct) + '</p>' : '') +
			'</a>';
		}).join('');

		return '<section class="article-section">' +
			'<div class="article-section__head">' +
				'<h2>' + icon('flask', 12) + ' Related trials</h2>' +
			'</div>' +
			'<p style="font-family:var(--font-heading);font-size:13px;color:var(--color-muted);margin:-8px 0 14px;">Clinical trials referenced in the abstract</p>' +
			'<div class="related-trials-grid">' + cards + '</div>' +
		'</section>';
	}

	// Home / {primary subject's papers page} / article. The Pages Function emits the
	// matching BreadcrumbList from the same map and the same rule (lowest rank,
	// papers page before landing page), so the two agree. No linked subject → no
	// breadcrumb (and no BreadcrumbList).
	function renderBreadcrumb(a) {
		var subject = primarySubject(a.subjects);
		if (!subject) return '';
		return '<nav class="breadcrumb-nav article-breadcrumb" aria-label="Breadcrumb">' +
			'<a href="/">Home</a>' +
			'<span class="separator" aria-hidden="true">/</span>' +
			'<a href="' + escHtml(subject.papers || subject.url) + '">' + escHtml(decodeEntities(subject.name)) + '</a>' +
			'<span class="separator" aria-hidden="true">/</span>' +
			'<span class="current" aria-current="page">' + escHtml(plainText(a.title || '')) + '</span>' +
		'</nav>';
	}

	function renderArticle(a) {
		var mlGrouped = groupPredictions(a.ml_predictions);
		var summary   = editorialSummary(a);
		var takeaways = editorialTakeaways(a);
		var trials    = a.clinical_trials || [];

		var main = renderArticleHeader(a) +
			renderMetaInline(a) +
			renderActionRow(a);

		if (summary || takeaways) {
			main += '<section class="article-section">' +
				renderPlainEnglish(summary, takeaways) +
			'</section>';
		}

		var subjects = renderSubjects(a);
		if (subjects) {
			main += '<section class="article-section">' +
				'<div class="article-section__head"><h2>Subjects</h2></div>' +
				subjects +
			'</section>';
		}

		main += renderRelatedTrials(trials);

		main += '<p class="article-provenance">' +
			'Found via ' + escHtml(decodeEntities((a.sources || []).join(' · ')) || 'GregoryAi') + '. ' +
			'Indexed automatically by GregoryAi; tags reviewed by curators.' +
			'<a href="/contact/">Suggest a correction →</a>' +
		'</p>';

		var aside = renderAsideCitation(a) +
			(mlGrouped.length ? renderMLWidget(mlGrouped) : '') +
			renderSubscribeCTA(a);

		return renderBreadcrumb(a) +
			(a.retracted ? renderRetractedBanner() : '') +
			'<div class="article-grid">' +
				'<div class="article-grid__main">' + main + '</div>' +
				'<aside class="article-grid__aside">' + aside + '</aside>' +
			'</div>';
	}

	// ── Share button ──────────────────────────────────────────────────────

	function initShareButton() {
		var btn = document.getElementById('article-share-btn');
		if (!btn) return;
		btn.addEventListener('click', function () {
			if (navigator.share) {
				navigator.share({
					title: document.title,
					url:   window.location.href,
				}).catch(function () { /* user cancelled */ });
			} else {
				navigator.clipboard.writeText(window.location.href).then(function () {
					btn.textContent = 'Copied!';
					setTimeout(function () {
						btn.innerHTML = icon('share', 14) + ' Share';
					}, 2000);
				}).catch(function () {
					btn.textContent = 'Copy link';
					setTimeout(function () {
						btn.innerHTML = icon('share', 14) + ' Share';
					}, 2000);
				});
			}
		});
	}

	// ── State ─────────────────────────────────────────────────────────────

	function showLoading() {
		loading.hidden = false;
		errorEl.hidden = true;
		content.hidden = true;
	}

	function showError() {
		loading.hidden = true;
		errorEl.hidden = false;
		content.hidden = true;
	}

	function showContent(html) {
		loading.hidden = true;
		errorEl.hidden = true;
		content.innerHTML = html;
		content.hidden = false;
		initShareButton();
	}

	// ── Fetch ─────────────────────────────────────────────────────────────

	function fetchArticle(id) {
		showLoading();
		var url = apiBase + '/articles/' + encodeURIComponent(id) + '/?format=json&include=editorial';
		fetch(url, { headers: { 'Accept': 'application/json' } })
			.then(function (resp) {
				if (!resp.ok) throw new Error('HTTP ' + resp.status);
				return resp.json();
			})
			.then(function (article) {
				updateRuntimeMetadata(article);
				showContent(renderArticle(article));
			})
			.catch(function () {
				showError();
			});
	}

	// ── Init ──────────────────────────────────────────────────────────────

	if (retryBtn) {
		retryBtn.addEventListener('click', function () {
			if (articleId) fetchArticle(articleId);
		});
	}

	if (!articleId) {
		// No numeric ID in URL — show error
		showError();
	} else {
		fetchArticle(articleId);
	}

}());
