/**
 * Connectors for artifact pages, as in the Claude app: a page asks
 * `await window.claude.use('mcp')` and calls `listTools(server)` and
 * `callTool(server, tool, args)` on the person's connectors (the `github`
 * connector on their own GitHub sign-in, mcp-connectors). The page never holds
 * a token: it runs sandboxed without the harness origin, and every call goes
 * through the viewer that shows it (web: postMessage to the parent frame;
 * iPhone, iPad, Mac: the `vxConnectors` script handler), which asks this Host.
 *
 * The Host answers only for an artifact the person owns, only read tools
 * (get_, list_, search_, *_read), and only once the person allowed that
 * connector for that artifact in the viewer (`grant`). Grants live at
 * `$DSH_HOME/artifacts/connector-grants.json` (0600).
 *
 * Errors carry the codes the Claude app uses, so a page written for Claude
 * works here unchanged: server_not_connected, approval_required,
 * blocked_by_policy, tool_error, response_too_large.
 */
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toolSchemas } from '@local/vertex-kit/tools';

/** A connector tool a page may call: one that reads. */
export const READ_TOOL = /^(?:get|list|search)_|_read$/;
/** Largest answer handed to a page. */
export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const SERVER = /^[A-Za-z0-9_-]{1,32}$/;
const TOOL = /^[A-Za-z0-9_.-]{1,128}$/;
const CALL_TIMEOUT_MS = 120_000;

export class ConnectorError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * The script put at the top of every page (render.js). It defines `window.claude.use` unless the
 * page already has one: 'mcp' (connectors), 'db' (saved data) and 'user' (who is looking,
 * page-data.js); 'db' and 'user' resolve null without a viewer (a page on its own tab, a shared
 * link), and any other name resolves null, as in Claude.
 */
