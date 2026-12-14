// Plain artifacts' viewer routes (pages.js): Code, Changes, Restore, Try fixing and Download as a page.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../projects/project-memory/index.js';
import {apply, artifactTool} from './index.js';
import {createPages, diffHunks, diffLines, PLAIN_TYPES, typeOfVersion} from './pages.js';

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-pages-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: () => {},
    provide: (name, value) => services.set(name, value),
    get: (name) => services.get(name) ?? (name === 'workingDirectory' ? {get: () => cwd} : undefined),
  };
  applyMemory(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  apply(ctx);
  const send = (map) => async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await map.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    const type = response.headers.get('content-type') ?? '';
    return {status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : await response.text()};
  };
  const where = async (session) => ({sessionId: session.header.id, cwd, projectId: null});
  const tool = artifactTool(() => services.get('projectKnowledge'), where);
  const run = (args) => tool.execute(args, {agent: {session: {header: {id: 's1', cwd}}}});
  return {call: send(routes), run, send, service: () => services.get('projectKnowledge')};
}

test('diffLines finds the shortest edit script and keeps the order of both texts', () => {
  const a = ['a', 'b', 'c', 'd', 'e'];
  const b = ['a', 'c', 'd', 'x', 'e', 'f'];
  const ops = diffLines(a, b);
  assert.deepEqual(ops.filter(([op]) => op !== '+').map(([, t]) => t), a);
  assert.deepEqual(ops.filter(([op]) => op !== '-').map(([, t]) => t), b);
  assert.equal(ops.filter(([op]) => op !== '=').length, 3);
  assert.deepEqual(diffLines([], ['x']), [['+', 'x']]);
  assert.deepEqual(diffLines(['x'], []), [['-', 'x']]);
  assert.deepEqual(diffLines(['x', 'y'], ['x', 'y']), [['=', 'x'], ['=', 'y']]);
  // Past the limit the middle is one removal and one addition, still in order.
  const big = diffLines(['1', 'a', 'b', 'c', '2'], ['1', 'x', 'y', 'z', '2'], 1);
  assert.deepEqual(big.map(([op]) => op), ['=', '-', '-', '-', '+', '+', '+', '=']);
});

test('diffHunks counts changes and keeps three lines of context around each', () => {
  const before = Array.from({length: 20}, (_, i) => 'line ' + (i + 1)).join('\n') + '\n';
  const after = before.replace('line 3\n', 'line three\n').replace('line 18\n', '');
  const d = diffHunks(before, after);
  assert.equal(d.added, 1);
  assert.equal(d.removed, 2);
  assert.equal(d.hunks.length, 2);
  assert.deepEqual(d.hunks[0].lines.map(([op, t]) => op + t), ['=line 1', '=line 2', '-line 3', '+line three', '=line 4', '=line 5', '=line 6']);
  assert.equal(d.hunks[0].oldStart, 1);
  assert.equal(d.hunks[1].oldStart, 15);
  assert.equal(d.hunks[1].newStart, 15);
  assert.deepEqual(d.hunks[1].lines.map(([op]) => op), ['=', '=', '=', '-', '=', '=']);
  assert.deepEqual(diffHunks('same\r\n', 'same\n'), {added: 0, removed: 0, hunks: []});
});

test('typeOfVersion maps a version back to the type it is published as', () => {
  assert.equal(typeOfVersion({mime: 'text/html'}, {type: 'html'}), 'html');
  assert.equal(typeOfVersion({mime: 'text/jsx'}, {type: 'react'}), 'react');
  assert.equal(typeOfVersion({mime: 'text/vnd.mermaid'}, {type: 'mermaid'}), 'mermaid');
  assert.equal(typeOfVersion({mime: 'image/svg+xml'}, {type: 'svg'}), 'svg');
  assert.equal(typeOfVersion({mime: 'text/markdown'}, {type: 'markdown'}), 'markdown');
  assert.equal(typeOfVersion({mime: 'text/plain', filename: 'a.py'}, {type: 'code'}), 'code');
  assert.equal(typeOfVersion({mime: 'text/plain', filename: 'letter.txt'}, {type: 'text'}), 'text');
  assert.equal(typeOfVersion({mime: 'text/csv', filename: 'a.csv'}, {type: 'file'}), 'file');
  assert.equal(typeOfVersion({mime: 'image/png'}, {type: 'file'}), 'file');
  assert.ok(PLAIN_TYPES.includes('react') && !PLAIN_TYPES.includes('doc'));
});

