---
name: artifact-slides
description: How to design a Vertex Slides deck with the slides tool, in a theme or drawn by an uploaded design system (HTML slides with its classes, fonts, logo and backgrounds), from the story and the outline to layouts, type sizes, colour, contrast, the vertical space on a slide, charts, speaker notes, click steps and the checks, so a deck reads clearly on a projector and downloads cleanly as PowerPoint or PDF.
---
# Designing a Vertex Slides deck

A deck is a sequence of arguments the audience reads in a few seconds each while someone talks. Design for the back row of a room: large type, one idea at a time, nothing on a slide that the speaker will not talk about. These rules are for the `slides` tool; follow them when you make a deck and when you change one substantially.

## 1. Before any slide: the story

1. Find out who the deck is for and what they should do or believe at the end. If the person did not say, make a sensible guess and state it in one line of your reply; do not stop to ask unless the purpose is truly unclear.
2. Write the outline as a list of slide titles first, in your head or in your reply. Each title is a full sentence that states the point of the slide ("Output beat the forecast every quarter"), not a topic label ("Output"). Read the titles alone, in order: they must tell the whole story. If they do not, fix the outline before writing any slide.
3. Typical shape: a cover, one slide that sets up the problem or the question, the arguments (one per slide), a slide that says what to do next, a closing slide. A 10 minute talk is about 8 to 12 slides; a status update 5 to 8.
4. Use only what the person gave you or what you know to be true. Never invent figures, quotes, names or sources to fill a layout. If a number is missing, say so in the reply or leave a clearly marked placeholder such as "[figure from finance]".

## 2. One idea per slide

- A slide makes one point. Its title says the point; everything else on the slide supports it.
- When a slide needs more than about 6 bullet lines, two charts, or a paragraph, split it into two slides.
- Bullets are a last resort, not a default. Prefer the form that shows the shape of the idea:
  - three to four parallel ideas: a row of cards (`###` headings, 2 to 4 of them);
  - two to four key numbers: big numbers (`- **41%** caption` lines);
  - a trend, a comparison, a share: a chart;
  - a before and after, a pro and con: two columns (a `||` line between them);
  - a voice from a customer or an expert: a quote (`> ...` then `-- who said it`);
  - a change of topic in a long deck: a section slide (`<!-- layout: section -->`, a title and a short subtitle).
- Bullets, when used: 3 to 5 per slide, one line each, no full stops at the end of fragments, parallel grammar, no nested levels.
- Cut filler: no "Agenda" slide for a deck under 10 slides, no "Questions?" slide unless asked, no slide that repeats the previous one.

## 3. The slide space and the type scale

The slide is 1600 x 900 units (16:9) or 1200 x 900 (4:3, only when the person asks for it or the room needs it). One unit is about 0.6 pt in PowerPoint; a size of 20 on the slide is 24 px on a 1920 px screen, the smallest anything should be.

Keep four or five sizes in a deck and reuse them; the layouts already do:

| Use | Size | Notes |
|---|---|---|
| Cover title | 96 | one or two lines |
| Section title | 80 | |
| Slide title | 60 (52 over a chart or image) | one line, two at most; the tool sets a long title smaller, down to 45 |
| Big numbers | 112 to 160 | the tool fits them to their column |
| Body, bullets, cards | 28 to 36 | never under 24 for text the audience must read |
| Captions, sources, labels | 24 to 30 | never under 20 |

- A slide title stays in the same place on every content slide, so the eye knows where to look. Do not move titles by hand unless a slide needs it.
- Left align body text. Centre only cover and closing slides and short statements.
- Bold is for the one phrase that matters on a slide, not for whole lines.

## 4. Vertical space budget

The usable height is about 760 of the 900 units: margins of about 70 at the top and bottom, 100 at the sides (75 in 4:3). On a content slide the title takes about 130 of that and the gap under it about 30, which leaves about 600 for the body. Budget before writing:

