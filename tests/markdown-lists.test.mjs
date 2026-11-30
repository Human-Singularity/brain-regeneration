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
const { markdownLists, stripListMarkers, hasHtml } = sandbox.window.BR;

test('text without lists comes back escaped and otherwise unchanged', () => {
	assert.equal(markdownLists('Plain words.\nSecond line, 5 - 3 = 2.'), 'Plain words.\nSecond line, 5 - 3 = 2.');
	assert.equal(markdownLists('A & B "q" p<0.05'), 'A &amp; B &quot;q&quot; p&lt;0.05');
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

test('existing entities are decoded once, not shown literally', () => {
	assert.equal(markdownLists('Tom &amp; Jerry&#8217;s &nbsp;x'), 'Tom &amp; Jerry&#8217;s &nbsp;x');
	assert.equal(markdownLists('- &lt;b&gt; stays text'), '<ul><li>&lt;b&gt; stays text</li></ul>');
});

test('attribute-free inline tags come through; everything else is escaped', () => {
	assert.equal(
		markdownLists('- Effect in <i>C. elegans</i>\n- 10<sup>9</sup> CFU'),
		'<ul><li>Effect in <i>C. elegans</i></li><li>10<sup>9</sup> CFU</li></ul>'
	);
	// Attributes never come through (the stray </i> is harmless; the sanitiser drops it).
	assert.equal(markdownLists('- <i class="x">y</i>'), '<ul><li>&lt;i class=&quot;x&quot;&gt;y</i></li></ul>');
	assert.equal(markdownLists('- <script>x</script> <img src=x onerror=alert(1)>'), '<ul><li>&lt;script&gt;x&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt;</li></ul>');
});

test('a numbered line other than 1 only starts a list after a blank line', () => {
	assert.equal(markdownLists('Text\n1990. was a year'), 'Text\n1990. was a year');
	assert.equal(markdownLists('Text\n\n3. c\n4. d'), 'Text\n\n<ol start="3"><li>c</li><li>d</li></ol>');
	assert.equal(markdownLists('Text\n1. a\n2. b'), 'Text\n<ol><li>a</li><li>b</li></ol>');
	assert.equal(markdownLists('0. zero'), '<ol start="0"><li>zero</li></ol>');
});

test('a star before a p-value is a footnote, not a bullet', () => {
	assert.equal(markdownLists('* p<0.05 vs control'), '* p&lt;0.05 vs control');
	assert.equal(markdownLists('* P = 0.01'), '* P = 0.01');
	assert.equal(markdownLists('- p<0.05 in the treated arm'), '<ul><li>p&lt;0.05 in the treated arm</li></ul>');
});

test('hasHtml: block tags, links, attributes and comments need the HTML path', () => {
	assert.equal(hasHtml('<p>a</p>'), true);
	assert.equal(hasHtml('<ul>\n\t<li>a</li></ul>'), true);
	assert.equal(hasHtml('see <a href="https://x.org">x</a>'), true);
	assert.equal(hasHtml('<i class="x">y</i>'), true);
	assert.equal(hasHtml('a <!-- note --> b'), true);
	assert.equal(hasHtml('<u>x</u>'), true);
	assert.equal(hasHtml('- in <i>C. elegans</i>, 10<sup>9</sup>'), false);
	assert.equal(hasHtml('p < 0.05 and q>3'), false);
	assert.equal(hasHtml(null), false);
});

test('stripListMarkers follows the same rules in the browser and the Function', () => {
	const cases = [
		['- First point\n2. Second point\nnot - a marker', 'First point\n2. Second point\nnot - a marker'],
		['1. a\n2. b', 'a\nb'],
		['Text\n1990. was a year', 'Text\n1990. was a year'],
		['Intro\n\n3. c', 'Intro\n\nc'],
		['* p<0.05 vs control\n* real bullet', '* p<0.05 vs control\nreal bullet'],
		['<ul>\n\t<li>- x</li></ul>', '<ul>\n\t<li>- x</li></ul>'],
		['a\r\n- b', 'a\nb'],
	];
	for (const [input, expected] of cases) {
		assert.equal(stripListMarkers(input), expected, input);
		assert.equal(metaStrip(input), expected, input);
	}
});
