/**
 * artifacts, Host half: Claude-style artifacts. The agent publishes a page, a
 * document, a diagram, code or a file with the `artifact` tool; every update is
 * a new version; the person opens it in the viewer (web: artifacts/client.js;
 * iPhone, iPad and Mac: ArtifactViewer.swift), from the card in the chat, the
 * project's Artifacts row and tab, or the Artifacts page of all projects.
 * Artifacts are the person's own (one store per dsh user), in the project of
 * the chat that made them, or under "No project".
 *
 * Storage is project-memory's (store.js `artifacts`: versions as blobs, 8 MiB a
 * version, 256 MiB in all), reached through the projectKnowledge service.
 *
 *   GET  /api/artifacts/list?projectId=&sessionId=   artifacts (projectId "none": of no project), newest first
 *   GET  /api/artifacts/item?id=                     one artifact and its versions
 *   GET  /api/artifacts/render?id=&version=          {kind: html|image|pdf|binary, html, artifact, version} for the viewer
 *   GET  /api/artifacts/view?id=&version=            the rendered page on its own tab (CSP sandbox)
 *   GET  /api/artifacts/raw?id=&version=&download=1  the version's bytes (inline, or as a download)
 *   POST /api/artifacts/act {action: rename|remove, id, title?}
 *   POST /api/artifacts/connectors {id, op: listTools|callTool, data}   a page's connector request (connectors.js)
 *   POST /api/artifacts/connectors/grant {id, server, allow}            the person allows (or stops) a connector for a page
 *   GET  /api/artifacts/connectors/grants?id=                           connectors allowed for a page
 *   GET  /api/artifacts/pins?projectId=                 the artifacts pinned to a project's right panel (pins.js)
 *   POST /api/artifacts/pins {projectId, id, pinned}    pin or unpin one
 *   GET  /api/artifacts/share?id=                       {access: private | link, token?}
 *   POST /api/artifacts/share {id, access}              share by link, or make private again (the old link stops)
 *   GET  /api/artifacts/shared?token=                   the public page of a shared artifact (the gate's /s/<login>/<token>)
 *   /api/artifacts/source, diff, restore, fix, export   the viewer's Code, Changes, Restore, Try fixing and Download as a page (pages.js)
 *   /api/artifacts/comments, comments/fix                comments pinned on a page, "Fix with Vertex" (page-comments.js)
 *   POST /api/artifacts/db, GET /api/artifacts/me        a page's saved data and its visitor: claude.use('db' | 'user') (page-data.js)
 *   /api/artifacts/doc*                                  Docs (doc-routes.js): the live editor, comments, the agent in comments
 *   /api/artifacts/chat, ask, start, design-systems...   around every editor (workspace.js): its chat, Ask, Start from a file, design systems
 */
import { createConnectorBridge } from './connectors.js';
import { createDocs } from './doc-routes.js';
import { KIND_MODULES, KIND_PAGES, KIND_TYPES } from './kinds/index.js';
import { createPages, PLAIN_TYPES } from './pages.js';
import { createPageComments } from './page-comments.js';
import { createPageData } from './page-data.js';
import { createPins } from './pins.js';
import { loadSkills, registerSkills } from './skills.js';
import { createWorkspace } from './workspace.js';
import { renderArtifact, SHARED_CSP, VIEW_CSP } from './render.js';

export const inject = ['connection'];
export const TOOL = 'artifact';
const NONE = 'none';

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});

/** What the tool tells the model; the chat card reads the same JSON (client.js). */
export function toolResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: view.type, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this artifact as a card in the chat and can open it. Do not paste its content into your reply; say in a sentence what it is or what changed.', ...extra};
}

