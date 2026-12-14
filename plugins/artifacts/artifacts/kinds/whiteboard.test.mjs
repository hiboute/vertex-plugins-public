// Whiteboard (kinds/whiteboard.js): the board format, placement and layout, the agent's ops and
// the person's live edits, the routes on a real store, comments that call the agent, the page.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../../projects/project-memory/index.js';
import {apply} from '../index.js';
import {addItems, applyAgentOps, applyEditorOps, arrowEnds, arrowRoute, boardPreview, boardSvg, boardText, cleanItem, colorOf, createKind, edgePoint, elbowPoints, layoutItems, marksHtml, pageOp, parseBoard, shapeParts, svgSrc, textArea, textLines, wrapText} from './whiteboard.js';

test('items are cleaned: kinds, palette, numbers, ends, ids', () => {
  const b = parseBoard({items: [
    {id: 'a', kind: 'nope', x: '12', y: 1e12, w: -5, text: 'Hi', color: 'chartreuse'},
    {id: 'a', kind: 'rect', rot: 450},
    {id: 'l', kind: 'line', points: [[0, 0], ['x', 1], [10, 5]]},
    {kind: 'arrow', from: 'a', to: '30,40', text: 'go'},
    {kind: 'arrow', from: 'gone', to: 'a'},
    {kind: 'image', src: 'javascript:alert(1)'},
  ]});
  const [s, r, l, arrow, img] = b.items;
  assert.equal(s.kind, 'sticky');
  assert.equal(s.color, 'yellow');
  assert.equal(s.x, 12);
  assert.equal(s.y, 1_000_000);
  assert.equal(s.w, 1);
  assert.notEqual(r.id, 'a');
  assert.equal(r.rot, 90);
  assert.deepEqual(l.points, [[0, 0], [10, 5]]);
  assert.deepEqual(arrow.to, {x: 30, y: 40});
  assert.equal(arrow.text, 'go');
  assert.equal(b.items.length, 5, 'the arrow to a missing item is dropped');
  assert.equal(img.src, '');
  assert.equal(parseBoard('not json').items.length, 0);
  assert.equal(JSON.parse(boardText(b)).format, 'vx-board');
  assert.equal(cleanItem({kind: 'text'}).size, 20);
});

test('arrows meet the outline of the items they join', () => {
  const a = cleanItem({id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 100});
  const e = cleanItem({id: 'e', kind: 'ellipse', x: 300, y: 0, w: 100, h: 100});
  const ends = arrowEnds({kind: 'arrow', from: 'a', to: 'e'}, new Map([['a', a], ['e', e]]));
  assert.deepEqual([ends.x1, ends.y1, ends.x2, ends.y2], [100, 50, 300, 50]);
  const d = edgePoint({kind: 'diamond', x: 0, y: 0, w: 100, h: 100}, 100, 100);
  assert.ok(Math.abs(d.x - 75) < 0.01 && Math.abs(d.y - 75) < 0.01);
});

test('items without coordinates are placed below the board, or inside their frame', () => {
  const b = parseBoard({items: [{id: 'old', kind: 'sticky', x: 0, y: 0}]});
  const out = addItems(b, [{id: 'f', kind: 'frame', text: 'Ideas'}, {id: 'n1', kind: 'sticky', text: 'one', in: 'f'}, {id: 'n2', kind: 'sticky', text: 'two', in: 'f'}, {kind: 'rect', text: 'free'}]);
  assert.deepEqual(out.ids, {});
  const by = Object.fromEntries(b.items.map((x) => [x.id, x]));
  assert.ok(by.f.y >= 280, 'below what was there');
  for (const n of [by.n1, by.n2]) assert.ok(n.x >= by.f.x && n.y >= by.f.y && n.x + n.w <= by.f.x + by.f.w && n.y + n.h <= by.f.y + by.f.h, 'inside the frame');
  assert.ok(by.f.z < by.n1.z);
  // An id already taken is renamed, and references follow it.
  const again = addItems(b, [{id: 'old', kind: 'sticky'}, {kind: 'arrow', from: 'old', to: 'n1'}]);
  const renamed = again.ids.old;
  assert.ok(renamed && renamed !== 'old');
  assert.equal(again.added[1].from, renamed);
  assert.throws(() => addItems(b, [{kind: 'arrow', from: 'zzz', to: 'n1'}]), /No item "zzz"/);
});

