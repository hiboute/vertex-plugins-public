import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasOf, cleanCss, cleanFrame, cleanSlideHtml, dsPaths, framed, htmlChecks, okUrl, resolveDs, shown, slideDocument, splitSections, systemCssFile } from './slides-html.js';

test('slide markup is cleaned: no scripts, handlers, forms or outside URLs', () => {
  const html = cleanSlideHtml('<section class="slide" onclick="x()"><script>alert(1)</script><h2>Hi</h2><img src="http://evil.test/a.png" alt="a"><img src="ds:assets/l.svg" alt="l"><a href="javascript:x">x</a><form><input></form><iframe src="https://a"></iframe></section>');
  assert.doesNotMatch(html, /script|onclick|evil|javascript|<form|<input|iframe/i);
  assert.match(html, /<h2>Hi<\/h2>/);
  assert.match(html, /src="ds:assets\/l.svg"/);
  assert.equal(okUrl('ds:a/b.png'), true);
  assert.equal(okUrl('https://example.org/a.png'), true);
  assert.equal(okUrl('javascript:alert(1)'), false);
  assert.doesNotMatch(cleanCss('@import url(x.css); .a{background:url(http://x/y.png);behavior:url(x)} .b{background:url(ds:a.png)}'), /@import|http:|behavior/);
  assert.match(cleanCss('.b{background:url(ds:a.png)}'), /ds:a\.png/);
});

test('sections become slides, an aside becomes the notes', () => {
  const s = splitSections('<section class="slide"><h1>One</h1><aside>Say this.</aside></section><section class="slide"><h2>Two</h2></section>');
  assert.equal(s.length, 2);
  assert.equal(s[0].notes, 'Say this.');
  assert.doesNotMatch(s[0].html, /aside/);
});

test('frame, numbering and the classes of the slide on show', () => {
  assert.match(cleanFrame('<div class="stage"></div>'), /\{\{slide\}\}/);
  const out = framed('<div>{{slide}}<span>{{nn}} / {{count}} {{title}}</span></div>', shown('<section class="slide">x</section>'), { n: 3, count: 12, title: 'A & B' });
  assert.match(out, /<section class="slide active current">x<\/section>/);
  assert.match(out, /03 \/ 12 A &amp; B/);
  assert.match(shown('<section>y</section>'), /^<section class="active current">/);
});

test('design system files: ds: paths, relative CSS URLs, the canvas', () => {
  assert.deepEqual(dsPaths('url(ds:a/b.png) <img src="ds:c.svg"> ds:a/b.png'), ['a/b.png', 'c.svg']);
  assert.equal(resolveDs('url(ds:a.png)', (p) => '/f?p=' + p), 'url(/f?p=a.png)');
  assert.equal(systemCssFile('.l{background:url("../assets/l.svg")} .d{background:url(data:image/png;base64,AA)}', 'components/'), '.l{background:url("ds:assets/l.svg")} .d{background:url(data:image/png;base64,AA)}');
  assert.deepEqual(canvasOf({ size: { tokens: [{ name: 'stage-width', value: '1280px' }, { name: 'stage-height', value: '720px' }] } }), { w: 1280, h: 720 });
  assert.deepEqual(canvasOf({}), { w: 1920, h: 1080 });
  assert.deepEqual(canvasOf({}, '4:3'), { w: 1440, h: 1080 });
  const doc = slideDocument({ systemCss: '.s{background:url(ds:bg.png)}', html: '<section class="slide">Hi</section>', w: 1280, h: 720, to: (p) => 'data:' + p });
  assert.match(doc, /width:1280px;height:720px/);
  assert.match(doc, /url\(data:bg\.png\)/);
});

test('checks: a file the system lacks, too many words, what the editor measured', () => {
  const deck = { frame: '<div>{{slide}}<img src="ds:logo.svg" alt="l"></div>', slides: [{ id: 's1', html: '<section><h2>T</h2><img src="ds:nope.png" alt="x"></section>' }, { id: 's2', html: '<section><p>' + 'word '.repeat(200) + '</p></section>' }] };
  const out = htmlChecks(deck, ['logo.svg'], { s1: ['text runs past the slide: "T"'] });
  assert.ok(out.some((c) => /ds:nope\.png is not a file/.test(c)));
  assert.ok(!out.some((c) => /logo\.svg/.test(c)));
  assert.ok(out.some((c) => /Slide 2/.test(c) && /words/.test(c)));
  assert.ok(out.some((c) => /runs past the slide/.test(c)));
});
