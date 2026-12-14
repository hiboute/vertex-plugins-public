/**
 * artifacts/kinds/slides-html.js: slides written in HTML, for decks that use a design system.
 *
 * A Markdown slide (slides.js) is a set of positioned boxes in the deck's colours: a design system
 * reduced to six colours and two font names. A deck made with a design system that ships its own
 * stylesheet (tokens.css, components/bundle.css), fonts, logos and pictures is written the way
 * Claude's Slides write one: each slide is one <section> of ordinary HTML that uses the system's
 * classes, on a fixed canvas (the system's stage, or 1920 x 1080), with a deck stylesheet (`css`)
 * and a frame (`frame`: what every slide shares, its ground, footer and logo) around it.
 *
 *   deck.css     the deck's own CSS rules, shared by its slides (no @import)
 *   deck.frame   HTML around every slide: {{slide}} is where the slide goes, {{n}}, {{nn}} (01),
 *                {{count}} and {{title}} are filled in
 *   slide.html   one <section ...>...</section>; an <aside> as its last child is the speaker notes
 *
 * A design system's file is named `ds:<path in the system>` (ds:assets/Logos/logo.svg) in a slide,
 * the frame or the CSS; it is drawn from the system's own file. A slide is shown in a frame with no
 * script (sandbox="allow-same-origin"): scripts, event attributes, forms and embedded frames are
 * removed here anyway, so the same HTML is safe in a page, an export and the apps.
 */

export const CANVAS = {w: 1920, h: 1080};
export const MAX_SLIDE_HTML = 40_000;
export const MAX_DECK_CSS = 60_000;
export const MAX_FRAME = 12_000;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});

// --------------------------------------------------------------------- cleaning

