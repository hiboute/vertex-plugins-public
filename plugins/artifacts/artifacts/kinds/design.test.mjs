// Design (kinds/design.js): the frame and layer format, the agent's and the person's edits on one
// design, the routes with comments that call the agent, the page and the card's thumbnail.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../../projects/project-memory/index.js';
import {apply} from '../index.js';
import {renderArtifact} from '../render.js';
import {ARTBOARD_BASE, ARTBOARD_EDIT, ARTBOARD_RUNTIME, DESCRIPTION, MAX_HTML, applyAgentOps, applyEditorOps, artboardDoc, cleanColor, cleanPictures, cleanProps, compactFrame, editHtml, pictureSlots, printPage, systemCss, cleanLayer, cleanSystem, compactDesign, createKind, designPage, designPreview, designText, findLayer, fontCss, frameSvg, pageFrames, parseDesign, pathD, wrapText} from './design.js';

test('parse and clean never trust the input', () => {
  const d = parseDesign(JSON.stringify({frames: [
    {id: 'f1', preset: 'iphone', fill: 'javascript:x', layers: [
      {id: 'a', kind: 'rect', x: '12', y: 1e9, w: -5, fill: '#FF0000', opacity: 7, radius: 8},
      {id: 'a', kind: 'blob', name: '<b>x</b>'},
      {kind: 'text', text: 'Hi', font: {family: 'Comic', size: 9999, weight: 'bold', align: 'middle', color: 'url(#x)'}},
      {kind: 'image', src: 'javascript:alert(1)'},
      {kind: 'image', src: 'https://example.com/a.png', radius: 12},
      {kind: 'line', x: 0, y: 0, w: -40, h: 30},
      {kind: 'group', children: [{kind: 'rect', x: 10, y: 20, w: 30, h: 40}, {kind: 'group', children: [{kind: 'group', children: []}]}]},
    ]},
    {id: 'f1', w: 0, h: 'x'},
  ], styles: {colors: ['#fff', 'nope', '#fff', 'red'], fonts: [{name: 'H1', family: 'serif', size: 48, weight: 700}]}}));
  assert.equal(d.format, 'vx-design');
  const [f, g] = d.frames;
  assert.deepEqual([f.w, f.h, f.name, f.fill], [390, 844, 'Phone', '#ffffff']);
  assert.notEqual(g.id, 'f1');
  assert.deepEqual([g.w, g.h], [1, 1024]);
  const [r, blob, text, badImg, img, line, group] = f.layers;
  assert.deepEqual([r.x, r.y, r.w, r.fill, r.radius], [12, 20000, 0, '#ff0000', 8]);
  assert.equal(r.opacity, undefined);
  assert.notEqual(blob.id, 'a');
  assert.equal(blob.kind, 'rect');
  assert.equal(blob.name, '<b>x</b>');
  assert.deepEqual(text.font, {family: 'sans', size: 800, weight: 700, align: 'left', lineHeight: 1.25, color: '#1f1f1f'});
  assert.equal(badImg.src, '');
  assert.equal(img.src, 'https://example.com/a.png');
  assert.deepEqual([line.w, line.h, line.stroke, line.strokeWidth], [-40, 30, '#1f1f1f', 2]);
  assert.deepEqual([group.w, group.h], [100, 100]);
  // Groups nest three levels at most: the third becomes a rect.
  assert.equal(group.children[1].children[0].kind, 'rect');
  assert.deepEqual(d.styles.colors, ['#ffffff', '#e5484d']);
  assert.equal(d.styles.fonts[0].family, 'serif');
  assert.equal(cleanColor('rgba(0, 0, 0, .5)'), 'rgba(0,0,0,.5)');
  assert.equal(cleanColor('expression(x)', '#000'), '#000');
  assert.deepEqual(parseDesign('not json').frames, []);
  assert.deepEqual(parseDesign('not json').pages.map((p) => p.name), ['Page 1']);
  assert.equal(parseDesign(designText(d)).frames[0].layers.length, 7);
});