export const DESCRIPTION = 'Publish work the person will keep, read or share as an artifact, and change it. Before you make a new one or substantially change one, read its guide artifact-page (the skill tool, or the artifact tool with action guide): it says how to make each type look and work well. '
  + 'Types: html (a complete self-contained page with inline CSS and JS), react (a JSX or TSX component as the default export; React, Tailwind classes, @/components/ui/* and npm packages work), markdown (a document), mermaid (a diagram in Mermaid syntax), svg (a drawing), code (with language), text. A file you made (an image, a PDF) is published with path. '
  + 'Use it for substantial, self-contained work (more than about 20 lines, or anything meant to be kept); answer short things in the chat. For writing the person will keep editing with you (a plan, spec, report, notes), use the doc tool instead. '
  + 'update with id: edits ({old, new}, each old found exactly once in the newest version) for small changes, content for a rewrite; every update is a new version the person can go back to and restore. read returns the text (and the newest version number); list the artifacts of this chat or project. '
  + 'In a chat opened beside an artifact, when the person asks to change it without naming it, call list first: that artifact is marked openHere; edit it with its own tool. '
  + 'A page can read the person\'s connectors live (window.claude.use(\'mcp\'), read tools only), keep data between visits (window.claude.use(\'db\')) and know who is looking (window.claude.use(\'user\')); the skill shows how. data {id, op: list|get|set|update|delete, path, data} reads and writes a page\'s saved data. '
  + 'The person can pin comments on a page and ask for changes: comments {id} lists the open ones; fix what they ask with update, then reply {id, comment, text, resolve: true} to each. read says when a page has open comments. '
  + 'The person sees the artifact as a card in the chat and in the project\'s Artifacts; it is private to the person.';

const OPEN_TOOLS = {doc: 'doc', slides: 'slides', sheet: 'sheet', design: 'design', data: 'dashboard', whiteboard: 'whiteboard'};
const OPEN_NAMES = {doc: 'doc', slides: 'slide deck', sheet: 'spreadsheet', design: 'design', data: 'data page', whiteboard: 'whiteboard'};

/** The runtime context of a chat opened beside an artifact. */
/** sessionId -> the artifact last opened beside that chat. */
const shown = new Map();

export function openHereText(a) {
  const tool = OPEN_TOOLS[a.type];
  const name = OPEN_NAMES[a.type] ?? 'artifact';
  const using = 'the ' + (tool ?? 'artifact') + ' tool' + (tool ? ' (id ' + a.id + ')' : '');
  return 'This chat is open beside the ' + name + ' ' + JSON.stringify(String(a.title ?? '').slice(0, 120)) + ' (id ' + a.id + '), which the person sees and edits next to you; it may still be empty. '
    + 'Whatever they ask you to write, draft, make or change here (a draft, a poem, a table, slides...), put it in this ' + name + ': read it, then change it with ' + using + '. '
    + 'Do not answer with the content in the chat, and do not create another ' + name + ' or publish an artifact, unless they ask for a separate new one; reply in a sentence with what you put in it.';
}

/**
 * The `new` parameter every creating tool gets, and the refusal a creation meets in a chat opened
 * beside an artifact of the same kind (or, for `artifact` publish, beside any editable artifact):
 * the model learns to write into the open one, and can still make a new one when asked to.
 */
export const NEW_PARAM = {type: 'boolean', description: 'create, publish: true only when the person asked for a separate new one although this chat is open beside another.'};
export function openRefusal(open, action) {
  const tool = OPEN_TOOLS[open.type] ?? TOOL;
  const name = OPEN_NAMES[open.type] ?? 'artifact';
  return 'This chat is open beside the ' + name + ' ' + JSON.stringify(String(open.title ?? '').slice(0, 120)) + ' (id ' + open.id + '), which the person is looking at. '
    + 'Write into it instead of making a new one: call ' + tool + ' with action read and id ' + open.id + ', then action edit' + (tool === TOOL ? ' (update)' : '') + '. '
    + 'Only if the person asked for a separate new one, call ' + action + ' again with new: true.';
}

