/**
 * artifacts: saved data and the visitor for pages, as the Claude app's `db` and `user`
 * capabilities. A page asks `await window.claude.use('db')` and keeps JSON documents at
 * slash paths (`tasks/t1`, `boards/b1/columns/c2`); `await window.claude.use('user')` tells it
 * who is looking. The page runs sandboxed without the Vertex origin: every call goes through the
 * viewer (postMessage, the connectors channel of connectors.js), which asks this Host.
 *
 *   POST /api/artifacts/db {id, op, ...}   op: get {path} | set {path, data} | update {path, data}
 *                                          | delete {path} | query {path, where, orderBy, limit} | rev
 *   GET  /api/artifacts/me                 the person looking: {id, name, avatarUrl, color, isOwner, canEdit}
 *
 * One store per artifact, `$DSH_HOME/artifacts/page-data/<hash of the id>.json` (0600): documents
 * by path with who wrote them and when, and `rev`, which grows with every change (a page watching
 * a query asks for it and reads again when it moved). The data belongs to the artifact, not to a
 * version: a new version keeps it. The agent reads and writes it with the `artifact` tool (action
 * data).
 *
 * Only the person opens the viewer, so the person is the owner and meets every level; a document
 * under `data/users/<id>/` of another id reads as missing and refuses writes, as in Claude.
 */
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** A document's JSON at most (Claude: 256 KiB). */
export const MAX_DOC_BYTES = 256 * 1024;
/** Documents in one artifact's store at most. */
export const MAX_DOCS = 25_000;
/** One artifact's store at most, all documents together. */
export const MAX_STORE_BYTES = 32 * 1024 * 1024;
const MAX_DEPTH = 32;
const SEGMENT = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
const OPS = new Set(['==', '!=', '<', '<=', '>', '>=', 'in', 'not-in', 'array-contains']);

export class DbError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const invalid = (message) => new DbError('invalid_argument', message);

/**
 * The segments of a store path, checked as Claude's db checks them.
 * @param {string} path - a slash path.
 * @param {'doc' | 'collection'} kind - an even (document) or odd (collection) count of segments.
 * @returns {string[]} its segments.
 */
export function pathSegments(path, kind) {
  if (typeof path !== 'string' || !path || Buffer.byteLength(path) > 1000) throw invalid('A path is 1 to 1000 bytes of text.');
  const parts = path.split('/');
  if (parts.length > 16) throw invalid('A path has at most 16 segments.');
  for (const p of parts) if (!SEGMENT.test(p) || p === '.' || p === '..') throw invalid('Path segment "' + p.slice(0, 40) + '" uses letters, digits and _ - . ~ : @ + only.');
  if (kind === 'doc' && parts.length % 2) throw invalid('"' + path + '" has ' + parts.length + ' segments: a document path has an even number (collection/doc).');
  if (kind === 'collection' && !(parts.length % 2)) throw invalid('"' + path + '" has ' + parts.length + ' segments: a collection path has an odd number.');
  return parts;
}

const depthOf = (value, d = 0) => {
  if (d > MAX_DEPTH) return d;
  if (value && typeof value === 'object') { let m = d; for (const v of Object.values(value)) m = Math.max(m, depthOf(v, d + 1)); return m; }
  return d;
};
function body(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('A document is a JSON object.');
  const text = JSON.stringify(data);
  if (Buffer.byteLength(text) > MAX_DOC_BYTES) throw invalid('A document is at most 256 KiB of JSON.');
  if (depthOf(data) > MAX_DEPTH) throw invalid('A document nests at most 32 levels.');
  return JSON.parse(text);
}
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
/** `update`: nested objects merge; anything else (arrays too) replaces the field. */
export function merge(into, patch) {
  const out = {...into};
  for (const [k, v] of Object.entries(patch)) out[k] = isObject(v) && isObject(out[k]) ? merge(out[k], v) : v;
  return out;
}

const rank = (v) => v === null || v === undefined ? 0 : typeof v === 'boolean' ? 1 : typeof v === 'number' ? 2 : typeof v === 'string' ? 3 : 4;
/** The order of query values: null, booleans, numbers, strings, then the rest. */
export function compare(a, b) {
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 2 || ra === 1) return Number(a) - Number(b);
  if (ra === 3) return a < b ? -1 : a > b ? 1 : 0;
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  return ja < jb ? -1 : ja > jb ? 1 : 0;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function test(value, op, want) {
  switch (op) {
    case '==': return same(value, want);
    case '!=': return value !== undefined && !same(value, want);
    case '<': return value !== undefined && rank(value) === rank(want) && compare(value, want) < 0;
    case '<=': return value !== undefined && rank(value) === rank(want) && compare(value, want) <= 0;
    case '>': return value !== undefined && rank(value) === rank(want) && compare(value, want) > 0;
    case '>=': return value !== undefined && rank(value) === rank(want) && compare(value, want) >= 0;
    case 'in': return want.some((w) => same(value, w));
    case 'not-in': return value !== undefined && !want.some((w) => same(value, w));
    case 'array-contains': return Array.isArray(value) && value.some((w) => same(w, want));
    default: return false;
  }
}
/**
 * A query's filters, order and limit, checked.
 * @returns {{where: Array<[string, string, unknown]>, orderBy: [string, 'asc' | 'desc'] | null, limit: number | null}}
 */
