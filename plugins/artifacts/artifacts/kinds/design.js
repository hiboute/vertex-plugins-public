/**
 * artifacts/kinds/design.js: the Design kind, as Claude's Design: a canvas of frames (artboards:
 * a phone screen, a desktop page, a social post, a poster, a slide), each holding layers (rects,
 * ellipses, text, images, lines, groups). The person edits it live in the editor (web:
 * design.client.js, iPhone, iPad and Mac: DesignEditorView.swift) and comments on a frame or a
 * layer; the agent reads and edits it with the `design` tool and answers in the comments.
 *
 * Version JSON: {format: 'vx-design', v: 2, pages: [{id, name, frames: [{id, name, w, h, x?, y?,
 * fill, layers: [layer]}]}], styles: {colors: [hex], fonts: [{name, family, size, weight}]},
 * system?: {design system summary}}; a layer is {id, kind: rect | ellipse | text | image | line |
 * group | sticky | path, name, x, y, w, h, rot, fill, stroke, strokeWidth, radius, opacity, shadow
 * {x, y, blur, color}, text, font {family, face?, size, weight, align, lineHeight, color}, src,
 * arrow (line), points (path: [[x, y]] in a 1000 x 1000 box stretched over w x h), children (group:
 * positions relative to the group), hidden, locked}. A line runs from (x, y) to (x + w, y + h).
 * Positions are in the frame's own pixels, from its top left corner; a frame's x and y place it on
 * its page's canvas (frames without them sit in a row). Version 1 files (frames at the top) read as
 * one page. In memory, and in the routes, frames stay one list, each with its `page` id, beside
 * `pages: [{id, name}]`. `system` is a copy of the design's design system (workspace.js),
 * refreshed on every edit: its fonts draw text without a face of its own, its colours are offered,
 * and its CSS (tokens.css and components/bundle.css) is put into every live artboard.
 *
 * A live artboard is a frame with `html` (a whole document or a body fragment) and no layers, drawn
 * in a sandboxed frame (artboardDoc: the system's CSS, the tweaks, the pictures and a small runtime
 * first in its head): `responsive` (a page: fluid at any width; w and h are its size on the canvas),
 * `props` (tweaks, cleanProps) and `pictures` ({slot: src}: what the person dropped on each
 * data-picture-slot). Links a href="#artboard-<name or id>" go to that artboard in Play.
 *
 *   GET  /api/artifacts/design?id=&stamp=   {design, stamp, artifact, comments, sessionId} (or {same: true})
 *   POST /api/artifacts/design/create       {title?, projectId?, preset?} -> a new design with one frame
 *   POST /api/artifacts/design/ops          {id, ops, title?}: the person's live edits, layer by layer
 *   GET  /api/artifacts/design/print?id=&page=&frame=&version=&auto=0   every artboard (of a page, or one) as a sheet of its size: print or save as PDF
 *   POST /api/artifacts/design/restore      {id, version}: an earlier version becomes the newest
 *   POST /api/artifacts/design/comment      {id, action: add|reply|resolve|reopen|delete, anchor?, ...}; an @mention asks the agent
 *   POST /api/artifacts/design/ask          {id, text, anchor?}: "Ask" in the editor
 */
import { randomBytes } from 'node:crypto';

export const TYPE = 'design';
export const TOOL = 'design';
export const FORMAT = 'vx-design';
export const AGENT_NAME = 'Vertex';
export const LAYER_KINDS = ['rect', 'ellipse', 'text', 'image', 'line', 'group', 'sticky', 'path'];
export const FONTS = ['sans', 'serif', 'mono', 'rounded'];
export const FONT_CSS = {
  sans: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',
  serif: 'Georgia,"Times New Roman",Times,serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
  rounded: 'ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",-apple-system,sans-serif',
};
/** Artboard sizes, as Claude's Design offers them (iphone and instagram: older names). */
export const PRESETS = {
  desktop: {name: 'Desktop', w: 1440, h: 1024},
  tablet: {name: 'Tablet', w: 834, h: 1194},
  phone: {name: 'Phone', w: 390, h: 844},
  slide: {name: 'Slide', w: 1920, h: 1080},
  square: {name: 'Square post', w: 1080, h: 1080},
  story: {name: 'Story', w: 1080, h: 1920},
  a4: {name: 'A4', w: 794, h: 1123},
};
const PRESET_ALIASES = {iphone: 'phone', mobile: 'phone', instagram: 'square', post: 'square', poster: 'a4', ipad: 'tablet'};
export const presetOf = (key) => PRESETS[String(key ?? '').toLowerCase()] ?? PRESETS[PRESET_ALIASES[String(key ?? '').toLowerCase()]] ?? null;
export const MAX_FRAMES = 60;
export const MAX_PAGES = 30;
const MAX_POINTS = 2000;
export const MAX_LAYERS = 1500;
const MAX_DEPTH = 3;
const MAX_TEXT = 5000;
const MAX_SRC = 3_000_000;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
export const newId = (p = 'l') => p + randomBytes(5).toString('hex');
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const json = (v) => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const ID = /^[A-Za-z0-9_-]{1,40}$/;

// ----------------------------------------------------------------------- values

