# artifacts

Artifacts as in the Claude apps: work the agent publishes for the person to keep,
open, go back through and share. Opening an editor and sending its first message
at the same time uses one chat for that artifact.

## How the Claude apps do it (what this copies)

- The agent publishes a page, a document, a diagram or code as an artifact with a
  tool (`publish_version`), and changes it with another (`edit_version`: exact
  replacements, each old text found once). Every change is a new version; the
  person can open any earlier one.
- In the chat the artifact is a card under the answer: an icon, the title, the
  type. Tapping it opens the viewer: a panel at the right (the whole screen on a
  phone) with the rendered artifact, a Preview / Code switch, the version menu,
  Copy, Download and Open.
- A project lists the artifacts of its chats in an Artifacts row and tab; the
  Artifacts page lists every artifact of the person. Artifacts are private to the
  person by default.
- A page runs in a sandbox without the app's origin: it cannot read the person's
  session or call the app's API.

## In Vertex

- Tool `artifact` (index.js, a global tool, also kept in chat mode):
  `publish` (title, type html | markdown | svg | code | text, content, or a `path`
  of a file of the chat's folder), `update` (id, `edits` [{old, new}] or new
  content; a `label` says what changed), `read` (text of a version), `list`.
  An artifact belongs to the project of the chat, or to "No project".
- Storage: project-memory's store (`store.js` `artifacts`), so artifacts sit with
  the project's files: versions as content-addressed blobs, 100 versions, 8 MiB a
  version, 256 MiB in all; text that looks like a credential is refused.
- Routes: `GET /api/artifacts/list?projectId=&sessionId=` (`projectId=none`: no
  project), `/item?id=`, `/render?id=&version=` (the document the viewer shows),
  `/view?id=&version=` (that document on its own tab, CSP sandbox), `/raw?id=&version=&download=1`,
  `POST /act {action: rename | remove}`. `GET /api/project-memory/files` entries
  carry `sessionId`, `versionCount`, `label` and `viewUrl` too.
