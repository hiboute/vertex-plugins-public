/**
 * artifacts/kinds/slides.js: Slides, as Claude's Slides. A deck is an artifact of type `slides`
 * whose versions are JSON:
 *
 *   {format: 'vx-slides', v: 1, size?: '4:3', theme: {name, bg, fg, accent, font, heading?}, system?: {design system summary},
 *    slides: [{id, layout, notes, bg?, transition?, build?, elements: [{id, kind: text|image|shape|chart|video|table, role?, x, y, w, h,
 *              text?, style: {size, bold, italic, color, align, fill, shape, list, header}, src?, alt?, chart?, rows?}]}]}
 *
 * Elements sit in a 1600 x 900 space (16:9), or 1200 x 900 when `size` is '4:3' (deckW). A slide's
 * `bg` is invert, accent, muted or a #hex (unset: the deck's background); its text and accents follow
 * it (slideLook). `transition` (fade or push) plays when Present moves onto the slide; `build` shows
 * its elements one click at a time (list lines one by one). Text is the inline HTML subset of Docs
 * (cleanInline), lines split by <br>; a chart is the JSON of a Docs chart, drawn at slide scale by
 * slideChartSvg; a video is an https link to an mp4 or webm file, or a YouTube or Vimeo page; a table
 * is rows of inline HTML cells. A deck may have no slides (a new one starts empty). `system` is a copy
 * of the deck's design system (workspace.js designSystemOf), refreshed on every edit: its colours,
 * fonts and radius override the theme when the deck and its page are drawn. The person edits the deck
 * live (web: slides.client.js; iPhone, iPad and Mac: SlidesEditorView.swift); the agent writes and
 * reads it as Markdown, one slide between `---` lines, with the `slides` tool, and gets `checks`
 * (text that overflows its box, small text, low contrast) after each read and edit.
 *
 *   GET  /api/artifacts/slides?id=&stamp=   {deck, stamp, artifact, comments, charts, templates, themes} (or {same: true})
 *   GET  /api/artifacts/slides/export?id=&format=pptx|pdf&version=   the deck as a PowerPoint or PDF file (slides-export.js; POST adds HTML slides' shapes or pictures)
 *   POST /api/artifacts/slides/create       {title?, projectId?, markdown?, theme?, size?}
 *   POST /api/artifacts/slides/ops          {id, ops, title?}: the person's live edits
 *   POST /api/artifacts/slides/restore      {id, version}
 *   POST /api/artifacts/slides/comment      {id, action: add|reply|resolve|reopen|delete, slide?, element?, ...}; @Vertex asks the agent
 *   POST /api/artifacts/slides/ask          {id, text, slide?, element?}
 */
import { randomBytes } from 'node:crypto';
import { cleanChart, cleanInline, inlineMd, MENTION, mdInline, safeHref, textOf } from '../docs.js';
import { chartSvg as slideChartSvg } from './slides-chart.js';
import { cleanShapes, deckPdf, deckPptx, fetchImage } from './slides-export.js';
import { CANVAS, cleanCss, cleanFrame, cleanSlideHtml, dsPaths, framed, htmlChecks, htmlText, resolveDs, shown, splitSections } from './slides-html.js';

export const TYPE = 'slides';
export const TOOL = 'slides';
export const FORMAT = 'vx-slides';
export const W = 1600;
export const H = 900;
export const SIZES = {'16:9': 1600, '4:3': 1200};
/** The width of a deck's slides in its coordinate space: 1600 (16:9) or 1200 (4:3); the height is always 900. */
export const deckW = (deck) => (deck?.size === '4:3' ? 1200 : 1600);
export const LAYOUTS = ['title', 'title_body', 'two_column', 'section', 'image', 'chart', 'quote', 'stats', 'cards', 'blank'];
export const BACKGROUNDS = ['default', 'invert', 'accent', 'muted'];
export const TRANSITIONS = ['none', 'fade', 'push'];
export const ROLES = ['title', 'subtitle', 'body', 'body2', 'quote', 'stat', 'caption', 'card', 'cardtext'];
export const KINDS = ['text', 'image', 'shape', 'chart', 'video', 'table'];
export const SHAPES = ['rect', 'round', 'ellipse', 'line', 'arrow'];
const MAX_SLIDES = 300;
const MAX_ELEMENTS = 60;
const MAX_ROWS = 30;
const MAX_COLS = 12;
const AGENT_NAME = 'Vertex';

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const newId = (p = 's') => p + randomBytes(5).toString('hex');
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const HEX = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
const color = (v) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : undefined);

// ------------------------------------------------------------------------ themes

export const FONTS = {sans: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif', serif: 'ui-serif,Georgia,"Times New Roman",serif', mono: 'ui-monospace,SFMono-Regular,Menlo,monospace',
  grotesk: '"Helvetica Neue",Helvetica,Arial,-apple-system,"Segoe UI",sans-serif', rounded: 'ui-rounded,"SF Pro Rounded","Nunito","Segoe UI",-apple-system,sans-serif'};
/** Built-in themes: a background, a text colour, an accent, a body font and (optional) a heading font. */
export const THEMES = {
  light: {name: 'light', bg: '#ffffff', fg: '#1f1f1f', accent: '#2a62d1', font: 'sans'},
  dark: {name: 'dark', bg: '#16181d', fg: '#f2f2f2', accent: '#7aa7ff', font: 'sans'},
  warm: {name: 'warm', bg: '#f7f1e6', fg: '#3b2f25', accent: '#c2521b', font: 'serif'},
  ocean: {name: 'ocean', bg: '#0e2a3d', fg: '#eaf4fb', accent: '#3fc1c9', font: 'sans'},
  forest: {name: 'forest', bg: '#eef3ea', fg: '#1f3326', accent: '#2f7d4f', font: 'sans'},
  mono: {name: 'mono', bg: '#fafafa', fg: '#111111', accent: '#e4572e', font: 'mono'},
  paper: {name: 'paper', bg: '#f6f3ee', fg: '#1d1b18', accent: '#b4442c', font: 'sans', heading: 'serif'},
  slate: {name: 'slate', bg: '#f3f5f7', fg: '#16202a', accent: '#0f766e', font: 'grotesk'},
  midnight: {name: 'midnight', bg: '#10141f', fg: '#eef1f6', accent: '#f2b84b', font: 'grotesk'},
  studio: {name: 'studio', bg: '#fbfaf7', fg: '#1a1a2e', accent: '#6d4aff', font: 'rounded', heading: 'grotesk'},
};

/** A theme: a built-in one by name, or colours of its own (unknown values fall back to light's). */
export function cleanTheme(input) {
  if (typeof input === 'string') return {...(THEMES[input] ?? THEMES.light)};
  const t = input && typeof input === 'object' ? input : {};
  const base = THEMES[t.name] ?? THEMES.light;
  const out = {name: THEMES[t.name] ? t.name : 'custom', bg: color(t.bg) ?? base.bg, fg: color(t.fg) ?? base.fg, accent: color(t.accent) ?? base.accent, font: FONTS[t.font] ? t.font : base.font};
  const heading = FONTS[t.heading] ? t.heading : t.heading === undefined ? base.heading : undefined;
  if (heading && heading !== out.font) out.heading = heading;
  return out;
}

// ------------------------------------------------------------------------ colours