- body at 36: about 9 lines of text including the gaps between bullets, so 5 or 6 bullets of one line each;
- body at 28: about 12 lines;
- a chart: the whole body area; one short line of text at most beside it, or none;
- a table: at 28, about 10 rows including the header; more rows go on a second slide or into a chart.

Text that does not fit is never fixed by making it smaller than 24; cut words or split the slide. The tool's `checks` (after create, read and edit) name every box whose text overflows: fix each one before you tell the person the deck is ready.

## 5. Colour, backgrounds and contrast

- Pick a theme that suits the subject: `paper` (warm paper, serif headings) for stories and reports, `slate` (cool grey, grotesk) for business and data, `midnight` (dark, amber accent) for talks in dark rooms, `studio` (rounded, violet) for product and design, `light` or `dark` when nothing else fits; `warm`, `ocean`, `forest`, `mono` exist too. When the deck has a design system, the theme does not apply: write the slides in HTML (section 12).
- One accent colour, used for one thing per slide: the key number, the series that matters, the bar that carries the point. Everything else stays in the text colour or muted.
- Rhythm with backgrounds: `<!-- bg: invert -->` (dark on a light theme, light on a dark one) for the cover, section slides and the closing slide; `<!-- bg: accent -->` for at most one or two statement slides (a quote, a single big claim); `<!-- bg: muted -->` to set apart an appendix or a reference table. Most slides keep the theme background.
- Contrast: body text needs 4.5:1 against its background, text of 44 and up 3:1. Slide backgrounds pick readable text colours for you; if you set colours by hand (style color or fill), the checks report weak contrast.
- Avoid decoration that carries no meaning: no gradients, no emoji, no clip art, no drop shadows, no coloured borders on one side of a card, no stock photo that only illustrates a word.

## 6. Layout rhythm

- Alternate forms so the deck does not read as a wall of bullets: a cover, a cards slide, a chart, big numbers, a quote, two columns. Three bullet slides in a row is a sign to rethink one of them.
- Align to the layout's grid: elements in a row share their top edge and width; gaps between them are equal. When you add elements by hand, keep 100 units from the sides and use multiples of 20 for positions.
- White space is part of the design. Do not fill a half empty slide with more text; make the one thing on it larger instead.
- Images fill their box or a clear half of the slide; never a small picture floating in a corner. Give every image an alt text that says what it shows.

## 7. Charts and tables

- A chart answers one question, stated by the slide title. Put the chart in a fenced block: `chart` with JSON `{"kind": "bar|line|area|pie", "title": "...", "labels": [...], "series": [{"name": "...", "values": [...]}], "unit": "%"}`.
- Choose the form by the question: change over time, line (or area for a total); comparison between items, bar (sort the bars unless the order means something); part of a whole with at most 5 parts, pie (shown as a ring with percentages); anything else, a table or big numbers.
- One or two series is best; more than four is unreadable on a slide. Name series and give the unit (`"unit": "%"`, `"€"`, `"m"`); the chart formats values (1.2k, 3.4M).
- The chart title states what is measured and the unit ("Output per quarter (MWh)"); the slide title states the conclusion.
- Real data only. Round numbers to what matters (two significant digits for most audiences).
- Tables: at most 5 columns and about 8 rows on a slide, a header row (`|---|` after the first row), numbers right where they belong and in the same units. A table of more than a dozen numbers usually wants to be a chart.

## 8. Speaker notes

- Write notes (`Notes: ...` at the end of a slide) when the person will present the deck: what to say, the number to stress, the question to expect. Two to four sentences per slide.
- Write a full script, word for word, only when the person asks for one.
- Notes are the place for detail and sources that would crowd the slide.
- The person sees the notes under the slide in the editor, with N while presenting, and in the presenter view (notes, next slide, time); they are exported into the PowerPoint notes pages.

## 9. Motion: click steps and transitions

