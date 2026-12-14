---
name: artifact-whiteboard
description: Load before you make a whiteboard with the whiteboard tool or change one substantially (a brainstorm, flow, system map, timeline, plan, retro, comparison or sketch the person works on with you); it covers choosing the form that shows the idea, layout arithmetic, colour meaning, arrows, tables, drawings, embeds, pages, and how to work on a board the person is also editing.
---
# Whiteboards in Vertex

A whiteboard is a shared canvas: the person sees it as a card in the chat, opens it beside the chat and moves, writes, draws, votes and comments on it while you work. Treat it as a room you share, not a picture you hand over. Everything below is about two things: making a board whose shape explains the idea at a glance, and changing a board without trampling the person's work.

## 1. Choose the form before the items

Ask what shape the idea has, then pick the form that has that shape. The form does half the explaining.

| The idea is... | Use | Notes |
| --- | --- | --- |
| A set of ideas, options, feedback | Clusters of stickies inside sections (frames) | One section per theme; a short section title says the theme. |
| Steps that happen in order | A flow: blocks left to right joined by arrows | Decisions are `diamond`s with labelled arrows ("yes", "no"). |
| Parts of a system and how they talk | A map: blocks by layer (clients, services, data) | `cylinder` for stores, `document` for files, `cloud` for outside services, `pill` for start and end. |
| Things in time | A timeline: one axis line, events on it | Distance on the axis is time; see section 6. |
| A comparison of a few things on a few criteria | A table | Rows are the things, columns the criteria; fill cells to show good and bad. |
| Who does what, or where something sits on two scales | A matrix: four sections in a 2 by 2 grid | Label the axes with text items outside the grid. |
| A plan, a backlog, a retro | Columns (sections side by side) of stickies | "To do / Doing / Done", "Went well / To change / Actions". |
| A tree: goals, causes, an org | Blocks with `layout {as: 'tree'}` and arrows | Root on top; siblings share a row. |
| A screen, a gadget, a scene | A drawing (`image` with `svg`) or an `embed` | See sections 8 and 9. |

When two forms fit, prefer the one with fewer arrows. A board with one clear form beats a board that mixes three.

## 2. Workflow

1. **New board:** `create {title, items}`. Put a title text item at the top (size 40 to 56), then the content. Give your own short ids (`a1`, `db`, `s3`) to every item you will connect, then add the arrows in one `edit` with `connect` ops (arrows are not items you create directly).
2. **Existing board:** `read {id}` first, always. It gives the items with their boxes, the pages, the open comments and, when the person has the board open, what they look at (`person.view`, `person.selected`). Work near what they look at unless they asked otherwise.
3. **Claim, then edit:** before you add more than a couple of items, call `claim {id, x, y, w, h, text}` for the empty ground you will fill, or `claim {id, ids}` for the items you will change. The person sees a frame labelled with your text ("Adding the risks") and keeps their hands off it. Your next `edit` ends the claim; pass `more: true` on every edit but the last when you work in several steps.
4. **Label every version:** `edit {label: 'Grouped feedback by theme'}`. The person scrolls back through these labels in History.
5. **Answer in two or three sentences:** what you laid out, what you assumed, what you left out or want them to decide. Do not list the items; the board shows them.

## 3. Layout arithmetic

Coordinates are pixels, x to the right and y down. Plan on paper before you place anything.

- **Board size.** Aim for content about 1500 wide and 750 to 1000 tall for a first board: it fits a laptop screen when fitted, and words stay readable. Grow down or right, not both.
- **Three gaps, used consistently.** 24 between items in a group, 64 between groups, 144 between regions (sections, columns of a flow). Equal gaps read as "these belong together"; a larger gap reads as "new thought".
- **Default sizes.** Sticky 200 by 200, block 220 by 120, ellipse 200 by 130, diamond 200 by 140, text 260 by 48, section 640 by 420, table rows from its words, image 320 by 220, embed 420 by 320. Heights grow to fit the words when you leave `h` out, so give width and let height follow.
- **A row of n items** of width w with gap g spans `n*w + (n-1)*g`. Five stickies of 200 with gap 24: 1096. Centre a row under a title of width W by starting at `x = (W - span) / 2`.
- **A section around a group:** its box is the group's box plus 40 on each side and 48 on top for its title. Put items in a section with `in: '<section id>'` and the board places them inside; or compute their positions from the section's x and y.
- **Columns of a kanban or retro:** sections of width 280 to 320 at x = 0, 344, 688... (width + 64). Stickies inside at width 240, stacked 24 apart.
- **Leave x and y out** when position does not matter: the board places new items in rows below what is there. Use it for quick lists; place by hand when position carries meaning.
- **`layout {ids, as: grid|row|column|tree, gap}`** tidies items you already have. **`move {ids, dx, dy}`** shifts a group to make room; move the person's items only when you must, and say so.

## 4. Colour carries meaning

- Use at most four colours with a meaning each, and say the meaning once on the board (a small legend text, or the section titles: "Risks" in red, "Ideas" in yellow).
- One strong colour for the one thing to notice (the bottleneck, the decision, today). Everything else stays calm: yellow stickies, blue or gray blocks, gray sections.
- Same meaning, same colour, across the whole board. Do not colour by item kind or for variety.
- Palette names: yellow, orange, red, pink, purple, blue, teal, green, gray, white, black. `#rrggbb` is accepted when a brand or a status colour needs it; the text colour is picked for contrast.
- `hollow: true` gives a block an outline and no fill: use it for guesses, placeholders and things that do not exist yet. A dashed arrow (`dash: true`) does the same for links.