test('the agent adds, updates, connects, lays out and deletes', () => {
  const b = parseBoard({});
  const r = applyAgentOps(b, [
    {op: 'add', items: [{id: 'root', kind: 'rect', text: 'Goal'}, {id: 'c1', kind: 'sticky', text: 'A'}, {id: 'c2', kind: 'sticky', text: 'B'}]},
    {op: 'connect', from: 'root', to: 'c1', label: 'why'},
    {op: 'connect', from: 'root', to: 'c2'},
    {op: 'layout', ids: ['root', 'c1', 'c2'], as: 'tree'},
    {op: 'update', item: 'c2', text: 'B2', color: 'green'},
  ]);
  const by = Object.fromEntries(b.items.map((x) => [x.id, x]));
  assert.equal(r.touched.length, 5);
  assert.ok(by.c1.y > by.root.y + by.root.h && by.c2.y === by.c1.y, 'children under the root');
  assert.ok(Math.abs((by.root.x + by.root.w / 2) - ((by.c1.x + by.c2.x + by.c2.w) / 2)) < 1, 'root centred');
  assert.equal(by.c2.text, 'B2');
  assert.equal(by.c2.color, 'green');
  applyAgentOps(b, [{op: 'layout', ids: ['c1', 'c2'], as: 'row', gap: 10}]);
  assert.equal(by.c2.x, by.c1.x + by.c1.w + 10);
  applyAgentOps(b, [{op: 'delete', item: 'c1'}]);
  assert.equal(b.items.filter((x) => x.kind === 'arrow').length, 1, 'its arrow went with it');
  assert.throws(() => applyAgentOps(b, [{op: 'update', item: 'nope', text: 'x'}]), /Op 1: No item "nope"/);
  assert.throws(() => applyAgentOps(b, [{op: 'update', item: 'c2', color: 'mauve'}]), /color must be/);
  assert.throws(() => applyAgentOps(b, [{op: 'spin'}]), /op must be/);
  // Moving a frame moves what is in it.
  applyAgentOps(b, [{op: 'add', items: [{id: 'F', kind: 'frame', x: 1000, y: 0, w: 400, h: 400}, {id: 'in1', kind: 'sticky', x: 1050, y: 60}]}, {op: 'update', item: 'F', x: 2000}]);
  assert.equal(b.items.find((x) => x.id === 'in1').x, 2050);
  assert.deepEqual(layoutItems(b, ['in1'], 'grid'), ['in1']);
});

test('the editor sets, adds and deletes items', () => {
  const b = parseBoard({items: [{id: 'a', kind: 'sticky'}, {id: 'b', kind: 'rect'}, {kind: 'arrow', from: 'a', to: 'b'}]});
  applyEditorOps(b, [{op: 'set', item: {id: 'a', kind: 'sticky', text: 'hello', x: 5, y: 6}}, {op: 'set', item: {id: 'ghost', kind: 'rect'}}, {op: 'add', item: {id: 'a', kind: 'text', text: 'new'}}, {op: 'delete', id: 'b'}]);
  assert.equal(b.items.find((x) => x.id === 'a').text, 'hello');
  assert.equal(b.items.length, 2);
  assert.notEqual(b.items[1].id, 'a');
  assert.equal(b.items.some((x) => x.kind === 'arrow'), false);
  assert.throws(() => applyEditorOps(b, [{op: 'zap'}]), /Unknown op/);
});

test('the page and the card preview', () => {
  const b = parseBoard({items: [{id: 's', kind: 'sticky', x: 0, y: 0, text: 'A <b>'}, {id: 'p', kind: 'pen', x: 300, y: 300, points: [[0, 0], [10, 10], [20, 0]]}, {kind: 'arrow', from: 's', to: 'p'}]});
  const page = createKind({}).page(boardText(b), {title: 'Board', date: '2026-12-07T00:00:00Z'});
  assert.match(page, /<h1>Board<\/h1>[\s\S]*7 Dec 2026[\s\S]*<svg/);
  assert.match(page, /A &lt;b&gt;/);
  assert.match(page, /<polyline/);
  const pv = boardPreview(b);
  assert.equal(pv.s.length, 1);
  assert.equal(pv.p.length, 1);
  assert.equal(pv.a.length, 1);
  assert.ok(JSON.stringify(pv).length < 4000);
  assert.ok(Math.max(pv.w, pv.h) === 1000);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-board-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const prompts = [];
  const created = [];
  const sessionController = {
    list: async () => ({items: created.map((sessionId) => ({sessionId}))}),
    create: async ({sessionId}) => { created.push(sessionId); },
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
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : await response.text()};
  };
  return {call, prompts, created};
}