test('the agent builds and edits a design; the person edits other layers of it', () => {
  const d = parseDesign({frames: [{id: 'f1', preset: 'desktop', layers: [{id: 'bg', kind: 'rect', w: 1440, h: 900}]}]});
  const touched = applyAgentOps(d, [
    {op: 'add_layers', frame: 'f1', layers: [{id: 'title', kind: 'text', text: 'Welcome', x: 80, y: 80, w: 600, font: {size: 64, weight: 700}}, {kind: 'ellipse', x: 900, y: 100, w: 200, h: 200, fill: '#3e63dd'}]},
    {op: 'add_frame', name: 'Mobile', preset: 'iphone', layers: [{kind: 'text', text: 'Hi'}]},
    {op: 'update_layer', layer: 'title', font: {color: '#ffffff'}, x: 96, shadow: {y: 2, blur: 8}},
    {op: 'reorder', layer: 'bg', to: 'front'},
    {op: 'update_frame', frame: 'f1', name: 'Landing', fill: '#101010'},
    {op: 'set_styles', styles: {colors: ['#3e63dd']}},
  ]);
  assert.equal(touched[0], 'title');
  assert.deepEqual(d.frames.map((f) => f.name), ['Landing', 'Mobile']);
  const title = findLayer(d, 'title').layer;
  assert.deepEqual([title.x, title.font.size, title.font.color, title.shadow.blur], [96, 64, '#ffffff', 8]);
  assert.equal(d.frames[0].layers.at(-1).id, 'bg');
  assert.deepEqual(d.styles.colors, ['#3e63dd']);
  assert.throws(() => applyAgentOps(d, [{op: 'update_layer', layer: 'nope', x: 1}]), /Edit 1: No layer "nope"/);
  assert.throws(() => applyAgentOps(d, [{op: 'reorder', layer: 'title', to: 'sideways'}]), /Edit 1: to is front/);
  assert.equal(findLayer(d, 'title').index, 0);
  assert.throws(() => applyAgentOps(d, [{op: 'spin'}]), /op must be/);
  applyAgentOps(d, [{op: 'update_layer', layer: 'title', shadow: null}]);
  assert.equal(findLayer(d, 'title').layer.shadow, undefined);

  // The person, layer by layer: moves, regroups, deletes; changes to deleted things are dropped.
  applyEditorOps(d, [
    {op: 'set_layer', layer: {...title, x: 10, name: 'Hero title'}},
    {op: 'add_layer', frame: 'f1', after: 'title', layer: {id: 'grp', kind: 'group', x: 50, y: 50, children: []}},
    {op: 'move_layer', id: 'title', parent: 'grp', after: null},
    {op: 'set_layer', layer: {id: 'gone', kind: 'rect'}},
    {op: 'delete_layer', id: 'bg'},
    {op: 'set_frame', frame: {id: 'f1', w: 1280, layers: []}},
    {op: 'add_frame', after: 'f1', frame: {id: 'f1', preset: 'slide'}},
  ]);
  const grp = findLayer(d, 'grp').layer;
  assert.equal(grp.children[0].id, 'title');
  assert.equal(grp.children[0].name, 'Hero title');
  assert.equal(grp.w, 610);
  assert.equal(findLayer(d, 'bg'), null);
  assert.equal(d.frames[0].w, 1280);
  assert.equal(d.frames[0].layers.length, 2);
  assert.equal(d.frames[1].name, 'Slide');
  assert.equal(d.frames[1].page, d.pages[0].id);
  assert.notEqual(d.frames[1].id, 'f1');
  // A group cannot move into itself.
  applyEditorOps(d, [{op: 'move_layer', id: 'grp', parent: 'grp'}]);
  assert.ok(findLayer(d, 'grp'));
  applyEditorOps(d, [{op: 'move_frame', id: d.frames[2].id, after: null}, {op: 'delete_frame', id: 'f1'}]);
  assert.deepEqual(d.frames.map((f) => f.name), ['Mobile', 'Slide']);
  const compact = compactDesign(d);
  assert.equal(compact.pages[0].frames[0].layers[0].kind, 'text');
  assert.equal(compact.pages[0].frames[0].layers[0].stroke, undefined);
});