/** A number in [lo, hi] with two decimals, or d. */
export function num(v, lo, hi, d) {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return d;
  return Math.round(Math.min(hi, Math.max(lo, n)) * 100) / 100;
}
const COLOR = /^(?:#[0-9a-f]{3}|#[0-9a-f]{4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\))$/i;
const NAMED = {white: '#ffffff', black: '#000000', red: '#e5484d', green: '#30a46c', blue: '#3e63dd', yellow: '#f5d90a', orange: '#f76808', purple: '#8e4ec6', pink: '#d6409f', gray: '#8b8d98', grey: '#8b8d98'};
/** A colour: #hex or rgb()/rgba(), a few names, or 'none'; anything else is d. */
export function cleanColor(v, d = 'none') {
  if (v === null || v === undefined || v === '') return d;
  const s = String(v).trim().toLowerCase();
  if (s === 'none' || s === 'transparent') return 'none';
  if (NAMED[s]) return NAMED[s];
  if (/^#[0-9a-f]{3,4}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  if (COLOR.test(s)) return s.replace(/\s+/g, '');
  if (/^[0-9a-f]{6}$/.test(s)) return '#' + s;
  return d;
}
/** An image source: https, or a data URL of a PNG, JPEG, GIF or WebP. */
export function cleanSrc(v) {
  const s = String(v ?? '').trim();
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= MAX_SRC) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s) && s.length <= 2000) return s;
  return '';
}
const FACE = /^[A-Za-z0-9 ,'._-]{1,80}$/;
export function cleanFont(input, base = {}) {
  const f = {...json(base), ...json(input)};
  const face = typeof f.face === 'string' ? f.face.trim().replace(/"/g, "'") : '';
  return {
    ...(face && FACE.test(face) ? {face} : {}),
    family: FONTS.includes(f.family) ? f.family : (/serif/i.test(String(f.family ?? '')) && !/sans/i.test(String(f.family)) ? 'serif' : /mono|code|courier/i.test(String(f.family ?? '')) ? 'mono' : /round/i.test(String(f.family ?? '')) ? 'rounded' : 'sans'),
    size: num(f.size, 4, 800, 24),
    weight: Math.round(num(f.weight === 'bold' ? 700 : f.weight === 'normal' ? 400 : f.weight, 100, 900, 400) / 100) * 100,
    align: ['left', 'center', 'right'].includes(f.align) ? f.align : 'left',
    lineHeight: num(f.lineHeight, 0.8, 3, 1.25),
    color: cleanColor(f.color, '#1f1f1f'),
    ...(f.italic === true ? {italic: true} : {}),
  };
}
function cleanShadow(s) {
  if (!s || typeof s !== 'object') return null;
  return {x: num(s.x, -500, 500, 0), y: num(s.y, -500, 500, 4), blur: num(s.blur, 0, 500, 12), color: cleanColor(s.color, 'rgba(0,0,0,0.25)')};
}
const LABEL = {rect: 'Rectangle', ellipse: 'Ellipse', text: 'Text', image: 'Image', line: 'Line', group: 'Group', sticky: 'Sticky note', path: 'Drawing'};
/** A drawing's points: up to 2000 [x, y] pairs in a 1000 x 1000 box. */
export function cleanPoints(input) {
  return (Array.isArray(input) ? input : []).slice(0, MAX_POINTS).filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [Math.round(Math.min(1000, Math.max(0, Number(p[0])))), Math.round(Math.min(1000, Math.max(0, Number(p[1]))))]);
}

/**
 * One layer, cleaned: unknown kinds become rects, numbers are clamped, colours checked, text and
 * images kept within bounds; a group keeps its children (up to three levels) and takes their size.
 */
export function cleanLayer(input, depth = 0, keepId) {
  const l = json(input);
  const kind = LAYER_KINDS.includes(l.kind) && !(l.kind === 'group' && depth >= MAX_DEPTH - 1) ? l.kind : (l.kind === 'group' ? 'rect' : (l.kind === 'circle' || l.kind === 'oval' ? 'ellipse' : 'rect'));
  const id = typeof keepId === 'string' ? keepId : (typeof l.id === 'string' && ID.test(l.id) ? l.id : newId());
  const line = kind === 'line';
  const sticky = kind === 'sticky', path = kind === 'path';
  const out = {id, kind, name: oneLine(l.name, 80) || (kind === 'text' || sticky ? oneLine(l.text, 30) || LABEL[kind] : LABEL[kind]),
    x: num(l.x, -20000, 20000, 0), y: num(l.y, -20000, 20000, 0),
    w: num(l.w ?? l.width, line ? -20000 : 0, 20000, kind === 'text' ? 300 : sticky ? 200 : 100), h: num(l.h ?? l.height, line ? -20000 : 0, 20000, line ? 0 : kind === 'text' ? 40 : sticky ? 200 : 100)};
  const rot = num(l.rot ?? l.rotation, -360, 360, 0); if (rot) out.rot = rot;
  out.fill = cleanColor(l.fill, kind === 'rect' || kind === 'ellipse' ? '#d9d9d9' : sticky ? '#fde68a' : 'none');
  out.stroke = cleanColor(l.stroke, line || path ? '#1f1f1f' : 'none');
  out.strokeWidth = num(l.strokeWidth, 0, 200, line ? 2 : path ? 3 : out.stroke === 'none' ? 0 : 1);
  if (kind === 'rect' || kind === 'image' || kind === 'text' || sticky) { const r = num(l.radius, 0, 10000, sticky ? 4 : 0); if (r) out.radius = r; }
  const opacity = num(l.opacity, 0, 1, 1); if (opacity !== 1) out.opacity = opacity;
  const shadow = cleanShadow(l.shadow); if (shadow) out.shadow = shadow;
  if (line && l.arrow === true) out.arrow = true;
  if (path) out.points = cleanPoints(l.points);
  if (kind === 'text' || sticky) { out.text = String(l.text ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXT); out.font = cleanFont(l.font, sticky ? {size: 24, lineHeight: 1.3} : {}); }
  if (kind === 'image') { out.src = cleanSrc(l.src); out.fit = l.fit === 'contain' ? 'contain' : 'cover'; }
  if (kind === 'group') {
    out.children = (Array.isArray(l.children) ? l.children : []).slice(0, 400).map((c) => cleanLayer(c, depth + 1));
    if (out.children.length) {
      out.w = Math.max(1, ...out.children.map((c) => c.kind === 'line' ? Math.max(c.x, c.x + c.w) : c.x + c.w));
      out.h = Math.max(1, ...out.children.map((c) => c.kind === 'line' ? Math.max(c.y, c.y + c.h) : c.y + c.h));
    }
  }
  if (l.hidden === true) out.hidden = true;
  if (l.locked === true) out.locked = true;
  return out;
}
export function cleanFrame(input, keepId) {
  const f = json(input);
  const preset = presetOf(f.preset);
  const id = typeof keepId === 'string' ? keepId : (typeof f.id === 'string' && ID.test(f.id) ? f.id : newId('f'));
  const out = {id, name: oneLine(f.name, 80) || preset?.name || 'Frame',
    w: num(f.w ?? f.width, 1, 10000, preset?.w ?? 1440), h: num(f.h ?? f.height, 1, 10000, preset?.h ?? 1024)};
  // Where the artboard sits on its page's canvas, when it was placed there.
  const x = num(f.x, -100000, 100000, null), y = num(f.y, -100000, 100000, null);
  if (x !== null && y !== null) { out.x = x; out.y = y; }
  if (typeof f.page === 'string' && ID.test(f.page)) out.page = f.page;
  out.fill = cleanColor(f.fill, '#ffffff');
  const html = cleanHtml(f.html);
  if (html) {
    // A live artboard: its HTML draws it; it holds no layers.
    out.html = html;
    if (f.responsive === true) out.responsive = true;
    const props = cleanProps(f.props);
    if (props.length) out.props = props;
    const pictures = cleanPictures(f.pictures);
    if (Object.keys(pictures).length) out.pictures = pictures;
    out.layers = [];
    return out;
  }
  out.layers = (Array.isArray(f.layers) ? f.layers : []).slice(0, MAX_LAYERS).map((l) => cleanLayer(l));
  return out;
}

// ------------------------------------------------------------------ live artboards

/** The HTML of a live artboard: a whole document or a body fragment, at most MAX_HTML characters; '' for none. */
export const MAX_HTML = 300_000;
export function cleanHtml(v) {
  if (typeof v !== 'string') return '';
  const s = v.replace(/\r\n?/g, '\n');
  if (!s.trim()) return '';
  if (s.length > MAX_HTML) throw bad('An artboard\'s HTML is at most ' + MAX_HTML + ' characters: split it into more artboards.');
  return s;
}
export const PROP_TYPES = ['color', 'number', 'text', 'boolean', 'select'];
const PROP_KEY = /^[a-z][a-z0-9-]{0,39}$/;
const UNITS = ['', 'px', '%', 'rem', 'em', 'deg', 'ms', 's'];
/** A tweak's value, checked against its type (and options, range). */
function propValue(p, v) {
  if (p.type === 'color') { const c = cleanColor(v, ''); return c || p.fallback || '#000000'; }
  if (p.type === 'number') return num(v, p.min ?? -100000, p.max ?? 100000, p.min ?? 0);
  if (p.type === 'boolean') return v === true || v === 'true' || v === 'on';
  if (p.type === 'select') return p.options.includes(String(v)) ? String(v) : p.options[0] ?? '';
  return oneLine(v, 200);
}
/**
 * The tweaks of a live artboard, as Claude's Design props: up to 24 levers the person changes in the
 * inspector, [{key, label, type: color | number | text | boolean | select, value, options (select),
 * min, max, step, unit (number)}]. Colours and numbers become CSS custom properties (--key), boolean
 * and select an attribute data-key on <html>, text the content of each [data-prop=key] element.
 */
export function cleanProps(input) {
  const out = [];
  for (const raw of Array.isArray(input) ? input.slice(0, 24) : []) {
    const p = json(raw);
    const key = String(p.key ?? p.name ?? '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 40);
    if (!PROP_KEY.test(key) || out.some((x) => x.key === key)) continue;
    const type = PROP_TYPES.includes(p.type) ? p.type : typeof p.value === 'boolean' ? 'boolean' : typeof p.value === 'number' ? 'number' : cleanColor(p.value, '') && String(p.value ?? '').trim().startsWith('#') ? 'color' : 'text';
    const prop = {key, label: oneLine(p.label, 40) || key.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), type};
    if (type === 'number') {
      const lo = num(p.min, -100000, 100000, 0), hi = num(p.max, -100000, 100000, 100);
      prop.min = Math.min(lo, hi); prop.max = Math.max(lo, hi);
      prop.step = num(p.step, 0.01, 10000, 1);
      prop.unit = UNITS.includes(p.unit) ? p.unit : '';
    }
    if (type === 'select') {
      prop.options = [...new Set((Array.isArray(p.options) ? p.options : []).map((o) => oneLine(o, 40)).filter((o) => /^[A-Za-z0-9 _.-]+$/.test(o)))].slice(0, 12);
      if (!prop.options.length) continue;
    }
    prop.value = propValue(prop, p.value);
    out.push(prop);
  }
  return out;
}
const SLOT = /^[A-Za-z0-9_-]{1,40}$/;
/** The pictures dropped into a live artboard's picture slots: {slot: src} (https or an image data URL), up to 16. */
export function cleanPictures(input) {
  const out = {};
  for (const [k, v] of Object.entries(json(input)).slice(0, 16)) { const src = cleanSrc(v); if (SLOT.test(k) && src) out[k] = src; }
  return out;
}
/** The picture slots an artboard's HTML declares (data-picture-slot="name"), in order. */
export function pictureSlots(html) {
  const out = [];
  for (const m of String(html ?? '').matchAll(/data-picture-slot\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const name = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (SLOT.test(name) && !out.includes(name)) out.push(name);
  }
  return out;
}
/** Replaces text in an artboard's HTML: each old text must be found exactly once. */
export function editHtml(html, edits) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 50) throw bad('edits: 1 to 50 {old, new} replacements.');
  let out = String(html ?? '');
  edits.forEach((e, i) => {
    const old = String(e?.old ?? '');
    if (!old) throw bad('Replacement ' + (i + 1) + ' has no old text.');
    const n = out.split(old).length - 1;
    if (n !== 1) throw bad('Replacement ' + (i + 1) + ': the old text is found ' + n + ' times; it must be found exactly once (read the artboard again, or quote more of it).');
    out = out.replace(old, () => String(e?.new ?? ''));
  });
  return cleanHtml(out) || (() => { throw bad('The edits leave the artboard empty.'); })();
}
const safeStyle = (css) => String(css ?? '').replace(/<\/(style)/gi, '<\\/$1');
/** The design system as CSS for a live artboard: --ds-* aliases of its summary, then its own tokens.css and components. */
export function systemCss(system) {
  if (!system) return '';
  const c = system.colors ?? {};
  const f = system.fonts ?? {};
  const v = [...Object.entries(c).map(([k, x]) => '--ds-' + k + ':' + x), '--ds-radius:' + (system.radius ?? 8) + 'px',
    ...(f.heading ? ['--ds-font-heading:' + f.heading + ',' + FONT_CSS.sans] : []), ...(f.body ? ['--ds-font-body:' + f.body + ',' + FONT_CSS.sans] : [])];
  return ':root{' + v.join(';') + '}\n' + safeStyle(system.css ?? '');
}
const jsonScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
/**
 * The runtime put into every live artboard: applies the tweaks and the pictures, follows prototype
 * links (a href="#artboard-<frame name or id>") through the viewer, and in the editor takes a picture
 * dropped on a slot (or clicked, to pick one). It talks to its parent only, with postMessage
 * {vx: 'design', type: go | picture | pick | size}; the parent sends {vx: 'design', type: props | pictures}.
 */
