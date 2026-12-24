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
- As in the Claude app, an open artifact (viewer or editor) closes when the
  person goes to another page or another chat; the artifact's own chat keeps it.
- The Docs tile (and the + button) opens the place's blank doc if one was never
  written in, so clicking it again does not leave another "Untitled document".
- A project lists the artifacts of its chats in an Artifacts row and tab; the
  Artifacts page lists every artifact of the person. Artifacts are private to the
  person by default.
- A page runs in a sandbox without the app's origin: it cannot read the person's
  session or call the app's API.

## In Vertex

- Tool `artifact` (index.js, a global tool, also kept in chat mode):
  `publish` (title, type html | react | markdown | mermaid | svg | code | text,
  content, or a `path` of a file of the chat's folder), `update` (id, `edits` [{old, new}] or new
  content; a `label` says what changed), `read` (text of a version), `list`.
  An artifact belongs to the project of the chat, or to "No project".
- Storage: project-memory's store (`store.js` `artifacts`), so artifacts sit with
  the project's files: versions as content-addressed blobs, 100 versions, 8 MiB a
  version, 256 MiB in all; text that looks like a credential is refused.
- Routes: `GET /api/artifacts/list?projectId=&sessionId=` (`projectId=none`: no
  project), `/item?id=`, `/render?id=&version=` (the document the viewer shows),
  `/view?id=&version=` (that document on its own tab, CSP sandbox), `/raw?id=&version=&download=1`,
  `POST /act {action: rename | remove}`, and pages.js's routes (below). `GET /api/project-memory/files` entries
  carry `sessionId`, `versionCount`, `label` and `viewUrl` too.
