/**
 * artifacts: the Host half of Docs (docs.js). The `doc` tool the agent writes and edits a
 * doc with, and the routes of the editor (web client.js, DocEditor.swift):
 *
 *   GET  /api/artifacts/doc?id=&stamp=     {doc, stamp, artifact, comments, charts} (or {same: true} when stamp is current)
 *   POST /api/artifacts/doc/create         {title?, projectId?, markdown?} -> a new doc ("Untitled document")
 *   POST /api/artifacts/doc/ops            {id, ops, title?}: the person's live edits, block by block
 *   POST /api/artifacts/doc/restore        {id, version}: an earlier version becomes the newest
 *   POST /api/artifacts/doc/comment        {id, action: add|reply|resolve|reopen|delete, ...}; an @mention asks the agent
 *   POST /api/artifacts/doc/ask            {id, text, blockId?, quote?, lastBlockId?, mode?}: Ask in the editor's bar, "Edit
 *                                          with Vertex" on a selection (blockId..lastBlockId), mode 'write': @Vertex at an
 *                                          empty line (the agent writes its answer into the doc at blockId)
 *   GET  /api/artifacts/doc/export?id=&format=md|docx|html&version=&print=1   a download (html: the page to print or save
 *                                          as PDF; print=1 opens the print dialog)
 *   POST /api/artifacts/doc/export         {id, format: docx, pictures: {blockId: {data, width, height}}}: the same, with
 *                                          charts and diagrams as the editor drew them
 *
 * The agent runs in the doc's chat: the one that made it, or (a doc made from the Artifacts
 * page) a chat started for it at the first question, in the doc's project or in Chats.
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { allTabs, applyAgentOps, applyEditorOps, blockMd, chartSvg, cleanBlock, createComments, docMd, docPage, docPreview, docText, findBlock, isDocText, mdBlocks, MENTION, parseDoc } from './docs.js';
import { diagramSvg } from './doc-diagram.js';
import { docDocx, docMarkdown, fileName } from './doc-export.js';

export const DOC_TOOL = 'doc';
export const AGENT_NAME = 'Vertex';

export const DOC_DESCRIPTION = 'Docs, as Claude Docs: a living document the person edits with you (tabs, prose, tables, checklists, charts, diagrams, comments). Use a doc (not an artifact) for writing people keep editing: a plan, spec, report, memo, notes, a review. '
  + 'Before you make or substantially change one, read its guide artifact-doc (the skill tool, or the artifact tool with action guide). '
  + 'create {title, markdown, tabs?: [{name, markdown}]} writes a new doc. read {id} gives its tabs, the blocks of each with an id and its Markdown, and the open comment threads; read before you edit, the person may have changed it. '
  + 'edit {id, ops, label} changes it; ops in order: {op: replace, block, markdown}, {op: insert_after|insert_before, block (an id, or start/end with tab), markdown}, {op: append, markdown, tab?}, {op: delete, block}, {op: find_replace, old, new, tab?} (old found exactly once), {op: check, block, checked}, {op: align, block, align}, {op: wide, wide}, {op: add_tab, name, markdown, after?}, {op: rename_tab, tab, name}, {op: delete_tab, tab}. '
  + 'Markdown: headings, lists, - [ ] checklists, > quotes, ``` code, --- divider, | tables |, images, **bold**, *italic*, links; % Title, <small>, <details> toggles, [TOC], [date: 2026-12-07], [pending: what comes here] (a placeholder you replace), ```chart JSON {"kind":"bar|line|area|pie","title","labels","series":[{"name","values"}]}, ```mermaid flowchart (a diagram). '
  + 'reply {id, comment, text, resolve} answers a comment thread. Every edit is a version the person can go back to.';

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** What the chat card reads (client.js ToolCard and DocCard), like the `artifact` tool's. */
function docResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: 'doc', version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this doc as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you wrote or changed.', ...extra};
}

