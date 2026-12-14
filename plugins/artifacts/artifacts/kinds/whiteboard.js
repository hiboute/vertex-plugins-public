/**
 * artifacts/kinds/whiteboard.js: the Whiteboard kind, as Claude's Whiteboard: an infinite canvas
 * of sticky notes, shapes of many kinds, text, sections (frames), tables, pictures (uploads, links
 * and drawings the agent writes as SVG), embeds (small working pages), pen strokes, lines and
 * arrows that hold on to items and route in straight lines, right angles or curves, on one or
 * more pages. The person draws on it live (web: whiteboard.client.js, iPhone, iPad and Mac:
 * WhiteboardEditorView.swift), votes on items, comments on an item or a point and @mentions the
 * agent there; the agent reads and edits it with the `whiteboard` tool, and first claims the
 * ground it is about to fill, so the person sees where it works. Every edit is a version; the
 * person's own edits within ten minutes of each other share one.
 *
 * A version is JSON: {format: 'vx-board', v: 1, items: [...], pages?: [{id, name}]}, an item being
 *   {id, kind: sticky|rect|ellipse|diamond|text|arrow|line|pen|frame|image|table|embed, x, y, w,
 *    h, rot?, text, color (a palette name or #rrggbb), stroke (line width), size? (font size),
 *    align? (left|center|right), shape? (rect: rounded|pill|hexagon|parallelogram|triangle|
 *    cylinder|document|cloud), hollow?, points? (line, pen: [x, y] relative to x, y), from?/to?
 *    (arrow: an item id or a point {x, y}), route? (straight|elbow|curve), head? (end|start|both|
 *    none), dash?, fromSide?/toSide? (top|right|bottom|left), src? (image), rows?/cols?/fills?
 *    (table), html?/state? (embed), votes? (names), locked?, page? (a page id; none: the first
 *    page), z}.
 * Board coordinates are pixels, y down. An arrow has no box of its own: its ends make it. Fields
 * newer than an editor (iPhone, iPad, Mac) are kept when that editor sets an item without them;
 * the web editor sends whole items (`full: true`).
 *
 *   GET  /api/artifacts/whiteboard?id=&stamp=   {board, stamp, artifact, comments, sessionId, claim} (or {same: true})
 *   GET  /api/artifacts/whiteboard/export?id=&format=svg&page=&version=   the page as an SVG file
 *   POST /api/artifacts/whiteboard/create       {title?, projectId?, items?} -> a new board ("Untitled whiteboard")
 *   POST /api/artifacts/whiteboard/ops          {id, ops, title?}: the person's live edits, item by item
 *   POST /api/artifacts/whiteboard/presence     {id, page, view: {x, y, w, h}, selected}: what the person looks at
 *   POST /api/artifacts/whiteboard/restore      {id, version}: an earlier version becomes the newest
 *   POST /api/artifacts/whiteboard/comment      {id, action: add|reply|resolve|reopen|delete, item?, x?, y?, ...}
 *   POST /api/artifacts/whiteboard/ask          {id, text, items?, x?, y?, page?}: "Ask" in the editor's bar
 */
import { randomBytes } from 'node:crypto';
import { MENTION } from '../docs.js';

export const TYPE = 'whiteboard';
export const TOOL = 'whiteboard';
export const FORMAT = 'vx-board';
export const AGENT_NAME = 'Vertex';
export const KINDS = ['sticky', 'rect', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'pen', 'frame', 'image', 'table', 'embed'];
/** The outlines a `rect` can take (`shape`); plain rect is the default. */
export const SHAPES = ['rect', 'rounded', 'pill', 'hexagon', 'parallelogram', 'triangle', 'cylinder', 'document', 'cloud'];
export const SIDES = ['top', 'right', 'bottom', 'left'];
export const ROUTES = ['straight', 'elbow', 'curve'];
export const HEADS = ['end', 'start', 'both', 'none'];
export const ALIGNS = ['left', 'center', 'right'];
export const MAX_ITEMS = 2000;
export const MAX_PAGES = 30;
export const MAX_HTML = 16000;
export const MAX_SVG = 200_000;
const MAX_TEXT = 4000;
const MAX_POINTS = 2000;
const MAX_ROWS = 60, MAX_COLS = 20, MAX_CELL = 500;
const LIMIT = 1_000_000;
const CLAIM_MS = 3 * 60_000;

/** The palette: each name has a fill (notes, shapes), a line (outlines, strokes, arrows) and a text colour. */
export const COLORS = {
  yellow: {fill: '#fff1a8', line: '#d4a800', text: '#7a5c00'},
  orange: {fill: '#ffdcbf', line: '#e07a2e', text: '#a4501a'},
  red: {fill: '#ffcdc8', line: '#d64541', text: '#a12a26'},
  pink: {fill: '#ffd3e8', line: '#c2417a', text: '#8f2a5a'},
  purple: {fill: '#e4d9ff', line: '#7a5af5', text: '#5638c4'},
  blue: {fill: '#d5e5ff', line: '#3b6fd8', text: '#2a52a8'},
  teal: {fill: '#ccefea', line: '#1f9c8f', text: '#16736a'},
  green: {fill: '#d6f2d3', line: '#2f9e44', text: '#22743a'},
  gray: {fill: '#eceae4', line: '#7b7f87', text: '#4a4d52'},
  white: {fill: '#ffffff', line: '#c9c6be', text: '#1f1f1f'},
  black: {fill: '#ffffff', line: '#1f1f1f', text: '#1f1f1f'},
};
export const COLOR_NAMES = Object.keys(COLORS);
const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOR = {sticky: 'yellow', rect: 'blue', ellipse: 'blue', diamond: 'blue', text: 'black', arrow: 'black', line: 'black', pen: 'black', frame: 'gray', image: 'gray', table: 'gray', embed: 'gray'};
export const DEFAULT_SIZE = {sticky: [200, 200], rect: [220, 120], ellipse: [200, 130], diamond: [200, 140], text: [260, 48], arrow: [0, 0], line: [200, 0], pen: [100, 100], frame: [640, 420], image: [320, 220], table: [360, 120], embed: [420, 320]};
const FONT_SIZE = {sticky: 16, rect: 15, ellipse: 15, diamond: 14, text: 20, frame: 15, table: 14};
const GAP = 40;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
export const newId = () => 'i' + randomBytes(5).toString('hex');
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const r1 = (n) => Math.round(n * 10) / 10;
const finite = (v) => typeof v === 'number' ? Number.isFinite(v) : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
const coord = (v, d = 0) => finite(v) ? r1(Math.min(LIMIT, Math.max(-LIMIT, Number(v)))) : d;
const size = (v, d) => finite(v) ? r1(Math.min(20000, Math.max(1, Number(v)))) : d;
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return finite(v) && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

// --------------------------------------------------------------------- colours

const mix = (hex, to, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + to * t).toString(16).padStart(2, '0')).join('');
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** A colour (a palette name or #rrggbb) as {fill, line, text, ink}: ink is the colour of words on the fill. */
export function colorOf(name) {
  if (typeof name === 'string' && HEX.test(name)) {
    const hex = name.toLowerCase();
    const dark = lum(hex) < 0.45;
    return {fill: hex, line: dark ? hex : mix(hex, 0, 0.35), text: dark ? hex : mix(hex, 0, 0.55), ink: dark ? '#ffffff' : '#1f1f1f'};
  }
  return {...(COLORS[name] ?? COLORS.gray), ink: '#1f1f1f'};
}
const cleanColor = (v, d) => (COLOR_NAMES.includes(v) ? v : typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : d);

// ------------------------------------------------------------------- text sizes

/** How many lines `text` takes in `width` at `fontSize` (an estimate: about 0.55 em a letter). */
export function textLines(text, width, fontSize) {
  const per = Math.max(1, Math.floor(Math.max(20, width) / (fontSize * 0.55)));
  return String(text ?? '').split('\n').reduce((n, line) => {
    const plain = stripMarks(line);
    if (!plain) return n + 1;
    // Words do not break, so a line holds whole words.
    let lines = 1, at = 0;
    for (const word of plain.split(/\s+/)) {
      const len = word.length;
      if (at && at + 1 + len > per) { lines += 1 + Math.floor(Math.max(0, len - 1) / per); at = len % per || per; }
      else if (!at && len > per) { lines += Math.floor((len - 1) / per); at = len % per || per; }
      else at += (at ? 1 : 0) + len;
    }
    return n + lines;
  }, 0);
}
/** Word-wraps `text` into lines that fit `width` at `fontSize` (the estimate of textLines). */
export function wrapText(text, width, fontSize) {
  const per = Math.max(1, Math.floor(Math.max(20, width) / (fontSize * 0.55)));
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = stripMarks(raw);
    let cur = '';
    for (let word of line.split(/\s+/).filter(Boolean)) {
      while (word.length > per) { if (cur) { out.push(cur); cur = ''; } out.push(word.slice(0, per)); word = word.slice(per); }
      if (!cur) cur = word; else if (cur.length + 1 + word.length <= per) cur += ' ' + word; else { out.push(cur); cur = word; }
    }
    out.push(cur);
  }
  return out;
}
/** Text without its inline marks (**bold**, *italic*, `code`, [label](url)). */
export function stripMarks(s) {
  return String(s ?? '').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1').replace(/\*\*\*([^*]+)\*\*\*/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1$2').replace(/`([^`]+)`/g, '$1');
}
/** One line of text with its inline marks, as HTML (escaped; links open https only). */
export function inlineHtml(s) {
  const parts = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`/g;
  let at = 0, m;
  while ((m = re.exec(s))) {
    parts.push(esc(s.slice(at, m.index)));
    if (m[1]) parts.push('<a href="' + esc(m[2]) + '" target="_blank" rel="noopener noreferrer">' + esc(m[1]) + '</a>');
    else if (m[3]) parts.push('<b><i>' + esc(m[3]) + '</i></b>');
    else if (m[4]) parts.push('<b>' + esc(m[4]) + '</b>');
    else if (m[5]) parts.push('<i>' + esc(m[5]) + '</i>');
    else parts.push('<code>' + esc(m[6]) + '</code>');
    at = m.index + m[0].length;
  }
  parts.push(esc(s.slice(at)));
  return parts.join('');
}
/** Text with marks and list lines ("- ", "1. ") as HTML. */
export function marksHtml(text) {
  return String(text ?? '').split('\n').map((line) => {
    const li = /^(\s*)(?:[-*]\s+|(\d+)\.\s+)(.*)$/.exec(line);
    if (li) return '<div style="padding-left:1.1em;text-indent:-1.1em">' + (li[2] ? esc(li[2]) + '. ' : '\u2022 ') + inlineHtml(li[3]) + '</div>';
    return '<div>' + (line ? inlineHtml(line) : '<br/>') + '</div>';
  }).join('');
}

// ----------------------------------------------------------------------- items

/** An arrow's end: an item id, or a point ({x, y}, [x, y] or "x,y"). */
export function cleanEnd(v, d) {
  if (typeof v === 'string') {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
    if (m) return {x: coord(m[1]), y: coord(m[2])};
    if (ID.test(v)) return v;
    return d;
  }
  if (Array.isArray(v) && v.length >= 2 && finite(v[0]) && finite(v[1])) return {x: coord(v[0]), y: coord(v[1])};
  if (v && typeof v === 'object') {
    if (typeof v.item === 'string' && ID.test(v.item)) return v.item;
    if (finite(v.x) && finite(v.y)) return {x: coord(v.x), y: coord(v.y)};
  }
  return d;
}
function cleanPoints(list) {
  const out = [];
  for (const p of (Array.isArray(list) ? list : []).slice(0, MAX_POINTS)) {
    const x = Array.isArray(p) ? p[0] : p?.x, y = Array.isArray(p) ? p[1] : p?.y;
    if (finite(x) && finite(y)) out.push([coord(x), coord(y)]);
  }
  return out;
}

/**
 * An SVG drawing made safe to show as a picture: no scripts, event handlers, foreign content or
 * outside references (it is drawn as an <image>, where none of these would run anyway).
 * @param {string} svg the SVG markup.
 * @returns {string} a data: URI, or '' when it is not an SVG or too large.
 */
