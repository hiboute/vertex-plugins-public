// Docs (docs.js, doc-routes.js): the block format, Markdown both ways, the person's live
// edits and the agent's edits on one doc, versions per editing stretch, comments that call
// the agent into the doc's chat.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../projects/project-memory/index.js';
import {apply} from './index.js';
import {applyAgentOps, applyEditorOps, blockMd, blocksHtml, chartSvg, cleanBlock, cleanInline, docMd, docPage, docPreview, docText, mdBlocks, mdInline, parseDoc, today} from './docs.js';
import {createDocs} from './doc-routes.js';
import {allTabs, findBlock, tabOf} from './docs.js';
import {diagramLines, diagramSvg, layoutDiagram, parseDiagram} from './doc-diagram.js';
import {docDocx, docMarkdown, fileName, imageSize} from './doc-export.js';
import {readZip} from './zip.js';
import {renderArtifact} from './render.js';

test('inline text keeps only the subset, and Markdown goes both ways', () => {
  assert.equal(cleanInline('<b>bold</b> <script>x</script><img src=x onerror=1><a href="javascript:alert(1)">no</a><a href="https://e.com" onclick="x">yes</a>'), '<b>bold</b> x<a href="https://e.com">yes</a>'.replace('x<a', 'xno<a'));
  assert.equal(cleanInline('<span style="color: #C00; font-size: 40px">red</span><strong>s</strong><em>e</em><del>d</del>'), '<span style="color:#c00">red</span><b>s</b><i>e</i><s>d</s>');
  assert.equal(cleanInline('<b>open'), '<b>open</b>');
  assert.equal(mdInline('**b** *i* ~~s~~ `c<d>` [l](https://x.y) <u>u</u>'), '<b>b</b> <i>i</i> <s>s</s> <code>c&lt;d&gt;</code> <a href="https://x.y">l</a> <u>u</u>');
  const md = '# Plan\n\nSome **bold** text.\n\n- one\n  - two\n- [x] done\n1. first\n\n> quote\n\n```js\nlet a = 1;\n```\n\n---\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```chart\n{"kind":"line","title":"Growth","labels":["Q1","Q2"],"series":[{"name":"Users","values":[3,5]}]}\n```';
  const blocks = mdBlocks(md);
  assert.deepEqual(blocks.map((b) => b.t), ['h1', 'p', 'ul', 'ul', 'todo', 'ol', 'quote', 'code', 'hr', 'table', 'chart']);
  assert.equal(blocks[3].indent, 1);
  assert.equal(blocks[4].checked, true);
  assert.deepEqual(blocks[9].rows, [['A', 'B'], ['1', '2']]);
  assert.equal(blocks[10].chart.series[0].values[1], 5);
  assert.deepEqual(mdBlocks(docMd({blocks})).map((b) => b.t), blocks.map((b) => b.t));
  assert.throws(() => mdBlocks('```chart\nnot json\n```'), /must hold JSON/);
  assert.match(chartSvg(blocks[10].chart), /^<svg[\s\S]*polyline/);
  assert.match(chartSvg({kind: 'pie', labels: ['a', 'b'], series: [{values: [1, 3]}]}), /75%/);
});

