/* br-utils.js — shared helpers for Brain Regeneration feed/widget scripts.
 *
 * Exposes a single global, window.BR, consumed by research-feed.js,
 * trials-feed.js, research-spotlight.js and the inline scripts on the
 * homepage and conditions list. Loaded synchronously in <head>
 * (partials/head.html) so it is available to both inline page scripts and
 * the deferred feed scripts.
 *
 * Pure helpers + a tiny localStorage cache factory. No DOM/network side
 * effects at load time.
 */
(function (window) {
	'use strict';

	// Escape a string for safe insertion into HTML text or double-quoted attributes.
	function escHtml(str) {
		if (str == null) return '';
		return String(str)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&#39;');
	}

	// Decode HTML entities in API-provided text (the API returns e.g. journal
	// names as "Leukemia &amp; Lymphoma"). Run this BEFORE escHtml at the
	// insertion point — escaping a raw API value directly would double-encode it
	// and render the literal "&amp;". Uses a detached <textarea>, which is safe:
	// it is never inserted into the document and the result is always re-escaped.
	var _decodeEl;
	function decodeEntities(str) {
		if (str == null || str === '') return '';
		if (!_decodeEl) _decodeEl = document.createElement('textarea');
		_decodeEl.innerHTML = String(str);
		return _decodeEl.value;
	}

	// Escape a string like escHtml, but let a small allowlist of attribute-free
	// inline tags through unescaped — the API sometimes carries <i>/<sup>/<sub>/
	// <s>/<b>/<scp> in titles (species names, isotopes, corrections, small-caps
	// acronyms). Safe by construction: everything is escaped first, then only
	// exact "&lt;tag&gt;"/"&lt;/tag&gt;" sequences (no attributes possible) are
	// unescaped back into real tags, so no other markup can slip through.
	var SAFE_INLINE_TAGS = ['b', 'i', 's', 'sup', 'sub', 'scp'];
	var safeInlineTagPattern = new RegExp('&lt;(/?)(' + SAFE_INLINE_TAGS.join('|') + ')&gt;', 'gi');
	function escHtmlAllowSafeTags(str) {
		return escHtml(str).replace(safeInlineTagPattern, '<$1$2>');
	}

	// Strip HTML tags, decode the handful of entities our API returns, collapse whitespace.
	function stripHtml(str) {
		if (!str) return '';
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

	// Truncate to `limit` chars on a word boundary, appending an ellipsis.
	// Operates on the string as given — strip first if the input may contain HTML.
	function truncate(str, limit) {
		var s = String(str == null ? '' : str);
		if (s.length <= limit) return s;
		var cut = s.lastIndexOf(' ', limit);
		return s.slice(0, cut > 0 ? cut : limit) + '…';
	}

	// Trailing-edge debounce that preserves `this` and arguments.
	function debounce(fn, ms) {
		var t;
		return function () {
			var ctx = this, args = arguments;
			clearTimeout(t);
			t = setTimeout(function () { fn.apply(ctx, args); }, ms);
		};
	}

	// Format an ISO date as a short en-GB date (e.g. "5 Mar 2025").
	function formatDate(iso, opts) {
		if (!iso) return '';
		return new Date(iso).toLocaleDateString('en-GB', opts || { year: 'numeric', month: 'short', day: 'numeric' });
	}

	function slugify(str) {
		return (str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
	}

	// Return a safe http(s) URL or '#' for anything else (javascript:, data:, malformed).
	function safeLink(url) {
		if (!url) return '#';
		try {
			var parsed = new URL(String(url));
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '#';
			return parsed.href;
		} catch (e) { return '#'; }
	}

	// Author photos: the {"<ORCID iD>": {src, src2x, credit}} map a template puts in a
	// mount's data-avatars attribute (partials/authors/avatar-map.html). Missing or
	// malformed → {} (everyone gets initials).
	function readAvatars(el) {
		try {
			var map = JSON.parse((el && el.getAttribute('data-avatars')) || '{}');
			return map && typeof map === 'object' ? map : {};
		} catch (e) { return {}; }
	}

	// The inside of an avatar disc: the author's photo when the map has one for their
	// ORCID iD, otherwise the escaped initials. Mirrors partials/authors/avatar.html.
	function avatarHtml(avatars, orcid, initials) {
		var av = avatars && orcid ? avatars[String(orcid).trim().toUpperCase()] : null;
		if (!av || !av.src) return escHtml(initials || '');
		return '<img class="br-avatar-img" src="' + escHtml(av.src) + '"' +
			(av.src2x ? ' srcset="' + escHtml(av.src) + ' 1x, ' + escHtml(av.src2x) + ' 2x"' : '') +
			' width="112" height="112" alt="" loading="lazy" decoding="async"' +
			(av.credit ? ' title="' + escHtml(av.credit) + '"' : '') + '>';
	}

	// Fire a Umami custom event for an executed search, carrying the actual
	// query words/expressions the visitor typed. No-ops when the query is
	// empty (nothing to report) or Umami isn't loaded, and skips re-firing
	// when the query is unchanged from the last call for this event name —
	// feeds re-run their search function on every unrelated filter change
	// (phase, status, sort…), and only a new/changed keyword is worth an event.
	var _lastTrackedQuery = {};
	function trackSearch(eventName, query, context) {
		query = (query == null) ? '' : String(query).trim();
		if (!query) return;
		// Umami's script is deferred and may not be loaded yet when an early
		// search fires — bail out without touching the dedupe cache so that
		// search still gets tracked once Umami becomes available.
		if (typeof window.umami === 'undefined' || typeof window.umami.track !== 'function') return;
		if (_lastTrackedQuery[eventName] === query) return;
		_lastTrackedQuery[eventName] = query;
		var payload = { query: query };
		if (context) payload.context = context;
		window.umami.track(eventName, payload);
	}

	// makeCache(prefix, ttlMs) → { get(key), set(key, data) }
	// Namespaced, TTL-expiring localStorage wrapper. Keys are stored as
	// prefix + key; entries carry a timestamp and expire after ttl. Tolerant of
	// quota errors / private mode (set is a no-op, get returns null).
	function makeCache(prefix, ttl) {
		// Only null/undefined gets the default prefix; '' means "no prefix"
		// (call sites that pass fully-qualified keys rely on this).
		prefix = (prefix == null) ? 'br:' : prefix;
		ttl = ttl || (60 * 60 * 1000);
		return {
			get: function (key) {
				try {
					var raw = localStorage.getItem(prefix + key);
					if (!raw) return null;
					var entry = JSON.parse(raw);
					if (Date.now() - entry.ts > ttl) {
						localStorage.removeItem(prefix + key);
						return null;
					}
					return entry.data;
				} catch (e) { return null; }
			},
			set: function (key, data) {
				try {
					localStorage.setItem(prefix + key, JSON.stringify({ ts: Date.now(), data: data }));
				} catch (e) { /* quota exceeded / private mode — ignore */ }
			}
		};
	}

	// ── Subject / category links ──────────────────────────────────────────
	// window.__SUBJECT_LINKS__ is emitted at build time by partials/subject-links.html:
	// { "<subject_id>": { name, url, papers, trials, categories: [ids] } }.
	// Pages that don't emit it get null from every helper, so callers fall back to
	// plain (unlinked) labels.

	function subjectLinks() { return window.__SUBJECT_LINKS__ || {}; }

	// s: an API subject object ({ id, subject_name }), an id, or a name.
	function subjectEntry(s) {
		if (s == null) return null;
		var links = subjectLinks();
		var id = typeof s === 'object' ? s.id : (/^\d+$/.test(String(s)) ? s : null);
		if (id != null && links[String(id)]) return links[String(id)];
		var name = typeof s === 'object' ? (s.subject_name || s.name) : (id == null ? s : null);
		if (!name) return null;
		name = String(name).toLowerCase().trim();
		for (var k in links) {
			if (links[k].name && links[k].name.toLowerCase().trim() === name) return links[k];
		}
		return null;
	}

	function subjectUrl(s) {
		var e = subjectEntry(s);
		return e ? e.url : null;
	}

	// One subject for a record that has several (breadcrumbs): among the record's
	// subjects that have a page on this site, the entry with the lowest `rank`
	// (conditions before research areas; see partials/subject-links.html).
	// Returns { name, url, papers, rank } or null. Keep in step with primarySubjectLink() in
	// functions/_shared/meta.js, which builds the matching BreadcrumbList.
	function primarySubject(subjects) {
		var best = null;
		(subjects || []).forEach(function (s) {
			var e = subjectEntry(s);
			if (!e || !e.url) return;
			var rank = isFinite(Number(e.rank)) ? Number(e.rank) : Infinity;
			if (!best || rank < best.rank) best = { name: e.name, url: e.url, papers: e.papers, rank: rank };
		});
		return best;
	}

	// The table filtered to one category. kind: 'papers' (any category works:
	// research-feed.js resolves names it doesn't curate) or 'trials' (only
	// curated categories, because the trials filter only offers those).
	// Prefers one of `subjects` (the record's own subjects), and among them one
	// that curates the category; failing that, any subject that curates it.
	function categoryUrl(categoryId, subjects, kind) {
		if (categoryId == null || categoryId === '') return null;
		kind = kind === 'trials' ? 'trials' : 'papers';
		var id = Number(categoryId);
		function usable(e) { return !!(e && e[kind]); }
		function curates(e) { return (e.categories || []).indexOf(id) !== -1; }
		var own = (subjects || []).map(subjectEntry).filter(usable);
		var pick = own.filter(curates)[0] || (kind === 'papers' ? own[0] : null);
		if (!pick) {
			var links = subjectLinks();
			for (var k in links) {
				if (usable(links[k]) && curates(links[k])) { pick = links[k]; break; }
			}
		}
		return pick ? pick[kind] + '?category=' + encodeURIComponent(id) : null;
	}

	// ── Markdown lists in editorial text ─────────────────────────────────
	//
	// Editors write takeaways and plain-English summaries as plain text and may
	// use Markdown lists. Only lists are supported: "- ", "* " or "+ " lines
	// become <ul>, "1. " or "1) " lines become <ol>. Lists are flat (an indented
	// marker joins the same list); an indented line under an item continues it,
	// and blank lines between items of one list keep it going.
	//
	// Two guards against text that only looks like a list, as in CommonMark:
	// a numbered line interrupts running text only when it is "1." (so a line
	// that opens with a year, "1990. was…", stays text), and a star followed by
	// a p-value ("* p<0.05 vs control") is a significance footnote, not a bullet.
	// Keep listLines() in step with the copy in functions/_shared/meta.js.
	var MD_BULLET = /^\s*([-*+])\s+(.*)$/;
	var MD_NUMBER = /^\s*(\d{1,9})[.)]\s+(.*)$/;
	var P_VALUE = /^p\s*[<>=≤≥]/i;

	// One entry per line: { kind: 'ul' | 'ol' | null, start, text, line }.
	function listLines(str) {
		var prev = null; // kind of the previous non-blank line
		var prevBlank = true;
		return String(str).replace(/\r\n?/g, '\n').split('\n').map(function (line) {
			var m = MD_BULLET.exec(line), entry = { kind: null, line: line };
			if (m && !(m[1] === '*' && P_VALUE.test(m[2]))) {
				entry.kind = 'ul';
				entry.text = m[2];
			} else if ((m = MD_NUMBER.exec(line))) {
				var start = parseInt(m[1], 10);
				if (start === 1 || prevBlank || prev === 'ol') {
					entry.kind = 'ol';
					entry.start = start;
					entry.text = m[2];
				}
			}
			var blank = /^\s*$/.test(line);
			if (!blank) prev = entry.kind;
			prevBlank = blank;
			return entry;
		});
	}

	// Escape for the Markdown path: like escHtmlAllowSafeTags (attribute-free
	// <b>/<i>/<em>/<strong>/<sup>/<sub>/<s>/<scp> come through), but an "&" that
	// already starts an entity ("&amp;", "&#8217;") is left alone, so the
	// sanitiser decodes it once, as it did before this path existed.
	// The tags are picked out of the raw text before escaping, so an escaped
	// "&lt;b&gt;" in the source stays literal text.
	var MD_INLINE_TAG = /(<\/?(?:b|i|em|strong|sup|sub|s|scp)>)/i;
	function escEditorial(str) {
		return String(str).split(MD_INLINE_TAG).map(function (part, i) {
			if (i % 2) return part.toLowerCase();
			return part
				.replace(/&(?!(?:[a-z][a-z0-9]*|#\d{1,7}|#x[0-9a-f]{1,6});)/gi, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;')
				.replace(/"/g, '&quot;')
				.replace(/'/g, '&#39;');
		}).join('');
	}

	// Does this text need the HTML path (markup beyond the inline tags above:
	// block tags, links, attributes, comments)? Then lists are left to its HTML.
	var ANY_TAG = /<!--|<\/?[a-z][a-z0-9]*\b[^>]*>/gi;
	var PLAIN_INLINE_TAG = /^<\/?(?:b|i|em|strong|sup|sub|s|scp)>$/i;
	function hasHtml(str) {
		var m = String(str == null ? '' : str).match(ANY_TAG) || [];
		return m.some(function (t) { return !PLAIN_INLINE_TAG.test(t); });
	}

	// Plain text with Markdown lists → HTML. Escapes first (escEditorial), then
	// adds list markup only; lines that aren't list items come back otherwise
	// unchanged. The result still goes through the page's sanitiser.
	function markdownLists(str) {
		if (str == null || str === '') return '';
		var out = [];
		var list = null; // { tag, start, items: [] }
		var pendingBlank = 0;
		function close() {
			if (!list) return;
			out.push('<' + list.tag + (list.start != null ? ' start="' + list.start + '"' : '') + '>' +
				list.items.map(function (t) { return '<li>' + t + '</li>'; }).join('') +
				'</' + list.tag + '>');
			list = null;
		}
		listLines(str).forEach(function (e) {
			var line = escEditorial(e.line);
			if (e.kind) {
				if (list && list.tag !== e.kind) close();
				if (!list) list = { tag: e.kind, start: e.kind === 'ol' && e.start !== 1 ? e.start : null, items: [] };
				list.items.push(escEditorial(e.text).trim());
				pendingBlank = 0;
				return;
			}
			if (list && /^\s*$/.test(line)) { pendingBlank++; return; }
			if (list && !pendingBlank && /^\s+\S/.test(line)) {
				list.items[list.items.length - 1] += ' ' + line.trim();
				return;
			}
			close();
			for (; pendingBlank > 0; pendingBlank--) out.push('');
			out.push(line);
		});
		close();
		return out.join('\n');
	}

	// The same text with list markers dropped, for places that want the words
	// without the list (meta descriptions). Same line rules as markdownLists.
	function stripListMarkers(str) {
		if (str == null) return '';
		return listLines(str).map(function (e) { return e.kind ? e.text : e.line; }).join('\n');
	}

	window.BR = Object.assign(window.BR || {}, {
		escHtml: escHtml,
		escHtmlAllowSafeTags: escHtmlAllowSafeTags,
		decodeEntities: decodeEntities,
		stripHtml: stripHtml,
		truncate: truncate,
		debounce: debounce,
		formatDate: formatDate,
		slugify: slugify,
		safeLink: safeLink,
		readAvatars: readAvatars,
		avatarHtml: avatarHtml,
		makeCache: makeCache,
		trackSearch: trackSearch,
		subjectUrl: subjectUrl,
		primarySubject: primarySubject,
		categoryUrl: categoryUrl,
		markdownLists: markdownLists,
		stripListMarkers: stripListMarkers,
		hasHtml: hasHtml
	});
})(window);