export function svgSrc(svg) {
  let s = String(svg ?? '').trim().replace(/^<\?xml[^>]*\?>\s*/i, '');
  if (!/^<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s) || s.length > MAX_SVG) return '';
  s = s.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|foreignObject|iframe|object|embed|audio|video|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|audio|video|style)\b[^>]*\/?>/gi, '')
    .replace(/\s(on[a-z]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s((?:xlink:)?href)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (all, _k, v) => (/^["']?#/.test(v) ? all : ''));
  if (!/\sxmlns=/.test(s.slice(0, s.indexOf('>')))) s = s.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
}
function cleanSrc(v) {
  const src = String(v ?? '').trim();
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 2_000_000) return src;
  const svg = /^data:image\/svg\+xml(;charset=utf-8)?(;base64)?,(.*)$/is.exec(src);
  if (svg) {
    let text = '';
    try { text = svg[2] ? Buffer.from(svg[3], 'base64').toString('utf8') : decodeURIComponent(svg[3]); } catch { return ''; }
    return svgSrc(text);
  }
  return /^https:\/\/[^\s"'<>]+$/i.test(src) && src.length <= 2000 ? src : '';
}
function cleanRows(rows) {
  const list = (Array.isArray(rows) ? rows : []).slice(0, MAX_ROWS).map((r) => (Array.isArray(r) ? r : [r]).slice(0, MAX_COLS).map((c) => String(c ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_CELL)));
  const cols = Math.max(1, ...list.map((r) => r.length));
  const out = list.map((r) => [...r, ...Array(cols - r.length).fill('')]);
  return out.length ? out : [['', ''], ['', '']];
}
/** A table's row heights, from its cells' words. */
export function tableRowHeights(rows, cols, fontSize = FONT_SIZE.table) {
  return rows.map((r, ri) => Math.round(Math.max(...r.map((c, ci) => textLines(c, (cols[ci] ?? 120) - 20, fontSize * (ri === 0 ? 1.05 : 1)))) * fontSize * 1.35 + 18));
}
function cleanState(v) {
  if (v === undefined || v === null || v === '') return undefined;
  let value = v;
  if (typeof v === 'string') { try { value = JSON.parse(v); } catch { return undefined; } }
  if (!value || typeof value !== 'object') return undefined;
  const text = JSON.stringify(value);
  return text.length <= MAX_HTML ? JSON.parse(text) : undefined;
}

/** The fields newer than the first editors: kept when an editor that does not know them sets an item. */
const NEWER = ['shape', 'hollow', 'align', 'route', 'head', 'dash', 'fromSide', 'toSide', 'rows', 'cols', 'fills', 'html', 'state', 'votes', 'locked', 'page'];

/** One item, cleaned: unknown kinds become sticky notes, numbers are clamped, text is plain. */
export function cleanItem(input, keepId) {
  const i = input && typeof input === 'object' ? input : {};
  let kind = i.kind;
  let shape = i.shape;
  // Names the agent may use for a kind.
  if (kind !== 'rect' && SHAPES.includes(kind)) { shape = kind; kind = 'rect'; }
  else if (kind === 'section') kind = 'frame';
  else if (kind === 'note') kind = 'sticky';
  else if (kind === 'drawing' || kind === 'svg') kind = 'image';
  else if (kind === 'html') kind = 'embed';
  kind = KINDS.includes(kind) ? kind : 'sticky';
  const id = typeof keepId === 'string' ? keepId : (typeof i.id === 'string' && ID.test(i.id) ? i.id : newId());
  const out = {id, kind};
  const [dw, dh] = DEFAULT_SIZE[kind];
  if (kind === 'arrow') {
    out.from = cleanEnd(i.from, {x: 0, y: 0});
    out.to = cleanEnd(i.to, {x: 120, y: 0});
  } else {
    out.x = coord(i.x); out.y = coord(i.y);
    out.w = size(i.w, dw || 1); out.h = kind === 'line' ? (finite(i.h) ? r1(Math.min(20000, Math.max(0, Number(i.h)))) : 0) : size(i.h, dh || 1);
    const rot = Number(i.rot);
    if (finite(i.rot) && rot % 360 !== 0 && !['line', 'pen', 'table', 'embed'].includes(kind)) { let a = ((rot % 360) + 360) % 360; if (a > 180) a -= 360; out.rot = r1(a); }
  }
  out.text = kind === 'pen' || kind === 'line' ? '' : String(i.text ?? i.label ?? i.alt ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXT);
  out.color = cleanColor(i.color, DEFAULT_COLOR[kind]);
  if (['rect', 'ellipse', 'diamond', 'arrow', 'line', 'pen', 'frame'].includes(kind)) out.stroke = clampInt(i.stroke, 1, 16, kind === 'pen' ? 3 : 2);
  if (kind === 'text') out.size = clampInt(i.size, 8, 200, 20);
  else if (['sticky', 'rect', 'ellipse', 'diamond', 'table'].includes(kind) && finite(i.size) && clampInt(i.size, 8, 120, 0) !== FONT_SIZE[kind]) out.size = clampInt(i.size, 8, 120, FONT_SIZE[kind]);
  if (['sticky', 'rect', 'ellipse', 'diamond', 'text'].includes(kind) && ALIGNS.includes(i.align) && i.align !== (kind === 'text' ? 'left' : 'center')) out.align = i.align;
  if (kind === 'rect' && SHAPES.includes(shape) && shape !== 'rect') out.shape = shape;
  if (['rect', 'ellipse', 'diamond'].includes(kind) && i.hollow === true) out.hollow = true;
  if (kind === 'pen') { out.points = cleanPoints(i.points); if (!out.points.length) out.points = [[0, 0]]; }
  if (kind === 'line') {
    out.points = cleanPoints(i.points);
    if (out.points.length < 2) out.points = [[0, 0], [out.w, out.h]];
    else if (!finite(i.w)) { out.w = r1(Math.max(1, ...out.points.map((q) => q[0]))); out.h = r1(Math.max(0, ...out.points.map((q) => q[1]))); }
  }
  if (kind === 'image') out.src = i.svg ? svgSrc(i.svg) : cleanSrc(i.src);
  if (kind === 'arrow') {
    if (ROUTES.includes(i.route) && i.route !== 'straight') out.route = i.route;
    if (HEADS.includes(i.head) && i.head !== 'end') out.head = i.head;
    if (i.dash === true) out.dash = true;
    if (SIDES.includes(i.fromSide)) out.fromSide = i.fromSide;
    if (SIDES.includes(i.toSide)) out.toSide = i.toSide;
  }
  if (kind === 'table') {
    out.rows = cleanRows(i.rows);
    const n = out.rows[0].length;
    const cols = (Array.isArray(i.cols) ? i.cols : []).slice(0, n).map((c) => clampInt(c, 40, 1200, 140));
    out.cols = [...cols, ...Array(n - cols.length).fill(140)];
    const fills = {};
    if (i.fills && typeof i.fills === 'object') for (const [k, v] of Object.entries(i.fills)) {
      const m = /^(\d+),(\d+)$/.exec(k);
      const c = cleanColor(v, null);
      if (m && c && Number(m[1]) < out.rows.length && Number(m[2]) < n && Object.keys(fills).length < 400) fills[k] = c;
    }
    if (Object.keys(fills).length) out.fills = fills;
    out.w = out.cols.reduce((a, b) => a + b, 0);
    out.h = tableRowHeights(out.rows, out.cols, out.size ?? FONT_SIZE.table).reduce((a, b) => a + b, 0);
  }
  if (kind === 'embed') {
    out.html = String(i.html ?? '').slice(0, MAX_HTML);
    if (!out.text) out.text = oneLine(/<title>([^<]*)<\/title>/i.exec(out.html)?.[1] ?? '', 80);
    const state = cleanState(i.state);
    if (state !== undefined) out.state = state;
  }
  if (Array.isArray(i.votes) && !['arrow', 'line', 'pen'].includes(kind)) {
    const votes = [...new Set(i.votes.map((v) => oneLine(v, 60)).filter(Boolean))].slice(0, 100);
    if (votes.length) out.votes = votes;
  }
  if (i.locked === true) out.locked = true;
  if (typeof i.page === 'string' && ID.test(i.page)) out.page = i.page;
  out.z = finite(i.z) ? Math.round(Number(i.z) * 1000) / 1000 : 0;
  return out;
}

/** Arrows whose item ends are gone are dropped (the item they pointed at was deleted). */
function dropDangling(board) {
  const ids = new Set(board.items.filter((x) => x.kind !== 'arrow').map((x) => x.id));
  board.items = board.items.filter((x) => x.kind !== 'arrow' || [x.from, x.to].every((e) => typeof e !== 'string' || ids.has(e)));
  return board;
}

/** The board's pages (at least one). */
export const pagesOf = (board) => (board.pages?.length ? board.pages : [{id: 'p1', name: 'Page 1'}]);
/** The page an item is on. */
export const pageOf = (item, board) => item.page ?? pagesOf(board)[0].id;
function cleanPages(list) {
  const seen = new Set();
  const out = [];
  for (const p of (Array.isArray(list) ? list : []).slice(0, MAX_PAGES)) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !ID.test(p.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({id: p.id, name: oneLine(p.name, 80) || 'Page ' + (out.length + 1)});
  }
  return out;
}
/** Items on a page that is gone go to the first page; one page called p1 is no list at all. */
function settlePages(board) {
  const pages = cleanPages(board.pages);
  if (pages.length <= 1 && (!pages.length || pages[0].id === 'p1')) delete board.pages; else board.pages = pages;
  const ids = new Set(pagesOf(board).map((p) => p.id));
  const first = pagesOf(board)[0].id;
  for (const it of board.items) if (it.page && (!ids.has(it.page) || it.page === first)) delete it.page;
  return board;
}

/** A board from its JSON text (or an empty one). */
export function parseBoard(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const items = Array.isArray(value?.items) ? value.items.slice(0, MAX_ITEMS).map((x) => cleanItem(x)) : [];
  const seen = new Set();
  for (const x of items) { if (seen.has(x.id)) x.id = newId(); seen.add(x.id); }
  const board = {format: FORMAT, v: 1, items};
  if (Array.isArray(value?.pages)) board.pages = value.pages;
  return dropDangling(settlePages(board));
}
export const boardText = (board) => JSON.stringify({format: FORMAT, v: 1, items: board.items, ...(board.pages?.length ? {pages: board.pages} : {})});
export const isBoardText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// -------------------------------------------------------------------- geometry

const byIdOf = (items) => new Map(items.map((x) => [x.id, x]));
const centre = (b) => ({x: b.x + b.w / 2, y: b.y + b.h / 2});

/** Where a line from the centre of `it` towards (tx, ty) leaves its outline. */
export function edgePoint(it, tx, ty) {
  const hw = Math.max(1, it.w / 2), hh = Math.max(1, it.h / 2);
  const cx = it.x + hw, cy = it.y + hh;
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return {x: cx, y: cy};
  let t;
  if (it.kind === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (it.kind === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  t = Math.min(1, t);
  return {x: cx + dx * t, y: cy + dy * t};
}

const DIR = {top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0]};
const sidePoint = (b, side) => (side === 'top' ? {x: b.x + b.w / 2, y: b.y} : side === 'bottom' ? {x: b.x + b.w / 2, y: b.y + b.h} : side === 'left' ? {x: b.x, y: b.y + b.h / 2} : {x: b.x + b.w, y: b.y + b.h / 2});
/** The sides of two boxes that face each other: across the wider gap. */
export function facingSides(a, b) {
  const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  const ca = centre(a), cb = centre(b);
  if (gx >= gy) return cb.x >= ca.x ? ['right', 'left'] : ['left', 'right'];
  return cb.y >= ca.y ? ['bottom', 'top'] : ['top', 'bottom'];
}
const horiz = (side) => side === 'left' || side === 'right';
function simplify(pts) {
  const out = [];
  for (const p of pts) {
    const q = [r1(p[0]), r1(p[1])];
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 0.05 && Math.abs(last[1] - q[1]) < 0.05) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((Math.abs(prev[0] - last[0]) < 0.05 && Math.abs(last[0] - q[0]) < 0.05) || (Math.abs(prev[1] - last[1]) < 0.05 && Math.abs(last[1] - q[1]) < 0.05))) out[out.length - 1] = q;
    else out.push(q);
  }
  return out;
}
/** Right-angle legs from s (leaving by side sd) to e (entering by side ed). */
export function elbowPoints(s, sd, e, ed) {
  const out = 24;
  const [sx, sy] = DIR[sd], [ex, ey] = DIR[ed];
  if (horiz(sd) && horiz(ed)) {
    if (sd !== ed && (e.x - s.x) * sx > 0) { const mx = (s.x + e.x) / 2; return simplify([[s.x, s.y], [mx, s.y], [mx, e.y], [e.x, e.y]]); }
    if (sd === ed) { const x = sx > 0 ? Math.max(s.x, e.x) + out : Math.min(s.x, e.x) - out; return simplify([[s.x, s.y], [x, s.y], [x, e.y], [e.x, e.y]]); }
    const my = (s.y + e.y) / 2;
    return simplify([[s.x, s.y], [s.x + sx * out, s.y], [s.x + sx * out, my], [e.x + ex * out, my], [e.x + ex * out, e.y], [e.x, e.y]]);
  }
  if (!horiz(sd) && !horiz(ed)) {
    if (sd !== ed && (e.y - s.y) * sy > 0) { const my = (s.y + e.y) / 2; return simplify([[s.x, s.y], [s.x, my], [e.x, my], [e.x, e.y]]); }
    if (sd === ed) { const y = sy > 0 ? Math.max(s.y, e.y) + out : Math.min(s.y, e.y) - out; return simplify([[s.x, s.y], [s.x, y], [e.x, y], [e.x, e.y]]); }
    const mx = (s.x + e.x) / 2;
    return simplify([[s.x, s.y], [s.x, s.y + sy * out], [mx, s.y + sy * out], [mx, e.y + ey * out], [e.x, e.y + ey * out], [e.x, e.y]]);
  }
  // One level, one upright: one corner when both legs run forward.
  if (horiz(sd)) {
    if ((e.x - s.x) * sx > 0 && (s.y - e.y) * ey > 0) return simplify([[s.x, s.y], [e.x, s.y], [e.x, e.y]]);
    const a = [s.x + sx * out, s.y], b = [e.x, e.y + ey * out];
    return simplify([[s.x, s.y], a, [a[0], b[1]], b, [e.x, e.y]]);
  }
  if ((e.y - s.y) * sy > 0 && (s.x - e.x) * ex > 0) return simplify([[s.x, s.y], [s.x, e.y], [e.x, e.y]]);
  const a = [s.x, s.y + sy * out], b = [e.x + ex * out, e.y];
  return simplify([[s.x, s.y], a, [b[0], a[1]], b, [e.x, e.y]]);
}

/**
 * An arrow's route: {pts: [[x, y], ...], curve?: [c1, c2]} (a curve is one cubic from pts[0] to
 * pts[1] through the two control points). Ends on items meet their outline (straight) or the
 * middle of a side (elbow, curve, or a side the arrow names).
 */
export function arrowRoute(arrow, byId) {
  const it = (e) => (typeof e === 'string' ? byId.get(e) : null);
  const A = it(arrow.from), B = it(arrow.to);
  const pa = A ? centre(A) : (arrow.from && typeof arrow.from === 'object' ? arrow.from : {x: 0, y: 0});
  const pb = B ? centre(B) : (arrow.to && typeof arrow.to === 'object' ? arrow.to : {x: 0, y: 0});
  const route = arrow.route || 'straight';
  const boxA = A ? {x: A.x, y: A.y, w: A.w, h: A.h} : {x: pa.x, y: pa.y, w: 0, h: 0};
  const boxB = B ? {x: B.x, y: B.y, w: B.w, h: B.h} : {x: pb.x, y: pb.y, w: 0, h: 0};
  const [fs, ts] = facingSides(boxA, boxB);
  const sd = arrow.fromSide || fs, ed = arrow.toSide || ts;
  if (route === 'straight') {
    const s = A ? (arrow.fromSide ? sidePoint(A, sd) : edgePoint(A, arrow.toSide && B ? sidePoint(B, ed).x : pb.x, arrow.toSide && B ? sidePoint(B, ed).y : pb.y)) : pa;
    const e = B ? (arrow.toSide ? sidePoint(B, ed) : edgePoint(B, s.x, s.y)) : pb;
    return {pts: [[r1(s.x), r1(s.y)], [r1(e.x), r1(e.y)]]};
  }
  const s = A ? sidePoint(A, sd) : pa, e = B ? sidePoint(B, ed) : pb;
  if (route === 'curve') {
    const d = Math.max(40, Math.hypot(e.x - s.x, e.y - s.y) / 2.5);
    const c1 = [r1(s.x + DIR[sd][0] * d), r1(s.y + DIR[sd][1] * d)], c2 = [r1(e.x + DIR[ed][0] * d), r1(e.y + DIR[ed][1] * d)];
    return {pts: [[r1(s.x), r1(s.y)], [r1(e.x), r1(e.y)]], curve: [c1, c2]};
  }
  return {pts: elbowPoints(s, sd, e, ed)};
}
const bez = (p0, c1, c2, p1, t) => { const u = 1 - t; return [u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1]]; };
/** The middle of a route (along its length), where its label sits. */
export function routeMiddle(r) {
  if (r.curve) return bez(r.pts[0], r.curve[0], r.curve[1], r.pts[1], 0.5);
  const lens = r.pts.slice(1).map((p, i) => Math.hypot(p[0] - r.pts[i][0], p[1] - r.pts[i][1]));
  let half = lens.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lens.length; i++) {
    if (half <= lens[i] || i === lens.length - 1) { const t = lens[i] ? half / lens[i] : 0; const a = r.pts[i], b = r.pts[i + 1]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    half -= lens[i];
  }
  return r.pts[0];
}
/** The SVG path of a route. */
export const routePath = (r) => (r.curve ? 'M' + r.pts[0].join(',') + ' C' + r.curve[0].join(',') + ' ' + r.curve[1].join(',') + ' ' + r.pts[1].join(',') : 'M' + r.pts.map((p) => p.join(',')).join(' L'));
/** The arrowheads of a route: [[tipX, tipY, fromX, fromY], ...] (each points from `from` to the tip). */
export function routeHeads(r, head = 'end') {
  const p = r.pts, out = [];
  const before = r.curve ? r.curve[1] : p[p.length - 2];
  const after = r.curve ? r.curve[0] : p[1];
  if (head === 'end' || head === 'both') out.push([p[p.length - 1][0], p[p.length - 1][1], before[0], before[1]]);
  if (head === 'start' || head === 'both') out.push([p[0][0], p[0][1], after[0], after[1]]);
  return out;
}

/** The two ends of an arrow: {x1, y1, x2, y2}. */
export function arrowEnds(arrow, byId) {
  const r = arrowRoute(arrow, byId);
  const a = r.pts[0], b = r.pts[r.pts.length - 1];
  return {x1: a[0], y1: a[1], x2: b[0], y2: b[1]};
}

/** The box an item takes on the board (an arrow's: the box of its route). */
export function boxOf(item, byId) {
  if (item.kind === 'arrow') {
    const r = arrowRoute(item, byId);
    const pts = [...r.pts, ...(r.curve ?? [])];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return {x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)};
  }
  return {x: item.x, y: item.y, w: item.w, h: item.h};
}
/** The box around items, or null. */
export function boundsOf(items, byId = byIdOf(items)) {
  let b = null;
  for (const it of items) {
    const x = boxOf(it, byId);
    if (!b) { b = {...x}; continue; }
    const x2 = Math.max(b.x + b.w, x.x + x.w), y2 = Math.max(b.y + b.h, x.y + x.h);
    b.x = Math.min(b.x, x.x); b.y = Math.min(b.y, x.y); b.w = x2 - b.x; b.h = y2 - b.y;
  }
  return b;
}
const inside = (a, f) => a.x >= f.x && a.y >= f.y && a.x + a.w <= f.x + f.w && a.y + a.h <= f.y + f.h;
/** The frame an item sits in (the smallest that holds it), or null. */
export function frameOf(item, items) {
  if (item.kind === 'arrow') return null;
  let best = null;
  for (const f of items) if (f.kind === 'frame' && f.id !== item.id && (f.page ?? '') === (item.page ?? '') && inside(item, f) && (!best || f.w * f.h < best.w * best.h)) best = f;
  return best;
}
/** Moves an item to (x, y); a frame takes the items in it along. */
function moveTo(board, item, x, y) {
  const dx = coord(x) - item.x, dy = coord(y) - item.y;
  if (!dx && !dy) return;
  const riders = item.kind === 'frame' ? board.items.filter((o) => o !== item && o.kind !== 'arrow' && (o.page ?? '') === (item.page ?? '') && inside(o, item)) : [];
  item.x = r1(item.x + dx); item.y = r1(item.y + dy);
  for (const o of riders) { o.x = r1(o.x + dx); o.y = r1(o.y + dy); }
  // Arrows with a free end inside a moved frame follow it too.
  if (item.kind === 'frame') {
    const old = {x: item.x - dx, y: item.y - dy, w: item.w, h: item.h};
    for (const a of board.items) if (a.kind === 'arrow') for (const k of ['from', 'to']) {
      const e = a[k];
      if (typeof e === 'object' && e.x >= old.x && e.y >= old.y && e.x <= old.x + old.w && e.y <= old.y + old.h) a[k] = {x: r1(e.x + dx), y: r1(e.y + dy)};
    }
  }
}
const topZ = (items) => items.reduce((m, x) => Math.max(m, x.z || 0), 0);

