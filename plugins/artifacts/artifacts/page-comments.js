/**
 * artifacts: comments on a page, pinned to the spots they are about (as dropshelf's pinned
 * comments, and the comments of Claude's artifacts). In the viewer the person turns Comment on,
 * clicks an element of the page (up to 8, Shift-click for more) and writes; a comment may ask
 * for a change. The agent reads them (the `artifact` tool, action comments), fixes what they
 * ask, answers and resolves them (action reply). "Fix with Vertex" sends the open change
 * requests to the artifact's chat.
 *
 *   GET  /api/artifacts/comments?id=                 {comments, open, requests}
 *   POST /api/artifacts/comments {id, action, ...}   add {text, anchors, request, version} | reply {comment, text, resolve}
 *                                                   | resolve {comment} | reopen {comment} | request {comment, request}
 *                                                   | delete {comment, message?}
 *   POST /api/artifacts/comments/fix {id, comment?}  the open change requests (or one) go to the chat
 *
 * Threads live with the doc comments (docs.js createComments, `$DSH_HOME/artifacts/doc-comments.json`):
 * each has a number on its artifact (`n`, never given out again), `anchors` (where the page
 * runtime found the element: a CSS selector, its text, a label, the spot inside it), `request`
 * and the `version` it was written on. Pins are drawn inside the page by PAGE_RUNTIME (render.js).
 */
import { PLAIN_TYPES } from './pages.js';

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const line = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
/** Spots a comment is pinned to at most. */
export const MAX_ANCHORS = 8;

/**
 * One spot on a page, cleaned: what the page runtime sent, nothing else.
 * @returns {{selector: string, text: string, tag: string, label: string, x: number, y: number, route: string} | null}
 */
export function cleanAnchor(a) {
  if (!a || typeof a !== 'object') return null;
  const selector = String(a.selector ?? '').slice(0, 600);
  if (!selector) return null;
  const unit = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, Math.round(n * 1000) / 1000)) : 0.5; };
  return {selector, text: line(a.text, 160), tag: line(a.tag, 20).toLowerCase(), label: line(a.label, 120), x: unit(a.x), y: unit(a.y), route: line(a.route, 200)};
}

/** How the agent reads a thread. */
export function threadForAgent(c) {
  return {comment: c.id, n: c.n ?? null, request: Boolean(c.request), resolved: Boolean(c.resolved), version: c.version ?? null,
    pinnedTo: (c.anchors ?? []).map((a) => ({element: a.label || a.tag, selector: a.selector, ...(a.text ? {text: a.text} : {}), ...(a.route ? {route: a.route} : {})})),
    messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : (m.name || 'the person'), text: m.text, at: m.at}))};
}

/** The message "Fix with Vertex" queues in the artifact's chat. */
export function fixPrompt(view, threads) {
  const kind = {html: 'page', react: 'React component', mermaid: 'Mermaid diagram', markdown: 'document', svg: 'SVG drawing'}[view.type] ?? 'artifact';
  const list = threads.map((c) => '#' + c.n + (c.anchors?.length ? ' on ' + c.anchors.map((a) => (a.label || a.tag) + ' (' + a.selector + ')').join(', ') : ' (the whole page)') + ': ' + c.messages.map((m) => (m.author === 'agent' ? 'you' : 'person') + ': ' + line(m.text, 1200)).join(' / ')).join('\n');
  return '[Artifact comments] The person asks you to make the change' + (threads.length > 1 ? 's' : '') + ' requested in ' + (threads.length > 1 ? threads.length + ' comments' : 'a comment') + ' on the ' + kind + ' "' + line(view.title, 160) + '" (artifact id ' + view.id + ', newest version ' + view.version + '):\n\n'
    + list + '\n\nRead it (artifact tool, action read), change it with action update (edits, and a label naming the comments, such as "Fixes #2, #3"), then answer each comment with action reply (comment id, a sentence on what you did, resolve: true). '
    + 'If a request cannot be done, reply why and leave it open. In the chat, say in one line what you changed.';
}

/**
 * @param {object} options
 * @param {() => object} options.service - the projectKnowledge service (its `artifacts`).
 * @param {object} options.comments - the comment store (docs.js createComments).
 * @param {(view: object, text: string) => Promise<{sessionId: string}>} options.ask - queues a message in the artifact's chat.
 * @param {string} [options.name] - the person's name on what they write.
 */