export function checkQuery({where = [], orderBy = null, limit = null} = {}) {
  if (!Array.isArray(where) || where.length > 10) throw invalid('A query has at most 10 filters.');
  const filters = where.map((f) => {
    if (!Array.isArray(f) || f.length !== 3 || typeof f[0] !== 'string' || !f[0]) throw invalid('A filter is [field, op, value].');
    if (!OPS.has(f[1])) throw invalid('Unknown filter operator "' + f[1] + '".');
    if ((f[1] === 'in' || f[1] === 'not-in') && (!Array.isArray(f[2]) || f[2].length > 30)) throw invalid('"' + f[1] + '" takes an array of at most 30 values.');
    return [f[0], f[1], f[2]];
  });
  let order = null;
  if (orderBy) {
    if (!Array.isArray(orderBy) || typeof orderBy[0] !== 'string' || !orderBy[0]) throw invalid('orderBy is [field, "asc" | "desc"].');
    order = [orderBy[0], orderBy[1] === 'desc' ? 'desc' : 'asc'];
  }
  let n = null;
  if (limit !== null && limit !== undefined) {
    n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 1000) throw invalid('limit is 1 to 1000.');
  }
  return {where: filters, orderBy: order, limit: n};
}
const field = (data, name) => name.split('.').reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), data);

/** The id a person has in pages: stable, opaque, never their login. */
export function personId(login) {
  return 'u_' + createHash('sha256').update('vertex-page-user:' + String(login || 'me').toLowerCase()).digest('hex').slice(0, 20);
}
const PALETTE = ['#c2410c', '#0f766e', '#7c3aed', '#be185d', '#1d4ed8', '#4d7c0f', '#b45309', '#0e7490'];
/** An initials picture on the person's colour, as a data URL. */
export function initialsAvatar(name, color) {
  const letters = (String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2) || '?').toUpperCase();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="32" fill="' + color + '"/><text x="32" y="41" font-family="Helvetica,Arial,sans-serif" font-size="26" font-weight="600" fill="#fff" text-anchor="middle">'
    + letters.replace(/[&<>]/g, '') + '</text></svg>';
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

/**
 * @param {object} options
 * @param {string} [options.home] - DSH_HOME.
 * @param {(id: string) => Promise<unknown>} options.exists - throws a 404 when the person has no such artifact.
 * @param {string} [options.login] - the person's Vertex login (VERTEX_USER).
 * @returns the store: handle(input), me(), agent(id, input), drop(id).
 */
