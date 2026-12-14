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

## Design and design systems (kinds/design.js, design-systems.js)

- A design is a canvas of pages of artboards. An artboard is drawn (vector
  layers, as before) or live: `{html, responsive, props, pictures}`, real HTML
  and CSS in a frame sandboxed without `allow-same-origin` (`artboardDoc` puts
  the design system's CSS, the tweaks, the pictures and a small runtime first in
  its head). `responsive: true` makes it a page that lays out at any width; a
  fixed one is its exact size.
- Tweaks (`props`, up to 24): color and number become `var(--key)`, select and
  boolean `data-key` on `<html>`, text the content of `[data-prop=key]`. The
  person changes them in the inspector (`set_props`); the frame gets them by
  `postMessage`, so a slider does not reload it. Picture slots
  (`data-picture-slot="name"`) take a picture the person picks or drops
  (`set_picture`); `a href="#artboard-<name or id>"` links artboards.
- The agent: `update_frame {html, responsive, props}` and `edit_html {frame,
  edits}` (each old text found once); `read` gives a live artboard's HTML, tweaks
  and which slots are filled. The person: Interact (click and type in the
  artboard), Edit code (`set_html`), Play (one artboard at a time, Fit, Desktop
  1280, Tablet 834 or Phone 390 for pages, following links), Export HTML and PDF.
- `GET /api/artifacts/design/print?id=&page=&frame=&version=&auto=0`: one sheet
  per artboard at its exact size (`@page` per sheet), drawn ones as SVG, live
  ones in their sandbox; the print dialog saves it as PDF.
- Live artboards load the design system: `--ds-background|text|primary|
  secondary|accent|muted|radius|font-heading|font-body`, its `tokens.css` and
  `components/bundle.css` (`workspace.designSystemCss`).
- Design systems: the Overview shows `components/Cover/preview.html` (or a
  cover made from the tokens); Colors lists every text colour on its
  backgrounds per theme with its contrast ratio (`contrastPairs`: 4.5:1 for
  text and on-x, 3:1 for primary, link and focus). The tool adds `check {id}`
  (contrast failures, tokens without usage, components without a preview, the
  cover, a thin README) and `write {id, path, base64}` for logos and fonts.
- Skills: `skills/artifact-design` and `skills/artifact-design-system`; both
  tool descriptions tell the model to load them.