export const ARTBOARD_RUNTIME = '(function(){var C=window.__vxArtboard||{props:[],pictures:{},edit:false};var root=document.documentElement;'
  + 'function send(m){m.vx="design";try{parent.postMessage(m,"*")}catch(e){}}'
  + 'function props(list){var vals={};(list||[]).forEach(function(p){vals[p.key]=p.value;if(p.type==="color")root.style.setProperty("--"+p.key,p.value);'
  + 'else if(p.type==="number")root.style.setProperty("--"+p.key,p.value+(p.unit||""));else if(p.type==="boolean")root.setAttribute("data-"+p.key,p.value?"on":"off");'
  + 'else if(p.type==="select")root.setAttribute("data-"+p.key,p.value);else{root.style.setProperty("--"+p.key,JSON.stringify(String(p.value)));'
  + 'document.querySelectorAll("[data-prop=\\""+p.key+"\\"]").forEach(function(el){el.textContent=p.value})}});window.vxProps=vals;'
  + 'try{window.dispatchEvent(new CustomEvent("vxprops",{detail:vals}))}catch(e){}}'
  + 'function pics(map){document.querySelectorAll("[data-picture-slot]").forEach(function(el){var s=(map||{})[el.getAttribute("data-picture-slot")];'
  + 'if(s){el.style.backgroundImage="url(\\""+s+"\\")";el.setAttribute("data-vx-filled","")}else{el.style.backgroundImage="";el.removeAttribute("data-vx-filled")}})}'
  + 'function slotOf(e){return e.target&&e.target.closest?e.target.closest("[data-picture-slot]"):null}'
  + 'document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href^=\\"#artboard-\\"]"):null;'
  + 'if(a){e.preventDefault();send({type:"go",to:decodeURIComponent(a.getAttribute("href").slice(10))});return}'
  + 'var s=C.edit&&slotOf(e);if(s){e.preventDefault();send({type:"pick",slot:s.getAttribute("data-picture-slot")})}},true);'
  + 'if(C.edit){document.addEventListener("dragover",function(e){if(slotOf(e)){e.preventDefault();slotOf(e).setAttribute("data-vx-over","")}});'
  + 'document.addEventListener("dragleave",function(e){var s=slotOf(e);if(s)s.removeAttribute("data-vx-over")});'
  + 'document.addEventListener("drop",function(e){var s=slotOf(e);if(!s)return;e.preventDefault();s.removeAttribute("data-vx-over");var f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];'
  + 'if(!f||!/^image\\/(png|jpeg|gif|webp)$/.test(f.type))return;var r=new FileReader();r.onload=function(){send({type:"picture",slot:s.getAttribute("data-picture-slot"),src:r.result})};r.readAsDataURL(f)})}'
  + 'window.addEventListener("message",function(e){var d=e.data;if(!d||d.vx!=="design"||e.source!==parent)return;if(d.type==="props")props(d.props);if(d.type==="pictures")pics(d.pictures)});'
  + 'function size(){send({type:"size",h:Math.ceil(Math.max(document.documentElement.scrollHeight,document.body?document.body.scrollHeight:0))})}'
  + 'props(C.props);function start(){props(C.props);pics(C.pictures);size();if(window.ResizeObserver&&document.body)new ResizeObserver(size).observe(document.body)}'
  + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start()})();';
export const ARTBOARD_BASE = '[data-picture-slot]{background-size:cover;background-position:center;background-repeat:no-repeat}[data-picture-slot][data-fit=contain]{background-size:contain}'
  + '[data-vx-filled]{color:transparent!important}[data-vx-filled]>*{visibility:hidden}';
export const ARTBOARD_EDIT = '[data-picture-slot]{cursor:copy}[data-picture-slot]:not([data-vx-filled]){outline:1.5px dashed rgba(106,79,214,.55);outline-offset:-3px}[data-vx-over]{outline:2px solid #6a4fd6!important;outline-offset:-3px}';
/**
 * A live artboard as the document its sandboxed frame shows: its HTML with, first in its head, the
 * design system's CSS, the tweaks, the pictures and the runtime. edit: true lets a picture be dropped
 * on a slot (the editor).
 */