/**
 * The outline of a shape in its box, as SVG elements: [[tag, attrs, role]], role 'body' (filled and
 * outlined) or 'line' (outlined only). Shared with the editor (whiteboard.client.js wbShape).
 */
export function shapeParts(shape, x, y, w, h) {
  const P = (pts) => pts.map(([a, b]) => r1(x + a) + ',' + r1(y + b)).join(' ');
  switch (shape) {
    case 'rounded': return [['rect', {x, y, width: w, height: h, rx: r1(Math.min(20, w / 4, h / 4))}, 'body']];
    case 'pill': return [['rect', {x, y, width: w, height: h, rx: r1(Math.min(w, h) / 2)}, 'body']];
    case 'hexagon': { const i = Math.min(w / 4, h * 0.3); return [['polygon', {points: P([[i, 0], [w - i, 0], [w, h / 2], [w - i, h], [i, h], [0, h / 2]])}, 'body']]; }
    case 'parallelogram': { const s = Math.min(w * 0.25, h * 0.5); return [['polygon', {points: P([[s, 0], [w, 0], [w - s, h], [0, h]])}, 'body']]; }
    case 'triangle': return [['polygon', {points: P([[w / 2, 0], [w, h], [0, h]])}, 'body']];
    case 'cylinder': {
      const ry = r1(Math.min(h * 0.15, w * 0.25, 18)), rx = r1(w / 2);
      return [['path', {d: 'M' + r1(x) + ',' + r1(y + ry) + ' A' + rx + ',' + ry + ' 0 0 1 ' + r1(x + w) + ',' + r1(y + ry) + ' V' + r1(y + h - ry) + ' A' + rx + ',' + ry + ' 0 0 1 ' + r1(x) + ',' + r1(y + h - ry) + ' Z'}, 'body'],
        ['path', {d: 'M' + r1(x) + ',' + r1(y + ry) + ' A' + rx + ',' + ry + ' 0 0 0 ' + r1(x + w) + ',' + r1(y + ry)}, 'line']];
    }
    case 'document': {
      const wv = Math.min(h * 0.12, 14);
      return [['path', {d: 'M' + r1(x) + ',' + r1(y) + ' H' + r1(x + w) + ' V' + r1(y + h - wv) + ' Q' + r1(x + w * 0.75) + ',' + r1(y + h - wv * 3) + ' ' + r1(x + w / 2) + ',' + r1(y + h - wv) + ' T' + r1(x) + ',' + r1(y + h - wv) + ' Z'}, 'body']];
    }
    case 'cloud': {
      const sx = w / 100, sy = h / 60;
      const A = (rx, ry, px, py) => ' A' + r1(rx * sx) + ',' + r1(ry * sy) + ' 0 0 1 ' + r1(x + px * sx) + ',' + r1(y + py * sy);
      return [['path', {d: 'M' + r1(x + 22 * sx) + ',' + r1(y + 58 * sy) + A(14, 14, 14, 32) + A(18, 18, 40, 12) + A(22, 22, 76, 14) + A(16, 16, 90, 40) + A(13, 13, 80, 58) + ' Z'}, 'body']];
    }
    default: return [['rect', {x, y, width: w, height: h, rx: 4}, 'body']];
  }
}
/** The box inside a shape where its words go. */
export function textArea(it) {
  const {x, y, w, h} = it;
  if (it.kind === 'diamond') return {x: x + w / 4, y: y + h / 4, w: w / 2, h: h / 2};
  if (it.kind === 'ellipse') return {x: x + w * 0.12, y: y + h * 0.1, w: w * 0.76, h: h * 0.8};
  switch (it.shape) {
    case 'hexagon': { const i = Math.min(w / 4, h * 0.3); return {x: x + i * 0.6, y, w: w - i * 1.2, h}; }
    case 'parallelogram': { const s = Math.min(w * 0.25, h * 0.5); return {x: x + s * 0.7, y, w: w - s * 1.4, h}; }
    case 'triangle': return {x: x + w * 0.22, y: y + h * 0.4, w: w * 0.56, h: h * 0.58};
    case 'cylinder': { const ry = Math.min(h * 0.15, w * 0.25, 18); return {x, y: y + ry * 2, w, h: h - ry * 2.5}; }
    case 'document': return {x, y, w, h: h - Math.min(h * 0.12, 14) * 1.5};
    case 'cloud': return {x: x + w * 0.16, y: y + h * 0.22, w: w * 0.68, h: h * 0.66};
    default: return {x, y, w, h};
  }
}
const fontOf = (it) => it.size ?? FONT_SIZE[it.kind] ?? 15;
/** The height words need in an item of width w (with its padding). */
function neededHeight(it) {
  const a = textArea({...it, h: 1000});
  const pad = it.kind === 'text' ? 8 : 22;
  const k = (a.h / 1000) || 1;
  return Math.ceil((textLines(it.text, a.w - (it.kind === 'text' ? 8 : 24), fontOf(it)) * fontOf(it) * 1.35 + pad) / k);
}