test('a board made on the Artifacts page: live edits, comments call the agent, restore', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/whiteboard/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled whiteboard');
  assert.equal(made.body.artifact.type, 'whiteboard');
  const id = made.body.artifact.id;
  const e1 = await w.call('/api/artifacts/whiteboard/ops', {id, title: 'Retro', ops: [{op: 'add', item: {id: 'n1', kind: 'sticky', x: 0, y: 0, text: 'Went well'}}]});
  assert.equal(e1.body.artifact.title, 'Retro');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/whiteboard/ops', {id, ops: [{op: 'set', item: {...e1.body.board.items[0], text: 'Went great'}}]});
  assert.equal(e2.body.artifact.versions.length, 2, 'one version per editing stretch');
  const got = await w.call('/api/artifacts/whiteboard?id=' + id);
  assert.equal(got.body.board.items[0].text, 'Went great');
  const same = await w.call('/api/artifacts/whiteboard?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.equal(same.body.same, true);
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.s[0][6], 'Went great');
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1>Retro<\/h1>[\s\S]*Went great/);

  const c1 = await w.call('/api/artifacts/whiteboard/comment', {id, action: 'add', item: 'n1', text: 'Nice', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  assert.equal(c1.body.comments[0].blockId, 'n1');
  const c2 = await w.call('/api/artifacts/whiteboard/comment', {id, action: 'add', x: 400.4, y: -20, text: '@Vertex add a note here', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.equal(c2.body.comments[1].blockId, 'pt:400,-20');
  assert.match(w.prompts[0].content[0].text, /\[Whiteboard comment\][\s\S]*at the point 400,-20[\s\S]*whiteboard tool/);
  const asked = await w.call('/api/artifacts/whiteboard/ask', {id, text: 'Group these', items: ['n1']});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.match(w.prompts[1].content[0].text, /selected items n1 \("Went great"\)[\s\S]*Group these/);

  const restored = await w.call('/api/artifacts/whiteboard/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  assert.equal((await w.call('/api/artifacts/whiteboard?id=' + id)).body.board.items.length, 0);
});

test('the whiteboard tool: create with auto placement, read, edit, reply', async () => {
  // The tool on its own, over a small store.
  const comments = {list: async () => [{id: 'c1', blockId: 'pt:1,2', resolved: false, messages: [{author: 'person', name: 'Ana', text: 'hm'}]}], stamp: async () => '0', setSession: async () => {}, sessionOf: async () => null, reply: async (_id, cid, m) => ({id: cid, resolved: m.resolve === true, messages: [1, 2]})};
  const texts = new Map();
  let n = 0;
  const view = (id) => ({id, title: texts.get(id).title, type: 'whiteboard', version: texts.get(id).versions, versions: Array.from({length: texts.get(id).versions}, () => ({})), revision: texts.get(id).versions});
  const artifacts = {
    publish: async ({title, content}) => { const id = 'w' + (++n); texts.set(id, {title, text: content, versions: 1}); return view(id); },
    bytes: async (id) => ({artifact: view(id), bytes: Buffer.from(texts.get(id).text)}),
    transform: async (id, change, opts) => { const t2 = texts.get(id); const out = await change(t2.text, view(id)); t2.text = out; t2.versions++; t2.label = opts.label; return {changed: true, view: view(id)}; },
    rename: async (id, title) => { texts.get(id).title = title; return view(id); },
  };
  const kind = createKind({service: () => ({artifacts}), where: async () => ({sessionId: 's1', projectId: ''}), comments});
  const spec = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  for (const p of Object.values(spec.parameters)) if (p.items?.type === 'object') assert.equal(p.items.additionalProperties, false);
  const created = await spec.execute({action: 'create', title: 'Plan', items: [{id: 'a', kind: 'sticky', text: 'One'}, {id: 'b', kind: 'sticky', text: 'Two'}]}, exec);
  assert.equal(created.artifact.type, 'whiteboard');
  assert.equal(created.items, 2);
  const read = await spec.execute({action: 'read', id: created.artifact.id}, exec);
  assert.deepEqual(read.items.map((x) => x.id), ['a', 'b']);
  assert.ok(read.items[1].x > read.items[0].x, 'placed in a row');
  assert.deepEqual(read.openComments[0].at, {x: 1, y: 2});
  const edited = await spec.execute({action: 'edit', id: created.artifact.id, ops: [{op: 'connect', from: 'a', to: 'b', label: 'then'}], label: 'Linked'}, exec);
  assert.equal(edited.artifact.version, 2);
  assert.equal(edited.changedItems.length, 1);
  const again = await spec.execute({action: 'read', id: created.artifact.id}, exec);
  assert.deepEqual(again.items.find((x) => x.kind === 'arrow'), {id: edited.changedItems[0], kind: 'arrow', from: 'a', to: 'b', route: 'elbow', text: 'then'});
  const replied = await spec.execute({action: 'reply', id: created.artifact.id, comment: 'c1', text: 'Done', resolve: true}, exec);
  assert.equal(replied.comment.resolved, true);
  await assert.rejects(spec.execute({action: 'edit', id: created.artifact.id, ops: [{op: 'delete', item: 'zz'}]}, exec), /Op 1: No item "zz"/);
});

test('blocks: shape names, any colour, size, alignment, outline only, words that fit', () => {
  const hex = cleanItem({kind: 'hexagon', color: '#1E3A8A', text: 'Hi', size: 24, align: 'left', hollow: true});
  assert.equal(hex.kind, 'rect');
  assert.equal(hex.shape, 'hexagon');
  assert.equal(hex.color, '#1e3a8a');
  assert.deepEqual([hex.size, hex.align, hex.hollow], [24, 'left', true]);
  assert.equal(cleanItem({kind: 'rect', shape: 'rect', size: 15, align: 'center'}).shape, undefined, 'defaults are not stored');
  assert.equal(cleanItem({kind: 'rect', size: 15}).size, undefined);
  assert.equal(cleanItem({kind: 'section'}).kind, 'frame');
  assert.equal(cleanItem({kind: 'note'}).kind, 'sticky');
  assert.equal(cleanItem({kind: 'rect', color: 'not-a-colour'}).color, 'blue');
  assert.equal(colorOf('#1e3a8a').ink, '#ffffff', 'words on a dark fill are white');
  assert.equal(colorOf('#fde68a').ink, '#1f1f1f');
  for (const s of ['rect', 'rounded', 'pill', 'hexagon', 'parallelogram', 'triangle', 'cylinder', 'document', 'cloud']) {
    const parts = shapeParts(s, 0, 0, 200, 100);
    assert.ok(parts.length >= 1 && parts[0][2] === 'body', s);
    const a = textArea({kind: 'rect', shape: s, x: 0, y: 0, w: 200, h: 100});
    assert.ok(a.w > 0 && a.h > 0 && a.x >= 0 && a.x + a.w <= 200 && a.y + a.h <= 100.01, s + ' text area inside');
  }
  // A block given words and no height grows to fit them; a given height is kept.
  const b = parseBoard({});
  const long = 'A long sentence that will not fit on two lines of a small block, so the block must grow taller to hold all of it.';
  addItems(b, [{id: 'tall', kind: 'rect', w: 160, text: long}, {id: 'kept', kind: 'rect', w: 160, h: 60, text: long}]);
  assert.ok(b.items[0].h > 120, 'grown: ' + b.items[0].h);
  assert.equal(b.items[1].h, 60);
  assert.equal(textLines('one two three', 1000, 16), 1);
  assert.ok(textLines('word '.repeat(60), 200, 16) >= 6);
  assert.deepEqual(wrapText('aa bb cc', 40, 16), ['aa bb', 'cc'].length === 2 ? wrapText('aa bb cc', 40, 16) : []);
  assert.equal(wrapText('x\ny', 400, 16).length, 2);
});

test('text marks become safe HTML', () => {
  const html = marksHtml('**Bold** and *it* `c` [site](https://example.com) <script>\n- one\n2. two');
  assert.match(html, /<b>Bold<\/b>/);
  assert.match(html, /<i>it<\/i>/);
  assert.match(html, /<code>c<\/code>/);
  assert.match(html, /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">site<\/a>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /• one/);
  assert.match(html, /2\. two/);
  assert.doesNotMatch(marksHtml('[x](javascript:alert(1))'), /href/);
});

test('arrows route straight, at right angles or curved, with heads, dashes and sides', () => {
  const a = cleanItem({id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 100});
  const b = cleanItem({id: 'b', kind: 'rect', x: 300, y: 200, w: 100, h: 100});
  const byId = new Map([['a', a], ['b', b]]);
  const elbow = arrowRoute({kind: 'arrow', from: 'a', to: 'b', route: 'elbow'}, byId);
  assert.deepEqual(elbow.pts, [[100, 50], [200, 50], [200, 250], [300, 250]], 'right side to left side, the turn half way');
  for (let i = 1; i < elbow.pts.length; i++) assert.ok(elbow.pts[i][0] === elbow.pts[i - 1][0] || elbow.pts[i][1] === elbow.pts[i - 1][1], 'every leg is level or upright');
  const level = arrowRoute({kind: 'arrow', from: 'a', to: 'c', route: 'elbow'}, new Map([['a', a], ['c', cleanItem({id: 'c', kind: 'rect', x: 300, y: 0, w: 100, h: 100})]]));
  assert.deepEqual(level.pts, [[100, 50], [300, 50]], 'centres aligned: one straight leg');
  const down = arrowRoute({kind: 'arrow', from: 'a', to: 'b', route: 'elbow', fromSide: 'bottom', toSide: 'top'}, byId);
  assert.deepEqual(down.pts[0], [50, 100]);
  assert.deepEqual(down.pts.at(-1), [350, 200]);
  const curve = arrowRoute({kind: 'arrow', from: 'a', to: 'b', route: 'curve'}, byId);
  assert.equal(curve.curve.length, 2);
  const back = elbowPoints({x: 100, y: 50}, 'right', {x: 0, y: 300}, 'left');
  assert.ok(back.length >= 4 && back.every((p, i) => !i || p[0] === back[i - 1][0] || p[1] === back[i - 1][1]), 'a backwards route still has only level and upright legs');
  const clean = cleanItem({kind: 'arrow', from: 'a', to: 'b', route: 'curve', head: 'both', dash: true, fromSide: 'top', toSide: 'nope'});
  assert.deepEqual([clean.route, clean.head, clean.dash, clean.fromSide, clean.toSide], ['curve', 'both', true, 'top', undefined]);
  const board = parseBoard({items: [a, b, clean]});
  const svg = boardSvg(board);
  assert.match(svg, /<path d="M50,0 C/);
  assert.match(svg, /stroke-dasharray/);
  assert.equal((svg.match(/<polyline/g) || []).length, 2, 'two heads');
  assert.ok(arrowEnds({kind: 'arrow', from: 'a', to: 'b'}, byId).x1 > 99, 'straight arrows still meet the outline');
});

test('tables: cells, widths, heights, fills; the agent sets a cell and adds rows and columns', () => {
  const t = cleanItem({kind: 'table', rows: [['Plan', 'Price'], ['Pro', '$20', 'extra']], cols: [120], fills: {'1,1': 'green', '9,9': 'red', '0,0': 'nope'}});
  assert.deepEqual(t.rows, [['Plan', 'Price', ''], ['Pro', '$20', 'extra']], 'rows are made even');
  assert.deepEqual(t.cols, [120, 140, 140]);
  assert.equal(t.w, 400);
  assert.ok(t.h >= 2 * 36);
  assert.deepEqual(t.fills, {'1,1': 'green'});
  const b = parseBoard({items: [{...t, id: 'T'}]});
  applyAgentOps(b, [{op: 'cell', item: 'T', row: 2, col: 0, text: 'Team'}, {op: 'cell', item: 'T', row: 0, col: 3, text: 'Seats', color: 'yellow'}]);
  const T = b.items[0];
  assert.equal(T.rows.length, 3);
  assert.equal(T.rows[0][3], 'Seats');
  assert.equal(T.cols.length, 4);
  assert.equal(T.fills['0,3'], 'yellow');
  assert.throws(() => applyAgentOps(b, [{op: 'cell', item: 'T', row: 9, col: 0, text: 'x'}]), /row and col/);
  const svg = boardSvg(b, {plain: true});
  assert.match(svg, /text-anchor="end"[^>]*><tspan[^>]*>\$20</, 'numbers sit right');
  assert.match(svg, /font-weight="600"[^>]*><tspan[^>]*>Plan</, 'the header row is bold');
});

test('drawings: an SVG is cleaned of scripts, handlers, foreign content and outside links', () => {
  const src = svgSrc('<svg viewBox="0 0 10 10" onload="x()"><script>alert(1)</script><foreignObject><div>hi</div></foreignObject><a href="https://evil.example/"><rect width="5" height="5" fill="#f00"/></a><use href="#r"/></svg>');
  const text = decodeURIComponent(src.split(',')[1]);
  assert.ok(src.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.doesNotMatch(text, /script|onload|foreignObject|evil/);
  assert.match(text, /xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(text, /href="#r"/, 'a reference inside the picture stays');
  assert.equal(svgSrc('<div>no</div>'), '');
  assert.equal(svgSrc('<svg>' + 'x'.repeat(300_000) + '</svg>'), '');
  const viaB64 = cleanItem({kind: 'image', src: 'data:image/svg+xml;base64,' + Buffer.from('<svg viewBox="0 0 2 2"><circle r="1" onclick="y()"/></svg>').toString('base64')});
  assert.match(decodeURIComponent(viaB64.src.split(',')[1]), /^<svg xmlns=[^>]*><circle r="1"\/><\/svg>$/);
  const drawn = cleanItem({kind: 'drawing', svg: '<svg viewBox="0 0 4 4"><rect width="4" height="4"/></svg>', alt: 'A box'});
  assert.equal(drawn.kind, 'image');
  assert.equal(drawn.text, 'A box');
  const b = parseBoard({});
  assert.throws(() => addItems(b, [{kind: 'image', svg: '<p>not svg</p>'}]), /not a whole <svg>/);
});

test('embeds keep their page, title and saved state within limits', () => {
  const e = cleanItem({kind: 'html', html: '<title>Tip calculator</title><p>Hi</p>', state: '{"votes":[1,2]}'});
  assert.equal(e.kind, 'embed');
  assert.equal(e.text, 'Tip calculator');
  assert.deepEqual(e.state, {votes: [1, 2]});
  assert.equal(cleanItem({kind: 'embed', html: 'x'.repeat(20_000)}).html.length, 16_000);
  assert.equal(cleanItem({kind: 'embed', state: {big: 'x'.repeat(20_000)}}).state, undefined);
  assert.equal(cleanItem({kind: 'embed', state: 'not json'}).state, undefined);
  const page = boardSvg(parseBoard({items: [e]}));
  assert.match(page, /Tip calculator/);
  assert.doesNotMatch(page, /<p>Hi<\/p>/, 'the shared page shows a card, not the page');
});

test('votes and locks', () => {
  const s = cleanItem({kind: 'sticky', votes: ['Ana', 'Ana', 'Bo', ''], locked: true});
  assert.deepEqual(s.votes, ['Ana', 'Bo']);
  assert.equal(s.locked, true);
  assert.equal(cleanItem({kind: 'arrow', votes: ['Ana']}).votes, undefined);
  const b = parseBoard({items: [{...s, id: 'L', x: 0, y: 0}]});
  assert.throws(() => applyAgentOps(b, [{op: 'update', item: 'L', x: 50}]), /locked/);
  assert.throws(() => applyAgentOps(b, [{op: 'delete', item: 'L'}]), /locked/);
  assert.throws(() => applyAgentOps(b, [{op: 'move', ids: ['L'], dx: 5}]), /locked/);
  applyAgentOps(b, [{op: 'update', item: 'L', text: 'still writable'}]);
  assert.equal(b.items[0].text, 'still writable');
  assert.match(boardSvg(b), /<circle[^>]*fill="#7a5af5"[\s\S]*>2<\/text>/, 'the vote count shows');
});

test('pages: add, rename, delete; items placed and drawn per page', () => {
  const b = parseBoard({items: [{id: 'a', kind: 'sticky', x: 0, y: 0}]});
  assert.equal(b.pages, undefined, 'one page is no list');
  const p2 = pageOp(b, {action: 'add', name: 'Ideas'});
  assert.equal(p2, 'p2');
  assert.deepEqual(b.pages.map((p) => p.name), ['Page 1', 'Ideas']);
  applyAgentOps(b, [{op: 'add', page: 'p2', items: [{id: 'n', kind: 'sticky', text: 'on two'}]}, {op: 'page', action: 'rename', page: 'p2', name: 'Big ideas'}]);
  const n = b.items.find((x) => x.id === 'n');
  assert.equal(n.page, 'p2');
  assert.equal(n.y, 0, 'placed on its own page, not under page 1');
  assert.equal(b.pages[1].name, 'Big ideas');
  assert.throws(() => applyAgentOps(b, [{op: 'add', page: 'p9', items: [{kind: 'sticky'}]}]), /No page "p9"/);
  const html = createKind({}).page(boardText(b), {title: 'Two pages'});
  assert.match(html, /<h2>Page 1<\/h2>[\s\S]*<h2>Big ideas<\/h2>/);
  assert.equal(boardPreview(b).s.length, 1, 'the card draws the first page');
  // Deleting the first page keeps the second and what is on it.
  applyAgentOps(b, [{op: 'page', action: 'delete', page: 'p1'}]);
  assert.deepEqual(b.items.map((x) => x.id), ['n']);
  assert.equal(b.items[0].page, undefined, 'now on the first page');
  assert.equal(b.pages.length, 1);
  assert.throws(() => pageOp(b, {action: 'delete', page: 'p2'}), /at least one page/);
  // An item on a page that is gone goes to the first page.
  assert.equal(parseBoard({items: [{kind: 'sticky', page: 'zz'}], pages: [{id: 'p1', name: 'One'}, {id: 'p2', name: 'Two'}]}).items[0].page, undefined);
});

test('the agent moves items to make room', () => {
  const b = parseBoard({items: [{id: 'F', kind: 'frame', x: 0, y: 0, w: 300, h: 300}, {id: 's', kind: 'sticky', x: 20, y: 40}, {id: 'o', kind: 'rect', x: 400, y: 0}, {kind: 'arrow', from: {x: 500, y: 500}, to: 'o'}]});
  applyAgentOps(b, [{op: 'move', ids: ['F', 'o'], dx: 100, dy: 10}]);
  const by = Object.fromEntries(b.items.map((x) => [x.id, x]));
  assert.deepEqual([by.F.x, by.s.x, by.o.x, by.s.y], [100, 120, 500, 50], 'a section takes what is in it');
  assert.throws(() => applyAgentOps(b, [{op: 'move', ids: ['o']}]), /dx/);
});

test('an older editor that sets an item keeps the fields it does not know; the web editor sends whole items', () => {
  const b = parseBoard({items: [{id: 't', kind: 'table', rows: [['a']]}, {id: 'r', kind: 'rect', shape: 'cloud', votes: ['Ana'], page: 'p2'}], pages: [{id: 'p1', name: 'One'}, {id: 'p2', name: 'Two'}]});
  applyEditorOps(b, [{op: 'set', item: {id: 'r', kind: 'rect', x: 5, y: 5, w: 10, h: 10, text: 'moved', color: 'blue'}}]);
  const r = b.items.find((x) => x.id === 'r');
  assert.deepEqual([r.shape, r.votes, r.page, r.x], ['cloud', ['Ana'], 'p2', 5]);
  applyEditorOps(b, [{op: 'set', full: true, item: {id: 'r', kind: 'rect', x: 5, y: 5, text: 'plain', page: 'p2'}}]);
  const r2 = b.items.find((x) => x.id === 'r');
  assert.deepEqual([r2.shape, r2.votes, r2.page], [undefined, undefined, 'p2']);
  applyEditorOps(b, [{op: 'pages', pages: [{id: 'p2', name: 'Second'}]}]);
  assert.deepEqual(b.pages.map((p) => p.name), ['Second', 'One'], 'reordered; a page left out is kept');
  assert.equal(b.items.find((x) => x.id === 't').page, 'p1', 'items keep their page when the first page changes');
  applyEditorOps(b, [{op: 'deletePage', id: 'p1'}]);
  assert.equal(b.items.length, 1);
  assert.throws(() => applyEditorOps(b, [{op: 'pages', pages: []}]), /at least one page/);
});

test('the export draws words as SVG text, never HTML', () => {
  const b = parseBoard({items: [{kind: 'sticky', x: 0, y: 0, text: '**Ship** it <now>'}, {kind: 'text', x: 0, y: 300, text: 'A title', size: 40}]});
  const svg = boardSvg(b, {plain: true});
  assert.doesNotMatch(svg, /foreignObject/);
  assert.match(svg, /<tspan[^>]*>Ship it &lt;now&gt;<\/tspan>/);
  assert.match(svg, /width="\d+(\.\d)?" height="\d+(\.\d)?"/);
  assert.match(boardSvg(b), /foreignObject/, 'the shared page keeps HTML text');
});

test('claim, presence, export and ask through the routes and the tool', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/whiteboard/create', {title: 'Plan', items: [{id: 'a', kind: 'sticky', x: 0, y: 0, text: 'One'}]});
  const id = made.body.artifact.id;
  // The person looks at the board.
  assert.equal((await w.call('/api/artifacts/whiteboard/presence', {id, page: 'p1', view: {x: -100, y: -50, w: 1200, h: 700}, selected: ['a']})).status, 200);
  const exp = await w.call('/api/artifacts/whiteboard/export?id=' + id);
  assert.equal(exp.status, 200);
  assert.match(exp.body, /^<svg[\s\S]*One[\s\S]*<\/svg>$/);
  assert.equal((await w.call('/api/artifacts/whiteboard/export?id=' + id + '&page=zz')).status, 404);
  await w.call('/api/artifacts/whiteboard/ops', {id, ops: [{op: 'pages', pages: [{id: 'p1', name: 'One'}, {id: 'p2', name: 'Two'}]}]});
  await w.call('/api/artifacts/whiteboard/ask', {id, text: 'Fill this page', page: 'p2'});
  assert.match(w.prompts.at(-1).content[0].text, /on the page "Two" \(page p2\)[\s\S]*Fill this page[\s\S]*action claim/);
});

test('the tool claims ground, the editor sees it, and the next edit ends it', async () => {
  const texts = new Map();
  let n = 0;
  const view = (id) => ({id, title: 'B', type: 'whiteboard', version: texts.get(id).versions, versions: Array.from({length: texts.get(id).versions}, () => ({})), revision: texts.get(id).versions});
  const artifacts = {
    publish: async ({content}) => { const id = 'w' + (++n); texts.set(id, {text: content, versions: 1}); return view(id); },
    bytes: async (id) => ({artifact: view(id), bytes: Buffer.from(texts.get(id).text)}),
    item: async (id) => view(id),
    transform: async (id, change) => { const t2 = texts.get(id); t2.text = await change(t2.text, view(id)); t2.versions++; return {changed: true, view: view(id)}; },
    rename: async (id) => view(id),
  };
  const routes = new Map();
  const kind = createKind({service: () => ({artifacts}), where: async () => ({sessionId: 's1', projectId: ''})});
  kind.routes((path, _m, fn) => routes.set(path, fn), async (r) => r.json());
  const get = async (path) => routes.get(new URL(path, 'http://x').pathname)(null, new URL(path, 'http://x'));
  const post = (path, body) => routes.get(path)({json: async () => body}, new URL(path, 'http://x'));
  const spec = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const {artifact} = await spec.execute({action: 'create', title: 'B', items: [{id: 'x', kind: 'sticky', x: 0, y: 0}]}, exec);
  const before = await get('/api/artifacts/whiteboard?id=' + artifact.id);
  assert.equal(before.claim, null);
  await assert.rejects(spec.execute({action: 'claim', id: artifact.id}, exec), /claim needs/);
  const claimed = await spec.execute({action: 'claim', id: artifact.id, x: 0, y: 300, w: 800, h: 400, text: 'Adding the timeline'}, exec);
  assert.equal(claimed.claimed, true);
  const during = await get('/api/artifacts/whiteboard?id=' + artifact.id + '&stamp=' + encodeURIComponent(before.stamp));
  assert.notEqual(during.same, true, 'a claim changes the stamp, so the editor reads it');
  assert.deepEqual(during.claim, {box: {x: 0, y: 300, w: 800, h: 400}, ids: [], page: 'p1', text: 'Adding the timeline'});
  await spec.execute({action: 'edit', id: artifact.id, more: true, ops: [{op: 'add', items: [{kind: 'sticky', text: 'one'}]}]}, exec);
  assert.ok((await get('/api/artifacts/whiteboard?id=' + artifact.id)).claim, 'more: true keeps the claim');
  await post('/api/artifacts/whiteboard/presence', {id: artifact.id, page: 'p1', view: {x: 0, y: 0, w: 900, h: 600}, selected: ['x', 'bad id!']});
  const read = await spec.execute({action: 'read', id: artifact.id}, exec);
  assert.deepEqual(read.person, {page: 'p1', view: {x: 0, y: 0, w: 900, h: 600}, selected: ['x']});
  await spec.execute({action: 'edit', id: artifact.id, ops: [{op: 'update', item: 'x', text: 'done'}]}, exec);
  assert.equal((await get('/api/artifacts/whiteboard?id=' + artifact.id)).claim, null, 'the last edit ends the claim');
  // Ids of items to change are a claim too; a failed edit ends it.
  await spec.execute({action: 'claim', id: artifact.id, ids: ['x', 'nope']}, exec);
  assert.deepEqual((await get('/api/artifacts/whiteboard?id=' + artifact.id)).claim.ids, ['x']);
  await assert.rejects(spec.execute({action: 'edit', id: artifact.id, ops: [{op: 'delete', item: 'zz'}]}, exec));
  assert.equal((await get('/api/artifacts/whiteboard?id=' + artifact.id)).claim, null);
});

test('a page the agent adds can be filled in the same edit; a line takes its box from its points', () => {
  const b = parseBoard({items: []});
  const out = applyAgentOps(b, [{op: 'page', action: 'add', page: 'plan', name: 'Plan'}, {op: 'add', page: 'plan', items: [{kind: 'line', x: 0, y: 100, points: [[0, 0], [800, 0]]}]}]);
  assert.deepEqual(out.pages, [{id: 'p1', name: 'Page 1'}, {id: 'plan', name: 'Plan'}]);
  const line = b.items[0];
  assert.deepEqual([line.page, line.w, line.h], ['plan', 800, 0]);
  assert.equal(applyAgentOps(b, [{op: 'move', ids: [line.id], dx: 10, dy: 0}]).pages, undefined);
});

test('the tool schema uses only what the tool registry accepts', () => {
  const kind = createKind({service: () => null, where: async () => ({})});
  const walk = (v, path) => {
    if (!v || typeof v !== 'object') return;
    if ('additionalProperties' in v) assert.equal(typeof v.additionalProperties, 'boolean', path + '.additionalProperties must be true or false');
    for (const [k, x] of Object.entries(v)) walk(x, path + '.' + k);
  };
  walk(kind.tool().parameters, 'parameters');
});