const DATA_URL = /^data:(?:image\/(?:png|jpe?g|gif|webp|svg\+xml)|font\/(?:woff2?|ttf|otf)|application\/font-woff2?)[;,]/i;
/** A URL a slide may use: a design system file (ds:), a data: picture or font, an https link or a #fragment. */
export function okUrl(v) {
  const s = String(v ?? '').trim().replace(/^['"]|['"]$/g, '');
  if (!s) return false;
  if (/^ds:[^\s'"()<>\\]+$/i.test(s)) return true;
  if (/^#[\w-]*$/.test(s)) return true;
  if (DATA_URL.test(s)) return true;
  return /^https:\/\/[^\s'"<>\\]+$/i.test(s);
}

/** CSS a deck may carry: no @import, no expression(), no </style, url() only to what okUrl allows. */
export function cleanCss(input, max = MAX_DECK_CSS) {
  let s = String(input ?? '').replace(/\r\n?/g, '\n');
  if (!s.trim()) return '';
  if (s.length > max) throw bad('The CSS is at most ' + max + ' characters.');
  s = s.replace(/<\/?style[^>]*>/gi, '').replace(/<!--|-->/g, '');
  s = s.replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, '(').replace(/(?:java|vb)script\s*:/gi, '').replace(/behavio(u)?r\s*:/gi, '').replace(/-moz-binding\s*:/gi, '');
  s = s.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (m, q, u) => (okUrl(u) ? 'url("' + u.trim() + '")' : 'none'));
  return s.trim();
}

const DROP_WITH_CONTENT = ['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript', 'template', 'title', 'head', 'textarea', 'select'];
const DROP_TAG = ['html', 'body', 'base', 'link', 'meta', 'form', 'input', 'button', 'option', 'portal', 'slot'];
const URL_ATTRS = /^(?:src|href|poster|xlink:href|action|formaction|background|data)$/i;

/** An HTML fragment cleaned: no script, event attribute, frame, form or unsafe link; <style> kept with clean CSS when keepStyle. */
export function cleanMarkup(input, {max = MAX_SLIDE_HTML, keepStyle = true} = {}) {
  let s = String(input ?? '').replace(/\r\n?/g, '\n');
  if (s.length > max) throw bad('A slide\'s HTML is at most ' + max + ' characters: split it into two slides, or move shared rules to the deck CSS (set_css).');
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<!doctype[^>]*>/gi, '');
  const styles = [];
  if (keepStyle) s = s.replace(/<style[^>]*>([\s\S]*?)<\/style\s*>/gi, (_m, css) => { styles.push(cleanCss(css)); return '\u0000STYLE' + (styles.length - 1) + '\u0000'; });
  for (const tag of DROP_WITH_CONTENT) s = s.replace(new RegExp('<' + tag + '\\b[\\s\\S]*?<\\/' + tag + '\\s*>', 'gi'), '').replace(new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi'), '');
  for (const tag of DROP_TAG) s = s.replace(new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi'), '');
  // Attributes: drop on*, srcset, and URLs that are not allowed; clean inline styles.
  s = s.replace(/<([a-z][a-z0-9-]*)(\s[^<>]*?)?(\/?)>/gi, (_m, tag, attrs = '', self) => {
    const out = [];
    const re = /([^\s"'=<>\/`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(attrs))) {
      const name = m[1];
      const value = m[2] ?? m[3] ?? m[4];
      const low = name.toLowerCase();
      if (low.startsWith('on') || low === 'srcset' || low === 'imagesrcset' || low === 'is' || low === 'autofocus') continue;
      if (URL_ATTRS.test(low)) { if (value !== undefined && okUrl(value)) out.push(low + '="' + value.trim().replace(/"/g, '&quot;') + '"'); continue; }
      if (low === 'style') { const css = cleanCss(value ?? '', 4000).replace(/"/g, "'"); if (css) out.push('style="' + css + '"'); continue; }
      if (value === undefined) out.push(name);
      else out.push(name + '="' + value.replace(/"/g, '&quot;') + '"');
    }
    return '<' + tag + (out.length ? ' ' + out.join(' ') : '') + (self ? ' /' : '') + '>';
  });
  s = s.replace(/\u0000STYLE(\d+)\u0000/g, (_m, i) => (styles[Number(i)] ? '<style>' + styles[Number(i)] + '</style>' : ''));
  return s.trim();
}

/** Text from HTML: tags dropped, entities decoded, spaces collapsed. */
export function htmlText(html) {
  return String(html ?? '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|section)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&middot;/g, '·').replace(/&times;/g, '×').replace(/&rarr;/g, '→')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/**
 * Slides from HTML: one per <section>, cleaned; an <aside> in a section is its speaker notes. HTML
 * with no <section> is one slide.
 * @returns [{html, notes}]
 */
export function splitSections(input) {
  const s = String(input ?? '').trim();
  if (!s) return [];
  const found = [];
  const re = /<section\b[^>]*>[\s\S]*?<\/section\s*>/gi;
  let m;
  while ((m = re.exec(s))) found.push(m[0]);
  const parts = found.length ? found : ['<section>' + s + '</section>'];
  return parts.map((part) => {
    let notes = '';
    const html = part.replace(/<aside\b[^>]*>([\s\S]*?)<\/aside\s*>/gi, (_x, inner) => { notes += (notes ? '\n' : '') + htmlText(inner); return ''; });
    const clean = cleanMarkup(html);
    if (!/^<section\b/i.test(clean)) throw bad('A slide is one <section>...</section>.');
    return {html: clean, notes: notes.slice(0, 20_000)};
  });
}

/** One stored slide's HTML (a single <section>), cleaned; '' when there is none. */
export function cleanSlideHtml(input) {
  if (typeof input !== 'string' || !input.trim()) return '';
  try { return splitSections(input)[0]?.html ?? ''; } catch { return ''; }
}

/** The deck's frame, cleaned: {{slide}} is kept (added at the end when it is missing). */
export function cleanFrame(input) {
  if (typeof input !== 'string' || !input.trim()) return '';
  if (input.length > MAX_FRAME) throw bad('The frame is at most ' + MAX_FRAME + ' characters.');
  const out = cleanMarkup(input, {max: MAX_FRAME});
  return out.includes('{{slide}}') ? out : out + '{{slide}}';
}

// ---------------------------------------------------------------- design system

/** The design system's files named in a text (ds:<path>), in order, once each. */
export function dsPaths(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(/ds:([^\s'"()<>\\]+)/g)) out.add(m[1]);
  return [...out];
}
/** A text with each ds:<path> replaced by what `to(path)` gives (a URL, or a data: URL). */
export function resolveDs(text, to) {
  return String(text ?? '').replace(/ds:([^\s'"()<>\\]+)/g, (m, path) => to(path) ?? m);
}

/** A path inside the system from a url() in one of its CSS files (base: that file's folder, '' or 'components/'). */
function joinPath(base, rel) {
  const parts = (base + rel).split('/');
  const out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
}
/** A design system CSS file with its relative url()s as ds: paths (absolute and data: URLs kept). */
export function systemCssFile(css, base = '') {
  return String(css ?? '').replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (m, q, u) => {
    const v = u.trim();
    if (!v || /^(?:data:|https?:|#|ds:)/i.test(v) || v.startsWith('/')) return m;
    return 'url("ds:' + joinPath(base, v.split(/[?#]/)[0]) + '")';
  });
}

const pxOf = (v) => { const m = String(v ?? '').trim().match(/^([\d.]+)\s*(px)?$/); return m ? Math.round(Number(m[1])) : null; };
/** The slide canvas a design system draws on: its stage-width/-height (or canvas-*, slide-*) size tokens, else 1920 x 1080. */
export function canvasOf(tokens, size = '16:9') {
  const all = ['size', 'spacing'].flatMap((g) => (Array.isArray(tokens?.[g]?.tokens) ? tokens[g].tokens : []));
  const find = (dim) => all.find((t) => new RegExp('^(?:stage|canvas|slide)-' + dim + '$').test(String(t?.name ?? '')));
  const w = pxOf(find('width')?.value), h = pxOf(find('height')?.value);
  if (w && h && w >= 640 && w <= 4000 && h >= 360 && h <= 3000) return {w, h};
  return size === '4:3' ? {w: 1440, h: 1080} : {...CANVAS};
}

/** The ```html examples of a component README (the system's own markup for it). */
export function htmlExamples(md, max = 1600) {
  return [...String(md ?? '').matchAll(/```html\s*\n([\s\S]*?)```/g)].map((m) => m[1].trim()).filter(Boolean).map((x) => (x.length > max ? x.slice(0, max) + '\n<!-- ... -->' : x));
}

// ----------------------------------------------------------------------- render

/** The frame filled in for one slide (n from 1). */
export function framed(frame, slideHtml, {n = 1, count = 1, title = ''} = {}) {
  const f = frame || '{{slide}}';
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
  return f.replace(/\{\{nn\}\}/g, String(n).padStart(2, '0')).replace(/\{\{n\}\}/g, String(n)).replace(/\{\{count\}\}/g, String(count)).replace(/\{\{title\}\}/g, esc(title)).replace('{{slide}}', () => slideHtml);
}

/** A slide's section with the classes every system expects of the slide on show (active, current). */
export const shown = (html) => String(html ?? '').replace(/^<section\b([^>]*)>/i, (m, attrs) => {
  if (/\sclass\s*=\s*"/i.test(attrs)) return '<section' + attrs.replace(/\sclass\s*=\s*"([^"]*)"/i, (_x, c) => ' class="' + [...new Set((c + ' active current').split(/\s+/).filter(Boolean))].join(' ') + '"') + '>';
  return '<section class="active current"' + attrs + '>';
});

/**
 * One slide as a whole document of its canvas size: the system's CSS, the deck's, the frame around
 * the slide. ds: names are resolved by `to` (a URL in the app, a data: URL in a page or an export).
 */
export function slideDocument({systemCss = '', css = '', frame = '', html = '', n = 1, count = 1, title = '', w = CANVAS.w, h = CANVAS.h, to = () => null, extraHead = ''}) {
  const body = framed(frame, shown(html), {n, count, title});
  return '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<style>html,body{margin:0;padding:0;width:' + w + 'px;height:' + h + 'px;overflow:hidden}body{position:relative;-webkit-font-smoothing:antialiased}</style>'
    + (systemCss ? '<style data-vx-system>' + resolveDs(systemCss, to) + '</style>' : '')
    + (css ? '<style data-vx-deck>' + resolveDs(css, to) + '</style>' : '')
    + extraHead + '</head><body>' + resolveDs(body, to) + '</body></html>';
}

/**
 * What to fix in the HTML slides before the person sees them: a ds: file the system does not have,
 * too many words, no text, a picture with no alt, and what the editor measured (`measured`: by slide
 * id, the text that runs past the slide or its box, as the editor last drew this version).
 */
export function htmlChecks(deck, files = null, measured = {}) {
  const out = [];
  const known = files ? new Set(files) : null;
  const missing = (text, where) => { if (!known) return; for (const p of dsPaths(text)) if (!known.has(p)) out.push(where + ': ds:' + p + ' is not a file of the design system (read its file list: design_system get).'); };
  if (deck.frame !== undefined) missing(deck.frame, 'The frame');
  if (deck.css) missing(deck.css, 'The deck CSS');
  deck.slides.forEach((s, i) => {
    if (!s.html) return;
    const at = 'Slide ' + (i + 1) + ' (' + s.id + ')';
    missing(s.html, at);
    const words = htmlText(s.html).split(/\s+/).filter(Boolean).length;
    if (words > 140) out.push(at + ': ' + words + ' words is too many for one slide: cut it to the claim and its proof, or split it into two slides.');
    if (!htmlText(s.html).trim()) out.push(at + ': the slide has no text.');
    for (const m of s.html.matchAll(/<img\b[^>]*>/gi)) if (!/\salt\s*=/.test(m[0])) out.push(at + ': a picture has no alt text.');
    const over = measured?.[s.id];
    if (Array.isArray(over) && over.length) out.push(at + ': as drawn in the editor, ' + over.slice(0, 4).join('; ') + ': cut words, use fewer items, or split the slide.');
  });
  return out;
}
