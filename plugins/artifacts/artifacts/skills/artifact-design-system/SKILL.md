---
name: artifact-design-system
description: How to build or extend a Vertex design system (the design_system tool) from code, brand material or a brief: the README as a brand book, tokens.json with every value and its usage across themes, type styles, components with previews, assets copied exactly, the cover, and the contrast check.
---
# Making a design system

A design system is a folder that every Vertex artifact can follow: Slides, Design, Data and Docs read its summary, and Design's live artboards load its CSS. You build it with the `design_system` tool. Built-in systems (`builtin-*`) are read-only: `create {name, from}` makes an editable copy.

```
README.md                      the brand book: rules people and agents follow
tokens.json                    every value, with its usage (tokens.css and manifest.json are made from it)
components/bundle.css          the component classes, written with var(--token)
components/<Name>/README.md    what it is for, variants, states, accessibility, an example
components/<Name>/preview.html every variant and state, rendered with the tokens
components/Cover/preview.html  the cover shown on the Overview
assets/<Group>/...             logos, pictures, icons, font files, copied from the source
```

## 1. Start from the source, and inventory it first

The source decides what the system contains. Before writing anything, list what the source actually has: colours, type, spacing, radii, shadows, components, logos, fonts, voice. Then build exactly that, and write the gaps down in the README under "Not defined yet" instead of filling them with guesses.

**From code.** Read the theme where values live: CSS custom properties, a Tailwind config, a theme or tokens file, SCSS variables, the component library's styles. Copy values exactly (no rounding, no "close enough" hex). Keep the code's token names when they are role-based; map them to roles in `summary` when they are not. Read the components the product actually uses (buttons, inputs, cards, navigation, tables, dialogs) and their variants and states. Copy font files and logos byte for byte with `write {id, path, base64}`: read the file from the project, encode it as base64, write it under `assets/`. Never redraw a logo or substitute a look-alike font.

**From brand material** (a brand guide PDF, a website, screenshots). Take the exact values the material states; when it only shows them, sample the colour from the image and say so in the usage note ("sampled from the website header"). Copy the logo files the person gives you. Record the voice: words the brand uses and avoids, casing, how it writes numbers and dates.

**From a brief.** Derive a small, coherent set: neutrals from near-white to near-black, one primary, at most two accents, status colours; one or two type families with a scale; a 4 or 8px spacing scale; two or three radii. Say in the README what each choice comes from.

## 2. tokens.json

Every token has a role-based name, an exact value and a `usage` note that says where it goes. Name colours by role so every kind finds them: `background`, `surface`, `text`, `text-muted`, `primary`, `on-primary`, `secondary`, `accent`, `muted`, `border`, plus `success`, `warning`, `danger`, `info` and their `on-` pairs when the source has them.

```json
{"name": "Fournil", "version": "1.0.0",
 "color": {"themes": [{"id": "light", "name": "Light"}, {"id": "dark", "name": "Dark"}],
  "tokens": [
   {"name": "background", "value": {"light": "#fbf8f3", "dark": "#1a1816"}, "usage": "Page background"},
   {"name": "text", "value": {"light": "#1b1b1b", "dark": "#f1ece4"}, "usage": "Body text and headings"},
   {"name": "primary", "value": {"light": "#1d6b4f", "dark": "#7fc8a9"}, "usage": "Main actions, links, focus ring"},
   {"name": "on-primary", "value": {"light": "#ffffff", "dark": "#0d2a1f"}, "usage": "Text and icons on primary"}]},
 "type": {"families": {"sans": "Inter, system-ui, sans-serif", "serif": "Georgia, serif"},
  "fonts": [{"family": "Fournil Serif", "file": "assets/Fonts/fournil-serif.woff2", "weight": 600, "style": "normal"}],
  "groups": [{"name": "Display", "family": "serif", "styles": [{"name": "Display L", "fontSize": 56, "lineHeight": 1.1, "fontWeight": 600, "letterSpacing": -0.01, "sample": "Fresh bread before seven", "usage": "One per page, the hero line"}]}]},
 "spacing": {"note": "4px base", "tokens": [{"name": "space-4", "value": 16, "usage": "Gap inside cards"}]},
 "radius": {"tokens": [{"name": "radius-m", "value": 8, "usage": "Buttons, inputs, cards"}]},
 "shadow": {"tokens": [{"name": "shadow-raised", "value": "0 2px 8px rgba(0,0,0,.12)", "usage": "Menus and popovers only"}]}}
```

