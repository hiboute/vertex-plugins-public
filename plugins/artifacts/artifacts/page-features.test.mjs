// Pages: comments pinned on them (page-comments.js), their saved data and visitor (page-data.js),
// through the routes the viewer calls and the `artifact` tool the agent calls.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../projects/project-memory/index.js';
import {apply} from './index.js';
import {cleanAnchor, fixPrompt} from './page-comments.js';
import {checkQuery, compare, createPageData, merge, pathSegments, personId} from './page-data.js';
import {RUNTIME} from './connectors.js';
import {PAGE_RUNTIME, renderArtifact} from './render.js';

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-page-features-'));
  const before = {home: process.env.DSH_HOME, user: process.env.VERTEX_USER};
  process.env.DSH_HOME = join(temp, 'dsh');
  process.env.VERTEX_USER = 'ada';
  t.after(async () => {
    if (before.home === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before.home;
    if (before.user === undefined) delete process.env.VERTEX_USER; else process.env.VERTEX_USER = before.user;
    await rm(temp, {recursive: true, force: true});
  });
  const routes = new Map();
  const services = new Map();
  const tools = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const asked = [];
  const sc = {
    list: async () => ({items: [{sessionId: 's1'}]}),
    prompt: async (input) => { asked.push(input.content[0].text); },
    create: async () => {},
  };
  const injected = [];
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: () => {},
    provide: (name, value) => services.set(name, value),
    get: (name) => services.get(name) ?? (name === 'workingDirectory' ? {get: () => cwd} : name === 'sessionController' ? sc : undefined),
    inject: (deps, fn) => { if (deps.includes('tools')) injected.push(fn({tools: {register: (spec) => tools.set(spec.name, spec)}, effect: () => {}})); },
  };
  applyMemory(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  apply(ctx);
  await Promise.all(injected);
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: await response.json()};
  };
  const run = (args) => tools.get('artifact').execute(args, {agent: {session: {header: {id: 's1', cwd}}}});
  return {temp, call, run, asked};
}

