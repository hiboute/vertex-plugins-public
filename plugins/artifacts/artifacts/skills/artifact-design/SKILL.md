---
name: artifact-design
description: How to make and edit a Vertex Design (the design tool): choosing live HTML artboards or drawn ones, responsive pages versus fixed artboards, layout, type, colour, accessibility, tweaks, picture slots, prototype links, print, and following a design system without the usual generated-looking tropes.
---
# Making a Design

A Design is a canvas of pages, each holding artboards. The person sees it beside the chat, edits it live (moves, resizes, tweaks, drops pictures, edits code) and comments on it. You make it with the `design` tool. Read this whole guide before the first artboard of a new design, and again before a large change.

## 1. Before you draw anything

1. **Read what exists.** If the design already exists, `read {id}` first: the person may have moved, renamed or recoded things since your last turn. Never rebuild what you can edit.
2. **Read the design system.** When the design has one (the read result and the context say so), call `design_system get {id}` and read its `README.md` and the components you will use. Its rules beat your taste. With no design system, choose a restrained default (section 5) and say so in one sentence.
3. **Pin down the brief in your head:** who looks at this, on what device, to do what. One primary action per screen. If a fact is missing (a price, a date, an address, a name), do not invent it: write `[PRICE]`, `[DATE]`, `[CITY]` in the design and mention the placeholders in your reply.
4. **Plan the canvas.** One page per flow or per idea (for example "Landing", "Checkout", "Poster options"). Side by side variants go on the same page, named for what differs ("Dense", "Airy"), not "Option 1".

## 2. Live or drawn: pick the artboard

| Make | Artboard | Why |
| --- | --- | --- |
| Web page, landing page, docs page, email | live, `responsive: true`, w 1440 | real layout that reflows; Play shows it at desktop, tablet and phone widths |
| App screen, dialog, dashboard, settings | live, fixed (phone 390x844, tablet 834x1194, desktop 1440x1024) | real controls the person can click, type in and scroll |
| Clickable prototype | several live artboards linked with `#artboard-<name>` | Play follows the links |
| Poster, flyer, social post, cover, diagram | drawn layers (or live, fixed size) | vector output that prints sharp |
| Printed page (A4 794x1123, US Letter 816x1056) | fixed artboard at the paper size | the PDF button prints one sheet per artboard at exactly that size |

A live artboard is `{name, w, h, html, responsive, props}`. A drawn one is `{name, preset or w/h, fill, layers}`. An artboard is one or the other: `add_layers` is refused on a live artboard, `edit_html` on a drawn one.

**Responsive pages** lay out at any width. `w` is only their width on the canvas; make `h` the real height of the content at that width (over-tall beats clipped: the person must see the whole page). **Fixed artboards** are an exact size: design for that size and make the content fit it, no scrollbars, nothing cut at the edge.

## 3. Writing a live artboard

Write one complete, self-contained HTML document or fragment with its own `<style>`. It runs in a sandboxed frame with no access to the person's data.

- **Layout with CSS grid and flex.** For pages: a centred container (`max-width: 1200px; margin-inline: auto; padding-inline: clamp(16px, 5vw, 64px)`), grids that reflow on their own (`grid-template-columns: repeat(auto-fit, minmax(260px, 1fr))`), type that scales (`font-size: clamp(2.25rem, 5vw, 4rem)`). Add a media query only for what auto-fit cannot do (a menu that collapses, a split hero that stacks).
- **For fixed screens** size the root to the artboard (`width: 390px; min-height: 844px; box-sizing: border-box`) and lay out inside it.
- **Real elements:** `<button>` for actions, `<a href>` for navigation, `<label>` tied to every input, `<h1>` to `<h3>` in order, `alt` on images, `lang` on `<html>`. Visible focus (`:focus-visible { outline: 2px solid var(--ds-primary); outline-offset: 2px }`).
- **No device chrome.** Do not draw fake status bars, notches, browser bars or home indicators: the artboard is the screen.
- **No network you do not need.** Do not load scripts from the internet. System font stacks or the design system's fonts; pictures come from picture slots (below) or the person.
- **Small scripts are fine** for tabs, menus, form validation and toggles. Keep state in the page; nothing persists.

### Tweaks (props)

Tweaks are levers the person changes in the inspector without asking you: give 2 to 6 that matter for this design (the accent colour, a layout variant, density, the headline, showing a section). Declare them in `props` and wire them in the HTML:

```html
<style>
  .cta { background: var(--accent, #1d6b4f); }
  .hero { gap: var(--gap, 32px); }
  [data-layout="stacked"] .hero { grid-template-columns: 1fr; }
  [data-promo="off"] .promo { display: none; }
</style>
<h1 data-prop="headline">Fresh bread before seven</h1>
```

```json
[{"key": "accent", "label": "Accent", "type": "color", "value": "#1d6b4f"},
 {"key": "gap", "label": "Gap", "type": "number", "value": 32, "min": 8, "max": 64, "step": 4, "unit": "px"},
 {"key": "layout", "label": "Hero layout", "type": "select", "options": ["split", "stacked"], "value": "split"},
 {"key": "promo", "label": "Promo band", "type": "boolean", "value": true},
 {"key": "headline", "label": "Headline", "type": "text", "value": "Fresh bread before seven"}]
```