export function artboardDoc(frame, {system = null, edit = false} = {}) {
  const config = {props: frame.props ?? [], pictures: frame.pictures ?? {}, edit: Boolean(edit)};
  const head = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<style data-vx-system>' + systemCss(system) + '</style><style data-vx-base>' + ARTBOARD_BASE + (edit ? ARTBOARD_EDIT : '') + '</style>'
    + '<script>window.__vxArtboard=' + jsonScript(config) + ';' + ARTBOARD_RUNTIME + '</script>';
  const html = String(frame.html ?? '');
  if (/<head[\s>]/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, (m) => m + head);
  if (/<html[\s>]/i.test(html)) return html.replace(/<html(\s[^>]*)?>/i, (m) => m + '<head>' + head + '</head>');
  return '<!DOCTYPE html><html lang="en"><head>' + head + '<style>body{margin:0}</style></head><body>' + html + '</body></html>';
}
/** An attribute value: the text with &, " and < escaped (srcdoc). */
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export function cleanPage(input, keepId) {
  const p = json(input);
  return {id: typeof keepId === 'string' ? keepId : typeof p.id === 'string' && ID.test(p.id) ? p.id : newId('p'), name: oneLine(p.name, 60) || 'Page'};
}
const FONT_NAME = /^[A-Za-z0-9 ,'"._-]{1,120}$/;
/** A design system summary (workspace.js), cleaned; null when there is none. */
export function cleanSystem(input) {
  if (!input || typeof input !== 'object') return null;
  const c = json(input.colors), f = json(input.fonts);
  const col = (v, d) => { const x = cleanColor(v, ''); return x && x !== 'none' && x.startsWith('#') ? x : d; };
  const font = (v) => (typeof v === 'string' && FONT_NAME.test(v.trim()) ? v.trim().replace(/"/g, "'") : '');
  const id = String(input.id ?? '');
  return {id: /^[A-Za-z0-9_.-]{1,80}$/.test(id) ? id : 'system', name: oneLine(input.name, 80) || 'Design system',
    colors: {background: col(c.background, '#ffffff'), text: col(c.text, '#1f1f1f'), primary: col(c.primary, '#1f1f1f'), secondary: col(c.secondary, '#6b6b6b'), accent: col(c.accent, '#2a62d1'), muted: col(c.muted, '#f3f3f3')},
    fonts: {heading: font(f.heading), body: font(f.body)}, radius: num(input.radius, 0, 64, 8),
    // Its tokens.css and component CSS, for live artboards (workspace.js designSystemCss).
    ...(typeof input.css === 'string' && input.css.trim() ? {css: input.css.slice(0, MAX_SYSTEM_CSS)} : {})};
}
export const MAX_SYSTEM_CSS = 120_000;
/** The design's copy of its design system, set (or removed) from the live one. */
export function withSystem(design, system) {
  const s = cleanSystem(system);
  if (s) design.system = s; else delete design.system;
  return design;
}
export function cleanStyles(input) {
  const s = json(input);
  return {
    colors: [...new Set((Array.isArray(s.colors) ? s.colors : []).map((c) => cleanColor(typeof c === 'object' ? c?.value : c, '')).filter((c) => c && c !== 'none'))].slice(0, 40),
    fonts: (Array.isArray(s.fonts) ? s.fonts : []).slice(0, 12).map((f) => ({name: oneLine(f?.name, 40) || 'Text style', ...cleanFont(f)})),
  };
}

/** Every layer of a frame list, depth first: fn(layer, list, index, frame, parent). */
export function eachLayer(design, fn) {
  const walk = (list, frame, parent) => { for (let i = 0; i < list.length; i++) { if (fn(list[i], list, i, frame, parent) === false) return false; if (list[i].children && walk(list[i].children, frame, list[i]) === false) return false; } return true; };
  for (const f of design.frames) if (walk(f.layers, f, null) === false) return;
}
export function layerCount(design) { let n = 0; eachLayer(design, () => { n++; }); return n; }

/**
 * A design from its JSON text (or an empty one: one empty page); ids made unique. Pages holding
 * frames (version 2) and frames at the top (version 1, read as one page) both read, to frames in
 * one list, each with its page id, beside the pages.
 */
export function parseDesign(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const pages = [];
  const frames = [];
  if (Array.isArray(value?.pages) && value.pages.length) {
    for (const p of value.pages.slice(0, MAX_PAGES)) {
      const page = cleanPage(p);
      pages.push(page);
      for (const f of Array.isArray(p?.frames) ? p.frames : []) frames.push({...json(f), page: page.id});
    }
  }
  // Frames at the top: version 1, or frames already flat with their page ids.
  for (const f of Array.isArray(value?.frames) ? value.frames : []) frames.push(f);
  if (!pages.length) pages.push(cleanPage({name: 'Page 1'}));
  const design = {format: FORMAT, v: 2, pages, frames: frames.slice(0, MAX_FRAMES).map((f) => cleanFrame(f)), styles: cleanStyles(value?.styles)};
  const system = cleanSystem(value?.system);
  if (system) design.system = system;
  uniqueIds(design);
  return design;
}
function uniqueIds(design) {
  const seen = new Set();
  for (const p of design.pages) { if (seen.has(p.id)) p.id = newId('p'); seen.add(p.id); }
  const known = new Set(design.pages.map((p) => p.id));
  for (const f of design.frames) { if (seen.has(f.id)) f.id = newId('f'); seen.add(f.id); if (!known.has(f.page)) f.page = design.pages[0].id; }
  eachLayer(design, (l) => { if (seen.has(l.id)) l.id = newId(); seen.add(l.id); });
}
/** The frames of one page, in order. */
export const pageFrames = (design, pageId) => design.frames.filter((f) => f.page === pageId);
export const designText = (d) => JSON.stringify({format: FORMAT, v: 2,
  pages: d.pages.map((p) => ({id: p.id, name: p.name, frames: pageFrames(d, p.id).map(({page, ...f}) => f)})),
  styles: d.styles, ...(d.system ? {system: d.system} : {})});
export const isDesignText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// ------------------------------------------------------------------------ finding

export function findFrame(design, ref) {
  const key = String(ref ?? '');
  return design.frames.find((f) => f.id === key) ?? (design.frames.filter((f) => f.name === key).length === 1 ? design.frames.find((f) => f.name === key) : null) ?? null;
}
/** Where a layer is: {layer, list, index, frame, parent}, or null. */
export function findLayer(design, id) {
  let out = null;
  eachLayer(design, (layer, list, index, frame, parent) => { if (layer.id === id) { out = {layer, list, index, frame, parent}; return false; } return true; });
  return out;
}
export function findPage(design, ref) {
  const key = String(ref ?? '');
  return design.pages.find((p) => p.id === key) ?? (design.pages.filter((p) => p.name === key).length === 1 ? design.pages.find((p) => p.name === key) : null) ?? null;
}
const needPage = (design, ref) => { const p = findPage(design, ref); if (!p) throw bad('No page "' + ref + '" in this design. Read it again (action read) for the page ids.'); return p; };
const needFrame = (design, ref) => { const f = findFrame(design, ref); if (!f) throw bad('No frame "' + ref + '" in this design. Read it again (action read) for the frame ids.'); return f; };
const needLayer = (design, id) => { const at = findLayer(design, String(id ?? '')); if (!at) throw bad('No layer "' + id + '" in this design. Read it again (action read) for the layer ids.'); return at; };
function guard(design) {
  if (design.pages.length > MAX_PAGES) throw bad('A design holds at most ' + MAX_PAGES + ' pages.');
  if (design.frames.length > MAX_FRAMES) throw bad('A design holds at most ' + MAX_FRAMES + ' frames.');
  if (layerCount(design) > MAX_LAYERS) throw bad('A design holds at most ' + MAX_LAYERS + ' layers.');
  return design;
}
/** A group's box follows its children. */
function refit(design) {
  const fit = (list, depth) => { for (const l of list) if (l.kind === 'group') { fit(l.children, depth + 1); Object.assign(l, {w: cleanLayer(l, depth, l.id).w, h: cleanLayer(l, depth, l.id).h}); } };
  for (const f of design.frames) fit(f.layers, 0);
}
const depthOf = (design, layerId) => { let d = 0; let at = findLayer(design, layerId); while (at?.parent) { d++; at = findLayer(design, at.parent.id); } return d; };

// --------------------------------------------------------------------------- ops

const LAYER_PROPS = ['kind', 'name', 'x', 'y', 'w', 'h', 'rot', 'fill', 'stroke', 'strokeWidth', 'radius', 'opacity', 'shadow', 'text', 'font', 'src', 'fit', 'children', 'hidden', 'locked'];

/**
 * The agent's edits (the `design` tool): add_page, rename_page, delete_page, add_frame,
 * update_frame, delete_frame, add_layers, update_layer, delete_layer, reorder, set_styles. Returns
 * the ids it touched.
 */
export function applyAgentOps(design, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw bad('Send 1 to 100 edits.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add_page') {
        const page = cleanPage({name: op.name || 'Page ' + (design.pages.length + 1)});
        const at = op.after ? design.pages.indexOf(needPage(design, op.after)) + 1 : design.pages.length;
        design.pages.splice(at, 0, page);
        uniqueIds(design);
        touched.push(page.id);
      } else if (kind === 'rename_page') {
        const page = needPage(design, op.page);
        page.name = oneLine(op.name, 60) || page.name;
        touched.push(page.id);
      } else if (kind === 'delete_page') {
        const page = needPage(design, op.page);
        if (design.pages.length === 1) throw bad('A design keeps at least one page.');
        design.pages.splice(design.pages.indexOf(page), 1);
        design.frames = design.frames.filter((f) => f.page !== page.id);
      } else if (kind === 'add_frame') {
        const after = op.after ? needFrame(design, op.after) : null;
        const page = op.page ? needPage(design, op.page) : after ? findPage(design, after.page) : design.pages[0];
        const f = cleanFrame({...op, page: page.id, layers: op.layers});
        const at = after ? design.frames.indexOf(after) + 1 : design.frames.length;
        design.frames.splice(at, 0, f);
        uniqueIds(design);
        touched.push(f.id);
      } else if (kind === 'update_frame') {
        const f = needFrame(design, op.frame);
        const live = pick(op, ['html', 'responsive', 'props', 'pictures']);
        const next = cleanFrame({...f, ...(op.preset ? {w: undefined, h: undefined, preset: op.preset} : {}), ...pick(op, ['name', 'w', 'h', 'fill', 'x', 'y']), ...live, layers: []}, f.id);
        Object.assign(f, {name: next.name, w: next.w, h: next.h, fill: next.fill});
        if (next.x !== undefined) Object.assign(f, {x: next.x, y: next.y});
        if (Object.keys(live).length) setLive(f, next);
        touched.push(f.id);
      } else if (kind === 'edit_html') {
        const f = needFrame(design, op.frame);
        if (!f.html) throw bad('Frame "' + f.name + '" is drawn with layers, not HTML: use update_layer, or update_frame with html.');
        f.html = editHtml(f.html, op.edits);
        touched.push(f.id);
      } else if (kind === 'delete_frame') {
        const f = needFrame(design, op.frame);
        design.frames.splice(design.frames.indexOf(f), 1);
      } else if (kind === 'add_layers') {
        const layers = (Array.isArray(op.layers) ? op.layers : op.layer ? [op.layer] : []);
        if (!layers.length) throw bad('layers is empty.');
        let list, depth = 0;
        if (op.parent) { const g = needLayer(design, op.parent); if (g.layer.kind !== 'group') throw bad('parent ' + op.parent + ' is not a group.'); list = g.layer.children; depth = depthOf(design, g.layer.id) + 1; }
        else { const f = needFrame(design, op.frame ?? design.frames[0]?.id); if (f.html) throw bad('Frame "' + f.name + '" is a live (HTML) artboard: change it with edit_html or update_frame html.'); list = f.layers; }
        const made = layers.map((l) => cleanLayer(l, depth));
        let at = list.length;
        if (op.after) { const i = list.findIndex((l) => l.id === op.after); if (i < 0) throw bad('No layer "' + op.after + '" at that level.'); at = i + 1; }
        list.splice(at, 0, ...made);
        uniqueIds(design);
        touched.push(...made.map((l) => l.id));
      } else if (kind === 'update_layer') {
        const at = needLayer(design, op.layer);
        const props = pick(op, LAYER_PROPS);
        if (props.font) props.font = {...(at.layer.font ?? {}), ...json(props.font)};
        if (props.shadow === null || props.shadow === false) { delete props.shadow; delete at.layer.shadow; }
        const next = cleanLayer({...at.layer, ...props}, depthOf(design, at.layer.id), at.layer.id);
        if (op.hidden === false) delete next.hidden;
        if (op.locked === false) delete next.locked;
        at.list[at.index] = next;
        uniqueIds(design);
        touched.push(next.id);
      } else if (kind === 'delete_layer') {
        const at = needLayer(design, op.layer);
        at.list.splice(at.index, 1);
      } else if (kind === 'reorder') {
        const at = needLayer(design, op.layer);
        const [l] = at.list.splice(at.index, 1);
        const to = op.to;
        const n = at.list.length;
        const i = to === 'front' || to === 'top' ? n : to === 'back' || to === 'bottom' ? 0 : to === 'forward' || to === 'up' ? Math.min(n, at.index + 1) : to === 'backward' || to === 'down' ? Math.max(0, at.index - 1) : Number.isFinite(Number(to)) ? Math.max(0, Math.min(n, Math.round(Number(to)))) : null;
        if (i === null) { at.list.splice(at.index, 0, l); throw bad('to is front, back, forward, backward or an index.'); }
        at.list.splice(i, 0, l);
        touched.push(l.id);
      } else if (kind === 'set_styles') {
        const s = json(op.styles);
        design.styles = cleanStyles({colors: s.colors ?? design.styles.colors, fonts: s.fonts ?? design.styles.fonts});
      } else throw bad('op must be add_page, rename_page, delete_page, add_frame, update_frame, edit_html, delete_frame, add_layers, update_layer, delete_layer, reorder or set_styles.');
    } catch (error) {
      throw bad('Edit ' + (k + 1) + ': ' + error.message);
    }
  });
  refit(design);
  guard(design);
  return touched;
}
/** Sets (or, when next has no HTML, removes) a frame's live artboard fields from a cleaned frame. */
function setLive(f, next) {
  for (const k of ['html', 'responsive', 'props', 'pictures']) { if (next[k] !== undefined) f[k] = next[k]; else delete f[k]; }
  if (next.html) f.layers = [];
}
function pick(o, keys) { const out = {}; for (const k of keys) if (o && Object.hasOwn(o, k) && o[k] !== undefined) out[k] = o[k]; return out; }

/**
 * The editor's changes, layer by layer (so the person and the agent can work on different layers
 * at once): set_layer (a whole layer, by id), add_layer {frame, parent?, after?, layer},
 * delete_layer {id}, move_layer {id, frame, parent?, after?} (z-order and regrouping),
 * set_frame {frame: {id, name, w, h, fill, x, y}}, add_frame {after?, page?, frame}, delete_frame {id},
 * move_frame {id, after}, set_html {id, html}, set_props {id, values: {key: value}} (a live artboard's
 * code and tweaks), set_picture {id, slot, src} ('' empties the slot), set_styles {styles}, add_page {after?, page: {id, name}}, set_page
 * {page: {id, name}}, delete_page {id} (and its frames; the last page stays), move_page {id, after},
 * sync_system (the route copies the live design system on every edit). Changes to things someone
 * else deleted are dropped.
 */