test('pages: old single-page files migrate on read, pages hold frames, both sides edit them', () => {
  // Version 1: frames at the top read as one page, and write back as pages.
  const old = parseDesign(JSON.stringify({format: 'vx-design', v: 1, frames: [{id: 'f1', preset: 'desktop'}, {id: 'f2', preset: 'phone'}]}));
  assert.equal(old.v, 2);
  assert.equal(old.pages.length, 1);
  assert.deepEqual(old.frames.map((f) => f.page), [old.pages[0].id, old.pages[0].id]);
  const saved = JSON.parse(designText(old));
  assert.equal(saved.frames, undefined);
  assert.deepEqual(saved.pages[0].frames.map((f) => f.id), ['f1', 'f2']);
  assert.equal(saved.pages[0].frames[0].page, undefined);
  // Version 2 reads back the same; a frame on an unknown page goes to the first.
  const d = parseDesign(JSON.stringify({pages: [{id: 'p1', name: 'Home', frames: [{id: 'a', preset: 'phone', x: 100, y: 50}]}, {id: 'p2', name: 'Ads', frames: [{id: 'b', preset: 'square'}]}], frames: [{id: 'c', page: 'zz'}]}));
  assert.deepEqual(d.pages.map((p) => p.name), ['Home', 'Ads']);
  assert.deepEqual(pageFrames(d, 'p1').map((f) => f.id), ['a', 'c']);
  assert.deepEqual([d.frames[0].x, d.frames[0].y], [100, 50]);
  assert.deepEqual(parseDesign(designText(d)).frames.map((f) => [f.id, f.page]), [['a', 'p1'], ['c', 'p1'], ['b', 'p2']]);

  // The agent: pages and artboards on them.
  const touched = applyAgentOps(d, [{op: 'add_page', name: 'Print'}, {op: 'rename_page', page: 'p2', name: 'Social'}]);
  const print = touched[0];
  applyAgentOps(d, [{op: 'add_frame', page: print, preset: 'a4', name: 'Flyer'}, {op: 'update_frame', frame: 'a', x: 0, y: 0}]);
  assert.deepEqual(pageFrames(d, print).map((f) => [f.name, f.w, f.h]), [['Flyer', 794, 1123]]);
  assert.deepEqual([d.frames[0].x, d.frames[0].y], [0, 0]);
  assert.equal(compactDesign(d).pages[2].frames[0].name, 'Flyer');
  applyAgentOps(d, [{op: 'delete_page', page: 'Social'}]);
  assert.equal(findLayer(d, 'b'), null);
  assert.equal(d.frames.some((f) => f.id === 'b'), false);
  assert.throws(() => applyAgentOps(d, [{op: 'rename_page', page: 'nope', name: 'x'}]), /No page "nope"/);

  // The person: add, rename, move and delete pages; artboards land on the page asked for; the last page stays.
  applyEditorOps(d, [
    {op: 'add_page', after: print, page: {id: 'p9', name: 'Drafts'}},
    {op: 'set_page', page: {id: 'p9', name: 'Ideas'}},
    {op: 'add_frame', page: 'p9', frame: {id: 'n1', preset: 'story', x: 40, y: 40}},
    {op: 'set_frame', frame: {id: 'n1', x: 300, y: 20}},
    {op: 'move_page', id: 'p9', after: null},
    {op: 'sync_system'},
  ]);
  assert.deepEqual(d.pages.map((p) => p.name), ['Ideas', 'Home', 'Print']);
  assert.deepEqual(pageFrames(d, 'p9').map((f) => [f.id, f.w, f.x, f.y]), [['n1', 1080, 300, 20]]);
  applyEditorOps(d, [{op: 'delete_page', id: 'p9'}, {op: 'delete_page', id: 'p1'}, {op: 'delete_page', id: print}]);
  assert.equal(d.pages.length, 1);
  assert.equal(d.frames.length, 1);
  assert.equal(pageFrames(d, print)[0].name, 'Flyer');
});