test('Code view, Changes, Restore and Download as a page through the routes', async (t) => {
  const w = await world(t);
  const made = await w.run({action: 'publish', title: 'Counter', type: 'react', content: 'export default function App() {\n  return <p>Count: 1</p>;\n}\n'});
  const id = made.artifact.id;
  await w.run({action: 'update', id, edits: [{old: 'Count: 1', new: 'Count: 2'}], label: 'Two'});

  const source = await w.call('/api/artifacts/source?id=' + id + '&version=2');
  assert.equal(source.status, 200);
  assert.equal(source.body.language, 'tsx');
  assert.equal(source.body.version, 2);
  assert.equal(source.body.lines.length, 3);
  assert.ok(source.body.lines[0].some(([c, v]) => c === 'k' && v === 'export'));
  assert.equal(source.body.lines.map((l) => l.map(([, v]) => v).join('')).join('\n'), 'export default function App() {\n  return <p>Count: 2</p>;\n}');

  const diff = await w.call('/api/artifacts/diff?id=' + id);
  assert.equal(diff.body.from, 1);
  assert.equal(diff.body.to, 2);
  assert.equal(diff.body.added, 1);
  assert.equal(diff.body.removed, 1);
  assert.deepEqual(diff.body.hunks[0].lines.filter(([op]) => op !== '=').map(([op, t]) => op + t.trim()), ['-return <p>Count: 1</p>;', '+return <p>Count: 2</p>;']);
  assert.equal((await w.call('/api/artifacts/diff?id=' + id + '&from=1&to=9')).status, 404);

  const restored = await w.call('/api/artifacts/restore', {id, version: 1});
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.equal(restored.body.artifact.version, 3);
  assert.deepEqual([restored.body.artifact.versions.at(-1).label, restored.body.artifact.versions.at(-1).author], ['Restored version 1', 'person']);
  assert.match((await w.run({action: 'read', id})).text, /Count: 1/);
  assert.equal((await w.call('/api/artifacts/item?id=' + id)).body.artifact.type, 'react');
  assert.equal((await w.call('/api/artifacts/restore', {id, version: 3})).status, 400);
  assert.equal((await w.call('/api/artifacts/restore', {id, version: 7})).status, 404);

  const page = await w.call('/api/artifacts/export?id=' + id + '&version=2&format=html');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-disposition'), /attachment; .*filename\*=UTF-8''counter\.html/);
  assert.match(page.headers.get('content-security-policy'), /^sandbox; default-src 'none'/);
  assert.match(page.body, /<!DOCTYPE html>/);
  assert.match(page.body, /window\.React/);
  assert.match(page.body, /Count: 2/);
  assert.equal((await w.call('/api/artifacts/export?id=' + id + '&format=pdf')).status, 400);
});

test('a code version is highlighted in its language; a doc keeps its own versions', async (t) => {
  const w = await world(t);
  const code = await w.run({action: 'publish', title: 'Fib', type: 'code', language: 'python', content: 'def fib(n):\n    # small\n    return n if n < 2 else fib(n - 1) + fib(n - 2)\n'});
  const source = await w.call('/api/artifacts/source?id=' + code.artifact.id);
  assert.equal(source.body.language, 'fib.py');
  assert.deepEqual(source.body.lines[1].map(([c]) => c), ['', 'c']);
  assert.ok(source.body.lines[0].some(([c, v]) => c === 'k' && v === 'def'));
  const flow = await w.run({action: 'publish', title: 'Release flow', type: 'mermaid', content: 'flowchart LR\n  A --> B\n'});
  const item = (await w.call('/api/artifacts/item?id=' + flow.artifact.id)).body.artifact;
  assert.deepEqual([item.type, item.versions[0].mime, item.versions[0].filename], ['mermaid', 'text/vnd.mermaid', 'release-flow.mmd']);
  assert.equal((await w.call('/api/artifacts/source?id=' + flow.artifact.id)).body.language, 'mermaid');
  await assert.rejects(w.run({action: 'publish', title: 'x', type: 'vue', content: 'x'}), /react, mermaid/);
  const doc = await w.service().artifacts.publish({sessionId: 's1', title: 'Notes', type: 'doc', content: JSON.stringify({blocks: []})});
  assert.equal(doc.type, 'doc');
  const refused = await w.call('/api/artifacts/restore', {id: doc.id, version: 1});
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /own editor/);
});

test('Try fixing sends the error to the chat that made the artifact, once it is a plain one', async (t) => {
  const w = await world(t);
  const made = await w.run({action: 'publish', title: 'Broken', type: 'html', content: '<!DOCTYPE html><script>window.boom();</script>'});
  const asked = [];
  const routes = new Map();
  const route = (path, _methods, handler) => routes.set(path, {fetch: async (request) => {
    try { const out = await handler(request, new URL(request.url)); return out instanceof Response ? out : Response.json(out); } catch (error) { return Response.json({error: error.message}, {status: error.status ?? 500}); }
  }});
  const body = async (request) => JSON.parse(await request.text());
  createPages({service: w.service, ask: async (view, text) => { asked.push([view.id, text]); return {sessionId: 's1'}; }}).routes(route, body);
  const call = w.send(routes);
  const out = await call('/api/artifacts/fix', {id: made.artifact.id, version: 1, message: 'TypeError: window.boom\n is not a function', where: 'line 1:22'});
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual(out.body, {asked: true, sessionId: 's1'});
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], made.artifact.id);
  assert.match(asked[0][1], /^\[Artifact error\] The page "Broken" \(artifact id [\w-]+, version 1, the newest\) shows an error in the viewer: TypeError: window\.boom is not a function \(line 1:22\)\./);
  assert.match(asked[0][1], /action update/);
  assert.equal((await call('/api/artifacts/fix', {id: made.artifact.id, message: '  '})).status, 400);
  assert.equal((await call('/api/artifacts/fix', {id: 'nope', message: 'x'})).status, 404);
  // Without chats the route says so instead of failing silently.
  const lone = new Map();
  createPages({service: w.service}).routes((path, _m, handler) => lone.set(path, {fetch: async (request) => {
    try { return Response.json(await handler(request, new URL(request.url))); } catch (error) { return Response.json({error: error.message}, {status: error.status}); }
  }}), body);
  assert.equal((await w.send(lone)('/api/artifacts/fix', {id: made.artifact.id, message: 'x'})).status, 503);
});