- **Themes.** Give every colour a value in every theme the source has. A dark theme is designed, not inverted: surfaces get lighter as they rise, saturated colours are toned down, contrast is checked again. A high-contrast theme, when wanted, is a theme of its own added next to the others; do not re-tint the existing ones to get there.
- **Type.** A group per role (Display, Heading, Body, Label, Code) with styles that carry a real `sample` and a `usage`. Add `fonts` entries only for files you copied into `assets/`.
- **Scales.** Spacing, radius, size, border and shadow only as far as the source defines them.
- `summary` (optional) overrides what the kinds read when names cannot be guessed: `{colors: {background, text, primary, secondary, accent, muted}, fonts: {heading, body}, radius, notes}`.

## 3. README.md, the brand book

Write it for a designer or an agent who has never seen the brand and must make something on brand today. Imperative rules that name tokens, not adjectives. Sections, in this order:

1. **Name and one paragraph** on the look and the feeling it must leave (the first paragraph becomes the system's note).
2. **Principles:** three to five rules that decide close calls ("One accent per view", "Photography over illustration").
3. **Content fundamentals:** voice and tone, casing (sentence case or not), person (we or you), numbers, dates and currency, words to use and words to avoid, length of headlines and buttons.
4. **Visual foundations:**
   - Colour: which token for what, how much of each ("`background` and `text` carry 90 percent of any view; `accent` marks one focal point"), what never to combine.
   - Type: which group for what, the minimum sizes, how to pair the families.
   - Layout: grid, container width, spacing rhythm, alignment.
   - Imagery: photography style, cropping, illustration if any, what to avoid.
   - Iconography: which set, stroke width, sizes, when an icon carries a label.
   - Motion, if the source defines it.
5. **Components:** one line each with a link to its README.
6. **Do and do not:** short pairs, concrete.
7. **Not defined yet:** what the source did not settle.

## 4. Components

Each component has a `README.md` (front matter `group: Actions` or similar is optional) with: what it is for and when not to use it, variants, sizes, states (default, hover, focus, active, disabled, loading, error), accessibility (role, keyboard, labels, target size) and a short HTML example using the classes of `components/bundle.css`. Write `bundle.css` with `var(--token)` only, no literal colours, so themes work (`[data-theme="dark"]` switches them).

`preview.html` is a standalone page showing every variant and state side by side with labels. Inline the tokens in a `<style data-tokens>` element (Vertex refreshes it when the tokens change) and the component CSS in another `<style>`. Keep it static and readable at 960px wide. Start with the components the source really uses; five solid ones beat twenty thin ones.

## 5. The cover

`components/Cover/preview.html` is the system's cover on its Overview and in lists. Make it 960px wide and 240 to 360px tall: the system's name in its display face, blocks of its main colours in their real proportions, and one motif taken from the brand (a pattern, a shape from the logo, a texture), nothing generic. Use the tokens, not new values, and add an HTML comment saying how each element derives from them. Without this file Vertex draws a plain cover from the tokens.

## 6. Accessibility

- Text colours need 4.5:1 on every background and surface they sit on, in every theme; `on-x` needs 4.5:1 on `x`; primary, links and focus rings need 3:1 against the background.
- Status colours must stay distinguishable for colour-blind readers (pair them with icons or words, avoid red against green as the only difference) and each needs a readable `on-` colour.
- Define a focus ring and say in the README that it is never removed.

## 7. Avoid the generated look

Do not pad a system with invented tokens, a rainbow of accents, gradients nobody asked for, emoji icons, glass effects, or principles that could belong to any brand ("Simple. Modern. Clean."). Every rule must be specific enough that someone could break it.

## 8. Finish

1. `tokens {id, tokens}` with the whole tokens.json, then `write` the README, bundle.css, components and cover.
2. `check {id}` and fix everything it lists: contrast failures, tokens without usage, components without a preview, a missing cover, a thin README.
3. `use {artifact, id}` when the person wants an artifact to follow it.
4. Reply in two or three sentences: what the system covers, what came from the source, what is still undefined.