export function artifactTool(service, where, docs = null, pageComments = null, pageData = null) {
  return {
    name: TOOL,
    description: DESCRIPTION,
    parameters: {
      action: {type: 'string', enum: ['publish', 'update', 'read', 'list', 'guide', 'comments', 'reply', 'data'], required: true},
      skill: {type: 'string', enum: ['artifact-page', 'artifact-doc', 'artifact-slides', 'artifact-sheet', 'artifact-design', 'artifact-design-system', 'artifact-dashboard', 'artifact-whiteboard'], description: 'guide: which guide to read (one per kind of artifact; the same text as that skill).'},
      id: {type: 'string', description: 'update, read: the artifact id.'},
      title: {type: 'string', description: 'publish: a short title (update: a new title, optional).'},
      type: {type: 'string', enum: ['html', 'react', 'markdown', 'mermaid', 'svg', 'code', 'text'], description: 'publish: what content is. Default markdown.'},
      language: {type: 'string', description: 'type code: the language (python, typescript, go, sql, ...).'},
      content: {type: 'string', description: 'publish, update: the whole content.'},
      path: {type: 'string', description: 'publish, update: a file to publish instead of content, relative to the working directory.'},
      edits: {type: 'array', description: 'update: replacements applied in order to the newest version.', items: {type: 'object', properties: {old: {type: 'string', required: true}, new: {type: 'string', required: true}}, additionalProperties: false}},
      label: {type: 'string', description: 'publish, update: a short label for this version (what changed).'},
      description: {type: 'string', description: 'publish: one sentence on what it is.'},
      version: {type: 'number', description: 'read: a version number (default the newest).'},
      offset: {type: 'number', description: 'read: the character to start from (the answer says where the next part starts).'},
      all: {type: 'boolean', description: 'comments: also the resolved ones.'},
      comment: {type: 'string', description: 'reply: the comment id (or its number, such as "#3").'},
      text: {type: 'string', description: 'reply: your answer, a sentence on what you did.'},
      resolve: {type: 'boolean', description: 'reply: true when the comment is dealt with.'},
      op: {type: 'string', enum: ['list', 'get', 'set', 'update', 'delete'], description: 'data: list the documents (under path, a prefix), or get, set (whole document), update (merge) or delete one.'},
      data: {type: 'object', additionalProperties: true, description: 'data set, update: the document, a JSON object.'},
    },
    output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
    execute: async (args, exec) => {
      const session = exec?.agent?.session;
      if (!session?.header) throw new Error('Artifacts need an agent session.');
      const store = service();
      if (!store?.artifacts) throw new Error('Artifacts are not available on this server.');
      const {sessionId, cwd, projectId} = await where(session);
      if (args.action === 'guide') {
        // The kinds' guides, for chats whose preset offers no skill tool (a project chat, for one).
        const all = await loadSkills();
        const g = all.find((x) => x.name === args.skill);
        if (!g) throw new Error('Name one guide: ' + all.map((x) => x.name).join(', ') + '.');
        return {guide: g.name, content: g.content};
      }
      if (args.action === 'list') {
        const items = await store.artifacts.list(projectId ? {projectId} : {sessionId});
        // The artifact this chat was opened beside (its editor's chat) comes first, even when the
        // person made it, so "change this" in that chat finds it.
        const bound = docs?.comments?.sessionsAll ? Object.entries(await docs.comments.sessionsAll().catch(() => ({}))).filter(([, s]) => s === sessionId).map(([id]) => id) : [];
        const here = [];
        for (const id of bound) {
          const known = items.find((a) => a.id === id);
          if (known) here.push(known);
          else { try { here.push(await store.artifacts.item(id)); } catch { /* removed */ } }
        }
        const open = bound.includes(shown.get(sessionId)) ? shown.get(sessionId) : bound.at(-1);
        here.sort((a, b) => (b.id === open) - (a.id === open));
        const rest = items.filter((a) => !bound.includes(a.id));
        return {artifacts: [...here, ...rest].slice(0, 50).map((a) => ({id: a.id, title: a.title, type: a.type, version: a.version, updatedAt: a.updatedAt, fromThisChat: a.sessionId === sessionId || bound.includes(a.id), ...(a.id === open ? {openHere: true} : {})}))};
      }
      if (args.action === 'comments') {
        if (!pageComments) throw new Error('Comments are not available here.');
        return pageComments.forAgent(String(args.id ?? ''), args.all === true);
      }
      if (args.action === 'reply') {
        if (!pageComments) throw new Error('Comments are not available here.');
        if (!String(args.text ?? '').trim() && args.resolve === undefined) throw new Error('reply needs text, resolve, or both.');
        return pageComments.reply(String(args.id ?? ''), args.comment, args.text, args.resolve);
      }
      if (args.action === 'data') {
        if (!pageData) throw new Error('Saved page data is not available here.');
        return pageData.agent(String(args.id ?? ''), {op: args.op ?? 'list', path: args.path, prefix: args.path, data: args.data});
      }
      if (args.action === 'read') {
        const out = await store.artifacts.read(String(args.id ?? ''), args.version, args.offset);
        if (!args.version && pageComments && PLAIN_TYPES.includes(out.type)) {
          const open = await pageComments.openCount(out.id);
          if (open) out.comments = {...open, note: 'The person left comments on it: read them with action comments.'};
          const saved = await pageData?.summary(out.id).catch(() => null);
          if (saved) out.savedData = {...saved, note: 'The page keeps data (claude.use(\'db\')): read it with action data.'};
        }
        // A doc reads as Markdown; its blocks and comments come with the doc tool.
        if (out.type === 'doc' && docs && !args.version) return {...out, text: (await docs.markdownOf(out.id)).markdown, offset: 0, end: undefined, more: false, note: 'This is a doc: read and edit it with the doc tool (block ids, comments).'};
        return out;
      }
      if (args.action === 'update' && args.id) {
        const item = await store.artifacts.item(String(args.id));
        if (item.type === 'doc') throw new Error('This artifact is a doc: edit it with the doc tool (action read, then edit).');
        if (KIND_TYPES.includes(item.type)) throw new Error('This artifact is a ' + item.type + ': edit it with its own tool (' + (KIND_MODULES.find((m) => m.TYPE === item.type)?.TOOL ?? item.type) + ').');
      }
      const input = {sessionId, title: args.title, type: args.type, language: args.language, content: args.content, label: args.label, description: args.description,
        ...(args.path ? {path: args.path, root: cwd} : {})};
      if (args.action === 'publish') {
        if (!args.title) throw new Error('A title is required.');
        return toolResult(await store.artifacts.publish({...input, projectId: projectId ?? ''}));
      }
      if (args.action === 'update') {
        const edits = Array.isArray(args.edits) ? args.edits : undefined;
        const view = await store.artifacts.update({...input, id: String(args.id ?? ''), ...(edits ? {edits} : {}), ...(edits ? {content: undefined, type: undefined} : {})});
        return toolResult(view);
      }
      throw new Error('Use publish, update, read, list, comments, reply or data.');
    },
  };
}