test('the editor and the agent edit different blocks of the same doc', () => {
  const doc = parseDoc({blocks: mdBlocks('# T\n\nalpha\n\nbeta\n\n- [ ] task')});
  const [h, a, b, todo] = doc.blocks;
  applyEditorOps(doc, [{op: 'set', block: {...a, html: 'alpha <b>one</b>'}}, {op: 'insert', after: a.id, block: {t: 'p', html: 'new'}}, {op: 'set', block: {id: 'gone', t: 'p', html: 'x'}}]);
  assert.deepEqual(doc.blocks.map((x) => x.html ?? ''), ['T', 'alpha <b>one</b>', 'new', 'beta', 'task']);
  const touched = applyAgentOps(doc, [{op: 'find_replace', old: 'beta', new: 'gamma'}, {op: 'check', block: todo.id}, {op: 'insert_after', block: h.id, markdown: 'Intro'}, {op: 'align', block: h.id, align: 'center'}]);
  assert.equal(touched.includes(b.id), true);
  assert.deepEqual(doc.blocks.map((x) => blockMd(x)), ['# T', 'Intro', 'alpha **one**', 'new', 'gamma', '- [x] task']);
  assert.equal(doc.blocks[0].align, 'center');
  assert.throws(() => applyAgentOps(doc, [{op: 'find_replace', old: 'zzz', new: 'q'}]), /Edit 1: the old text is not in the doc/);
  assert.throws(() => applyAgentOps(doc, [{op: 'delete', block: 'nope'}]), /No block "nope"/);
  applyEditorOps(doc, [{op: 'move', id: doc.blocks[5].id, after: null}]);
  assert.equal(doc.blocks[0].t, 'todo');
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-docs-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const prompts = [];
  const created = [];
  const sessionController = {
    list: async () => ({items: created.map((sessionId) => ({sessionId}))}),
    create: async ({sessionId, workspaceId, agentPreset}) => { created.push(sessionId); assert.equal(agentPreset, 'chat'); assert.equal(workspaceId, 'w1'); },
    rename: async () => {},
    prompt: async (input) => { prompts.push(input); },
  };
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: () => {},
    provide: (name, value) => services.set(name, value),
    get: (name) => services.get(name) ?? (name === 'workingDirectory' ? {get: () => cwd} : name === 'workspaceRegistry' ? {list: () => [], create: async (path, title) => ({id: 'w1', path, title})} : name === 'sessionController' ? sessionController : undefined),
  };
  process.env.CHAT_MODE_DIR = join(temp, 'chats-space');
  process.env.DSH_HOME = join(temp, 'dsh');
  applyMemory(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  apply(ctx);
  const tools = [];
  ctx.inject = undefined;
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : await response.text()};
  };
  const raw = (path, input) => { const url = new URL(path, 'http://localhost'); return routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {})); };
  return {call, raw, prompts, created, tools};
}

test('the Docs tile reuses the blank doc nobody wrote in, and makes a new one once it is written in', async (t) => {
  const w = await world(t);
  const a = await w.call('/api/artifacts/doc/create', {title: ''});
  // Opening it makes its chat: that alone does not count as using it.
  assert.equal((await w.call('/api/artifacts/chat', {id: a.body.artifact.id})).status, 200);
  const b = await w.call('/api/artifacts/doc/create', {title: ''});
  assert.equal(b.body.artifact.id, a.body.artifact.id);
  const named = await w.call('/api/artifacts/doc/create', {title: 'Plan'});
  assert.notEqual(named.body.artifact.id, a.body.artifact.id);
  const first = a.body.doc.blocks[0];
  await w.call('/api/artifacts/doc/ops', {id: a.body.artifact.id, ops: [{op: 'set', block: {...first, html: 'Hello'}}]});
  const c = await w.call('/api/artifacts/doc/create', {title: ''});
  assert.notEqual(c.body.artifact.id, a.body.artifact.id);
});