export function applyEditorOps(design, ops) {
  if (!Array.isArray(ops) || ops.length > 500) throw bad('Send 1 to 500 ops.');
  const place = (list, after, item) => { const i = after ? list.findIndex((l) => l.id === after) : -1; list.splice(after ? (i < 0 ? list.length : i + 1) : 0, 0, item); };
  const target = (op) => {
    if (op.parent) { const g = findLayer(design, op.parent); return g?.layer.kind === 'group' ? {list: g.layer.children, depth: depthOf(design, g.layer.id) + 1} : null; }
    const f = design.frames.find((x) => x.id === op.frame);
    return f && !f.html ? {list: f.layers, depth: 0} : null;
  };
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    if (op.op === 'set_layer') {
      const at = findLayer(design, op.layer?.id);
      if (at) at.list[at.index] = cleanLayer(op.layer, depthOf(design, at.layer.id), at.layer.id);
    } else if (op.op === 'add_layer') {
      const t = target(op);
      if (!t) continue;
      const l = cleanLayer(op.layer, t.depth);
      if (findLayer(design, l.id)) l.id = newId();
      place(t.list, op.after, l);
    } else if (op.op === 'delete_layer') {
      const at = findLayer(design, op.id);
      if (at) at.list.splice(at.index, 1);
    } else if (op.op === 'move_layer') {
      const at = findLayer(design, op.id);
      if (!at) continue;
      if (op.parent === at.layer.id || (at.layer.kind === 'group' && op.parent && JSON.stringify(at.layer).includes('"id":"' + op.parent + '"'))) continue;
      at.list.splice(at.index, 1);
      const t = target(op) ?? {list: at.list, depth: 0};
      place(t.list, op.after, at.layer);
    } else if (op.op === 'set_frame') {
      const f = design.frames.find((x) => x.id === op.frame?.id);
      if (f) {
        const n = cleanFrame({...f, ...pick(op.frame, ['name', 'w', 'h', 'fill', 'x', 'y']), layers: []}, f.id);
        Object.assign(f, {name: n.name, w: n.w, h: n.h, fill: n.fill});
        if (n.x !== undefined) Object.assign(f, {x: n.x, y: n.y});
        if (f.html && typeof op.frame.responsive === 'boolean') { if (op.frame.responsive) f.responsive = true; else delete f.responsive; }
      }
    } else if (op.op === 'set_html') {
      // The person's own edit of a live artboard's code; '' is refused (delete the artboard instead).
      const f = design.frames.find((x) => x.id === op.id);
      if (f?.html) { const html = cleanHtml(op.html); if (!html) throw bad('An artboard needs some HTML.'); f.html = html; }
    } else if (op.op === 'set_props') {
      // Tweak values {key: value}, merged into the artboard's own tweaks (so the agent's new ones stay).
      const f = design.frames.find((x) => x.id === op.id);
      if (f?.props) for (const p of f.props) if (Object.hasOwn(json(op.values), p.key)) p.value = propValue(p, op.values[p.key]);
    } else if (op.op === 'set_picture') {
      const f = design.frames.find((x) => x.id === op.id);
      if (f?.html && SLOT.test(String(op.slot ?? ''))) {
        const pictures = {...(f.pictures ?? {})};
        const src = cleanSrc(op.src);
        if (src) pictures[op.slot] = src; else delete pictures[op.slot];
        const clean = cleanPictures(pictures);
        if (Object.keys(clean).length) f.pictures = clean; else delete f.pictures;
      }
    } else if (op.op === 'add_frame') {
      const f = cleanFrame(op.frame);
      if (design.frames.some((x) => x.id === f.id)) f.id = newId('f');
      const after = op.after ? design.frames.find((x) => x.id === op.after) : null;
      const page = [op.page, f.page, after?.page].find((p) => design.pages.some((x) => x.id === p)) ?? design.pages[0].id;
      f.page = page;
      place(design.frames, op.after, f);
    } else if (op.op === 'add_page') {
      const page = cleanPage(op.page);
      if (design.pages.some((x) => x.id === page.id)) page.id = newId('p');
      place(design.pages, op.after, page);
    } else if (op.op === 'set_page' || op.op === 'rename_page') {
      // rename_page {id, name} is the native editors' spelling of set_page {page: {id, name}}.
      const ref = op.op === 'rename_page' ? {id: op.id, name: op.name} : op.page;
      const page = design.pages.find((x) => x.id === ref?.id);
      if (page) page.name = cleanPage(ref).name;
    } else if (op.op === 'delete_page') {
      if (design.pages.length > 1 && design.pages.some((x) => x.id === op.id)) { design.pages = design.pages.filter((x) => x.id !== op.id); design.frames = design.frames.filter((f) => f.page !== op.id); }
    } else if (op.op === 'move_page') {
      const i = design.pages.findIndex((x) => x.id === op.id);
      if (i < 0) continue;
      const [page] = design.pages.splice(i, 1);
      place(design.pages, op.after, page);
    } else if (op.op === 'sync_system') {
      // Nothing here: the route copies the live design system onto every edit.
    } else if (op.op === 'delete_frame') {
      design.frames = design.frames.filter((f) => f.id !== op.id);
    } else if (op.op === 'move_frame') {
      const i = design.frames.findIndex((f) => f.id === op.id);
      if (i < 0) continue;
      const [f] = design.frames.splice(i, 1);
      place(design.frames, op.after, f);
    } else if (op.op === 'set_styles') {
      design.styles = cleanStyles(op.styles);
    } else throw bad('Unknown op "' + op.op + '".');
  }
  uniqueIds(design);
  refit(design);
  return guard(design);
}

// --------------------------------------------------------------------- agent view

/** A layer as the agent reads it: its id and only what differs from the defaults. */
export function compactLayer(l) {
  const out = {id: l.id, kind: l.kind, name: l.name, x: l.x, y: l.y, w: l.w, h: l.h};
  if (l.rot) out.rot = l.rot;
  if (l.fill !== 'none') out.fill = l.fill;
  if (l.stroke !== 'none') { out.stroke = l.stroke; out.strokeWidth = l.strokeWidth; }
  for (const k of ['radius', 'opacity', 'shadow', 'hidden', 'locked']) if (l[k] !== undefined) out[k] = l[k];
  if (l.kind === 'text' || l.kind === 'sticky') { out.text = l.text; out.font = l.font; }
  if (l.arrow) out.arrow = true;
  if (l.kind === 'path') out.points = l.points.length > 60 ? l.points.length + ' points' : l.points;
  if (l.kind === 'image') { out.src = l.src.startsWith('data:') ? 'data:... (an uploaded image)' : l.src; if (l.fit !== 'cover') out.fit = l.fit; }
  if (l.kind === 'group') out.children = l.children.map(compactLayer);
  return out;
}
/** A frame as the agent reads it: a live artboard gives its HTML, tweaks and picture slots; a drawn one its layers. */
export function compactFrame(f) {
  const out = {id: f.id, name: f.name, w: f.w, h: f.h, ...(f.x !== undefined ? {x: f.x, y: f.y} : {}), fill: f.fill};
  if (!f.html) return {...out, layers: f.layers.map(compactLayer)};
  return {...out, live: true, ...(f.responsive ? {responsive: true} : {}), html: f.html, ...(f.props?.length ? {props: f.props} : {}),
    ...(pictureSlots(f.html).length ? {pictureSlots: pictureSlots(f.html).map((name) => ({name, filled: Boolean(f.pictures?.[name])}))} : {})};
}
export const compactDesign = (design) => ({pages: design.pages.map((p) => ({id: p.id, name: p.name, frames: pageFrames(design, p.id).map(compactFrame)})), styles: design.styles});

// --------------------------------------------------------------------- rendering