export function createDocs({service, where, optional, home = process.env.DSH_HOME ?? join(homedir(), '.dsh')}) {
  const comments = createComments({home});
  const store = () => {
    const s = service();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== 'doc') throw bad('This artifact is not a doc.', 409);
    return {view: out.artifact, doc: parseDoc(out.bytes.toString('utf8'))};
  }
  const stampOf = async (view) => view.revision + '.' + await comments.stamp(view.id);
  // The pictures the editor shows, drawn here: charts and diagrams of every tab, by block id.
  const charts = (doc) => Object.fromEntries(allTabs(doc).flatMap((t) => t.blocks).filter((b) => b.t === 'chart' || b.t === 'diagram').map((b) => [b.id, b.t === 'chart' ? chartSvg(b.chart) : diagramSvg(b.src).svg]));

  async function create({title, markdown, tabs, projectId = '', sessionId, author, label}) {
    const blocks = markdown ? mdBlocks(markdown) : [];
    // More tabs: [{name, markdown}]; the first tab is the markdown (or the first of tabs when there is none).
    const extra = Array.isArray(tabs) ? tabs.filter((t) => t && typeof t === 'object').map((t) => ({name: oneLine(t.name, 80), blocks: mdBlocks(String(t.markdown ?? ''))})) : [];
    const first = !markdown && extra.length ? extra.shift() : null;
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled document', type: 'doc', content: docText(parseDoc({blocks: first ? first.blocks : blocks, ...(first?.name ? {tab: first.name} : {}), tabs: extra})), projectId, sessionId, author, label});
    if (sessionId) await comments.setSession(view.id, sessionId);
    return view;
  }

  /**
   * The newest blank doc of a project (or of Chats) that was never edited or commented and was
   * not made by a chat. The chat the viewer opens for it on its own is kept with it.
   */
  async function unusedBlank(projectId) {
    const isEmpty = (doc) => allTabs(doc).length === 1 && allTabs(doc)[0].blocks.every((b) => b.t === 'p' && !String(b.html ?? '').replace(/<br\s*\/?>/gi, '').trim());
    const rows = (await store().list({projectId})).filter((a) => a.type === 'doc' && a.title === 'Untitled document' && a.revision === 1 && !a.sessionId);
    for (const row of rows.slice(0, 5)) {
      try {
        const out = await store().bytes(row.id);
        if (!isEmpty(parseDoc(out.bytes.toString('utf8'))) || (await comments.list(row.id)).length) continue;
        return out.artifact;
      } catch { /* removed meanwhile: look at the next one */ }
    }
    return null;
  }

  // ------------------------------------------------------------- asking the agent

  async function workspaceFor(projectId) {
    const registry = optional('workspaceRegistry');
    if (!registry?.create) throw bad('Workspaces are not available in this build.', 503);
    let root = null, name = 'Chats';
    if (projectId) {
      try { const p = (await service().state(projectId))?.project; root = p?.root ?? null; name = p?.name ?? name; } catch { root = null; }
    }
    if (!root) {
      root = process.env.CHAT_MODE_DIR || join(process.env.HOME || homedir(), 'chats');
      await mkdir(root, {recursive: true, mode: 0o700});
      name = 'Chats';
    }
    return (registry.list?.() ?? []).find((w) => w.path === root) ?? await registry.create(root, name);
  }
  /** The doc's chat, alive; or a new chat (in the doc's project, or Chats) that the doc then keeps. */
  const opening = new Map();
  async function chatOf(view) {
    // Opening the editor and sending its first prompt can request the same chat together.
    const existing = opening.get(view.id);
    if (existing) return {...await existing, made: false};
    const pending = openChat(view);
    opening.set(view.id, pending);
    try { return await pending; }
    finally { opening.delete(view.id); }
  }
  async function openChat(view) {
    const sc = optional('sessionController');
    if (!sc?.prompt) throw bad('Chats are not available on this server.', 503);
    const known = (await comments.sessionOf(view.id)) ?? view.sessionId ?? null;
    if (known) {
      let rows = [];
      try { rows = (await sc.list({}, AbortSignal.timeout(15_000)))?.items ?? []; } catch { rows = []; }
      const row = rows.find((r) => r.sessionId === known);
      if (row && !row.archived && !row.archivedAt) return {sc, sessionId: known, made: false};
    }
    const workspace = await workspaceFor(view.projectId);
    const sessionId = randomUUID();
    // The chat preset comes from the harness's chat plugin; a host without it gets its default agent.
    try { await sc.create({sessionId, workspaceId: workspace.id, agentPreset: 'chat'}); } catch (error) {
      if (!/unknown agent preset/i.test(error?.message ?? '')) throw error;
      await sc.create({sessionId, workspaceId: workspace.id});
    }
    await sc.rename?.({sessionId, title: oneLine(view.title, 100)}).catch?.(() => {});
    await comments.setSession(view.id, sessionId);
    return {sc, sessionId, made: true};
  }
  async function ask(view, text) {
    const {sc, sessionId, made} = await chatOf(view);
    await sc.prompt({requestId: randomUUID(), sessionId, mode: 'queue', content: [{type: 'text', text}]}, AbortSignal.timeout(30_000));
    return {sessionId, made};
  }
  const quoteLine = (blockId, quote) => blockId ? ' in block ' + blockId + (quote ? ', on the text "' + oneLine(quote, 400) + '"' : '') : '';

  // --------------------------------------------------------------------- the tool

  function tool() {
    return {
      name: DOC_TOOL,
      description: DOC_DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the doc id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        markdown: {type: 'string', description: 'create: the whole doc (its first tab) in Markdown.'},
        tabs: {type: 'array', description: 'create: more tabs, in order.', items: {type: 'object', additionalProperties: false, properties: {name: {type: 'string', required: true}, markdown: {type: 'string'}}}},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['replace', 'insert_after', 'insert_before', 'append', 'delete', 'find_replace', 'check', 'align', 'wide', 'add_tab', 'rename_tab', 'delete_tab']},
          block: {type: 'string', description: 'A block id (insert_*: also start or end).'},
          tab: {type: 'string', description: 'A tab id or name: where start, end, append and find_replace work (default: the first tab); the tab to rename or delete.'},
          name: {type: 'string', description: 'add_tab, rename_tab: the tab name.'}, after: {type: 'string', description: 'add_tab: the tab it goes after.'},
          markdown: {type: 'string'}, old: {type: 'string'}, new: {type: 'string'},
          checked: {type: 'boolean'}, align: {type: 'string', enum: ['left', 'center', 'right']}, wide: {type: 'boolean', description: 'wide: true for a wide page, false for the normal width.'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Docs need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const view = await create({title: args.title, markdown: args.markdown ?? '', tabs: args.tabs, projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          return docResult(view);
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, doc} = await load(id);
          const open = (await comments.list(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, block: c.blockId, quote: c.quote, messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))}));
          const tabs = allTabs(doc).map((t) => ({id: t.id, name: t.name, blocks: t.blocks.map((b) => ({id: b.id, markdown: blockMd(b)}))}));
          return {id, title: view.title, version: view.version, wide: doc.wide === true, ...(tabs.length > 1 ? {tabs} : {blocks: tabs[0].blocks}), openComments: open};
        }
        if (args.action === 'edit') {
          let touched = [];
          const out = await store().transform(id, (before, view) => {
            if (view.type !== 'doc' || !isDocText(before)) throw bad('This artifact is not a doc: use the artifact tool.');
            const doc = parseDoc(before);
            touched = applyAgentOps(doc, args.ops);
            return docText(doc);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          return docResult(view, {changedBlocks: touched});
        }
        if (args.action === 'reply') {
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {doc: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit or reply.');
      },
    };
  }

  // ------------------------------------------------------------------- the routes

  function routes(route, body) {
    route('/api/artifacts/doc', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, doc} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {stamp, artifact: view, doc, comments: await comments.list(id), charts: charts(doc), sessionId: (await comments.sessionOf(id)) ?? view.sessionId ?? null};
    });
    route('/api/artifacts/doc/create', ['POST'], async (request) => {
      const input = await body(request);
      const projectId = typeof input.projectId === 'string' ? input.projectId : '';
      // A blank doc (the Docs tile, the + button) reuses the place's blank doc nobody has
      // written in yet, as Claude's New doc does, instead of leaving one more "Untitled document".
      const blank = !oneLine(input.title, 160) && !(typeof input.markdown === 'string' && input.markdown.trim()) && !(Array.isArray(input.tabs) && input.tabs.length);
      const reused = blank ? await unusedBlank(projectId) : null;
      const view = reused ?? await create({title: input.title, markdown: typeof input.markdown === 'string' ? input.markdown : '', tabs: input.tabs, projectId, author: 'person'});
      const {doc} = await load(view.id);
      return {artifact: view, doc, stamp: await stampOf(view)};
    });
    route('/api/artifacts/doc/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view;
      let doc = null;
      // The native editors send "Make page wide" as a top-level flag next to the ops.
      if (typeof input.wide === 'boolean') input.ops = [...(Array.isArray(input.ops) ? input.ops : []), {op: 'wide', wide: input.wide}];
      if (Array.isArray(input.ops) && input.ops.length) {
        const out = await store().transform(id, (before, v) => {
          if (v.type !== 'doc') throw bad('This artifact is not a doc.', 409);
          doc = parseDoc(before);
          applyEditorOps(doc, input.ops);
          return docText(doc);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view) ({view, doc} = await load(id));
      if (!doc) ({doc} = await load(id));
      return {stamp: await stampOf(view), artifact: view, doc, charts: charts(doc)};
    });
    route('/api/artifacts/doc/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== 'doc') throw bad('This artifact is not a doc.', 409);
      const text = docText(parseDoc(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route('/api/artifacts/doc/comment', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') thread = await comments.add(id, {blockId: input.blockId, quote: input.quote, text: input.text, name});
      else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      // "@Vertex ..." (or @Claude, @agent) calls the agent into the thread, as @Claude in Claude Docs.
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Doc comment] ' + (name || 'The person') + ' mentioned you in a comment on the doc "' + view.title + '" (doc id ' + id + ')' + quoteLine(thread.blockId, thread.quote) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the doc (doc tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await comments.list(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route('/api/artifacts/doc/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let {view, doc} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const blockId = typeof input.blockId === 'string' ? input.blockId : '';
      const where = blockId ? findBlock(doc, blockId) : null;
      const inTab = where && allTabs(doc).length > 1 ? ', in the tab "' + where.tab.name + '"' : '';
      let prompt;
      if (input.mode === 'write') {
        // @Vertex at an empty line, as @Claude in Claude Docs: the line becomes a placeholder the answer replaces.
        if (!where) throw bad('That line is not in the doc any more.', 409);
        const out = await store().transform(id, (before) => {
          const next = parseDoc(before);
          const hit = findBlock(next, blockId);
          if (hit) hit.tab.blocks[hit.at] = cleanBlock({id: blockId, t: 'pending', html: text.replace(/[&<>]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c])}, blockId);
          return docText(next);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
        const who = oneLine(input.name, 80);
        prompt = '[Doc request at a line] ' + (who && who !== 'You' ? who : 'The person') + ' typed a request to you at an empty line of the doc "' + view.title + '" (doc id ' + id + ', block ' + blockId + inTab + '):\n\n' + text
          + '\n\nWrite your answer INTO THE DOC at that line: read the doc (doc tool, action read), then action edit with {op: replace, block: ' + blockId + ', markdown: your answer}. The line is a placeholder now and your answer replaces it. A question is answered the same way, in the doc, written for its readers (no "Sure", no restating the request). Do not answer in a comment. In the chat, say in one line what you wrote.';
      } else if (where && typeof input.lastBlockId === 'string' && input.lastBlockId) {
        // Edit with Vertex on a selection: the blocks from the first to the last selected, inclusive.
        const last = findBlock(doc, input.lastBlockId);
        const quote = oneLine(input.quote, 600);
        const span = !last || input.lastBlockId === blockId ? 'block ' + blockId : 'blocks ' + blockId + ' to ' + input.lastBlockId + ' (inclusive)';
        const partial = quote && input.partial === true;
        prompt = '[Doc edit on a selection] In the doc "' + view.title + '" (doc id ' + id + inTab + '), the person selected ' + span + (quote ? ', the text "' + quote + '"' : '') + ' and asks:\n\n' + text
          + '\n\nRead the doc (doc tool, action read), then change ' + (partial ? 'only the selected words (find_replace, or replace of that block keeping the rest of its text)' : 'only those blocks, as asked: you may replace, add or remove blocks inside that range') + '. Leave everything outside the selection as it is. Do not ask which text they mean, and do not post a comment. In the chat, say in one line what you changed.';
      } else {
        prompt = '[Doc request] About the doc "' + view.title + '" (doc id ' + id + ')' + quoteLine(input.blockId, input.quote) + inTab + ':\n\n' + text
          + '\n\nRead the doc (doc tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.';
      }
      const asked = await ask(view, prompt);
      return {asked: true, sessionId: asked.sessionId, ...(input.mode === 'write' ? {stamp: await stampOf(view)} : {})};
    });
    // Download: Markdown, Word, or the page to print or save as PDF.
    const exportDoc = async (id, format, version, pictures, print = false) => {
      const out = await store().bytes(String(id ?? ''), Number(version) || undefined);
      if (out.artifact.type !== 'doc') throw bad('This artifact is not a doc.', 409);
      const doc = parseDoc(out.bytes.toString('utf8'));
      const title = out.artifact.title || 'Untitled document';
      const headers = (type, ext, attach = true) => ({'content-type': type, 'content-disposition': (attach ? 'attachment' : 'inline') + '; filename="document.' + ext + '"; filename*=UTF-8\'\'' + encodeURIComponent(fileName(title, ext)), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
      if (format === 'md' || format === 'markdown') return new Response(docMarkdown(doc, {title}), {headers: headers('text/markdown; charset=utf-8', 'md')});
      if (format === 'docx') return new Response(docDocx(doc, {title, date: out.artifact.createdAt, pictures: pictures && typeof pictures === 'object' ? pictures : {}}), {headers: headers('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx')});
      if (format === 'html' || format === 'pdf') {
        // The page to print. With print, one script of ours (by its nonce) opens the print dialog; the
        // doc's own text can carry none (docs.js keeps a small inline subset), and the page has no origin.
        let page = docPage(doc, {title, date: out.artifact.createdAt});
        const nonce = print ? randomUUID().replace(/-/g, '') : '';
        if (print) page = page.replace('</body>', '<script nonce="' + nonce + '">addEventListener("load",function(){setTimeout(function(){print()},250)})</script></body>');
        return new Response(page, {headers: {...headers('text/html; charset=utf-8', 'html', false), 'content-security-policy': 'sandbox allow-modals' + (print ? ' allow-scripts' : '') + "; default-src 'none'; img-src https: data:; style-src 'unsafe-inline'" + (print ? "; script-src 'nonce-" + nonce + "'" : ''), 'referrer-policy': 'no-referrer'}});
      }
      throw bad('format must be md, docx or html.');
    };
    route('/api/artifacts/doc/export', ['GET', 'POST'], async (request, url) => {
      if (request.method !== 'POST') return exportDoc(url.searchParams.get('id'), url.searchParams.get('format'), url.searchParams.get('version'), null, url.searchParams.get('print') === '1');
      const input = await body(request);
      return exportDoc(input.id, input.format, input.version, input.pictures);
    });
  }

  /** For the Artifacts page's cards: the first lines of a doc. */
  async function preview(id) {
    try { const {doc} = await load(id); return docPreview(doc); } catch { return []; }
  }
  /** The doc as Markdown (the `artifact` tool's read of a doc). */
  async function markdownOf(id) { const {view, doc} = await load(id); return {view, markdown: docMd(doc)}; }

  return {tool, routes, preview, markdownOf, comments, ask, chatOf, workspaceFor};
}