test('a comment pinned to spots asks for a change; Fix with Vertex sends it; the agent answers and resolves it', async (t) => {
  const w = await world(t);
  const made = await w.run({action: 'publish', title: 'Sales', type: 'html', content: '<!DOCTYPE html><h1>Q3</h1><button id="go">Go</button>'});
  const id = made.artifact.id;
  const none = await w.call('/api/artifacts/comments?id=' + id);
  assert.deepEqual(none.body, {comments: [], open: 0, requests: 0});

  const spot = {selector: 'body > h1', text: 'Q3', tag: 'H1', label: 'Heading "Q3"', x: 0.25, y: 2, route: '', extra: 'dropped'};
  const one = await w.call('/api/artifacts/comments', {id, action: 'add', text: 'Say Q3 2026', anchors: [spot, {selector: '#go', text: 'Go', tag: 'button', label: 'Button "Go"'}, {nope: 1}], request: true, version: 1});
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.equal(one.body.open, 1);
  assert.equal(one.body.requests, 1);
  const c1 = one.body.comments[0];
  assert.equal(c1.n, 1);
  assert.equal(c1.version, 1);
  assert.equal(c1.request, true);
  assert.equal(c1.messages[0].name, 'ada');
  assert.deepEqual(c1.anchors[0], {selector: 'body > h1', text: 'Q3', tag: 'h1', label: 'Heading "Q3"', x: 0.25, y: 1, route: ''});
  assert.equal(c1.anchors.length, 2);
  const two = await w.call('/api/artifacts/comments', {id, action: 'add', text: 'Nice colours'});
  assert.equal(two.body.comments[1].n, 2);
  assert.equal(two.body.requests, 1);

  // The tool tells the agent there are comments, and lists them with their spots.
  const read = await w.run({action: 'read', id});
  assert.deepEqual([read.comments.open, read.comments.requests], [2, 1]);
  const listed = await w.run({action: 'comments', id});
  assert.deepEqual(listed.comments.map((c) => [c.n, c.request]), [[1, true], [2, false]]);
  assert.equal(listed.comments[0].pinnedTo[0].element, 'Heading "Q3"');
  assert.equal(listed.comments[0].pinnedTo[0].selector, 'body > h1');
  assert.equal(listed.comments[0].messages[0].from, 'ada');

  // Fix with Vertex: the open change requests go to the chat.
  const fix = await w.call('/api/artifacts/comments/fix', {id});
  assert.equal(fix.status, 200, JSON.stringify(fix.body));
  assert.deepEqual(fix.body.comments, [c1.id]);
  assert.equal(w.asked.length, 1);
  assert.match(w.asked[0], /^\[Artifact comments\] The person asks you to make the change requested in a comment on the page "Sales"/);
  assert.match(w.asked[0], /#1 on Heading "Q3" \(body > h1\), Button "Go" \(#go\): person: Say Q3 2026/);
  assert.match(w.asked[0], /action reply/);
  // One comment, asked on its own.
  await w.call('/api/artifacts/comments/fix', {id, comment: two.body.comments[1].id});
  assert.match(w.asked[1], /#2 on .*|#2 \(the whole page\): person: Nice colours/);

  // The agent fixes the page and answers by number; resolved comments leave the open list.
  await w.run({action: 'update', id, edits: [{old: '<h1>Q3</h1>', new: '<h1>Q3 2026</h1>'}], label: 'Fixes #1'});
  const answered = await w.run({action: 'reply', id, comment: '#1', text: 'The heading now says Q3 2026.', resolve: true});
  assert.equal(answered.comment.resolved, true);
  assert.deepEqual(answered.comment.messages.map((m) => m.from), ['ada', 'you']);
  const after = await w.call('/api/artifacts/comments?id=' + id);
  assert.deepEqual([after.body.open, after.body.requests], [1, 0]);
  assert.equal(after.body.comments[0].messages[1].author, 'agent');
  assert.equal((await w.call('/api/artifacts/comments/fix', {id})).status, 400);
  assert.equal((await w.run({action: 'comments', id})).comments.length, 1);
  assert.equal((await w.run({action: 'comments', id, all: true})).comments.length, 2);
  await assert.rejects(w.run({action: 'reply', id, comment: '#9', text: 'x'}), /No comment "#9"/);

  // The person: reply, reopen, mark as a change request, delete. Numbers are never given out again.
  const c2 = after.body.comments[1].id;
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  ok(await w.call('/api/artifacts/comments', {id, action: 'reply', comment: c2, text: 'Thanks'}));
  assert.equal(ok(await w.call('/api/artifacts/comments', {id, action: 'request', comment: c2, request: true})).requests, 1);
  ok(await w.call('/api/artifacts/comments', {id, action: 'reopen', comment: c1.id}));
  ok(await w.call('/api/artifacts/comments', {id, action: 'delete', comment: c2}));
  const three = ok(await w.call('/api/artifacts/comments', {id, action: 'add', text: 'Again'}));
  assert.deepEqual(three.comments.map((c) => c.n), [1, 3]);
  assert.equal((await w.call('/api/artifacts/comments', {id, action: 'add', text: '   '})).status, 400);
  assert.equal((await w.call('/api/artifacts/comments', {id, action: 'shout', comment: c1.id})).status, 400);
  assert.equal((await w.call('/api/artifacts/comments?id=nope')).status, 404);

  // A doc keeps the comments of its own editor.
  const doc = await w.call('/api/artifacts/doc/create', {title: 'Notes', markdown: 'Hi'});
  assert.equal((await w.call('/api/artifacts/comments?id=' + doc.body.artifact.id)).status, 400);
});

test('a page keeps documents, queries them, and knows who is looking; the agent reads and seeds them', async (t) => {
  const w = await world(t);
  const made = await w.run({action: 'publish', title: 'Poll', type: 'html', content: '<!DOCTYPE html><p>Vote</p>'});
  const id = made.artifact.id;
  // The page's channel (connectors.js RUNTIME) carries db and me: every viewer relays it.
  const db = async (data) => (await w.call('/api/artifacts/connectors', {id, op: 'db', data})).body;
  const me = (await w.call('/api/artifacts/connectors', {id, op: 'me', data: {}})).body.result;
  assert.equal(me.id, personId('ada'));
  assert.equal(me.name, 'ada');
  assert.equal(me.isOwner, true);
  assert.match(me.avatarUrl, /^data:image\/svg\+xml;base64,/);
  assert.deepEqual((await w.call('/api/artifacts/me')).body.me.id, me.id);

  assert.deepEqual((await db({op: 'get', path: 'votes/v1'})).result.doc, {id: 'v1', path: 'votes/v1', exists: false});
  const set = await db({op: 'set', path: 'votes/v1', data: {place: 'Tacos', n: 3, tags: ['a']}});
  assert.equal(set.result.rev, 1);
  await db({op: 'set', path: 'votes/v2', data: {place: 'Dosa', n: 5}});
  await db({op: 'set', path: 'votes/v3', data: {place: 'Pho'}});
  await db({op: 'set', path: 'votes/v1/notes/x', data: {deeper: true}});
  await db({op: 'update', path: 'votes/v2', data: {meta: {by: 'ada'}}});
  await db({op: 'update', path: 'votes/v2', data: {meta: {at: 1}}});
  const got = await db({op: 'get', path: 'votes/v2'});
  assert.deepEqual(got.result.doc.data, {place: 'Dosa', n: 5, meta: {by: 'ada', at: 1}});
  assert.equal((await db({op: 'update', path: 'votes/none', data: {a: 1}})).error.code, 'invalid_argument');

  // Direct children only, filters, order (missing fields last), limit.
  const all = await db({op: 'query', path: 'votes'});
  assert.deepEqual(all.result.docs.map((d) => d.id), ['v1', 'v2', 'v3']);
  const big = await db({op: 'query', path: 'votes', where: [['n', '>=', 4]]});
  assert.deepEqual(big.result.docs.map((d) => d.id), ['v2']);
  const desc = await db({op: 'query', path: 'votes', orderBy: ['n', 'desc'], limit: 2});
  assert.deepEqual(desc.result.docs.map((d) => d.id), ['v2', 'v1']);
  const asc = await db({op: 'query', path: 'votes', orderBy: ['n']});
  assert.deepEqual(asc.result.docs.map((d) => d.id), ['v1', 'v2', 'v3']);
  assert.deepEqual((await db({op: 'query', path: 'votes', where: [['tags', 'array-contains', 'a']]})).result.docs.map((d) => d.id), ['v1']);
  assert.deepEqual((await db({op: 'query', path: 'votes', where: [['place', 'in', ['Pho', 'Dosa']]]})).result.docs.map((d) => d.id), ['v2', 'v3']);
  assert.deepEqual((await db({op: 'query', path: 'votes/v1/notes'})).result.docs.map((d) => d.id), ['x']);

  // Wrong paths, bodies and filters come back with Claude's codes.
  assert.equal((await db({op: 'get', path: 'votes'})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'query', path: 'votes/v1'})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'set', path: 'votes/v9', data: [1]})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'set', path: 'votes/../x', data: {}})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'set', path: 'big/one', data: {s: 'x'.repeat(300 * 1024)}})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'query', path: 'votes', where: [['n', 'like', 1]]})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'nope'})).error.code, 'invalid_argument');

  // Each person's own subtree: another id's reads as missing and refuses writes.
  assert.equal((await db({op: 'set', path: 'data/users/' + me.id + '/prefs', data: {dark: true}})).result.rev > 0, true);
  assert.equal((await db({op: 'set', path: 'data/users/u_other/prefs', data: {}})).error.code, 'invalid_argument');
  assert.equal((await db({op: 'get', path: 'data/users/u_other/prefs'})).result.doc.exists, false);
  assert.equal((await db({op: 'query', path: 'data/users/u_other'})).result.docs.length, 0);

  await db({op: 'delete', path: 'votes/v3'});
  const rev = (await db({op: 'rev'})).result.rev;
  await db({op: 'delete', path: 'votes/v3'});
  assert.equal((await db({op: 'rev'})).result.rev, rev, 'deleting nothing changes nothing');

  // The agent sees the data, seeds a document and reads it back.
  const read = await w.run({action: 'read', id});
  assert.equal(read.savedData.documents, 4);
  const listed = await w.run({action: 'data', id, op: 'list', path: 'votes'});
  assert.deepEqual(listed.documents.map((d) => d.path), ['votes/v1', 'votes/v2', 'votes/v1/notes/x']);
  assert.equal(listed.documents[0].by, 'person');
  await w.run({action: 'data', id, op: 'set', path: 'votes/v4', data: {place: 'Ramen'}});
  assert.deepEqual((await w.run({action: 'data', id, op: 'get', path: 'votes/v4'})).data, {place: 'Ramen'});
  await assert.rejects(w.run({action: 'data', id, op: 'set', path: 'votes', data: {}}), /odd|even/);

  // A new version keeps the data; deleting the artifact deletes it.
  await w.run({action: 'update', id, content: '<!DOCTYPE html><p>Vote again</p>'});
  assert.equal((await db({op: 'get', path: 'votes/v4'})).result.doc.exists, true);
  const files = async () => { try { return await readdir(join(w.temp, 'dsh', 'artifacts', 'page-data')); } catch { return []; } };
  assert.equal((await files()).length, 1);
  assert.equal(((await stat(join(w.temp, 'dsh', 'artifacts', 'page-data', (await files())[0]))).mode & 0o777), 0o600);
  await w.call('/api/artifacts/act', {action: 'remove', id});
  assert.equal((await files()).length, 0);
  assert.equal((await w.call('/api/artifacts/connectors', {id, op: 'db', data: {op: 'rev'}})).status, 404);
});