const NARROW = new Set('il.,:;|!\'`ijtf()[] '.split(''));
/** Roughly how wide a character is, in ems (the editor and the pages wrap text the same way). */
function charW(ch, family) {
  if (family === 'mono') return 0.6;
  if (ch === ' ') return 0.28;
  if (NARROW.has(ch)) return 0.3;
  if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') return 0.85;
  if (/[A-Z]/.test(ch)) return 0.66;
  if (/[0-9]/.test(ch)) return 0.56;
  return family === 'serif' ? 0.5 : 0.53;
}
/** A text layer's lines, wrapped to its width. */
export function wrapText(text, font, width) {
  const f = cleanFont(font);
  const factor = f.size * (f.weight >= 600 ? 1.05 : 1);
  const w = (s) => [...s].reduce((sum, ch) => sum + charW(ch, f.family), 0) * factor;
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    const words = para.split(/(\s+)/).filter((x) => x !== '');
    let line = '';
    for (const word of words) {
      const next = line + word;
      if (line.trim() && w(next.trimEnd()) > width + 0.5) { out.push(line.trimEnd()); line = /^\s+$/.test(word) ? '' : word; }
      else line = next;
      // A word longer than the box is cut.
      while (w(line.trimEnd()) > width + 0.5 && line.trimEnd().length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && w(line.slice(0, cut)) > width) cut--;
        out.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
const fmt = (n) => String(Math.round(n * 100) / 100);
const paint = (c) => c === 'none' ? 'none' : esc(c);
/** The CSS font family of a text: its own face, the design system's (heading for big or bold text, body otherwise) for plain sans text, or the family's. */
export function fontCss(f, system) {
  if (f.face) return f.face + ',' + FONT_CSS[f.family];
  const s = system?.fonts;
  if (s && f.family === 'sans' && (s.heading || s.body)) return ((f.size >= 40 || f.weight >= 600) ? s.heading || s.body : s.body || s.heading) + ',' + FONT_CSS.sans;
  return FONT_CSS[f.family];
}
/** A drawing's path: its points (a 1000 x 1000 box) stretched over the layer, smoothed through midpoints. */
export function pathD(l) {
  const pts = (l.points ?? []).map(([px, py]) => [l.x + px / 1000 * l.w, l.y + py / 1000 * l.h]);
  if (!pts.length) return '';
  if (pts.length === 1) return 'M' + fmt(pts[0][0]) + ' ' + fmt(pts[0][1]) + 'h0.01';
  let d = 'M' + fmt(pts[0][0]) + ' ' + fmt(pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) d += 'Q' + fmt(pts[i][0]) + ' ' + fmt(pts[i][1]) + ' ' + fmt((pts[i][0] + pts[i + 1][0]) / 2) + ' ' + fmt((pts[i][1] + pts[i + 1][1]) / 2);
  return d + 'L' + fmt(pts.at(-1)[0]) + ' ' + fmt(pts.at(-1)[1]);
}
/** An arrow's head at the end of a line, as a triangle. */
export function arrowHead(l) {
  const len = Math.hypot(l.w, l.h) || 1;
  const size = Math.max(10, Math.max(l.strokeWidth, 1) * 4);
  const ux = l.w / len, uy = l.h / len;
  const ex = l.x + l.w, ey = l.y + l.h;
  const bx = ex - ux * size, by = ey - uy * size;
  return 'M' + fmt(ex) + ' ' + fmt(ey) + 'L' + fmt(bx - uy * size * 0.55) + ' ' + fmt(by + ux * size * 0.55) + 'L' + fmt(bx + uy * size * 0.55) + ' ' + fmt(by - ux * size * 0.55) + 'Z';
}
const textSpans = (text, f, x, y, w) => {
  const step = f.size * f.lineHeight;
  const tx = f.align === 'center' ? x + w / 2 : f.align === 'right' ? x + w : x;
  return wrapText(text, f, w).map((t, i) => '<tspan x="' + fmt(tx) + '" y="' + fmt(y + step * i + (step + f.size * 0.7) / 2) + '">' + (esc(t) || ' ') + '</tspan>').join('');
};
const textTag = (f, system, spans) => '<text font-family="' + esc(fontCss(f, system)) + '" font-size="' + fmt(f.size) + '" font-weight="' + f.weight + '"' + (f.italic ? ' font-style="italic"' : '') + ' fill="' + paint(f.color) + '" text-anchor="' + (f.align === 'center' ? 'middle' : f.align === 'right' ? 'end' : 'start') + '" xml:space="preserve">' + spans + '</text>';

/** One layer as SVG (ids: data-layer attributes for the editor). */
export function layerSvg(l, {ids = false, defs = [], images = true, system = null} = {}) {
  if (l.hidden) return '';
  const attrs = [];
  if (ids) attrs.push('data-layer="' + esc(l.id) + '"');
  const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
  if (l.rot) attrs.push('transform="rotate(' + fmt(l.rot) + ' ' + fmt(cx) + ' ' + fmt(cy) + ')"');
  if (l.opacity !== undefined && l.opacity !== 1) attrs.push('opacity="' + fmt(l.opacity) + '"');
  if (l.shadow) {
    const fid = 'sh-' + l.id;
    defs.push('<filter id="' + esc(fid) + '" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="' + fmt(l.shadow.x) + '" dy="' + fmt(l.shadow.y) + '" stdDeviation="' + fmt(l.shadow.blur / 2) + '" flood-color="' + esc(l.shadow.color) + '"/></filter>');
    attrs.push('filter="url(#' + esc(fid) + ')"');
  }
  const stroke = l.stroke !== 'none' && l.strokeWidth > 0 ? ' stroke="' + paint(l.stroke) + '" stroke-width="' + fmt(l.strokeWidth) + '"' : '';
  let body = '';
  if (l.kind === 'rect') body = '<rect x="' + fmt(l.x) + '" y="' + fmt(l.y) + '" width="' + fmt(l.w) + '" height="' + fmt(l.h) + '"' + (l.radius ? ' rx="' + fmt(Math.min(l.radius, l.w / 2, l.h / 2)) + '"' : '') + ' fill="' + paint(l.fill) + '"' + stroke + '/>';
  else if (l.kind === 'ellipse') body = '<ellipse cx="' + fmt(cx) + '" cy="' + fmt(cy) + '" rx="' + fmt(l.w / 2) + '" ry="' + fmt(l.h / 2) + '" fill="' + paint(l.fill) + '"' + stroke + '/>';
  else if (l.kind === 'line') body = '<line x1="' + fmt(l.x) + '" y1="' + fmt(l.y) + '" x2="' + fmt(l.x + l.w) + '" y2="' + fmt(l.y + l.h) + '" stroke="' + paint(l.stroke) + '" stroke-width="' + fmt(Math.max(l.strokeWidth, 0.5)) + '" stroke-linecap="round"/>'
    + (l.arrow ? '<path d="' + arrowHead(l) + '" fill="' + paint(l.stroke) + '"/>' : '');
  else if (l.kind === 'path') body = '<path d="' + pathD(l) + '" fill="none" stroke="' + paint(l.stroke) + '" stroke-width="' + fmt(Math.max(l.strokeWidth, 0.5)) + '" stroke-linecap="round" stroke-linejoin="round"/>';
  else if (l.kind === 'sticky') {
    const pad = Math.min(16, l.w / 6, l.h / 6);
    body = '<rect x="' + fmt(l.x) + '" y="' + fmt(l.y) + '" width="' + fmt(l.w) + '" height="' + fmt(l.h) + '"' + (l.radius ? ' rx="' + fmt(Math.min(l.radius, l.w / 2, l.h / 2)) + '"' : '') + ' fill="' + paint(l.fill) + '"' + stroke + (l.shadow ? '' : ' style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.18))"') + '/>'
      + textTag(l.font, system, textSpans(l.text, l.font, l.x + pad, l.y + pad, Math.max(1, l.w - pad * 2)));
  }
  else if (l.kind === 'image') {
    const r = l.radius ? Math.min(l.radius, l.w / 2, l.h / 2) : 0;
    const box = '<rect x="' + fmt(l.x) + '" y="' + fmt(l.y) + '" width="' + fmt(l.w) + '" height="' + fmt(l.h) + '"' + (r ? ' rx="' + fmt(r) + '"' : '');
    if (l.src && images) {
      const cid = 'cl-' + l.id;
      defs.push('<clipPath id="' + esc(cid) + '">' + box + '/></clipPath>');
      body = (l.fill !== 'none' ? box + ' fill="' + paint(l.fill) + '"/>' : '') + '<image href="' + esc(l.src) + '" x="' + fmt(l.x) + '" y="' + fmt(l.y) + '" width="' + fmt(l.w) + '" height="' + fmt(l.h) + '" preserveAspectRatio="' + (l.fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice') + '" clip-path="url(#' + esc(cid) + ')"/>' + (stroke ? box + ' fill="none"' + stroke + '/>' : '');
    } else body = box + ' fill="' + (l.fill !== 'none' ? paint(l.fill) : '#e4e2dc') + '"' + stroke + '/><path d="M' + fmt(l.x + l.w * 0.3) + ' ' + fmt(l.y + l.h * 0.68) + 'l' + fmt(l.w * 0.14) + ' ' + fmt(-l.h * 0.16) + 'l' + fmt(l.w * 0.1) + ' ' + fmt(l.h * 0.1) + 'l' + fmt(l.w * 0.12) + ' ' + fmt(-l.h * 0.18) + 'l' + fmt(l.w * 0.14) + ' ' + fmt(l.h * 0.24) + 'z" fill="#b9b6ad"/>';
  } else if (l.kind === 'text') {
    const f = l.font;
    const back = l.fill !== 'none' || stroke ? '<rect x="' + fmt(l.x) + '" y="' + fmt(l.y) + '" width="' + fmt(l.w) + '" height="' + fmt(l.h) + '"' + (l.radius ? ' rx="' + fmt(l.radius) + '"' : '') + ' fill="' + paint(l.fill) + '"' + stroke + '/>' : '';
    body = back + textTag(f, system, textSpans(l.text, f, l.x, l.y, l.w));
  } else if (l.kind === 'group') {
    body = '<g transform="translate(' + fmt(l.x) + ' ' + fmt(l.y) + ')">' + l.children.map((c) => layerSvg(c, {ids, defs, images, system})).join('') + '</g>';
  }
  return '<g' + (attrs.length ? ' ' + attrs.join(' ') : '') + '>' + body + '</g>';
}

/** The first heading of a live artboard's HTML, as plain text (its thumbnail's words). */
export function htmlHeading(html) {
  const m = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/i.exec(String(html ?? '')) ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html ?? ''));
  const raw = m ? m[m.length - 1] : '';
  return oneLine(raw.replace(/<[^>]*>/g, ' ').replace(/\{\{[^}]*\}\}/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"), 80);
}
/** A live artboard drawn without a browser (thumbnails, SVG fallbacks): its fill, its first heading and a Live mark. */
function liveLayers(frame) {
  const words = htmlHeading(frame.html) || frame.name;
  const size = Math.max(12, Math.min(frame.w / 12, frame.h / 6));
  const ink = luminance(frame.fill) < 0.35 ? '#ffffff' : '#1f1f1f';
  const chip = Math.max(10, Math.min(frame.w, frame.h) / 28);
  return [{id: 'live-t', kind: 'text', name: 'Title', x: frame.w * 0.08, y: frame.h * 0.38, w: frame.w * 0.84, h: size * 2.6, text: words, font: cleanFont({size, weight: 700, lineHeight: 1.15, color: ink, align: 'left'})},
    {id: 'live-c', kind: 'rect', name: 'Live', x: frame.w * 0.08, y: frame.h * 0.08, w: chip * 4.2, h: chip * 1.8, radius: chip * 0.9, fill: '#6a4fd6', stroke: 'none', strokeWidth: 0},
    {id: 'live-l', kind: 'text', name: 'Live', x: frame.w * 0.08, y: frame.h * 0.08 + chip * 0.25, w: chip * 4.2, h: chip * 1.4, text: 'Live', font: cleanFont({size: chip, weight: 600, align: 'center', color: '#ffffff'})}];
}
/** The relative luminance of a #rrggbb colour (WCAG). */
export function luminance(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex ?? ''));
  if (!m) return 1;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A frame as a whole SVG document (the page, the thumbnail, the exports). */
export function frameSvg(frame, {width, ids = false, images = true, maxLayers = Infinity, system = null} = {}) {
  const defs = [];
  const layers = (frame.html ? liveLayers(frame) : frame.layers).slice(0, maxLayers).map((l) => layerSvg(l, {ids, defs, images, system})).join('');
  const w = width ?? frame.w;
  const h = Math.round((w / frame.w) * frame.h * 100) / 100;
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + fmt(frame.w) + ' ' + fmt(frame.h) + '" width="' + fmt(w) + '" height="' + fmt(h) + '" role="img" aria-label="' + esc(frame.name) + '">'
    + (defs.length ? '<defs>' + defs.join('') + '</defs>' : '')
    + '<rect width="' + fmt(frame.w) + '" height="' + fmt(frame.h) + '" fill="' + paint(frame.fill) + '"/>' + layers + '</svg>';
}

const PAGE_STYLE = ':root{color-scheme:light dark}body{margin:0;padding:40px clamp(16px,5vw,64px) 80px;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#f0efec}'
  + 'h1{font:500 30px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 6px}.meta{font-size:12.5px;color:#6b6b6b;margin:0 0 32px}'
  + 'figure{margin:0 0 44px}figcaption{font-size:13px;color:#6b6b6b;margin:0 0 8px}figcaption span{opacity:.7;margin-left:6px}figure svg{display:block;max-width:100%;height:auto;box-shadow:0 1px 3px rgba(0,0,0,.12),0 8px 28px rgba(0,0,0,.08);background:#fff}'
  + 'h2{font:600 15px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;margin:0 0 18px;padding-top:8px;border-top:1px solid rgba(128,128,128,.25)}.sw{display:inline-block;width:11px;height:11px;border-radius:3px;vertical-align:-1px;margin-left:4px;border:1px solid rgba(0,0,0,.12)}'
  + '.empty{color:#6b6b6b}@media (prefers-color-scheme:dark){body{background:#1b1b1b;color:#e6e6e6}.meta,figcaption,.empty{color:#a0a0a0}}'
  + '.live{position:relative;overflow:hidden;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.12),0 8px 28px rgba(0,0,0,.08)}.live iframe{border:0;display:block}.live.fixed iframe{position:absolute;left:0;top:0;transform-origin:0 0}.live.page iframe{width:100%;height:100%}';

/** A design as a page of its own: the title, the date, its design system, every page's frames drawn in it. */
export function designPage(design, {title = 'Untitled design', date = '', designSystem} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const system = cleanSystem(designSystem === undefined ? design.system : designSystem);
  // A live artboard is its own sandboxed frame: a page lays out at the window's width, a fixed one is scaled to fit.
  const live = (f) => f.responsive
    ? '<div class="live page" style="height:' + fmt(f.h) + 'px"><iframe sandbox="allow-scripts allow-popups" title="' + esc(f.name) + '" srcdoc="' + attr(artboardDoc(f, {system})) + '"></iframe></div>'
    : '<div class="live fixed" data-w="' + fmt(f.w) + '" data-h="' + fmt(f.h) + '" style="max-width:' + fmt(Math.min(f.w, 1100)) + 'px;aspect-ratio:' + fmt(f.w) + '/' + fmt(f.h) + '"><iframe sandbox="allow-scripts allow-popups" title="' + esc(f.name) + '" style="width:' + fmt(f.w) + 'px;height:' + fmt(f.h) + 'px" srcdoc="' + attr(artboardDoc(f, {system})) + '"></iframe></div>';
  const figure = (f) => '<figure id="artboard-' + esc(f.id) + '"><figcaption>' + esc(f.name) + '<span>' + (f.responsive ? 'Page, ' + fmt(f.w) + ' wide on the canvas' : fmt(f.w) + ' \u00d7 ' + fmt(f.h)) + '</span></figcaption>' + (f.html ? live(f) : frameSvg(f, {width: Math.min(f.w, 1100), system})) + '</figure>';
  const many = design.pages.length > 1;
  const body = design.pages.map((p) => { const frames = pageFrames(design, p.id); return frames.length || many ? (many ? '<h2>' + esc(p.name) + '</h2>' : '') + (frames.map(figure).join('\n') || '<p class="empty">No artboards on this page.</p>') : ''; }).join('\n');
  const sys = system ? ' \u00b7 ' + esc(system.name) + ['primary', 'accent', 'background', 'text'].map((k) => '<i class="sw" title="' + k + '" style="background:' + system.colors[k] + '"></i>').join('') : '';
  const style = system ? 'body{font-family:' + esc(fontCss({family: 'sans', size: 15, weight: 400}, system)) + '}h1{font-family:' + esc(fontCss({family: 'sans', size: 40, weight: 600}, system)) + '}' : '';
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_STYLE + style + '</style></head><body>'
    + '<h1>' + esc(title) + '</h1><p class="meta">' + (when ? esc(when) : '') + sys + '</p>'
    + (design.frames.length ? body : '<p class="empty">This canvas has no artboards yet.</p>')
    + (design.frames.some((f) => f.html && !f.responsive) ? '<script>' + FIT_SCRIPT + '</script>' : '') + '</body></html>';
}
/** Scales each fixed live artboard of a page to its box. */
const FIT_SCRIPT = 'function vxFit(){document.querySelectorAll(".live.fixed").forEach(function(b){var w=+b.dataset.w,f=b.querySelector("iframe");f.style.transform="scale("+(b.clientWidth/w)+")"})}addEventListener("resize",vxFit);vxFit();';
const PRINT_CSP = "sandbox allow-scripts allow-modals allow-popups; frame-ancestors 'self'; base-uri 'none'";

/**
 * A design as a document to print or save as PDF: one sheet per artboard (of one page, or one
 * artboard), each exactly its artboard's size, in order. Drawn artboards are vector SVG, live ones
 * their sandboxed HTML. auto: the print dialog opens once it has loaded.
 */
export function printPage(design, {title = 'Untitled design', pageId = '', frameId = '', system = null, auto = true} = {}) {
  const frames = design.frames.filter((f) => (frameId ? f.id === frameId : pageId ? f.page === pageId : true));
  const rules = frames.map((f, i) => '@page a' + i + '{size:' + fmt(f.w) + 'px ' + fmt(f.h) + 'px;margin:0}.a' + i + '{page:a' + i + ';width:' + fmt(f.w) + 'px;height:' + fmt(f.h) + 'px}').join('');
  const sheets = frames.map((f, i) => '<section class="sheet a' + i + '" aria-label="' + esc(f.name) + '">'
    + (f.html ? '<iframe sandbox="allow-scripts" title="' + esc(f.name) + '" srcdoc="' + attr(artboardDoc({...f, responsive: false}, {system})) + '"></iframe>' : frameSvg(f, {system}))
    + '</section>').join('');
  const style = '@page{margin:0}html,body{margin:0;padding:0}.sheet{position:relative;overflow:hidden;break-after:page;background:#fff}.sheet:last-of-type{break-after:auto}.sheet svg,.sheet iframe{display:block;border:0;width:100%;height:100%}'
    + '.bar{display:flex;gap:12px;align-items:center;padding:12px 16px;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#1f1f1f;color:#fff;position:sticky;top:0;z-index:2}.bar button{font:inherit;padding:6px 12px;border-radius:8px;border:0;background:#fff;color:#1f1f1f;cursor:pointer}'
    + '@media screen{body{background:#8a8a8a}.sheet{margin:24px auto;box-shadow:0 2px 18px rgba(0,0,0,.25)}}@media print{.bar{display:none}}' + rules;
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + style + '</style></head><body>'
    + '<div class="bar"><b style="flex:1">' + esc(title) + ' \u00b7 ' + frames.length + ' page' + (frames.length === 1 ? '' : 's') + '</b><button type="button" onclick="print()">Print or save as PDF</button></div>'
    + (sheets || '<p style="padding:24px">No artboards to print.</p>')
    + (auto && frames.length ? '<script>addEventListener("load",function(){setTimeout(function(){print()},600)})</script>' : '') + '</body></html>';
}

/** What the Artifacts page's card draws: the first frame (of the first page that has one) as a small SVG (under about 8 KB). */
export function designPreview(design, budget = 8000) {
  const f = design.pages.map((p) => pageFrames(design, p.id)[0]).find(Boolean);
  if (!f) return {frames: 0, svg: null};
  const system = design.system ?? null;
  let n = f.layers.length;
  let svg = frameSvg(f, {width: 320, images: false, maxLayers: n, system});
  while (svg.length > budget && n > 0) { n = Math.floor(n * 0.7); svg = frameSvg(f, {width: 320, images: false, maxLayers: n, system}); }
  return {frames: design.frames.length, w: f.w, h: f.h, name: f.name, svg: svg.length <= budget ? svg : null, fill: f.fill};
}

// ----------------------------------------------------------------------- the kind

export const DESCRIPTION = 'Design: a canvas of pages of artboards (frames) for web pages, app screens, prototypes, posters, social posts and slides, that the person edits with you live. '
  + 'Before you make or substantially change one, read its guide artifact-design (the skill tool, or the artifact tool with action guide) (craft, layout, type, colour, accessibility, live artboards, design systems). '
  + 'Two kinds of artboard. A live artboard {name, w, h, html, responsive, props} is real HTML and CSS in a sandboxed frame: use it for web pages, app screens, dashboards and prototypes with working controls; responsive true makes it a page that lays out at any width (w is its width on the canvas, h its height there). '
  + 'In its HTML: a href="#artboard-<name or id>" links to another artboard in Play; data-picture-slot="name" marks a box the person fills with a picture; props are tweaks [{key, label, type: color|number|text|boolean|select, value, options, min, max, step, unit}] the person changes in the inspector: color and number become var(--key), boolean and select an attribute data-key on <html>, text the content of [data-prop=key]. '
  + 'The design system, when there is one, is in every live artboard: var(--ds-background|text|primary|secondary|accent|muted|radius|font-heading|font-body) and its own tokens.css and component classes. '
  + 'A drawn artboard {name, preset or w/h, fill, layers} holds vector layers {kind: rect|ellipse|text|image|line|group|sticky|path, name, x, y, w, h, rot, fill, stroke, strokeWidth, radius, opacity, shadow {x, y, blur, color}, text, font {family: sans|serif|mono|rounded, face, size, weight, align, lineHeight, color, italic}, src (https), fit, arrow, points, children}: posters, social images, diagrams. Positions are pixels from the frame\'s top left; later layers draw on top. '
  + 'Presets: desktop 1440x1024, tablet 834x1194, phone 390x844, slide 1920x1080, square 1080x1080, story 1080x1920, a4 794x1123. '
  + 'create {title, frames} (or pages: [{name, frames}]) makes a new design. read {id} gives the pages, frames (a live one with its html), layers, ids and open comment threads: read before you edit, the person may have changed it. '
  + 'edit {id, ops, label}; ops in order: add_page {name, after}, rename_page {page, name}, delete_page {page}, add_frame {page, after, ...artboard}, update_frame {frame, name, w, h, fill, preset, html, responsive, props}, edit_html {frame, edits: [{old, new}]} (each old text found exactly once), delete_frame {frame}, add_layers {frame, layers, after, parent}, update_layer {layer, ...}, delete_layer {layer}, reorder {layer, to: front|back|forward|backward|index}, set_styles {styles: {colors, fonts}}. '
  + 'reply {id, comment, text, resolve} answers a comment thread. Every edit is a version the person can go back to.';

const LAYER_SCHEMA = {type: 'json', description: 'A layer object (see the tool description).'};

function result(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this design as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you made or changed.', ...extra};
}

export function createKind({service, where, ask, comments, designSystemOf = async () => null, designSystemCss = async () => ''} = {}) {
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a design.', 409);
    return {view: out.artifact, design: parseDesign(out.bytes.toString('utf8'))};
  }
  // The design system of a design, with its CSS for live artboards.
  const systemOf = async (id) => {
    try {
      const summary = await designSystemOf(id);
      if (!summary) return null;
      let css = '';
      try { css = await designSystemCss(id) ?? ''; } catch { css = ''; }
      return cleanSystem({...summary, css});
    } catch { return null; }
  };
  const hash = (s) => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36); };
  const stampOf = async (view, system) => { const sys = system === undefined ? await systemOf(view.id) : system; return view.revision + '.' + await comments.stamp(view.id) + '.' + (sys?.id ?? '') + (sys?.css ? '.' + hash(sys.css) : ''); };
  // What the agent reads of a design system: the summary, not its CSS.
  const forAgent = (system) => { if (!system) return null; const {css, ...rest} = system; return css ? {...rest, css: 'tokens.css and component CSS are in every live artboard (design_system read for the names)'} : rest; };
  async function create({title, pages, frames, styles, projectId = '', sessionId, author, label}) {
    const design = parseDesign({pages, frames, styles});
    guard(design);
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled design', type: TYPE, content: designText(design), projectId, sessionId, author, label});
    if (sessionId) await comments.setSession(view.id, sessionId);
    return view;
  }
  const anchorLine = (design, anchor) => {
    if (!anchor) return '';
    const f = findFrame(design, anchor);
    if (f) return ' on the frame "' + f.name + '" (' + f.id + ')';
    const at = findLayer(design, anchor);
    return at ? ' on the layer "' + at.layer.name + '" (' + at.layer.id + ', in frame ' + at.frame.id + ')' : '';
  };

  function tool() {
    return {
      name: TOOL,
      description: DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the design id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        frames: {type: 'array', description: 'create: the frames (on one page): drawn {name, preset or w and h, fill, layers} or live {name, w, h, html, responsive, props}.', items: {type: 'json'}},
        pages: {type: 'array', description: 'create: pages, each {name, frames}, instead of frames.', items: {type: 'json'}},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['add_page', 'rename_page', 'delete_page', 'add_frame', 'update_frame', 'edit_html', 'delete_frame', 'add_layers', 'update_layer', 'delete_layer', 'reorder', 'set_styles']},
          page: {type: 'string', description: 'A page id (rename_page, delete_page, add_frame).'},
          frame: {type: 'string', description: 'A frame id (update_frame, edit_html, delete_frame, add_layers).'},
          layer: {type: 'string', description: 'A layer id (update_layer, delete_layer, reorder).'},
          layers: {type: 'array', description: 'add_layers, add_frame: layer objects.', items: LAYER_SCHEMA},
          after: {type: 'string', description: 'add_page: a page id; add_frame: a frame id; add_layers: a layer id to put the new layers above.'},
          parent: {type: 'string', description: 'add_layers: a group id to add into.'},
          to: {type: 'json', description: 'reorder: front, back, forward, backward, or an index.'},
          preset: {type: 'string', enum: [...Object.keys(PRESETS), ...Object.keys(PRESET_ALIASES)]},
          styles: {type: 'json', description: 'set_styles: {colors, fonts}.'},
          kind: {type: 'string', enum: LAYER_KINDS}, name: {type: 'string'},
          x: {type: 'number'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'}, rot: {type: 'number'},
          fill: {type: 'string'}, stroke: {type: 'string'}, strokeWidth: {type: 'number'}, radius: {type: 'number'}, opacity: {type: 'number'},
          shadow: {type: 'json', description: '{x, y, blur, color}, or null to remove.'}, text: {type: 'string'}, font: {type: 'json', description: '{family, size, weight, align, lineHeight, color}; only the keys given change.'},
          src: {type: 'string'}, fit: {type: 'string', enum: ['cover', 'contain']}, children: {type: 'array', items: LAYER_SCHEMA},
          arrow: {type: 'boolean', description: 'update_layer of a line: an arrowhead at its end.'}, points: {type: 'json', description: 'update_layer of a path: [[x, y], ...] from 0 to 1000.'},
          hidden: {type: 'boolean'}, locked: {type: 'boolean'},
          html: {type: 'string', description: 'add_frame, update_frame: a live artboard\'s whole HTML (a document or a body fragment).'},
          responsive: {type: 'boolean', description: 'add_frame, update_frame: a live artboard that is a page, fluid at any width.'},
          props: {type: 'array', description: 'add_frame, update_frame: a live artboard\'s tweaks.', items: {type: 'json'}},
          edits: {type: 'array', description: 'edit_html: [{old, new}] exact replacements.', items: {type: 'json'}},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Design needs an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const pages = Array.isArray(args.pages) && args.pages.length ? args.pages : undefined;
          const frames = Array.isArray(args.frames) && args.frames.length ? args.frames : pages ? [] : [{preset: 'desktop'}];
          const view = await create({title: args.title, pages, frames, projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          const {design} = await load(view.id);
          return result(view, {pages: design.pages.map((p) => ({id: p.id, name: p.name})), frames: design.frames.map((f) => ({id: f.id, name: f.name, page: f.page, layers: f.layers.length}))});
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, design} = await load(id);
          const system = await systemOf(id);
          const open = (await comments.list(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, on: c.blockId || null, about: c.quote || undefined, messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))}));
          return {id, title: view.title, version: view.version, ...(system ? {designSystem: forAgent(system)} : {}), ...compactDesign(design), openComments: open};
        }
        if (args.action === 'edit') {
          let touched = [];
          const system = await systemOf(id);
          const out = await store().transform(id, (before, view) => {
            if (view.type !== TYPE || !isDesignText(before)) throw bad('This artifact is not a design: use the artifact tool.');
            const design = withSystem(parseDesign(before), system);
            touched = applyAgentOps(design, args.ops);
            return designText(design);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          return result(view, {changed: touched});
        }
        if (args.action === 'reply') {
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {design: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit or reply.');
      },
    };
  }

  function routes(route, body) {
    const base = '/api/artifacts/' + TYPE;
    route(base, ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, design} = await load(id);
      const system = await systemOf(id);
      const stamp = await stampOf(view, system);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {stamp, artifact: view, design, designSystem: system, comments: await comments.list(id), sessionId: (await comments.sessionOf(id)) ?? view.sessionId ?? null};
    });
    // A new design: one empty page (the editor shows the tips), or one artboard of a preset asked for.
    route(base + '/create', ['POST'], async (request) => {
      const input = await body(request);
      const preset = presetOf(input.preset);
      const frames = Array.isArray(input.frames) && input.frames.length ? input.frames : preset ? [{preset: input.preset, name: preset.name}] : [];
      const view = await create({title: input.title, frames, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      const {design} = await load(view.id);
      return {artifact: view, design, designSystem: null, stamp: await stampOf(view)};
    });
    route(base + '/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view;
      let design = null;
      const system = await systemOf(id);
      if (Array.isArray(input.ops) && input.ops.length) {
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a design.', 409);
          design = withSystem(parseDesign(before), system);
          applyEditorOps(design, input.ops);
          return designText(design);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !design) { const got = await load(id); view = view ?? got.view; design = design ?? got.design; }
      return {stamp: await stampOf(view, system), artifact: view, design, designSystem: system};
    });
    // Print or save as PDF: one sheet per artboard of a page (or one artboard), each its own size.
    route(base + '/print', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const version = Number(url.searchParams.get('version')) || undefined;
      const out = await store().bytes(id, version);
      if (out.artifact.type !== TYPE) throw bad('This artifact is not a design.', 409);
      const design = parseDesign(out.bytes.toString('utf8'));
      const pageId = url.searchParams.get('page') ?? '', frameId = url.searchParams.get('frame') ?? '';
      const html = printPage(design, {title: out.artifact.title, pageId: findPage(design, pageId)?.id ?? '', frameId: findFrame(design, frameId)?.id ?? '',
        system: (await systemOf(id)) ?? design.system ?? null, auto: url.searchParams.get('auto') !== '0'});
      return new Response(html, {headers: {'content-type': 'text/html; charset=utf-8', 'content-security-policy': PRINT_CSP, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'}});
    });
    route(base + '/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a design.', 409);
      const text = designText(withSystem(parseDesign(old.bytes.toString('utf8')), await systemOf(id)));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route(base + '/comment', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, design} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const anchor = String(input.anchor ?? input.blockId ?? '');
        const what = findFrame(design, anchor)?.name ?? findLayer(design, anchor)?.layer.name ?? '';
        thread = await comments.add(id, {blockId: anchor, quote: input.quote ?? what, text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Design comment] ' + (name || 'The person') + ' mentioned you in a comment on the design "' + view.title + '" (design id ' + id + ')' + anchorLine(design, thread.blockId) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the design (design tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await comments.list(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route(base + '/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, design} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const asked = await ask(view, '[Design request] About the design "' + view.title + '" (design id ' + id + ')' + anchorLine(design, String(input.anchor ?? '')) + ':\n\n' + text
        + '\n\nRead the design (design tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {design} = await load(id); return designPreview(design); } catch { return null; }
  }
  // The page: in the design system given by the caller when there is one, else the design's own copy of it.
  const page = (text, meta = {}) => designPage(parseDesign(text), meta);
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page};
}

/** Who the person calls to the agent in a comment (the same words as Docs). */
const MENTION = /(^|[\s(])@(?:claude|vertex|agent|assistant|ai)\b/i;
