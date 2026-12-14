// The syntax highlighter of code artifacts, the Code view and Markdown code blocks (highlight.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import {HIGHLIGHT_CSS, highlightHtml, highlightLines, languageOf, tokens} from './highlight.js';

const SAMPLES = {
  tsx: 'import { useState } from "react";\n// a counter\nexport default function App(): JSX.Element {\n  const [n, setN] = useState<number>(0);\n  return <button onClick={() => setN(n + 1)}>Count {n}</button>;\n}\n',
  python: 'import math\n\nclass Circle:\n    """A circle."""\n    def area(self, r=2.5):\n        return math.pi * r ** 2  # square\n',
  go: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println(`raw`, 42)\n}\n',
  rust: 'fn main() {\n    let x: u32 = 0x1F;\n    println!("{}", x); // done\n}\n',
  sql: 'SELECT id, name FROM users WHERE age > 30 -- adults\nORDER BY name;\n',
  shell: '#!/bin/sh\nfor f in *.txt; do echo "$f"; done # list\n',
  html: '<!DOCTYPE html>\n<html lang="en"><body class="x">\n<!-- note -->\n<script>const a = "<b>";</script>\n<style>p { color: red; }</style>\n</body></html>\n',
  css: '/* theme */\n:root { --gap: 12px; }\n.card > p:hover { color: #fff; margin: 0 auto; }\n',
  json: '{"name": "vertex", "n": 3, "ok": true, "none": null}\n',
  yaml: '# config\nname: vertex\nport: 8080\nenabled: true\n',
  markdown: '# Title\n\nSome `code` and **bold**.\n\n```js\nconst x = 1;\n```\n',
  mermaid: 'flowchart LR\n  A[Start] -->|yes| B{Done?}\n  %% a comment\n  B --> C("End")\n',
  unknown: 'just <text> & "quotes"',
};

test('tokens join back to the source in every language', () => {
  for (const [lang, source] of Object.entries(SAMPLES)) {
    assert.equal(tokens(source, lang).map(([, v]) => v).join(''), source, lang);
    assert.equal(highlightLines(source, lang).map((l) => l.map(([, v]) => v).join('')).join('\n'), source, lang + ' lines');
  }
});

test('the coarse classes land on the right words', () => {
  const has = (lang, cls, text) => tokens(SAMPLES[lang], lang).some(([c, v]) => c === cls && v.includes(text));
  assert.ok(has('tsx', 'k', 'import'));
  assert.ok(has('tsx', 's', '"react"'));
  assert.ok(has('tsx', 'c', '// a counter'));
  assert.ok(has('tsx', 'n', '0'));
  assert.ok(has('python', 'k', 'def'));
  assert.ok(has('python', 's', '"""A circle."""'));
  assert.ok(has('python', 'c', '# square'));
  assert.ok(has('python', 'n', '2.5'));
  assert.ok(has('go', 'k', 'func'));
  assert.ok(has('go', 's', '`raw`'));
  assert.ok(has('rust', 'n', '0x1F'));
  assert.ok(has('sql', 'k', 'SELECT'));
  assert.ok(has('sql', 'c', '-- adults'));
  assert.ok(has('shell', 'c', '# list'));
  assert.ok(has('html', 'g', 'html'));
  assert.ok(has('html', 'a', 'lang'));
  assert.ok(has('html', 'c', '<!-- note -->'));
  assert.ok(has('html', 'k', 'const'), 'a script inside HTML is read as JavaScript');
  assert.ok(has('css', 'c', '/* theme */'));
  assert.ok(has('json', 'a', '"name"'));
  assert.ok(has('json', 's', '"vertex"'));
  assert.ok(has('json', 'k', 'true'));
  assert.ok(has('yaml', 'a', 'name'));
  assert.ok(has('yaml', 'c', '# config'));
  assert.ok(has('markdown', 'k', 'const'), 'a fenced block is highlighted in its language');
  assert.ok(has('mermaid', 'k', 'flowchart'));
  assert.ok(has('mermaid', 'c', '%% a comment'));
  assert.ok(tokens(SAMPLES.mermaid, 'mermaid').some(([, v]) => v.includes('|yes|') || v === '|'), 'an edge label keeps its bars');
  assert.deepEqual(tokens(SAMPLES.unknown, ''), [['', SAMPLES.unknown]]);
});

test('languageOf reads names, extensions and file names', () => {
  assert.equal(languageOf('TypeScript'), 'js');
  assert.equal(languageOf('app.tsx'), 'js');
  assert.equal(languageOf('scripts/build.py'), 'python');
  assert.equal(languageOf('Dockerfile'), 'dockerfile');
  assert.equal(languageOf('diagram.mmd'), 'mermaid');
  assert.equal(languageOf('svg'), 'html');
  assert.equal(languageOf('notes.xyz'), '');
  assert.equal(languageOf(undefined), '');
});

test('highlightHtml escapes every character it emits', () => {
  const out = highlightHtml(SAMPLES.html, 'html');
  assert.doesNotMatch(out.replace(/<\/?span[^>]*>/g, ''), /[<>]/);
  assert.match(out, /<span class="hl-g">&lt;html<\/span>/);
  assert.equal(highlightHtml('<img src=x onerror=alert(1)>', ''), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(highlightHtml('a\r\nb', ''), 'a\nb');
  assert.match(HIGHLIGHT_CSS, /\.hl-k\{color:light-dark\(/);
});

test('a long or unclosed token does not hang or lose text', () => {
  const open = '"never closed\n'.repeat(2000) + '/* and a comment that never ends';
  const start = Date.now();
  assert.equal(tokens(open, 'js').map(([, v]) => v).join(''), open);
  assert.ok(Date.now() - start < 2000);
});