// ------------------------------------------------------------------ placement

/** Rows of boxes from (0, 0): positions and the extent. */
function flow(items, cols, gap = GAP) {
  const pos = [];
  let y = 0, width = 0;
  for (let r = 0; r * cols < items.length; r++) {
    const row = items.slice(r * cols, r * cols + cols);
    const rowH = Math.max(...row.map((x) => x.h));
    let x = 0;
    for (const it of row) { pos.push({x, y: y + (rowH - it.h) / 2}); x += it.w + gap; }
    width = Math.max(width, x - gap);
    y += rowH + gap;
  }
  return {pos, w: width, h: Math.max(0, y - gap)};
}
const colsFor = (n) => n <= 4 ? Math.max(1, n) : Math.min(6, Math.ceil(Math.sqrt(n)));

/**
 * Puts the new items that came without coordinates where they fit: inside the frame named by
 * their `in`, or in rows below what their page already holds, so the agent never has to work
 * out positions. `fresh` are cleaned items, `placed` the set of those given x and y, `parent`
 * maps an item id to the frame it goes in.
 */
function place(board, fresh, placed, parent) {
  const byId = byIdOf(board.items);
  const loose = fresh.filter((x) => x.kind !== 'arrow' && !placed.has(x.id));
  const groups = new Map();
  for (const it of loose) {
    const f = parent.get(it.id);
    if (f && byId.get(f)?.kind === 'frame' && f !== it.id) { if (!groups.has(f)) groups.set(f, []); groups.get(f).push(it); }
  }
  const children = new Set([...groups.values()].flat().map((x) => x.id));
  // The size of a frame comes from what goes in it.
  const plans = new Map();
  for (const [fid, list] of groups) {
    const f = byId.get(fid);
    const fits = placed.has(fid) || !loose.includes(f) ? Math.max(1, Math.floor((f.w - 48 + GAP) / (Math.max(...list.map((x) => x.w)) + GAP))) : colsFor(list.length);
    const plan = flow(list, fits);
    plans.set(fid, plan);
    if (loose.includes(f)) { f.w = Math.max(f.w, plan.w + 48); f.h = Math.max(f.h, plan.h + 80); }
  }
  // The rest, below their page as it is.
  const top = loose.filter((x) => !children.has(x.id));
  const byPage = new Map();
  for (const it of top) { const p = pageOf(it, board); if (!byPage.has(p)) byPage.set(p, []); byPage.get(p).push(it); }
  for (const [p, list] of byPage) {
    const others = board.items.filter((x) => !top.includes(x) && !children.has(x.id) && x.kind !== 'arrow' && pageOf(x, board) === p);
    const b = boundsOf(others, byId);
    const ox = b ? b.x : 0, oy = b ? b.y + b.h + 80 : 0;
    const plan = flow(list, colsFor(list.length));
    list.forEach((it, k) => { it.x = r1(ox + plan.pos[k].x); it.y = r1(oy + plan.pos[k].y); });
  }
  for (const [fid, list] of groups) {
    const f = byId.get(fid);
    const plan = plans.get(fid);
    const already = board.items.filter((o) => o !== f && o.kind !== 'arrow' && !list.includes(o) && inside(o, f));
    const floor = already.reduce((m, o) => Math.max(m, o.y + o.h + GAP), f.y + 56);
    list.forEach((it, k) => { it.x = r1(f.x + 24 + plan.pos[k].x); it.y = r1(floor + plan.pos[k].y); });
    const right = Math.max(...list.map((x) => x.x + x.w)) + 24, bottom = Math.max(...list.map((x) => x.y + x.h)) + 24;
    f.w = r1(Math.max(f.w, right - f.x)); f.h = r1(Math.max(f.h, bottom - f.y));
  }
}

/**
 * Adds items (the agent's add and create, the editor's create): ids the caller chose are kept
 * when free, so the items of one call can point at each other (an arrow's from and to, an
 * item's `in`); items without x and y are placed; blocks given no height grow to fit their
 * words. Returns the new items and the id map.
 */
export function addItems(board, list, {page} = {}) {
  if (!Array.isArray(list)) throw bad('items must be a list.');
  if (board.items.length + list.length > MAX_ITEMS) throw bad('A whiteboard holds at most ' + MAX_ITEMS + ' items.');
  const pageIds = new Set(pagesOf(board).map((p) => p.id));
  const taken = new Set(board.items.map((x) => x.id));
  const map = new Map();
  const fresh = [];
  const placed = new Set();
  const parent = new Map();
  let z = topZ(board.items);
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') throw bad('Each item is an object.');
    const want = typeof raw.id === 'string' && ID.test(raw.id) && !taken.has(raw.id) ? raw.id : newId();
    if (typeof raw.id === 'string' && raw.id) map.set(raw.id, want);
    taken.add(want);
    const onPage = raw.page ?? page;
    if (onPage !== undefined && onPage !== null && !pageIds.has(onPage)) throw bad('No page "' + onPage + '" on this whiteboard (pages: ' + [...pageIds].join(', ') + ').');
    const it = cleanItem({...raw, page: onPage, z: finite(raw.z) ? raw.z : (raw.kind === 'frame' || raw.kind === 'section' ? -1 : ++z)}, want);
    if (it.page === pagesOf(board)[0].id) delete it.page;
    if (raw.kind === 'image' && raw.svg && !it.src) throw bad('The drawing (svg) is not a whole <svg>...</svg> under ' + Math.round(MAX_SVG / 1000) + ' KB.');
    if (['sticky', 'rect', 'ellipse', 'diamond', 'text'].includes(it.kind) && it.text && !finite(raw.h)) it.h = Math.max(it.kind === 'text' ? fontOf(it) * 1.35 + 8 : it.h, neededHeight(it));
    if (finite(raw.x) && finite(raw.y)) placed.add(it.id);
    if (typeof raw.in === 'string' && raw.in) parent.set(it.id, raw.in);
    fresh.push(it);
  }
  const resolve = (v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v);
  for (const it of fresh) {
    if (it.kind === 'arrow') { it.from = resolve(it.from); it.to = resolve(it.to); }
    if (parent.has(it.id)) parent.set(it.id, resolve(parent.get(it.id)));
  }
  const ids = new Set([...taken]);
  for (const it of fresh) if (it.kind === 'arrow') for (const k of ['from', 'to']) if (typeof it[k] === 'string' && !ids.has(it[k])) throw bad('No item "' + it[k] + '" for an arrow to ' + (k === 'from' ? 'start' : 'end') + ' at.');
  // An item put in a frame is on the frame's page.
  const all = byIdOf([...board.items, ...fresh]);
  for (const it of fresh) { const f = all.get(parent.get(it.id)); if (f?.kind === 'frame') { if (f.page) it.page = f.page; else delete it.page; } }
  // An arrow is on the page of what it joins.
  for (const it of fresh) if (it.kind === 'arrow') { const end = all.get(typeof it.from === 'string' ? it.from : it.to); if (end) { if (end.page) it.page = end.page; else delete it.page; } }
  board.items.push(...fresh);
  place(board, fresh, placed, parent);
  return {added: fresh, ids: Object.fromEntries([...map].filter(([k, v]) => k !== v))};
}

/** Arranges items (ids) as a grid, a row, a column or a tree (along the arrows between them), from where they start. */
export function layoutItems(board, ids, as = 'grid', gap = GAP) {
  const byId = byIdOf(board.items);
  const list = [...new Set(ids)].map((id) => byId.get(id)).filter((x) => x && x.kind !== 'arrow');
  if (!list.length) throw bad('layout needs the ids of items to arrange.');
  if (!['grid', 'row', 'column', 'tree'].includes(as)) throw bad('as must be grid, row, column or tree.');
  const g = Math.min(400, Math.max(0, finite(gap) ? Number(gap) : GAP));
  const start = boundsOf(list, byId);
  const target = new Map();
  if (as === 'row' || as === 'column') {
    const across = Math.max(...list.map((x) => (as === 'row' ? x.h : x.w)));
    let at = 0;
    for (const it of list) {
      target.set(it, as === 'row' ? {x: start.x + at, y: start.y + (across - it.h) / 2} : {x: start.x + (across - it.w) / 2, y: start.y + at});
      at += (as === 'row' ? it.w : it.h) + g;
    }
  } else if (as === 'grid') {
    const cols = Math.ceil(Math.sqrt(list.length));
    const cw = Math.max(...list.map((x) => x.w)), ch = Math.max(...list.map((x) => x.h));
    list.forEach((it, k) => target.set(it, {x: start.x + (k % cols) * (cw + g) + (cw - it.w) / 2, y: start.y + Math.floor(k / cols) * (ch + g) + (ch - it.h) / 2}));
  } else {
    // A tidy tree, top down: each node centred over its children.
    const set = new Set(list.map((x) => x.id));
    const kids = new Map(list.map((x) => [x.id, []]));
    const hasParent = new Set();
    for (const a of board.items) {
      if (a.kind !== 'arrow' || typeof a.from !== 'string' || typeof a.to !== 'string') continue;
      if (set.has(a.from) && set.has(a.to) && a.from !== a.to && !hasParent.has(a.to)) { kids.get(a.from).push(a.to); hasParent.add(a.to); }
    }
    const seen = new Set();
    const roots = list.filter((x) => !hasParent.has(x.id));
    const depthH = [];
    const levels = (id, d) => { if (seen.has(id)) return; seen.add(id); depthH[d] = Math.max(depthH[d] ?? 0, byId.get(id).h); for (const k of kids.get(id)) levels(k, d + 1); };
    for (const r of roots) levels(r.id, 0);
    for (const x of list) if (!seen.has(x.id)) { roots.push(x); levels(x.id, 0); }
    const placedIds = new Set();
    const widthOf = new Map();
    const measure = (id) => {
      if (placedIds.has(id)) return 0;
      placedIds.add(id);
      const ks = kids.get(id).filter((k) => !placedIds.has(k));
      const sum = ks.map(measure).reduce((a, b) => a + b, 0) + Math.max(0, ks.length - 1) * g;
      const w = Math.max(byId.get(id).w, sum);
      widthOf.set(id, {w, ks});
      return w;
    };
    const tops = []; let acc = 0;
    for (const d of depthH) { tops.push(acc); acc += (d ?? 0) + g * 2; }
    const put = (id, left, d) => {
      const {w, ks} = widthOf.get(id);
      const it = byId.get(id);
      target.set(it, {x: left + (w - it.w) / 2, y: start.y + (tops[d] ?? acc) + ((depthH[d] ?? it.h) - it.h) / 2});
      const sum = ks.reduce((s, k) => s + widthOf.get(k).w, 0) + Math.max(0, ks.length - 1) * g;
      let x = left + (w - sum) / 2;
      for (const k of ks) { put(k, x, d + 1); x += widthOf.get(k).w + g; }
    };
    let left = start.x;
    for (const r of roots) { const w = measure(r.id); if (!widthOf.has(r.id)) continue; put(r.id, left, 0); left += w + g * 2; }
  }
  for (const [it, p] of target) moveTo(board, it, p.x, p.y);
  return list.map((x) => x.id);
}