test('page-data helpers follow Claude\'s rules for paths, merges, order and queries', () => {
  assert.deepEqual(pathSegments('a/b', 'doc'), ['a', 'b']);
  assert.throws(() => pathSegments('a', 'doc'), /even/);
  assert.throws(() => pathSegments('a/b', 'collection'), /odd/);
  assert.throws(() => pathSegments('a/b c', 'doc'), /letters/);
  assert.throws(() => pathSegments(Array(18).fill('a').join('/'), 'doc'), /16/);
  assert.deepEqual(merge({a: {b: 1, c: [1]}, d: 1}, {a: {c: [2]}, e: 2}), {a: {b: 1, c: [2]}, d: 1, e: 2});
  assert.deepEqual([3, 'b', null, true, 1, 'a'].sort(compare), [null, true, 1, 3, 'a', 'b']);
  assert.deepEqual(checkQuery({where: [['a', '==', 1]], orderBy: ['a', 'up'], limit: 5}), {where: [['a', '==', 1]], orderBy: ['a', 'asc'], limit: 5});
  assert.throws(() => checkQuery({limit: 1001}), /1000/);
  assert.throws(() => checkQuery({where: [['a', 'in', 'x']]}), /array/);
  assert.equal(personId('Ada'), personId('ada'));
  assert.notEqual(personId('ada'), personId('bob'));
  assert.doesNotMatch(personId('ada'), /ada/);
  assert.equal(cleanAnchor({selector: ''}), null);
  assert.equal(cleanAnchor({selector: 'p', x: 'no'}).x, 0.5);
  assert.match(fixPrompt({id: 'a1', title: 'T', type: 'react', version: 4}, [{n: 2, anchors: [], messages: [{author: 'person', text: 'Bigger'}]}]), /#2 \(the whole page\): person: Bigger/);
});

test('every page gets window.claude (mcp, db, user) and the pin runtime', () => {
  const html = renderArtifact({bytes: Buffer.from('<!DOCTYPE html><html><head></head><body>x</body></html>'), mime: 'text/html', filename: 'a.html', title: 'A'}).html;
  assert.ok(html.includes("capability === 'db'"));
  assert.ok(html.includes('function pinOp'));
  const react = renderArtifact({bytes: Buffer.from('export default function A(){ return <p>hi</p>; }'), mime: 'text/jsx', filename: 'a.jsx', title: 'A'}).html;
  assert.ok(react.includes("capability === 'user'"), 'a component gets window.claude too');
  // Both runtimes are plain scripts.
  assert.doesNotThrow(() => new Function(RUNTIME));
  assert.doesNotThrow(() => new Function(PAGE_RUNTIME));
});

test('a first write and a read at the same time share one copy of the data, so the write is kept', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'vertex-page-data-race-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const exists = async () => {};
  await createPageData({home, exists, login: 'ada'}).handle({id: 'a', op: 'set', path: 'n/zero', data: {v: 0}});
  const data = createPageData({home, exists, login: 'ada'});
  const [set] = await Promise.all([data.handle({id: 'a', op: 'set', path: 'n/one', data: {v: 1}}), data.handle({id: 'a', op: 'rev'}), data.handle({id: 'a', op: 'get', path: 'n/one'}),
    ...[1, 2, 3, 4, 5, 6].map((n) => Promise.resolve().then(async () => { for (let i = 0; i < n; i++) await null; return data.handle({id: 'a', op: 'rev'}); }))]);
  assert.equal(set.error, undefined);
  await data.handle({id: 'a', op: 'set', path: 'n/two', data: {v: 2}});
  const again = createPageData({home, exists, login: 'ada'});
  const both = await again.handle({id: 'a', op: 'query', path: 'n'});
  assert.deepEqual(both.result.docs.map((d) => d.id).sort(), ['one', 'two', 'zero']);
});

test('a read that shows a newer revision refreshes the watchers, even between polls', async () => {
  // The page runtime against a fake app bridge: the server changes the document, then an unrelated get answers first.
  let server = {rev: 1, v: 1};
  const handler = {postMessage: async ({op, data}) => ({result: op === 'db' && data.op === 'get'
    ? {rev: server.rev, doc: {id: data.path.split('/').pop(), path: data.path, exists: true, data: {v: data.path === 'x/y' ? server.v : 0}}}
    : {rev: server.rev}})};
  const win = {webkit: {messageHandlers: {vxConnectors: handler}}, addEventListener() {}};
  const run = new Function('window', 'document', 'btoa', 'setInterval', 'clearInterval', RUNTIME + '\nreturn window.claude;');
  const claude = run(win, {hidden: false}, (x) => Buffer.from(x).toString('base64'), () => 1, () => {});
  const db = await claude.use('db');
  assert.ok(db, 'the page has a viewer');
  const seen = [];
  db.doc('x/y').onSnapshot((snap) => seen.push(snap.data().v));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(seen, [1]);
  server = {rev: 2, v: 2};
  await db.doc('other/doc').get();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(seen, [1, 2]);
});