export const RUNTIME = `(function(){
if (window.claude && typeof window.claude.use === 'function') return;
var seq = 0, waits = {};
var handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.vxConnectors;
var viewer = Boolean(handler || (window.parent && window.parent !== window));
function fail(code, message) { var e = new Error(message); e.code = code; return e; }
function settle(id, m) {
  var w = waits[id]; if (!w) return; delete waits[id];
  if (m && m.error) w.reject(fail(m.error.code || 'tool_error', m.error.message || 'The connector call failed.'));
  else w.resolve(m ? m.result : undefined);
}
window.addEventListener('message', function (e) {
  var m = e.data;
  if (e.source !== window.parent || !m || m.vxConnectors !== 1 || typeof m.id !== 'string') return;
  settle(m.id, m);
});
function send(op, data) {
  return new Promise(function (resolve, reject) {
    var id = 'c' + (++seq) + '-' + Date.now();
    waits[id] = {resolve: resolve, reject: reject};
    if (handler) {
      handler.postMessage({id: id, op: op, data: data}).then(function (m) { settle(id, m); }, function (err) { settle(id, {error: {code: 'tool_error', message: String(err && err.message || err)}}); });
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage({vxConnectors: 1, id: id, op: op, data: data}, '*');
    } else {
      settle(id, {error: {code: 'server_not_connected', message: 'Open this page in the Vertex viewer to use your connectors.'}});
    }
  });
}
var mcp = {
  listTools: function (server) { return send('listTools', {server: server}); },
  callTool: function (server, tool, args) { return send('callTool', {server: server, tool: tool, args: args || {}}); }
};
// claude.use('db'): documents at slash paths, kept by Vertex for this artifact (page-data.js).
var SEG = /^[A-Za-z0-9_.~:@+-]{1,200}$/;
var META = Object.freeze({fromCache: false, hasPendingWrites: false});
function segments(path, even) {
  if (typeof path !== 'string' || !path) throw new TypeError('A db path is a non-empty string.');
  var p = path.split('/');
  if (p.length > 16) throw new TypeError('A db path has at most 16 segments.');
  for (var i = 0; i < p.length; i++) if (!SEG.test(p[i]) || p[i] === '.' || p[i] === '..') throw new TypeError('Path segment "' + p[i].slice(0, 40) + '" uses letters, digits and _ - . ~ : @ + only.');
  if ((p.length % 2 === 0) !== even) throw new TypeError('"' + path + '" has ' + p.length + ' segments: a ' + (even ? 'document' : 'collection') + ' path has an ' + (even ? 'even' : 'odd') + ' number.');
  return p;
}
function freeze(v) { if (v && typeof v === 'object') { Object.keys(v).forEach(function (k) { freeze(v[k]); }); Object.freeze(v); } return v; }
var snaps = {};
function snapOf(d) {
  var key = JSON.stringify(d.exists ? d.data : null);
  var old = snaps[d.path];
  if (old && old.key === key) return old.snap;
  var data = d.exists ? freeze(JSON.parse(key)) : undefined;
  var snap = Object.freeze({id: d.id, exists: Boolean(d.exists), data: function () { return data; }, metadata: META});
  snaps[d.path] = {key: key, snap: snap};
  return snap;
}
function newId() {
  var a = new Uint8Array(15), c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', out = '';
  crypto.getRandomValues(a);
  for (var i = 0; i < a.length; i++) out += c[a[i] % 62];
  return out;
}
var rev = -1, watchers = [], timer = null;
// Any answer that shows a newer revision refreshes the watchers, so a read between two polls
// cannot hide a change from them.
function db(req) { return send('db', req).then(function (r) { if (r && typeof r.rev === 'number' && r.rev > rev) { var first = rev < 0; rev = r.rev; if (!first && watchers.length) setTimeout(refresh, 0); } return r; }); }
function body(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  try { return JSON.parse(JSON.stringify(data)); } catch (e) { return null; }
}
function write(req) {
  if (req.op !== 'delete' && !(req.data = body(req.data))) return Promise.reject(fail('invalid_argument', 'A document is a JSON object.'));
  return db(req).then(function () { refresh(); });
}
function deliver(w, r) {
  if (w.dead) return;
  if (w.spec.doc) {
    var key = JSON.stringify(r.doc);
    if (key === w.last) return;
    w.last = key;
    w.next(snapOf(r.doc));
    return;
  }
  var k = JSON.stringify(r.docs);
  if (k === w.last) return;
  w.last = k;
  var docs = r.docs.map(snapOf), before = w.docs || [], changes = [];
  before.forEach(function (d, i) { if (!docs.some(function (x) { return x.id === d.id; })) changes.push({type: 'removed', doc: d, oldIndex: i, newIndex: -1}); });
  docs.forEach(function (d, i) {
    var j = -1; for (var n = 0; n < before.length; n++) if (before[n].id === d.id) j = n;
    if (j < 0) changes.push({type: 'added', doc: d, oldIndex: -1, newIndex: i});
    else if (before[j] !== d || j !== i) changes.push({type: 'modified', doc: d, oldIndex: j, newIndex: i});
  });
  w.docs = docs;
  w.next(Object.freeze({docs: docs, size: docs.length, empty: !docs.length, metadata: META, docChanges: function () { return changes.slice(); }}));
}
function load(w) {
  var req = w.spec.doc ? {op: 'get', path: w.spec.path} : {op: 'query', path: w.spec.path, where: w.spec.q.where, orderBy: w.spec.q.orderBy, limit: w.spec.q.limit};
  return db(req).then(function (r) { deliver(w, r); }, function (e) {
    if (w.dead || e.code === 'unavailable' || e.code === 'tool_error') return;
    w.dead = true;
    watchers = watchers.filter(function (x) { return x !== w; });
    if (w.error) w.error({code: e.code, message: e.message}); else if (window.reportError) window.reportError(e);
  });
}
function refresh() { watchers.forEach(load); }
function poll() {
  if (timer || !watchers.length) return;
  timer = setInterval(function () {
    if (!watchers.length) { clearInterval(timer); timer = null; return; }
    if (document.hidden) return;
    db({op: 'rev'}).then(function () {}, function () {});
  }, 1500);
}
function watch(spec, next, error) {
  if (typeof next !== 'function') throw new TypeError('onSnapshot needs a callback.');
  var w = {spec: spec, next: next, error: typeof error === 'function' ? error : null};
  if (watchers.length >= 64) {
    setTimeout(function () { var e = {code: 'resource_exhausted', message: 'A page may watch at most 64 documents or queries.'}; if (w.error) w.error(e); }, 0);
    return function () {};
  }
  watchers.push(w);
  load(w);
  poll();
  return function () { w.dead = true; watchers = watchers.filter(function (x) { return x !== w; }); };
}
function docRef(path) {
  segments(path, true);
  var ref = {
    id: path.split('/').pop(), path: path,
    get: function () { return db({op: 'get', path: path}).then(function (r) { return snapOf(r.doc); }); },
    set: function (data) { return write({op: 'set', path: path, data: data}); },
    update: function (data) { return write({op: 'update', path: path, data: data}); },
    delete: function () { return write({op: 'delete', path: path}); },
    // One person opens this viewer: a lease is always granted.
    acquire: function (o) { var ttl = Math.min(600000, Math.max(1000, Number(o && o.ttlMs) || 30000)); var go = o && o.data ? ref.get().then(function (s) { return s.exists ? ref.update(o.data) : ref.set(o.data); }) : Promise.resolve(); return go.then(function () { return {acquired: true, version: 1, expiresAt: new Date(Date.now() + ttl).toISOString(), holder: o && o.holder}; }); },
    onSnapshot: function (next, error) { return watch({doc: true, path: path}, next, error); },
    collection: function (sub) { return collection(path + '/' + sub); }
  };
  return Object.freeze(ref);
}
var OPS = ['==', '!=', '<', '<=', '>', '>=', 'in', 'not-in', 'array-contains'];
function query(path, q) {
  return {
    where: function (field, op, value) { if (OPS.indexOf(op) < 0) throw new TypeError('Unknown filter operator "' + op + '".'); return Object.freeze(query(path, {where: q.where.concat([[field, op, value]]), orderBy: q.orderBy, limit: q.limit})); },
    orderBy: function (field, dir) { return Object.freeze(query(path, {where: q.where, orderBy: [field, dir === 'desc' ? 'desc' : 'asc'], limit: q.limit})); },
    limit: function (n) { return Object.freeze(query(path, {where: q.where, orderBy: q.orderBy, limit: n})); },
    get: function () { var w = {spec: {path: path, q: q}, next: function (s) { w.out = s; }}; return db({op: 'query', path: path, where: q.where, orderBy: q.orderBy, limit: q.limit}).then(function (r) { deliver(w, r); return w.out; }); },
    onSnapshot: function (next, error) { return watch({path: path, q: q}, next, error); }
  };
}
function collection(path) {
  segments(path, false);
  var c = query(path, {where: [], orderBy: null, limit: null});
  c.path = path;
  c.doc = function (id) { return docRef(path + '/' + (id === undefined ? newId() : id)); };
  c.add = function (data) { var r = c.doc(); return r.set(data).then(function () { return r; }); };
  return Object.freeze(c);
}
var dbApi = Object.freeze({doc: docRef, collection: collection});
// claude.use('user'): who is looking. Only the artifact's owner opens the Vertex viewer.
var GENERIC = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="32" fill="#8a8a8a"/><circle cx="32" cy="25" r="11" fill="#fff"/><path d="M12 54c3-11 11-16 20-16s17 5 20 16" fill="#fff"/></svg>');
var mine = null;
function me() { return mine || (mine = send('me', {}).then(function (m) { return m && m.id ? m : null; }, function () { return null; })); }
function profile(m, id) {
  var it = Boolean(m && id === m.id);
  return Object.freeze({id: id, name: it ? m.name || '' : '', avatarUrl: it ? m.avatarUrl : GENERIC, color: it ? m.color : '#8a8a8a', email: null, isMe: it, guest: false, roles: null});
}
function viewerOf(m) { return Object.freeze(m ? {id: m.id, name: m.name || '', avatarUrl: m.avatarUrl, color: m.color, email: null, isOwner: Boolean(m.isOwner), canEdit: Boolean(m.canEdit)} : {id: null, name: '', avatarUrl: GENERIC, color: '#8a8a8a', email: null, isOwner: false, canEdit: false}); }
var userApi = Object.freeze({
  me: function () { return me().then(viewerOf); },
  id: function () { return me().then(function (m) { return m ? m.id : null; }); },
  name: function () { return me().then(function (m) { return m ? m.name || '' : ''; }); },
  avatarUrl: function () { return me().then(function (m) { return m ? m.avatarUrl : null; }); },
  email: function () { return Promise.resolve(null); },
  isOwner: function () { return me().then(function (m) { return Boolean(m && m.isOwner); }); },
  canEdit: function () { return me().then(function (m) { return Boolean(m && m.canEdit); }); },
  can: function (name) { return me().then(function (m) { return m ? (name === 'data.write' || name === 'files.write' || name === 'assets.write') && Boolean(m.canEdit) : null; }); },
  profiles: function (ids) { return me().then(function (m) { var out = {}; (typeof ids === 'string' ? [ids] : Array.prototype.slice.call(ids || [])).forEach(function (id) { out[id] = profile(m, id); }); return out; }); },
  search: function (q) { return me().then(function (m) { return m && (!q || String(m.name || '').toLowerCase().indexOf(String(q).toLowerCase()) >= 0) ? [profile(m, m.id)] : []; }); }
});
window.claude = Object.assign(window.claude || {}, {
  // An unknown capability, or one this view cannot run (no viewer: a page on its own tab or a
  // shared link), resolves null, as in Claude.
  use: function (capability) {
    if (capability === 'mcp') return Promise.resolve(mcp);
    if (capability === 'db') return Promise.resolve(viewer ? dbApi : null);
    if (capability === 'user') return Promise.resolve(viewer ? userApi : null);
    return Promise.resolve(null);
  }
});
})();`;

