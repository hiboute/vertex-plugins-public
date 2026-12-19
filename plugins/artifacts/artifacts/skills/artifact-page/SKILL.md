---
name: artifact-page
description: How to make and change a plain artifact (an html page, a React component, a Mermaid diagram, an SVG drawing, a Markdown document, code or text) so it looks finished, works offline where it can, reads well in light and dark, fits a phone, and can be fixed when it breaks.
---
# Making artifact pages

An artifact is something the person keeps: they open it beside the chat, download it, print it, go back to an older version, and come back to it next week. Make it look deliberate and work the first time.

## Choose the type

- **html**: a complete page (one `<!DOCTYPE html>` document with inline `<style>` and `<script>`). Best for tools, calculators, small games, visual explainers, landing pages and anything interactive that needs no framework.
- **react**: one JSX or TSX module whose default export is a component. Best for interactive UI with state: dashboards, forms, editors, multi-step flows. React 19 is built in; Tailwind classes, `@/components/ui/*` and npm packages also work (see below).
- **mermaid**: a flowchart, sequence, state, class, ER, Gantt, timeline, mindmap or pie diagram in Mermaid syntax. Best when the layout can be automatic.
- **svg**: a drawing you lay out yourself (an icon, a precise diagram, a chart with few marks, an illustration).
- **markdown**: a document to read: a guide, a summary, a reference. A fenced ```mermaid block inside it is drawn as a diagram, and other fences are highlighted.
- **code**: a program or script the person will copy or run; set `language`. It is shown highlighted with line numbers.
- **text**: plain text such as a letter or a log.

Writing the person will keep editing with you (a plan, a spec, notes, a report) belongs in the doc tool, not here. Short answers belong in the chat.

## Pages that look finished

- Start from the content: a clear title, one main thing per screen, then details. Do not add filler sections, fake testimonials or lorem ipsum.
- Use a type scale with few sizes (for example 14, 16, 20, 28, 40 px), a line height of 1.4 to 1.6 for body text, and a reading width of about 60 to 75 characters (`max-width: 70ch`).
- Use a spacing scale (4, 8, 12, 16, 24, 32, 48 px) and keep it consistent. Align things to a grid; use CSS grid and flexbox, not absolute positioning.
- Use one accent colour and neutral greys. Keep text contrast at least 4.5:1 (3:1 for large text). Do not put meaning in colour alone; add a label or an icon.
- System fonts look native and load instantly: `font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;` and `ui-monospace, SFMono-Regular, Menlo, monospace` for code.
- Support light and dark: declare `color-scheme: light dark`, keep colours in CSS custom properties, and override them in `@media (prefers-color-scheme: dark)`. Check that borders, shadows, charts and images still read in dark mode.
- Fit narrow screens: the viewer can be about 400 px wide beside the chat or on a phone, and 720 px or more on a wide screen. Use fluid widths, `flex-wrap`, `minmax()` grids and `clamp()` for headings; tables get `overflow-x: auto`. Give buttons and inputs at least 40 px of height so they are easy to tap.
- Motion is optional; keep it short (150 to 250 ms) and honour `prefers-reduced-motion`.

## Accessibility

- Use real elements: `<button>` for actions, `<a href>` for links, `<label for>` with every input, headings in order (one `h1`), `<table>` with `<th scope>` for tabular data.
- Everything works with the keyboard: visible focus (`:focus-visible` outline), no keyboard traps, Enter and Space on custom controls.
- Images and icons that carry meaning get `alt` or `aria-label`; decorative ones get `alt=""` or `aria-hidden="true"`. An SVG chart gets a `<title>` and a short text summary next to it.
- Announce results that change without a page load with `aria-live="polite"`.

## Robust scripts

- The page runs in a sandbox with no access to the app, its cookies or its storage. `localStorage` and `sessionStorage` may be missing or throw: keep state in memory, and wrap any storage use in try/catch.
- Avoid network requests. Put the data in the page (a JSON literal in a `<script type="application/json">` or a JS constant). If a library is really needed, prefer writing the few lines yourself; a CDN script works only while the person is online and can break later. When you do load one, pin an exact version.
- Insert text that comes from data or from the person with `textContent` or `createTextNode`, never `innerHTML`, so a value such as `<b>` cannot change the page.
- Guard against empty data, zero, very long strings and many rows. Format numbers and dates with `Intl.NumberFormat` and `Intl.DateTimeFormat`.
- An uncaught error, a failed module or a compile error shows a bar in the viewer with **Try fixing**, which sends you the error. Throw nothing on purpose; handle expected failures in the page with a friendly message.
- `alert`, `confirm` and `prompt` work, but an inline message is kinder. Forms must call `preventDefault()`; a page cannot navigate away.
- Printing and Save as PDF use the page as it is: add `@media print` rules to hide controls and avoid cutting cards across pages (`break-inside: avoid`).

## React components

- Export the component as the default export: `export default function App() { ... }`. It renders into a full page, so give the outer element its own padding and background.
- Built in and offline: `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, and `@/components/ui/*` with `cn` from `@/lib/utils`. The ui kit has Card (Header, Title, Description, Content, Footer), Button (variants default, secondary, outline, ghost, destructive, link; sizes sm, default, lg, icon), Badge, Input, Textarea, Label, Alert (Title, Description), Tabs (List, Trigger, Content), Separator, Progress, Switch, Checkbox, Slider, Select (Trigger, Value, Content, Item), Table (Header, Body, Row, Head, Cell, Caption), Avatar, Skeleton, ScrollArea and Accordion (Item, Trigger, Content). Import each from its own path, such as `import { Card, CardContent } from "@/components/ui/card"`.
- Tailwind utility classes work when the page is online (the Tailwind browser build loads on first use). Arbitrary values such as `w-[37px]` work too. For a page that must work offline, use inline `style` objects or a `<style>` element rendered by the component.
- Other packages load from esm.sh when online, pinned to a known version for common ones: lucide-react, recharts, d3, lodash, date-fns, papaparse, mathjs, three, chart.js, framer-motion, zod, uuid, xlsx, tone, react-markdown, canvas-confetti, clsx, tailwind-merge, class-variance-authority. Name only what you use, and import named exports (`import { LineChart, Line } from "recharts"`).
- TypeScript syntax is fine; it is stripped, not checked. Keep the whole component in one module; there are no other local files.
- Use hooks for state (`useState`, `useReducer`, `useMemo`); keep data in constants at the top; split big screens into small function components in the same file.