const rgbOf = (hex) => { let v = String(hex).slice(1); if (v.length === 3) v = v.split('').map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) || 0); };
const hexOf = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
/** a mixed toward b by t (0 to 1), as #rrggbb. */
export const mix = (a, b, t) => { const x = rgbOf(a), y = rgbOf(b); return hexOf(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = (hex) => { const c = rgbOf(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
/** The WCAG contrast ratio of two #hex colours (1 to 21). */
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Near white or near black, whichever reads better on bg. */
export const inkOn = (bg) => (contrast(bg, '#ffffff') >= contrast(bg, '#161616') ? '#ffffff' : '#161616');

// ---------------------------------------------------------------- design systems

const FONT_NAME = /^[A-Za-z0-9 ,'"._-]{1,120}$/;
/** A design system summary (workspace.js), cleaned; null when there is none. */
export function cleanSystem(input) {
  if (!input || typeof input !== 'object') return null;
  const c = input.colors && typeof input.colors === 'object' ? input.colors : {};
  const f = input.fonts && typeof input.fonts === 'object' ? input.fonts : {};
  const font = (v) => (typeof v === 'string' && FONT_NAME.test(v.trim()) ? v.trim().replace(/"/g, "'") : '');
  const id = String(input.id ?? '');
  return {
    id: /^[A-Za-z0-9_.-]{1,80}$/.test(id) ? id : 'system',
    name: oneLine(input.name, 80) || 'Design system',
    colors: {background: color(c.background) ?? '#ffffff', text: color(c.text) ?? '#1f1f1f', primary: color(c.primary) ?? color(c.text) ?? '#1f1f1f',
      secondary: color(c.secondary) ?? '#6b6b6b', accent: color(c.accent) ?? '#2a62d1', muted: color(c.muted) ?? '#f3f3f3'},
    fonts: {heading: font(f.heading), body: font(f.body)},
    radius: num(input.radius, 0, 64, 8),
  };
}

/**
 * How a deck looks: its theme, or its design system's colours, fonts and radius over the theme.
 * {bg, fg, accent, primary, muted, soft (#hex), body, heading (CSS font families), font, headingFont (FONTS keys,
 * for the exports), radius (in the slide space), system}
 */
export function deckLook(theme, system) {
  const t = cleanTheme(theme ?? 'light');
  const s = cleanSystem(system);
  // Single quotes only: the families go into style attributes.
  const q = (v) => v.replace(/"/g, "'");
  if (!s) return {bg: t.bg, fg: t.fg, accent: t.accent, primary: t.fg, muted: mix(t.bg, t.fg, 0.07), soft: mix(t.fg, t.bg, 0.32), body: q(FONTS[t.font]), heading: q(FONTS[t.heading ?? t.font]),
    font: t.font, headingFont: t.heading ?? t.font, radius: 24, system: null};
  const fam = (name) => q(name ? name + ',' + FONTS.sans : FONTS.sans);
  const kind = (name) => (/mono|courier|menlo/i.test(name) ? 'mono' : /serif|georgia|times|garamond|playfair|merriweather|lora/i.test(name) && !/sans/i.test(name) ? 'serif' : 'sans');
  return {bg: s.colors.background, fg: s.colors.text, accent: s.colors.accent, primary: s.colors.primary, muted: s.colors.muted, soft: mix(s.colors.text, s.colors.background, 0.32),
    body: fam(s.fonts.body), heading: fam(s.fonts.heading || s.fonts.body), font: kind(s.fonts.body), headingFont: kind(s.fonts.heading || s.fonts.body), radius: s.radius * 2, system: s.name};
}

/**
 * How one slide looks: the deck's look, or its own background (invert, accent, muted, #hex) with
 * text, accent and card colours that read on it.
 */
export function slideLook(look, slide) {
  const bg = slide?.bg;
  if (!bg || bg === 'default') return look;
  if (bg === 'muted') return {...look, bg: look.muted, muted: mix(look.muted, look.fg, 0.08)};
  const b = bg === 'invert' ? look.fg : bg === 'accent' ? look.accent : bg;
  const f = bg === 'invert' ? look.bg : contrast(look.fg, b) >= 4.5 ? look.fg : contrast(look.bg, b) >= 4.5 ? look.bg : inkOn(b);
  const accent = bg !== 'accent' && contrast(look.accent, b) >= 3 ? look.accent : f;
  return {...look, bg: b, fg: f, primary: contrast(look.primary, b) >= 4.5 ? look.primary : f, accent, muted: mix(b, f, 0.1), soft: mix(f, b, 0.3)};
}

// ---------------------------------------------------------------------- elements

const cleanSrc = (v) => {
  const src = String(v ?? '');
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 3_000_000) return src;
  return safeHref(src) && /^https?:/i.test(src) ? src.slice(0, 2000) : '';
};

/** What a video link plays: {provider: youtube|vimeo|file, id?, src}, or null when it is not a video we play. */
export function videoInfo(v) {
  const src = String(v ?? '').trim();
  if (!/^https:\/\/[^\s"'<>]+$/i.test(src) || src.length > 2000) return null;
  let url;
  try { url = new URL(src); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  const yt = host === 'youtu.be' ? url.pathname.slice(1) : /(^|\.)youtube(-nocookie)?\.com$/.test(host) ? (url.searchParams.get('v') || (/^\/(?:embed|shorts|live)\/([^/?]+)/.exec(url.pathname)?.[1] ?? '')) : '';
  if (yt && /^[A-Za-z0-9_-]{6,20}$/.test(yt)) return {provider: 'youtube', id: yt, src};
  const vm = /(^|\.)vimeo\.com$/.test(host) ? /^\/(?:video\/)?(\d{4,12})/.exec(url.pathname)?.[1] : null;
  if (vm) return {provider: 'vimeo', id: vm, src};
  if (/\.(mp4|webm|m4v|mov)$/i.test(url.pathname)) return {provider: 'file', src};
  return null;
}
/** A video's player address in a page: an embed for YouTube and Vimeo, the file itself otherwise. */
export const videoEmbed = (info) => (info.provider === 'youtube' ? 'https://www.youtube-nocookie.com/embed/' + info.id : info.provider === 'vimeo' ? 'https://player.vimeo.com/video/' + info.id : info.src);
/** A video's poster in the editor: YouTube's own still, or none. */
export const videoPoster = (info) => (info?.provider === 'youtube' ? 'https://i.ytimg.com/vi/' + info.id + '/hqdefault.jpg' : '');

/** A table's rows, cleaned: up to 30 rows of up to 12 cells of inline HTML, every row as long as the longest. */
export function cleanRows(input) {
  const rows = (Array.isArray(input) ? input : []).slice(0, MAX_ROWS).map((r) => (Array.isArray(r) ? r : [r]).slice(0, MAX_COLS).map((c) => cleanInline(String(c ?? '')).slice(0, 2000)));
  const out = rows.length ? rows : [['', ''], ['', '']];
  const n = Math.max(1, ...out.map((r) => r.length));
  return out.map((r) => [...r, ...Array(n - r.length).fill('')]);
}
/** A Markdown table (| a | b | lines, the |---| line optional) as rows, and whether its first row is a header. */
export function mdTable(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'));
  const cells = (l) => l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const rule = (l) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l);
  const header = lines.length > 1 && rule(lines[1]);
  return {rows: cleanRows(lines.filter((l) => !rule(l)).map((l) => cells(l).map((c) => mdInline(c)))), header};
}
const tableMd = (e) => {
  const rows = e.rows.map((r) => '| ' + r.map((c) => inlineMd(c).replace(/\n/g, ' ').replace(/\|/g, '\\|')).join(' | ') + ' |');
  if (e.style?.header && rows.length) rows.splice(1, 0, '|' + e.rows[0].map(() => ' --- ').join('|') + '|');
  return rows.join('\n');
};

const COLOR_KEYS = ['accent', 'primary'];
const FILL_KEYS = ['accent', 'primary', 'muted'];
/** One element, cleaned: position clamped to the slide, text the inline subset, a style of known keys only. */
export function cleanElement(input, keepId) {
  const e = input && typeof input === 'object' ? input : {};
  const kind = KINDS.includes(e.kind) ? e.kind : 'text';
  const out = {id: okId(keepId) ? keepId : okId(e.id) ? e.id : newId('e'), kind};
  if (ROLES.includes(e.role)) out.role = e.role;
  out.x = num(e.x, -W, W * 2, 100); out.y = num(e.y, -H, H * 2, 100);
  out.w = num(e.w, 10, W * 2, 600); out.h = num(e.h, 10, H * 2, 200);
  const s = e.style && typeof e.style === 'object' ? e.style : {};
  const style = {};
  if (s.size !== undefined) style.size = num(s.size, 8, 300, 32);
  if (s.bold === true) style.bold = true;
  if (s.italic === true) style.italic = true;
  if (color(s.color) || s.color === 'accent' || s.color === 'primary') style.color = COLOR_KEYS.includes(s.color) ? s.color : color(s.color);
  if (['left', 'center', 'right'].includes(s.align)) style.align = s.align;
  if (['top', 'middle', 'bottom'].includes(s.valign)) style.valign = s.valign;
  if (color(s.fill) || FILL_KEYS.includes(s.fill)) style.fill = FILL_KEYS.includes(s.fill) ? s.fill : color(s.fill);
  if (kind === 'shape') style.shape = SHAPES.includes(s.shape) ? s.shape : 'rect';
  if (kind === 'text' && ['bullet', 'number'].includes(s.list)) style.list = s.list;
  if (kind === 'table' && s.header === true) style.header = true;
  out.style = style;
  if (kind === 'text' || kind === 'shape') out.text = cleanInline(e.text ?? '');
  if (kind === 'image') { out.src = cleanSrc(e.src); out.alt = String(e.alt ?? '').slice(0, 300); }
  if (kind === 'video') { out.src = videoInfo(e.src)?.src ?? ''; out.alt = String(e.alt ?? '').slice(0, 300); }
  if (kind === 'table') out.rows = cleanRows(e.rows);
  if (kind === 'chart') out.chart = cleanChart(e.chart);
  return out;
}

/** One slide, cleaned. */
export function cleanSlide(input, keepId) {
  const s = input && typeof input === 'object' ? input : {};
  const elements = (Array.isArray(s.elements) ? s.elements : []).slice(0, MAX_ELEMENTS).map((e) => cleanElement(e));
  const seen = new Set();
  for (const e of elements) { if (seen.has(e.id)) e.id = newId('e'); seen.add(e.id); }
  const html = cleanSlideHtml(s.html);
  const out = {id: okId(keepId) ? keepId : okId(s.id) ? s.id : newId('s'), layout: html ? 'html' : LAYOUTS.includes(s.layout) ? s.layout : 'blank', elements: html ? [] : elements, notes: String(s.notes ?? '').slice(0, 20_000)};
  if (html) out.html = html;
  return Object.assign(out, slideProps(s));
}
/** A slide's background, transition and build, cleaned (defaults are left out). */
export function slideProps(s) {
  const out = {};
  const bg = typeof s?.bg === 'string' ? s.bg.trim().toLowerCase() : '';
  if (['invert', 'accent', 'muted'].includes(bg) || color(bg)) out.bg = color(bg) ?? bg;
  if (['fade', 'push'].includes(s?.transition)) out.transition = s.transition;
  if (s?.build === true) out.build = true;
  return out;
}

/** A deck from its JSON text (or an empty one: no slides). */
export function parseDeck(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const slides = Array.isArray(value?.slides) ? value.slides.slice(0, MAX_SLIDES).map((s) => cleanSlide(s)) : [];
  const seen = new Set();
  for (const s of slides) { if (seen.has(s.id)) s.id = newId('s'); seen.add(s.id); }
  const deck = {format: FORMAT, v: 1, ...(value?.size === '4:3' ? {size: '4:3'} : {}), theme: cleanTheme(value?.theme ?? 'light'), slides};
  const system = cleanSystem(value?.system);
  if (system) deck.system = system;
  try { const css = cleanCss(value?.css); if (css) deck.css = css; } catch { /* an oversized stored CSS is dropped */ }
  try { const frame = cleanFrame(value?.frame); if (frame) deck.frame = frame; } catch { /* an oversized stored frame is dropped */ }
  return deck;
}
export const deckText = (deck) => JSON.stringify({format: FORMAT, v: 1, ...(deck.size === '4:3' ? {size: '4:3'} : {}), theme: deck.theme, ...(deck.system ? {system: deck.system} : {}),
  ...(deck.css ? {css: deck.css} : {}), ...(deck.frame ? {frame: deck.frame} : {}), slides: deck.slides});
/** Whether a deck has a slide written in HTML (slides-html.js). */
export const hasHtml = (deck) => deck.slides.some((s) => s.html);
/** Slides from HTML (one per <section>; an <aside> is the notes), cleaned, for the agent's ops. */
export function htmlSlides(html, {keepId, props} = {}) {
  const parts = splitSections(html);
  if (!parts.length) throw bad('html is empty: give one <section>...</section> per slide.');
  return parts.map((p, i) => cleanSlide({id: i === 0 ? keepId : undefined, html: p.html, notes: p.notes, ...(i === 0 && props ? slideProps(props) : {})}, i === 0 ? keepId : undefined));
}
/** The deck's copy of its design system, set (or removed) from the live one. */
export function withSystem(deck, system) {
  const s = cleanSystem(system);
  if (s) deck.system = s; else delete deck.system;
  return deck;
}
export const isDeckText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// ----------------------------------------------------------------------- layouts

/** Where a layout puts its parts, in the 1600 x 900 space: [x, y, w, h, size, align]. A 4:3 deck scales x and w. */
const BOX = {
  title: {title: [120, 290, 1360, 190, 96, 'center'], subtitle: [120, 500, 1360, 120, 40, 'center']},
  section: {title: [140, 340, 1320, 160, 80, 'left'], subtitle: [140, 510, 1320, 100, 36, 'left']},
  title_body: {title: [100, 70, 1400, 130, 60, 'left'], body: [100, 230, 1400, 600, 36, 'left']},
  two_column: {title: [100, 70, 1400, 130, 60, 'left'], body: [100, 230, 680, 600, 32, 'left'], body2: [820, 230, 680, 600, 32, 'left']},
  image: {title: [100, 50, 1400, 110, 52, 'left'], media: [100, 190, 1400, 650]},
  chart: {title: [100, 50, 1400, 110, 52, 'left'], media: [100, 190, 1400, 650]},
  quote: {title: [180, 120, 1240, 60, 28, 'left'], quote: [180, 210, 1240, 440, 60, 'left'], subtitle: [180, 680, 1240, 80, 30, 'left']},
  stats: {title: [100, 70, 1400, 130, 60, 'left'], body: [100, 200, 1400, 70, 30, 'left']},
  cards: {title: [100, 70, 1400, 130, 60, 'left'], body: [100, 200, 1400, 70, 30, 'left']},
  blank: {},
};
const scaleBox = ([x, y, w, h, ...rest], width) => [Math.round(x * width / W), y, Math.round(w * width / W), h, ...rest];
const textAt = (layout, role, html, list, width = W) => {
  const [x, y, w, h, size, align] = scaleBox(BOX[layout][role], width);
  const style = {size, align, ...(role === 'title' ? {bold: true} : {}), ...(list ? {list} : {})};
  // A quote's title is an eyebrow over it; the quote is set in the heading font (headingRole), italic.
  if (layout === 'quote' && role === 'title') Object.assign(style, {color: 'accent'});
  if (role === 'quote') style.italic = true;
  const e = cleanElement({kind: 'text', role, x, y, w, h, text: html, style});
  return role === 'title' && layout !== 'quote' ? fitText(e, Math.max(40, Math.round(size * 0.75))) : e;
};
/** A title or a big number set smaller, down to a floor, until it fits its box (the checks flag what still does not). */
const fitText = (e, floor) => {
  while (e.style.size > floor && textHeight(e).height > e.h) e.style.size = Math.max(floor, e.style.size - 4);
  return e;
};
const sectionBar = (layout, width) => cleanElement({kind: 'shape', x: Math.round((layout === 'quote' ? 120 : 140) * width / W), y: layout === 'quote' ? 220 : 300, w: layout === 'quote' ? 12 : Math.round(120 * width / W), h: layout === 'quote' ? 420 : 12, style: {shape: 'rect', fill: 'accent'}});

/** Big numbers in a row: [{num, text}] (2 to 4) under a title. */
function statsEls(items, width) {
  const n = Math.max(1, Math.min(4, items.length));
  const left = Math.round(100 * width / W), span = width - 2 * left, gap = 60;
  const colW = Math.floor((span - (n - 1) * gap) / n);
  const size = n <= 2 ? 160 : n === 3 ? 140 : 112;
  const nums = items.slice(0, 4).map((it, i) => fitText(cleanElement({kind: 'text', role: 'stat', x: left + i * (colW + gap), y: 370, w: colW, h: 200, text: it.num, style: {size: Math.round(size * Math.min(1, width / W + 0.15)), bold: true}}), 64));
  // The captions start under the tallest number.
  const top = 370 + Math.min(200, Math.max(...nums.map((e) => textHeight(e).height))) + 16;
  return nums.flatMap((e, i) => [e, cleanElement({kind: 'text', role: 'caption', x: e.x, y: top, w: colW, h: 830 - top, text: items[i].text, style: {size: 30}})]);
}
/**
 * A row of 2 to 4 cards: [{title, items}] (items: [{t, md}]). The cards share one height, their
 * tallest content plus padding (the whole body when they are empty, as a new slide's), and sit a
 * third of the way down the space left under the title.
 */
function cardsEls(cards, width, top) {
  const n = Math.max(1, Math.min(4, cards.length));
  const left = Math.round(100 * width / W), span = width - 2 * left, gap = 40;
  const colW = Math.floor((span - (n - 1) * gap) / n);
  const bottom = 830, pad = 36;
  const parts = cards.slice(0, 4).map((c) => {
    const head = cleanElement({kind: 'text', role: 'card', x: 0, y: 0, w: colW - 2 * pad, h: 100, text: mdInline(c.title), style: {size: 36, bold: true}});
    const body = cleanElement({kind: 'text', role: 'cardtext', x: 0, y: 0, w: colW - 2 * pad, h: 100, text: colHtml(c.items), style: {size: 28, ...(c.items.length && colList(c.items) ? {list: colList(c.items)} : {})}});
    head.h = Math.max(60, textHeight(head).height);
    body.h = Math.max(60, textHeight(body).height);
    return {head, body};
  });
  const empty = cards.every((c) => !textOf(mdInline(c.title)).trim() && !c.items.length);
  const need = Math.max(...parts.map((p) => pad + p.head.h + 16 + p.body.h + pad));
  const h = empty ? bottom - top : Math.min(bottom - top, Math.max(260, need));
  const y = top + Math.round((bottom - top - h) / 3);
  return parts.flatMap(({head, body}, i) => {
    const x = left + i * (colW + gap);
    Object.assign(head, {x: x + pad, y: y + pad});
    Object.assign(body, {x: x + pad, y: y + pad + head.h + 16, h: h - 2 * pad - head.h - 16});
    return [cleanElement({kind: 'shape', x, y, w: colW, h, style: {shape: 'round', fill: 'muted'}}), head, body];
  });
}

/** An empty slide of a layout: the editor's "New slide", and the deck a new artifact starts with. */
export function layoutSlide(layout, width = W) {
  const l = LAYOUTS.includes(layout) ? layout : 'title_body';
  const b = BOX[l];
  const elements = [];
  if (b.title) elements.push(textAt(l, 'title', '', undefined, width));
  if (b.subtitle && l !== 'quote') elements.push(textAt(l, 'subtitle', '', undefined, width));
  if (b.body && l !== 'cards' && l !== 'stats') elements.push(textAt(l, 'body', '', 'bullet', width));
  if (l === 'quote') elements.push(textAt(l, 'quote', '', undefined, width), textAt(l, 'subtitle', '', undefined, width));
  if (b.body2) elements.push(textAt(l, 'body2', '', 'bullet', width));
  if (l === 'section' || l === 'quote') elements.unshift(sectionBar(l, width));
  if (l === 'stats') elements.push(...statsEls([{num: '', text: ''}, {num: '', text: ''}, {num: '', text: ''}], width));
  if (l === 'cards') elements.push(...cardsEls([{title: '', items: []}, {title: '', items: []}, {title: '', items: []}], width, 240));
  return cleanSlide({layout: l, elements});
}

// ----------------------------------------------------------- Markdown <-> slides

/** A deck's Markdown split into slides at `---` lines (not inside a fence). */
export function splitSlides(source) {
  const out = [[]];
  let fence = null;
  for (const line of String(source ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    if (!fence && /^\s*-{3,}\s*$/.test(line)) { out.push([]); continue; }
    out.at(-1).push(line);
  }
  return out.map((l) => l.join('\n').trim()).filter((s, i, all) => s || all.length === 1);
}

const STAT = /^\*\*([^*]{1,24})\*\*\s*[:,-]?\s*(.*)$/;
/** The parts of one slide's Markdown: title, subtitle, columns, cards, a quote, images, charts, tables, notes, directives. */
function slideParts(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const p = {title: '', subtitle: '', cols: [[]], cards: [], quote: [], attribution: '', images: [], charts: [], tables: [], notes: '', layout: null, props: {}};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const dir = /^\s*<!--\s*([a-z_]+)\s*(?::\s*([#\w-]+))?\s*-->\s*$/i.exec(line);
    if (dir) {
      const key = dir[1].toLowerCase(), value = (dir[2] ?? '').toLowerCase();
      if (key === 'layout' && LAYOUTS.includes(value)) p.layout = value;
      else if (key === 'bg' || key === 'background') p.props.bg = value === 'default' ? 'default' : value;
      else if (key === 'transition') p.props.transition = value;
      else if (key === 'build') p.props.build = value !== 'off' && value !== 'none' && value !== 'false';
      continue;
    }
    const fence = /^\s*(```|~~~)\s*([\w-]*)/.exec(line);
    if (fence) {
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      if (fence[2] === 'chart') {
        try { p.charts.push(JSON.parse(body.join('\n'))); } catch { throw bad('A ```chart block must hold JSON: {"kind":"bar|line|pie|area","title":"...","labels":[...],"series":[{"name":"...","values":[...]}]}'); }
      } else p.cols.at(-1).push(...body.map((b) => ({t: 'p', md: b})));
      continue;
    }
    const notes = /^\s*notes\s*:\s*(.*)$/i.exec(line);
    if (notes) { p.notes = [notes[1], ...lines.slice(i + 1)].join('\n').trim(); break; }
    if (/^\s*\|\|\s*$/.test(line)) { if (p.cols.length < 2) p.cols.push([]); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [line];
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1]) && !/^\s*\|\|\s*$/.test(lines[i + 1])) rows.push(lines[++i]);
      p.tables.push(mdTable(rows.join('\n')));
      continue;
    }
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) { if (q[1].trim()) p.quote.push(q[1].trim()); continue; }
    const by = /^\s*(?:--|\u2014|\u2013)\s*(\S.*)$/.exec(line);
    if (by && p.quote.length && !p.attribution) { p.attribution = by[1]; continue; }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h && h[1].length === 1 && !p.title) { p.title = h[2]; continue; }
    if (h && h[1].length === 2 && !p.subtitle && p.cols.every((c) => !c.length) && !p.cards.length) { p.subtitle = h[2]; continue; }
    if (h && h[1].length === 3) { p.cards.push({title: h[2], items: []}); continue; }
    const img = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
    if (img) { p.images.push({alt: img[1], src: img[2], video: Boolean(videoInfo(img[2]))}); continue; }
    if (!line.trim()) continue;
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const x = item ? {t: /\d/.test(item[1]) ? 'number' : 'bullet', md: item[2]} : h ? {t: 'p', md: '**' + h[2] + '**'} : {t: 'p', md: line.trim()};
    (p.cards.length ? p.cards.at(-1).items : p.cols.at(-1)).push(x);
  }
  // One ### heading is a bold line, not a card.
  if (p.cards.length === 1 && p.layout !== 'cards') { const [c] = p.cards; p.cols.at(-1).push({t: 'p', md: '**' + c.title + '**'}, ...c.items); p.cards = []; }
  p.cols = p.cols.filter((c) => c.length);
  return p;
}
const colHtml = (items) => items.map((x) => mdInline(x.md)).join('<br>');
const colList = (items) => (items.every((x) => x.t === 'bullet') ? 'bullet' : items.every((x) => x.t === 'number') ? 'number' : undefined);
/** 2 to 4 lines that each start with a bold number ("**41%** faster ramp"): big numbers. */
const statsOf = (items, forced) => {
  if (!items || items.length < (forced ? 1 : 2) || items.length > 4) return null;
  const out = items.map((x) => { const m = STAT.exec(x.md); return m && (forced || /\d/.test(m[1])) ? {num: mdInline(m[1]), text: mdInline(m[2])} : forced ? {num: mdInline(x.md.split(/\s+/)[0]), text: mdInline(x.md.split(/\s+/).slice(1).join(' '))} : null; });
  return out.every(Boolean) ? out : null;
};

/** One slide's Markdown onto a layout (the one asked for with <!-- layout: x -->, or the one its parts fit). */
export function mdSlide(md, {first = false, keepId, notes, props, width = W} = {}) {
  const p = slideParts(md);
  const media = p.images.length ? 'image' : p.charts.length || p.tables.length ? 'chart' : null;
  let layout = p.layout;
  if (!layout) {
    if (p.quote.length && !media && !p.cols.length) layout = 'quote';
    else if (p.cards.length >= 2 && !media) layout = 'cards';
    else if (!media && p.cols.length === 1 && statsOf(p.cols[0], false)) layout = 'stats';
    else if (!p.title && !p.subtitle && !p.cols.length && !media) layout = 'blank';
    else if (p.cols.length === 2 || (media && p.cols.length)) layout = 'two_column';
    else if (media) layout = media;
    else if (!p.cols.length || (p.subtitle && p.cols.length === 0)) layout = first ? 'title' : 'section';
    else layout = 'title_body';
  }
  const els = [];
  const b = BOX[layout];
  const sx = (v) => Math.round(v * width / W);
  if (layout === 'section' || layout === 'quote') els.push(sectionBar(layout, width));
  if (b.title && (p.title || !['blank', 'quote'].includes(layout))) els.push(textAt(layout, 'title', mdInline(p.title), undefined, width));
  if (layout === 'quote') {
    // The quote, its box as tall as its lines, and who said it under it; the block sits in the middle, the bar beside the quote.
    const q = textAt(layout, 'quote', mdInline('\u201c' + p.quote.join('\n').replace(/^["\u201c]+|["\u201d]+$/g, '') + '\u201d'), undefined, width);
    q.h = Math.min(560, textHeight(q).height + 8);
    q.y = Math.max(200, Math.round((900 - q.h - 110) / 2));
    const by = p.attribution || p.subtitle || p.cols.flat().map((x) => x.md).join(' ');
    const who = textAt(layout, 'subtitle', by ? mdInline(by) : '', undefined, width);
    who.y = q.y + q.h + 24;
    const bar = els.find((e) => e.kind === 'shape');
    if (bar) Object.assign(bar, {y: q.y + 8, h: Math.max(60, q.h - 16)});
    const eyebrow = els.find((e) => e.role === 'title');
    if (eyebrow) eyebrow.y = q.y - 90;
    els.push(q, who);
  } else if (layout === 'stats') {
    if (p.subtitle) els.push(textAt(layout, 'body', mdInline(p.subtitle), undefined, width));
    els.push(...statsEls(statsOf(p.cols.flat(), true) ?? [], width));
  } else if (layout === 'cards') {
    const lead = [...(p.subtitle ? [{t: 'p', md: p.subtitle}] : []), ...p.cols.flat()];
    if (lead.length) els.push(textAt(layout, 'body', colHtml(lead), undefined, width));
    els.push(...cardsEls(p.cards, width, lead.length ? 300 : 240));
  } else {
    const bodyRoles = b.subtitle ? ['subtitle'] : ['body', 'body2'].filter((r) => b[r]);
    const texts = [...(p.subtitle && !b.subtitle ? [[{t: 'p', md: '**' + p.subtitle + '**'}]] : []), ...p.cols];
    if (b.subtitle) {
      const all = [p.subtitle, ...p.cols.flat().map((x) => x.md)].filter(Boolean).join('\n');
      els.push(textAt(layout, 'subtitle', mdInline(all), undefined, width));
    } else if (layout === 'two_column' && media) {
      els.push(textAt(layout, 'body', colHtml(texts.flat()), colList(texts.flat()), width));
    } else if (layout === 'blank') {
      const items = [...(p.title ? [{t: 'p', md: '**' + p.title + '**'}] : []), ...texts.flat()];
      if (items.length) els.push(cleanElement({kind: 'text', role: 'body', x: sx(100), y: 100, w: sx(1400), h: 700, text: colHtml(items), style: {size: 36, list: colList(items)}}));
    } else {
      bodyRoles.forEach((role, i) => {
        const items = layout === 'title_body' ? texts.flat() : i === bodyRoles.length - 1 ? texts.slice(i).flat() : texts[i] ?? [];
        els.push(textAt(layout, role, colHtml(items), items.length ? colList(items) : 'bullet', width));
      });
    }
  }
  // Images and charts: the media box of image and chart layouts, the right column beside text, or stacked on a blank slide.
  const media2 = [...p.images.map((m) => ({kind: m.video ? 'video' : 'image', src: m.src, alt: m.alt})), ...p.charts.map((c) => ({kind: 'chart', chart: c})),
    ...p.tables.map((t) => ({kind: 'table', rows: t.rows, style: {size: 28, ...(t.header ? {header: true} : {})}}))];
  const box = scaleBox(b.media ?? (layout === 'two_column' ? b.body2 : layout === 'blank' ? [100, 100, 1400, 700] : [820, 230, 680, 600]), width);
  media2.forEach((m, i) => {
    const n = media2.length;
    const [x, y, w, h] = box;
    const ww = Math.floor((w - (n - 1) * 30) / n);
    els.push(cleanElement({...m, x: x + i * (ww + 30), y, w: ww, h}));
  });
  const kept = slideProps(props ?? {});
  const own = p.props;
  const merged = {bg: own.bg === 'default' ? undefined : own.bg ?? kept.bg, transition: own.transition ?? kept.transition, build: own.build ?? kept.build};
  return cleanSlide({id: keepId, layout, elements: els, notes: p.notes || notes || '', ...merged});
}

/** A whole deck's Markdown to slides. */
export function mdSlides(md, width = W) { return splitSlides(md).map((s, i) => mdSlide(s, {first: i === 0, width})).slice(0, MAX_SLIDES); }

/** An element as Markdown lines (the agent's view of it). */
function elementMd(e) {
  if (e.kind === 'image') return '![' + (e.alt || '') + '](' + (e.src.startsWith('data:') ? 'data:...(an uploaded image)' : e.src) + ')';
  if (e.kind === 'video') return e.src ? '![' + (e.alt || 'video') + '](' + e.src + ')' : '';
  if (e.kind === 'table') return tableMd(e);
  if (e.kind === 'chart') return '```chart\n' + JSON.stringify(e.chart) + '\n```';
  const lines = inlineMd(e.text ?? '').split('\n').filter((l) => l.trim());
  if (e.role === 'title') return lines.length ? '# ' + lines.join(' ') : '';
  if (e.role === 'subtitle') return lines.length ? '## ' + lines.join(' ') : '';
  if (e.style?.list === 'bullet') return lines.map((l) => '- ' + l).join('\n');
  if (e.style?.list === 'number') return lines.map((l, i) => (i + 1) + '. ' + l).join('\n');
  return lines.join('\n');
}
const plainMd = (e) => inlineMd(e?.text ?? '').split('\n').filter((l) => l.trim());

/** One slide as Markdown: directives, the title first, the texts, a `||` between two columns, media, `Notes:`. */
export function slideMd(s) {
  if (s.html) return [htmlText(s.html), s.notes ? 'Notes: ' + s.notes : null].filter(Boolean).join('\n\n');
  const order = (e) => (e.role === 'title' ? 0 : e.role === 'subtitle' ? 1 : e.role === 'body' ? 2 : e.role === 'body2' ? 3 : 4);
  const byX = (a, b) => a.x - b.x || a.y - b.y;
  const parts = [];
  let els = s.elements.filter((e) => e.kind !== 'shape' || textOf(e.text)).slice().sort((a, b) => order(a) - order(b) || a.y - b.y || a.x - b.x);
  if (s.layout === 'quote') {
    const title = els.find((e) => e.role === 'title'), body = els.find((e) => e.role === 'quote') ?? els.find((e) => e.role === 'body'), by = els.find((e) => e.role === 'subtitle');
    if (title && plainMd(title).length) parts.push('# ' + plainMd(title).join(' '));
    if (body) parts.push(plainMd(body).map((l) => '> ' + l.replace(/^\u201c|\u201d$/g, '')).join('\n'));
    if (by && plainMd(by).length) parts.push('-- ' + plainMd(by).join(' '));
    els = els.filter((e) => ![title, body, by].includes(e));
  } else if (s.layout === 'stats') {
    const nums = els.filter((e) => e.role === 'stat').sort(byX), caps = els.filter((e) => e.role === 'caption').sort(byX);
    const title = els.find((e) => e.role === 'title');
    const lead = els.find((e) => e.role === 'body');
    if (title && plainMd(title).length) parts.push('# ' + plainMd(title).join(' '));
    if (lead && plainMd(lead).length) parts.push('## ' + plainMd(lead).join(' '));
    if (nums.length) parts.push(nums.map((n, i) => '- **' + plainMd(n).join(' ') + '** ' + plainMd(caps[i]).join(' ')).join('\n'));
    els = els.filter((e) => e !== title && e !== lead && e.role !== 'stat' && e.role !== 'caption');
  } else if (s.layout === 'cards') {
    const title = els.find((e) => e.role === 'title'), lead = els.find((e) => e.role === 'body');
    const heads = els.filter((e) => e.role === 'card').sort(byX), bodies = els.filter((e) => e.role === 'cardtext').sort(byX);
    if (title && plainMd(title).length) parts.push('# ' + plainMd(title).join(' '));
    if (lead && plainMd(lead).length) parts.push(plainMd(lead).join('\n'));
    for (const [i, hd] of heads.entries()) parts.push(['### ' + plainMd(hd).join(' '), elementMd(bodies[i] ?? {kind: 'text', text: ''})].filter(Boolean).join('\n'));
    els = els.filter((e) => ![title, lead].includes(e) && e.role !== 'card' && e.role !== 'cardtext');
  }
  for (const e of els) {
    const md = e.kind === 'shape' ? textOf(e.text) : elementMd(e);
    if (!md) continue;
    if (e.role === 'body2' && s.elements.some((x) => x.role === 'body' && textOf(x.text).trim())) parts.push('||');
    parts.push(md);
  }
  const fixed = ['title', 'section', 'quote', 'stats', 'cards'].includes(s.layout) || (s.layout === 'two_column' && !s.elements.some((e) => e.role === 'body2' && textOf(e.text).trim()) && !s.elements.some((e) => ['image', 'chart', 'video', 'table'].includes(e.kind)));
  const dirs = [fixed ? '<!-- layout: ' + s.layout + ' -->' : null, s.bg ? '<!-- bg: ' + s.bg + ' -->' : null, s.transition ? '<!-- transition: ' + s.transition + ' -->' : null, s.build ? '<!-- build -->' : null].filter(Boolean);
  return [dirs.join('\n') || null, ...parts, s.notes ? 'Notes: ' + s.notes : null].filter(Boolean).join('\n\n');
}
export const deckMd = (deck) => deck.slides.map(slideMd).join('\n\n---\n\n');

// --------------------------------------------------------------------------- ops

const slideAt = (deck, id) => deck.slides.findIndex((s) => s.id === id);
function needSlide(deck, id) {
  const at = slideAt(deck, id);
  if (at < 0) throw bad('No slide "' + id + '" in this deck. Read it again (action read) for the slide ids.');
  return at;
}
function needElement(slide, id) {
  const e = slide.elements.find((x) => x.id === id);
  if (!e) throw bad('No element "' + id + '" on slide ' + slide.id + '. Read the deck again (action read) for the element ids.');
  return e;
}
const guard = (deck) => {
  if (deck.slides.length > MAX_SLIDES) throw bad('A deck holds at most ' + MAX_SLIDES + ' slides.');
  for (const s of deck.slides) if (s.elements.length > MAX_ELEMENTS) throw bad('A slide holds at most ' + MAX_ELEMENTS + ' elements.');
  return deck;
};
/** A slide's background, transition and build from an op: a key given as null or 'default' clears it. */
function setProps(s, op) {
  for (const key of ['bg', 'transition', 'build']) {
    if (op[key] === undefined) continue;
    delete s[key];
    if (op[key] !== null && op[key] !== 'default' && op[key] !== 'none' && op[key] !== false) Object.assign(s, slideProps({[key]: op[key]}));
  }
}
/** Changes a deck to 16:9 or 4:3: every element keeps its place and width in proportion. */
export function resize(deck, size) {
  if (!Object.hasOwn(SIZES, size)) throw bad('size is 16:9 or 4:3.');
  const from = deckW(deck), to = SIZES[size];
  if (size === '4:3') deck.size = '4:3'; else delete deck.size;
  if (from === to) return deck;
  for (const s of deck.slides) for (const e of s.elements) { e.x = Math.round(e.x * to / from); e.w = Math.max(10, Math.round(e.w * to / from)); }
  return deck;
}
const fresh = (deck, slides) => { const ids = new Set(deck.slides.map((s) => s.id)); for (const s of slides) if (ids.has(s.id)) s.id = newId('s'); return slides; };
/** An element's text from the agent's Markdown: lines (list marks dropped) joined by <br>. */
const textMd = (md) => String(md ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => mdInline(l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))).join('<br>').replace(/(?:<br>)+$/, '');

/**
 * The person's edits (the editor), slide and element level, so the agent and the person can work on
 * different slides at once: set_slide (a whole slide), insert_slide (after an id, or first),
 * delete_slide, move_slide (after an id, or first), set_notes, set_theme, set_layout, set_slide_props
 * (bg, transition, build), set_size, set_element (a whole element), add_element, delete_element,
 * order_element (front or back). Ops on what someone else deleted are dropped.
 */
export function applyEditorOps(deck, ops) {
  if (!Array.isArray(ops) || ops.length > 500) throw bad('Send 1 to 500 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    const si = op.slide !== undefined ? slideAt(deck, typeof op.slide === 'object' ? op.slide?.id : op.slide) : -1;
    const s = deck.slides[si];
    if (op.op === 'set_slide') { if (s) deck.slides[si] = cleanSlide(op.slide, s.id); }
    else if (op.op === 'insert_slide') {
      const slide = fresh(deck, [cleanSlide(op.slide)])[0];
      const at = op.after ? slideAt(deck, op.after) : -1;
      deck.slides.splice(op.after ? (at < 0 ? deck.slides.length : at + 1) : 0, 0, slide);
    } else if (op.op === 'delete_slide') { const at = slideAt(deck, op.id); if (at >= 0) deck.slides.splice(at, 1); }
    else if (op.op === 'move_slide') {
      const at = slideAt(deck, op.id); if (at < 0) continue;
      const [slide] = deck.slides.splice(at, 1);
      const to = op.after ? slideAt(deck, op.after) : -1;
      deck.slides.splice(op.after ? (to < 0 ? deck.slides.length : to + 1) : 0, 0, slide);
    } else if (op.op === 'set_notes') { if (s) s.notes = String(op.notes ?? '').slice(0, 20_000); }
    else if (op.op === 'set_html') { if (s?.html) { const html = cleanSlideHtml(op.html); if (html) s.html = html; } }
    else if (op.op === 'set_css') { const css = cleanCss(op.css ?? ''); if (css) deck.css = css; else delete deck.css; }
    else if (op.op === 'set_frame') { const frame = cleanFrame(op.frame ?? ''); if (frame) deck.frame = frame; else delete deck.frame; }
    else if (op.op === 'set_layout') { if (s && LAYOUTS.includes(op.layout)) s.layout = op.layout; }
    else if (op.op === 'set_slide_props') { if (s) setProps(s, op); }
    else if (op.op === 'set_size') resize(deck, op.size);
    else if (op.op === 'sync_system') { /* the route copies the live design system onto every edit */ }
    else if (op.op === 'set_theme') deck.theme = cleanTheme(op.theme);
    else if (op.op === 'set_element') { if (s) { const i = s.elements.findIndex((e) => e.id === op.element?.id); if (i >= 0) s.elements[i] = cleanElement(op.element, s.elements[i].id); } }
    else if (op.op === 'add_element') {
      if (!s) continue;
      const e = cleanElement(op.element);
      if (s.elements.some((x) => x.id === e.id)) e.id = newId('e');
      s.elements.push(e);
    } else if (op.op === 'delete_element') { if (s) s.elements = s.elements.filter((e) => e.id !== op.id); }
    else if (op.op === 'order_element') {
      if (!s) continue;
      const i = s.elements.findIndex((e) => e.id === op.id); if (i < 0) continue;
      const [e] = s.elements.splice(i, 1);
      if (op.to === 'back') s.elements.unshift(e); else s.elements.push(e);
    } else throw bad('Unknown op "' + op.op + '".');
  }
  return guard(deck);
}

/**
 * The agent's edits (the `slides` tool), in Markdown: replace_slide, insert_slide (after an id, or
 * start/end; markdown may hold several slides), delete_slide, move_slide (to a position, 1 is first),
 * set_theme, style_slide (bg, transition, build), set_size (16:9 or 4:3), set_element (text in Markdown, x, y, w, h, style),
 * add_element, delete_element, set_notes.
 * Returns the slide ids it touched.
 */
export function applyAgentOps(deck, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw bad('Send 1 to 100 edits.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add_element' && op.kind === 'table' && op.table === undefined && op.text !== undefined) op = {...op, table: op.text, text: undefined};
      if ((kind === 'replace_slide' || kind === 'insert_slide') && typeof op.html === 'string' && op.html.trim()) {
        const replacing = kind === 'replace_slide';
        const at = replacing ? needSlide(deck, op.slide) : (op.after ?? 'end') === 'start' ? -1 : (op.after ?? 'end') === 'end' ? deck.slides.length - 1 : needSlide(deck, op.after);
        const old = replacing ? deck.slides[at] : null;
        const slides = htmlSlides(op.html, {keepId: old?.id, props: old ?? undefined});
        if (old && !slides[0].notes) slides[0].notes = old.notes;
        fresh({slides: deck.slides.filter((s) => s.id !== old?.id)}, slides);
        deck.slides.splice(replacing ? at : at + 1, replacing ? 1 : 0, ...slides);
        touched.push(...slides.map((s) => s.id));
      } else if (kind === 'set_css') {
        const css = cleanCss(op.css ?? '');
        if (css) deck.css = css; else delete deck.css;
      } else if (kind === 'set_frame') {
        const frame = cleanFrame(op.frame ?? '');
        if (frame) deck.frame = frame; else delete deck.frame;
      } else if (kind === 'replace_slide') {
        const at = needSlide(deck, op.slide);
        const old = deck.slides[at];
        const parts = splitSlides(op.markdown ?? '');
        const slides = parts.map((md, i) => mdSlide(md, {first: at === 0 && i === 0, keepId: i === 0 ? old.id : undefined, notes: i === 0 ? old.notes : '', props: i === 0 ? old : undefined, width: deckW(deck)}));
        fresh({slides: deck.slides.filter((s) => s.id !== old.id)}, slides);
        deck.slides.splice(at, 1, ...slides);
        touched.push(...slides.map((s) => s.id));
      } else if (kind === 'insert_slide') {
        const after = op.after ?? 'end';
        const at = after === 'start' ? -1 : after === 'end' ? deck.slides.length - 1 : needSlide(deck, after);
        if (!String(op.markdown ?? '').trim()) throw bad('markdown (or html) is empty.');
        const slides = fresh(deck, splitSlides(op.markdown).map((md, i) => mdSlide(md, {first: at < 0 && i === 0, width: deckW(deck)})));
        deck.slides.splice(at + 1, 0, ...slides);
        touched.push(...slides.map((s) => s.id));
      } else if (kind === 'delete_slide') {
        deck.slides.splice(needSlide(deck, op.slide), 1);
      } else if (kind === 'move_slide') {
        const at = needSlide(deck, op.slide);
        const to = Math.min(deck.slides.length, Math.max(1, Math.round(Number(op.to)) || 1)) - 1;
        const [s] = deck.slides.splice(at, 1);
        deck.slides.splice(to, 0, s);
        touched.push(s.id);
      } else if (kind === 'set_theme') {
        if (!op.theme) throw bad('theme is missing: ' + Object.keys(THEMES).join(', ') + '.');
        deck.theme = cleanTheme(op.theme);
      } else if (kind === 'style_slide') {
        const s = deck.slides[needSlide(deck, op.slide)];
        if (op.bg !== undefined && !['default', 'invert', 'accent', 'muted'].includes(op.bg) && !color(op.bg)) throw bad('bg is default, invert, accent, muted or a #hex colour.');
        if (op.transition !== undefined && !TRANSITIONS.includes(op.transition)) throw bad('transition is none, fade or push.');
        setProps(s, op);
        touched.push(s.id);
      } else if (kind === 'set_size') {
        resize(deck, op.size);
      } else if (kind === 'set_notes') {
        const s = deck.slides[needSlide(deck, op.slide)];
        s.notes = String(op.notes ?? '').slice(0, 20_000);
        touched.push(s.id);
      } else if (kind === 'set_element' || kind === 'add_element') {
        const s = deck.slides[needSlide(deck, op.slide)];
        if (s.html) throw bad('Slide ' + s.id + ' is written in HTML: change it with replace_slide {slide, html}.');
        const before = kind === 'set_element' ? needElement(s, op.element) : {kind: KINDS.includes(op.kind) ? op.kind : 'text', x: 200, y: 200, w: 800, h: 200, style: {size: 32}};
        const next = {...before, style: {...before.style}};
        if (op.text !== undefined) next.text = textMd(op.text);
        for (const key of ['x', 'y', 'w', 'h']) if (op[key] !== undefined) next[key] = op[key];
        if (op.style && typeof op.style === 'object') Object.assign(next.style, op.style);
        if (op.src !== undefined) next.src = op.src;
        if (next.kind === 'video' && op.src !== undefined && !videoInfo(op.src)) throw bad('src of a video is an https link to an .mp4 or .webm file, or a YouTube or Vimeo page.');
        if (op.table !== undefined) { const t = mdTable(op.table); next.rows = t.rows; if (t.header) next.style.header = true; else delete next.style.header; }
        if (op.chart !== undefined) next.chart = typeof op.chart === 'string' ? JSON.parse(op.chart) : op.chart;
        const e = cleanElement(next, kind === 'set_element' ? before.id : undefined);
        if (kind === 'set_element') s.elements[s.elements.indexOf(before)] = e; else s.elements.push(e);
        touched.push(s.id);
      } else if (kind === 'delete_element') {
        const s = deck.slides[needSlide(deck, op.slide)];
        s.elements = s.elements.filter((e) => e !== needElement(s, op.element));
        touched.push(s.id);
      } else throw bad('op must be replace_slide, insert_slide, delete_slide, move_slide, set_theme, style_slide, set_size, set_element, add_element, delete_element, set_notes, set_css or set_frame.');
    } catch (error) {
      throw bad('Edit ' + (k + 1) + ': ' + error.message);
    }
  });
  guard(deck);
  return [...new Set(touched)];
}

// ------------------------------------------------------------------------- pages

const fill = (v, look) => (v === 'accent' ? look.accent : v === 'primary' ? look.primary : v === 'muted' ? look.muted : v);
/** The colour an element's text takes: its own (a #hex, accent or primary), or its role's in the slide's look. */
export function textColor(e, look) {
  const c = e.style?.color;
  if (c) return fill(c, look);
  if (e.role === 'stat') return look.accent;
  if (e.role === 'caption') return look.soft ?? null;
  if ((e.role === 'title' || e.role === 'card') && look.system) return look.primary;
  return null;
}
/** Whether an element's text is set in the heading font. */
export const headingRole = (e) => ['title', 'subtitle', 'quote', 'stat', 'card'].includes(e.role);
/** An arrow from the left to the right of a w x h box: its stroke width t, head length, the shaft's y and the head's corners. */
export function arrowGeometry(w, h) {
  const t = Math.max(3, Math.round(Math.min(h, 60) / 6));
  const head = Math.min(w / 2, t * 4);
  const y = h / 2;
  return {t, head, y, headPoints: [[w - head, y - head * 0.6], [w, y], [w - head, y + head * 0.6]]};
}
/** An arrow from the left to the right of a w x h box, as SVG paths (the editor draws the same). */
export function arrowSvg(w, h, stroke) {
  const {t, head, y} = arrowGeometry(w, h);
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible"><path d="M0 ' + y + 'H' + (w - head * 0.8) + '" stroke="' + stroke + '" stroke-width="' + t + '" stroke-linecap="round" fill="none"/><path d="M' + (w - head) + ' ' + (y - head * 0.6) + 'L' + w + ' ' + y + 'L' + (w - head) + ' ' + (y + head * 0.6) + 'Z" fill="' + stroke + '"/></svg>';
}
/** An element as HTML inside a slide `width` units wide (percent boxes; font sizes in container units, so the page scales). */
export function elementHtml(e, look, width = W) {
  const st = e.style ?? {};
  const cq = (v) => (v / (width / 100)).toFixed(3) + 'cqw';
  const box = 'left:' + (e.x / width * 100).toFixed(3) + '%;top:' + (e.y / H * 100).toFixed(3) + '%;width:' + (e.w / width * 100).toFixed(3) + '%;height:' + (e.h / H * 100).toFixed(3) + '%;';
  const color = textColor(e, look);
  const font = 'font-size:' + cq(st.size ?? 32) + ';' + (st.bold ? 'font-weight:700;' : '') + (st.italic ? 'font-style:italic;' : '') + (color ? 'color:' + color + ';' : '') + 'text-align:' + (st.align ?? 'left') + ';'
    + (headingRole(e) ? 'font-family:' + look.heading + ';' : '') + (e.role === 'stat' ? 'line-height:1.05;letter-spacing:-.02em;' : '')
    + 'justify-content:' + ({top: 'flex-start', middle: 'center', bottom: 'flex-end'})[st.valign ?? (e.kind === 'shape' ? 'middle' : 'top')] + ';';
  const radius = (k) => 'border-radius:' + cq(look.radius * k) + ';';
  const inline = (html) => String(html ?? '').replace(/<a href="/g, '<a target="_blank" rel="noopener noreferrer" href="');
  const lines = (html) => inline(html).split('<br>');
  if (e.kind === 'image') return e.src ? '<img class="el" style="' + box + 'object-fit:contain" src="' + esc(e.src) + '" alt="' + esc(e.alt ?? '') + '">' : '';
  if (e.kind === 'chart') return '<div class="el chart" style="' + box + '">' + slideChartSvg(e.chart, e.w, e.h, look) + '</div>';
  if (e.kind === 'video') {
    const v = videoInfo(e.src);
    if (!v) return '';
    if (v.provider === 'file') return '<video class="el" style="' + box + 'background:#000;' + radius(0.5) + '" src="' + esc(v.src) + '" controls preload="metadata" playsinline></video>';
    return '<iframe class="el" style="' + box + 'border:0;background:#000;' + radius(0.5) + '" src="' + esc(videoEmbed(v)) + '" title="' + esc(e.alt || 'Video') + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe>';
  }
  if (e.kind === 'table') {
    const cells = e.rows.map((r, i) => '<tr>' + r.map((c) => (i === 0 && st.header ? '<th>' : '<td>') + inline(c) + (i === 0 && st.header ? '</th>' : '</td>')).join('') + '</tr>').join('');
    return '<div class="el table" style="' + box + font + '--line:' + look.accent + '"><table>' + cells + '</table></div>';
  }
  if (e.kind === 'shape') {
    const shape = st.shape ?? 'rect';
    const bg = fill(st.fill, look) ?? look.accent;
    if (shape === 'arrow') return '<div class="el" style="' + box + '">' + arrowSvg(e.w, e.h, bg) + '</div>';
    const look2 = shape === 'line' ? 'border-top:' + cq(Math.max(2, Math.round(e.h / 8))) + ' solid ' + bg + ';height:0;' : 'background:' + bg + ';' + (shape === 'ellipse' ? 'border-radius:50%;' : shape === 'round' ? radius(1) : '');
    return '<div class="el text" style="' + box + look2 + font + '">' + (e.text ? '<div>' + inline(e.text) + '</div>' : '') + '</div>';
  }
  const back = st.fill ? 'background:' + fill(st.fill, look) + ';' : '';
  const body = st.list ? '<' + (st.list === 'number' ? 'ol' : 'ul') + '>' + lines(e.text).filter((l) => l.trim()).map((l) => '<li>' + l + '</li>').join('') + '</' + (st.list === 'number' ? 'ol' : 'ul') + '>' : '<div>' + inline(e.text) + '</div>';
  return '<div class="el text" style="' + box + back + font + '">' + body + '</div>';
}
/** One slide as a <section> in the deck's look (its own background applied), `width` units wide. */
export function slideHtml(s, deckLook2, width = W) {
  const look = slideLook(deckLook2, s);
  return '<section class="slide" style="aspect-ratio:' + width + '/' + H + ';background:' + look.bg + ';color:' + look.fg + ';font-family:' + look.body + ';--accent:' + look.accent + '">' + s.elements.map((e) => elementHtml(e, look, width)).join('') + '</section>';
}

const PAGE_CSS = ':root{color-scheme:light dark}body{margin:0;padding:32px clamp(12px,4vw,48px) 64px;background:#e9e8e4;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f}'
  + 'header{max-width:1100px;margin:0 auto 20px}h1{font:500 28px/1.2 ui-serif,Georgia,serif;margin:0 0 4px}header span{color:#6b6b6b;font-size:12.5px}'
  + '.wrap{max-width:1100px;margin:0 auto 28px}.slide{position:relative;aspect-ratio:16/9;container-type:inline-size;overflow:hidden;border-radius:8px;box-shadow:0 2px 14px rgba(0,0,0,.14)}'
  + '.el{position:absolute;box-sizing:border-box;margin:0;display:flex;flex-direction:column;line-height:1.25;overflow:hidden;word-break:break-word}.el.text{padding:.4cqw .6cqw}.el ul,.el ol{margin:0;padding-left:1.3em}.el li{margin:.25em 0}.el li::marker{color:var(--accent)}.el a{color:var(--accent)}'
  + '.el.chart{overflow:visible}.el.chart svg{width:100%;height:100%}.el code{font-family:ui-monospace,Menlo,monospace;background:rgba(128,128,128,.18);border-radius:.2em;padding:0 .2em}'
  + '.el.table{overflow:hidden}.el table{width:100%;border-collapse:collapse}.el th,.el td{border:.08cqw solid color-mix(in srgb,var(--line) 45%,transparent);padding:.3em .5em;text-align:inherit;vertical-align:top}.el th{background:color-mix(in srgb,var(--line) 16%,transparent);font-weight:700}'
  + '.notes{margin:8px 4px 0;font-size:13px;color:#555;white-space:pre-wrap}.num{font-size:12px;color:#8a8f98;margin:0 4px 6px}.empty{max-width:1100px;margin:0 auto;color:#6b6b6b}'
  + '@media (prefers-color-scheme:dark){body{background:#151515;color:#e6e6e6}.notes{color:#aaa}}@media print{body{background:#fff;padding:0}.wrap{break-after:page;margin:0}.slide{box-shadow:none;border-radius:0}header,.num{display:none}}';

/**
 * A deck with HTML slides as a page of its own (the shared link, Open in a new tab): every slide on
 * its canvas, scaled to the page, its notes under it. `kit` is the design system's (slides-html.js)
 * and `assets` its files the deck names, as data: URLs by path: the page is sandboxed and reaches
 * nothing else. A file named in CSS is set once, as a custom property.
 */
export function htmlDeckPage(deck, {title = 'Untitled deck', date = '', kit = null, assets = {}} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const canvas = kit?.canvas ?? (deck.size === '4:3' ? {w: 1440, h: 1080} : CANVAS);
  const vars = [];
  const varOf = (path) => { let i = vars.findIndex((v) => v.path === path); if (i < 0) { vars.push({path}); i = vars.length - 1; } return 'var(--vx-ds-' + i + ')'; };
  // In url(): a custom property (set once); in an attribute: the data: URL itself; @font-face src cannot take var(), so fonts stay literal.
  const inCss = (css) => String(css ?? '').replace(/@font-face\s*\{[^}]*\}/gi, (m) => resolveDs(m, (p) => assets[p] ?? null)).replace(/url\(\s*(['"]?)ds:([^'")]+)\1\s*\)/gi, (m, q, p) => (assets[p] ? varOf(p) : 'none'));
  const inHtml = (html) => String(html ?? '').replace(/style="([^"]*)"/gi, (m, st) => 'style="' + inCss(st).replace(/"/g, "'") + '"').replace(/ds:([^\s'"()<>\\]+)/g, (m, p) => assets[p] ?? '');
  const systemCss = inCss(kit?.css ?? ''), deckCss = inCss(deck.css ?? '');
  const look = deckLook(deck.theme, deck.system);
  const width = deckW(deck);
  const count = deck.slides.length;
  const slides = deck.slides.map((s, i) => {
    const inner = s.html ? '<div class="vx-canvas" style="width:' + canvas.w + 'px;height:' + canvas.h + 'px">' + inHtml(framed(deck.frame, shown(s.html), {n: i + 1, count, title})) + '</div>'
      : slideHtml(s, look, width).replace('<section class="slide"', '<section class="vx-eslide"');
    return '<div class="vx-wrap" id="slide-' + (i + 1) + '"><div class="vx-num">' + (i + 1) + '</div><div class="vx-frame" style="aspect-ratio:' + canvas.w + '/' + canvas.h + '">' + inner + '</div>'
      + (s.notes ? '<p class="vx-notes">' + esc(s.notes) + '</p>' : '') + '</div>';
  }).join('');
  const css = ':root{' + vars.map((v, i) => '--vx-ds-' + i + ':url("' + assets[v.path] + '")').join(';') + '}\n' + systemCss + '\n' + deckCss;
  const pageCss = 'html,body{margin:0;padding:0}body{background:#e9e8e4;overflow:auto!important}.vx-page{padding:32px clamp(12px,4vw,48px) 64px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f}'
    + '.vx-head{max-width:1100px;margin:0 auto 20px}.vx-title{font:500 28px/1.2 ui-serif,Georgia,serif;margin:0 0 4px;letter-spacing:0;text-transform:none}.vx-head span{color:#6b6b6b;font-size:12.5px}'
    + '.vx-wrap{max-width:1100px;margin:0 auto 28px}.vx-frame{position:relative;overflow:hidden;border-radius:8px;box-shadow:0 2px 14px rgba(0,0,0,.14);container-type:inline-size}'
    + '.vx-canvas{position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(var(--vx-k,0.5));overflow:hidden}.vx-eslide{position:absolute;inset:0;overflow:hidden;container-type:inline-size}'
    + '.vx-eslide .el{position:absolute;box-sizing:border-box;margin:0;display:flex;flex-direction:column;line-height:1.25;overflow:hidden}'
    + '.vx-notes{margin:8px 4px 0;font-size:13px;color:#555;white-space:pre-wrap}.vx-num{font-size:12px;color:#8a8f98;margin:0 4px 6px}'
    + '@media (prefers-color-scheme:dark){body{background:#151515}.vx-page{color:#e6e6e6}.vx-notes{color:#aaa}}@media print{body{background:#fff}.vx-page{padding:0}.vx-wrap{break-after:page;margin:0}.vx-frame{box-shadow:none;border-radius:0}.vx-head,.vx-num{display:none}}';
  const fit = '<script>(function(){function fit(){document.querySelectorAll(".vx-frame").forEach(function(f){var c=f.querySelector(".vx-canvas");if(c)c.style.setProperty("--vx-k",String(f.clientWidth/' + canvas.w + '))})}'
    + 'addEventListener("resize",fit);addEventListener("beforeprint",fit);if(window.ResizeObserver)new ResizeObserver(fit).observe(document.documentElement);fit()})();</script>';
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + css + '</style><style>' + pageCss + '</style></head><body><div class="vx-page">'
    + '<div class="vx-head"><div class="vx-title">' + esc(title) + '</div><span>' + count + ' slide' + (count === 1 ? '' : 's') + (when ? ' \u00b7 ' + esc(when) : '') + (kit ? ' \u00b7 ' + esc(kit.name) : '') + '</span></div>'
    + slides + '</div>' + fit + '</body></html>';
}

/** A deck as a page of its own: every slide as a 16:9 (or 4:3) section (in its design system when it has one), its notes under it. */
export function deckPage(deck, {title = 'Untitled deck', date = '', designSystem, kit, assets} = {}) {
  if (hasHtml(deck)) return htmlDeckPage(deck, {title, date, kit, assets});
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const look = deckLook(deck.theme, designSystem === undefined ? deck.system : designSystem);
  const width = deckW(deck);
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_CSS + '</style></head><body>'
    + '<header><h1>' + esc(title) + '</h1><span>' + deck.slides.length + ' slide' + (deck.slides.length === 1 ? '' : 's') + (when ? ' \u00b7 ' + esc(when) : '') + (look.system ? ' \u00b7 ' + esc(look.system) : '') + '</span></header>'
    + (deck.slides.length ? '' : '<p class="empty">This presentation has no slides yet.</p>')
    + deck.slides.map((s, i) => '<div class="wrap" id="slide-' + (i + 1) + '"><div class="num">' + (i + 1) + '</div>' + slideHtml(s, look, width) + (s.notes ? '<p class="notes">' + esc(s.notes) + '</p>' : '') + '</div>').join('') + '</body></html>';
}

const htmlPreview = (html, width, look) => {
  const head = html.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1];
  const lines = htmlText(head ?? html).split('\n');
  const t = lines.join(' ').slice(0, 140);
  return t ? [{k: 'text', x: Math.round(width * 0.07), y: 330, w: Math.round(width * 0.8), h: 240, t, size: 72, color: look.fg}] : [];
};
/** The first slide as the Artifacts page's card draws it: the look and a few boxes. */
export function deckPreview(deck) {
  const s = deck.slides[0];
  const look = slideLook(deckLook(deck.theme, deck.system), s);
  return {
    count: deck.slides.length,
    ...(deck.size === '4:3' ? {size: '4:3'} : {}),
    theme: {bg: look.bg, fg: look.fg, accent: look.accent, font: deck.system ? 'sans' : deck.theme.font},
    ...(s?.html ? {html: true} : {}),
    // An HTML slide (slides-html.js) shows its first heading on the system's ground.
    elements: s?.html ? htmlPreview(s.html, deckW(deck), look) : (s?.elements ?? []).slice(0, 12).map((e) => {
      const st = e.style ?? {};
      const ink = textColor(e, look);
      return {k: e.kind, x: e.x, y: e.y, w: e.w, h: e.h, ...(e.kind === 'text' || e.kind === 'shape' ? {t: textOf(e.text).slice(0, 140)} : {}), ...(e.kind === 'chart' ? {t: e.chart.title, chart: e.chart.kind} : {}),
        ...(st.size ? {size: st.size} : {}), ...(st.bold ? {bold: true} : {}), ...(st.align ? {align: st.align} : {}), ...(ink ? {color: ink} : {}), ...(st.fill ? {fill: fill(st.fill, look)} : {}), ...(st.shape ? {shape: st.shape} : {}), ...(st.list ? {list: st.list} : {})};
    }),
  };
}

// ------------------------------------------------------------------------ checks

const CHAR = 0.52;
/** About how many lines a text takes in a box `inner` units wide at a size (word wrap). */
function wrapLines(text, inner, size, bold) {
  const per = size * (bold ? CHAR + 0.05 : CHAR);
  let lines = 0;
  for (const para of String(text).split('\n')) {
    let line = 0;
    lines++;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const wpx = word.length * per;
      if (line && line + per + wpx > inner) { lines++; line = wpx; } else line += (line ? per : 0) + wpx;
      while (line > inner) { lines++; line -= inner; }
    }
  }
  return lines;
}
/** About how tall an element's text is (slide units), and how many lines it takes. */
export function textHeight(e) {
  const st = e.style ?? {};
  const size = st.size ?? 32;
  const items = textOf(e.text).split('\n').filter((l) => l.trim());
  const inner = Math.max(10, e.w - 20 - (st.list ? size * 1.3 : 0));
  const lines = items.reduce((n, l) => n + wrapLines(l, inner, size, st.bold), 0);
  return {lines, height: Math.round(lines * size * (e.role === 'stat' ? 1.05 : 1.25) + (st.list ? items.length * size * 0.5 : 0) + 12)};
}

/**
 * What to fix before the person sees it: text that overflows its box, text under 20 units (24px
 * on a 1920 slide), more than 7 lines in a list, a table taller than its box, an element off the
 * slide, text with too little contrast on its background. Short sentences, at most 30.
 */
export function deckChecks(deck, system, files = null, measured = {}) {
  const look0 = deckLook(deck.theme, system === undefined ? deck.system : system);
  const width = deckW(deck);
  const out = [];
  deck.slides.forEach((s, i) => {
    const look = slideLook(look0, s);
    const at = 'Slide ' + (i + 1) + ' (' + s.id + ')';
    for (const e of s.elements) {
      const words = textOf(e.text ?? '').replace(/\s+/g, ' ').trim();
      const name = words ? '"' + (words.length > 32 ? words.slice(0, 31) + '\u2026' : words) + '"' : 'element ' + e.id;
      if (e.x < -2 || e.y < -2 || e.x + e.w > width + 2 || e.y + e.h > H + 2) out.push(at + ': ' + name + ' runs off the slide (x ' + e.x + ', y ' + e.y + ', w ' + e.w + ', h ' + e.h + ' in ' + width + ' x ' + H + ').');
      if ((e.kind === 'text' || e.kind === 'shape') && words) {
        const size = e.style?.size ?? 32;
        const {lines, height} = textHeight(e);
        if (height > e.h + 16) out.push(at + ': ' + name + ' needs about ' + height + ' units of height (' + lines + ' lines at ' + size + ') but its box is ' + e.h + ': cut words, split the slide, or make the box taller.');
        if (size < 20) out.push(at + ': ' + name + ' is ' + size + ' units: nothing under 20 reads from the back of a room.');
        if (e.style?.list && textOf(e.text).split('\n').filter((l) => l.trim()).length > 7) out.push(at + ': ' + name + ' has more than 7 lines: make it a table, cards or two slides.');
        const ink = textColor(e, look) ?? look.fg;
        const back = e.kind === 'shape' ? fill(e.style?.fill, look) ?? look.accent : e.style?.fill ? fill(e.style.fill, look) : look.bg;
        if (HEX.test(ink) && HEX.test(back) && contrast(ink, back) < (size >= 48 ? 3 : 4.5)) out.push(at + ': ' + name + ' has a contrast of ' + contrast(ink, back).toFixed(1) + ':1 on its background: use a darker or lighter text colour.');
      }
      if (e.kind === 'table') {
        const size = e.style?.size ?? 28;
        const cols = e.rows[0]?.length || 1;
        const inner = e.w / cols - size;
        const height = e.rows.reduce((sum, r) => sum + Math.max(...r.map((c) => wrapLines(textOf(c), inner, size, false))) * size * 1.25 + size * 0.7, 0);
        if (height > e.h + 16) out.push(at + ': the table needs about ' + Math.round(height) + ' units of height but its box is ' + e.h + ': fewer rows, a smaller size (24 at least), or two slides.');
      }
    }
  });
  return [...out, ...htmlChecks(deck, files, measured)].slice(0, 30);
}

// --------------------------------------------------------------------- the kind

export const SLIDES_DESCRIPTION = 'Slides: a 16:9 (or 4:3) deck the person edits with you, presents with speaker notes, and downloads as PowerPoint or PDF (a talk, a pitch, a lesson, a review). '
  + 'Before you make or substantially change a deck, read its guide artifact-slides (the skill tool, or the artifact tool with action guide): it holds the deck design rules (story, one idea per slide, type, colour, layouts, charts, notes). '
  + 'create {title, markdown, theme, size} makes a deck; slides are separated by lines of ---. In a slide: # Title, ## subtitle, - bullets (1. numbered), plain lines, ### headings (2 to 4 make a row of cards), '
  + 'lines "- **41%** caption" (2 to 4 make big numbers), > a quote (then -- who said it), ![alt](https://...) an image (an .mp4, .webm, YouTube or Vimeo link plays as a video), | a | table |, '
  + 'a ```chart block of JSON {"kind":"bar|line|area|pie","title":"...","labels":[...],"series":[{"name":"...","values":[...]}],"unit":"%"}, a line || between two columns, '
  + 'directives <!-- layout: title|title_body|two_column|section|image|chart|quote|stats|cards|blank -->, <!-- bg: invert|accent|muted|#hex -->, <!-- transition: fade|push -->, <!-- build --> (one click per element or line when presenting), '
  + 'and last a line "Notes: ..." for the speaker notes. Themes: ' + Object.keys(THEMES).join(', ') + '. '
  + 'When the deck has a design system (read gives designSystem), its colours, fonts and radius draw every slide: use fill primary, accent or muted and its colours, no other palette. '
  + 'read {id} gives each slide (id, layout, Markdown, elements with x, y, w, h in a 1600x900 space, 1200x900 for 4:3), the open comment threads, and checks (text that overflows its box, small text, low contrast): fix every check. Read before you edit: the person may have changed it. '
  + 'edit {id, ops, label}: replace_slide {slide, markdown}, insert_slide {after: a slide id, start or end; markdown}, delete_slide {slide}, move_slide {slide, to: position}, style_slide {slide, bg, transition, build}, set_theme {theme}, set_size {size}, '
  + 'set_element {slide, element, text (Markdown) | table | chart | src | x | y | w | h | style}, add_element {slide, kind, ...}, delete_element {slide, element}, set_notes {slide, notes}. The result has checks too. '
  + 'reply {id, comment, text, resolve} answers a comment thread (the person @mentions you on a slide); resolve true when done. Every edit is a version the person can go back to. '
  + 'DESIGN SYSTEM DECKS: when read gives designSystem.html, the system ships its own stylesheet, fonts, logo and pictures, and Markdown slides cannot show them: write every slide in HTML instead. '
  + 'Read the system first (design_system read README.md). Then one edit: set_frame {frame} once (what every slide shares: the ground, the footer with the logo; {{slide}} is where each slide goes, {{nn}} and {{count}} the slide number), '
  + 'then insert_slide {after, html} (or replace_slide {slide, html}) with one <section class="...">...</section> per slide, built from the system\'s classes and the component examples in designSystem.html.components, '
  + 'on the canvas designSystem.html.canvas (px). A system file is ds:<path>: <img src="ds:assets/Logos/x.svg" alt="...">, style="--deck-bg:url(\'ds:assets/Backgrounds/y.png\')". '
  + 'The system CSS is loaded for you; rules of your own go in set_css {css}. Speaker notes: an <aside> as the last child of the section. No <script>. Fix every check after each edit.';

function slidesResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this deck as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you made or changed.', ...extra};
}
const anchorOf = (slide, element) => (okId(slide) ? slide + (okId(element) ? '/' + element : '') : '');
const anchorParts = (blockId) => { const [slide = '', element = ''] = String(blockId ?? '').split('/'); return {slide, element}; };

/** The address of a design system's files for a deck in the app: append the encoded path (cacheable: the version changes when the system does). */
export const fileBase = (kit) => '/api/artifacts/design-systems/file?id=' + encodeURIComponent(kit.id) + '&v=' + encodeURIComponent(kit.version) + '&path=';
/** What the agent gets of a design system's HTML kit (read): its canvas, its components' markup and its pictures, about 14 KB at most. */
export function kitForAgent(kit) {
  if (!kit) return null;
  let budget = 14_000;
  const components = [];
  for (const c of [...kit.components].sort((a, b) => (b.html.length ? 1 : 0) - (a.html.length ? 1 : 0))) {
    const entry = {name: c.name, summary: c.summary, ...(c.html.length ? {html: c.html} : {})};
    const size = JSON.stringify(entry).length;
    if (size > budget) { if (budget > 300) components.push({name: c.name, summary: c.summary}); budget -= 200; continue; }
    budget -= size;
    components.push(entry);
  }
  return {canvas: kit.canvas, components, pictures: kit.assets.map((a) => ({group: a.group, files: a.paths.slice(0, 12).map((p) => 'ds:' + p)})),
    howTo: 'Write each slide as one <section> in HTML with these classes (the system CSS and fonts are loaded for you), set the frame once (set_frame) with the footer and logo, and use ds:<path> for its files. Read README.md for its rules first (design_system read).'};
}

export function createKind({service, where, ask, comments, designSystemOf = async () => null, designSystemKit = async () => null, designSystemFile = null}) {
  const store = () => {
    const s = service();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a deck.', 409);
    return {view: out.artifact, deck: parseDeck(out.bytes.toString('utf8'))};
  }
  const systemOf = async (id) => { try { return cleanSystem(await designSystemOf(id)); } catch { return null; } };
  const kitOf = async (id, deck) => { try { return await designSystemKit(id, deck?.size); } catch { return null; } };
  // What the editor measured on HTML slides (text past the slide or its box), by deck: {revision, slides: {id: [what]}}.
  const measured = new Map();
  const measuredOf = (view) => { const m = measured.get(view.id); return m && m.revision === view.revision ? m.slides : {}; };
  const checksOf = (view, deck, system, kit) => deckChecks(deck, system, kit?.files ?? null, measuredOf(view));
  const kitForPage = (kit) => (kit ? {id: kit.id, name: kit.name, css: kit.css, canvas: kit.canvas, base: fileBase(kit)} : null);
  const stampOf = async (view, system) => view.revision + '.' + await comments.stamp(view.id) + '.' + ((system === undefined ? await systemOf(view.id) : system)?.id ?? '');
  // The charts drawn at slide scale in each slide's look, by element id (the editor shows them as they are).
  const charts = (deck, system) => {
    const look = deckLook(deck.theme, system === undefined ? deck.system : system);
    return Object.fromEntries(deck.slides.flatMap((s) => s.elements.filter((e) => e.kind === 'chart').map((e) => [e.id, slideChartSvg(e.chart, e.w, e.h, slideLook(look, s))])));
  };
  const templates = (deck) => Object.fromEntries(LAYOUTS.map((l) => [l, layoutSlide(l, deckW(deck))]));
  const withComments = async (id) => (await comments.list(id)).map((c) => ({...c, ...anchorParts(c.blockId)}));

  async function create({title, markdown, theme, size, projectId = '', sessionId, author, label}) {
    const slides = markdown ? mdSlides(markdown, size === '4:3' ? 1200 : W) : [];
    const deck = parseDeck({theme: theme ?? 'light', size, slides});
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled deck', type: TYPE, content: deckText(deck), projectId, sessionId, author, label});
    if (sessionId) await comments.setSession(view.id, sessionId);
    return view;
  }
  const where2 = (slide, element) => (slide ? ' on slide ' + slide + (element ? ' (element ' + element + ')' : '') : '');

  function tool() {
    return {
      name: TOOL,
      description: SLIDES_DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the deck id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        theme: {type: 'string', enum: Object.keys(THEMES), description: 'create: the theme (default light).'},
        size: {type: 'string', enum: ['16:9', '4:3'], description: 'create: the slide shape (default 16:9; 4:3 only when asked).'},
        markdown: {type: 'string', description: 'create: the whole deck in Markdown, slides separated by --- lines.'},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['replace_slide', 'insert_slide', 'delete_slide', 'move_slide', 'set_theme', 'style_slide', 'set_size', 'set_element', 'add_element', 'delete_element', 'set_notes', 'set_frame', 'set_css']},
          slide: {type: 'string', description: 'A slide id.'},
          after: {type: 'string', description: 'insert_slide: a slide id, or start or end.'},
          to: {type: 'number', description: 'move_slide: the new position, 1 is first.'},
          markdown: {type: 'string', description: 'replace_slide, insert_slide: slides in Markdown.'},
          html: {type: 'string', description: 'replace_slide, insert_slide, in a deck with a design system: slides in HTML, one <section>...</section> each (an <aside> inside is the notes).'},
          frame: {type: 'string', description: 'set_frame: HTML around every slide (ground, footer, logo), with {{slide}} where the slide goes; {{n}}, {{nn}}, {{count}}, {{title}} are filled in.'},
          css: {type: 'string', description: 'set_css: the deck\'s own CSS rules, shared by its HTML slides (the design system CSS is already loaded).'},
          theme: {type: 'string', enum: Object.keys(THEMES)},
          size: {type: 'string', enum: ['16:9', '4:3'], description: 'set_size: the slide shape; elements keep their places in proportion.'},
          bg: {type: 'string', description: 'style_slide: the slide background, default, invert, accent, muted or #rrggbb.'},
          transition: {type: 'string', enum: TRANSITIONS, description: 'style_slide: how Present moves onto this slide.'},
          build: {type: 'boolean', description: 'style_slide: true shows the slide one element (or list line) per click when presenting.'},
          element: {type: 'string', description: 'set_element, delete_element: an element id.'},
          kind: {type: 'string', enum: ['text', 'shape', 'image', 'video', 'table', 'chart'], description: 'add_element: what it is.'},
          text: {type: 'string', description: 'set_element, add_element: the text in Markdown (one line per bullet).'},
          src: {type: 'string', description: 'add_element, set_element: an image https URL; a video: an https link to an .mp4 or .webm file, or a YouTube or Vimeo page.'},
          table: {type: 'string', description: 'add_element, set_element of a table: its rows as a Markdown table (| a | b | lines; a |---| line after the first makes it a header).'},
          chart: {type: 'string', description: 'add_element, set_element: a chart as JSON.'},
          x: {type: 'number'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'},
          style: {type: 'object', additionalProperties: false, description: 'set_element, add_element: style to merge.', properties: {
            size: {type: 'number', description: 'Font size in the slide space (body 28 to 36, titles 52 to 60, never under 20).'},
            bold: {type: 'boolean'}, italic: {type: 'boolean'},
            color: {type: 'string', description: 'Text colour, #rrggbb, accent or primary.'},
            align: {type: 'string', enum: ['left', 'center', 'right']},
            fill: {type: 'string', description: 'Background or shape colour, #rrggbb, accent, primary or muted.'},
            shape: {type: 'string', enum: SHAPES},
            list: {type: 'string', enum: ['bullet', 'number', 'none']},
          }},
          notes: {type: 'string', description: 'set_notes: the speaker notes.'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Slides need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const view = await create({title: args.title, markdown: args.markdown ?? '', theme: args.theme, size: args.size, projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          const {deck} = await load(view.id);
          return slidesResult(view, {slides: deck.slides.map((x, i) => ({id: x.id, n: i + 1, layout: x.layout})), checks: checksOf(view, deck, await systemOf(view.id), await kitOf(view.id, deck))});
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, deck} = await load(id);
          const system = await systemOf(id);
          const open = (await withComments(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, slide: c.slide, element: c.element || undefined, quote: c.quote || undefined, messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))}));
          const kit = await kitOf(id, deck);
          const html = kitForAgent(kit);
          return {id, title: view.title, version: view.version, theme: deck.theme.name, size: deck.size ?? '16:9', ...(system ? {designSystem: {...system, ...(html ? {html} : {})}} : {}),
            ...(kit || hasHtml(deck) ? {canvas: kit?.canvas ?? null, frame: deck.frame ?? '', css: deck.css ?? ''} : {}),
            ...(html && !hasHtml(deck) ? {next: 'This deck uses the design system "' + kit.name + '": write its slides in HTML (set_frame, then insert_slide with html), not Markdown. Read its README.md first (design_system read).'} : {}),
            slides: deck.slides.map((s, i) => (s.html ? {id: s.id, n: i + 1, layout: 'html', html: s.html, ...(s.notes ? {notes: s.notes} : {})} : {id: s.id, n: i + 1, layout: s.layout, markdown: slideMd(s),
              elements: s.elements.map((e) => ({id: e.id, kind: e.kind, ...(e.role ? {role: e.role} : {}), x: e.x, y: e.y, w: e.w, h: e.h, ...(e.kind === 'text' || e.kind === 'shape' ? {text: inlineMd(e.text).slice(0, 200)} : {})}))})), openComments: open,
            checks: checksOf(view, deck, system, kit)};
        }
        if (args.action === 'edit') {
          let touched = [];
          let after = null;
          // The tool's style list "none" clears a list.
          const ops = Array.isArray(args.ops) ? args.ops.map((o) => (o?.style?.list === 'none' ? {...o, style: {...o.style, list: undefined}} : o)) : args.ops;
          const system = await systemOf(id);
          const out = await store().transform(id, (before, view) => {
            if (view.type !== TYPE || !isDeckText(before)) throw bad('This artifact is not a deck: use the artifact tool.');
            const deck = withSystem(parseDeck(before), system);
            touched = applyAgentOps(deck, ops);
            after = deck;
            return deckText(deck);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          return slidesResult(view, {changedSlides: touched, checks: after ? checksOf(view, after, system, await kitOf(id, after)) : []});
        }
        if (args.action === 'reply') {
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {deck: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit or reply.');
      },
    };
  }

  function routes(route, body) {
    const base = '/api/artifacts/' + TYPE;
    const full = async (view, deck) => { const system = await systemOf(view.id); return {stamp: await stampOf(view, system), artifact: view, deck, designSystem: system, kit: kitForPage(await kitOf(view.id, deck)), comments: await withComments(view.id), charts: charts(deck, system), templates: templates(deck)}; };
    route(base, ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, deck} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {...await full(view, deck), themes: THEMES, sessionId: (await comments.sessionOf(id)) ?? view.sessionId ?? null};
    });
    route(base + '/create', ['POST'], async (request) => {
      const input = await body(request);
      const view = await create({title: input.title, markdown: typeof input.markdown === 'string' ? input.markdown : '', theme: typeof input.theme === 'string' ? input.theme : undefined, size: input.size === '4:3' ? '4:3' : undefined, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      const {deck} = await load(view.id);
      return {...await full(view, deck), themes: THEMES};
    });
    route(base + '/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view = null;
      let deck = null;
      if (Array.isArray(input.ops) && input.ops.length) {
        const system = await systemOf(id);
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a deck.', 409);
          deck = withSystem(parseDeck(before), system);
          applyEditorOps(deck, input.ops);
          return deckText(deck);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !deck) { const got = await load(id); view ??= got.view; deck ??= got.deck; }
      const system = await systemOf(id);
      return {stamp: await stampOf(view, system), artifact: view, deck, designSystem: system, kit: kitForPage(await kitOf(id, deck)), charts: charts(deck, system), templates: templates(deck)};
    });
    // What the editor measured on the HTML slides of a version: text that runs past the slide or its box (the agent's checks).
    route(base + '/measure', ['POST'], async (request) => {
      const input = await body(request);
      const {view} = await load(String(input.id ?? ''));
      if (Number(input.revision) !== view.revision) return {kept: false};
      const slides = {};
      for (const [k, v] of Object.entries(input.slides && typeof input.slides === 'object' ? input.slides : {}).slice(0, MAX_SLIDES)) {
        if (okId(k) && Array.isArray(v)) slides[k] = v.slice(0, 6).map((x) => oneLine(x, 160)).filter(Boolean);
      }
      measured.set(view.id, {revision: view.revision, slides});
      if (measured.size > 200) measured.delete(measured.keys().next().value);
      return {kept: true};
    });
    // The deck (or one of its versions) as a PowerPoint or PDF file, in its design system when it has one.
    // HTML slides (slides-html.js) are drawn by the browser: for a PowerPoint the editor sends each
    // one's text boxes, shapes and pictures as it drew them (POST shapes, slides-export.js cleanShapes),
    // for a PDF each one as a picture (POST pictures); both are kept for the version so the apps'
    // downloads (GET) show the same. Without either, a slide is its text in the deck's colours.
    const sentFor = new Map();
    const exportOf = async ({id, format, version, sent, shapes}) => {
      if (format !== 'pptx' && format !== 'pdf') throw bad('format is pptx or pdf.');
      const out = await store().bytes(id, version);
      if (out.artifact.type !== TYPE) throw bad('This artifact is not a deck.', 409);
      const deck = parseDeck(out.bytes.toString('utf8'));
      const system = version ? deck.system ?? null : await systemOf(id);
      const title = out.artifact.title || 'Untitled deck';
      if (hasHtml(deck)) {
        const key = id + '@' + out.number;
        const kept = sentFor.get(key) ?? {};
        if (sent || shapes) {
          sentFor.delete(key); sentFor.set(key, {pictures: sent ?? kept.pictures, shapes: shapes ?? kept.shapes});
          if (sentFor.size > 30) sentFor.delete(sentFor.keys().next().value);
        }
        const pics = sent ?? kept.pictures ?? {};
        const drawn = format === 'pptx' ? shapes ?? kept.shapes : null;
        const width = deckW(deck);
        deck.slides = deck.slides.map((s) => {
          if (!s.html) return s;
          const items = drawn?.slides.get(s.id);
          if (items) return {...s, html: undefined, layout: 'blank', elements: [], shapes: items.map((it) => (it.t === 'pic' ? {...it, src: drawn.media.get(it.m)} : it))};
          const src = pics[s.id];
          if (src) return {...s, html: undefined, layout: 'blank', elements: [cleanElement({kind: 'image', x: 0, y: 0, w: width, h: H, src, alt: htmlText(s.html).split('\n')[0] ?? ''})]};
          const lines = htmlText(s.html).split('\n');
          return {...mdSlide('# ' + (lines[0] ?? '') + '\n' + lines.slice(1, 9).map((l) => '- ' + l).join('\n'), {width, keepId: s.id}), notes: s.notes};
        });
      }
      const bytes = format === 'pptx' ? await deckPptx(deck, {title, system, fetchImage}) : await deckPdf(deck, {title, system, fetchImage});
      return {bytes, title};
    };
    // GET (the apps) uses what the editor last sent for that version; POST {id, format, version, pictures | shapes} sends it.
    route(base + '/export', ['GET', 'POST'], async (request, url) => {
      if (request.method === 'GET') {
        const format = url.searchParams.get('format');
        const {bytes, title} = await exportOf({id: url.searchParams.get('id') ?? '', format, version: Number(url.searchParams.get('version')) || undefined});
        return fileResponse(bytes, title, format);
      }
      const input = await body(request);
      let sent;
      for (const [k, v] of Object.entries(input.pictures && typeof input.pictures === 'object' ? input.pictures : {}).slice(0, MAX_SLIDES)) {
        if (okId(k) && typeof v === 'string' && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= 3_000_000) (sent ??= {})[k] = v;
      }
      const shapes = input.shapes && typeof input.shapes === 'object' ? cleanShapes(input.shapes, input.size === '4:3' ? 1200 : 1600) : undefined;
      const format = input.format;
      const {bytes, title} = await exportOf({id: String(input.id ?? ''), format, version: Number(input.version) || undefined, sent, shapes});
      return fileResponse(bytes, title, format);
    });
    function fileResponse(bytes, title, format) {
      const name = (title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Deck') + '.' + format;
      return new Response(bytes, {headers: {'content-type': format === 'pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'application/pdf',
        'content-disposition': 'attachment; filename="' + name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '') + '"; filename*=UTF-8\'\'' + encodeURIComponent(name),
        'x-content-type-options': 'nosniff', 'cache-control': 'no-store'}});
    }
    route(base + '/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a deck.', 409);
      const text = deckText(withSystem(parseDeck(old.bytes.toString('utf8')), await systemOf(id)));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route(base + '/comment', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') thread = await comments.add(id, {blockId: anchorOf(input.slide, input.element), quote: input.quote, text: input.text, name});
      else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const at = anchorParts(thread.blockId);
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Slides comment] ' + (name || 'The person') + ' mentioned you in a comment on the deck "' + view.title + '" (deck id ' + id + ')' + where2(at.slide, at.element) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the deck (slides tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await withComments(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route(base + '/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const slide = okId(input.slide) ? input.slide : '';
      const asked = await ask(view, '[Slides request] About the deck "' + view.title + '" (deck id ' + id + ')' + where2(slide, okId(input.element) ? input.element : '') + ':\n\n' + text
        + '\n\nRead the deck (slides tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {deck} = await load(id); return deckPreview(deck); } catch { return null; }
  }
  // The page: in the design system given by the caller when there is one, else the deck's own copy of it.
  const page = (text, meta) => deckPage(parseDeck(text), meta);
  /**
   * What the page of a deck with HTML slides needs beyond its JSON: the design system's kit and the
   * files it names as data: URLs (render.js passes them to page). {} for other decks.
   */
  async function pageExtra(id, text) {
    const deck = parseDeck(text);
    if (!hasHtml(deck)) return {};
    const kit = await kitOf(id, deck);
    if (!kit || !designSystemFile) return {kit};
    const assets = {};
    let total = 0;
    const known = new Set(kit.files);
    for (const p of dsPaths([kit.css, deck.css ?? '', deck.frame ?? '', ...deck.slides.map((s) => s.html ?? '')].join('\n'))) {
      if (!known.has(p) || total > 40_000_000) continue;
      try { const f = await designSystemFile(kit.id, p); total += f.bytes.length; assets[p] = 'data:' + f.mime + ';base64,' + f.bytes.toString('base64'); } catch { /* a missing file is left out; the checks name it */ }
    }
    return {kit, assets};
  }
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page, pageExtra};
}