/**
 * @param html - a page.
 * @returns the page with the connector runtime as its first script.
 */
export function withRuntime(html) {
  const tag = '<script>' + RUNTIME + '</script>';
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + tag + html.slice(doctype[0].length);
  return tag + html;
}

/** The answer a page reads: the structured result, else the text parsed as JSON, else the text. */
export function payloadOf(value) {
  if (value && typeof value === 'object' && value.structuredContent !== undefined) return value.structuredContent;
  const text = (Array.isArray(value?.content) ? value.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
  try { return JSON.parse(text); } catch { return text; }
}

function grantsStore(home) {
  const file = join(home, 'artifacts', 'connector-grants.json');
  let cache = null;
  const load = async () => {
    if (cache) return cache;
    try { cache = JSON.parse(await readFile(file, 'utf8')); } catch { cache = {}; }
    if (!cache || typeof cache !== 'object' || Array.isArray(cache)) cache = {};
    return cache;
  };
  const save = async () => {
    await mkdir(join(home, 'artifacts'), {recursive: true, mode: 0o700});
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(cache, null, 2) + '\n', {mode: 0o600});
    await rename(tmp, file);
    await chmod(file, 0o600).catch(() => {});
  };
  return {
    async of(id) { return Object.keys((await load())[id] ?? {}).sort(); },
    async has(id, server) { return Boolean((await load())[id]?.[server]); },
    async set(id, server, allow) {
      const all = await load();
      if (allow) all[id] = {...(all[id] ?? {}), [server]: new Date().toISOString()};
      else if (all[id]) { delete all[id][server]; if (!Object.keys(all[id]).length) delete all[id]; }
      await save();
      return this.of(id);
    },
  };
}