export function apply(ctx) {
  // One skill per kind of artifact (skills/<name>/SKILL.md), as Claude's artifact types ship.
  registerSkills(ctx);
  const optional = (name) => { try { return ctx.get(name); } catch { return undefined; } };
  const service = () => optional('projectKnowledge');
  // The chat's folder and project, as project-memory reads them.
  const where = async (session) => {
    let cwd = session.header.cwd;
    try { cwd = optional('workingDirectory')?.get(session) ?? cwd; } catch { /* header fallback */ }
    let projectId = null;
    try { projectId = await service()?.projectOfSession?.(session.header.id, cwd) ?? null; } catch { /* no project */ }
    return {sessionId: session.header.id, cwd, projectId};
  };
  function route(path, methods, handler) {
    ctx.connection.fetch.register({
      path, methods, requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const store = service();
          if (!store?.artifacts) return json({error: 'Artifacts are not available on this server.'}, 503);
          const result = await handler(request, new URL(request.url), store);
          return result instanceof Response ? result : json(result);
        } catch (error) {
          if (Number.isInteger(error?.status)) return json({error: error.message}, error.status);
          console.error('[artifacts] request failed', error?.message ?? String(error));
          return json({error: 'The artifact could not be read.'}, 500);
        }
      },
    });
  }
  let registry = null;
  const connectors = createConnectorBridge({
    tools: () => registry,
    exists: async (id) => { const store = service(); if (!store?.artifacts) throw Object.assign(new Error('Artifacts are not available on this server.'), {status: 503}); await store.artifacts.item(id); },
  });
  const body = async (request) => {
    try { const input = JSON.parse(await request.text()); if (input && typeof input === 'object') return input; } catch { /* below */ }
    throw Object.assign(new Error('Send a JSON object.'), {status: 400});
  };
  const docs = createDocs({service, where, optional});
  docs.routes(route, body);
  // Code, Changes, Restore, Try fixing and Download as a page, for the artifact tool's types.
  createPages({service, ask: docs.ask}).routes(route, body);
  // Comments pinned on a page, and a page's saved data and visitor (claude.use('db' | 'user')).
  const pageComments = createPageComments({service, comments: docs.comments, ask: docs.ask});
  pageComments.routes(route, body);
  const pageData = createPageData({exists: async (id) => { const store = service(); if (!store?.artifacts) throw Object.assign(new Error('Artifacts are not available on this server.'), {status: 503}); await store.artifacts.item(id); }});
  route('/api/artifacts/db', ['POST'], async (request) => pageData.handle(await body(request)));
  route('/api/artifacts/me', ['GET'], async () => ({me: pageData.me()}));

  // The artifact a chat was opened beside (its editor's chat on the left): every turn of that chat
  // tells the agent which one it is, so "change it" edits it instead of making a new one. Prompt
  // context is read synchronously, so the bindings are kept in memory and refreshed when a chat is
  // bound (and at most every 30 s otherwise, for renames).
  const openHere = new Map();
  shown.clear();
  let openStamp = 0, openLoading = null;
  const refreshOpen = () => openLoading ??= (async () => {
    try {
      const store = service();
      const bound = (await docs.comments.sessionsAll?.()) ?? {};
      const next = new Map();
      // A chat bound to several artifacts (it made more than one) points at the one last opened beside it.
      for (const [id, sessionId] of Object.entries(bound)) {
        if (next.has(sessionId) && shown.get(sessionId) !== id) continue;
        try { const v = await store.artifacts.item(id); next.set(sessionId, {id: v.id, type: v.type, title: v.title}); } catch { /* removed */ }
      }
      openHere.clear();
      for (const [k, v] of next) openHere.set(k, v);
      openStamp = Date.now();
    } catch { /* store not ready: try again later */ } finally { openLoading = null; }
  })();
  // The viewer asks for an artifact's chat (POST /api/artifacts/chat) when it opens the artifact.
  const chatOfDoc = docs.chatOf;
  docs.chatOf = async (view) => { const out = await chatOfDoc(view); if (out?.sessionId) { shown.set(out.sessionId, view.id); await refreshOpen(); } return out; };
  const bindSession = docs.comments.setSession;
  docs.comments.setSession = async (docId, sessionId) => { const out = await bindSession(docId, sessionId); await refreshOpen(); return out; };
  ctx.inject?.(['systemPrompt'], (scope) => {
    void refreshOpen();
    scope.systemPrompt.context({
      name: 'artifacts:open-here',
      order: 9600,
      interpolate: false,
      // A chat (chat-mode's preset) turns optional runtime context off; this one must stay.
      required: true,
      text: (context) => {
        const sessionId = context?.agent?.session?.header?.id ?? context?.session?.header?.id;
        if (Date.now() - openStamp > 30_000) void refreshOpen();
        const a = sessionId ? openHere.get(sessionId) : null;
        return a ? openHereText(a) : '';
      },
    });
  });
  // A creating call in a chat opened beside an artifact of that kind (type null: the artifact
  // tool's publish, beside any editable artifact) is refused once with what to do instead.
  // Only a chat the viewer opened beside an artifact (POST /api/artifacts/chat) is guarded, not
  // every chat that once made one.
  const openOf = async (sessionId) => {
    if (!sessionId || !shown.has(sessionId)) return null;
    if (!openHere.has(sessionId) || Date.now() - openStamp > 30_000) await refreshOpen();
    const open = openHere.get(sessionId);
    return open?.id === shown.get(sessionId) ? open : null;
  };
  function guardOpen(spec, type) {
    const action = type === null ? 'publish' : 'create';
    return {...spec, parameters: {...spec.parameters, new: NEW_PARAM}, execute: async (args, exec) => {
      if (args?.action === action && args.new !== true) {
        const open = await openOf(exec?.agent?.session?.header?.id);
        if (open && (type === null ? Object.hasOwn(OPEN_TOOLS, open.type) : open.type === type)) throw new Error(openRefusal(open, spec.name + ' ' + action));
      }
      const {new: _new, ...rest} = args ?? {};
      return spec.execute(rest, exec);
    }};
  }
  // The other editable kinds (kinds/): Slides, Sheets, Design, Data, Whiteboard.
  const workspace = createWorkspace({service, optional, docs});
  workspace.routes(route, body);
  const kinds = KIND_MODULES.map((m) => m.createKind({service, where, optional, ask: docs.ask, comments: docs.comments, designSystemOf: workspace.designSystemOf, designSystemCss: workspace.designSystemCss, designSystemKit: workspace.designSystemKit, designSystemFile: workspace.designSystemFile, connectors}));
  for (const k of kinds) { k.routes(route, body); KIND_PAGES.set(k.type, k.page); }
  // Some kinds' pages need more than the version's JSON (a deck's design system files): read first.
  const pageExtra = async (out) => {
    const k = kinds.find((x) => x.type === out.artifact?.type);
    if (!k?.pageExtra) return {};
    try { return await k.pageExtra(out.artifact.id, out.bytes.toString('utf8')); } catch { return {}; }
  };
  const pins = createPins({item: async (id) => {
    const store = service();
    if (!store?.artifacts) throw Object.assign(new Error('Artifacts are not available on this server.'), {status: 503});
    return store.artifacts.item(id);
  }});
  route('/api/artifacts/pins', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') return {pins: await pins.list(url.searchParams.get('projectId') ?? '')};
    const input = await body(request);
    return {pins: await pins.set(input.projectId, input.id, input.pinned !== false)};
  });
  route('/api/artifacts/share', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') return {share: await pins.shareOf(url.searchParams.get('id') ?? '')};
    const input = await body(request);
    return {share: await pins.share(input.id, input.access)};
  });
  // The public page: answered for the gate's door, which asks with its own dsh session. Unknown
  // and revoked tokens answer the same 404. The newest version, sandboxed, with no connectors.
  route('/api/artifacts/shared', ['GET'], async (_r, url, store) => {
    const a = await pins.byToken(url.searchParams.get('token') ?? '');
    if (!a) return new Response('Not found\n', {status: 404, headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store'}});
    const out = await store.artifacts.bytes(a.id);
    const shown = renderArtifact({bytes: out.bytes, mime: out.mime, filename: out.filename, title: out.artifact.title, date: out.artifact.createdAt, extra: await pageExtra(out)});
    if (!shown.html) return raw(out, false);
    return new Response(shown.html, {headers: {'content-type': 'text/html; charset=utf-8', 'content-security-policy': SHARED_CSP, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow'}});
  });
  // The page's channel (connectors.js RUNTIME) carries claude.use('db' | 'user') too, so every
  // viewer that relays it (web, iPhone, iPad, Mac) gives pages their data and visitor.
  route('/api/artifacts/connectors', ['POST'], async (request) => {
    const input = await body(request);
    if (input.op === 'db') return pageData.handle({...(input.data && typeof input.data === 'object' ? input.data : {}), id: input.id});
    if (input.op === 'me') { await pageData.handle({id: input.id, op: 'rev'}); return {result: pageData.me()}; }
    return connectors.handle(input);
  });
  route('/api/artifacts/connectors/grant', ['POST'], async (request) => connectors.grant(await body(request)));
  route('/api/artifacts/connectors/grants', ['GET'], async (_r, url) => connectors.grants(url.searchParams.get('id') ?? ''));
  route('/api/artifacts/list', ['GET'], async (_r, url, store) => {
    const p = url.searchParams.get('projectId');
    const list = await store.artifacts.list({projectId: p === NONE ? '' : p || undefined, sessionId: url.searchParams.get('sessionId') || undefined});
    // A doc's card shows its first lines, not its JSON.
    for (const a of list) if (a.type === 'doc') { a.preview = await docs.preview(a.id); a.excerpt = a.preview.map((l) => l.t).join('\n').slice(0, 300); }
    for (const a of list) { const k = kinds.find((x) => x.type === a.type); if (k) a.preview = await k.preview(a.id).catch(() => null); }
    const shared = new Set(await pins.sharedIds().catch(() => []));
    for (const a of list) a.shared = shared.has(a.id);
    return {artifacts: list};
  });
  route('/api/artifacts/item', ['GET'], async (_r, url, store) => ({artifact: await store.artifacts.item(url.searchParams.get('id') ?? '')}));
  const versionOf = (url) => Number(url.searchParams.get('version')) || undefined;
  route('/api/artifacts/render', ['GET'], async (_r, url, store) => {
    const out = await store.artifacts.bytes(url.searchParams.get('id') ?? '', versionOf(url));
    const shown = renderArtifact({bytes: out.bytes, mime: out.mime, filename: out.filename, title: out.artifact.title, date: out.artifact.createdAt, extra: await pageExtra(out)});
    return {...shown, version: out.number, mime: out.mime, filename: out.filename, artifact: out.artifact};
  });
  route('/api/artifacts/view', ['GET'], async (_r, url, store) => {
    const out = await store.artifacts.bytes(url.searchParams.get('id') ?? '', versionOf(url));
    const shown = renderArtifact({bytes: out.bytes, mime: out.mime, filename: out.filename, title: out.artifact.title, date: out.artifact.createdAt, extra: await pageExtra(out)});
    if (!shown.html) return raw(out, false);
    return new Response(shown.html, {headers: {'content-type': 'text/html; charset=utf-8', 'content-security-policy': VIEW_CSP, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'}});
  });
  function raw(out, attachment) {
    const safe = /^(?:image\/(?:png|jpeg|gif|webp)|application\/pdf|text\/plain|text\/markdown|text\/csv|application\/json)$/.test(out.mime);
    return new Response(out.bytes, {headers: {
      // Anything that could run (HTML, SVG) is a download here; the viewer shows it sandboxed.
      'content-type': safe ? out.mime + (out.mime.startsWith('text/') ? '; charset=utf-8' : '') : 'application/octet-stream',
      'content-disposition': (attachment || !safe ? 'attachment' : 'inline') + '; filename="artifact"; filename*=UTF-8\'\'' + encodeURIComponent(out.filename),
      // A PDF keeps its viewer (a sandboxed document gets none); it runs no script of its own.
      'content-security-policy': out.mime === 'application/pdf' ? "frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
  }
  route('/api/artifacts/raw', ['GET'], async (_r, url, store) => raw(await store.artifacts.bytes(url.searchParams.get('id') ?? '', versionOf(url)), url.searchParams.get('download') === '1'));
  route('/api/artifacts/act', ['POST'], async (request, _url, store) => {
    let input;
    try { input = JSON.parse(await request.text()); } catch { return json({error: 'Request must be valid JSON.'}, 400); }
    if (!input || typeof input !== 'object') return json({error: 'Send a JSON object.'}, 400);
    if (input.action === 'rename') return {artifact: await store.artifacts.rename(String(input.id ?? ''), input.title)};
    if (input.action === 'remove') { const out = await store.artifacts.remove(String(input.id ?? '')); await docs.comments.drop(out.deleted).catch(() => {}); await pageData.drop(out.deleted).catch(() => {}); return out; }
    return json({error: 'Unknown action.'}, 400);
  });

  ctx.inject?.(['tools'], async (child) => {
    registry = child.tools;
    child.effect?.(() => () => { if (registry === child.tools) registry = null; });
    const {defineTool} = await import('@deepseek-ai/dsh-tools');
    child.tools.register(defineTool(guardOpen(artifactTool(service, where, docs, pageComments, pageData), null)));
    child.tools.register(defineTool(guardOpen(docs.tool(), 'doc')));
    for (const k of kinds) { const spec = k.tool(); if (spec) child.tools.register(defineTool(guardOpen(spec, k.type))); }
    child.tools.register(defineTool(workspace.tool()));
  });
}