color and number become `var(--key)` (numbers with their unit); select and boolean become `data-key="value"` (booleans `on` or `off`) on `<html>`; text replaces the content of every `[data-prop=key]`. Always give the CSS variable a fallback. When you change the HTML, keep the tweaks wired; remove a tweak whose hook you removed.

### Picture slots

Where a real photo, logo or screenshot belongs, put a box the person fills: `<div class="photo" data-picture-slot="hero">Bakery front, morning light</div>`. The text says what picture goes there; it is hidden once a picture is dropped. Give the box its size and radius in CSS; the picture covers it (`data-fit="contain"` for logos). Never fake a photo with a gradient, an emoji or a stock description; never use a random image URL.

### Prototype links

`<a href="#artboard-Sign up">` (an artboard's name or id) moves to that artboard in Play and selects it on the canvas. Link every primary action of a flow, and give each screen a way back. Show states that matter (empty, loading, error, success) as their own artboards or as a tweak, not as a paragraph explaining them.

## 4. Drawn artboards

Layers draw in order (later ones on top), positions in pixels from the artboard's top left. Use groups for things that move together, name layers for what they are ("Title", "Price tag"), and keep text as text layers (never baked into images). Posters and flyers: one dominant line readable from across a room, then at most two levels below it; margins of at least 40px (on A4 about 48px); at least 12pt (16px) for body text that is printed. Social posts: the message must read at thumbnail size; keep text out of the outer 6 percent where apps crop.

## 5. Visual craft

**Hierarchy.** Decide the one thing the eye lands on first, then the second. Make the difference obvious through size, weight and space, not through more colours. If everything is bold, nothing is.

**Layout.** Use a spacing scale (4, 8, 12, 16, 24, 32, 48, 64, 96) and stick to it. Align to a few strong edges; left-aligned text reads better than centred text beyond two lines. Group related things by proximity, separate sections with space before reaching for lines or boxes. Body text lines of 45 to 75 characters (`max-width: 65ch`).

**Type.** One family, or two that contrast clearly (a serif for display with a sans for text). With no design system and no brief pulling elsewhere, use a neutral sans such as Inter (or the system stack) and, if a display face helps, Space Grotesk or a serif. A clear scale (for example 14, 16, 20, 28, 40, 56); web body text at least 16px, small print at least 13px. Line height about 1.5 for text and 1.1 to 1.2 for large headings; tighten tracking slightly on large headings, open it on small capitals. Sentence case for headings and buttons.

**Colour.** Neutrals carry the page; one primary colour for actions; at most two accents for emphasis. Text needs 4.5:1 contrast with its background (3:1 for text from 24px, or 19px bold, and for control borders and icons). Never mark status by colour alone: add an icon or a word. Check dark backgrounds as carefully as light ones.

**Accessibility.** Targets at least 44 by 44px. Inputs with visible labels, not placeholders acting as labels. Error messages say what to do. Respect `prefers-reduced-motion` for any animation.

**Content.** Write the real copy for this brief: specific, short, in the voice of the brand. Every number, name, review or logo you could not know is a `[PLACEHOLDER]`, not an invention.

### Avoid the generated look

These patterns make a design look machine-made. Do not use them unless the brief or the design system asks for them:

- purple to blue gradients, gradient text, glowing blobs and glass panels as decoration;
- a hero, then three identical cards with an icon each, then a testimonial carousel, then a pricing table, by default;
- emoji used as icons or bullets; icons on every heading;
- invented logos in a "Trusted by" strip, invented testimonials, invented statistics ("10x faster", "99.9% uptime");
- filler copy ("Unlock the power of", "Seamless", "Elevate your workflow", lorem ipsum);
- everything centred, everything in a rounded card with a shadow, every corner the same large radius;
- decorative noise that carries no information: random dots, abstract 3D shapes, fake charts.

Prefer one strong idea carried through: a distinctive type pairing, a real photograph slot, a confident colour, a grid with tension.

## 6. Following a design system

In every live artboard the system is already loaded: `var(--ds-background)`, `--ds-text`, `--ds-primary`, `--ds-secondary`, `--ds-accent`, `--ds-muted`, `--ds-radius`, `--ds-font-heading`, `--ds-font-body`, plus every token of its `tokens.css` under its own name (for example `var(--surface)`, `var(--space-4)`) and the classes of its `components/bundle.css`. Use them instead of literal values, so the design follows when the system changes. Read a component's README before you use it, use its class names and variants as documented, and do not restyle it locally. If the system lacks something you need, build it from its tokens and say in your reply that the system could gain that component. For drawn artboards, use the system's colours and fonts in layer fills and fonts.

## 7. Editing

- Small change: `edit_html {frame, edits: [{old, new}]}` where each `old` is copied exactly from your last read and found once (quote more context if it is not unique). Several edits run in order in one call.
- Rewrite or new tweaks: `update_frame {frame, html, props}`.
- Keep ids, names and tweaks stable so the person's comments and choices stay attached.
- Answer comments with `reply {id, comment, text, resolve}` once you have made the change.
- Every edit is a version the person can go back to; give a short `label` to big ones.

## 8. Before you say it is done

- `read` the design back and look at what you made, artboard by artboard.
- Every artboard has a clear name, one focal point and no clipped content; pages are tall enough.
- Text contrast and target sizes pass; labels, headings and alt texts are present.
- Tweaks are wired, picture slots say what goes in them, prototype links reach real artboards.
- Placeholders are marked and listed in your reply. Your reply is a sentence or two about what you made and what to look at, never the HTML.