export function createPageComments({service, comments, ask, name = process.env.VERTEX_USER || process.env.HARNESS_USER || ''}) {
  const store = () => {
    const s = service();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  const plain = async (id) => {
    const view = await store().item(String(id ?? ''));
    if (!PLAIN_TYPES.includes(view.type)) throw bad('This ' + view.type + ' has comments of its own in its editor.');
    return view;
  };
  const summary = (list) => ({open: list.filter((c) => !c.resolved).length, requests: list.filter((c) => !c.resolved && c.request).length});
  const listOf = async (id) => (await comments.list(id)).filter((c) => c.n);
  const find = async (id, commentId) => {
    const c = (await listOf(id)).find((x) => x.id === commentId || String(x.n) === String(commentId).replace(/^#/, ''));
    if (!c) throw bad('No comment "' + commentId + '" on this artifact.', 404);
    return c;
  };

  async function act(input) {
    const view = await plain(input.id);
    const id = view.id;
    const action = input.action;
    if (action === 'add') {
      const anchors = (Array.isArray(input.anchors) ? input.anchors : []).map(cleanAnchor).filter(Boolean).slice(0, MAX_ANCHORS);
      await comments.add(id, {text: input.text, name, anchors, request: input.request === true, version: Number(input.version) || view.version});
    } else {
      const c = await find(id, String(input.comment ?? ''));
      if (action === 'reply') await comments.reply(id, c.id, {text: input.text, name, resolve: input.resolve === true ? true : undefined});
      else if (action === 'resolve') await comments.reply(id, c.id, {resolve: true});
      else if (action === 'reopen') await comments.reply(id, c.id, {resolve: false});
      else if (action === 'request') await comments.setRequest?.(id, c.id, input.request === true);
      else if (action === 'delete') await comments.remove(id, c.id, input.message ? String(input.message) : undefined);
      else throw bad('Use add, reply, resolve, reopen, request or delete.');
    }
    const list = await listOf(id);
    return {comments: list, ...summary(list)};
  }

  function routes(route, body) {
    route('/api/artifacts/comments', ['GET', 'POST'], async (request, url) => {
      if (request.method === 'GET') {
        const view = await plain(url.searchParams.get('id'));
        const list = await listOf(view.id);
        return {comments: list, ...summary(list)};
      }
      return act(await body(request));
    });
    route('/api/artifacts/comments/fix', ['POST'], async (request) => {
      const input = await body(request);
      const view = await plain(input.id);
      if (!ask) throw bad('Chats are not available on this server.', 503);
      const list = (await listOf(view.id)).filter((c) => !c.resolved && (input.comment ? c.id === input.comment : c.request));
      if (!list.length) throw bad(input.comment ? 'That comment is resolved or gone.' : 'There is no open change request.');
      const asked = await ask(view, fixPrompt(view, list));
      return {asked: true, sessionId: asked.sessionId, comments: list.map((c) => c.id)};
    });
  }

  return {
    routes,
    /** The tool's comments action: the threads, open first. */
    async forAgent(id, all = false) {
      const view = await plain(id);
      const list = await listOf(view.id);
      const shown = list.filter((c) => all || !c.resolved).sort((a, b) => (a.resolved - b.resolved) || (b.request - a.request) || (a.n - b.n));
      return {artifact: view.id, title: view.title, version: view.version, ...summary(list), comments: shown.map(threadForAgent),
        note: shown.length ? 'Fix what change requests ask with action update, then answer each with action reply (comment, text, resolve: true).' : 'No open comments.'};
    },
    /** The tool's reply action. */
    async reply(id, commentId, text, resolve) {
      const view = await plain(id);
      const c = await find(view.id, String(commentId ?? ''));
      const out = await comments.reply(view.id, c.id, {text, author: 'agent', name: 'Vertex', resolve: resolve === true ? true : resolve === false ? false : undefined});
      return {comment: threadForAgent(out)};
    },
    /** Open comments, for the tool's read answer; null when there are none. */
    async openCount(id) {
      try { const s = summary(await listOf(id)); return s.open ? s : null; } catch { return null; }
    },
  };
}