// ------------------------------------------------------------------------- ops

const need = (board, id) => {
  const it = board.items.find((x) => x.id === id);
  if (!it) throw bad('No item "' + id + '" on this whiteboard. Read it again (action read) for the item ids.');
  return it;
};
const unlocked = (it, what) => { if (it.locked) throw bad('Item "' + it.id + '" is locked on the board: the person unlocks it before it can be ' + what + '.'); return it; };
function removeItem(board, id) {
  unlocked(need(board, id), 'deleted');
  board.items = board.items.filter((x) => x.id !== id && !(x.kind === 'arrow' && (x.from === id || x.to === id)));
}
const FIELDS = ['text', 'color', 'w', 'h', 'rot', 'stroke', 'size', 'src', 'kind', 'z', 'points', 'shape', 'hollow', 'align', 'route', 'head', 'dash', 'fromSide', 'toSide', 'rows', 'cols', 'fills', 'html', 'state', 'page'];

/** One item changed by the agent: the fields given, the rest kept. */
function updateItem(board, op) {
  const it = need(board, String(op.item ?? ''));
  const next = {...it};
  for (const k of FIELDS) if (op[k] !== undefined && op[k] !== null) next[k] = op[k];
  if (op.svg) next.src = svgSrc(op.svg);
  if (op.svg && !next.src) throw bad('The drawing (svg) is not a whole <svg>...</svg> under ' + Math.round(MAX_SVG / 1000) + ' KB.');
  if (op.label !== undefined && op.label !== null && op.text == null) next.text = op.label;
  if (op.alt !== undefined && op.alt !== null && op.text == null) next.text = op.alt;
  if (SHAPES.includes(op.kind)) { next.kind = 'rect'; next.shape = op.kind; }
  if (it.kind === 'arrow') {
    if (op.from != null) next.from = op.from;
    if (op.to != null) next.to = op.to;
    if (next.kind !== 'arrow') throw bad('an arrow stays an arrow.');
  } else if (next.kind === 'arrow') throw bad('only an arrow can be an arrow: connect the items instead.');
  if (op.color != null && !cleanColor(op.color, null)) throw bad('color must be one of ' + COLOR_NAMES.join(', ') + ', or #rrggbb.');
  if (op.page != null && !pagesOf(board).some((p) => p.id === op.page)) throw bad('No page "' + op.page + '" on this whiteboard.');
  const moving = finite(op.x) || finite(op.y) || finite(op.w) || finite(op.h);
  if (moving || op.page != null) unlocked(it, 'moved');
  const clean = cleanItem(next, it.id);
  if (clean.page === pagesOf(board)[0].id) delete clean.page;
  // Words that no longer fit make the block taller, unless a height was given.
  if (op.text != null && !finite(op.h) && ['sticky', 'rect', 'ellipse', 'diamond', 'text'].includes(clean.kind)) clean.h = Math.max(clean.h, neededHeight(clean));
  if (clean.kind === 'arrow') for (const k of ['from', 'to']) if (typeof clean[k] === 'string' && clean[k] !== it[k]) need(board, clean[k]);
  board.items[board.items.indexOf(it)] = clean;
  // A frame takes along what is in it.
  if (clean.kind !== 'arrow' && (finite(op.x) || finite(op.y))) { clean.x = it.x; clean.y = it.y; moveTo(board, clean, finite(op.x) ? op.x : it.x, finite(op.y) ? op.y : it.y); }
  return it.id;
}

/** A table's cell set by the agent: row and col count from 0 (row 0 is the header); one past the end adds a row or a column. */
function setCell(board, op) {
  const it = need(board, String(op.item ?? ''));
  if (it.kind !== 'table') throw bad('cell works on a table.');
  const r = clampInt(op.row, 0, MAX_ROWS - 1, -1), c = clampInt(op.col, 0, MAX_COLS - 1, -1);
  if (r < 0 || c < 0 || r > it.rows.length || c > it.rows[0].length) throw bad('row and col must point at a cell of the table, or one past its last row or column.');
  const rows = it.rows.map((x) => [...x]);
  if (r === rows.length) rows.push(Array(rows[0].length).fill(''));
  if (c === rows[0].length) for (const row of rows) row.push('');
  rows[r][c] = String(op.text ?? '');
  const cols = [...it.cols];
  if (c === cols.length) cols.push(140);
  const fills = {...(it.fills ?? {})};
  if (op.color !== undefined) { if (op.color) fills[r + ',' + c] = op.color; else delete fills[r + ',' + c]; }
  board.items[board.items.indexOf(it)] = cleanItem({...it, rows, cols, fills}, it.id);
  return it.id;
}

/** Adds, renames or deletes a page (deleting one deletes what is on it). */
export function pageOp(board, op) {
  const pages = pagesOf(board).map((p) => ({...p}));
  if (op.action === 'add') {
    if (pages.length >= MAX_PAGES) throw bad('A whiteboard holds at most ' + MAX_PAGES + ' pages.');
    let id = typeof op.page === 'string' && ID.test(op.page) && !pages.some((p) => p.id === op.page) ? op.page : '';
    for (let n = pages.length + 1; !id; n++) if (!pages.some((p) => p.id === 'p' + n)) id = 'p' + n;
    pages.push({id, name: oneLine(op.name, 80) || 'Page ' + (pages.length + 1)});
    board.pages = pages;
    return id;
  }
  const at = pages.findIndex((p) => p.id === op.page);
  if (at < 0) throw bad('No page "' + op.page + '" on this whiteboard (pages: ' + pages.map((p) => p.id).join(', ') + ').');
  if (op.action === 'rename') { pages[at].name = oneLine(op.name, 80) || pages[at].name; board.pages = pages; return op.page; }
  if (op.action === 'delete') {
    if (pages.length === 1) throw bad('A whiteboard keeps at least one page.');
    const first = pages[0].id;
    board.items = board.items.filter((x) => (x.page ?? first) !== op.page);
    pages.splice(at, 1);
    // What was on the old first page without a page field keeps its page.
    if (at === 0) for (const x of board.items) if (!x.page) x.page = first;
    board.pages = pages;
    for (const x of board.items) if (x.page === pages[0].id) delete x.page;
    dropDangling(board);
    return op.page;
  }
  throw bad('page action must be add, rename or delete.');
}

/**
 * The agent's edits (the `whiteboard` tool): add items (placed when they come without x and
 * y), update fields of one, delete one (and the arrows on it), connect two with an arrow,
 * layout some as a grid, row, column or tree, move some by dx, dy, set a table cell, add,
 * rename or delete a page. Returns the ids it touched and the id map.
 */
export function applyAgentOps(board, ops, {page} = {}) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw bad('Send 1 to 100 ops.');
  const touched = [];
  const ids = {};
  let pagesTouched = false;
  const own = (v) => (typeof v === 'string' && ids[v] ? ids[v] : v);
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add') {
        const items = (Array.isArray(op.items) ? op.items : []).map((x) => (x && typeof x === 'object' ? {...x, from: own(x.from), to: own(x.to), in: own(x.in)} : x));
        if (!items.length) throw bad('items is empty.');
        const out = addItems(board, items, {page: op.page ?? page});
        Object.assign(ids, out.ids);
        touched.push(...out.added.map((x) => x.id));
      } else if (kind === 'update') {
        touched.push(updateItem(board, {...op, item: own(op.item), from: own(op.from), to: own(op.to)}));
      } else if (kind === 'delete') {
        const list = Array.isArray(op.ids) && op.ids.length ? op.ids : [op.item];
        for (const id of list) removeItem(board, own(String(id ?? '')));
      } else if (kind === 'connect') {
        const from = cleanEnd(own(op.from), null), to = cleanEnd(own(op.to), null);
        if (from === null || to === null) throw bad('connect needs from and to: item ids, or points "x,y".');
        for (const e of [from, to]) if (typeof e === 'string') need(board, e);
        const out = addItems(board, [{kind: 'arrow', from, to, text: op.label ?? op.text ?? '', color: op.color, stroke: op.stroke, route: op.route ?? 'elbow', head: op.head, dash: op.dash, fromSide: op.fromSide, toSide: op.toSide, page: typeof from === 'string' || typeof to === 'string' ? undefined : (op.page ?? page)}]);
        touched.push(out.added[0].id);
      } else if (kind === 'layout') {
        const list = (Array.isArray(op.ids) && op.ids.length ? op.ids : Array.isArray(op.items) ? op.items : []).map((x) => own(String(x)));
        for (const id of list) unlocked(need(board, id), 'moved');
        touched.push(...layoutItems(board, list, op.as ?? 'grid', op.gap));
      } else if (kind === 'move') {
        const list = (Array.isArray(op.ids) ? op.ids : [op.item]).map((x) => own(String(x ?? '')));
        if (!finite(op.dx) && !finite(op.dy)) throw bad('move needs dx and/or dy.');
        const dx = finite(op.dx) ? Number(op.dx) : 0, dy = finite(op.dy) ? Number(op.dy) : 0;
        for (const id of list) {
          const it = unlocked(need(board, id), 'moved');
          if (it.kind === 'arrow') { for (const e of ['from', 'to']) if (typeof it[e] === 'object') it[e] = {x: r1(it[e].x + dx), y: r1(it[e].y + dy)}; }
          else moveTo(board, it, it.x + dx, it.y + dy);
          touched.push(id);
        }
      } else if (kind === 'cell') {
        touched.push(setCell(board, {...op, item: own(op.item)}));
      } else if (kind === 'page') {
        pageOp(board, op);
        pagesTouched = true;
      } else throw bad('op must be add, update, delete, connect, layout, move, cell or page.');
    } catch (error) {
      throw bad('Op ' + (k + 1) + ': ' + error.message);
    }
  });
  settlePages(board);
  dropDangling(board);
  return {touched: [...new Set(touched)].filter((id) => board.items.some((x) => x.id === id)), ids, ...(pagesTouched ? {pages: pagesOf(board).map((p) => ({...p}))} : {})};
}

/**
 * The editor's changes, item by item (so the person and the agent can work on different
 * items at once): set (a whole item, by id; without `full`, fields the editor did not send that
 * are newer than it are kept), add, delete, pages (the list: names and order) and deletePage. A
 * set of an item someone else deleted is dropped; an add whose id is taken gets a new one.
 */