/**
 * @param options.tools - () => the Host tool registry (schemas, execute), or null.
 * @param options.exists - async (artifactId) => whether the person has it (throws a 404 otherwise).
 * @param options.home - DSH_HOME.
 * @returns the bridge: answer(input), grant(input), grants(id).
 */
export function createConnectorBridge({tools, exists, home = process.env.DSH_HOME ?? join(homedir(), '.dsh')}) {
  const grants = grantsStore(home);
  const toolsOf = (server) => {
    const registry = tools();
    if (!registry) return [];
    const prefix = `mcp__${server}__`;
    let schemas = [];
    try { schemas = toolSchemas(registry); } catch { schemas = []; }
    return schemas.filter((s) => typeof s?.name === 'string' && s.name.startsWith(prefix))
      .map((s) => ({name: s.name.slice(prefix.length), description: typeof s.description === 'string' ? s.description.slice(0, 400) : '', inputSchema: s.parameters ?? s.inputSchema ?? {type: 'object'}}));
  };
  const checkServer = (server) => {
    if (typeof server !== 'string' || !SERVER.test(server)) throw new ConnectorError('server_not_connected', 'Name a connector, such as "github".');
    const list = toolsOf(server);
    if (!list.length) throw new ConnectorError('server_not_connected', `No connector named "${server}" is running. Add it in Settings, MCP connectors.`);
    return list;
  };

  async function answer(input) {
    const id = String(input?.id ?? '');
    await exists(id);
    const op = input?.op;
    const data = input?.data ?? {};
    if (op === 'listTools') {
      const server = data.server;
      const list = checkServer(server).filter((t) => READ_TOOL.test(t.name));
      return {servers: [{server, tools: list}]};
    }
    if (op !== 'callTool') throw new ConnectorError('unsupported', 'Unknown connector request.');
    const {server, tool} = data;
    const list = checkServer(server);
    if (typeof tool !== 'string' || !TOOL.test(tool) || !list.some((t) => t.name === tool)) throw new ConnectorError('tool_error', `The ${server} connector has no tool "${tool}".`);
    if (!READ_TOOL.test(tool)) throw new ConnectorError('blocked_by_policy', `A page may only read through a connector; "${tool}" would change something.`);
    if (!await grants.has(id, server)) throw new ConnectorError('approval_required', `This page needs your OK to use ${server}.`);
    const args = data.args && typeof data.args === 'object' && !Array.isArray(data.args) ? data.args : {};
    const callId = randomUUID();
    const batch = await tools().execute({calls: [{type: 'tool-call', id: callId, name: `mcp__${server}__${tool}`, arguments: JSON.stringify(args)}], signal: AbortSignal.timeout(CALL_TIMEOUT_MS)});
    const result = batch.results.find((entry) => entry.callId === callId)?.result;
    if (!result) throw new ConnectorError('tool_error', 'The connector did not answer.');
    if (result.isError) {
      const text = (result.content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n') || result.error?.message || 'The connector call failed.';
      throw new ConnectorError('tool_error', text.slice(0, 2000));
    }
    const value = result.value ?? {content: result.content};
    const out = {payload: payloadOf(value), content: value.content ?? [], isError: false};
    if (Buffer.byteLength(JSON.stringify(out)) > MAX_PAYLOAD_BYTES) throw new ConnectorError('response_too_large', 'The connector sent more than a page can take; ask for fewer fields or a smaller page.');
    return out;
  }

  return {
    /** One page request, answered as {result} or {error: {code, message}}. */
    async handle(input) {
      try { return {result: await answer(input)}; } catch (error) {
        if (Number.isInteger(error?.status)) throw error;
        if (error instanceof ConnectorError) return {error: {code: error.code, message: error.message}};
        return {error: {code: 'tool_error', message: String(error?.message ?? error).slice(0, 2000)}};
      }
    },
    async grant(input) {
      const id = String(input?.id ?? '');
      await exists(id);
      const server = String(input?.server ?? '');
      if (!SERVER.test(server)) throw Object.assign(new Error('Name a connector.'), {status: 400});
      return {granted: await grants.set(id, server, input?.allow !== false)};
    },
    async grants(id) { await exists(id); return {granted: await grants.of(id)}; },
  };
}