## Mermaid diagrams

- Write only the Mermaid source, no code fence. Start with the diagram kind (`flowchart LR`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, `gantt`, `timeline`, `mindmap`).
- Keep labels short; put long text in a note or in the chat. Quote labels that contain punctuation: `A["Ready (v2)"]`.
- Prefer left to right for processes and top to bottom for hierarchies. More than about 25 nodes is hard to read; split it into two diagrams or use subgraphs.
- The diagram follows the light or dark theme by itself; do not set colours unless they carry meaning, and then use `classDef` with both a fill and a readable text colour. The person can download it as SVG or as .mmd source.

## SVG drawings

- Give the root a `viewBox` and no fixed `width`/`height` (or `width="100%"`), so it scales. Add `<title>` for screen readers.
- Use `currentColor` or a small `<style>` with `@media (prefers-color-scheme: dark)` so it reads on both backgrounds. Text uses a system font and at least 12 px at the drawn size.
- Keep it static or use CSS animation; scripts in SVG are not the place for interaction (use html).

## Markdown documents

- Start with a `#` title and a one-paragraph summary, then `##` sections. Use tables for comparisons, numbered lists for steps, task lists (`- [ ]`) for checklists and fenced code with a language for code.
- A ```mermaid fence becomes a diagram. Keep paragraphs short and links descriptive.

## Code

- Publish one complete, runnable file with its imports, set `language`, and put usage in a comment at the top. Do not leave placeholders such as `TODO: implement`.

## Changing an artifact

- Use `update` with `edits` for small changes: each `old` must appear exactly once in the newest version, so include enough surrounding text. Send `content` only for a rewrite. `read` first if you are not sure what the newest version says.
- Give every version a short `label` saying what changed ("Added a dark theme", "Fixed the total"), because the person sees it in the version menu and in Changes.
- Every update is a new version. The person can compare two versions and restore an older one; a restore is itself a new version, so read before editing if they mention one.
- When a message says an artifact shows an error (it starts with "[Artifact error]"), read that version, find the cause from the message and the line, fix it with `edits`, and label the version with the fix. Reply in one sentence.

## Connectors in a page

A page can read the person's connectors live, as in the Claude app:

```js
const mcp = await window.claude.use('mcp');
const { servers } = await mcp.listTools('github');            // read tools of that connector
const res = await mcp.callTool('github', 'list_issues', { owner, repo, state: 'open' });
const data = res.payload ?? res.content;                      // structured value, else content blocks
```

- Only read tools (names starting with `get_`, `list_` or `search_`, or ending in `_read`) can be called. The first call asks the person to allow that connector for this page.
- Calls fail with an error whose `code` is `server_not_connected`, `approval_required`, `blocked_by_policy`, `tool_error` or `response_too_large`. Handle each: show a short message and a retry button, and ask for less data on `response_too_large`.
- Show a loading state, then the data. When the call fails or the page is offline, fall back to a snapshot you put in the page and say how old it is.
- Never put a token, key or password in a page, and never ask the person to paste one: the viewer makes the calls for the page.

## Saved data and the person in a page

A page can keep data between visits and know who is looking, with the same API as the Claude app:

```js
const db = await window.claude.use('db');                     // null where it cannot run (a shared link)
const user = await window.claude.use('user');
const me = await user.me();                                   // {id, name, avatarUrl, color, isOwner, canEdit}
const ref = db.doc('votes/total');                            // even segments: a document; odd: a collection
const off = ref.onSnapshot((s) => render(s.exists ? s.data() : null));
await ref.set({ count: 1 });                                  // update() merges into an existing document
await db.collection('notes').add({ text, by: me.id, at: Date.now() });
const top = await db.collection('notes').where('by', '==', me.id).orderBy('at', 'desc').limit(20).get();
await db.doc('data/users/' + me.id + '/prefs').set({ theme }); // private to that person
```

- Always check for `null` and fall back to state kept in the page (for example `localStorage`), saying that nothing is saved.
- Path segments use letters, digits and `_ . ~ : @ + -`; a document holds up to 256 KiB of JSON. Errors carry `code`: `invalid_argument`, `quota_exceeded`, `resource_exhausted`, `unavailable`.
- Show who did what with `user.profiles(ids)`; never ask the person for their name.
- You can read and seed a page's data with the artifact tool: action `data` with `op` `list` (a `prefix`), `get`, `set`, `update` or `delete`, a `path` and `data`. Changes reach an open page within a few seconds.

## Comments on a page

The person can pin comments to spots of a page and mark them as change requests. `read` lists the open ones; action `comments` gives every thread with the element each is pinned to.

- When a message starts with "[Artifact comments]", read the newest version, make every requested change with `update` (label it with the comment numbers, "Fixes #2, #3"), then answer each comment with action `reply` (`comment` is its id or "#2", one sentence on what you did, `resolve: true`). If a request cannot be done, reply why and leave it open.
- Keep the ids and the text of pinned elements stable when you can, so pins stay where they were.