export function applyEditorOps(board, ops) {
  if (!Array.isArray(ops) || ops.length > 2000) throw bad('Send 1 to 2000 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    if (op.op === 'set') {
      const at = board.items.findIndex((x) => x.id === op.item?.id);
      if (at < 0) continue;
      const old = board.items[at];
      const item = {...(op.item ?? {})};
      if (op.full !== true) for (const k of NEWER) if (!(k in item) && old[k] !== undefined) item[k] = old[k];
      board.items[at] = cleanItem(item, old.id);
    } else if (op.op === 'add') {
      const it = cleanItem(op.item);
      if (board.items.some((x) => x.id === it.id)) it.id = newId();
      board.items.push(it);
    } else if (op.op === 'delete') {
      board.items = board.items.filter((x) => x.id !== op.id);
    } else if (op.op === 'pages') {
      const keep = new Map(pagesOf(board).map((p) => [p.id, p]));
      const next = cleanPages(op.pages);
      if (!next.length) throw bad('A whiteboard keeps at least one page.');
      // A page that is not in the new list keeps its items: delete it with deletePage.
      for (const id of keep.keys()) if (!next.some((p) => p.id === id)) next.push(keep.get(id));
      const first = pagesOf(board)[0].id;
      for (const x of board.items) if (!x.page) x.page = first;
      board.pages = next.slice(0, MAX_PAGES);
    } else if (op.op === 'deletePage') {
      pageOp(board, {action: 'delete', page: op.id});
    } else throw bad('Unknown op "' + op.op + '".');
  }
  if (board.items.length > MAX_ITEMS) throw bad('A whiteboard holds at most ' + MAX_ITEMS + ' items.');
  return dropDangling(settlePages(board));
}

/** The agent's view of an item: short, with its frame. */
export function compactItem(it, items, board) {
  const out = {id: it.id, kind: it.kind};
  if (it.shape) out.shape = it.shape;
  if (it.kind === 'arrow') {
    out.from = it.from; out.to = it.to;
    for (const k of ['route', 'head', 'dash', 'fromSide', 'toSide']) if (it[k] !== undefined) out[k] = it[k];
  } else {
    out.x = Math.round(it.x); out.y = Math.round(it.y); out.w = Math.round(it.w); out.h = Math.round(it.h);
    if (it.rot) out.rot = it.rot;
    const f = frameOf(it, items);
    if (f) out.in = f.id;
  }
  if (it.text) out.text = it.text.length > 1000 ? it.text.slice(0, 1000) + '...' : it.text;
  if (it.color !== DEFAULT_COLOR[it.kind]) out.color = it.color;
  for (const k of ['size', 'align', 'hollow', 'locked']) if (it[k] !== undefined) out[k] = it[k];
  if (it.kind === 'image') out.src = it.src.startsWith('data:image/svg') ? '(your drawing, ' + it.src.length + ' characters)' : it.src.startsWith('data:') ? '(an uploaded image)' : it.src;
  if (it.kind === 'pen') out.points = it.points.length;
  if (it.kind === 'table') { out.rows = it.rows; out.cols = it.cols; if (it.fills) out.fills = it.fills; }
  if (it.kind === 'embed') { out.html = it.html; if (it.state !== undefined) out.state = it.state; }
  if (it.votes?.length) out.votes = it.votes;
  if (board?.pages?.length) out.page = pageOf(it, board);
  return out;
}

// ------------------------------------------------------------------- rendering

const FONT = '-apple-system,BlinkMacSystemFont,&quot;Segoe UI&quot;,Roboto,sans-serif';
const FONT_PLAIN = '-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif';
const attrs = (o) => Object.entries(o).map(([k, v]) => ' ' + k + '="' + esc(typeof v === 'number' ? r1(v) : v) + '"').join('');
const sorted = (items) => [...items].sort((a, b) => (a.kind === 'frame' ? 0 : 1) - (b.kind === 'frame' ? 0 : 1) || (a.z || 0) - (b.z || 0));
const headPoly = (h, s) => {
  const [x2, y2, x1, y1] = h;
  const a = Math.atan2(y2 - y1, x2 - x1), l = 10 + s * 2;
  const p = (da) => r1(x2 - l * Math.cos(a + da)) + ',' + r1(y2 - l * Math.sin(a + da));
  return p(0.42) + ' ' + r1(x2) + ',' + r1(y2) + ' ' + p(-0.42);
};
/** Text in a box: an HTML box (page) or wrapped SVG lines (`plain`: an export drawn without HTML). */
function words(box, text, {size: fs, color, align = 'center', valign = 'middle', weight = 400, plain}) {
  if (!text) return '';
  if (plain) {
    const lines = wrapText(text, box.w - (align === 'left' ? 8 : 24), fs);
    const lh = fs * 1.35;
    const top = valign === 'top' ? box.y + 4 + fs : box.y + box.h / 2 - (lines.length * lh) / 2 + fs * 0.95;
    const x = align === 'left' ? box.x + 4 : align === 'right' ? box.x + box.w - 12 : box.x + box.w / 2;
    const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
    return '<text' + attrs({x, y: top, 'font-size': fs, 'font-weight': weight, fill: color, 'text-anchor': anchor, 'font-family': FONT_PLAIN}) + '>' + lines.map((l, i) => '<tspan' + attrs({x, dy: i ? lh : 0}) + '>' + esc(l) + '</tspan>').join('') + '</text>';
  }
  const flex = valign === 'top' ? 'display:block' : 'display:flex;flex-direction:column;justify-content:center';
  return '<foreignObject' + attrs({x: box.x, y: box.y, width: Math.max(1, box.w), height: Math.max(1, box.h)}) + '><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;' + flex + ';text-align:' + align + ';box-sizing:border-box;padding:' + (align === 'left' && valign === 'top' ? '4px' : '10px 12px') + ';overflow:hidden;word-break:break-word;font:' + weight + ' ' + fs + 'px/1.35 ' + FONT + ';color:' + color + '">' + marksHtml(text) + '</div></foreignObject>';
}
const embedTitle = (it) => it.text || 'Embed';

/** One item as SVG markup (the shared page and the export; the editors draw the same shapes). */
export function itemSvg(it, byId, {plain = false} = {}) {
  const c = colorOf(it.color);
  const rot = it.rot ? ' transform="rotate(' + it.rot + ' ' + r1(it.x + it.w / 2) + ' ' + r1(it.y + it.h / 2) + ')"' : '';
  const box = {x: it.x, y: it.y, w: it.w, h: it.h};
  const fill = it.hollow ? 'none' : c.fill;
  const ink = it.hollow ? '#1f1f1f' : c.ink;
  const label = (fs) => words(textArea(it), it.text, {size: it.size ?? fs, color: ink, align: it.align ?? 'center', plain});
  const votes = it.votes?.length ? '<g><circle' + attrs({cx: it.x + it.w - 4, cy: it.y + 4, r: 12, fill: '#7a5af5', stroke: '#fff', 'stroke-width': 2}) + '/><text' + attrs({x: it.x + it.w - 4, y: it.y + 8.5, 'font-size': 12, 'font-weight': 600, fill: '#fff', 'text-anchor': 'middle', 'font-family': FONT_PLAIN}) + '>' + it.votes.length + '</text></g>' : '';
  const g = (inner) => '<g' + rot + '>' + inner + votes + '</g>';
  const body = (parts) => parts.map(([tag, a, role]) => '<' + tag + attrs(a) + attrs(role === 'line' ? {fill: 'none', stroke: c.line, 'stroke-width': it.stroke ?? 2} : {fill, stroke: c.line, 'stroke-width': it.stroke ?? 2}) + '/>').join('');
  switch (it.kind) {
    case 'sticky': return g('<rect' + attrs({x: it.x + 2, y: it.y + 3, width: it.w, height: it.h, rx: 4, fill: '#000', 'fill-opacity': '.08'}) + '/><rect' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, rx: 4, fill: c.fill}) + '/>' + words(box, it.text, {size: it.size ?? 16, color: c.ink, align: it.align ?? 'center', plain}));
    case 'rect': return g(body(shapeParts(it.shape, it.x, it.y, it.w, it.h)) + label(15));
    case 'ellipse': return g('<ellipse' + attrs({cx: it.x + it.w / 2, cy: it.y + it.h / 2, rx: it.w / 2, ry: it.h / 2, fill, stroke: c.line, 'stroke-width': it.stroke}) + '/>' + label(15));
    case 'diamond': return g('<polygon' + attrs({points: [[it.w / 2, 0], [it.w, it.h / 2], [it.w / 2, it.h], [0, it.h / 2]].map(([x, y]) => r1(it.x + x) + ',' + r1(it.y + y)).join(' '), fill, stroke: c.line, 'stroke-width': it.stroke}) + '/>' + label(14));
    case 'text': return g(words(box, it.text, {size: it.size, color: c.text, align: it.align ?? 'left', valign: 'top', plain}));
    case 'frame': return g('<rect' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, rx: 10, fill: '#fbfaf7', stroke: c.line, 'stroke-opacity': '.55', 'stroke-width': it.stroke}) + '/>' + (it.text ? '<text' + attrs({x: it.x + 4, y: it.y - 10, 'font-size': 15, 'font-weight': 600, fill: c.text, 'font-family': FONT_PLAIN}) + '>' + esc(oneLine(stripMarks(it.text), 120)) + '</text>' : ''));
    case 'image': return g((it.src ? '<image' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, href: it.src, preserveAspectRatio: 'xMidYMid meet'}) + '><title>' + esc(it.text) + '</title></image>' : '<rect' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, fill: '#eceae4'}) + '/>') + (it.src.startsWith('data:image/svg') ? '' : '<rect' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, fill: 'none', stroke: '#c9c6be'}) + '/>'));
    case 'line': case 'pen': return '<polyline' + attrs({points: it.points.map(([x, y]) => r1(it.x + x) + ',' + r1(it.y + y)).join(' '), fill: 'none', stroke: c.line, 'stroke-width': it.stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}) + '/>';
    case 'table': {
      const fs = it.size ?? FONT_SIZE.table;
      const hs = tableRowHeights(it.rows, it.cols, fs);
      let out = '<rect' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, rx: 6, fill: '#fff', stroke: '#d8d5cc'}) + '/>';
      let y = it.y;
      it.rows.forEach((row, ri) => {
        let x = it.x;
        row.forEach((cell, ci) => {
          const w = it.cols[ci];
          const f = it.fills?.[ri + ',' + ci];
          if (f || ri === 0) out += '<rect' + attrs({x: x + 0.5, y: y + 0.5, width: w - 1, height: hs[ri] - 1, fill: f ? colorOf(f).fill : '#f2f0ea'}) + '/>';
          const num = ri > 0 && /^[-+$\u20ac\u00a3]?\s?\d[\d,.\s]*%?$/.test(cell.trim());
          out += words({x, y, w, h: hs[ri]}, cell, {size: fs, color: f ? colorOf(f).ink : '#1f1f1f', align: num ? 'right' : 'left', weight: ri === 0 ? 600 : 400, plain});
          x += w;
        });
        y += hs[ri];
        if (ri < it.rows.length - 1) out += '<line' + attrs({x1: it.x, y1: y, x2: it.x + it.w, y2: y, stroke: '#e2dfd7'}) + '/>';
      });
      let x = it.x;
      for (const w of it.cols.slice(0, -1)) { x += w; out += '<line' + attrs({x1: x, y1: it.y, x2: x, y2: it.y + it.h, stroke: '#e2dfd7'}) + '/>'; }
      return g(out);
    }
    case 'embed': return g('<rect' + attrs({x: it.x, y: it.y, width: it.w, height: it.h, rx: 8, fill: '#fff', stroke: '#c9c6be'}) + '/><rect' + attrs({x: it.x, y: it.y, width: it.w, height: 26, rx: 8, fill: '#f2f0ea'}) + '/>'
      + '<text' + attrs({x: it.x + 10, y: it.y + 17, 'font-size': 12.5, 'font-weight': 600, fill: '#4a4d52', 'font-family': FONT_PLAIN}) + '>' + esc(oneLine(embedTitle(it), 60)) + '</text>'
      + (() => {
        // The note, wrapped to the embed's width (a picture cannot run the page).
        const lines = wrapText('A small working page: open the board in Vertex to use it', it.w - 24, 13).slice(0, Math.max(1, Math.floor((it.h - 34) / 18)));
        const top = it.y + 26 + (it.h - 26) / 2 - (lines.length * 18) / 2 + 13;
        return '<text' + attrs({x: it.x + it.w / 2, y: top, 'font-size': 13, fill: '#8a8f98', 'text-anchor': 'middle', 'font-family': FONT_PLAIN}) + '>'
          + lines.map((l, i) => '<tspan' + attrs({x: it.x + it.w / 2, dy: i ? 18 : 0}) + '>' + esc(l) + '</tspan>').join('') + '</text>';
      })());
    case 'arrow': {
      const r = arrowRoute(it, byId);
      const s = it.stroke ?? 2;
      let out = '<g><path' + attrs({d: routePath(r), fill: 'none', stroke: c.line, 'stroke-width': s, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...(it.dash ? {'stroke-dasharray': (s * 3) + ' ' + (s * 2.5)} : {})}) + '/>';
      for (const hd of routeHeads(r, it.head)) out += '<polyline' + attrs({points: headPoly(hd, s), fill: 'none', stroke: c.line, 'stroke-width': s, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}) + '/>';
      if (it.text) {
        const t = oneLine(stripMarks(it.text), 80), w = t.length * 7 + 14, [mx, my] = routeMiddle(r);
        out += '<rect' + attrs({x: mx - w / 2, y: my - 11, width: w, height: 22, rx: 5, fill: '#fff'}) + '/><text' + attrs({x: mx, y: my + 4.5, 'text-anchor': 'middle', 'font-size': 13, fill: c.text, 'font-family': FONT_PLAIN}) + '>' + esc(t) + '</text>';
      }
      return out + '</g>';
    }
    default: return '';
  }
}

