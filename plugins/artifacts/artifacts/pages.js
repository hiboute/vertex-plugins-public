/**
 * Plain artifacts (pages, documents, components, diagrams, code, text and files: the `artifact`
 * tool): what the viewer does with their versions besides showing them, as Claude's artifact
 * viewer does.
 *
 *   GET  /api/artifacts/source?id=&version=           {language, lines, characters}: the version's text highlighted (highlight.js), for the Code view
 *   GET  /api/artifacts/diff?id=&from=&to=            {from, to, added, removed, hunks}: what changed between two versions, line by line
 *   POST /api/artifacts/restore {id, version}         a new version with the content of an earlier one ("Restore this version")
 *   POST /api/artifacts/fix {id, version, message, where}   "Try fixing": the page's error goes to the chat that made it
 *   GET  /api/artifacts/export?id=&version=&format=html     the rendered page as a file (Markdown as a web page, a component with React inlined)
 *
 * The editable kinds (doc, slides, sheet, design, data, whiteboard) keep their own versions and
 * editors: restore and fix answer 400 for them.
 */
import { highlightLines } from './highlight.js';
import { languageOfVersion, renderArtifact } from './render.js';

/** The types the `artifact` tool publishes, which these routes serve. */
export const PLAIN_TYPES = ['html', 'markdown', 'svg', 'code', 'text', 'react', 'mermaid', 'file'];
const TEXT = /^(?:text\/|image\/svg|application\/(?:json|xml))/;
/** The type a version's content is published as again (restore). */
export function typeOfVersion(v, artifact) {
  if (v.mime === 'text/html') return 'html';
  if (v.mime === 'text/markdown') return 'markdown';
  if (v.mime === 'image/svg+xml') return 'svg';
  if (v.mime === 'text/jsx') return 'react';
  if (v.mime === 'text/vnd.mermaid') return 'mermaid';
  if (TEXT.test(v.mime ?? '')) return artifact.type === 'file' ? 'file' : /\.(?:txt|text|log)$/i.test(v.filename ?? '') ? 'text' : 'code';
  return 'file';
}

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const decode = (bytes) => new TextDecoder('utf-8', {fatal: false}).decode(bytes);
const linesOf = (text) => { const l = text.replace(/\r\n?/g, '\n').split('\n'); if (l.length > 1 && l.at(-1) === '') l.pop(); return l; };

/**
 * The shortest edit script between two lists of lines (Myers), as operations in order.
 * @param {string[]} a the old lines.
 * @param {string[]} b the new lines.
 * @param {number} [limit] the most differences worked out; past it the middle is one removal and one addition.
 * @returns {Array<['=' | '-' | '+', string]>} kept, removed and added lines.
 */
export function diffLines(a, b, limit = 4000) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const head = a.slice(0, start).map((t) => ['=', t]);
  const tail = a.slice(endA).map((t) => ['=', t]);
  const A = a.slice(start, endA), B = b.slice(start, endB);
  const n = A.length, m = B.length, max = n + m;
  if (!n || !m) return [...head, ...A.map((t) => ['-', t]), ...B.map((t) => ['+', t]), ...tail];
  // Each step saves a frontier of 2(n+m) entries: keep the saved frontiers under about 64 MB.
  limit = Math.min(limit, Math.floor(16e6 / (2 * max + 3)));
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= Math.min(max, limit); d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    if (found >= 0) break;
  }
  if (found < 0) return [...head, ...A.map((t) => ['-', t]), ...B.map((t) => ['+', t]), ...tail];
  // Walk back through the saved frontiers.
  const ops = [];
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const vd = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && vd[offset + k - 1] < vd[offset + k + 1]);
    const prevK = down ? k + 1 : k - 1;
    const prevX = vd[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.push(['=', A[x - 1]]); x--; y--; }
    if (down) { ops.push(['+', B[y - 1]]); y--; } else { ops.push(['-', A[x - 1]]); x--; }
  }
  while (x > 0 && y > 0) { ops.push(['=', A[x - 1]]); x--; y--; }
  return [...head, ...ops.reverse(), ...tail];
}

/**
 * The changes between two texts in hunks with `context` kept lines around each change.
 * @param {string} before the old text.
 * @param {string} after the new text.
 * @param {number} [context] kept lines shown around a change.
 * @returns {{added: number, removed: number, hunks: Array<{oldStart: number, newStart: number, lines: Array<['=' | '-' | '+', string]>}>}}
 */
export function diffHunks(before, after, context = 3) {
  const ops = diffLines(linesOf(before), linesOf(after));
  let added = 0, removed = 0;
  const hunks = [];
  let oldNo = 1, newNo = 1, current = null, lastChange = -Infinity;
  for (const [op] of ops) { if (op === '+') added++; else if (op === '-') removed++; }
  // Indices of the lines to show: every change and `context` lines either side.
  const show = new Uint8Array(ops.length);
  ops.forEach(([op], i) => { if (op !== '=') for (let j = Math.max(0, i - context); j <= Math.min(ops.length - 1, i + context); j++) show[j] = 1; });
  ops.forEach(([op, text], i) => {
    if (show[i]) {
      if (!current || i - lastChange > 1) { current = {oldStart: oldNo, newStart: newNo, lines: []}; hunks.push(current); }
      current.lines.push([op, text]);
      lastChange = i;
    }
    if (op !== '+') oldNo++;
    if (op !== '-') newNo++;
  });
  return {added, removed, hunks};
}

