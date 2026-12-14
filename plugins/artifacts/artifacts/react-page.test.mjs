// React components, Mermaid diagrams and the page runtime of plain artifacts (react-page.js, render.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import {BABEL_URL, compileComponent, importsOf, PINS, reactPage, resolveImport, setCompiler, TAILWIND_URL} from './react-page.js';
import {languageOfVersion, MERMAID_URL, PAGE_RUNTIME, renderArtifact, withPageRuntime} from './render.js';

const bytes = (text) => new TextEncoder().encode(text);
const render = (text, mime, filename = 'a') => renderArtifact({bytes: bytes(text), mime, filename, title: 'T', date: '2026-12-14'});
const cfgOf = (html) => JSON.parse(/<script type="application\/json" id="vx-cfg">([\s\S]*?)<\/script>/.exec(html)[1]);

test('a component compiles on the Host to a module with the automatic JSX runtime', () => {
  const out = compileComponent('type P = {n: number};\nexport default function App({n}: P) { return <b>{n}</b>; }\n');
  assert.equal(out.compiled, true);
  assert.match(out.code, /from "react\/jsx-runtime"/);
  assert.doesNotMatch(out.code, /type P/);
  const bad = compileComponent('export default function App() {\n  const x = ;\n  return x;\n}\n');
  assert.ok(bad.error);
  assert.equal(bad.error.line, 2);
  assert.match(bad.error.message, /Unexpected/);
  assert.equal(bad.error.lineText, '  const x = ;');
});

test('imports resolve to React built in, the ui kit, or pinned esm.sh packages', () => {
  assert.deepEqual(importsOf('import React, {useState} from "react";\nimport { Card } from "@/components/ui/card";\nimport * as d3 from \'d3\';\nexport { x } from "./x";\nconst m = import("lodash/debounce");\nimport type { T } from "zod";'),
    ['react', '@/components/ui/card', 'd3', './x', 'lodash/debounce', 'zod']);
  assert.equal(resolveImport('react'), null);
  assert.equal(resolveImport('react-dom/client'), null);
  assert.equal(resolveImport('./local'), null);
  assert.equal(resolveImport('https://example.com/a.js'), null);
  assert.equal(resolveImport('@/components/ui/button'), 'vx-ui');
  assert.equal(resolveImport('@/lib/utils'), 'vx-ui');
  assert.equal(resolveImport('lucide-react'), 'https://esm.sh/lucide-react@' + PINS['lucide-react'] + '?external=react,react-dom');
  assert.equal(resolveImport('recharts@2.12.0'), 'https://esm.sh/recharts@2.12.0?external=react,react-dom');
  assert.equal(resolveImport('lodash/debounce'), 'https://esm.sh/lodash@' + PINS.lodash + '/debounce?external=react,react-dom');
  assert.equal(resolveImport('@scope/pkg'), 'https://esm.sh/@scope/pkg?external=react,react-dom');
});

test('the React page inlines React and the ui kit, maps imports, and loads Tailwind only for className', () => {
  const html = render('import { Heart } from "lucide-react";\nimport { Button } from "@/components/ui/button";\nexport default function App() { return <Button className="p-4"><Heart /></Button>; }\n', 'text/jsx', 'a.jsx').html;
  assert.match(html, /^<!DOCTYPE html>/);
  assert.ok(html.indexOf(PAGE_RUNTIME) < html.indexOf('window.React'), 'the page runtime comes first');
  assert.match(html, /window\.ReactDOM/);
  assert.match(html, /buttonVariants/);
  assert.ok(html.includes(TAILWIND_URL));
  const cfg = cfgOf(html);
  assert.equal(cfg.compiled, true);
  assert.equal(cfg.imports['lucide-react'], resolveImport('lucide-react'));
  assert.equal(cfg.imports['@/components/ui/button'], cfg.imports['vx-ui'] ?? cfg.imports['@/components/ui/button']);
  assert.match(cfg.imports['@/components/ui/button'], /^data:text\/javascript/);
  const plain = render('export default function App() { return <p style={{color: "red"}}>Hi</p>; }', 'text/jsx', 'a.jsx').html;
  assert.ok(!plain.includes(TAILWIND_URL), 'no className, no Tailwind request');
  assert.deepEqual(Object.keys(cfgOf(plain).imports), []);
  // A closing script tag in the source cannot end the config early.
  const tricky = render('export default function App() { return <p>{"</script><script>alert(1)</script>"}</p>; }', 'text/jsx', 'a.jsx').html;
  assert.ok(!tricky.includes('</script><script>alert(1)'));
  assert.match(cfgOf(tricky).code, /alert\(1\)/);
});

