// node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { stripListMarkers as metaStrip } from '../functions/_shared/meta.js';

// br-utils.js is a browser script that sets window.BR; run it in a sandbox.
const src = readFileSync(new URL('../themes/brain-regeneration/static/js/br-utils.js', import.meta.url), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(src, sandbox);
const { markdownLists, stripListMarkers } = sandbox.window.BR;

test('text without lists comes back escaped and otherwise unchanged', () => {
	assert.equal(markdownLists('Plain words.\nSecond line, 5 - 3 = 2.'), 'Plain words.\nSecond line, 5 - 3 = 2.');
	assert.equal(markdownLists('A & B <i>x</i> "q"'), 'A &amp; B &lt;i&gt;x&lt;/i&gt; &quot;q&quot;');
	assert.equal(markdownLists(''), '');
	assert.equal(markdownLists(null), '');
});

test('bulleted lists become <ul>', () => {
	assert.equal(markdownLists('- one\n- two'), '<ul><li>one</li><li>two</li></ul>');
	assert.equal(markdownLists('* one\n+ two'), '<ul><li>one</li><li>two</li></ul>');
});

test('numbered lists become <ol>, keeping a start other than 1', () => {
	assert.equal(markdownLists('1. one\n2) two'), '<ol><li>one</li><li>two</li></ol>');
	assert.equal(markdownLists('3. three\n4. four'), '<ol start="3"><li>three</li><li>four</li></ol>');
});

test('text around a list stays as it was', () => {
	assert.equal(
		markdownLists('Intro:\n- a\n- b\n\nAfter.'),
		'Intro:\n<ul><li>a</li><li>b</li></ul>\n\nAfter.'
	);
});

test('blank lines between items keep one list; indented lines continue an item', () => {
	assert.equal(markdownLists('- a\n\n- b'), '<ul><li>a</li><li>b</li></ul>');
	assert.equal(markdownLists('- a\n  more\n- b'), '<ul><li>a more</li><li>b</li></ul>');
});

test('switching marker type starts a new list', () => {
	assert.equal(markdownLists('- a\n1. b'), '<ul><li>a</li></ul>\n<ol><li>b</li></ol>');
});

test('HTML inside items is escaped, never passed through', () => {
	assert.equal(
		markdownLists('- <script>alert(1)</script>\n- <img src=x onerror=alert(1)>'),
		'<ul><li>&lt;script&gt;alert(1)&lt;/script&gt;</li><li>&lt;img src=x onerror=alert(1)&gt;</li></ul>'
	);
});

test('CRLF line endings work', () => {
	assert.equal(markdownLists('- a\r\n- b'), '<ul><li>a</li><li>b</li></ul>');
});

test('stripListMarkers drops markers only at line starts (browser and Function agree)', () => {
	const input = '- First point\n2. Second point\nnot - a marker';
	const expected = 'First point\nSecond point\nnot - a marker';
	assert.equal(stripListMarkers(input), expected);
	assert.equal(metaStrip(input), expected);
});