/**
 * @param {object} options
 * @param {() => object} options.service the projectKnowledge service (its `artifacts`).
 * @param {(view: object, text: string) => Promise<{sessionId: string}>} options.ask sends a message to the artifact's chat (doc-routes.js).
 * @returns {{routes: Function}} the routes.
 */
export function createPages({service, ask}) {
  const store = () => {
    const s = service();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  const plain = async (id) => {
    const view = await store().item(String(id ?? ''));
    if (!PLAIN_TYPES.includes(view.type)) throw bad('This ' + view.type + ' has its own editor and versions.');
    return view;
  };
  const number = (value) => Number(value) || undefined;

  function routes(route, body) {
    route('/api/artifacts/source', ['GET'], async (_r, url) => {
      const out = await store().bytes(url.searchParams.get('id') ?? '', number(url.searchParams.get('version')));
      if (!TEXT.test(out.mime ?? '')) return {language: '', lines: [], characters: 0, binary: true};
      const text = decode(out.bytes);
      const language = languageOfVersion({mime: out.mime, filename: out.filename});
      // Past 1 MB the lines come plain: highlighting a log that size helps no one.
      const lines = text.length > 1_000_000 ? text.split('\n').map((l) => l ? [['', l]] : []) : highlightLines(text, language);
      // A final newline ends the last line; it does not start an empty one.
      if (lines.length > 1 && !lines.at(-1).length) lines.pop();
      return {language, lines, characters: text.length, version: out.number, filename: out.filename};
    });
    route('/api/artifacts/diff', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const view = await store().item(id);
      const to = number(url.searchParams.get('to')) ?? view.version;
      const from = number(url.searchParams.get('from')) ?? to - 1;
      if (from < 1 || to < 1 || from > view.version || to > view.version) throw bad('Those versions do not exist.', 404);
      const [a, b] = await Promise.all([store().bytes(id, from), store().bytes(id, to)]);
      if (!TEXT.test(a.mime ?? '') || !TEXT.test(b.mime ?? '')) return {from, to, binary: true, added: 0, removed: 0, hunks: []};
      return {from, to, ...diffHunks(decode(a.bytes), decode(b.bytes))};
    });
    route('/api/artifacts/restore', ['POST'], async (request) => {
      const input = await body(request);
      const view = await plain(input.id);
      const n = Number(input.version);
      const v = view.versions.find((x) => x.number === n);
      if (!v) throw bad('That version does not exist.', 404);
      if (n === view.version) throw bad('This is already the newest version.');
      const out = await store().bytes(view.id, n);
      const type = typeOfVersion(v, view);
      const content = type === 'file' && !TEXT.test(v.mime ?? '') ? {base64: Buffer.from(out.bytes).toString('base64'), filename: v.filename} : {content: decode(out.bytes), type, filename: v.filename};
      const next = await store().update({id: view.id, ...content, label: 'Restored version ' + n, author: 'person'});
      return {artifact: next};
    });
    route('/api/artifacts/fix', ['POST'], async (request) => {
      const input = await body(request);
      const view = await plain(input.id);
      if (!ask) throw bad('Chats are not available on this server.', 503);
      const message = String(input.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500);
      if (!message) throw bad('Send the error message.');
      const where = String(input.where ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const n = Number(input.version) || view.version;
      const kind = {html: 'page', react: 'React component', mermaid: 'Mermaid diagram', markdown: 'document', svg: 'SVG drawing', code: 'code file', text: 'text', file: 'file'}[view.type] ?? 'artifact';
      const text = '[Artifact error] The ' + kind + ' "' + view.title.slice(0, 160) + '" (artifact id ' + view.id + ', version ' + n + (n === view.version ? ', the newest' : ' of ' + view.version) + ') shows an error in the viewer: '
        + message + (where ? ' (' + where + ')' : '') + '. The person pressed Try fixing. Read it with the artifact tool (action read), find the cause, fix it with action update (edits, or the whole content when the change is large) and a label saying what you fixed, then say in one sentence what was wrong.';
      const asked = await ask(view, text);
      return {asked: true, sessionId: asked.sessionId};
    });
    route('/api/artifacts/export', ['GET'], async (_r, url) => {
      const out = await store().bytes(url.searchParams.get('id') ?? '', number(url.searchParams.get('version')));
      if (url.searchParams.get('format') !== 'html') throw bad('format must be html.');
      const shown = renderArtifact({bytes: out.bytes, mime: out.mime, filename: out.filename, title: out.artifact.title, date: out.artifact.createdAt});
      if (!shown.html) throw bad('This version has no page to export.');
      const name = (String(out.filename ?? 'artifact').replace(/\.[^.]+$/, '') || 'artifact') + '.html';
      return new Response(shown.html, {headers: {'content-type': 'text/html; charset=utf-8', 'content-disposition': 'attachment; filename="artifact.html"; filename*=UTF-8\'\'' + encodeURIComponent(name),
        'content-security-policy': "sandbox; default-src 'none'", 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
    });
  }
  return {routes};
}