test('sticky notes, drawings and arrows are layers; a design system draws the text and the page', () => {
  const d = parseDesign({frames: [{id: 'f', w: 800, h: 600, layers: [
    {id: 's', kind: 'sticky', text: 'Idea: a calmer home screen', x: 20, y: 20},
    {id: 'p', kind: 'path', x: 100, y: 100, w: 200, h: 100, points: [[0, 0], [500, 1000], [1000, 0], ['x', 2], [2000, -5]]},
    {id: 'a', kind: 'line', x: 10, y: 300, w: 200, h: 0, arrow: true, strokeWidth: 3},
    {id: 't', kind: 'text', text: 'Big title', w: 600, font: {size: 64, weight: 700}},
    {id: 'b', kind: 'text', text: 'Body', font: {size: 16, face: 'Inter"><script>'}},
    {id: 'c', kind: 'text', text: 'Face', font: {face: 'Avenir Next'}},
  ]}]});
  const [sticky, path, arrow, , body, face] = d.frames[0].layers;
  assert.deepEqual([sticky.w, sticky.h, sticky.fill, sticky.radius, sticky.font.size, sticky.name], [200, 200, '#fde68a', 4, 24, 'Idea: a calmer home screen']);
  assert.deepEqual(path.points, [[0, 0], [500, 1000], [1000, 0], [1000, 0]]);
  assert.deepEqual([path.stroke, path.strokeWidth, path.fill], ['#1f1f1f', 3, 'none']);
  assert.equal(pathD(path), 'M100 100Q200 200 250 150Q300 100 300 100L300 100');
  assert.equal(arrow.arrow, true);
  assert.equal(cleanLayer({kind: 'rect', arrow: true}).arrow, undefined);
  assert.equal(body.font.face, undefined);
  assert.equal(face.font.face, 'Avenir Next');
  const svg = frameSvg(d.frames[0], {ids: true});
  assert.match(svg, /data-layer="s"><rect[^>]+fill="#fde68a"[\s\S]*?<tspan x="36"/);
  assert.match(svg, /data-layer="p"><path d="M100 100Q/);
  assert.match(svg, /data-layer="a"><line[^>]+\/><path d="M210 300L/);
  assert.match(svg, /font-family="Avenir Next,-apple-system/);
  assert.ok(!svg.includes('<script'));
  // A design system: plain sans text takes its fonts (heading for big or bold text), the page shows it.
  const system = cleanSystem({id: 'builtin-editorial', name: 'Editorial', colors: {primary: '#1b1b1b', accent: '#c2410c', background: '#fbf8f3', text: '#1b1b1b'}, fonts: {heading: 'Georgia', body: 'Inter'}, radius: 4});
  assert.match(fontCss({family: 'sans', size: 64, weight: 700}, system), /^Georgia,/);
  assert.match(fontCss({family: 'sans', size: 16, weight: 400}, system), /^Inter,/);
  assert.match(fontCss({family: 'serif', size: 16, weight: 400}, system), /^Georgia,"Times/);
  assert.match(fontCss({family: 'sans', face: 'Avenir', size: 16, weight: 400}, system), /^Avenir,/);
  d.system = system;
  const html = designPage(d, {title: 'Board'});
  assert.match(html, /font-family="Georgia,-apple-system[^"]*"[^>]*font-size="64"/);
  assert.match(html, /Editorial<i class="sw" title="primary" style="background:#1b1b1b">/);
  assert.match(html, /body\{font-family:Inter,/);
  assert.match(parseDesign(designText(d)).system.name, /Editorial/);
  assert.doesNotMatch(designPage(d, {designSystem: null}), /Editorial/);
  assert.match(designPage(parseDesign({}), {title: 'Empty'}), /no artboards yet/);
  assert.equal(designPreview(d).svg.includes('Georgia'), true);
});

test('frames draw as SVG: text wraps, images clip, nothing escapes', () => {
  assert.deepEqual(wrapText('one two three four', {size: 20}, 100), ['one two', 'three four']);
  assert.deepEqual(wrapText('a\n\nb', {size: 20}, 80), ['a', '', 'b']);
  const d = parseDesign({frames: [{name: 'Post "1"', w: 400, h: 300, layers: [
    {kind: 'text', text: '<script>alert(1)</script>', w: 380, font: {align: 'center'}},
    {kind: 'image', src: 'https://example.com/i.png" onload="x', w: 50, h: 50},
    {kind: 'image', src: 'https://example.com/i.png', w: 50, h: 50, radius: 10},
    {kind: 'rect', rot: 45, shadow: {}, opacity: 0.5},
  ]}]});
  const svg = frameSvg(d.frames[0], {ids: true});
  assert.ok(!svg.includes('<script'));
  assert.ok(!svg.includes('onload'));
  assert.match(svg, /text-anchor="middle"/);
  assert.match(svg, /clip-path="url\(#cl-/);
  assert.match(svg, /rotate\(45 50 50\)/);
  assert.match(svg, /<feDropShadow/);
  assert.match(svg, /data-layer="l[0-9a-f]+"/);
  const page = designPage(d, {title: 'Launch <kit>', date: '2026-12-07T00:00:00Z'});
  assert.match(page, /<h1>Launch &lt;kit&gt;<\/h1>/);
  assert.match(page, /7 Dec 2026/);
  assert.match(page, /<figcaption>Post &quot;1&quot;/);
  // The card's thumbnail stays small, without images.
  const big = parseDesign({frames: [{w: 100, h: 100, layers: Array.from({length: 400}, (_x, i) => ({kind: 'text', text: 'Line number ' + i, y: i}))}]});
  const p = designPreview(big);
  assert.ok(p.svg.length <= 8000);
  assert.equal(p.frames, 1);
  assert.ok(!designPreview(d).svg.includes('<image'));
  assert.deepEqual(designPreview(parseDesign({})), {frames: 0, svg: null});
  assert.ok(cleanLayer({kind: 'text'}).name === 'Text');
});

test('the design tool compiles and refuses misuse', async () => {
  const {defineTool} = await import('@deepseek-ai/dsh-tools');
  const k = createKind({service: () => null, where: async () => ({}), ask: async () => ({}), comments: null});
  assert.equal(k.type, 'design');
  assert.ok(defineTool(k.tool()));
  await assert.rejects(k.tool().execute({action: 'read', id: 'x'}, {}), /agent session/);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-design-'));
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

test('a design made on the Artifacts page: live edits, versions, comments on a layer call the agent', async (t) => {
  const w = await world(t);
  // A new design without a preset is one empty page: the editor shows the tips and Add an artboard.
  const blank = await w.call('/api/artifacts/design/create', {title: ''});
  assert.deepEqual([blank.body.design.frames.length, blank.body.design.pages.length], [0, 1]);
  const made = await w.call('/api/artifacts/design/create', {title: '', preset: 'instagram'});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled design');
  assert.equal(made.body.artifact.type, 'design');
  const id = made.body.artifact.id;
  const frame = made.body.design.frames[0];
  assert.deepEqual([frame.name, frame.w, frame.h], ['Square post', 1080, 1080]);
  const e1 = await w.call('/api/artifacts/design/ops', {id, title: 'Launch post', ops: [{op: 'add_layer', frame: frame.id, layer: {id: 'hl', kind: 'text', text: 'New season', x: 80, y: 80, w: 900, font: {size: 96}}}]});
  assert.equal(e1.body.artifact.title, 'Launch post');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/design/ops', {id, ops: [{op: 'add_layer', frame: frame.id, after: null, layer: {kind: 'rect', w: 1080, h: 1080, fill: '#f5d90a'}}]});
  assert.equal(e2.body.artifact.versions.length, 2);
  assert.equal(e2.body.design.frames[0].layers[0].fill, '#f5d90a');
  const got = await w.call('/api/artifacts/design?id=' + id);
  assert.equal(got.body.design.frames[0].layers.length, 2);
  const same = await w.call('/api/artifacts/design?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.equal(same.body.same, true);
  const bad = await w.call('/api/artifacts/design/ops', {id, ops: [{op: 'explode'}]});
  assert.equal(bad.status, 400);

  // The card and the page.
  const list = await w.call('/api/artifacts/list');
  assert.match(list.body.artifacts[0].preview.svg, /^<svg[\s\S]*New season/);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1>Launch post<\/h1>[\s\S]*<svg[\s\S]*New season/);

  // Comments anchor to a layer; an @mention asks the agent in a new chat.
  const c1 = await w.call('/api/artifacts/design/comment', {id, action: 'add', anchor: 'hl', text: 'Bigger?', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  assert.equal(c1.body.comments[0].blockId, 'hl');
  assert.equal(c1.body.comments[0].quote, 'New season');
  const thread = c1.body.comments[0];
  const c2 = await w.call('/api/artifacts/design/comment', {id, action: 'reply', comment: thread.id, text: '@Vertex make the headline 120 px', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.equal(w.created.length, 1);
  assert.match(w.prompts[0].content[0].text, /\[Design comment\][\s\S]*on the layer "New season" \(hl, in frame f[0-9a-f]+\)[\s\S]*Ana: @Vertex make the headline/);
  const asked = await w.call('/api/artifacts/design/ask', {id, text: 'Add a story version', anchor: frame.id});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.match(w.prompts[1].content[0].text, /\[Design request\][\s\S]*on the frame "Square post"[\s\S]*Add a story version/);
  assert.equal((await w.call('/api/artifacts/design/ask', {id, text: ' '})).status, 400);

  // Restore, then the old kind refuses the generic update.
  const resolved = await w.call('/api/artifacts/design/comment', {id, action: 'resolve', comment: thread.id});
  assert.equal(resolved.body.comments[0].resolved, true);
  const restored = await w.call('/api/artifacts/design/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  const back = await w.call('/api/artifacts/design?id=' + id);
  assert.equal(back.body.design.frames[0].layers.length, 0);
  // The person picks a design system: the poll sees it, the next edit copies it into the design and its page.
  assert.equal((await w.call('/api/artifacts/meta', {id, designSystem: 'builtin-forest'})).status, 200);
  const seen = await w.call('/api/artifacts/design?id=' + id + '&stamp=' + encodeURIComponent(back.body.stamp));
  assert.equal(seen.body.designSystem.name, 'Forest');
  const synced = await w.call('/api/artifacts/design/ops', {id, ops: [{op: 'sync_system'}]});
  assert.equal(synced.body.design.system.id, 'builtin-forest');
  assert.match((await w.call('/api/artifacts/render?id=' + id)).body.html, /Forest/);
  // A doc is not a design.
  const doc = await w.call('/api/artifacts/doc/create', {title: 'D'});
  assert.equal((await w.call('/api/artifacts/design?id=' + doc.body.artifact.id)).status, 409);
});

test('the design tool: create, read, edit, reply as the agent', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/design/create', {title: 'Kit'});
  const id = made.body.artifact.id;
  // The tool, on a mocked store and comments.
  const services = {};
  const comments = {list: async () => [{id: 'c1', blockId: 'x', quote: 'q', resolved: false, messages: [{author: 'person', name: 'Ana', text: 'hi'}]}], stamp: async () => '0', setSession: async () => {}, sessionOf: async () => null,
    reply: async (_id, c, m) => ({id: c, resolved: m.resolve === true, messages: [1, 2]})};
  let text = JSON.stringify({format: 'vx-design', v: 1, frames: [{id: 'f1', preset: 'iphone'}]});
  const view = () => ({id, title: 'Kit', type: 'design', version: 1, versions: [{label: 'x'}], revision: 1});
  services.artifacts = {
    bytes: async () => ({artifact: view(), bytes: Buffer.from(text)}),
    transform: async (_id, change) => { text = await change(text, view()); return {view: view()}; },
    publish: async (input) => { text = input.content; return {...view(), title: input.title}; },
    rename: async (_id, title) => ({...view(), title}),
  };
  const system = {id: 'mine', name: 'Mine', colors: {background: '#ffffff', text: '#111111', primary: '#0b3954', accent: '#ff5a5f'}, fonts: {heading: 'Avenir', body: 'Inter'}, radius: 12};
  const k = createKind({service: () => services, where: async () => ({sessionId: 's1', projectId: ''}), ask: async () => ({}), comments, designSystemOf: async () => system});
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const tool = k.tool();
  const c = await tool.execute({action: 'create', title: 'Poster', frames: [{preset: 'a4', layers: [{kind: 'text', text: 'Open day'}]}]}, exec);
  assert.equal(c.artifact.type, 'design');
  assert.equal(c.artifact.title, 'Poster');
  assert.deepEqual(c.frames.map((f) => f.name), ['A4']);
  const r = await tool.execute({action: 'read', id}, exec);
  assert.equal(r.pages[0].frames[0].layers[0].text, 'Open day');
  assert.equal(r.designSystem.name, 'Mine');
  assert.equal(r.openComments[0].on, 'x');
  const fid = r.pages[0].frames[0].id;
  const e = await tool.execute({action: 'edit', id, ops: [{op: 'add_layers', frame: fid, layers: [{kind: 'rect', fill: '#000'}]}], title: 'Poster v2'}, exec);
  assert.equal(e.artifact.title, 'Poster v2');
  assert.equal(e.changed.length, 1);
  await assert.rejects(tool.execute({action: 'edit', id, ops: [{op: 'delete_layer', layer: 'zz'}]}, exec), /No layer "zz"/);
  const rep = await tool.execute({action: 'reply', id, comment: 'c1', text: 'Done', resolve: true}, exec);
  assert.equal(rep.comment.resolved, true);
  // The page through render.js picks this kind by its file name.
  const out = renderArtifact({bytes: Buffer.from(text), mime: 'application/json', filename: 'x.design.json', title: 'T', date: ''});
  assert.equal(out.kind, 'html');
  assert.match(out.html, /A4/);
  // The agent's edit copied the design system in: the page shows it.
  assert.match(out.html, /Mine/);
  assert.match(k.page(text, {title: 'T'}), /font-family="Inter,/);
  assert.match(k.tool().description, /design system/);
});

test('live artboards: tweaks, picture slots and HTML edits are checked', () => {
  const props = cleanProps([
    {key: 'Accent Colour', type: 'color', value: '#C2410C'},
    {key: 'gap', type: 'number', value: 900, min: 0, max: 64, step: 4, unit: 'px'},
    {key: 'gap', type: 'text', value: 'dup'},
    {key: 'layout', type: 'select', options: ['split', 'stacked', '<b>'], value: 'nope'},
    {key: 'dark', value: true},
    {key: 'headline', value: 'Fresh bread'},
    {key: 'size', type: 'number', unit: 'vw', value: 3},
    {key: '9bad', value: 1},
    {key: 'empty', type: 'select', options: []},
    {key: 'tone', type: 'color', value: 'javascript:x'},
  ]);
  assert.deepEqual(props.map((p) => p.key), ['accent-colour', 'gap', 'layout', 'dark', 'headline', 'size', 'bad', 'tone']);
  const by = Object.fromEntries(props.map((p) => [p.key, p]));
  assert.equal(by['accent-colour'].value, '#c2410c');
  assert.deepEqual([by.gap.value, by.gap.unit, by.gap.step], [64, 'px', 4]);
  assert.deepEqual([by.layout.options, by.layout.value], [['split', 'stacked'], 'split']);
  assert.deepEqual([by.dark.type, by.dark.value], ['boolean', true]);
  assert.equal(by.headline.type, 'text');
  assert.equal(by.size.unit, '');
  assert.equal(by.tone.value, '#000000');
  assert.equal(cleanProps(Array.from({length: 40}, (_, i) => ({key: 'k' + i, value: i}))).length, 24);
  assert.deepEqual(cleanPictures({hero: 'https://example.com/a.png', bad: 'javascript:alert(1)', 'no slot': 'https://example.com/b.png', team: 'data:image/png;base64,iVBORw0KGgo='}),
    {hero: 'https://example.com/a.png', team: 'data:image/png;base64,iVBORw0KGgo='});
  assert.deepEqual(pictureSlots('<div data-picture-slot="hero"></div><img data-picture-slot=\'team\'><i data-picture-slot=logo></i><b data-picture-slot="hero"></b><u data-picture-slot="a b"></u>'), ['hero', 'team', 'logo']);
  assert.equal(editHtml('<h1>Hi</h1><p>Hi there</p>', [{old: '<h1>Hi</h1>', new: '<h1>Hello</h1>'}, {old: 'there', new: '$& you'}]), '<h1>Hello</h1><p>Hi $& you</p>');
  assert.throws(() => editHtml('<p>a</p><p>a</p>', [{old: '<p>a</p>', new: ''}]), /found 2 times/);
  assert.throws(() => editHtml('<p>a</p>', [{old: 'zz', new: ''}]), /found 0 times/);
  assert.throws(() => editHtml('<p>a</p>', [{old: '<p>a</p>', new: ' '}]), /empty/);
  assert.throws(() => editHtml('<p>a</p>', []), /1 to 50/);
  assert.throws(() => editHtml('<p>a</p>', [{old: 'a', new: 'x'.repeat(MAX_HTML)}]), /at most/);
});

test('a live artboard is its HTML with the system, tweaks, pictures and runtime first in its head', () => {
  const system = {id: 'builtin-editorial', name: 'Editorial', colors: {background: '#faf7f2', text: '#1f1f1f', primary: '#1d6b4f', secondary: '#555', accent: '#c2410c', muted: '#eee'}, fonts: {heading: 'Georgia', body: 'Inter'}, radius: 4, css: '.btn{color:red}</style><b>x</b>'};
  const css = systemCss(system);
  assert.match(css, /--ds-accent:#c2410c/);
  assert.match(css, /--ds-radius:4px/);
  assert.match(css, /--ds-font-heading:Georgia,/);
  assert.ok(!css.includes('</style>'), 'the system CSS cannot close its style element');
  assert.equal(systemCss(null), '');
  const frame = {html: '<h1 data-prop="t">x</h1><p> </p>', props: [{key: 't', type: 'text', value: '</script><script>alert(1)</script>'}], pictures: {hero: 'https://example.com/a.png'}};
  const doc = artboardDoc(frame, {system, edit: true});
  assert.match(doc, /^<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">/);
  assert.ok(doc.includes(ARTBOARD_RUNTIME) && doc.includes(ARTBOARD_BASE) && doc.includes(ARTBOARD_EDIT));
  assert.equal(doc.match(/<\/script>/g).length, 1, 'tweak values cannot end the runtime script');
  assert.ok(doc.indexOf('data-vx-system') < doc.indexOf('<h1'));
  assert.ok(!artboardDoc(frame).includes(ARTBOARD_EDIT), 'only the editor marks the slots');
  const full = artboardDoc({html: '<!DOCTYPE html><html lang="fr"><head><title>T</title></head><body>B</body></html>'}, {system});
  assert.match(full, /<html lang="fr"><head><meta charset="utf-8">.*<title>T<\/title>/s);
  assert.match(artboardDoc({html: '<html><body>B</body></html>'}), /^<html><head><meta charset/);
});

test('the agent and the person edit live artboards; drawn layers stay out of them', () => {
  const d = parseDesign(JSON.stringify({frames: [{id: 'p', name: 'Landing', w: 1280, h: 900, responsive: true, html: '<a class="cta">Go</a><div data-picture-slot="hero"></div>', props: [{key: 'accent', type: 'color', value: '#123456'}], layers: [{kind: 'rect'}]}, {id: 'd', name: 'Poster', preset: 'a4'}]}));
  const [live, drawn] = d.frames;
  assert.deepEqual([live.responsive, live.layers.length, live.props[0].value], [true, 0, '#123456']);
  assert.equal(drawn.html, undefined);
  assert.equal(parseDesign(designText(d)).frames[0].html, live.html, 'the HTML survives a round trip');
  applyAgentOps(d, [{op: 'edit_html', frame: 'p', edits: [{old: '>Go<', new: '>Book<'}]}, {op: 'update_frame', frame: 'p', props: [{key: 'accent', type: 'color', value: '#ff0000'}, {key: 'gap', type: 'number', value: 8}]}]);
  assert.match(live.html, />Book</);
  assert.deepEqual(live.props.map((p) => p.key), ['accent', 'gap']);
  assert.throws(() => applyAgentOps(d, [{op: 'add_layers', frame: 'p', layers: [{kind: 'rect'}]}]), /live \(HTML\) artboard/);
  assert.throws(() => applyAgentOps(d, [{op: 'edit_html', frame: 'd', edits: [{old: 'a', new: 'b'}]}]), /drawn with layers/);
  applyAgentOps(d, [{op: 'add_frame', name: 'Sign up', w: 390, h: 844, html: '<main>Sign up</main>'}]);
  assert.equal(d.frames.at(-1).html, '<main>Sign up</main>');
  applyAgentOps(d, [{op: 'update_frame', frame: 'd', html: '<p>now live</p>'}]);
  assert.deepEqual([drawn.html, drawn.layers.length], ['<p>now live</p>', 0]);
  // The person's side: code, tweaks, a picture, the page switch.
  applyEditorOps(d, [{op: 'set_html', id: 'p', html: '<a class="cta" href="#artboard-Sign up">Book</a><div data-picture-slot="hero"></div>'},
    {op: 'set_props', id: 'p', values: {accent: '#00ff00', gap: 9999, unknown: 1}},
    {op: 'set_picture', id: 'p', slot: 'hero', src: 'data:image/png;base64,iVBORw0KGgo='},
    {op: 'set_picture', id: 'p', slot: 'bad slot', src: 'https://example.com/x.png'},
    {op: 'set_frame', frame: {id: 'p', responsive: false}},
    {op: 'add_layer', frame: 'p', layer: {kind: 'rect'}}]);
  assert.match(live.html, /href="#artboard-Sign up"/);
  assert.deepEqual(live.props.map((p) => p.value), ['#00ff00', 100]);
  assert.deepEqual(live.pictures, {hero: 'data:image/png;base64,iVBORw0KGgo='});
  assert.equal(live.responsive, undefined);
  assert.equal(live.layers.length, 0);
  assert.throws(() => applyEditorOps(d, [{op: 'set_html', id: 'p', html: '  '}]), /needs some HTML/);
  applyEditorOps(d, [{op: 'set_picture', id: 'p', slot: 'hero', src: ''}]);
  assert.equal(live.pictures, undefined);
  // The agent reads the HTML, the tweaks and which slots are filled; the thumbnail stays small.
  applyEditorOps(d, [{op: 'set_picture', id: 'p', slot: 'hero', src: 'https://example.com/h.png'}]);
  const c = compactFrame(live);
  assert.deepEqual([c.live, c.layers, c.pictureSlots], [true, undefined, [{name: 'hero', filled: true}]]);
  assert.equal(compactFrame(drawn).html, '<p>now live</p>');
  const svg = frameSvg(live, {width: 320});
  assert.match(svg, /Live/);
  assert.ok(!svg.includes('<a class'), 'the thumbnail does not carry the HTML');
});

test('the page shows live artboards sandboxed; the print page has one sheet per artboard', () => {
  const d = parseDesign(JSON.stringify({frames: [{id: 'p', name: 'Landing', w: 1280, h: 900, responsive: true, html: '<h1>"Hi" & bye</h1>'}, {id: 's', name: 'Screen', w: 390, h: 844, html: '<p>s</p>'}, {id: 'd', name: 'Poster', preset: 'a4', layers: [{kind: 'text', text: 'Night market'}]}]}));
  const page = designPage(d, {title: 'Fournil'});
  assert.equal(page.match(/<iframe sandbox="allow-scripts allow-popups"/g).length, 2);
  assert.ok(!page.includes('allow-same-origin'));
  assert.match(page, /srcdoc="[^"]*&lt;h1>&quot;Hi&quot; &amp; bye/);
  assert.match(page, /vxFit/);
  assert.match(page, /id="artboard-p"/);
  const print = printPage(d, {title: 'Fournil', auto: false});
  assert.equal(print.match(/<section class="sheet/g).length, 3);
  assert.match(print, /@page a0\{size:1280px 900px;margin:0\}/);
  assert.match(print, /@page a2\{size:794px 1123px;margin:0\}/);
  assert.ok(!print.includes('setTimeout(function(){print()}'));
  assert.match(printPage(d, {frameId: 's'}), /1 page<\/b>.*setTimeout/s);
  assert.match(printPage(d, {frameId: 'zz', auto: true}), /No artboards to print/);
  assert.ok(!printPage(d, {frameId: 'zz', auto: true}).includes('setTimeout'));
});

test('the browser editor carries the same artboard runtime; the tool points to the skill', async () => {
  const client = await readFile(new URL('./design.client.js', import.meta.url), 'utf8');
  for (const v of [ARTBOARD_RUNTIME, ARTBOARD_BASE, ARTBOARD_EDIT]) assert.ok(client.includes(JSON.stringify(v)), 'design.client.js has a stale copy of the artboard runtime: copy it from design.js');
  assert.match(client, /const LIVE_SANDBOX = 'allow-scripts allow-forms allow-popups';/);
  assert.match(DESCRIPTION, /load the skill artifact-design\b/);
  assert.ok(!DESCRIPTION.includes('—'));
});