## 5. Arrows

- `connect {from, to, label, route, head, dash, fromSide, toSide}`. `from` and `to` are item ids (or a point "x,y"); arrows hold on to their items and follow them when someone moves them.
- `route: 'elbow'` (the default) draws right-angle legs and reads best in flows and system maps. `straight` suits radial maps. `curve` suits loose idea maps and feedback loops.
- Flows run one way: left to right or top to bottom. An arrow that goes back (a retry, a loop) goes around, with `fromSide`/`toSide` set so it does not cross the main line: from the bottom of the later step to the bottom of the earlier one.
- Label an arrow when the link is not obvious: the verb ("reads", "pays", "if approved"). Two or three words.
- `head: 'both'` for a two-way exchange, `none` for a plain association. Fewer arrows, clearer board: if every item joins every other, use a table instead.
- Leave at least 64 between items you connect, so the arrow and its label have room.

## 6. Timelines and roadmaps

- Draw the axis as a `line` (points `[[0, 0], [length, 0]]`) and put the scale on it as small text items: months, quarters, sprints.
- **Time is distance.** Choose pixels per unit (for example 120 per week) and place every event at `x = start + days * (120 / 7)`. Do not space events evenly when their dates are not even; the gaps are the information.
- Events above the line, durations as blocks spanning their start and end (width = duration times pixels per unit), lanes for teams or workstreams 160 apart vertically, each lane titled at its left.
- Mark today with one strong colour and a vertical line; milestones as `diamond`s on the axis.

## 7. Tables

- `{kind: 'table', rows: [[header...], [row...]], cols: [widths]}`. Row 0 is the header. Width per column: about 9 per letter of its longest word plus 24. Heights follow the words.
- `fills: {'2,3': 'green'}` colours cells ("row,col" from 0): a heat scale (green, yellow, red) or a highlight. Keep the fills to one meaning.
- Change a cell with `cell {item, row, col, text}`; `row` equal to the row count adds a row, `col` one past the last adds a column. The person edits cells directly too.

## 8. Drawings

- When an idea needs a picture (a device, a screen sketch, an icon set, a diagram no block can make), draw it: `{kind: 'image', svg: '<svg viewBox="0 0 400 240" ...>...</svg>', w: 400, h: 240, text: 'alt text'}`. Keep `w`/`h` in the viewBox's ratio.
- Plain shapes and paths only: scripts, event handlers, foreign content and outside links are removed. Use the palette's line colours for strokes, 2 to 3 wide, rounded joins; one or two fills; text inside the SVG large enough to read at the board's zoom (14 at the least).
- A drawing is one item the person cannot edit piece by piece. When they will want to move the parts, build it from blocks instead.
- `src: 'https://...'` shows a picture from the web; the person can also drop or paste pictures.

## 9. Embeds: a small working page on the board

- `{kind: 'embed', html, state, text: 'title'}` puts a tiny page on the board: a vote counter, a slider that recomputes an estimate, a checklist, a timer. Up to 16000 characters, inline script and style, no network.
- `vertexEmbed.load()` returns the saved state (or `state` until someone saves), `vertexEmbed.save(object)` keeps it on the board for everyone, `vertexEmbed.onLoad(fn)` runs when it changes.
- Make it small (one job), legible at 420 by 320, styled plainly with the palette. Use it when interaction teaches something a static item cannot; otherwise a sticky is better.

## 10. Pages

- A board has one or more pages. `page {action: 'add', page: 'plan', name: 'Plan'}` adds one with your own id (the result lists the pages), and an `add` op with `page: 'plan'` in the same edit fills it. Use pages for separate stages ("Discovery", "Design", "Plan") or alternatives, not to hide clutter.
- `read {id, page}` reads one page; `edit {page}` and `claim {page}` put your new items there. Items in a section stay on its page.

## 11. Being a good teammate on a shared board

- **Extend in place.** Add to what is there, in the person's style (their colours, their sizes). Never rebuild a board from scratch to add one idea, and never delete or rewrite the person's items unless they asked.
- **Make room, then add.** If the new part needs space, `move` your own items or a whole region aside and say so; do not stack items on top of theirs.
- **Claim first** (section 2) so the person sees where you are working; keep each claim to the ground you need.
- **Locked items** (`locked`) are off limits: leave them as they are and say what you would change.
- **Questions go on the board.** When you need a decision, add a short sticky ("Which region first?") near the place it affects, or answer a comment thread with `reply`; resolve threads you have dealt with.
- **Votes** are the person's: read them (`votes` on items) to see what the group prefers, and build on the winners.
- **Comments addressed to you** arrive with the item or point they are on: answer there, change the board when asked, and keep the reply to a sentence or two.

## 12. Before you answer

- Read your edit back (`read`) when you placed many items by hand: check nothing overlaps, arrows join the intended items, the title is on top.
- Count colours (four meanings at most) and look for a legend.
- Then answer in two or three sentences.