/** A page of the board as an SVG (viewBox around what it holds). `plain`: text as SVG lines, for an export. */
export function boardSvg(board, {page, plain = false, pad = 48} = {}) {
  const items = page === undefined ? board.items : board.items.filter((x) => pageOf(x, board) === page);
  const byId = byIdOf(board.items);
  const b = boundsOf(items, byId) ?? {x: 0, y: 0, w: 400, h: 240};
  const vb = [b.x - pad, b.y - pad - 20, b.w + pad * 2, b.h + pad * 2 + 20].map(r1);
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb.join(' ') + '" width="' + vb[2] + '" height="' + vb[3] + '" role="img" aria-label="Whiteboard">'
    + (plain ? '<rect x="' + vb[0] + '" y="' + vb[1] + '" width="' + vb[2] + '" height="' + vb[3] + '" fill="#fbfaf7"/>' : '')
    + sorted(items).map((it) => itemSvg(it, byId, {plain})).join('') + '</svg>';
}

const PAGE_STYLE = ':root{color-scheme:light}body{margin:0;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#f6f5f1}'
  + 'header{padding:28px clamp(16px,5vw,56px) 8px}h1{font:500 30px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 6px}h2{font:600 15px/1.3 inherit;margin:24px clamp(8px,3vw,40px) -6px;color:#4a4d52}.meta{font-size:12.5px;color:#6b6b6b}'
  + '.board{margin:16px clamp(8px,3vw,40px) 48px;background:#fff radial-gradient(#d9d6ce 1px,transparent 1px) 0 0/22px 22px;border:1px solid #e2e0da;border-radius:14px;padding:12px;overflow:auto}.board svg{display:block;width:100%;height:auto;max-height:none}'
  + '.board code{font:.92em ui-monospace,Menlo,monospace;background:rgba(0,0,0,.06);border-radius:4px;padding:0 3px}.board a{color:#2a62d1}'
  + '.empty{padding:60px;text-align:center;color:#8a8f98}';

/** A board as a page of its own: the title, the date, each page of the board drawn. */
export function boardPage(board, {title = 'Untitled whiteboard', date = ''} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const pages = pagesOf(board);
  const drawn = pages.map((p) => {
    const has = board.items.some((x) => pageOf(x, board) === p.id);
    return (pages.length > 1 ? '<h2>' + esc(p.name) + '</h2>' : '') + '<div class="board">' + (has ? boardSvg(board, {page: p.id}) : '<div class="empty">' + (pages.length > 1 ? 'This page is empty.' : 'This whiteboard is empty.') + '</div>') + '</div>';
  }).join('');
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_STYLE + '</style></head><body>'
    + '<header><h1>' + esc(title) + '</h1>' + (when ? '<div class="meta">' + esc(when) + ' \u00b7 ' + board.items.length + ' item' + (board.items.length === 1 ? '' : 's') + (pages.length > 1 ? ' \u00b7 ' + pages.length + ' pages' : '') + '</div>' : '') + '</header>'
    + drawn + '</body></html>';
}

const KIND_CODE = {sticky: 's', rect: 'r', ellipse: 'e', diamond: 'd', text: 't', frame: 'f', image: 'i', table: 'b', embed: 'm'};
/**
 * What the Artifacts page's card draws: the first page fitted in a 1000-unit box. {w, h, s: [[k,
 * x, y, w, h, color, text]], p: [[color, x1, y1, x2, y2, ...]] (strokes and lines), a: [[x1, y1,
 * ..., xn, yn]] (arrows, along their route)}, a few KB at most.
 */
export function boardPreview(board) {
  const first = pagesOf(board)[0].id;
  const items = board.items.filter((x) => pageOf(x, board) === first);
  const byId = byIdOf(board.items);
  const b = boundsOf(items, byId);
  if (!b) return {w: 1000, h: 625, s: [], p: [], a: []};
  const k = 1000 / Math.max(b.w, b.h, 1);
  const X = (x) => Math.round((x - b.x) * k), Y = (y) => Math.round((y - b.y) * k);
  const s = [], p = [], a = [];
  for (const it of sorted(items)) {
    if (KIND_CODE[it.kind] && s.length < 120) s.push([KIND_CODE[it.kind], X(it.x), Y(it.y), Math.max(1, Math.round(it.w * k)), Math.max(1, Math.round(it.h * k)), it.color, oneLine(stripMarks(it.kind === 'table' ? it.rows[0].join(' ') : it.text), 28)]);
    else if ((it.kind === 'pen' || it.kind === 'line') && p.length < 40) {
      const step = Math.max(1, Math.ceil(it.points.length / 16));
      const pts = it.points.filter((_q, i) => i % step === 0 || i === it.points.length - 1);
      p.push([it.color, ...pts.flatMap(([x, y]) => [X(it.x + x), Y(it.y + y)])]);
    } else if (it.kind === 'arrow' && a.length < 80) { const r = arrowRoute(it, byId); a.push(r.pts.slice(0, 8).flatMap(([x, y]) => [X(x), Y(y)])); }
  }
  return {w: Math.max(1, Math.round(b.w * k)), h: Math.max(1, Math.round(b.h * k)), s, p, a};
}

// ----------------------------------------------------------------------- the kind

export const DESCRIPTION = 'Whiteboards: an infinite canvas the person draws on with you, for brainstorms, flows, maps, plans, timelines, retros. '
  + 'Before you make or substantially change one, read its guide artifact-whiteboard (the skill tool, or the artifact tool with action guide): it has the layout arithmetic, colours, arrows and drawing guidance. '
  + 'create {title, items} makes a board (a card in the chat; the person opens and edits it live). '
  + 'An item is {kind, text, color, x, y, w, h, id?, in?, page?}: kind sticky | rect | rounded | pill | hexagon | parallelogram | triangle | cylinder | document | cloud | ellipse | diamond | text | frame (a titled section) | table {rows, cols} | image {svg (your drawing) or src (https)} | embed {html, state} | line. '
  + 'Without x and y items are placed in rows below the page; in (a frame id) puts one inside that frame. Give your own short ids to connect items in the same call. Colours: ' + COLOR_NAMES.join(', ') + ' or #rrggbb. '
  + 'claim {id, x, y, w, h | ids} first shows the person where you are about to work. read {id, page?} gives items, pages, open comments and what the person looks at; read before you edit. '
  + 'edit {id, ops, label} with ops add, update, delete, connect {from, to, label, route: elbow|straight|curve, head, dash, fromSide, toSide}, layout {ids, as: grid|row|column|tree}, move {ids, dx, dy}, cell {item, row, col, text}, page {action: add|rename|delete}. '
  + 'reply {id, comment, text, resolve} answers a comment thread. Every edit is a version.';

const COMMON_ITEM = {
  kind: {type: 'string', enum: [...KINDS.filter((k) => k !== 'arrow' && k !== 'pen'), ...SHAPES.filter((s) => s !== 'rect')]},
  text: {type: 'string', description: 'The words (marks: **bold**, *italic*, `code`, [label](https://...), lines starting "- "). A frame: its title; an image: its alt text; an embed: its title.'},
  color: {type: 'string', description: 'A palette name (' + COLOR_NAMES.join(', ') + ') or #rrggbb.'},
  x: {type: 'number'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'},
  size: {type: 'number', description: 'The font size: text 20 by default (titles 40 to 64), blocks 15, stickies 16.'},
  align: {type: 'string', enum: ALIGNS},
  hollow: {type: 'boolean', description: 'A block with an outline and no fill (a guess, a placeholder).'},
  rows: {type: 'array', items: {type: 'array', items: {type: 'string'}}, description: 'table: the cells, row by row; row 0 is the header.'},
  cols: {type: 'array', items: {type: 'number'}, description: 'table: each column\'s width (about 9 a letter of its longest word, plus 24).'},
  fills: {type: 'object', additionalProperties: true, description: 'table: cell colours (a palette name or #rrggbb), by "row,col" (from 0): {"1,2": "green"}.'},
  svg: {type: 'string', description: 'image: your drawing, a whole <svg viewBox="0 0 W H">...</svg>; give w and h in the same ratio.'},
  src: {type: 'string', description: 'image: an https URL.'},
  html: {type: 'string', description: 'embed: a small working page (inline script and style, no network; vertexEmbed.load(), .save(object), .onLoad(fn) keep what people enter).'},
  state: {type: 'object', additionalProperties: true, description: 'embed: what vertexEmbed.load() returns until someone saves.'},
  page: {type: 'string', description: 'The page id (default: the first page, or the op\'s page).'},
};
const ITEM_SCHEMA = {type: 'object', additionalProperties: false, properties: {
  ...COMMON_ITEM,
  kind: {...COMMON_ITEM.kind, required: true},
  id: {type: 'string', description: 'Optional: your own short id (letters, digits) to connect it or put items in it within this call.'},
  in: {type: 'string', description: 'A frame id: the item goes inside that frame.'},
}};

/** What the chat card reads (client.js ToolCard), like the `artifact` tool's. */
function boardResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this whiteboard as a card in the chat and can open it beside the chat. Do not describe every item in your reply; say in two or three sentences what you laid out, what you assumed and what you left out.', ...extra};
}

/** A comment's anchor: an item id, or "pt:x,y" for a point of the board. */
export function anchorOf({item, x, y} = {}) {
  if (typeof item === 'string' && ID.test(item)) return item;
  if (finite(x) && finite(y)) return 'pt:' + Math.round(Number(x)) + ',' + Math.round(Number(y));
  return '';
}
const pointOf = (anchor) => { const m = /^pt:(-?\d+),(-?\d+)$/.exec(anchor ?? ''); return m ? {x: Number(m[1]), y: Number(m[2])} : null; };
const cleanBox = (v) => (v && ['x', 'y', 'w', 'h'].every((k) => finite(v[k])) ? {x: coord(v.x), y: coord(v.y), w: size(v.w, 1), h: size(v.h, 1)} : null);