- Web (client.js): the card under the answer (`conversation.chat.turnTail`), the
  tool row in the work (`tool.call.toolview`), the viewer, the Artifacts page
  (sidebar), and `window.__vxOpenArtifact({id} | files entry | {projectId, id, file})`
  for other bundles (project-threads' Artifacts row). A link `?artifact=<id>`
  opens one.
- iPhone, iPad and Mac: `ArtifactViewer` (ios/Harness/UI/ArtifactViewer.swift)
  over the same routes, opened from the project's Artifacts row and tab, the
  Artifacts tab or page, and the thread chips.
- Rendering (render.js): HTML as it is, a React component and a Mermaid diagram as
  pages (below), Markdown rendered (headings, lists, tasks, tables, highlighted code,
  quotes, ```mermaid fences drawn), SVG drawn as an image (its scripts do not run),
  code highlighted (highlight.js) with line numbers, images and PDF shown as they are. The viewer puts the document in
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

## Pages, components and diagrams (pages.js, react-page.js, highlight.js)

As Claude's plain artifacts. The skill `artifact-page` (skills/artifact-page/SKILL.md)
tells the model how to make each type look finished and work offline where it can.

- **React** (`type: react`, `text/jsx`, `.jsx`): the default export of a JSX or TSX
  module. The Host compiles it with esbuild (from this package or beside dsh's
  dsh-hmr); without esbuild, or with `VERTEX_ARTIFACTS_JSX=browser`, the page compiles
  it with Babel from jsDelivr. React 19 (vendor/react-runtime.js, built by
  `scripts/build-page-runtime.mjs`; `--check` says whether it is current) and a shadcn/ui-like kit
  (vendor/ui-kit.js: `@/components/ui/*`, `@/lib/utils`) are inlined, so a component
  of only those runs offline. Other packages load from esm.sh, pinned (`PINS`) for
  the common ones; Tailwind's browser build loads from jsDelivr when the component
  uses `className`. A compile error is a panel with the line; render and load
  errors are caught by an error boundary.
- **Mermaid** (`type: mermaid`, `text/vnd.mermaid`, `.mmd`): drawn by Mermaid 11
  from jsDelivr in the page's light or dark theme; the source shows when it cannot.
- **Errors and Try fixing.** Every page gets a small runtime first (`PAGE_RUNTIME`):
  it posts `{vxPage: 1, type: 'error', message, where, kind}` to the viewer (web:
  the parent frame; iPhone, iPad, Mac: the `vxPage` script handler), prints on
  `{op: 'print'}` and answers `{op: 'svg'}` with the drawing. The viewer shows an
  error bar with Try fixing: `POST /api/artifacts/fix {id, version, message, where}`
  queues an `[Artifact error]` message in the chat that made the artifact, and the
  viewer follows the new version when it lands.
- **Viewer** (client.js): Preview | Code | Changes (Code is highlighted with line
  numbers; Changes compares with any earlier version), previous and next version
  around the version menu, Restore this version on an older one, Copy, a Download
  menu (the source; a web page for Markdown, components and diagrams; SVG for a
  diagram; Print to PDF for a page), and More: Open in a new tab, Full screen,
  Print or save as PDF, Pin to project.
- Routes: `GET /api/artifacts/source?id=&version=` (`{language, lines}`: highlighted
  tokens), `GET /diff?id=&from=&to=` (`{added, removed, hunks}`, Myers),
  `POST /restore {id, version}` (a new version "Restored version N"),
  `POST /fix`, `GET /export?id=&version=&format=html` (an attachment). Restore and fix
  answer 400 for the editable kinds, which keep their own versions.

## Slides (kinds/slides.js, slides-chart.js, slides-export.js)

- A deck is JSON (`vx-slides` v1): a theme, `size: '4:3'` or 16:9 (1200 or 1600 x 900
  units), and slides of positioned elements with roles (title, subtitle, body, quote,
  stat, caption, card...). A slide may set `bg` (invert, accent, muted, #hex: its text,
  accent and card colours are picked to stay readable), `transition` (fade, push) and
  `build` (one click per element or list line when presenting).
- The `slides` tool writes Markdown: `###` headings make cards, `- **41%** caption` lines
  big numbers, `> quote` then `-- who`, a `chart` block of JSON, directives
  `<!-- layout | bg | transition | build -->`. Titles and big numbers are set smaller
  until they fit; cards and quotes take the height of their content. Every create, read
  and edit returns `checks` (overflow, text under 20 units, long lists, contrast,
  elements off the slide). The tool tells the model to read its guide `artifact-slides`
  (skills/artifact-slides/SKILL.md), the deck design guide.
- Charts are drawn at slide scale in the slide's colours (slides-chart.js), as SVG in the
  editor and the page and as shapes in the exports.
- `GET /api/artifacts/slides/export?id=&format=pptx|pdf&version=` (slides-export.js, no
  dependency: zip.js and a small PDF writer): PowerPoint with text boxes, tables, shapes,
  pictures, charts as shapes, notes pages and transitions; PDF with the standard fonts,
  pictures, links and one page a slide. Pictures come from data URLs or public https hosts
  (no private addresses, 8 MB, 8 s).
- Web: the editor's slide toolbar (background, transition, step by step) with nothing
  selected, the theme menu with the slide size, Download (PowerPoint, PDF), Present (full
  screen, transitions, click steps, N for the notes) and the presenter view, a window of
  its own with the notes, the next slide or step and the time.
- Tests: `kinds/slides.test.mjs`, `kinds/slides-export.test.mjs` (python-pptx and
  pdftotext checks when installed) and `tests/slides-runtime.test.mjs` (a scripted model
  makes two decks; editor, downloads and presenting in Chromium, light and dark).
- Design system decks (kinds/slides-html.js): when the deck has a design system, its slides
  are HTML, one `<section>` each, drawn with the system's own CSS (tokens.css then
  components/bundle.css), fonts, logo and pictures (`ds:<path>`), on the system's canvas
  (its `stage-width`/`stage-height` tokens, else 1920 x 1080). The deck keeps `css` and a
  `frame` around every slide (`{{slide}}`, `{{n}}`, `{{nn}}`, `{{count}}`, `{{title}}`).
  The tool's `read` gives the kit (canvas, components with their HTML examples, pictures);
  ops `set_frame`, `set_css`, and `insert_slide`/`replace_slide` with `html`. Markup is
  cleaned (no scripts, handlers, forms or outside URLs). The editor draws each slide in a
  frame without scripts, edits its text in place (`set_html`) and posts what overflows to
  `POST /slides/measure` (the agent's checks). Download walks each drawn slide in the
  browser: for PowerPoint it sends its text (runs with the system's font, size, weight,
  colour, spacing, capitals, gradient text), boxes (solid or linear gradient fill, border,
  corners) and pictures (cropped as shown; radial gradients and what has no PowerPoint
  equal, such as shadows and pseudo elements, as transparent pictures), written as editable
  text boxes and shapes (`cleanShapes`, slides-export.js); for PDF each slide as a picture
  (`POST /slides/export`). The apps' GET reuses what was last sent for that version, else a
  text version. The shared page inlines the system's files.
  Test: `tests/slides-ds-runtime.test.mjs` (SLIDES_DS_ZIP, SLIDES_DS_DECK for another system).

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

Tests: `connectors.test.mjs`, `test.mjs` (store, tool, routes, renderer), `pages.test.mjs`,
`react-page.test.mjs`, `highlight.test.mjs`, `plugins/artifacts/tests/artifacts-runtime.test.mjs`
and `pages-runtime.test.mjs` (pinned dsh with a scripted model and Chromium, a local stand-in
for the CDNs; `ARTIFACTS_SHOTS=<dir>` saves screenshots).

## Comments pinned to a page (page-comments.js, page-pins.js)

A plain artifact (page, component, diagram, Markdown, SVG, code) has a Comments button in the
web viewer. A comment can be pinned to one or more spots: "Pin to page" turns the page into a
picker (Shift-click for several spots, Escape to stop), and the spot is kept as an anchor
`{selector, text, tag, label, x, y}`: a CSS selector of ids and `:nth-of-type` steps, the
element's first words (to find it again when the selector stops matching), a label for people
(`Button "Sign up"`) and where in the element the click was. Pins are drawn in a shadow root on
the page (`<vx-pins>`), numbered, red for a change request, grey when resolved.

- A comment can be a change request. "Fix with Vertex" (every open request) or "Ask Vertex" (one)
  sends `[Artifact comments] ...` to the chat that made the artifact, with the numbers, the
  pinned elements and the threads; the agent updates the artifact, then answers and resolves each
  comment with the tool's `reply` action. `read` reports open comments; action `comments` lists
  every thread.
- Routes: `GET /api/artifacts/comments?id=` (`{comments, open, requests}`), `POST
  /api/artifacts/comments {id, action}` with `add {text, anchors, request, version}`, `reply`,
  `resolve`, `reopen`, `request`, `delete`, and `POST /api/artifacts/comments/fix {id, comment?}`.
- The threads live in the docs comment store (`$DSH_HOME/artifacts/doc-comments.json`) with a
  per-artifact number `n`. Docs, sheets, slides and the other editors keep their own comments.
- The idea comes from dropshelf (Apache-2.0); no code was copied.

## Saved data and the person (page-data.js)

As in the Claude app, `await window.claude.use('db')` gives a page a small document store and
`await window.claude.use('user')` says who is looking, so a page written for Claude (a poll, a
tracker, a shared list) works unchanged.

- db: `doc(path)` and `collection(path)` (even segments name a document, odd a collection),
  `get`, `set`, `update` (merges), `delete`, `add`, `where/orderBy/limit` on a collection's direct
  children, `onSnapshot` (the page polls a revision every 1.5 s; at most 64 watchers) and
  `acquire` (always granted: one person opens the viewer). Limits: 256 KiB a document, 25,000
  documents, 32 MiB an artifact. `data/users/<id>/...` is private to that person.
- user: `me()`, `id()`, `name()`, `avatarUrl()` (initials), `isOwner()`, `canEdit()`, `can()`,
  `profiles(ids)`, `search(q)`. The person is the server's login (`VERTEX_USER`); the id is a hash
  of it, never the login itself.
- The viewer forwards `{op: 'db' | 'me'}` to `POST /api/artifacts/connectors` (the same bridge as
  connectors, so iPhone, iPad and the Mac get it through ArtifactConnectors.swift unchanged);
  `POST /api/artifacts/db` and `GET /api/artifacts/me` answer the same for other clients.
- Each artifact's documents are one file, `$DSH_HOME/artifacts/page-data/<hash>.json` (mode 0600),
  written atomically; removing the artifact removes it. The agent reads and seeds them with the
  tool's `data` action; `read` reports how many there are.
- Where no viewer is around (a page on its own tab, a shared link), `use('db')` and
  `use('user')` resolve `null`, as Claude does for a capability it cannot offer.

Tests: `page-features.test.mjs` (store, rules, routes, tool) and
`plugins/artifacts/tests/comments-runtime.test.mjs` (pinned dsh and Chromium: a pin on a button,
Fix with Vertex through a scripted model, votes that survive a reload, a React component).

## Data (kinds/data.js, data.client.js)

The `dashboard` tool and the Data editor, as Claude's Data. Its skill is
`skills/artifact-dashboard/SKILL.md` (finding data, sources, chart choice, KPI
tiles, live numbers, check and hand-over); the tool description points to it.

- Datasets carry where they come from: `source` {kind: connector (connector,
  read tool, args, path, fields, refresh open | manual) | file | paste | agent |
  sample}, `description`, `link`, `updated` {at, by person | agent | refresh} and
  `staleAfterHours`. Calculated columns (`calcs`, `add_calc`) and per-group
  `measures` use one formula language (`parseExpr`); date x axes group by `grain`.
- Every result says how it was computed (`src`, `how`); KPI results add the
  change from the period before (`change`, `period`, `vs`, `good`) and a
  `target`. Text, the `summary` and sections take live tokens (`{{id}}`,
  `{{id.change}}`, `{{id.top}}`...), drawn as `.vx-live` spans. Every chart mark
  has a `data-tip` (no SVG `title`); `checkData` returns errors, warnings and
  notes to the agent after each call.
- Routes besides `/data`, `/data/ops`, `/data/version` and the others:
  `POST /api/artifacts/data/refresh {id, dataset?, auto?}` re-runs connector
  sources through the connector bridge (the person's access; the page's grant
  first), a new version only when rows change, outcome in `refreshes`;
  `POST /data/svgs {id, version?, sizes: {widget: [w, h]}}` draws charts at the
  size the editor shows them; `GET /data/export?id=&format=csv | xlsx | json |
  html&dataset=&version=` downloads; `GET /data/part?id=&widget=` is one widget
  on a page of its own (view CSP). The published page has a Sources list, a
  tooltip script, container queries for narrow widths and print styles.
- Editor: a line under each card (dataset, freshness, the computation on hover)
  opens the Sources panel (refresh, allow the connector, CSV, rows); live sources
  refresh on open; an editable summary; calculated columns in the Data tab; the
  grid follows the editor's width (container queries) and charts are redrawn at
  their measured size; an Export menu (CSV, Excel, web page, JSON, print).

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

## Docs (docs.js, doc-routes.js, doc-diagram.js, doc-export.js)

As Claude's Docs: a living document the person and the agent edit together, with
comments, versions and asks from inside the doc. The agent loads the skill
`artifact-doc` (skills/artifact-doc/SKILL.md) before it writes or reworks one.

- Format: JSON `{format: 'vx-doc', v: 1, wide?, tab?, blocks, tabs?}`. `blocks` is the
  first tab (id `main`, named `tab`, default "Tab 1"); `tabs` [{id, name, blocks}] are the others,
  at most 20, with block ids unique across all tabs. A reader that knows only `blocks`
  still sees the first tab. Blocks: paragraphs, headings, lists, checklists, quotes,
  code, tables, images, `chart`, `diagram` (`src`, a Mermaid flowchart), `pending` (a
  placeholder the agent replaces; `html` says what comes there), title, small text,
  toggles, contents and dates.
- Tool `doc`: `create {title, markdown, tabs?}`, `read {id}` (blocks by tab, open
  threads), `edit {id, ops, label}` (replace, insert, append, delete, find_replace,
  check, align, wide, add_tab, rename_tab, delete_tab; `tab` picks a tab by id or
  name), `reply {id, comment, text, resolve}`. The agent writes Markdown: ```` ```chart ````
  JSON, ```` ```mermaid ```` and `[pending: ...]` are blocks; `<!-- tab: Name -->` marks
  tabs in what `read` returns.
- Diagrams (doc-diagram.js): a flowchart subset (TD, LR, RL, BT; box, round, circle,
  decision, database, hexagon and flag nodes; plain, dashed and thick edges with
  labels; `&`), laid out in layers and drawn as SVG on the Host, at most 200 nodes and
  400 edges. Text uses `currentColor`, so a diagram follows dark mode.
- Routes: `GET /api/artifacts/doc?id=&stamp=` (the doc and its comments, or nothing new),
  `POST /doc/create`, `/doc/ops` (the editor's ops, `tab` on insert and move, and
  `tab_add`, `tab_rename`, `tab_delete`, `tab_move`), `/doc/restore`, `/doc/comment`,
  `/doc/ask`, and `GET|POST /doc/export?id=&format=docx|md|html&print=1`.
- Asks (`POST /doc/ask`) go to the doc's chat. `mode: 'write'` with `blockId` is
  "@Vertex" typed at an empty line: the Host turns the line into a `pending` block and
  asks the agent to replace that block (409 when the line is gone). `blockId` with
  `lastBlockId` (and `partial` for a few words) is Edit with Vertex on a selection: the
  agent changes only those blocks or words. Without either, it is a general ask.
- Export (doc-export.js): Word as WordprocessingML written with zip.js (headings,
  lists, tables, links, images, one page break per tab; the editor posts its charts
  and diagrams drawn as PNG), Markdown (tabs as `---` and a bold name; charts as a
  table; diagrams as Mermaid), and the print page (the doc's HTML in a CSP sandbox;
  `print=1` adds only a nonce'd script that opens the print dialog, for Save as PDF).
- Web editor (client.js `DocEditor`): a side panel with the tabs (add, rename, move,
  delete) and the open tab's outline, which follows the scroll; a tab strip instead
  on narrow widths; Insert chart and diagram, edited from their data or Mermaid text;
  "@Vertex" at a line; Edit with Vertex on a selection of one or more blocks; a
  Download menu (Word, Markdown, Print or save as PDF); comments of the open tab in
  the margin, which folds away when there are none.

Tests: `docs.test.mjs` (format, Markdown both ways, ops, tabs, diagrams, exports,
routes and asks), `plugins/artifacts/tests/docs-runtime.test.mjs` (pinned dsh with a
scripted model, `tests/docs-fixture`, and Chromium; `ARTIFACTS_SHOTS=<dir>` saves
screenshots).

## Sheets (kinds/sheet.js)

As Claude's Sheets: a live spreadsheet the person and the agent edit together, with Vertex's own
formula engine (no dependency) computing every cell on the Host.

- **Formulas.** About 110 functions (maths, statistics, logic, lookups with XLOOKUP and HLOOKUP,
  text, dates, finance with PMT, NPV and IRR), each with a line of help
  (`GET /api/artifacts/sheet/functions`). An error carries why it shows and where it began: a cell
  that only passes on another's error says "It reads B4, which shows #REF!". The agent's edit
  result lists every error with its reason.
- **Looks.** Bold, italic, underline, strikethrough, colours, fills, borders, alignment, wrap,
  number formats (presets, or an Excel pattern such as `#,##0;[Red](#,##0)` or `d mmm yyyy`, kept
  as `n: "custom"` and `p`), dropdowns with a pill colour per option, checkboxes, people, dates,
  frozen rows and columns (`freeze`), hidden gridlines (`grid: false`), and conditional formats
  (`cf`: value tests, text, empty, errors, top and bottom, duplicates, colour scales, or a formula
  for the range's first cell; the first rule a cell meets wins). Rules and charts follow inserted
  and deleted rows and columns.
- **Charts** on the grid: column, bar, stacked, line, area, scatter, pie and donut, drawn as SVG
  from the cells (`GET /sheet/chart`), dragged to a cell.
- **Editing.** Sort by a column (the header stays), fill down and right (Ctrl+D, Ctrl+R), copy and
  paste that move a formula's references, and a filter by a column's values that only hides rows
  for the person who set it. While a formula is typed, the editor suggests functions and shows the
  help of the one the cursor is in.
- **Errors explained and fixed.** On an error cell, a strip under the formula bar says what it
  means and offers "How is this computed?" (`GET /sheet/explain?id&tab&cell`: the formula, the
  cells it reads with their labels and values, a range's count and total, the functions, its error)
  and "Ask Vertex to fix" (`POST /sheet/ask {fix: true, tab, range}`: the errors of the selection
  with why, and how to fix them at the cause without hiding them).
- **Walkthroughs.** The tool's `guide {id, stops: [{range, say}]}` shows the open sheet a card per
  stop that selects and lights its cells. The newest walkthrough rides on `GET /api/artifacts/sheet`
  (`guide: {seq, at, stops}`), kept in memory on the Host.
- **Import and download.** CSV, TSV, Excel (.xlsx) and public Google Sheets come in; an Excel file
  keeps its looks, number formats, widths, frozen panes, gridlines and list dropdowns.
  `GET /sheet/export?id&format=xlsx|csv&tab&version` downloads the workbook (xlsx.js writes it:
  formulas with their values, looks, widths, panes, gridlines, conditional formats and dropdowns;
  charts stay in Vertex) or one tab as CSV of what the cells show.
- The skill `artifact-sheet` (skills/artifact-sheet/SKILL.md) tells the agent how to lay out a
  sheet, keep inputs apart from formulas, format, chart, build dashboards and check errors.

Tests: `kinds/sheet.test.mjs`, `xlsx.test.mjs`, and `plugins/artifacts/tests/sheet-runtime.test.mjs`
(the editor in Chromium; `ARTIFACTS_SHOTS=<dir>` saves screenshots in light and dark).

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