- `<!-- build -->` shows a slide one step per click when presenting: each element, each list line, each card with its contents, each big number with its caption. Use it where the speaker reveals an argument point by point, typically on 1 to 3 slides of a deck, not on every slide.
- `<!-- transition: fade -->` for a calm change, `<!-- transition: push -->` for moving to the next part of a sequence. Keep one transition style in a deck; leave most slides without one.
- Never rely on motion to make a slide understandable: the PDF shows every slide complete.

## 10. Making and changing a deck with the tool

- Create the whole deck in one `create` call with the full Markdown. Pick the theme and, only when asked, `size: "4:3"`.
- Read the `checks` in the result. Fix every one with `edit` (`replace_slide` with new Markdown is usually simplest), then read the checks again.
- Targeted changes stay targeted: when the person asks to change one slide, change that slide (`replace_slide`, `set_element`, `style_slide`, `set_notes`) and leave the rest as it is. Do not rewrite a deck the person has edited by hand unless they ask for it.
- `style_slide {slide, bg, transition, build}` changes a slide's background, transition and steps without touching its content; `set_theme` and `set_size` change the whole deck.
- Comments on a slide arrive with the slide id and sometimes an element id: answer with `reply` and make the change they ask for.
- When you are done, say in one or two lines what the deck contains and what you assumed. The person can present it from the editor and download it as PowerPoint or PDF from Download.

## 11. A quick review before you hand it over

1. Read the titles in order: is the story complete and does each title state a point?
2. Does each slide carry one idea, in the form that suits it?
3. Are the checks empty: nothing overflowing, nothing under 20, contrast fine?
4. Is the accent used for one thing per slide, and do backgrounds follow a rhythm (cover and close inverted, at most one or two accent slides)?
5. Are all numbers, names and quotes from the person or from verified sources?
6. Do notes exist where the person will present?
7. In a design system deck: is every slide drawn with the system's classes, the frame set once, and are the checks empty?

## 12. Decks in a design system: HTML slides

When the deck has a design system (`slides read` shows `designSystem`, or the person picked one), its slides are HTML drawn by the system itself, not Markdown: its CSS, fonts, logo, backgrounds and components then look exactly as the system designed them, on screen, when presenting and in the PowerPoint and PDF downloads.

1. Read the system: `design_system read <id> README.md` (its rules, voice and slide order), then `slides read`: `designSystem.html` lists its canvas (the size of a slide in px), its components with their HTML examples, and its pictures (logo, backgrounds, imagery). Open a component's `README.md` or `components/bundle.css` when you need a class the examples do not show.
2. Set the frame once with `set_frame {frame}`: the HTML every slide shares, such as the system's stage or ground and its footer with the logo. Put `{{slide}}` where each slide goes; `{{nn}}`, `{{n}}`, `{{count}}` and `{{title}}` are filled in (`{{nn}} / {{count}}` is a slide counter).
3. Add the slides with `insert_slide {html}` (several `<section>`s at once is fine) or change one with `replace_slide {slide, html}`. Each slide is one `<section>` with the system's slide class; inside it, copy the system's markup (eyebrow, title, cards, panels, tables, closing slide) and replace only the words. The slide on show gets the classes `active current` for you.
4. Name the system's files as `ds:<path>`, for example `<img src="ds:assets/Logos/logo.svg" alt="Logo">` or `style="background-image:url(ds:assets/Backgrounds/ground.png)"`; never invent a path that the file list does not have.
5. Write CSS only for what the system lacks, once, with `set_css {css}`; never restyle what it already draws. No `<script>`: slides are static, and the system's JavaScript does not run.
6. Speaker notes go in an `<aside>` as the last child of the `<section>`.
7. Keep every word as text in an element, so the PowerPoint download gives editable text boxes: never words inside a picture, an SVG or CSS `content`, and one element for each block of text (a title, a line, a card's sentence).
8. Read the checks after each edit: a missing file, too many words, text that runs past the slide or is cut off in its box (measured in the editor). Fix them with `replace_slide`.

Keep to the rest of this guide for the story, one idea a slide, titles that state a point and the notes; the system decides colours, type and spacing.