- Web (client.js): the card under the answer (`conversation.chat.turnTail`), the
  tool row in the work (`tool.call.toolview`), the viewer, the Artifacts page
  (sidebar), and `window.__vxOpenArtifact({id} | files entry | {projectId, id, file})`
  for other bundles (project-threads' Artifacts row). A link `?artifact=<id>`
  opens one.
- iPhone, iPad and Mac: `ArtifactViewer` (ios/Harness/UI/ArtifactViewer.swift)
  over the same routes, opened from the project's Artifacts row and tab, the
  Artifacts tab or page, and the thread chips.
- Rendering (render.js): HTML as it is, Markdown rendered (headings, lists, tasks,
  tables, code, quotes), SVG drawn as an image (its scripts do not run), code with
  line numbers, images and PDF shown as they are. The viewer puts the document in
  an iframe `srcdoc` sandboxed without `allow-same-origin` (iOS: a WKWebView with
  no base URL). The gate does not add its account bar to `/api/artifacts/` pages.
  A Markdown or text page takes its colours and fonts from `--vx-*` properties;
  the web viewer writes the app's theme tokens into them (`themedPage`), so the
  page follows dark mode and themes.
- The chat beside an editable artifact (a doc, sheet, deck, design, dashboard or
  whiteboard, opened with `POST /api/artifacts/chat`) is a Chat. Every turn tells
  the agent which artifact is open (`artifacts:open-here`, a required prompt
  context: the chat preset turns optional context off), and a `create` of that
  kind, or an `artifact` publish, is refused once with the id to write into; the
  agent passes `new: true` only when the person asked for a separate new one.
  In the chat, a tool call is a line ("Made", "Updated", "Writing into the open
  doc"); the card is under the answer.

## Connectors in a page (connectors.js)

As in the Claude app, a page reads the person's connectors live: `const mcp = await
window.claude.use('mcp')`, then `mcp.listTools(server)` (`{servers: [{server, tools}]}`)
and `mcp.callTool(server, tool, args)` (`{payload, content}`; `payload` is the
structured result, else the text parsed as JSON). A page written for Claude, such
as the Issue status page on the `github` connector, works here unchanged.

- render.js puts the runtime first in every HTML page. It talks to the viewer only:
  postMessage to the parent frame on the web, the `vxConnectors` script handler on
  iPhone, iPad and the Mac (ArtifactConnectors.swift). Opened on its own tab, a page
  gets `server_not_connected`.
- The viewer asks `POST /api/artifacts/connectors {id, op, data}`. The Host lists
  and calls only read tools (`get_`, `list_`, `search_`, `*_read`), runs them
  through the tool registry, and only after the person allowed that connector for
  that artifact: "This page wants to use GitHub" with Allow / Not now in the viewer
  (`POST /connectors/grant {id, server, allow}`, kept in
  `$DSH_HOME/artifacts/connector-grants.json`). An allowed connector shows as a
  chip in the viewer's bar (web) or a "Stop GitHub for this page" item (iOS, Mac).
- Errors carry Claude's codes: `approval_required`, `server_not_connected`,
  `blocked_by_policy` (a tool that writes), `tool_error`, `response_too_large`
  (over 4 MiB).
- No token ever reaches a page: the connector runs on the Host with the person's
  sign-in (mcp-connectors).

Tests: `connectors.test.mjs`, `test.mjs` (store, tool, routes, renderer), `plugins/artifacts/tests/artifacts-runtime.test.mjs`
(pinned dsh with a scripted model and Chromium; `ARTIFACTS_SHOTS=<dir>` saves screenshots).

## Pins and share links (pins.js)

As the Claude app:

- **Pin to a project's side panel.** The + of a project's right panel (project-threads)
  opens a menu: Scheduled tasks, the artifacts pinned to the project (each opens as a tab
  of its own with the live page, connectors included), "Pin an artifact..." (the project's
  artifacts) and More tabs (dsh's New tab page). The viewer has Pin to project / Unpin; a
  pinned tab has Unpin. Pins are the person's, per project, in pin order, at most 24:
  `GET /api/artifacts/pins?projectId=`, `POST /api/artifacts/pins {projectId, id, pinned}`,
  kept in `$DSH_HOME/artifacts/pins.json`. A deleted artifact drops out.
- **Share.** Private until shared. Share > "Anyone with the link" mints an unguessable
  token (`GET|POST /api/artifacts/share`, `$DSH_HOME/artifacts/shares.json`); the link is
  `https://<vertex>/s/<login>/<token>`. The gate's public door (gate/artifact-links.mjs) answers it
  before any sign-in by asking that person's dsh for `/api/artifacts/shared?token=`: the
  newest version, rendered in a CSP sandbox that no site may frame, without connectors
  (a page that calls them gets `server_not_connected` and shows its snapshot). Unknown
  people, bad and revoked tokens all answer the same 404. Stop sharing deletes the token at
  once; sharing again makes a new link. A deployment that filters
  traffic in front of Vertex (a WAF rule, a country rule) must let `GET /s/*` through.
- iPhone, iPad and Mac (ArtifactPins.swift): the iPad/Mac panel's + menu and closable tabs
  (ProjectPanel.swift), the iPhone Threads page menu lists the pins and "Pin an artifact",
  and the viewer has Share link (ArtifactShareView) and Pin to the project.

## Whiteboards (kinds/whiteboard.js)

As Claude's Whiteboard: an infinite canvas the person and the agent work on together.

- **Items.** Stickies, blocks (`rect` with a `shape`: rounded, pill, hexagon,
  parallelogram, triangle, cylinder, document, cloud; ellipse, diamond), text, sections
  (`frame`), tables (`rows`, `cols`, `fills`; cells edited in place), pictures (uploads,
  links, drawings the agent writes as SVG, cleaned of scripts, handlers and outside links),
  embeds (a small page in an iframe sandboxed with scripts only, a CSP with no network;
  `vertexEmbed.load/save/onLoad` keep its state on the board), pen strokes, lines and arrows
  (straight, elbow or curve, heads, dashes, sides, labels). Colours are palette names or
  `#rrggbb`; blocks take a font size, an alignment and `hollow`. Words in an item that comes
  without a height size it. Items carry `votes` and `locked`.
- **Pages.** `pages: [{id, name}]`, an item's `page` (none: the first page). The editor's
  page list adds, renames and deletes them; the shared page and the export draw them.
- **Working together.** The `whiteboard` tool (create, read, claim, edit, reply). `claim`
  shows the person a frame where the agent is about to work, until its next edit (3 minutes
  at most); `read` tells the agent what the person looks at (`POST /presence`, kept in memory).
  Fields newer than an editor (iPhone, iPad, Mac) are kept when it sets an item without
  them; the web editor sends whole items (`full: true`).
- **Web editor** (kinds/whiteboard.client.js): a tool rail (select, hand, sticky, shapes,
  text, section, table, arrow, line, pen, picture, comment), pages, undo and redo of the
  person's own steps, copy and paste, dropped pictures, votes, locks, the claim frame, Ask,
  comments and history; Export as PNG (drawn in the browser from the SVG) or SVG
  (`GET /api/artifacts/whiteboard/export?id=&page=&version=`, an attachment, CSP sandbox).
- **Skill.** `skills/artifact-whiteboard/SKILL.md`: choosing the form, layout arithmetic,
  colour meaning, arrows, timelines, tables, drawings, embeds, pages and teamwork.

Tests: `kinds/whiteboard.test.mjs`, `plugins/artifacts/tests/whiteboard-runtime.test.mjs` (Chromium).