test('a doc made on the Artifacts page: live edits, one version per stretch, comments call the agent', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/doc/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled document');
  assert.equal(made.body.artifact.type, 'doc');
  const id = made.body.artifact.id;
  const first = made.body.doc.blocks[0];
  const e1 = await w.call('/api/artifacts/doc/ops', {id, title: 'Roadmap', ops: [{op: 'set', block: {...first, t: 'h1', html: 'Roadmap'}}, {op: 'insert', after: first.id, block: {t: 'p', html: 'Ship <b>docs</b>'}}]});
  assert.equal(e1.body.artifact.title, 'Roadmap');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/doc/ops', {id, ops: [{op: 'insert', after: null, block: {t: 'p', html: 'Top'}}]});
  // The same stretch of the person's editing stays one version.
  assert.equal(e2.body.artifact.versions.length, 2);
  assert.equal(e2.body.doc.blocks[0].html, 'Top');
  const got = await w.call('/api/artifacts/doc?id=' + id);
  assert.equal(got.body.doc.blocks.length, 3);
  const same = await w.call('/api/artifacts/doc?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.deepEqual(same.body.same, true);
  // The card and the page.
  const list = await w.call('/api/artifacts/list');
  assert.deepEqual(list.body.artifacts[0].preview.map((l) => l.t), ['Top', 'Roadmap', 'Ship docs']);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1 class="title">Roadmap<\/h1>[\s\S]*<p>Ship <b>docs<\/b><\/p>/);

  // A comment that does not mention the agent stays a comment; one that does asks it in a new chat.
  const c1 = await w.call('/api/artifacts/doc/comment', {id, action: 'add', blockId: first.id, quote: 'Roadmap', text: 'Nice title', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  assert.equal(w.prompts.length, 0);
  const thread = c1.body.comments[0];
  const c2 = await w.call('/api/artifacts/doc/comment', {id, action: 'reply', comment: thread.id, text: '@Vertex make it "Roadmap 2027"', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.equal(w.created.length, 1);
  assert.equal(c2.body.sessionId, w.created[0]);
  assert.match(w.prompts[0].content[0].text, /Thread c[0-9a-f]+:\nAna: Nice title\nAna: @Vertex make it "Roadmap 2027"/);
  assert.match(w.prompts[0].content[0].text, /doc id [0-9a-f-]{36}/);
  // The next question goes to the same chat.
  const asked = await w.call('/api/artifacts/doc/ask', {id, text: 'Add a timeline', blockId: first.id, quote: 'Roadmap'});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.equal(w.created.length, 1);
  assert.match(w.prompts[1].content[0].text, /\[Doc request\][\s\S]*Add a timeline/);

  // Resolve, restore an earlier version, delete the doc with its comments.
  const resolved = await w.call('/api/artifacts/doc/comment', {id, action: 'resolve', comment: thread.id});
  assert.equal(resolved.body.comments[0].resolved, true);
  const restored = await w.call('/api/artifacts/doc/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  const back = await w.call('/api/artifacts/doc?id=' + id);
  assert.deepEqual(back.body.doc.blocks.map((b) => b.html), ['']);
  await w.call('/api/artifacts/act', {action: 'remove', id});
  assert.equal((await w.call('/api/artifacts/doc?id=' + id)).status, 404);
});

test('a doc renders as a page with its date, charts drawn', () => {
  const doc = parseDoc({blocks: mdBlocks('Hello\n\n```chart\n{"kind":"bar","labels":["a"],"series":[{"name":"n","values":[2]}]}\n```')});
  const out = renderArtifact({bytes: Buffer.from(JSON.stringify(doc)), mime: 'application/json', filename: 'x.doc.json', title: 'T', date: '2026-12-07T00:00:00Z'});
  assert.equal(out.kind, 'html');
  assert.match(out.html, /7 Dec 2026/);
  assert.match(out.html, /<figure class="chart"><svg/);
});

test('title, small text, toggle lists, a table of contents and date chips: clean, Markdown both ways, page', () => {
  const md = '% The plan\n\n<small>Draft, **not final**</small>\n\n[TOC]\n\n# Goals\n\n<details><summary>Why *now*</summary>\n\nFirst reason\nSecond reason\n\n</details>\n\n[date: 2026-12-07]\n\n## Steps\n\nText';
  const blocks = mdBlocks(md);
  assert.deepEqual(blocks.map((b) => b.t), ['title', 'small', 'toc', 'h1', 'toggle', 'date', 'h2', 'p']);
  assert.equal(blocks[0].html, 'The plan');
  assert.equal(blocks[1].html, 'Draft, <b>not final</b>');
  assert.deepEqual([blocks[4].html, blocks[4].body], ['Why <i>now</i>', 'First reason<br>Second reason']);
  assert.equal(blocks[5].value, '2026-12-07');
  // Markdown out and in again gives the same blocks.
  const again = mdBlocks(docMd({blocks}));
  assert.deepEqual(again.map(({id, ...rest}) => rest), blocks.map(({id, ...rest}) => rest));
  assert.equal(blockMd(blocks[4]), '<details><summary>Why *now*</summary>\n\nFirst reason\nSecond reason\n\n</details>');
  assert.equal(blockMd(blocks[2]), '[TOC]');
  assert.equal(blockMd(blocks[5]), '[date: 2026-12-07]');
  // A toggle on one line, and an empty one.
  assert.deepEqual(mdBlocks('<details><summary>Q</summary>A</details>').map((b) => [b.t, b.html, b.body]), [['toggle', 'Q', 'A']]);
  assert.deepEqual(mdBlocks('<details>\n<summary>Only</summary>\n</details>\n\nafter').map((b) => b.t), ['toggle', 'p']);
  // Cleaning never trusts input.
  assert.equal(cleanBlock({t: 'date', value: '2026-13-40'}).value, today());
  assert.equal(cleanBlock({t: 'toggle', html: 'S<script>x</script>', body: '<img src=x onerror=1>b'}).body, 'b');
  assert.deepEqual(Object.keys(cleanBlock({t: 'toc', html: 'x', rows: [[1]]})).sort(), ['id', 't']);
  assert.equal(cleanBlock({t: 'small', html: 'x', align: 'center'}).align, 'center');
  // The page: the contents link to the headings, the toggle folds, the date is a chip.
  const html = blocksHtml(blocks);
  assert.match(html, new RegExp('<nav class="toc" aria-label="Contents"><a class="l1" href="#' + blocks[3].id + '">Goals</a><a class="l2" href="#' + blocks[6].id + '">Steps</a></nav>'));
  assert.match(html, new RegExp('<h1 id="' + blocks[3].id + '">Goals</h1>'));
  assert.match(html, /<details class="toggle"><summary>Why <i>now<\/i><\/summary><div>First reason<br>Second reason<\/div><\/details>/);
  assert.match(html, /<time class="date" datetime="2026-12-07">7 Dec 2026<\/time>/);
  assert.match(html, /<p class="doc-title">The plan<\/p>/);
  // Without a table of contents, headings stay plain.
  assert.match(blocksHtml(mdBlocks('# Plain')), /^<h1>Plain<\/h1>$/);
  assert.deepEqual(docPreview({blocks}).map((l) => l.t), ['The plan', 'Draft, not final', 'Goals', 'Why now', '7 Dec 2026', 'Steps', 'Text']);
});

test('a wide page: kept in the doc, set by the editor and by the agent, drawn wide', () => {
  assert.equal(parseDoc({blocks: []}).wide, undefined);
  assert.equal(parseDoc({wide: 'yes', blocks: []}).wide, undefined);
  const doc = parseDoc({wide: true, blocks: mdBlocks('Hello')});
  assert.equal(doc.wide, true);
  assert.equal(JSON.parse(docText(doc)).wide, true);
  applyEditorOps(doc, [{op: 'wide', wide: false}]);
  assert.equal(doc.wide, undefined);
  assert.equal('wide' in JSON.parse(docText(doc)), false);
  applyEditorOps(doc, [{op: 'wide', wide: true}]);
  assert.equal(doc.wide, true);
  assert.match(docPage(doc, {title: 'T'}), /<body class="wide">/);
  assert.match(docPage(parseDoc({blocks: []}), {title: 'T'}), /<body>/);
  // The agent: wide off, then blocks of the new kinds added with Markdown.
  const touched = applyAgentOps(doc, [{op: 'wide', wide: false}, {op: 'insert_before', block: 'start', markdown: '[TOC]'}, {op: 'append', markdown: '<details><summary>More</summary>\n\nHidden\n\n</details>\n\n[date: 2027-01-02]'}]);
  assert.equal(doc.wide, undefined);
  assert.deepEqual(doc.blocks.map((b) => b.t), ['toc', 'p', 'toggle', 'date']);
  assert.equal(touched.length, 3);
  applyAgentOps(doc, [{op: 'wide'}, {op: 'find_replace', old: 'Hidden', new: 'Shown'}]);
  assert.equal(doc.wide, true);
  assert.equal(doc.blocks[2].body, 'Shown');
  assert.throws(() => applyAgentOps(doc, [{op: 'nope'}]), /align, wide, add_tab, rename_tab or delete_tab/);
});

test('the doc tool offers the new blocks and the wide op', () => {
  const tool = createDocs({service: () => null, where: async () => ({}), optional: () => null, home: tmpdir()}).tool();
  assert.ok(tool.parameters.ops.items.properties.op.enum.includes('wide'));
  assert.equal(tool.parameters.ops.items.properties.wide.type, 'boolean');
  assert.equal(tool.parameters.ops.items.additionalProperties, false);
  for (const word of ['<details>', '[TOC]', '[date: ', '% Title', '<small>', '{op: wide', '[pending: ', '```mermaid', 'add_tab', 'read its guide artifact-doc']) assert.ok(tool.description.includes(word), word);
  assert.doesNotMatch(tool.description, /\u2014/);
});

test('the editor makes a page wide and adds the new blocks through /doc/ops', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/doc/create', {title: 'Wide'});
  const id = made.body.artifact.id;
  const first = made.body.doc.blocks[0];
  const out = await w.call('/api/artifacts/doc/ops', {id, ops: [{op: 'wide', wide: true}, {op: 'set', block: {id: first.id, t: 'toc'}}, {op: 'insert', after: first.id, block: {t: 'h2', html: 'Part'}}, {op: 'insert', after: null, block: {t: 'date', value: '2026-12-07'}}, {op: 'insert', after: null, block: {t: 'toggle', html: 'Q', body: 'A'}}]});
  assert.equal(out.status, 200);
  assert.equal(out.body.doc.wide, true);
  assert.deepEqual(out.body.doc.blocks.map((b) => b.t), ['toggle', 'date', 'toc', 'h2']);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<body class="wide">[\s\S]*<details class="toggle"><summary>Q<\/summary><div>A<\/div><\/details>[\s\S]*<nav class="toc"[^>]*><a class="l2" href="#[^"]+">Part<\/a><\/nav>/);
  const off = await w.call('/api/artifacts/doc/ops', {id, ops: [{op: 'wide', wide: false}]});
  assert.equal(off.body.doc.wide, undefined);
});

// ------------------------------------------------------------------ diagrams, tabs, exports

test('a diagram: Mermaid flowchart text, parsed, laid out and drawn', () => {
  const g = parseDiagram('---\ntitle: Review\n---\nflowchart LR\n  A[Draft] --> B{Approved?}\n  B -- yes --> C(Ship)\n  B -.->|no| A\n  C ==> D((Done)) & E[(Log)]\n  style A fill:#fff\n  %% a comment\n  F{{Hex}} --- G([Stadium]); G-->H[[Sub]]');
  assert.equal(g.dir, 'LR');
  assert.equal(g.title, 'Review');
  assert.deepEqual(g.nodes.map((n) => [n.id, n.shape]), [['A', 'box'], ['B', 'diamond'], ['C', 'round'], ['D', 'circle'], ['E', 'db'], ['F', 'hex'], ['G', 'round'], ['H', 'box']]);
  assert.deepEqual(g.edges.map((e) => [e.from, e.to, e.label, e.dotted, e.thick, e.arrow]), [
    ['A', 'B', '', false, false, true], ['B', 'C', 'yes', false, false, true], ['B', 'A', 'no', true, false, true],
    ['C', 'D', '', false, true, true], ['C', 'E', '', false, true, true], ['F', 'G', '', false, false, false], ['G', 'H', '', false, false, true]]);
  assert.equal(parseDiagram('graph TD\nA-->B').dir, 'TB');
  assert.throws(() => parseDiagram('flowchart LR\n  A[open'), /line 2: "\[" is not closed/);
  assert.throws(() => parseDiagram('A --> '), /expected a node id/);
  assert.throws(() => parseDiagram('A ~~ B'), /expected an edge/);
  assert.throws(() => parseDiagram(''), /no nodes/);
  // Layers follow the arrows (the cycle B -> A is a back edge); nodes of a layer do not overlap.
  const L = layoutDiagram(parseDiagram('flowchart LR\nA-->B\nA-->C\nA-->D\nB-->E\nC-->E\nE-->A'));
  const at = Object.fromEntries(L.nodes.map((n) => [n.id, n]));
  assert.ok(at.A.x < at.B.x && at.B.x < at.E.x);
  assert.equal(L.back.size, 1);
  const col = [at.B, at.C, at.D].sort((a, b) => a.y - b.y);
  for (let i = 1; i < col.length; i++) assert.ok(col[i].y - col[i].h / 2 >= col[i - 1].y + col[i - 1].h / 2);
  const out = diagramSvg('flowchart TB\n  A["Say <b>hi</b> & bye"] --> B');
  assert.match(out.svg, /^<svg[^>]+viewBox="0 0 \d+ \d+"/);
  assert.match(out.svg, /Say hi &amp; bye/);
  assert.doesNotMatch(out.svg, /<b>|<script/);
  assert.match(diagramSvg('A -->').svg, /does not read/);
  assert.equal(diagramSvg('A -->').error.length > 0, true);
  assert.deepEqual(diagramLines('A[Plan] -->|ok| B[Build]\nC[Alone]').lines, ['Plan → Build (ok)', 'Alone']);
});

test('diagram and pending blocks: Markdown both ways, drawn on the page, skipped in previews', () => {
  const blocks = mdBlocks('# Flow\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n[pending: Risks: what could slip]\n\n```diagram\ngraph TD\nX-->Y\n```');
  assert.deepEqual(blocks.map((b) => b.t), ['h1', 'diagram', 'pending', 'diagram']);
  assert.equal(blocks[1].src, 'flowchart LR\n  A --> B');
  assert.equal(blockMd(blocks[2]), '[pending: Risks: what could slip]');
  assert.deepEqual(mdBlocks(docMd({blocks})).map((b) => b.t), blocks.map((b) => b.t));
  const html = blocksHtml(blocks);
  assert.match(html, /<figure class="diagram"><svg/);
  assert.doesNotMatch(html, /Risks/);
  assert.deepEqual(docPreview({blocks}).map((l) => l.t), ['Flow', '[diagram]', '[diagram]']);
  assert.equal(cleanBlock({t: 'diagram', src: 'x'.repeat(30_000)}).src.length, 20_000);
});

test('tabs: one doc, several tabs; the first keeps `blocks` so one-tab readers keep working', () => {
  const doc = parseDoc({tab: 'Plan', blocks: [{id: 'a', t: 'p', html: 'one'}], tabs: [{id: 'tx', name: 'Notes', blocks: [{id: 'a', t: 'p', html: 'dup id'}]}, {name: '', blocks: []}, 'junk']});
  assert.equal(doc.tab, 'Plan');
  assert.deepEqual(allTabs(doc).map((t) => t.name), ['Plan', 'Notes', 'Tab 3']);
  assert.notEqual(doc.tabs[0].blocks[0].id, 'a', 'block ids are unique across tabs');
  assert.equal(doc.tabs[1].blocks.length, 1, 'an empty tab gets a paragraph');
  assert.equal(tabOf(doc, 'notes').id, 'tx');
  assert.throws(() => tabOf(doc, 'nope'), /Its tabs: Plan \(main\), Notes \(tx\)/);
  assert.deepEqual(parseDoc(docText(doc)), doc);
  assert.equal(JSON.parse(docText(parseDoc({blocks: []}))).tabs, undefined, 'a one-tab doc is written as before');

  // The editor: blocks are found in any tab; inserts go after their anchor or first in `tab`.
  const notesBlock = doc.tabs[0].blocks[0].id;
  applyEditorOps(doc, [{op: 'set', block: {id: notesBlock, t: 'h2', html: 'Notes head'}}, {op: 'insert', after: notesBlock, block: {id: 'n2', t: 'p', html: 'after'}}, {op: 'insert', after: null, tab: 'tx', block: {id: 'n0', t: 'p', html: 'first'}},
    {op: 'tab_add', tab: {id: 'ty', name: 'Data'}, after: 'tx'}, {op: 'tab_rename', tab: 'main', name: 'Overview'}, {op: 'tab_move', tab: 'ty', after: null}]);
  assert.deepEqual(doc.tabs[1].blocks.map((b) => b.html), ['first', 'Notes head', 'after']);
  assert.deepEqual(allTabs(doc).map((t) => t.name), ['Overview', 'Data', 'Notes', 'Tab 3']);
  applyEditorOps(doc, [{op: 'move', id: 'n2', after: 'a'}, {op: 'tab_delete', tab: 'ty'}, {op: 'insert', tab: 'gone', block: {t: 'p'}}]);
  assert.deepEqual(doc.blocks.map((b) => b.html), ['one', 'after']);
  assert.equal(findBlock(doc, 'n2').tab.id, 'main');
  assert.deepEqual(allTabs(doc).map((t) => t.id).slice(1, 2), ['tx']);

  // The agent: append and find_replace in a tab, add, rename and delete tabs; the first tab can go.
  const touched = applyAgentOps(doc, [{op: 'append', tab: 'Notes', markdown: '- item'}, {op: 'add_tab', name: 'Sources', markdown: '[Spec](https://e.com)'}, {op: 'rename_tab', tab: 'Notes', name: 'Working notes'}, {op: 'find_replace', tab: 'Working notes', old: 'first', new: 'opening'}]);
  assert.equal(touched.length, 3);
  assert.deepEqual(allTabs(doc).map((t) => t.name), ['Overview', 'Working notes', 'Tab 3', 'Sources']);
  assert.match(docMd(doc), /<!-- tab: Working notes -->\n\nopening\n\n## Notes head/);
  assert.throws(() => applyAgentOps(doc, [{op: 'find_replace', old: 'zzz', new: 'y'}]), /Edit 1: the old text is not in the doc/);
  assert.throws(() => applyAgentOps(doc, [{op: 'append', tab: 'Nope', markdown: 'x'}]), /No tab "Nope"/);
  applyAgentOps(doc, [{op: 'delete_tab', tab: 'main'}]);
  assert.equal(doc.tab, 'Working notes');
  assert.equal(doc.blocks[0].html, 'opening');
  applyAgentOps(doc, [{op: 'delete_tab', tab: 'Tab 3'}, {op: 'delete_tab', tab: 'Sources'}]);
  assert.equal(doc.tabs, undefined);
  assert.throws(() => applyAgentOps(doc, [{op: 'delete_tab', tab: 'main'}]), /at least one tab/);
  const page = docPage(parseDoc({blocks: [{t: 'p', html: 'A'}], tabs: [{name: 'Second', blocks: [{t: 'p', html: 'B'}]}]}), {title: 'Two'});
  assert.match(page, /<section class="tab"><p class="tabname">Tab 1<\/p><p>A<\/p><\/section>\n<section class="tab next"><p class="tabname">Second<\/p><p>B<\/p>/);
});

test('exports: Markdown, Word and the page to print', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEklEQVR4nGP4z8DAwMDAwMDAAAAoAAGqC0zLAAAAAElFTkSuQmCC', 'base64');
  assert.deepEqual(imageSize(png), {w: 2, h: 3, ext: 'png'});
  const doc = parseDoc({blocks: mdBlocks('% Big\n\n# Goals\n\n[TOC]\n\nShip **docs** with <span style="color:#c0392b">red</span> and [a link](https://e.com/x?a=1&b=2).\n\n- one\n  - two\n1. first\n2. second\n\nBreak\n\n1. again\n\n- [x] done\n\n> quote\n\n```js\nlet a = 1 < 2;\n```\n\n---\n\n| A | B |\n| --- | --- |\n| 1 | x \\| y |\n\n```chart\n{"kind":"bar","title":"Sales","labels":["Q1","Q2"],"series":[{"name":"EU","values":[3,5]}]}\n```\n\n```mermaid\nflowchart LR\nA[Plan] --> B[Build]\n```\n\n[pending: later]\n\n<details><summary>More</summary>\n\nHidden\n\n</details>'), tabs: [{name: 'Sources', blocks: [{t: 'image', src: 'data:image/png;base64,' + png.toString('base64'), alt: 'Dot', caption: 'A <i>dot</i>'}]}]});
  const md = docMarkdown(doc, {title: 'Report'});
  assert.match(md, /^# Report\n\n---\n\n\*\*Tab 1\*\*\n\n# Big\n\n## Goals\n\n- \[Goals\]\(#goals\)/);
  assert.match(md, /- one\n   - two\n\n1\. first\n1\. second/);
  assert.match(md, /\*\*Sales\*\*\n\n\|  \| EU \|\n\| --- \| --- \|\n\| Q1 \| 3 \|/);
  assert.match(md, /```mermaid\nflowchart LR\nA\[Plan\] --> B\[Build\]\n```/);
  assert.match(md, /\*\*Sources\*\*\n\n!\[Dot\]\(data:image\/png;base64,/);
  assert.doesNotMatch(md, /pending|later/);
  const files = Object.fromEntries(readZip(docDocx(doc, {title: 'Report & co', date: '2026-12-07T10:00:00Z'})).map((f) => [f.name, f.data.toString('utf8')]));
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'word/media/image1.png']) assert.ok(files[name] !== undefined, name);
  const body = files['word/document.xml'];
  assert.match(body, /<w:pStyle w:val="Title"\/><\/w:pPr><w:r><w:t xml:space="preserve">Report &amp; co<\/w:t>/);
  assert.match(body, /<w:pStyle w:val="Heading1"\/>[\s\S]*Goals/);
  assert.match(body, /<w:b\/><\/w:rPr><w:t xml:space="preserve">docs</);
  assert.match(body, /<w:color w:val="C0392B"\/><\/w:rPr><w:t xml:space="preserve">red</);
  assert.match(body, /<w:hyperlink r:id="rId\d+"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/>/);
  assert.match(files['word/_rels/document.xml.rels'], /Target="https:\/\/e.com\/x\?a=1&amp;b=2" TargetMode="External"/);
  assert.match(body, /<w:numPr><w:ilvl w:val="1"\/><w:numId w:val="1"\/>/);
  // Two runs of numbered items: each counts from 1.
  const ordered = [...body.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => Number(m[1])).filter((n) => n > 1);
  assert.deepEqual([...new Set(ordered)], [2, 3]);
  assert.match(files['word/numbering.xml'], /<w:num w:numId="3"><w:abstractNumId w:val="1"\/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"\/>/);
  assert.match(body, /☑ /);
  assert.match(body, /let a = 1 &lt; 2;/);
  assert.match(body, /<w:tbl>[\s\S]*<w:tblHeader\/>[\s\S]*x \| y/);
  assert.match(body, /Sales[\s\S]*<w:tbl>[\s\S]*Q2[\s\S]*5/, 'a chart without a picture is its data');
  assert.match(body, /Plan → Build/);
  assert.match(body, /<w:pStyle w:val="TabName"\/><w:keepNext\/><w:pageBreakBefore\/>[\s\S]*Sources/);
  assert.match(body, /<a:blip r:embed="rId\d+"\/>[\s\S]*<w:pStyle w:val="Caption"\/>/);
  assert.match(files['docProps/core.xml'], /<dc:title>Report &amp; co<\/dc:title>/);
  // Charts and diagrams the editor drew go in as pictures.
  const chartId = doc.blocks.find((b) => b.t === 'chart').id;
  const drawn = Object.fromEntries(readZip(docDocx(doc, {pictures: {[chartId]: {data: 'data:image/png;base64,' + png.toString('base64'), width: 600, height: 300}}})).map((f) => [f.name, f.data]));
  assert.ok(drawn['word/media/image1.png'] && drawn['word/media/image2.png']);
  assert.match(drawn['word/document.xml'].toString(), /<wp:extent cx="5715000" cy="2857500"\/>/);
  assert.equal(fileName('Q3: plan / review', 'docx'), 'Q3 plan review.docx');
});

test('the export routes and the asks: @Vertex at a line, Edit with Vertex on a selection', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/doc/create', {title: 'Exported plan', markdown: '# Goals\n\nShip it.', tabs: [{name: 'Notes', markdown: 'A note'}]});
  const id = made.body.artifact.id;
  assert.deepEqual(allTabs(made.body.doc).map((x) => x.name), ['Tab 1', 'Notes']);
  const md = await w.raw('/api/artifacts/doc/export?id=' + id + '&format=md');
  assert.equal(md.status, 200);
  assert.match(md.headers.get('content-disposition'), /^attachment; .*filename\*=UTF-8''Exported%20plan\.md$/);
  assert.match(await md.text(), /# Exported plan[\s\S]*## Goals[\s\S]*\*\*Notes\*\*\n\nA note/);
  const docx = await w.raw('/api/artifacts/doc/export?id=' + id + '&format=docx');
  assert.equal(docx.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const entries = readZip(Buffer.from(await docx.arrayBuffer()));
  assert.match(entries.find((e) => e.name === 'word/document.xml').data.toString(), /Ship it\./);
  const posted = await w.raw('/api/artifacts/doc/export', {id, format: 'docx', pictures: {}});
  assert.equal(posted.status, 200);
  const page = await w.raw('/api/artifacts/doc/export?id=' + id + '&format=html');
  assert.match(page.headers.get('content-security-policy'), /^sandbox allow-modals; default-src 'none'/);
  assert.match(await page.text(), /<h1 class="title">Exported plan<\/h1>[\s\S]*<p class="tabname">Notes<\/p>/);
  const printing = await w.raw('/api/artifacts/doc/export?id=' + id + '&format=html&print=1');
  const nonce = /script-src 'nonce-([a-f0-9]+)'/.exec(printing.headers.get('content-security-policy'))?.[1];
  assert.ok(nonce);
  assert.match(printing.headers.get('content-security-policy'), /^sandbox allow-modals allow-scripts;/);
  assert.match(await printing.text(), new RegExp('<script nonce="' + nonce + '">[^<]*print\\(\\)'));
  assert.doesNotMatch(page.headers.get('content-security-policy'), /allow-scripts|script-src/);
  assert.equal((await w.call('/api/artifacts/doc/export?id=' + id + '&format=rtf')).status, 400);

  // @Vertex at an empty line: the line becomes a placeholder, the agent is asked to write there.
  const line = made.body.doc.blocks[1].id;
  const wrote = await w.call('/api/artifacts/doc/ask', {id, text: 'List three risks', blockId: line, mode: 'write', name: 'Ana'});
  assert.equal(wrote.status, 200);
  const after = await w.call('/api/artifacts/doc?id=' + id);
  assert.deepEqual(after.body.doc.blocks[1], {id: line, t: 'pending', html: 'List three risks'});
  const asked = w.prompts.at(-1).content[0].text;
  assert.match(asked, /^\[Doc request at a line\] Ana typed a request/);
  assert.match(asked, new RegExp('\\{op: replace, block: ' + line + ', markdown: your answer\\}'));
  assert.match(asked, /Do not answer in a comment/);
  assert.equal((await w.call('/api/artifacts/doc/ask', {id, text: 'x', blockId: 'gone', mode: 'write'})).status, 409);
  // Edit with Vertex on a selection: the range of blocks, or the words in one block.
  const notes = after.body.doc.tabs[0].blocks[0].id;
  await w.call('/api/artifacts/doc/ask', {id, text: 'Shorter', blockId: made.body.doc.blocks[0].id, lastBlockId: line, quote: 'Goals Ship'});
  assert.match(w.prompts.at(-1).content[0].text, new RegExp('selected blocks ' + made.body.doc.blocks[0].id + ' to ' + line + ' \\(inclusive\\), the text "Goals Ship"[\\s\\S]*replace, add or remove blocks inside that range'));
  await w.call('/api/artifacts/doc/ask', {id, text: 'Fix', blockId: notes, lastBlockId: notes, quote: 'note', partial: true});
  assert.match(w.prompts.at(-1).content[0].text, /in the tab "Notes"\), the person selected block [^ ]+, the text "note"[\s\S]*only the selected words/);
});