test('a compile error is a panel with a code frame, reported to the viewer', () => {
  const html = reactPage('export default function App() {\n  const x = ;\n  return x;\n}\n', {title: 'Broken <b>', head: '', style: ''});
  assert.match(html, /<title>Broken &lt;b&gt;<\/title>/);
  assert.match(html, /class="vx-err"/);
  assert.match(html, /__vxReport\("SyntaxError: Unexpected .+", "line 2:13"\)/);
  assert.match(html, /2 \|   const x = ;\n {16}\^<\/pre>/);
  assert.doesNotMatch(html, /window\.React=/);
});

test('without esbuild the page compiles in the browser with Babel', async (t) => {
  const esbuild = await import('esbuild');
  setCompiler(null);
  t.after(() => setCompiler(esbuild.transformSync ? esbuild : esbuild.default));
  const html = reactPage('export default function App() { return <p>Hi</p>; }', {title: 'T'});
  const cfg = cfgOf(html);
  assert.equal(cfg.compiled, false);
  assert.match(cfg.code, /<p>Hi<\/p>/);
  assert.ok(html.includes(BABEL_URL));
});

test('a Mermaid artifact is a page that draws it, with the source kept for errors and download', () => {
  const html = render('flowchart LR\n  A --> B["<b>x</b>"]\n', 'text/vnd.mermaid', 'flow.mmd').html;
  assert.ok(html.includes(MERMAID_URL));
  assert.match(html, /class="vx-mermaid"/);
  assert.match(html, /data-vx-export/);
  assert.match(html, /<pre class="vx-src">flowchart LR\n {2}A --&gt; B\[&quot;&lt;b&gt;x&lt;\/b&gt;&quot;\]/);
  assert.match(html, /securityLevel/);
});

test('Markdown draws mermaid fences and highlights the others; only then does it load Mermaid', () => {
  const md = render('# Doc\n\n```mermaid\nflowchart TD\n  A-->B\n```\n\n```python\ndef f(): pass\n```\n', 'text/markdown', 'doc.md').html;
  assert.ok(md.includes(MERMAID_URL));
  assert.match(md, /class="vx-mermaid"/);
  assert.match(md, /<span class="hl-k">def<\/span>/);
  assert.ok(md.includes(PAGE_RUNTIME));
  assert.doesNotMatch(md, /window\.claude/);
  const plain = render('# Doc\n\nNo diagrams.\n', 'text/markdown', 'doc.md').html;
  assert.ok(!plain.includes(MERMAID_URL));
});

test('an html page gets the page runtime first and keeps its own head', () => {
  assert.equal(withPageRuntime('<!DOCTYPE html><html><head><title>x</title></head></html>').indexOf('<script>'), '<!DOCTYPE html><html><head>'.length);
  assert.match(withPageRuntime('<!doctype html><p>hi</p>'), /^<!doctype html><script>/);
  assert.match(withPageRuntime('<p>hi</p>'), /^<script>\(function\(\)\{\nif \(window\.__vxReport\) return;/);
  const html = render('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>x</body></html>', 'text/html', 'a.html').html;
  assert.ok(html.includes(PAGE_RUNTIME));
  assert.match(html, /window\.claude/, 'html pages still get connectors');
  assert.match(PAGE_RUNTIME, /vxPage: 1|m\.vxPage = 1/);
  assert.match(PAGE_RUNTIME, /messageHandlers\.vxPage/);
  assert.doesNotMatch(PAGE_RUNTIME, /[^\x00-\x7f]/);
});

test('code artifacts are highlighted with line numbers; prose text stays plain', () => {
  const code = render('const a = 1; // one\n', 'text/plain', 'a.js').html;
  assert.match(code, /<span class="n">1<\/span><span class="hl-k">const<\/span>/);
  assert.match(code, /<span class="hl-c">\/\/ one<\/span>/);
  const text = render('Dear <Ann>,\n', 'text/plain', 'letter.txt').html;
  assert.match(text, /<pre>Dear &lt;Ann&gt;,/);
  assert.equal(languageOfVersion({mime: 'text/jsx'}), 'tsx');
  assert.equal(languageOfVersion({mime: 'text/vnd.mermaid'}), 'mermaid');
  assert.equal(languageOfVersion({mime: 'text/plain', filename: 'x.unknownext'}), '');
});