export function createKind({service, where, ask, comments} = {}) {
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  // Where the agent is working (its claim) and what the person looks at, by board: in memory only.
  const claims = new Map();
  const presence = new Map();
  let claimSeq = 0;
  const claimOf = (id) => { const c = claims.get(id); if (c && Date.now() - c.at > CLAIM_MS) { claims.delete(id); claimSeq++; return null; } return c ?? null; };
  const endClaim = (id) => { if (claims.delete(id)) claimSeq++; };
  const presenceOf = (id) => { const p = presence.get(id); return p && Date.now() - p.at < CLAIM_MS ? p : null; };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
    return {view: out.artifact, board: parseBoard(out.bytes.toString('utf8'))};
  }
  const stampOf = async (view) => { claimOf(view.id); return view.revision + '.' + (comments ? await comments.stamp(view.id) : '0') + '.' + (claims.get(view.id)?.seq ?? 0); };
  const listComments = async (id) => (comments ? comments.list(id) : []);

  async function create({title, items, projectId = '', sessionId, author, label}) {
    const board = parseBoard({items: []});
    const out = Array.isArray(items) && items.length ? addItems(board, items) : {ids: {}, added: []};
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled whiteboard', type: TYPE, content: boardText(board), projectId, sessionId, author, label});
    if (sessionId && comments) await comments.setSession(view.id, sessionId);
    return {view, board, ids: out.ids};
  }
  const where2 = (item, anchor, board) => {
    const p = pointOf(anchor);
    if (p) return ' at the point ' + p.x + ',' + p.y;
    const it = board?.items.find((x) => x.id === (item || anchor));
    return it ? ' on the ' + it.kind + ' ' + it.id + (it.text ? ' ("' + oneLine(it.text, 120) + '")' : '') : '';
  };
  const pageNote = (board, page) => (board.pages?.length && page ? ' on the page "' + (pagesOf(board).find((p) => p.id === page)?.name ?? page) + '" (page ' + page + ')' : '');

  function tool() {
    return {
      name: TOOL,
      description: DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'claim', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, claim, edit, reply: the whiteboard id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        items: {type: 'array', description: 'create: the items, placed for you when they come without x and y.', items: ITEM_SCHEMA},
        page: {type: 'string', description: 'read: only this page; claim, edit: the page new items go on.'},
        x: {type: 'number', description: 'claim: the ground you will fill.'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'},
        ids: {type: 'array', items: {type: 'string'}, description: 'claim: the items you will change.'},
        more: {type: 'boolean', description: 'edit: true when more edits follow, so your claim stays.'},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          ...COMMON_ITEM,
          op: {type: 'string', required: true, enum: ['add', 'update', 'delete', 'connect', 'layout', 'move', 'cell', 'page']},
          items: {type: 'array', description: 'add: the new items.', items: ITEM_SCHEMA},
          item: {type: 'string', description: 'update, delete, cell: the item id.'},
          ids: {type: 'array', description: 'layout, move: the ids of the items (delete: several ids).', items: {type: 'string'}},
          as: {type: 'string', enum: ['grid', 'row', 'column', 'tree'], description: 'layout: how to arrange them.'},
          gap: {type: 'number', description: 'layout: the space between items (default 40).'},
          dx: {type: 'number', description: 'move: how far right.'}, dy: {type: 'number', description: 'move: how far down.'},
          from: {type: 'string', description: 'connect (update of an arrow): an item id, or a point "x,y".'},
          to: {type: 'string', description: 'connect (update of an arrow): an item id, or a point "x,y".'},
          label: {type: 'string', description: 'connect: the arrow\'s label.'},
          route: {type: 'string', enum: ROUTES, description: 'connect: elbow (right angles, the default), straight or curve.'},
          head: {type: 'string', enum: HEADS}, dash: {type: 'boolean', description: 'connect: a dashed arrow (a guess, a maybe).'},
          fromSide: {type: 'string', enum: SIDES}, toSide: {type: 'string', enum: SIDES},
          row: {type: 'number', description: 'cell: the row, from 0 (the header); rows.length adds a row.'},
          col: {type: 'number', description: 'cell: the column, from 0; one past the last adds a column.'},
          action: {type: 'string', enum: ['add', 'rename', 'delete'], description: 'page: what to do; page (the page id) and name.'},
          name: {type: 'string', description: 'page: the page name.'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short; claim: what you are doing, a few words.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Whiteboards need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const {view, board, ids} = await create({title: args.title, items: args.items ?? [], projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          return boardResult(view, {items: board.items.length, ...(Object.keys(ids).length ? {ids} : {})});
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, board} = await load(id);
          const byId = byIdOf(board.items);
          const open = (await listComments(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, ...(pointOf(c.blockId) ? {at: pointOf(c.blockId)} : {item: c.blockId}), messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))}));
          const page = typeof args.page === 'string' && args.page ? args.page : undefined;
          if (page && !pagesOf(board).some((p) => p.id === page)) throw new Error('No page "' + page + '" on this whiteboard.');
          const items = page ? board.items.filter((x) => pageOf(x, board) === page) : board.items;
          const b = boundsOf(items, byId);
          const seen = presenceOf(id);
          return {id, title: view.title, version: view.version,
            ...(board.pages?.length ? {pages: board.pages.map((p) => ({...p, items: board.items.filter((x) => pageOf(x, board) === p.id).length}))} : {}),
            bounds: b ? {x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h)} : null,
            items: sorted(items).map((it) => compactItem(it, board.items, board)), openComments: open,
            ...(seen ? {person: {page: seen.page, view: seen.view, selected: seen.selected}} : {})};
        }
        if (args.action === 'claim') {
          const {board} = await load(id);
          const box = cleanBox(args);
          const ids = Array.isArray(args.ids) ? args.ids.filter((x) => typeof x === 'string' && board.items.some((it) => it.id === x)).slice(0, 200) : [];
          if (!box && !ids.length) throw new Error('claim needs x, y, w and h (the ground you will fill) or ids (the items you will change).');
          const page = typeof args.page === 'string' && pagesOf(board).some((p) => p.id === args.page) ? args.page : (ids.length ? pageOf(board.items.find((x) => x.id === ids[0]), board) : pagesOf(board)[0].id);
          claims.set(id, {box, ids, page, text: oneLine(args.text, 80), at: Date.now(), seq: ++claimSeq});
          return {claimed: true, note: 'The person now sees a frame where you work. Your next edit ends it (pass more: true to keep it for further edits).'};
        }
        if (args.action === 'edit') {
          let result = {touched: [], ids: {}};
          try {
            const out = await store().transform(id, (before, view) => {
              if (view.type !== TYPE || !isBoardText(before)) throw bad('This artifact is not a whiteboard.');
              const board = parseBoard(before);
              const page = typeof args.page === 'string' && args.page ? args.page : (claimOf(id)?.page ?? undefined);
              result = applyAgentOps(board, args.ops, {page: page === pagesOf(board)[0].id ? undefined : page});
              return boardText(board);
            }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
            let view = out.view;
            if (args.title) view = await store().rename(id, args.title);
            if (args.more !== true) endClaim(id); else if (claims.get(id)) claims.get(id).at = Date.now();
            return boardResult(view, {changedItems: result.touched, ...(Object.keys(result.ids).length ? {ids: result.ids} : {}), ...(result.pages ? {pages: result.pages} : {})});
          } catch (error) { if (args.more !== true) endClaim(id); throw error; }
        }
        if (args.action === 'reply') {
          if (!comments) throw new Error('Comments are not available.');
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {whiteboard: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, claim, edit or reply.');
      },
    };
  }

  function routes(route, body) {
    const base = '/api/artifacts/' + TYPE;
    route(base, ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, board} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      const c = claimOf(id);
      return {stamp, artifact: view, board, comments: await listComments(id), sessionId: (comments ? await comments.sessionOf(id) : null) ?? view.sessionId ?? null,
        claim: c ? {box: c.box, ids: c.ids, page: c.page, text: c.text} : null};
    });
    route(base + '/export', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const out = await store().bytes(id, Number(url.searchParams.get('version')) || undefined);
      if (out.artifact.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
      const board = parseBoard(out.bytes.toString('utf8'));
      const page = url.searchParams.get('page') || pagesOf(board)[0].id;
      if (!pagesOf(board).some((p) => p.id === page)) throw bad('No such page.', 404);
      if ((url.searchParams.get('format') || 'svg') !== 'svg') throw bad('format must be svg (PNG is made in the editor from it).');
      const name = (oneLine(out.artifact.title, 80) || 'Whiteboard').replace(/[\\/:*?"<>|]+/g, '-') + '.svg';
      return new Response(boardSvg(board, {page, plain: true}), {headers: {'content-type': 'image/svg+xml; charset=utf-8', 'content-disposition': (url.searchParams.get('download') === '0' ? 'inline' : 'attachment') + '; filename="whiteboard.svg"; filename*=UTF-8\'\'' + encodeURIComponent(name),
        'content-security-policy': "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline'", 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
    });
    route(base + '/create', ['POST'], async (request) => {
      const input = await body(request);
      const {view, board} = await create({title: input.title, items: Array.isArray(input.items) ? input.items : [], projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      return {artifact: view, board, stamp: await stampOf(view)};
    });
    route(base + '/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view;
      let board = null;
      if (Array.isArray(input.ops) && input.ops.length) {
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
          board = parseBoard(before);
          applyEditorOps(board, input.ops);
          return boardText(board);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !board) { const got = await load(id); view = view ?? got.view; board = board ?? got.board; }
      return {stamp: await stampOf(view), artifact: view, board};
    });
    route(base + '/presence', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      await store().item(id);
      presence.set(id, {page: typeof input.page === 'string' && ID.test(input.page) ? input.page : null, view: cleanBox(input.view), selected: (Array.isArray(input.selected) ? input.selected : []).filter((x) => typeof x === 'string' && ID.test(x)).slice(0, 50), at: Date.now()});
      if (presence.size > 500) presence.delete(presence.keys().next().value);
      return {ok: true};
    });
    route(base + '/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
      const text = boardText(parseBoard(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route(base + '/comment', ['POST'], async (request) => {
      if (!comments) throw bad('Comments are not available.', 503);
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, board} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const anchor = anchorOf(input);
        const it = board.items.find((x) => x.id === anchor);
        thread = await comments.add(id, {blockId: anchor, quote: it ? oneLine(it.text, 200) : '', text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        if (!ask) throw bad('The agent cannot be asked here.', 503);
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        const at = board.items.find((x) => x.id === thread.blockId);
        const page = at ? pageOf(at, board) : (typeof input.page === 'string' ? input.page : null);
        asked = await ask(view, '[Whiteboard comment] ' + (name || 'The person') + ' mentioned you in a comment on the whiteboard "' + view.title + '" (whiteboard id ' + id + ')' + where2(null, thread.blockId, board) + pageNote(board, page) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the board (whiteboard tool, action read), make the change the comment asks for, if any (claim, then edit), then answer in the thread in one line (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await listComments(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route(base + '/ask', ['POST'], async (request) => {
      if (!ask) throw bad('The agent cannot be asked here.', 503);
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, board} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const chosen = (Array.isArray(input.items) ? input.items : []).slice(0, 50).map((x) => board.items.find((it) => it.id === x)).filter(Boolean);
      const about = chosen.length ? ', about the selected items ' + chosen.map((it) => it.id + (it.text ? ' ("' + oneLine(it.text, 80) + '")' : ' (' + it.kind + ')')).join(', ')
        : (finite(input.x) && finite(input.y) ? ', around the point ' + Math.round(input.x) + ',' + Math.round(input.y) : '');
      const page = typeof input.page === 'string' && pagesOf(board).some((p) => p.id === input.page) ? input.page : null;
      const asked = await ask(view, '[Whiteboard request] About the whiteboard "' + view.title + '" (whiteboard id ' + id + ')' + pageNote(board, page) + about + ':\n\n' + text
        + '\n\nClaim the ground you will work on (whiteboard tool, action claim), read the board (action read) and make the change with action edit' + (page && board.pages?.length ? ' on page ' + page : '') + '. In the chat, say in two or three sentences what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {board} = await load(id); return boardPreview(board); } catch { return null; }
  }
  function page(text, opts = {}) {
    return boardPage(parseBoard(text), opts);
  }
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page};
}