export function createPageData({home = process.env.DSH_HOME ?? join(homedir(), '.dsh'), exists, login = process.env.VERTEX_USER || process.env.HARNESS_USER || ''}) {
  const dir = join(home, 'artifacts', 'page-data');
  const fileOf = (id) => join(dir, createHash('sha256').update(String(id)).digest('hex').slice(0, 32) + '.json');
  const cache = new Map();
  const queues = new Map();
  const myId = personId(login);
  const name = login || '';
  const color = PALETTE[parseInt(myId.slice(2, 6), 16) % PALETTE.length];
  const me = {id: myId, name, avatarUrl: initialsAvatar(name || 'You', color), color, email: null, isOwner: true, canEdit: true};

  // One load per artifact: concurrent callers share the same promise, so they share one object.
  function load(id) {
    if (!cache.has(id)) {
      const loading = readFile(fileOf(id), 'utf8').then((text) => { try { return JSON.parse(text); } catch { return null; } }, () => null).then((data) =>
        (data && typeof data === 'object' && isObject(data.docs) ? data : {rev: 0, docs: {}}));
      loading.catch(() => cache.delete(id));
      cache.set(id, loading);
    }
    return cache.get(id);
  }
  async function save(id, data) {
    await mkdir(dir, {recursive: true, mode: 0o700});
    const file = fileOf(id);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(data) + '\n', {mode: 0o600});
    await rename(tmp, file);
    await chmod(file, 0o600).catch(() => {});
  }
  // One change at a time per artifact.
  const change = (id, fn) => {
    const run = (queues.get(id) ?? Promise.resolve()).then(async () => {
      const data = await load(id);
      const out = await fn(data);
      if (out?.changed !== false) { data.rev += 1; await save(id, data); }
      return out;
    });
    queues.set(id, run.catch(() => {}));
    return run;
  };
  // Another person's private subtree reads as missing and refuses writes.
  const hidden = (parts) => parts[0] === 'data' && parts[1] === 'users' && parts.length > 2 && parts[2] !== myId;
  const snap = (path, d) => d ? {id: path.split('/').at(-1), path, exists: true, data: d.data, createTime: d.createdAt, updateTime: d.updatedAt} : {id: path.split('/').at(-1), path, exists: false};
  const sizeOf = (data) => Object.values(data.docs).reduce((n, d) => n + Buffer.byteLength(JSON.stringify(d.data)), 0);

  async function run(id, input, by) {
    const op = input?.op;
    if (op === 'rev') return {rev: (await load(id)).rev};
    if (op === 'get') {
      const parts = pathSegments(input.path, 'doc');
      const data = await load(id);
      return {rev: data.rev, doc: snap(input.path, hidden(parts) ? null : data.docs[input.path])};
    }
    if (op === 'query') {
      const parts = pathSegments(input.path, 'collection');
      const q = checkQuery(input);
      const data = await load(id);
      if (hidden(parts)) return {rev: data.rev, docs: []};
      const prefix = input.path + '/';
      let docs = Object.entries(data.docs).filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/') && !hidden(p.split('/')))
        .map(([p, d]) => ({path: p, d}))
        .filter(({d}) => q.where.every(([f, o, v]) => test(field(d.data, f), o, v)));
      if (q.orderBy) {
        const [f, dir] = q.orderBy;
        docs.sort((a, b) => {
          const va = field(a.d.data, f), vb = field(b.d.data, f);
          // Documents without the field sort last either way.
          if (va === undefined || vb === undefined) return (va === undefined) - (vb === undefined) || (a.path < b.path ? -1 : 1);
          return (dir === 'desc' ? -1 : 1) * compare(va, vb) || (a.path < b.path ? -1 : 1);
        });
      } else docs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (q.limit) docs = docs.slice(0, q.limit);
      return {rev: data.rev, docs: docs.map(({path, d}) => snap(path, d))};
    }
    if (op === 'set' || op === 'update' || op === 'delete') {
      const parts = pathSegments(input.path, 'doc');
      if (hidden(parts)) throw invalid('That document belongs to another person.');
      const value = op === 'delete' ? null : body(input.data);
      return change(id, (data) => {
        const now = new Date().toISOString();
        const was = data.docs[input.path];
        if (op === 'delete') {
          if (!was) return {changed: false, rev: data.rev};
          delete data.docs[input.path];
          return {rev: data.rev + 1};
        }
        if (op === 'update' && !was) throw invalid('update needs an existing document: "' + input.path + '" has none (use set).');
        if (!was && Object.keys(data.docs).length >= MAX_DOCS) throw new DbError('quota_exceeded', 'This page keeps at most 25,000 documents: delete some first.');
        const next = body(op === 'update' ? merge(was.data, value) : value);
        const grow = Buffer.byteLength(JSON.stringify(next)) - (was ? Buffer.byteLength(JSON.stringify(was.data)) : 0);
        if (grow > 0 && sizeOf(data) + grow > MAX_STORE_BYTES) throw new DbError('quota_exceeded', 'This page\'s data is full (32 MiB): delete or shrink documents first.');
        data.docs[input.path] = {data: next, createdAt: was?.createdAt ?? now, createdBy: was?.createdBy ?? by, updatedAt: now, updatedBy: by};
        return {rev: data.rev + 1};
      });
    }
    throw invalid('Unknown db request "' + String(op).slice(0, 40) + '".');
  }

  return {
    me: () => ({...me}),
    /** One page request, answered as {result} or {error: {code, message}}. */
    async handle(input) {
      const id = String(input?.id ?? '');
      await exists(id);
      try { return {result: await run(id, input, myId)}; } catch (error) {
        if (error instanceof DbError) return {error: {code: error.code, message: error.message}};
        throw error;
      }
    },
    /**
     * The agent's view (the `artifact` tool, action data): list every document under a prefix,
     * or get, set, update and delete one. Errors are thrown as text the model reads.
     */
    async agent(id, {op, path, data, prefix} = {}) {
      await exists(id);
      try {
        if (op === 'list' || !op) {
          const all = await load(id);
          const from = String(prefix ?? path ?? '');
          const entries = Object.entries(all.docs).filter(([p]) => !from || p === from || p.startsWith(from.replace(/\/$/, '') + '/'));
          return {rev: all.rev, count: entries.length, documents: entries.slice(0, 200).map(([p, d]) => ({path: p, data: d.data, updatedAt: d.updatedAt, by: d.updatedBy === myId ? 'person' : d.updatedBy})), more: entries.length > 200};
        }
        const out = await run(id, {op, path, data}, 'agent');
        return op === 'get' ? out.doc : {ok: true, rev: out.rev};
      } catch (error) {
        if (error instanceof DbError) throw new Error(error.message);
        throw error;
      }
    },
    /** How much a page keeps, for the tool's read answer. */
    async summary(id) {
      const all = await load(id);
      const n = Object.keys(all.docs).length;
      return n ? {documents: n, collections: [...new Set(Object.keys(all.docs).map((p) => p.split('/').slice(0, -1).join('/')))].slice(0, 20)} : null;
    },
    /** Forget an artifact's data (it was deleted). */
    async drop(id) { cache.delete(id); await rm(fileOf(id), {force: true}); },
  };
}
