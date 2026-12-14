/**
 * artifacts/kinds/sheet.js: Sheets, as Claude's Sheets: a spreadsheet of several tabs, a grid of
 * cells with column letters and row numbers, formulas computed here (our own evaluator), cell
 * formats and column widths. The person edits it live (web: sheet.client.js, iPhone, iPad and Mac:
 * SheetEditorView.swift) cell by cell, so their edits and the agent's merge; comments anchor to a
 * cell and an @mention calls the agent; every edit is a version.
 *
 * A version is JSON:
 *   {format: 'vx-sheet', v: 1, tabs: [{id, name, rows, cols, widths: {A: 120},
 *     cells: {A1: {v, b, i, u, c, f, a, bd, n, d, cur, ty, opts}}, charts: [{id, type, range, title, at, w, h}]}]}
 * v is the raw input (a literal, or a formula starting with =); b bold, i italic, u underline,
 * c text colour, f fill (#rrggbb), a align (left|center|right), bd the borders drawn (a subset of
 * "trbl": top, right, bottom, left), n number format (number|percent|currency|date|text), d decimals,
 * cur the currency symbol. ty is the cell's type: checkbox (v TRUE or FALSE; formulas read a
 * boolean), date (v YYYY-MM-DD; formulas read a serial number), person (v a name, drawn as a chip)
 * or dropdown (opts: the choices). A chart draws a range of the tab (bar, line or pie) as SVG,
 * placed at a cell (at) with a size in px. rows and cols are the grid's extent.
 *
 * Interface (kinds/index.js): createKind(deps) -> {type, toolName, tool(), routes(route, body), preview(id), page(text, {title, date})}.
 */
import { randomBytes } from 'node:crypto';
import { readXlsx, writeXlsx } from '../xlsx.js';

export const TYPE = 'sheet';
export const TOOL = 'sheet';
export const FORMAT = 'vx-sheet';
export const AGENT_NAME = 'Vertex';
export const MAX_TABS = 50;
export const MAX_ROWS = 10000;
export const MAX_COLS = 200;
export const MAX_CELLS = 100000;
const MAX_INPUT = 5000;
const DEFAULT_ROWS = 100;
const DEFAULT_COLS = 26;
export const ERRORS = ['#REF!', '#DIV/0!', '#NAME?', '#VALUE!', '#CYCLE!', '#N/A', '#NUM!', '#ERROR!'];
export const NUMBER_FORMATS = ['general', 'number', 'percent', 'currency', 'date', 'text', 'custom'];
export const CELL_TYPES = ['checkbox', 'date', 'person', 'dropdown'];
export const BORDER_MODES = ['all', 'outer', 'bottom', 'none'];
export const CHART_TYPES = ['bar', 'hbar', 'stacked', 'line', 'area', 'scatter', 'pie', 'donut'];
export const MAX_CHARTS = 20;
const MAX_OPTIONS = 50;
const MENTION = /(^|[\s(])@(?:claude|vertex|agent|assistant|ai)\b/i;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const newTabId = () => 't' + randomBytes(4).toString('hex');

// -------------------------------------------------------------------- addresses

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function colName(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) { const m = (n - 1) % 26; out = String.fromCharCode(65 + m) + out; n = Math.floor((n - 1) / 26); }
  return out;
}
/** A -> 0, AA -> 26; -1 when it is not a column. */
export function colIndex(name) {
  const s = String(name ?? '').toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return -1;
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
/** "B12" -> {c: 1, r: 11}; null when it is not a cell address inside the limits. */
export function parseAddr(text) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const c = colIndex(m[1]);
  const r = Number(m[2]) - 1;
  if (c < 0 || c >= MAX_COLS || r < 0 || r >= MAX_ROWS) return null;
  return {c, r};
}
export const addr = (c, r) => colName(c) + (r + 1);
/** "A1:C3" (or one cell) -> {c1, r1, c2, r2}, ordered; null when it is not a range. */
export function parseRange(text) {
  const parts = String(text ?? '').trim().split(':');
  if (parts.length > 2) return null;
  const a = parseAddr(parts[0]);
  const b = parts.length === 2 ? parseAddr(parts[1]) : a;
  if (!a || !b) return null;
  return {c1: Math.min(a.c, b.c), r1: Math.min(a.r, b.r), c2: Math.max(a.c, b.c), r2: Math.max(a.r, b.r)};
}

// ------------------------------------------------------------------------ format

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const cleanColor = (v) => {
  if (typeof v !== 'string' || !HEX.test(v.trim())) return null;
  const s = v.trim().toLowerCase();
  return s.length === 4 ? '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3] : s;
};
/** A raw input as kept: a string (numbers and booleans the agent sends become their text). */
export function rawOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value).replace(/\r\n?/g, '\n').slice(0, MAX_INPUT);
}
const STYLE_KEYS = ['b', 'i', 'u', 's', 'c', 'f', 'a', 'w', 'bd', 'n', 'd', 'cur', 'p', 'ty', 'opts'];
/** Borders as kept: the sides of "trbl" that are drawn, in that order; '' when none. */
export const cleanBorders = (v) => typeof v === 'string' ? ['t', 'r', 'b', 'l'].filter((k) => v.includes(k)).join('') : '';
/** Dropdown choices: up to 50 distinct one-line texts. */
export function cleanOptions(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [];
  for (const x of list) { const t = oneLine(rawOf(x), 100); if (t && !out.includes(t) && out.length < MAX_OPTIONS) out.push(t); }
  return out;
}
/** A number pattern as kept: one line, at most 80 characters; '' when there is none. */
export const cleanPattern = (v) => typeof v === 'string' ? v.replace(/[\r\n]/g, '').slice(0, 80) : '';
/** A cell's style and type props, cleaned (only what is set). */
export function cleanStyle(input) {
  const s = input && typeof input === 'object' ? input : {};
  const out = {};
  if (s.b === true) out.b = true;
  if (s.i === true) out.i = true;
  if (s.u === true) out.u = true;
  if (s.s === true) out.s = true;
  const c = cleanColor(s.c); if (c) out.c = c;
  const f = cleanColor(s.f); if (f) out.f = f;
  if (['left', 'center', 'right'].includes(s.a)) out.a = s.a;
  if (s.w === true) out.w = true;
  if (NUMBER_FORMATS.includes(s.n) && s.n !== 'general' && (s.n !== 'custom' || cleanPattern(s.p))) out.n = s.n;
  if (out.n === 'custom') out.p = cleanPattern(s.p);
  if (Number.isInteger(s.d) && s.d >= 0 && s.d <= 8) out.d = s.d;
  if (typeof s.cur === 'string' && s.cur.trim() && s.cur.length <= 4) out.cur = s.cur.trim();
  const bd = cleanBorders(s.bd); if (bd) out.bd = bd;
  if (CELL_TYPES.includes(s.ty)) {
    out.ty = s.ty;
    if (s.ty === 'dropdown') { const opts = cleanOptions(s.opts); if (opts.length) out.opts = opts; }
  }
  return out;
}
const chartId = () => 'c' + randomBytes(3).toString('hex');
/** A chart, cleaned; null when its range is not one. */
export function cleanChart(input) {
  const ch = input && typeof input === 'object' ? input : {};
  const range = parseRange(ch.range);
  if (!range) return null;
  const at = parseAddr(ch.at) ?? {c: Math.min(MAX_COLS - 1, range.c2 + 2), r: range.r1};
  return {id: typeof ch.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(ch.id) ? ch.id : chartId(), type: CHART_TYPES.includes(ch.type) ? ch.type : 'bar',
    range: addr(range.c1, range.r1) + ':' + addr(range.c2, range.r2), title: oneLine(ch.title, 120), at: addr(at.c, at.r),
    w: clampInt(ch.w, 200, 1200, 480), h: clampInt(ch.h, 150, 900, 300)};
}
export const RULE_TYPES = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'between', 'not_between', 'contains', 'not_contains', 'empty', 'not_empty', 'error', 'formula', 'top', 'bottom', 'duplicate', 'scale'];
export const MAX_RULES = 50;
const ruleId = () => 'r' + randomBytes(3).toString('hex');
/** A conditional format rule's look: fill, text colour, bold, italic, strikethrough. */
function cleanRuleStyle(input) {
  const s = input && typeof input === 'object' ? input : {};
  const out = {};
  const f = cleanColor(s.f); if (f) out.f = f;
  const c = cleanColor(s.c); if (c) out.c = c;
  if (s.b === true) out.b = true;
  if (s.i === true) out.i = true;
  if (s.s === true) out.s = true;
  return out;
}
/**
 * A conditional format rule, cleaned; null when it is not one. {id, range, type, value?, value2?,
 * formula? (relative to the range's top-left cell), count? (top, bottom), colors? (scale: 2 or 3),
 * s: {f, c, b, i, s}}.
 */
export function cleanRule(input) {
  const x = input && typeof input === 'object' ? input : {};
  const range = parseRange(x.range);
  if (!range || !RULE_TYPES.includes(x.type)) return null;
  const out = {id: typeof x.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(x.id) ? x.id : ruleId(), range: addr(range.c1, range.r1) + ':' + addr(range.c2, range.r2), type: x.type};
  if (['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'between', 'not_between', 'contains', 'not_contains'].includes(x.type)) {
    const v = oneLine(rawOf(x.value), 200);
    if (!v) return null;
    out.value = v;
    if (x.type === 'between' || x.type === 'not_between') { const w = oneLine(rawOf(x.value2), 200); if (!w) return null; out.value2 = w; }
  }
  if (x.type === 'formula') { const f = oneLine(rawOf(x.formula), 500); if (!f) return null; out.formula = f[0] === '=' ? f : '=' + f; }
  if (x.type === 'top' || x.type === 'bottom') out.count = clampInt(x.count, 1, 1000, 3);
  if (x.type === 'scale') {
    const colors = (Array.isArray(x.colors) ? x.colors : []).map(cleanColor).filter(Boolean).slice(0, 3);
    out.colors = colors.length >= 2 ? colors : ['#ffffff', '#57bb8a'];
    return out;
  }
  const s = cleanRuleStyle(x.s);
  out.s = Object.keys(s).length ? s : {f: '#d9f2df', c: '#1e5631'};
  return out;
}
/** One cell, cleaned; null when it holds nothing. */
export function cleanCell(input) {
  const cell = input && typeof input === 'object' ? input : {v: input};
  const v = rawOf(cell.v);
  const out = {...(v ? {v} : {}), ...cleanStyle(cell)};
  return Object.keys(out).length ? out : null;
}
const BAD_NAME = /[\[\]*?\/\\:]/g;
const cleanName = (name) => oneLine(String(name ?? '').replace(BAD_NAME, ' ').replace(/^'+|'+$/g, ''), 60);
/** A tab name not used yet in the sheet (case-insensitive). */
function uniqueName(sheet, wanted, except = null) {
  const base = cleanName(wanted) || 'Sheet' + (sheet.tabs.length + 1);
  const taken = new Set(sheet.tabs.filter((t) => t !== except).map((t) => t.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) { const n = base.slice(0, 54) + ' (' + k + ')'; if (!taken.has(n.toLowerCase())) return n; }
}
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** Frozen rows and columns: {rows, cols}, at most 50 rows and 20 columns; null when none. */
export function cleanFreeze(v) {
  const rows = clampInt(v?.rows ?? 0, 0, 50, 0), cols = clampInt(v?.cols ?? 0, 0, 20, 0);
  return rows || cols ? {rows, cols} : null;
}
/** One tab, cleaned: cells at valid addresses, the extent big enough for them. */
export function cleanTab(input, keepId) {
  const t = input && typeof input === 'object' ? input : {};
  const id = typeof keepId === 'string' ? keepId : (typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(t.id) ? t.id : newTabId());
  const cells = {};
  let maxR = 0, maxC = 0, count = 0;
  for (const [key, value] of Object.entries(t.cells && typeof t.cells === 'object' ? t.cells : {})) {
    const at = parseAddr(key);
    if (!at) continue;
    const cell = cleanCell(value);
    if (!cell) continue;
    if (++count > MAX_CELLS) break;
    cells[addr(at.c, at.r)] = cell;
    maxR = Math.max(maxR, at.r + 1); maxC = Math.max(maxC, at.c + 1);
  }
  const widths = {};
  for (const [key, w] of Object.entries(t.widths && typeof t.widths === 'object' ? t.widths : {})) {
    const c = colIndex(key);
    if (c >= 0 && c < MAX_COLS) widths[colName(c)] = clampInt(w, 30, 600, 100);
  }
  const charts = [];
  for (const ch of Array.isArray(t.charts) ? t.charts.slice(0, MAX_CHARTS) : []) {
    const clean = cleanChart(ch);
    if (clean && !charts.some((x) => x.id === clean.id)) charts.push(clean);
  }
  const cf = [];
  for (const rule of Array.isArray(t.cf) ? t.cf.slice(0, MAX_RULES) : []) {
    const clean = cleanRule(rule);
    if (clean && !cf.some((x) => x.id === clean.id)) cf.push(clean);
  }
  const freeze = cleanFreeze(t.freeze);
  return {id, name: cleanName(t.name) || 'Sheet1', rows: clampInt(t.rows, Math.max(1, maxR), MAX_ROWS, Math.max(DEFAULT_ROWS, maxR)), cols: clampInt(t.cols, Math.max(1, maxC), MAX_COLS, Math.max(DEFAULT_COLS, maxC)), widths, cells,
    ...(charts.length ? {charts} : {}), ...(cf.length ? {cf} : {}), ...(freeze ? {freeze} : {}), ...(t.grid === false ? {grid: false} : {})};
}

/** A sheet from its JSON text (or an empty one with one tab). */
export function parseSheet(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const sheet = {format: FORMAT, v: 1, tabs: []};
  const ids = new Set();
  let total = 0;
  for (const t of (Array.isArray(value?.tabs) ? value.tabs : []).slice(0, MAX_TABS)) {
    const tab = cleanTab(t);
    if (ids.has(tab.id)) tab.id = newTabId();
    ids.add(tab.id);
    tab.name = uniqueName(sheet, tab.name);
    total += Object.keys(tab.cells).length;
    if (total > MAX_CELLS) break;
    sheet.tabs.push(tab);
  }
  if (!sheet.tabs.length) sheet.tabs.push(cleanTab({name: 'Sheet1'}));
  return sheet;
}
export const sheetText = (sheet) => JSON.stringify({format: FORMAT, v: 1, tabs: sheet.tabs});
export const isSheetText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };
/** A tab by id, or by name (case-insensitive); null when there is none. */
export function findTab(sheet, key) {
  const k = String(key ?? '').trim();
  if (!k) return null;
  return sheet.tabs.find((t) => t.id === k) ?? sheet.tabs.find((t) => t.name.toLowerCase() === k.toLowerCase()) ?? null;
}
/** A sheet made from rows of raw inputs per tab (the agent's create). */
export function sheetFromTabs(tabs) {
  const sheet = {format: FORMAT, v: 1, tabs: []};
  for (const t of (Array.isArray(tabs) ? tabs : []).slice(0, MAX_TABS)) {
    const tab = cleanTab({name: uniqueName(sheet, t?.name)});
    sheet.tabs.push(tab);
    if (Array.isArray(t?.rows)) writeRows(tab, 0, 0, t.rows);
  }
  return parseSheet(sheetText(sheet.tabs.length ? sheet : {tabs: [{name: 'Sheet1'}]}));
}

// ---------------------------------------------------------------------- formulas

/** An error value (#REF!, #DIV/0!, ...). */
export class SheetError { constructor(code, why = '') { this.code = code; this.why = why; this.at = null; } toString() { return this.code; } }
const E = (code, why = '') => new SheetError(code, why);
/** What each error code means, when nothing more precise is known. */
export const ERROR_HELP = {
  '#REF!': 'It points at a cell, range or tab that is not there (deleted, or past the edge of the sheet).',
  '#DIV/0!': 'It divides by zero, or by an empty cell.',
  '#NAME?': 'It uses a name that is not a function or a cell: check the spelling, and put text in double quotes.',
  '#VALUE!': 'A value has the wrong type (text where a number is needed), or a function has the wrong number of arguments.',
  '#CYCLE!': 'It depends on its own result, through the cells it reads.',
  '#N/A': 'A lookup did not find the value it looks for.',
  '#NUM!': 'The result is not a number a sheet can show (too large, or not defined).',
  '#ERROR!': 'The formula cannot be read: check its brackets, commas and quotes.',
};
const isErr = (v) => v instanceof SheetError;

const FUNCTIONS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'IF', 'AND', 'OR', 'NOT', 'ROUND', 'ABS', 'CONCAT', 'CONCATENATE', 'LEN', 'UPPER', 'LOWER', 'TODAY', 'IFERROR', 'SUMIF', 'COUNTIF', 'VLOOKUP',
  'SUMIFS', 'COUNTIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MINIFS', 'MAXIFS', 'SUMPRODUCT', 'COUNTBLANK', 'MEDIAN',
  'INDEX', 'MATCH', 'IFS', 'LEFT', 'RIGHT', 'MID', 'TRIM', 'INT', 'MOD', 'ROUNDUP', 'ROUNDDOWN',
  'PRODUCT', 'POWER', 'SQRT', 'EXP', 'LN', 'LOG', 'LOG10', 'PI', 'SIGN', 'CEILING', 'FLOOR', 'MROUND', 'TRUNC', 'QUOTIENT', 'LARGE', 'SMALL', 'RANK', 'RANK.EQ',
  'STDEV', 'STDEV.S', 'STDEVP', 'STDEV.P', 'VAR', 'VAR.S', 'VARP', 'VAR.P', 'COUNTUNIQUE',
  'IFNA', 'NA', 'XOR', 'ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISLOGICAL', 'ISERROR', 'ISNA', 'CHOOSE', 'SWITCH', 'ROW', 'COLUMN', 'ROWS', 'COLUMNS',
  'XLOOKUP', 'HLOOKUP', 'FIND', 'SEARCH', 'SUBSTITUTE', 'REPLACE', 'PROPER', 'REPT', 'EXACT', 'TEXTJOIN', 'VALUE', 'TEXT',
  'DATE', 'YEAR', 'MONTH', 'DAY', 'WEEKDAY', 'EDATE', 'EOMONTH', 'DAYS', 'DATEDIF', 'NETWORKDAYS', 'NOW', 'DATEVALUE',
  'PMT', 'FV', 'PV', 'NPV', 'IRR']);
/** Aliases kept in the list for Excel files but not offered as names of their own. */
const ALIASES = new Set(['CONCATENATE', 'RANK.EQ', 'STDEV.S', 'STDEV.P', 'VAR.S', 'VAR.P']);
export const FUNCTION_NAMES = [...FUNCTIONS].filter((f) => !ALIASES.has(f));

/** Each function: its arguments and what it gives, in a line (the editor's hints, the walkthrough, the skill). */
export const FUNCTION_HELP = {
  SUM: 'SUM(values...): the total of the numbers.', AVERAGE: 'AVERAGE(values...): the mean of the numbers.', MIN: 'MIN(values...): the smallest number.', MAX: 'MAX(values...): the largest number.',
  COUNT: 'COUNT(values...): how many numbers.', COUNTA: 'COUNTA(values...): how many cells are not empty.', COUNTBLANK: 'COUNTBLANK(range): how many cells are empty.', COUNTUNIQUE: 'COUNTUNIQUE(values...): how many different values.',
  MEDIAN: 'MEDIAN(values...): the middle number.', PRODUCT: 'PRODUCT(values...): the numbers multiplied.', ROUND: 'ROUND(number, digits): rounded to that many decimals.', ROUNDUP: 'ROUNDUP(number, digits): rounded away from zero.', ROUNDDOWN: 'ROUNDDOWN(number, digits): rounded toward zero.',
  INT: 'INT(number): rounded down to a whole number.', TRUNC: 'TRUNC(number, [digits]): the decimals cut off.', MOD: 'MOD(number, divisor): the remainder.', QUOTIENT: 'QUOTIENT(number, divisor): the whole part of the division.', ABS: 'ABS(number): without its sign.',
  POWER: 'POWER(number, power): raised to the power.', SQRT: 'SQRT(number): the square root.', EXP: 'EXP(number): e to that power.', LN: 'LN(number): the natural logarithm.', LOG: 'LOG(number, [base]): the logarithm (base 10).', LOG10: 'LOG10(number): the base-10 logarithm.', PI: 'PI(): 3.14159...', SIGN: 'SIGN(number): 1, 0 or -1.',
  CEILING: 'CEILING(number, [multiple]): rounded up to a multiple.', FLOOR: 'FLOOR(number, [multiple]): rounded down to a multiple.', MROUND: 'MROUND(number, multiple): rounded to the nearest multiple.',
  LARGE: 'LARGE(range, k): the k-th largest number.', SMALL: 'SMALL(range, k): the k-th smallest number.', RANK: 'RANK(number, range, [ascending]): its place in the list (1 = largest).',
  STDEV: 'STDEV(values...): the sample standard deviation.', STDEVP: 'STDEVP(values...): the population standard deviation.', VAR: 'VAR(values...): the sample variance.', VARP: 'VARP(values...): the population variance.',
  SUMIF: 'SUMIF(range, criteria, [sum_range]): the total where the criteria hold.', SUMIFS: 'SUMIFS(sum_range, range1, criteria1, ...): the total where every criteria holds.', COUNTIF: 'COUNTIF(range, criteria): how many cells meet the criteria.', COUNTIFS: 'COUNTIFS(range1, criteria1, ...): how many rows meet every criteria.',
  AVERAGEIF: 'AVERAGEIF(range, criteria, [average_range]): the mean where the criteria hold.', AVERAGEIFS: 'AVERAGEIFS(average_range, range1, criteria1, ...): the mean where every criteria holds.', MINIFS: 'MINIFS(min_range, range1, criteria1, ...): the smallest where every criteria holds.', MAXIFS: 'MAXIFS(max_range, range1, criteria1, ...): the largest where every criteria holds.',
  SUMPRODUCT: 'SUMPRODUCT(range1, range2, ...): the sum of the products, row by row; with conditions as (A2:A9="x")*B2:B9.',
  IF: 'IF(test, if_true, if_false): one of two values.', IFS: 'IFS(test1, value1, test2, value2, ...): the value of the first true test.', IFERROR: 'IFERROR(value, if_error): the value, or the fallback if it is an error.', IFNA: 'IFNA(value, if_na): the value, or the fallback if it is #N/A.', NA: 'NA(): the #N/A error, for a value that is not there yet.',
  AND: 'AND(tests...): TRUE when all are true.', OR: 'OR(tests...): TRUE when any is true.', NOT: 'NOT(test): the opposite.', XOR: 'XOR(tests...): TRUE when an odd number are true.', SWITCH: 'SWITCH(value, case1, result1, ..., [default]): the result of the matching case.', CHOOSE: 'CHOOSE(index, value1, value2, ...): the value at that place.',
  ISBLANK: 'ISBLANK(cell): TRUE when it is empty.', ISNUMBER: 'ISNUMBER(value): TRUE for a number.', ISTEXT: 'ISTEXT(value): TRUE for text.', ISLOGICAL: 'ISLOGICAL(value): TRUE for TRUE or FALSE.', ISERROR: 'ISERROR(value): TRUE for any error.', ISNA: 'ISNA(value): TRUE for #N/A.',
  VLOOKUP: 'VLOOKUP(key, range, column, [sorted]): finds key in the first column and gives that row\'s value from the column (pass FALSE for an exact match).', HLOOKUP: 'HLOOKUP(key, range, row, [sorted]): finds key in the first row and gives that column\'s value from the row.',
  XLOOKUP: 'XLOOKUP(key, look_range, return_range, [if_not_found], [match_mode], [search_mode]): finds key and gives the value at the same place in return_range.',
  INDEX: 'INDEX(range, row, [column]): the value at that row and column.', MATCH: 'MATCH(key, range, [type]): the position of key (type 0 for an exact match).', ROW: 'ROW([cell]): the row number.', COLUMN: 'COLUMN([cell]): the column number.', ROWS: 'ROWS(range): how many rows.', COLUMNS: 'COLUMNS(range): how many columns.',
  CONCAT: 'CONCAT(values...): the texts joined.', TEXTJOIN: 'TEXTJOIN(delimiter, skip_empty, values...): the texts joined with the delimiter.', LEN: 'LEN(text): how many characters.', UPPER: 'UPPER(text): in capitals.', LOWER: 'LOWER(text): in small letters.', PROPER: 'PROPER(text): Each Word Capitalised.',
  LEFT: 'LEFT(text, [count]): the first characters.', RIGHT: 'RIGHT(text, [count]): the last characters.', MID: 'MID(text, start, count): characters from the middle.', TRIM: 'TRIM(text): without extra spaces.', FIND: 'FIND(find, text, [start]): where it is (case-sensitive).', SEARCH: 'SEARCH(find, text, [start]): where it is (any case).',
  SUBSTITUTE: 'SUBSTITUTE(text, old, new, [which]): old replaced by new.', REPLACE: 'REPLACE(text, start, count, new): characters replaced.', REPT: 'REPT(text, count): repeated.', EXACT: 'EXACT(text1, text2): TRUE when exactly the same.', VALUE: 'VALUE(text): the text read as a number.', TEXT: 'TEXT(number, pattern): the number written with a pattern, as TEXT(A1, "0.0%").',
  TODAY: 'TODAY(): today\'s date.', NOW: 'NOW(): the date and time now.', DATE: 'DATE(year, month, day): a date.', DATEVALUE: 'DATEVALUE(text): a YYYY-MM-DD text as a date.', YEAR: 'YEAR(date): its year.', MONTH: 'MONTH(date): its month (1-12).', DAY: 'DAY(date): its day of the month.', WEEKDAY: 'WEEKDAY(date, [type]): its day of the week (1 = Sunday).',
  EDATE: 'EDATE(date, months): the same day, months later.', EOMONTH: 'EOMONTH(date, months): the last day of the month, months later.', DAYS: 'DAYS(end, start): the days between.', DATEDIF: 'DATEDIF(start, end, unit): whole "D" days, "M" months or "Y" years between.', NETWORKDAYS: 'NETWORKDAYS(start, end): the weekdays between, both included.',
  PMT: 'PMT(rate, periods, present_value, [future_value], [type]): the payment per period of a loan.', FV: 'FV(rate, periods, payment, [present_value], [type]): the future value.', PV: 'PV(rate, periods, payment, [future_value], [type]): the present value.', NPV: 'NPV(rate, values...): the net present value of cash flows.', IRR: 'IRR(values, [guess]): the internal rate of return.',
};
/**
 * The tokens of a formula (the text after =), each with its span in the text: num, str, bool,
 * err, ref ({sheet, a, b, cols}), fn, name, op, (, ), and ,.
 */
export function tokenize(src) {
  const out = [];
  let i = 0;
  const part = (m) => ({c: colIndex(m.col), r: m.row === undefined ? undefined : Number(m.row) - 1, ac: m.ac === '$', ar: m.ar === '$'});
  while (i < src.length) {
    const rest = src.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) { i += ws[0].length; continue; }
    let m;
    if ((m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest))) { out.push({t: 'num', v: Number(m[0]), s: i, e: i + m[0].length}); i += m[0].length; continue; }
    if (rest[0] === '"') {
      let j = 1, v = '';
      for (; j < rest.length; j++) { if (rest[j] === '"') { if (rest[j + 1] === '"') { v += '"'; j++; } else break; } else v += rest[j]; }
      if (j >= rest.length) throw E('#ERROR!', 'A text in double quotes is not closed.');
      out.push({t: 'str', v, s: i, e: i + j + 1}); i += j + 1; continue;
    }
    if ((m = /^#(?:REF!|DIV\/0!|NAME\?|VALUE!|CYCLE!|N\/A|NUM!|ERROR!)/i.exec(rest))) { out.push({t: 'err', v: m[0].toUpperCase(), s: i, e: i + m[0].length}); i += m[0].length; continue; }
    // A reference, with its tab: 'Tab name'!A1, Tab!A1:B2, A:A.
    let sheet = null, prefix = '';
    if ((m = /^'((?:[^']|'')+)'!/.exec(rest)) || (m = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(rest))) { sheet = m[1].replace(/''/g, "'"); prefix = m[0]; }
    const after = rest.slice(prefix.length);
    const cell = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.])/;
    const colsRe = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.!])/;
    let a = null, b = null, cols = false, len = 0;
    if ((m = cell.exec(after))) {
      a = part({ac: m[1], col: m[2], ar: m[3], row: m[4]}); len = m[0].length;
      const tail = after.slice(len);
      const m2 = /^:(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.])/.exec(tail);
      if (m2) { b = part({ac: m2[1], col: m2[2], ar: m2[3], row: m2[4]}); len += m2[0].length; }
    } else if ((m = colsRe.exec(after))) {
      a = part({ac: m[1], col: m[2]}); b = part({ac: m[3], col: m[4]}); cols = true; len = m[0].length;
    }
    if (a) { out.push({t: 'ref', sheet, prefix, a, b, cols, s: i, e: i + prefix.length + len}); i += prefix.length + len; continue; }
    if (prefix) throw E('#REF!', 'A tab name must be followed by a cell or a range, as Tab!A1.');
    if ((m = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(rest))) { out.push({t: 'fn', v: m[1].toUpperCase(), s: i, e: i + m[0].length}); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest))) {
      const up = m[0].toUpperCase();
      out.push(up === 'TRUE' || up === 'FALSE' ? {t: 'bool', v: up === 'TRUE', s: i, e: i + m[0].length} : {t: 'name', v: m[0], s: i, e: i + m[0].length});
      i += m[0].length; continue;
    }
    if ((m = /^(?:<=|>=|<>|[-+*/^&=<>%])/.exec(rest))) { out.push({t: 'op', v: m[0], s: i, e: i + m[0].length}); i += m[0].length; continue; }
    if (rest[0] === '(' || rest[0] === ')') { out.push({t: rest[0], s: i, e: i + 1}); i++; continue; }
    if (rest[0] === ',' || rest[0] === ';') { out.push({t: ',', s: i, e: i + 1}); i++; continue; }
    throw E('#ERROR!', 'The character "' + rest[0] + '" cannot be read here.');
  }
  return out;
}

/** A formula's syntax tree (the text after =). Throws a SheetError on bad syntax. */
export function parseFormula(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (...ops) => peek()?.t === 'op' && ops.includes(peek().v);
  const level = (next, ops) => () => {
    let left = next();
    while (isOp(...ops)) { const op = toks[p++].v; left = {k: 'bin', op, l: left, r: next()}; }
    return left;
  };
  const primary = () => {
    const tk = toks[p++];
    if (!tk) throw E('#ERROR!', 'The formula ends too early: something is missing after the last operator or comma.');
    if (tk.t === 'num') return {k: 'num', v: tk.v};
    if (tk.t === 'str') return {k: 'str', v: tk.v};
    if (tk.t === 'bool') return {k: 'bool', v: tk.v};
    if (tk.t === 'err') return {k: 'err', v: tk.v};
    if (tk.t === 'ref') return {k: 'ref', sheet: tk.sheet, a: tk.a, b: tk.b, cols: tk.cols};
    if (tk.t === 'name') return {k: 'name', v: tk.v};
    if (tk.t === '(') { const x = expr(); if (peek()?.t !== ')') throw E('#ERROR!', 'A bracket is not closed.'); p++; return x; }
    if (tk.t === 'fn') {
      const args = [];
      if (peek()?.t === ')') { p++; return {k: 'fn', name: tk.v, args}; }
      for (;;) {
        args.push(peek()?.t === ',' || peek()?.t === ')' ? {k: 'blank'} : expr());
        const n = toks[p++];
        if (n?.t === ')') break;
        if (n?.t !== ',') throw E('#ERROR!', 'The arguments of ' + tk.v + ' need commas between them and a closing bracket.');
      }
      return {k: 'fn', name: tk.v, args};
    }
    throw E('#ERROR!');
  };
  const postfix = () => { let x = primary(); while (isOp('%')) { p++; x = {k: 'pct', x}; } return x; };
  const unary = () => { if (isOp('-', '+')) { const op = toks[p++].v; const x = unary(); return op === '-' ? {k: 'neg', x} : x; } return postfix(); };
  const power = level(unary, ['^']);
  const mult = level(power, ['*', '/']);
  const add = level(mult, ['+', '-']);
  const concat = level(add, ['&']);
  const expr = level(concat, ['=', '<>', '<', '>', '<=', '>=']);
  const tree = expr();
  if (p < toks.length) throw E('#ERROR!', 'There is something extra after the end of the formula, near "' + src.slice(toks[p].s, toks[p].s + 12) + '".');
  return tree;
}

// Dates are serial days since 1899-12-30, as spreadsheets count them.
const EPOCH = Date.UTC(1899, 11, 30);
export const dateSerial = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 86400000);
export function serialDate(n) {
  const d = new Date(EPOCH + Math.floor(n) * 86400000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
const todaySerial = () => { const d = new Date(); return dateSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

/** A literal input's value and how it reads: 12 -> number, 12% -> 0.12 (percent), $5 -> 5 (currency), 2026-01-31 -> a date. */
export function literal(raw) {
  const s = String(raw ?? '');
  if (!s) return {v: null};
  if (s[0] === "'") return {v: s.slice(1)};
  const t = s.trim();
  if (/^(?:TRUE|FALSE)$/i.test(t)) return {v: t.toUpperCase() === 'TRUE'};
  let m;
  if ((m = /^([-+]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(?:[eE]([-+]?\d+))?$/.exec(t)) && (m[2] || m[3])) return {v: Number((m[1] + (m[2] || '0').replace(/,/g, '') + (m[3] || '') + (m[4] ? 'e' + m[4] : '')))};
  if ((m = /^([-+]?\d+(?:\.\d+)?)\s*%$/.exec(t))) return {v: Number(m[1]) / 100, hint: 'percent'};
  if ((m = /^(-?)([$\u20ac\u00a3\u00a5])\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(t))) return {v: Number(m[1] + m[3].replace(/,/g, '') + (m[4] || '')), hint: 'currency', cur: m[2]};
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return {v: dateSerial(y, mo, d), hint: 'date'};
  }
  return {v: s};
}

const NUMERIC = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*$/;
function toNum(v) {
  if (isErr(v)) return v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === undefined || v === '') return 0;
  if (NUMERIC.test(v)) return Number(v);
  const lit = literal(v);
  return typeof lit.v === 'number' ? lit.v : E('#VALUE!', 'It needs a number, but gets the text "' + String(v).slice(0, 40) + '".');
}
/** A number as general format shows it. */
export function generalNumber(n) {
  if (Object.is(n, -0)) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = String(Number(n.toPrecision(10)));
  return s;
}
function toStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return generalNumber(v);
  return String(v);
}
function toBool(v) {
  if (isErr(v)) return v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null || v === undefined || v === '') return false;
  const u = String(v).trim().toUpperCase();
  if (u === 'TRUE') return true;
  if (u === 'FALSE') return false;
  return E('#VALUE!', 'It needs TRUE or FALSE, but gets the text "' + String(v).slice(0, 40) + '".');
}
const rank = (v) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
/** Compares two values as spreadsheets do: numbers < text < booleans, text case-insensitive. */
export function compare(a, b) {
  if (a === null || a === undefined) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null || b === undefined) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (ra === 1) { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  return a < b ? -1 : a > b ? 1 : 0;
}
/** The criteria of SUMIF / COUNTIF as a test: 5, ">5", "<>x", "app*". */
function criteria(c) {
  if (isErr(c)) return () => false;
  if (typeof c === 'number' || typeof c === 'boolean') return (v) => compare(v, c) === 0 && v !== null;
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(String(c ?? ''));
  const op = m[1] || '=';
  const operand = m[2];
  if (operand !== '' && NUMERIC.test(operand)) {
    const n = Number(operand);
    return (v) => {
      if (typeof v !== 'number') return op === '<>';
      return op === '=' ? v === n : op === '<>' ? v !== n : op === '<' ? v < n : op === '>' ? v > n : op === '<=' ? v <= n : v >= n;
    };
  }
  if (operand === '') return op === '<>' ? (v) => v !== null && v !== '' : (v) => v === null || v === '';
  if (op === '=' || op === '<>') {
    const re = new RegExp('^' + operand.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'i');
    return op === '=' ? (v) => typeof v === 'string' && re.test(v) : (v) => !(typeof v === 'string' && re.test(v));
  }
  return (v) => { if (typeof v !== 'string') return false; const r = compare(v, operand); return op === '<' ? r < 0 : op === '>' ? r > 0 : op === '<=' ? r <= 0 : r >= 0; };
}
function round(x, digits) {
  const d = Math.trunc(digits);
  const s = Math.sign(x);
  const out = Number(Math.round(Number(Math.abs(x) + 'e' + d)) + 'e' + (-d));
  return Number.isFinite(out) ? s * out : Math.round(x);
}

/** A range's cells: {range: true, rows: [[value]]}. */
class Range { constructor(rows) { this.rows = rows; } flat() { return this.rows.flat(); } }

const MAX_DEPTH = 1200;
class Deep { constructor(key) { this.key = key; } }

/**
 * The computed value of every cell of a sheet: {tabId: {A1: value}} with values number, string,
 * boolean, null or SheetError; plus hints (how a literal reads, or a TODAY() date).
 */
export function computeSheet(sheet) {
  const byName = new Map(sheet.tabs.map((t) => [t.name.toLowerCase(), t]));
  const cache = new Map();
  const hints = new Map();
  const asts = new Map();
  let visiting = new Set();
  let depth = 0;
  let here = null;

  const tabOf = (own, name) => name === null || name === undefined ? own : byName.get(String(name).toLowerCase()) ?? null;
  function cellValue(tab, c, r) {
    const key = tab.id + '!' + c + ',' + r;
    if (cache.has(key)) return cache.get(key);
    const cell = tab.cells[addr(c, r)];
    if (!cell?.v) { if (cell?.ty !== 'checkbox') return null; cache.set(key, false); return false; }
    if (visiting.has(key)) return E('#CYCLE!', 'It depends on its own result: ' + addr(c, r) + ' is read again while it is being computed.');
    if (depth > MAX_DEPTH) throw new Deep({tab, c, r});
    visiting.add(key); depth++;
    let value;
    const outer = here;
    here = {tab, c, r};
    try { value = evalCell(tab, cell, key); } finally { visiting.delete(key); depth--; here = outer; }
    // An error is told where it began: the first cell that computed it.
    if (isErr(value) && !value.at) value.at = {tab: tab.id, cell: addr(c, r)};
    cache.set(key, value);
    return value;
  }
  function evalCell(tab, cell, key) {
    const raw = cell.v;
    if (cell.ty === 'checkbox' && raw[0] !== '=') { const b = toBool(raw); return isErr(b) ? false : b; }
    if (cell.n === 'text' && raw[0] !== '=') return raw;
    if (raw[0] !== '=' || raw.length < 2) {
      const lit = literal(raw);
      if (lit.hint) hints.set(key, lit);
      return lit.v;
    }
    let tree = asts.get(raw);
    if (!tree) {
      try { tree = parseFormula(raw.slice(1)); } catch (e) { tree = {k: 'err', v: isErr(e) ? e.code : '#ERROR!', why: isErr(e) ? e.why : ''}; }
      asts.set(raw, tree);
    }
    if (/^=\s*(?:TODAY|NOW|DATE|EDATE|EOMONTH|DATEVALUE)\s*\(/i.test(raw)) hints.set(key, {hint: 'date'});
    const v = scalar(evaluate(tree, tab));
    return v === null ? 0 : v;
  }
  function rangeOf(node, tab) {
    const t = tabOf(tab, node.sheet);
    if (!t) return E('#REF!', 'There is no tab named "' + node.sheet + '".');
    if (node.a.c < 0 || node.a.c >= MAX_COLS || (node.b && (node.b.c < 0 || node.b.c >= MAX_COLS))) return E('#REF!');
    const c1 = Math.min(node.a.c, (node.b ?? node.a).c), c2 = Math.max(node.a.c, (node.b ?? node.a).c);
    let r1, r2;
    if (node.cols) { r1 = 0; r2 = t.rows - 1; } else {
      if (node.a.r >= MAX_ROWS || (node.b && node.b.r >= MAX_ROWS)) return E('#REF!');
      r1 = Math.min(node.a.r, (node.b ?? node.a).r); r2 = Math.max(node.a.r, (node.b ?? node.a).r);
    }
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > MAX_CELLS) return E('#VALUE!', 'The range is too large.');
    const rows = [];
    for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(cellValue(t, c, r)); rows.push(row); }
    return new Range(rows);
  }
  const scalar = (v) => {
    if (v instanceof Range) { if (v.rows.length === 1 && v.rows[0].length === 1) return v.rows[0][0]; return E('#VALUE!', 'A range of several cells is used where one value is needed: wrap it in SUM, INDEX or another function.'); }
    return v;
  };
  function binOp(op, l, r) {
    if (isErr(l)) return l;
    if (isErr(r)) return r;
    if (op === '&') return toStr(l) + toStr(r);
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
      const c = compare(l, r);
      return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
    }
    const x = toNum(l), y = toNum(r);
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    let out;
    if (op === '+') out = x + y;
    else if (op === '-') out = x - y;
    else if (op === '*') out = x * y;
    else if (op === '/') { if (y === 0) return E('#DIV/0!', 'It divides by zero: the divisor is 0 or an empty cell.'); out = x / y; }
    else out = Math.pow(x, y);
    return Number.isFinite(out) ? out : E('#NUM!', 'The result is too large to show.');
  }
  // An argument of SUMPRODUCT, where operators work cell by cell on ranges: (A1:A5="x")*B1:B5.
  function arrayOf(node, tab) {
    if (node.k === 'bin') {
      const l = arrayOf(node.l, tab), r = arrayOf(node.r, tab);
      if (!(l instanceof Range) && !(r instanceof Range)) return binOp(node.op, l, r);
      const lr = l instanceof Range ? l.rows : null, rr = r instanceof Range ? r.rows : null;
      const h = Math.max(lr?.length ?? 1, rr?.length ?? 1), w = Math.max(lr?.[0]?.length ?? 1, rr?.[0]?.length ?? 1);
      if ((lr && (lr.length !== h || lr[0].length !== w)) || (rr && (rr.length !== h || rr[0].length !== w))) return E('#VALUE!');
      const rows = [];
      for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(binOp(node.op, lr ? lr[i][j] : l, rr ? rr[i][j] : r)); rows.push(row); }
      return new Range(rows);
    }
    if (node.k === 'neg') {
      const x = arrayOf(node.x, tab);
      if (!(x instanceof Range)) { const n = toNum(x); return isErr(n) ? n : -n; }
      return new Range(x.rows.map((row) => row.map((v) => { const n = toNum(v); return isErr(n) ? n : -n; })));
    }
    return evaluate(node, tab);
  }
  // A range argument: a single-cell reference is a one-cell range.
  function rangeArg(node, tab) {
    const v = evaluate(node, tab);
    return node.k === 'ref' && !(v instanceof Range) && !(isErr(v) && v.code === '#REF!') ? new Range([[v]]) : v;
  }
  function evaluate(node, tab) {
    switch (node.k) {
      case 'num': case 'str': case 'bool': return node.v;
      case 'blank': return null;
      case 'err': return E(node.v, node.why || (node.v === '#REF!' ? 'It points at cells that were deleted.' : ''));
      case 'name': return E('#NAME?', /^[A-Za-z]{1,3}\d+$/.test(node.v) ? '"' + node.v + '" is past the last column or row a sheet has.' : 'Unknown name "' + node.v + '": text needs double quotes, as "' + node.v + '".');
      case 'ref': {
        if (!node.b && !node.cols) {
          const t = tabOf(tab, node.sheet);
          if (!t || node.a.c >= MAX_COLS || node.a.r >= MAX_ROWS) return E('#REF!', t ? 'The cell is past the edge of the sheet.' : 'There is no tab named "' + node.sheet + '".');
          return cellValue(t, node.a.c, node.a.r);
        }
        return rangeOf(node, tab);
      }
      case 'neg': { const x = toNum(scalar(evaluate(node.x, tab))); return isErr(x) ? x : -x; }
      case 'pct': { const x = toNum(scalar(evaluate(node.x, tab))); return isErr(x) ? x : x / 100; }
      case 'bin': return binOp(node.op, scalar(evaluate(node.l, tab)), scalar(evaluate(node.r, tab)));
      case 'fn': return call(node.name, node.args, tab);
      default: return E('#ERROR!');
    }
  }
  // Numbers of the arguments as SUM reads them: numbers in ranges, any coercible scalar.
  function numbers(args, tab) {
    const out = [];
    for (const a of args) {
      const v = evaluate(a, tab);
      if (v instanceof Range) { for (const x of v.flat()) { if (isErr(x)) return x; if (typeof x === 'number') out.push(x); } continue; }
      if (isErr(v)) return v;
      if (v === null) continue;
      const n = toNum(v);
      if (isErr(n)) return n;
      out.push(n);
    }
    return out;
  }
  function call(name, args, tab) {
    if (!FUNCTIONS.has(name)) return E('#NAME?', 'There is no function ' + name + ' in Vertex sheets.');
    const arg = (i) => args[i] ? scalar(evaluate(args[i], tab)) : null;
    let wanted = null;
    const need = (lo, hi) => { const ok = args.length >= lo && args.length <= hi; if (!ok) wanted = [lo, hi]; return ok; };
    const arity = () => E('#VALUE!', name + ' takes ' + (!wanted ? 'other arguments' : wanted[0] === wanted[1] ? wanted[0] + ' argument' + (wanted[0] === 1 ? '' : 's') : wanted[0] + ' to ' + wanted[1] + ' arguments') + ', not ' + args.length + '.');
    switch (name) {
      case 'SUM': { const n = numbers(args, tab); return isErr(n) ? n : n.reduce((s, x) => s + x, 0); }
      case 'AVERAGE': { const n = numbers(args, tab); if (isErr(n)) return n; return n.length ? n.reduce((s, x) => s + x, 0) / n.length : E('#DIV/0!', 'AVERAGE has no numbers to average.'); }
      case 'MIN': { const n = numbers(args, tab); return isErr(n) ? n : n.length ? Math.min(...n) : 0; }
      case 'MAX': { const n = numbers(args, tab); return isErr(n) ? n : n.length ? Math.max(...n) : 0; }
      case 'COUNT': {
        let k = 0;
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) if (typeof x === 'number' || (!(v instanceof Range) && typeof x === 'string' && NUMERIC.test(x))) k++; }
        return k;
      }
      case 'COUNTA': {
        let k = 0;
        for (const a of args) { if (a.k === 'blank') continue; const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) if (x !== null && x !== '') k++; }
        return k;
      }
      case 'IF': {
        if (!need(1, 3)) return arity();
        const c = toBool(arg(0));
        if (isErr(c)) return c;
        return c ? (args[1] ? arg(1) ?? 0 : true) : (args[2] ? arg(2) ?? 0 : false);
      }
      case 'AND': case 'OR': {
        if (!args.length) return E('#VALUE!');
        const vals = [];
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) { if (isErr(x)) return x; if (v instanceof Range && typeof x !== 'boolean' && typeof x !== 'number') continue; const b = toBool(x); if (isErr(b)) return b; vals.push(b); } }
        if (!vals.length) return E('#VALUE!');
        return name === 'AND' ? vals.every(Boolean) : vals.some(Boolean);
      }
      case 'NOT': { if (!need(1, 1)) return arity(); const b = toBool(arg(0)); return isErr(b) ? b : !b; }
      case 'ROUND': {
        if (!need(1, 2)) return arity();
        const x = toNum(arg(0)), d = toNum(arg(1));
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        return round(x, d);
      }
      case 'ABS': { if (!need(1, 1)) return arity(); const x = toNum(arg(0)); return isErr(x) ? x : Math.abs(x); }
      case 'CONCAT': case 'CONCATENATE': {
        let s = '';
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) { if (isErr(x)) return x; s += toStr(x); } }
        return s.length > 32767 ? E('#VALUE!') : s;
      }
      case 'LEN': case 'UPPER': case 'LOWER': {
        if (!need(1, 1)) return arity();
        const v = arg(0);
        if (isErr(v)) return v;
        const s = toStr(v);
        return name === 'LEN' ? s.length : name === 'UPPER' ? s.toUpperCase() : s.toLowerCase();
      }
      case 'TODAY': return args.length ? E('#VALUE!') : todaySerial();
      case 'IFERROR': {
        if (!need(2, 2)) return arity();
        const v = arg(0);
        return isErr(v) ? arg(1) ?? 0 : v ?? 0;
      }
      case 'SUMIF': case 'COUNTIF': {
        if (name === 'SUMIF' ? !need(2, 3) : !need(2, 2)) return arity();
        const range = rangeArg(args[0], tab);
        if (!(range instanceof Range)) return isErr(range) ? range : E('#VALUE!');
        const test = criteria(arg(1));
        let sums = range;
        if (name === 'SUMIF' && args[2]) {
          sums = rangeArg(args[2], tab);
          if (!(sums instanceof Range)) return isErr(sums) ? sums : E('#VALUE!');
        }
        let total = 0;
        range.rows.forEach((row, i) => row.forEach((v, j) => {
          if (!test(v)) return;
          if (name === 'COUNTIF') { total++; return; }
          const x = sums.rows[i]?.[j];
          if (typeof x === 'number') total += x;
        }));
        return total;
      }
      case 'SUMIFS': case 'COUNTIFS': case 'AVERAGEIF': case 'AVERAGEIFS': case 'MINIFS': case 'MAXIFS': {
        // AVERAGEIF(range, criteria, [values]); the others take (values,) range, criteria pairs.
        let target = null;
        const pairs = [];
        if (name === 'AVERAGEIF') {
          if (!need(2, 3)) return arity();
          pairs.push([args[0], args[1]]);
          target = args[2] ?? args[0];
        } else {
          const lead = name === 'COUNTIFS' ? 0 : 1;
          if (args.length < lead + 2 || (args.length - lead) % 2) return E('#VALUE!');
          if (lead) target = args[0];
          for (let i = lead; i < args.length; i += 2) pairs.push([args[i], args[i + 1]]);
        }
        const tests = [];
        for (const [ra, ca] of pairs) {
          const range = rangeArg(ra, tab);
          if (!(range instanceof Range)) return isErr(range) ? range : E('#VALUE!');
          tests.push([range, criteria(scalar(evaluate(ca, tab)))]);
        }
        const shape = tests[0][0];
        const h = shape.rows.length, w = shape.rows[0]?.length ?? 0;
        if (tests.some(([r]) => r.rows.length !== h || (r.rows[0]?.length ?? 0) !== w)) return E('#VALUE!');
        let values = null;
        if (target) {
          values = rangeArg(target, tab);
          if (!(values instanceof Range)) return isErr(values) ? values : E('#VALUE!');
          if (name !== 'AVERAGEIF' && (values.rows.length !== h || (values.rows[0]?.length ?? 0) !== w)) return E('#VALUE!');
        }
        let count = 0, total = 0, lo = Infinity, hi = -Infinity;
        for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
          if (!tests.every(([r, t]) => t(r.rows[i][j]))) continue;
          if (!values) { count++; continue; }
          const x = values.rows[i]?.[j];
          if (isErr(x)) return x;
          if (typeof x !== 'number') continue;
          count++; total += x; lo = Math.min(lo, x); hi = Math.max(hi, x);
        }
        if (name === 'COUNTIFS') return count;
        if (name === 'SUMIFS') return total;
        if (name === 'MINIFS') return count ? lo : 0;
        if (name === 'MAXIFS') return count ? hi : 0;
        return count ? total / count : E('#DIV/0!', name + ' found no numbers that meet the conditions.');
      }
      case 'SUMPRODUCT': {
        if (!args.length) return E('#VALUE!');
        const arrays = [];
        for (const a of args) {
          const v = arrayOf(a, tab);
          if (isErr(v)) return v;
          arrays.push(v instanceof Range ? v.rows : [[v]]);
        }
        const h = arrays[0].length, w = arrays[0][0]?.length ?? 0;
        if (arrays.some((r) => r.length !== h || (r[0]?.length ?? 0) !== w)) return E('#VALUE!');
        let total = 0;
        for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
          let p = 1;
          for (const r of arrays) {
            const x = r[i][j];
            if (isErr(x)) return x;
            p *= typeof x === 'number' ? x : typeof x === 'boolean' ? Number(x) : 0;
          }
          total += p;
        }
        return total;
      }
      case 'COUNTBLANK': {
        if (!need(1, 1)) return arity();
        const v = rangeArg(args[0], tab);
        if (!(v instanceof Range)) return isErr(v) ? v : E('#VALUE!');
        return v.flat().filter((x) => x === null || x === '').length;
      }
      case 'MEDIAN': {
        const n = numbers(args, tab);
        if (isErr(n)) return n;
        if (!n.length) return E('#NUM!', 'MEDIAN has no numbers.');
        n.sort((a, b) => a - b);
        const m = n.length >> 1;
        return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
      }
      case 'INDEX': {
        if (!need(2, 3)) return arity();
        const v = evaluate(args[0], tab);
        if (isErr(v)) return v;
        const rows = v instanceof Range ? v.rows : [[v]];
        let r = toNum(arg(1)), c = args[2] ? toNum(arg(2)) : 0;
        if (isErr(r)) return r;
        if (isErr(c)) return c;
        r = Math.trunc(r); c = Math.trunc(c);
        if (rows.length === 1 && !args[2]) { c = r; r = 1; } else if ((rows[0]?.length ?? 0) === 1 && !args[2]) c = 1;
        if (r < 0 || c < 0) return E('#VALUE!');
        if (r > rows.length || c > (rows[0]?.length ?? 0) || (r === 0 && c === 0)) return E('#REF!', 'INDEX asks for row ' + r + ', column ' + c + ' of a range of ' + rows.length + ' by ' + (rows[0]?.length ?? 0) + '.');
        if (r === 0 || c === 0) return E('#VALUE!');
        return rows[r - 1][c - 1] ?? 0;
      }
      case 'MATCH': {
        if (!need(2, 3)) return arity();
        const key = arg(0);
        if (isErr(key)) return key;
        const v = rangeArg(args[1], tab);
        if (!(v instanceof Range)) return isErr(v) ? v : E('#N/A');
        const list = v.flat();
        const type = args[2] ? toNum(arg(2)) : 1;
        if (isErr(type)) return type;
        if (type === 0) {
          // Exact: same type, text case-insensitive with * ? ~ wildcards (no criteria operators).
          let test = (x) => rank(x) === rank(key) && compare(x, key) === 0;
          if (typeof key === 'string' && /[*?]/.test(key)) {
            const re = new RegExp('^' + key.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'i');
            test = (x) => typeof x === 'string' && re.test(x);
          }
          const i = list.findIndex((x) => x !== null && test(x));
          return i < 0 ? E('#N/A', 'MATCH did not find "' + toStr(key) + '".') : i + 1;
        }
        let found = -1;
        for (let i = 0; i < list.length; i++) {
          const x = list[i];
          if (x === null || rank(x) !== rank(key)) continue;
          const r = compare(x, key);
          if (type > 0 ? r <= 0 : r >= 0) found = i; else break;
        }
        return found < 0 ? E('#N/A', 'MATCH did not find "' + toStr(key) + '" (or a smaller value in a sorted list).') : found + 1;
      }
      case 'IFS': {
        if (args.length < 2 || args.length % 2) return E('#VALUE!');
        for (let i = 0; i < args.length; i += 2) {
          const c = toBool(arg(i));
          if (isErr(c)) return c;
          if (c) return arg(i + 1) ?? 0;
        }
        return E('#N/A', 'No condition of IFS is TRUE.');
      }
      case 'LEFT': case 'RIGHT': case 'MID': {
        if (name === 'MID' ? !need(3, 3) : !need(1, 2)) return arity();
        const v = arg(0);
        if (isErr(v)) return v;
        const s = toStr(v);
        if (name === 'MID') {
          const at = toNum(arg(1)), len = toNum(arg(2));
          if (isErr(at)) return at;
          if (isErr(len)) return len;
          if (at < 1 || len < 0) return E('#VALUE!');
          return s.substr(Math.trunc(at) - 1, Math.trunc(len));
        }
        const k = args[1] ? toNum(arg(1)) : 1;
        if (isErr(k)) return k;
        if (k < 0) return E('#VALUE!');
        const n = Math.trunc(k);
        return name === 'LEFT' ? s.slice(0, n) : n ? s.slice(-n) : '';
      }
      case 'TRIM': {
        if (!need(1, 1)) return arity();
        const v = arg(0);
        return isErr(v) ? v : toStr(v).trim().replace(/ {2,}/g, ' ');
      }
      case 'INT': { if (!need(1, 1)) return arity(); const x = toNum(arg(0)); return isErr(x) ? x : Math.floor(x); }
      case 'MOD': {
        if (!need(2, 2)) return arity();
        const x = toNum(arg(0)), d = toNum(arg(1));
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        if (d === 0) return E('#DIV/0!', 'MOD divides by zero.');
        return x - d * Math.floor(x / d);
      }
      case 'ROUNDUP': case 'ROUNDDOWN': {
        if (!need(1, 2)) return arity();
        const x = toNum(arg(0)), d = toNum(arg(1));
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        // Scaled by the decimal exponent (2.341e2, not 2.341*100) so binary artifacts do not cross a boundary.
        const k = Math.trunc(d);
        const shift = (n, by) => { const [m, e = '0'] = String(n).split('e'); return Number(m + 'e' + (Number(e) + by)); };
        const a = shift(Math.abs(x), k);
        const r = name === 'ROUNDUP' ? Math.ceil(a) : Math.floor(a);
        const out = Math.sign(x) * shift(r, -k);
        return Number.isFinite(out) ? out : E('#NUM!');
      }
      // ---- math
      case 'PRODUCT': { const n = numbers(args, tab); return isErr(n) ? n : n.length ? n.reduce((p, x) => p * x, 1) : 0; }
      case 'POWER': { if (!need(2, 2)) return arity(); const x = toNum(arg(0)), y = toNum(arg(1)); if (isErr(x)) return x; if (isErr(y)) return y; const out = Math.pow(x, y); return Number.isFinite(out) ? out : E('#NUM!', 'POWER gives no real number here.'); }
      case 'SQRT': { if (!need(1, 1)) return arity(); const x = toNum(arg(0)); if (isErr(x)) return x; return x < 0 ? E('#NUM!', 'SQRT of a negative number.') : Math.sqrt(x); }
      case 'EXP': { if (!need(1, 1)) return arity(); const x = toNum(arg(0)); if (isErr(x)) return x; const out = Math.exp(x); return Number.isFinite(out) ? out : E('#NUM!', 'EXP is too large.'); }
      case 'LN': case 'LOG10': case 'LOG': {
        if (name === 'LOG' ? !need(1, 2) : !need(1, 1)) return arity();
        const x = toNum(arg(0)); if (isErr(x)) return x;
        const b = name === 'LOG' && args[1] ? toNum(arg(1)) : name === 'LN' ? Math.E : 10; if (isErr(b)) return b;
        if (x <= 0 || b <= 0 || b === 1) return E('#NUM!', name + ' needs a positive number' + (name === 'LOG' ? ' and a positive base other than 1' : '') + '.');
        return name === 'LN' ? Math.log(x) : name === 'LOG10' ? Math.log10(x) : Math.log(x) / Math.log(b);
      }
      case 'PI': return args.length ? arity() : Math.PI;
      case 'SIGN': { if (!need(1, 1)) return arity(); const x = toNum(arg(0)); return isErr(x) ? x : Math.sign(x); }
      case 'CEILING': case 'FLOOR': case 'MROUND': {
        if (name === 'MROUND' ? !need(2, 2) : !need(1, 2)) return arity();
        const x = toNum(arg(0)); if (isErr(x)) return x;
        const m = args[1] ? toNum(arg(1)) : 1; if (isErr(m)) return m;
        if (m === 0) return 0;
        if (x > 0 && m < 0) return E('#NUM!', name + ': the number and the multiple need the same sign.');
        const q = x / m;
        const k = name === 'CEILING' ? Math.ceil(round(q, 9)) : name === 'FLOOR' ? Math.floor(round(q, 9)) : Math.sign(q) * Math.round(Math.abs(q));
        return round(k * m, 10);
      }
      case 'TRUNC': { if (!need(1, 2)) return arity(); const x = toNum(arg(0)), d = args[1] ? toNum(arg(1)) : 0; if (isErr(x)) return x; if (isErr(d)) return d; const f = Math.pow(10, Math.trunc(d)); return Math.trunc(round(x * f, 9)) / f; }
      case 'QUOTIENT': { if (!need(2, 2)) return arity(); const x = toNum(arg(0)), y = toNum(arg(1)); if (isErr(x)) return x; if (isErr(y)) return y; return y === 0 ? E('#DIV/0!', 'QUOTIENT divides by zero.') : Math.trunc(x / y); }
      case 'LARGE': case 'SMALL': {
        if (!need(2, 2)) return arity();
        const n = numbers([args[0]], tab); if (isErr(n)) return n;
        const k = toNum(arg(1)); if (isErr(k)) return k;
        const i = Math.ceil(k);
        if (i < 1 || i > n.length) return E('#NUM!', name + ' asks for item ' + i + ' of ' + n.length + ' numbers.');
        n.sort((a, b) => name === 'LARGE' ? b - a : a - b);
        return n[i - 1];
      }
      case 'RANK': case 'RANK.EQ': {
        if (!need(2, 3)) return arity();
        const x = toNum(arg(0)); if (isErr(x)) return x;
        const n = numbers([args[1]], tab); if (isErr(n)) return n;
        const asc = args[2] ? toBool(arg(2)) : false; if (isErr(asc)) return asc;
        if (!n.includes(x)) return E('#N/A', 'RANK: ' + generalNumber(x) + ' is not in the list.');
        return 1 + n.filter((y) => asc ? y < x : y > x).length;
      }
      case 'STDEV': case 'STDEV.S': case 'STDEVP': case 'STDEV.P': case 'VAR': case 'VAR.S': case 'VARP': case 'VAR.P': {
        const n = numbers(args, tab); if (isErr(n)) return n;
        const pop = /P$/.test(name);
        if (n.length < (pop ? 1 : 2)) return E('#DIV/0!', name + ' needs at least ' + (pop ? 'one number' : 'two numbers') + '.');
        const mean = n.reduce((s, x) => s + x, 0) / n.length;
        const v = n.reduce((s, x) => s + (x - mean) ** 2, 0) / (n.length - (pop ? 0 : 1));
        return name.startsWith('VAR') ? v : Math.sqrt(v);
      }
      case 'COUNTUNIQUE': {
        const seen = new Set();
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) if (x !== null && x !== '' && !isErr(x)) seen.add(typeof x === 'string' ? 's' + x.toLowerCase() : typeof x + x); }
        return seen.size;
      }
      // ---- logic and information
      case 'NA': return args.length ? arity() : E('#N/A', 'NA() marks a value as not available.');
      case 'IFNA': { if (!need(2, 2)) return arity(); const v = arg(0); return isErr(v) && v.code === '#N/A' ? arg(1) ?? 0 : v ?? 0; }
      case 'XOR': {
        if (!args.length) return arity();
        let k = 0;
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) { if (isErr(x)) return x; if (x === null || (v instanceof Range && typeof x === 'string')) continue; const b = toBool(x); if (isErr(b)) return b; if (b) k++; } }
        return k % 2 === 1;
      }
      case 'ISBLANK': { if (!need(1, 1)) return arity(); const v = arg(0); return v === null; }
      case 'ISNUMBER': { if (!need(1, 1)) return arity(); return typeof arg(0) === 'number'; }
      case 'ISTEXT': { if (!need(1, 1)) return arity(); return typeof arg(0) === 'string'; }
      case 'ISLOGICAL': { if (!need(1, 1)) return arity(); return typeof arg(0) === 'boolean'; }
      case 'ISERROR': { if (!need(1, 1)) return arity(); return isErr(arg(0)); }
      case 'ISNA': { if (!need(1, 1)) return arity(); const v = arg(0); return isErr(v) && v.code === '#N/A'; }
      case 'CHOOSE': {
        if (args.length < 2) return arity();
        const i = toNum(arg(0)); if (isErr(i)) return i;
        const k = Math.trunc(i);
        if (k < 1 || k >= args.length) return E('#VALUE!', 'CHOOSE asks for choice ' + k + ' of ' + (args.length - 1) + '.');
        return arg(k) ?? 0;
      }
      case 'SWITCH': {
        if (args.length < 3) return arity();
        const v = arg(0); if (isErr(v)) return v;
        let i = 1;
        for (; i + 1 < args.length; i += 2) { const c = arg(i); if (isErr(c)) return c; if (rank(c ?? 0) === rank(v ?? 0) && compare(c, v) === 0) return arg(i + 1) ?? 0; }
        return i < args.length ? arg(i) ?? 0 : E('#N/A', 'SWITCH found no case for "' + toStr(v) + '" and has no default.');
      }
      case 'ROW': case 'COLUMN': {
        if (!need(0, 1)) return arity();
        if (!args.length) return here ? (name === 'ROW' ? here.r : here.c) + 1 : 1;
        const node = args[0];
        if (node.k !== 'ref') return E('#VALUE!', name + ' needs a cell reference.');
        return name === 'ROW' ? (node.cols ? 1 : Math.min(node.a.r, (node.b ?? node.a).r) + 1) : Math.min(node.a.c, (node.b ?? node.a).c) + 1;
      }
      case 'ROWS': case 'COLUMNS': {
        if (!need(1, 1)) return arity();
        const v = rangeArg(args[0], tab);
        if (!(v instanceof Range)) return isErr(v) ? v : 1;
        return name === 'ROWS' ? v.rows.length : v.rows[0]?.length ?? 0;
      }
      // ---- lookup
      case 'XLOOKUP': {
        if (!need(3, 6)) return arity();
        const key = arg(0); if (isErr(key)) return key;
        const look = rangeArg(args[1], tab), ret = rangeArg(args[2], tab);
        if (!(look instanceof Range)) return isErr(look) ? look : E('#VALUE!', 'XLOOKUP needs a range to look in.');
        if (!(ret instanceof Range)) return isErr(ret) ? ret : E('#VALUE!', 'XLOOKUP needs a range to return from.');
        const vertical = look.rows.length > 1 || (look.rows[0]?.length ?? 0) === 1;
        const list = look.flat();
        const span = vertical ? ret.rows.length : ret.rows[0]?.length ?? 0;
        if (span !== list.length) return E('#VALUE!', 'XLOOKUP: the range to look in and the range to return from are not the same size.');
        const mode = args[4] ? toNum(arg(4)) : 0, dir = args[5] ? toNum(arg(5)) : 1;
        if (isErr(mode)) return mode;
        if (isErr(dir)) return dir;
        const order = list.map((_x, i) => i);
        if (dir < 0) order.reverse();
        let found = -1;
        const wild = mode === 2 && typeof key === 'string' ? criteria('=' + key) : null;
        for (const i of order) { const x = list[i]; if (x === null) continue; if (wild ? wild(x) : rank(x) === rank(key) && compare(x, key) === 0) { found = i; break; } }
        if (found < 0 && (mode === -1 || mode === 1)) {
          let best = -1;
          for (const i of order) { const x = list[i]; if (x === null || rank(x) !== rank(key)) continue; const c = compare(x, key); if (mode === -1 ? c < 0 && (best < 0 || compare(x, list[best]) > 0) : c > 0 && (best < 0 || compare(x, list[best]) < 0)) best = i; }
          found = best;
        }
        if (found < 0) return args[3] && args[3].k !== 'blank' ? arg(3) ?? 0 : E('#N/A', 'XLOOKUP did not find "' + toStr(key) + '".');
        return (vertical ? ret.rows[found][0] : ret.rows[0][found]) ?? 0;
      }
      case 'HLOOKUP': {
        if (!need(3, 4)) return arity();
        const key = arg(0); if (isErr(key)) return key;
        const table = evaluate(args[1], tab);
        if (!(table instanceof Range)) return isErr(table) ? table : E('#VALUE!', 'HLOOKUP needs a range.');
        const row = toNum(arg(2)); if (isErr(row)) return row;
        const k = Math.trunc(row);
        if (k < 1) return E('#VALUE!', 'HLOOKUP row index starts at 1.');
        if (k > table.rows.length) return E('#REF!', 'HLOOKUP asks for row ' + k + ' of a range ' + table.rows.length + ' rows tall.');
        const approx = args[3] ? toBool(arg(3)) : true; if (isErr(approx)) return approx;
        let found = -1;
        const top = table.rows[0] ?? [];
        for (let i = 0; i < top.length; i++) {
          const v = top[i];
          if (v === null) continue;
          if (!approx) { if (rank(v) === rank(key) && compare(v, key) === 0) { found = i; break; } continue; }
          if (rank(v) !== rank(key)) continue;
          if (compare(v, key) <= 0) found = i; else break;
        }
        if (found < 0) return E('#N/A', 'HLOOKUP did not find "' + toStr(key) + '" in the first row.');
        return table.rows[k - 1][found] ?? 0;
      }
      // ---- text
      case 'FIND': case 'SEARCH': {
        if (!need(2, 3)) return arity();
        const n = arg(0), hay = arg(1); if (isErr(n)) return n; if (isErr(hay)) return hay;
        const at = args[2] ? toNum(arg(2)) : 1; if (isErr(at)) return at;
        const a = toStr(hay), b = toStr(n);
        const i = name === 'FIND' ? a.indexOf(b, Math.max(0, at - 1)) : a.toLowerCase().indexOf(b.toLowerCase(), Math.max(0, at - 1));
        return i < 0 ? E('#VALUE!', name + ' did not find "' + b + '" in "' + a.slice(0, 40) + '".') : i + 1;
      }
      case 'SUBSTITUTE': {
        if (!need(3, 4)) return arity();
        const t = arg(0), o = arg(1), nw = arg(2); for (const v of [t, o, nw]) if (isErr(v)) return v;
        const s = toStr(t), from = toStr(o), to = toStr(nw);
        if (!from) return s;
        if (!args[3]) return s.split(from).join(to);
        const k = toNum(arg(3)); if (isErr(k)) return k;
        let idx = -1;
        for (let j = 0; j < Math.trunc(k); j++) { idx = s.indexOf(from, idx + 1); if (idx < 0) return s; }
        return s.slice(0, idx) + to + s.slice(idx + from.length);
      }
      case 'REPLACE': {
        if (!need(4, 4)) return arity();
        const t = arg(0), at = toNum(arg(1)), len = toNum(arg(2)), nw = arg(3);
        for (const v of [t, at, len, nw]) if (isErr(v)) return v;
        if (at < 1 || len < 0) return E('#VALUE!', 'REPLACE needs a start of 1 or more and a length of 0 or more.');
        const s = toStr(t);
        return s.slice(0, Math.trunc(at) - 1) + toStr(nw) + s.slice(Math.trunc(at) - 1 + Math.trunc(len));
      }
      case 'PROPER': { if (!need(1, 1)) return arity(); const v = arg(0); return isErr(v) ? v : toStr(v).toLowerCase().replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()); }
      case 'REPT': { if (!need(2, 2)) return arity(); const v = arg(0), k = toNum(arg(1)); if (isErr(v)) return v; if (isErr(k)) return k; if (k < 0) return E('#VALUE!', 'REPT needs a count of 0 or more.'); const s = toStr(v); return s.length * Math.trunc(k) > 32767 ? E('#VALUE!', 'REPT makes a text too long.') : s.repeat(Math.trunc(k)); }
      case 'EXACT': { if (!need(2, 2)) return arity(); const a = arg(0), b = arg(1); if (isErr(a)) return a; if (isErr(b)) return b; return toStr(a) === toStr(b); }
      case 'TEXTJOIN': {
        if (args.length < 3) return arity();
        const d = arg(0), skip = toBool(arg(1)); if (isErr(d)) return d; if (isErr(skip)) return skip;
        const parts = [];
        for (const a of args.slice(2)) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) { if (isErr(x)) return x; const t = toStr(x); if (skip && t === '') continue; parts.push(t); } }
        const out = parts.join(toStr(d));
        return out.length > 32767 ? E('#VALUE!', 'TEXTJOIN makes a text too long.') : out;
      }
      case 'VALUE': { if (!need(1, 1)) return arity(); const v = arg(0); if (isErr(v)) return v; if (typeof v === 'number') return v; const lit = literal(toStr(v).trim()); return typeof lit.v === 'number' ? lit.v : E('#VALUE!', 'VALUE cannot read "' + toStr(v).slice(0, 40) + '" as a number.'); }
      case 'TEXT': { if (!need(2, 2)) return arity(); const v = arg(0), p = arg(1); if (isErr(v)) return v; if (isErr(p)) return p; if (typeof v !== 'number') { const n = toNum(v); if (isErr(n)) return toStr(v); return formatPattern(n, toStr(p)).t; } return formatPattern(v, toStr(p)).t; }
      // ---- dates
      case 'DATE': {
        if (!need(3, 3)) return arity();
        const y = toNum(arg(0)), m = toNum(arg(1)), d = toNum(arg(2)); for (const v of [y, m, d]) if (isErr(v)) return v;
        const yy = Math.trunc(y) < 1900 && Math.trunc(y) >= 0 ? Math.trunc(y) + 1900 : Math.trunc(y);
        return Math.round((Date.UTC(yy, Math.trunc(m) - 1, Math.trunc(d)) - EPOCH) / 86400000);
      }
      case 'YEAR': case 'MONTH': case 'DAY': case 'WEEKDAY': {
        if (name === 'WEEKDAY' ? !need(1, 2) : !need(1, 1)) return arity();
        const n = toNum(arg(0)); if (isErr(n)) return n;
        const d = new Date(EPOCH + Math.floor(n) * 86400000);
        if (name === 'YEAR') return d.getUTCFullYear();
        if (name === 'MONTH') return d.getUTCMonth() + 1;
        if (name === 'DAY') return d.getUTCDate();
        const type = args[1] ? toNum(arg(1)) : 1; if (isErr(type)) return type;
        const w = d.getUTCDay();
        return type === 2 ? (w + 6) % 7 + 1 : type === 3 ? (w + 6) % 7 : w + 1;
      }
      case 'EDATE': case 'EOMONTH': {
        if (!need(2, 2)) return arity();
        const n = toNum(arg(0)), k = toNum(arg(1)); if (isErr(n)) return n; if (isErr(k)) return k;
        const d = new Date(EPOCH + Math.floor(n) * 86400000);
        const y = d.getUTCFullYear(), m = d.getUTCMonth() + Math.trunc(k);
        if (name === 'EOMONTH') return Math.round((Date.UTC(y, m + 1, 0) - EPOCH) / 86400000);
        const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        return Math.round((Date.UTC(y, m, Math.min(d.getUTCDate(), last)) - EPOCH) / 86400000);
      }
      case 'DAYS': { if (!need(2, 2)) return arity(); const a = toNum(arg(0)), b = toNum(arg(1)); if (isErr(a)) return a; if (isErr(b)) return b; return Math.floor(a) - Math.floor(b); }
      case 'DATEDIF': {
        if (!need(3, 3)) return arity();
        const a = toNum(arg(0)), b = toNum(arg(1)), u = arg(2); if (isErr(a)) return a; if (isErr(b)) return b; if (isErr(u)) return u;
        if (b < a) return E('#NUM!', 'DATEDIF needs the start date before the end date.');
        const d1 = new Date(EPOCH + Math.floor(a) * 86400000), d2 = new Date(EPOCH + Math.floor(b) * 86400000);
        let months = (d2.getUTCFullYear() - d1.getUTCFullYear()) * 12 + d2.getUTCMonth() - d1.getUTCMonth();
        if (d2.getUTCDate() < d1.getUTCDate()) months--;
        const unit = toStr(u).toUpperCase();
        if (unit === 'D') return Math.floor(b) - Math.floor(a);
        if (unit === 'M') return months;
        if (unit === 'Y') return Math.floor(months / 12);
        if (unit === 'YM') return months % 12;
        if (unit === 'MD') { const anchor = Date.UTC(d2.getUTCFullYear(), d2.getUTCMonth() - (d2.getUTCDate() < d1.getUTCDate() ? 1 : 0), d1.getUTCDate()); return Math.round((d2 - anchor) / 86400000); }
        if (unit === 'YD') { let anchor = Date.UTC(d2.getUTCFullYear(), d1.getUTCMonth(), d1.getUTCDate()); if (anchor > d2.getTime()) anchor = Date.UTC(d2.getUTCFullYear() - 1, d1.getUTCMonth(), d1.getUTCDate()); return Math.round((d2 - anchor) / 86400000); }
        return E('#NUM!', 'DATEDIF unit is "D", "M", "Y", "YM", "MD" or "YD".');
      }
      case 'NETWORKDAYS': {
        if (!need(2, 2)) return arity();
        let a = toNum(arg(0)), b = toNum(arg(1)); if (isErr(a)) return a; if (isErr(b)) return b;
        a = Math.floor(a); b = Math.floor(b);
        const sign = b < a ? -1 : 1; if (b < a) [a, b] = [b, a];
        if (b - a > 200000) return E('#NUM!', 'NETWORKDAYS: the dates are too far apart.');
        let k = 0;
        for (let n = a; n <= b; n++) { const w = new Date(EPOCH + n * 86400000).getUTCDay(); if (w !== 0 && w !== 6) k++; }
        return sign * k;
      }
      case 'NOW': { if (args.length) return arity(); const d = new Date(); return todaySerial() + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; }
      case 'DATEVALUE': { if (!need(1, 1)) return arity(); const v = arg(0); if (isErr(v)) return v; const lit = literal(toStr(v).trim()); return lit.hint === 'date' ? lit.v : E('#VALUE!', 'DATEVALUE reads dates written as YYYY-MM-DD, not "' + toStr(v).slice(0, 40) + '".'); }
      // ---- finance
      case 'PMT': case 'FV': case 'PV': {
        if (!need(3, 5)) return arity();
        const r = toNum(arg(0)), n = toNum(arg(1)), x = toNum(arg(2)), y = args[3] ? toNum(arg(3)) : 0, t = args[4] ? toNum(arg(4)) : 0;
        for (const v of [r, n, x, y, t]) if (isErr(v)) return v;
        const g = Math.pow(1 + r, n), w = t ? 1 : 0;
        let out;
        if (name === 'PMT') out = r === 0 ? -(x + y) / n : -(r * (x * g + y)) / ((1 + r * w) * (g - 1));
        else if (name === 'FV') out = r === 0 ? -(y + x * n) : -(y * g + x * (1 + r * w) * (g - 1) / r);
        else out = r === 0 ? -(y + x * n) : -(y + x * (1 + r * w) * (g - 1) / r) / g;
        return Number.isFinite(out) ? out : E('#NUM!', name + ' cannot be computed with these values (a period count of 0?).');
      }
      case 'NPV': {
        if (args.length < 2) return arity();
        const r = toNum(arg(0)); if (isErr(r)) return r;
        const n = numbers(args.slice(1), tab); if (isErr(n)) return n;
        return n.reduce((s, x, i) => s + x / Math.pow(1 + r, i + 1), 0);
      }
      case 'IRR': {
        if (!need(1, 2)) return arity();
        const n = numbers([args[0]], tab); if (isErr(n)) return n;
        if (!n.some((x) => x > 0) || !n.some((x) => x < 0)) return E('#NUM!', 'IRR needs at least one negative and one positive cash flow.');
        let r = args[1] ? toNum(arg(1)) : 0.1; if (isErr(r)) return r;
        for (let k = 0; k < 100; k++) {
          let f = 0, df = 0;
          n.forEach((x, i) => { f += x / Math.pow(1 + r, i); df -= i * x / Math.pow(1 + r, i + 1); });
          if (!df) break;
          const next = r - f / df;
          if (!Number.isFinite(next)) break;
          if (Math.abs(next - r) < 1e-10) return next;
          r = next;
        }
        return E('#NUM!', 'IRR did not settle on a rate: try a guess as the second argument.');
      }
      case 'VLOOKUP': {
        if (!need(3, 4)) return arity();
        const key = arg(0);
        if (isErr(key)) return key;
        const table = evaluate(args[1], tab);
        if (!(table instanceof Range)) return isErr(table) ? table : E('#VALUE!');
        const col = toNum(arg(2));
        if (isErr(col)) return col;
        const k = Math.trunc(col);
        if (k < 1) return E('#VALUE!');
        if (k > (table.rows[0]?.length ?? 0)) return E('#REF!', 'VLOOKUP asks for column ' + k + ' of a range ' + (table.rows[0]?.length ?? 0) + ' columns wide.');
        const approx = args[3] ? toBool(arg(3)) : true;
        if (isErr(approx)) return approx;
        let found = -1;
        for (let i = 0; i < table.rows.length; i++) {
          const v = table.rows[i][0];
          if (v === null) continue;
          if (!approx) { if (rank(v) === rank(key) && compare(v, key) === 0) { found = i; break; } continue; }
          if (rank(v) !== rank(key)) continue;
          if (compare(v, key) <= 0) found = i; else break;
        }
        if (found < 0) return E('#N/A', 'VLOOKUP did not find "' + toStr(key) + '" in the first column' + (approx ? ' (with TRUE or no 4th argument it looks in a sorted list for the largest value up to it: pass FALSE for an exact match)' : '') + '.');
        return table.rows[found][k - 1] ?? 0;
      }
      default: return E('#NAME?');
    }
  }

  // Every cell; a chain deeper than the stack allows is computed from its far end first.
  const result = {};
  for (const tab of sheet.tabs) {
    const values = {};
    for (const key of Object.keys(tab.cells)) {
      const at = parseAddr(key);
      if (!at || (!tab.cells[key].v && tab.cells[key].ty !== 'checkbox')) continue;
      const pending = [{tab, c: at.c, r: at.r}];
      let rounds = 0;
      while (pending.length) {
        const job = pending.at(-1);
        visiting = new Set(); depth = 0;
        try { cellValue(job.tab, job.c, job.r); pending.pop(); } catch (e) {
          if (!(e instanceof Deep) || ++rounds > 400) { cache.set(job.tab.id + '!' + job.c + ',' + job.r, E(e instanceof Deep ? '#CYCLE!' : '#ERROR!')); pending.pop(); continue; }
          pending.push(e.key);
        }
      }
      values[key] = cache.get(tab.id + '!' + at.c + ',' + at.r) ?? null;
    }
    result[tab.id] = values;
  }
  const hinted = {};
  for (const [key, h] of hints) {
    const [tabId, rc] = key.split('!');
    const [c, r] = rc.split(',').map(Number);
    (hinted[tabId] ??= {})[addr(c, r)] = h;
  }
  // A formula of no cell (a conditional format's), computed as if it sat at (c, r) of the tab.
  const evalAt = (tab, raw, c, r) => {
    let tree = asts.get(raw);
    if (!tree) { try { tree = parseFormula(String(raw).replace(/^=/, '')); } catch (e) { tree = {k: 'err', v: isErr(e) ? e.code : '#ERROR!'}; } asts.set(raw, tree); }
    visiting = new Set(); depth = 0; here = {tab, c, r};
    try { return scalar(evaluate(tree, tab)); } catch { return E('#ERROR!'); } finally { here = null; }
  };
  return {values: result, hints: hinted, evalAt};
}

// -------------------------------------------------------------------- display

function grouped(n, decimals) {
  const fixed = round(Math.abs(n), decimals).toFixed(decimals);
  const [int, frac] = fixed.split('.');
  return (n < 0 && Number(fixed) !== 0 ? '-' : '') + int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? '.' + frac : '');
}
const PATTERN_COLORS = {red: '#c0392b', green: '#1e8449', blue: '#2a62d1', black: '#1f1f1f', white: '#ffffff', magenta: '#c2417a', yellow: '#b7950b', cyan: '#16a085'};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** A pattern's sections (positive;negative;zero;text), split on ; outside quotes. */
function patternSections(p) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '\\' && !q) { cur += ch + (p[i + 1] ?? ''); i++; continue; }
    if (ch === '"') q = !q;
    if (ch === ';' && !q) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
/** A section as tokens: {lit} literal text, {num} a run of digit placeholders, {dt} a date or time part. */
function patternTokens(sec) {
  const toks = [];
  const lit = (t) => { if (toks.at(-1)?.lit !== undefined) toks.at(-1).lit += t; else toks.push({lit: t}); };
  const unquoted = sec.replace(/"[^"]*"/g, '').replace(/\\./g, '');
  const isDate = /[yYdDhHsS]|[mM]/.test(unquoted) && !/[0#?]/.test(unquoted.replace(/\.0+/g, ''));
  let i = 0;
  while (i < sec.length) {
    const ch = sec[i];
    const rest = sec.slice(i);
    if (ch === '"') { let j = sec.indexOf('"', i + 1); if (j < 0) j = sec.length; lit(sec.slice(i + 1, j)); i = j + 1; continue; }
    if (ch === '\\') { lit(sec[i + 1] ?? ''); i += 2; continue; }
    if (ch === '_') { lit(' '); i += 2; continue; }
    if (ch === '*') { i += 2; continue; }
    let m;
    if (isDate) {
      if ((m = /^(?:AM\/PM|A\/P)/i.exec(rest))) { toks.push({dt: 'ampm'}); i += m[0].length; continue; }
      if ((m = /^(?:y+|m+|d+|h+|s+)/i.exec(rest))) { toks.push({dt: m[0].toLowerCase()}); i += m[0].length; continue; }
      if ((m = /^\.0+/.exec(rest)) && toks.at(-1)?.dt?.[0] === 's') { toks.push({dt: m[0]}); i += m[0].length; continue; }
      lit(ch); i++; continue;
    }
    if ((m = /^(?:[0#?]|\.[0#?]|,[0#?])[0#?,.]*(?:[eE][+-][0#]+)?,*/.exec(rest)) && !toks.some((t) => t.num)) { toks.push({num: m[0]}); i += m[0].length; continue; }
    lit(ch); i++;
  }
  // m right after h, or right before s, is minutes.
  toks.forEach((t, k) => {
    if (!t.dt || t.dt[0] !== 'm' || t.dt.length > 2) return;
    const prev = toks.slice(0, k).reverse().find((x) => x.dt), next = toks.slice(k + 1).find((x) => x.dt);
    if (prev?.dt[0] === 'h' || next?.dt[0] === 's') t.dt = t.dt === 'mm' ? 'MM' : 'M';
  });
  return toks;
}
function formatDigits(v, run) {
  const scale = /,+$/.exec(run)?.[0].length ?? 0;
  const core = run.slice(0, run.length - scale);
  const sci = /[eE]([+-])([0#]+)$/.exec(core);
  const body = sci ? core.slice(0, sci.index) : core;
  const dot = body.indexOf('.');
  const intPat = (dot < 0 ? body : body.slice(0, dot));
  const fracPat = dot < 0 ? '' : body.slice(dot + 1).replace(/[^0#?]/g, '');
  const group = intPat.includes(',');
  const minInt = (intPat.match(/0/g) ?? []).length;
  const fracMax = fracPat.length, fracMin = (fracPat.match(/0/g) ?? []).length;
  let x = v / Math.pow(1000, scale);
  let exp = '';
  if (sci) {
    const e = x === 0 ? 0 : Math.floor(Math.log10(x));
    x = x / Math.pow(10, e);
    if (round(x, fracMax) >= 10) { x /= 10; exp = e + 1; } else exp = e;
    exp = 'E' + (exp < 0 ? '-' : sci[1] === '+' ? '+' : '') + String(Math.abs(exp)).padStart(sci[2].length, '0');
  }
  let s = round(x, fracMax).toFixed(fracMax);
  let [i, f = ''] = s.split('.');
  while (f.length > fracMin && f.endsWith('0')) f = f.slice(0, -1);
  if (i === '0' && minInt === 0) i = '';
  i = i.padStart(minInt, '0');
  if (group) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return i + (f || (dot >= 0 && fracMin) ? '.' + f : '') + exp;
}
function formatDate(v, toks) {
  const ms = EPOCH + Math.round(v * 86400000);
  const d = new Date(ms);
  const Y = d.getUTCFullYear(), Mo = d.getUTCMonth(), D = d.getUTCDate(), W = d.getUTCDay();
  const ampm = toks.some((t) => t.dt === 'ampm');
  let H = d.getUTCHours();
  const pad = (n, k = 2) => String(n).padStart(k, '0');
  return toks.map((t) => {
    if (t.lit !== undefined) return t.lit;
    const k = t.dt;
    if (k[0] === 'y') return k.length <= 2 ? pad(Y % 100) : String(Y);
    if (k === 'm') return String(Mo + 1);
    if (k === 'mm') return pad(Mo + 1);
    if (k === 'mmm') return MONTHS[Mo].slice(0, 3);
    if (k.startsWith('mmmm')) return k.length === 5 ? MONTHS[Mo][0] : MONTHS[Mo];
    if (k === 'd') return String(D);
    if (k === 'dd') return pad(D);
    if (k === 'ddd') return DAYS[W].slice(0, 3);
    if (k.startsWith('dddd')) return DAYS[W];
    if (k[0] === 'h') { const h = ampm ? (H % 12 || 12) : H; return k.length > 1 ? pad(h) : String(h); }
    if (k === 'M') return String(d.getUTCMinutes());
    if (k === 'MM') return pad(d.getUTCMinutes());
    if (k[0] === 's') return k.length > 1 ? pad(d.getUTCSeconds()) : String(d.getUTCSeconds());
    if (k[0] === '.') return String(d.getUTCMilliseconds()).padStart(3, '0').slice(0, k.length - 1).replace(/^/, '.');
    if (k === 'ampm') return H < 12 ? 'AM' : 'PM';
    return '';
  }).join('');
}
/**
 * A number shown by a spreadsheet number pattern, as Excel and Google Sheets write them:
 * 0, 0.00, #,##0, 0%, 0.0E+00, "text", \x, sections pos;neg;zero, [Red] colours, a trailing ,
 * that divides by 1000, and dates and times (yyyy, mmm, d, dddd, hh:mm:ss, AM/PM).
 * -> {t, c?} (c: the colour of a [Colour] tag).
 */
export function formatPattern(value, pattern) {
  const secs = patternSections(String(pattern ?? '').slice(0, 120));
  let sec = secs[0], own = false;
  if (value < 0 && secs.length >= 2 && secs[1] !== '') { sec = secs[1]; own = true; }
  else if (value === 0 && secs.length >= 3 && secs[2] !== '') sec = secs[2];
  let color;
  sec = sec.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, (_m, sym) => '"' + sym + '"')
    .replace(/\[([A-Za-z]+)\]/g, (m, name) => { const c = PATTERN_COLORS[name.toLowerCase()]; if (c) { color = c; return ''; } return /^h+$|^m+$|^s+$/i.test(name) ? name : ''; });
  const toks = patternTokens(sec);
  if (toks.some((t) => t.dt)) return {t: Number.isFinite(value) && Math.abs(value) < 3e6 ? formatDate(value, toks) : generalNumber(value), ...(color ? {c: color} : {})};
  const pct = toks.some((t) => t.lit?.includes('%'));
  let v = Math.abs(value) * (pct ? Math.pow(100, toks.reduce((n, t) => n + (t.lit?.split('%').length - 1 || 0), 0)) : 1);
  const num = toks.find((t) => t.num);
  let text = toks.map((t) => t.lit ?? (t.num ? formatDigits(v, t.num) : '')).join('');
  if (!num) text = toks.map((t) => t.lit ?? '').join('');
  const zero = !num || !/[1-9]/.test(formatDigits(v, num.num));
  if (value < 0 && !own && !zero) text = '-' + text;
  return {t: text, ...(color ? {c: color} : {})};
}
/** The Excel number format code of a cell's style (for .xlsx files). */
export function excelFormat(style = {}, hint = null) {
  const n = style.n ?? (style.ty === 'date' ? 'date' : null) ?? hint?.hint ?? null;
  const d = style.d;
  const dec = (k) => k ? '.' + '0'.repeat(k) : '';
  if (n === 'custom' && style.p) return style.p;
  if (n === 'number') return '#,##0' + dec(d ?? 2);
  if (n === 'percent') return '0' + dec(d ?? (style.n ? 2 : 0)) + '%';
  if (n === 'currency') { const cur = (style.cur ?? hint?.cur ?? '$').replace(/"/g, ''); return '"' + cur + '"#,##0' + dec(d ?? 2) + ';-"' + cur + '"#,##0' + dec(d ?? 2); }
  if (n === 'date') return 'yyyy-mm-dd';
  if (n === 'text') return '@';
  if (d !== undefined) return '0' + dec(d);
  return null;
}
/** A value as the cell shows it, with its style and its hint: the text, and its kind (n, s, b, e). */
export function display(value, style = {}, hint = null) {
  if (isErr(value)) return {t: value.code, k: 'e'};
  if (style.n === 'custom' && style.p && typeof value === 'number') { const f = formatPattern(value, style.p); return {t: f.t, k: 'n', ...(f.c ? {c: f.c} : {})}; }
  if (value === null || value === undefined) return {t: '', k: 's'};
  if (typeof value === 'boolean') return {t: value ? 'TRUE' : 'FALSE', k: 'b'};
  if (typeof value === 'string') return {t: value, k: 's'};
  if (style.n === 'text') return {t: generalNumber(value), k: 's'};
  const n = style.n ?? (style.ty === 'date' ? 'date' : null) ?? hint?.hint ?? 'general';
  const d = style.d;
  if (n === 'number') return {t: grouped(value, d ?? 2), k: 'n'};
  if (n === 'percent') return {t: grouped(value * 100, d ?? (style.n ? 2 : Math.max(0, (String(round(value * 100, 6)).split('.')[1] ?? '').length))) + '%', k: 'n'};
  if (n === 'currency') { const cur = style.cur ?? hint?.cur ?? '$'; const s = grouped(Math.abs(value), d ?? 2); return {t: (value < 0 && s !== grouped(0, d ?? 2) ? '-' : '') + cur + s, k: 'n'}; }
  if (n === 'date') return Number.isFinite(value) && Math.abs(value) < 3e6 ? {t: serialDate(value), k: 'n'} : {t: generalNumber(value), k: 'n'};
  return {t: d !== undefined ? grouped(value, d).replace(/,/g, '') : generalNumber(value), k: 'n'};
}
/** Why a cell shows an error, in a sentence: where it began and what went wrong. */
export function errorWhy(sheet, tab, key, value) {
  const why = value.why || ERROR_HELP[value.code] || '';
  if (!value.at || (value.at.tab === tab.id && value.at.cell === key)) return {why};
  const from = sheet.tabs.find((t) => t.id === value.at.tab);
  const where = (from && from !== tab ? quoteName(from.name) : '') + value.at.cell;
  return {why: 'It reads ' + where + ', which shows ' + value.code + '. ' + why, src: where};
}
const interpolate = (a, b, t) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
/**
 * The conditional formats of a tab, applied: {A1: {f, c, b, i, s}} for each cell a rule matches.
 * Rules go in order; the first that matches a cell gives its look (a colour scale only fills).
 */
export function ruleLooks(sheet, tab, computed) {
  const out = {};
  const vals = computed.values[tab.id] ?? {};
  for (const rule of tab.cf ?? []) {
    const range = parseRange(rule.range);
    if (!range || (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > 50000) continue;
    const cells = [];
    for (let r = range.r1; r <= Math.min(range.r2, tab.rows - 1); r++) for (let c = range.c1; c <= Math.min(range.c2, tab.cols - 1); c++) cells.push({c, r, key: addr(c, r), v: vals[addr(c, r)] ?? null});
    const nums = cells.map((x) => x.v).filter((v) => typeof v === 'number');
    const operand = (raw, x) => {
      if (raw[0] === '=') return computed.evalAt(tab, offsetFormula(raw, x.c - range.c1, x.r - range.r1), x.c, x.r);
      return literal(raw).v;
    };
    let test;
    if (rule.type === 'scale') {
      if (!nums.length) continue;
      const lo = Math.min(...nums), hi = Math.max(...nums), [c1, c2, c3] = rule.colors;
      for (const x of cells) {
        if (typeof x.v !== 'number' || out[x.key]) continue;
        const t = hi === lo ? 1 : (x.v - lo) / (hi - lo);
        out[x.key] = {f: c3 ? (t < 0.5 ? interpolate(c1, c2, t * 2) : interpolate(c2, c3, (t - 0.5) * 2)) : interpolate(c1, c2, t)};
      }
      continue;
    }
    if (rule.type === 'top' || rule.type === 'bottom') {
      const sorted = [...nums].sort((a, b) => rule.type === 'top' ? b - a : a - b);
      const edge = sorted[Math.min(sorted.length, rule.count) - 1];
      test = (x) => typeof x.v === 'number' && (rule.type === 'top' ? x.v >= edge : x.v <= edge);
    } else if (rule.type === 'duplicate') {
      const seen = new Map();
      for (const x of cells) if (x.v !== null && x.v !== '' && !isErr(x.v)) { const k = typeof x.v === 'string' ? 's' + x.v.toLowerCase() : typeof x.v + x.v; seen.set(k, (seen.get(k) ?? 0) + 1); }
      test = (x) => x.v !== null && x.v !== '' && !isErr(x.v) && seen.get(typeof x.v === 'string' ? 's' + x.v.toLowerCase() : typeof x.v + x.v) > 1;
    } else if (rule.type === 'empty') test = (x) => x.v === null || x.v === '';
    else if (rule.type === 'not_empty') test = (x) => x.v !== null && x.v !== '';
    else if (rule.type === 'error') test = (x) => isErr(x.v);
    else if (rule.type === 'formula') test = (x) => { const v = operand(rule.formula, x); return !isErr(v) && toBool(v) === true; };
    else if (rule.type === 'contains' || rule.type === 'not_contains') {
      test = (x) => { const v = operand(rule.value, x); const has = x.v !== null && !isErr(x.v) && toStr(x.v).toLowerCase().includes(toStr(v).toLowerCase()); return rule.type === 'contains' ? has : !has && x.v !== null; };
    } else {
      test = (x) => {
        if (x.v === null || x.v === '' || isErr(x.v)) return false;
        const a = operand(rule.value, x);
        if (isErr(a)) return false;
        if (rule.type === 'between' || rule.type === 'not_between') {
          const b = operand(rule.value2, x);
          if (isErr(b)) return false;
          const lo = compare(a, b) <= 0 ? a : b, hi = lo === a ? b : a;
          const inside = rank(x.v) === rank(lo) && compare(x.v, lo) >= 0 && compare(x.v, hi) <= 0;
          return rule.type === 'between' ? inside : !inside;
        }
        if (rank(x.v) !== rank(a ?? 0)) return rule.type === 'ne';
        const c = compare(x.v, a);
        return rule.type === 'gt' ? c > 0 : rule.type === 'gte' ? c >= 0 : rule.type === 'lt' ? c < 0 : rule.type === 'lte' ? c <= 0 : rule.type === 'eq' ? c === 0 : c !== 0;
      };
    }
    for (const x of cells) if (!out[x.key] && test(x)) out[x.key] = rule.s;
  }
  return out;
}
/**
 * What clients draw: {tabId: {A1: {t, k, why?, src?, c?, x?}}} for every cell with a value: the
 * text, its kind (n number, s text, b boolean, e error), why an error (and the cell it began in),
 * the colour of a [Red] pattern, and x the look of a conditional format.
 */
export function computedView(sheet, computed = computeSheet(sheet)) {
  const {values, hints} = computed;
  const out = {};
  for (const tab of sheet.tabs) {
    const row = {};
    for (const [key, v] of Object.entries(values[tab.id] ?? {})) {
      row[key] = display(v, tab.cells[key] ?? {}, hints[tab.id]?.[key]);
      if (isErr(v)) Object.assign(row[key], errorWhy(sheet, tab, key, v));
    }
    if (tab.cf?.length) for (const [key, look] of Object.entries(ruleLooks(sheet, tab, computed))) row[key] = {...(row[key] ?? {t: '', k: 's'}), x: look};
    out[tab.id] = row;
  }
  return out;
}

// ----------------------------------------------------------- structure changes

const quoteName = (name) => /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^(?:TRUE|FALSE)$/i.test(name) ? name + '!' : "'" + name.replace(/'/g, "''") + "'!";
const partText = (p, cols) => (p.ac ? '$' : '') + colName(p.c) + (cols ? '' : (p.ar ? '$' : '') + (p.r + 1));

/** Every formula of the sheet with its references rewritten by fn(ref, ownTab) -> text | null (unchanged). */
function rewriteFormulas(sheet, fn) {
  for (const tab of sheet.tabs) {
    for (const [key, cell] of Object.entries(tab.cells)) {
      if (!cell.v || cell.v[0] !== '=') continue;
      let toks;
      try { toks = tokenize(cell.v.slice(1)); } catch { continue; }
      let out = '', at = 0, changed = false;
      for (const tk of toks) {
        if (tk.t !== 'ref') continue;
        const text = fn(tk, tab);
        if (text === null || text === undefined) continue;
        out += cell.v.slice(1).slice(at, tk.s) + text; at = tk.e; changed = true;
      }
      if (changed) tab.cells[key] = {...cell, v: ('=' + out + cell.v.slice(1).slice(at)).slice(0, MAX_INPUT)};
    }
  }
}
/**
 * A formula moved by dc columns and dr rows, as copy and paste moves it: its relative references
 * follow ($ parts stay), and one pushed off the sheet becomes #REF!.
 */
export function offsetFormula(raw, dc, dr) {
  if (typeof raw !== 'string' || raw[0] !== '=' || (!dc && !dr)) return raw;
  let toks;
  try { toks = tokenize(raw.slice(1)); } catch { return raw; }
  const src = raw.slice(1);
  let out = '', at = 0;
  for (const tk of toks) {
    if (tk.t !== 'ref') continue;
    const move = (p) => ({...p, c: p.ac ? p.c : p.c + dc, r: tk.cols || p.ar ? p.r : p.r + dr});
    const a = move(tk.a), b = tk.b ? move(tk.b) : null;
    const off = [a, b].some((p) => p && (p.c < 0 || p.c >= MAX_COLS || (!tk.cols && (p.r < 0 || p.r >= MAX_ROWS))));
    out += src.slice(at, tk.s) + (off ? '#REF!' : tk.prefix + partText(a, tk.cols) + (b ? ':' + partText(b, tk.cols) : ''));
    at = tk.e;
  }
  return ('=' + out + src.slice(at)).slice(0, MAX_INPUT);
}
const pointsAt = (tk, own, target) => (tk.sheet === null ? own : null) === target || (tk.sheet !== null && tk.sheet.toLowerCase() === target.name.toLowerCase());

/**
 * Rows or columns inserted (count > 0) or deleted (count < 0) at index `at` (0-based) of a tab:
 * the cells move, and every reference to them in the sheet follows (a deleted cell becomes #REF!).
 */
export function shiftTab(sheet, tab, axis, at, count) {
  if (!count) return;
  const key = axis === 'row' ? 'r' : 'c';
  const n = Math.abs(count);
  const limit = axis === 'row' ? MAX_ROWS : MAX_COLS;
  const move = (i) => count > 0 ? (i >= at ? i + n : i) : (i >= at + n ? i - n : i >= at ? null : i);
  rewriteFormulas(sheet, (tk, own) => {
    if (!pointsAt(tk, own, tab)) return null;
    if (tk.cols && axis === 'row') return null;
    const a = {...tk.a}, b = tk.b ? {...tk.b} : null;
    if (!b) {
      const v = move(a[key]);
      if (v === null || v >= limit) return '#REF!';
      if (v === a[key]) return null;
      a[key] = v;
      return tk.prefix + partText(a, false);
    }
    const lo = Math.min(a[key], b[key]), hi = Math.max(a[key], b[key]);
    let nlo = move(lo), nhi = move(hi);
    if (count < 0) {
      if (nlo === null) nlo = at;
      if (nhi === null) nhi = at - 1;
      if (nlo > nhi) return '#REF!';
    } else if (nhi >= limit) nhi = limit - 1;
    if (nlo === lo && nhi === hi) return null;
    if (a[key] <= b[key]) { a[key] = nlo; b[key] = nhi; } else { b[key] = nlo; a[key] = nhi; }
    return tk.prefix + partText(a, tk.cols) + ':' + partText(b, tk.cols);
  });
  const cells = {};
  for (const [k, cell] of Object.entries(tab.cells)) {
    const p = parseAddr(k);
    const v = move(p[key]);
    if (v === null || v >= limit) continue;
    p[key] = v;
    cells[addr(p.c, p.r)] = cell;
  }
  tab.cells = cells;
  // Charts follow their data: the range grows, shrinks or moves like a formula's range, and a
  // chart whose whole range was deleted goes with it; the anchor cell moves with its cell.
  const shiftRange = (text) => {
    const [s1, s2 = s1] = String(text ?? '').split(':');
    const p1 = parseAddr(s1), p2 = parseAddr(s2);
    if (!p1 || !p2) return text;
    const lo = Math.min(p1[key], p2[key]), hi = Math.max(p1[key], p2[key]);
    let nlo = move(lo), nhi = move(hi);
    if (count < 0) {
      if (nlo === null) nlo = at;
      if (nhi === null) nhi = at - 1;
      if (nlo > nhi) return null;
    } else if (nhi >= limit) nhi = limit - 1;
    const a = {...p1, [key]: nlo}, b = {...p2, [key]: nhi};
    return addr(Math.min(a.c, b.c), Math.min(a.r, b.r)) + ':' + addr(Math.max(a.c, b.c), Math.max(a.r, b.r));
  };
  if (Array.isArray(tab.charts)) {
    tab.charts = tab.charts.flatMap((ch) => {
      const range = shiftRange(ch.range);
      if (range === null) return [];
      const next = {...ch, range};
      const pa = parseAddr(String(ch.at ?? ''));
      if (pa) { const v = move(pa[key]); pa[key] = v === null ? at : Math.min(v, limit - 1); next.at = addr(pa.c, pa.r); }
      return [next];
    });
  }
  // Conditional formats follow their cells the same way; a rule whose cells were all deleted goes.
  // A rule's formula is written for the range's first cell: its relative references move with it
  // (its absolute ones stay, so a fixed threshold cell on a moved row is not followed).
  if (Array.isArray(tab.cf)) {
    tab.cf = tab.cf.flatMap((rule) => {
      const range = shiftRange(rule.range);
      if (range === null) return [];
      const next = {...rule, range};
      const p = parseAddr(rule.range.split(':')[0]), q = parseAddr(range.split(':')[0]);
      if (rule.formula && p && q && (p.c !== q.c || p.r !== q.r)) next.formula = offsetFormula(rule.formula, q.c - p.c, q.r - p.r);
      return [next];
    });
    if (!tab.cf.length) delete tab.cf;
  }
  if (axis === 'col') {
    const widths = {};
    for (const [k, w] of Object.entries(tab.widths)) { const v = move(colIndex(k)); if (v !== null && v < MAX_COLS) widths[colName(v)] = w; }
    tab.widths = widths;
    tab.cols = Math.max(1, Math.min(MAX_COLS, tab.cols + count));
  } else tab.rows = Math.max(1, Math.min(MAX_ROWS, tab.rows + count));
}

/** A tab renamed: references to it by name follow. */
export function renameTab(sheet, tab, name) {
  const next = uniqueName(sheet, name, tab);
  if (next === tab.name) return;
  const old = {name: tab.name};
  rewriteFormulas(sheet, (tk) => tk.sheet !== null && tk.sheet.toLowerCase() === old.name.toLowerCase() ? quoteName(next) + partText(tk.a, tk.cols) + (tk.b ? ':' + partText(tk.b, tk.cols) : '') : null);
  tab.name = next;
}

const countCells = (sheet) => sheet.tabs.reduce((n, t) => n + Object.keys(t.cells).length, 0);
function guard(sheet) {
  if (!sheet.tabs.length) sheet.tabs.push(cleanTab({name: 'Sheet1'}));
  if (sheet.tabs.length > MAX_TABS) throw bad('A sheet holds at most ' + MAX_TABS + ' tabs.');
  if (countCells(sheet) > MAX_CELLS) throw bad('A sheet holds at most ' + MAX_CELLS + ' cells.');
  return sheet;
}
/** Sets one cell's raw input, keeping its style; grows the tab's extent. */
function setCell(tab, c, r, value) {
  const key = addr(c, r);
  const v = rawOf(value);
  const cell = {...(tab.cells[key] ?? {})};
  if (v) cell.v = v; else delete cell.v;
  if (Object.keys(cell).length) tab.cells[key] = cell; else delete tab.cells[key];
  if (v) { tab.rows = Math.max(tab.rows, r + 1); tab.cols = Math.max(tab.cols, c + 1); }
}
function writeRows(tab, c0, r0, rows) {
  if (!Array.isArray(rows)) throw bad('rows is a list of rows, each a list of values.');
  if (rows.length > MAX_ROWS) throw bad('Too many rows.');
  rows.forEach((row, i) => {
    if (!Array.isArray(row)) throw bad('Each row is a list of values.');
    row.slice(0, MAX_COLS).forEach((value, j) => {
      if (r0 + i >= MAX_ROWS || c0 + j >= MAX_COLS) throw bad('That goes past the last row or column (' + addr(MAX_COLS - 1, MAX_ROWS - 1) + ').');
      setCell(tab, c0 + j, r0 + i, value);
    });
  });
}
/** A style change (null or false removes a prop) applied to every cell of a range. */
function styleRange(tab, range, change) {
  if ((range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > MAX_CELLS) throw bad('That range is too big.');
  for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) {
    const key = addr(c, r);
    const cur = {...(tab.cells[key] ?? {})};
    for (const k of STYLE_KEYS) if (k in change) { if (change[k] === null || change[k] === false || change[k] === undefined) delete cur[k]; else cur[k] = change[k]; }
    const v = cur.v;
    const out = {...(v ? {v} : {}), ...cleanStyle(cur)};
    if (Object.keys(out).length) tab.cells[key] = out; else delete tab.cells[key];
  }
  tab.rows = Math.max(tab.rows, range.r2 + 1); tab.cols = Math.max(tab.cols, range.c2 + 1);
}
function clearRange(tab, range, what = 'all') {
  for (const key of Object.keys(tab.cells)) {
    const p = parseAddr(key);
    if (p.c < range.c1 || p.c > range.c2 || p.r < range.r1 || p.r > range.r2) continue;
    if (what === 'values') { const {v: _v, ...rest} = tab.cells[key]; if (Object.keys(rest).length) tab.cells[key] = rest; else delete tab.cells[key]; } else delete tab.cells[key];
  }
}
const rowIndex = (v, what) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 1 || n > MAX_ROWS) throw bad(what + ' is a row number from 1 to ' + MAX_ROWS + '.'); return n - 1; };
const colAt = (v, what) => {
  if (typeof v === 'string' && /^[A-Za-z]{1,3}$/.test(v.trim())) { const c = colIndex(v.trim()); if (c >= 0 && c < MAX_COLS) return c; }
  const n = Math.round(Number(v));
  if (Number.isFinite(n) && n >= 1 && n <= MAX_COLS) return n - 1;
  throw bad(what + ' is a column letter (A, B, ...) or number from 1.');
};
const countOf = (v) => clampInt(v ?? 1, 1, 1000, 1);
function insertTab(sheet, name, after, id) {
  if (sheet.tabs.length >= MAX_TABS) throw bad('A sheet holds at most ' + MAX_TABS + ' tabs.');
  const tab = cleanTab({name: 'x'}, id && /^[A-Za-z0-9_-]{1,24}$/.test(id) && !sheet.tabs.some((t) => t.id === id) ? id : undefined);
  tab.name = uniqueName(sheet, name);
  const at = after ? sheet.tabs.indexOf(findTab(sheet, after)) : sheet.tabs.length - 1;
  sheet.tabs.splice(at < 0 ? sheet.tabs.length : at + 1, 0, tab);
  return tab;
}
function dropTab(sheet, tab) {
  if (sheet.tabs.length === 1) throw bad('A sheet keeps at least one tab.');
  sheet.tabs.splice(sheet.tabs.indexOf(tab), 1);
}

/** Borders on a range: all (every side of every cell), outer (the range's edge), bottom (its last row), none. */
function setBorders(tab, range, mode) {
  if ((range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > MAX_CELLS) throw bad('That range is too big.');
  for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) {
    const key = addr(c, r);
    const cur = {...(tab.cells[key] ?? {})};
    let sides = mode === 'none' ? '' : mode === 'all' ? 'trbl' : cur.bd ?? '';
    if (mode === 'outer') sides += (r === range.r1 ? 't' : '') + (c === range.c2 ? 'r' : '') + (r === range.r2 ? 'b' : '') + (c === range.c1 ? 'l' : '');
    if (mode === 'bottom' && r === range.r2) sides += 'b';
    const bd = cleanBorders(sides);
    if (bd) cur.bd = bd; else delete cur.bd;
    if (Object.keys(cur).length) tab.cells[key] = cur; else delete tab.cells[key];
  }
  tab.rows = Math.max(tab.rows, range.r2 + 1); tab.cols = Math.max(tab.cols, range.c2 + 1);
}
/** A chart added to a tab: {range, type, title, at, w, h, id?}. */
function addChart(tab, input) {
  if ((tab.charts ?? []).length >= MAX_CHARTS) throw bad('A tab holds at most ' + MAX_CHARTS + ' charts.');
  const chart = cleanChart(input);
  if (!chart) throw bad('A chart needs a range, as A1:B6.');
  if ((tab.charts ?? []).some((c) => c.id === chart.id)) chart.id = chartId();
  tab.charts = [...(tab.charts ?? []), chart];
  return chart;
}
function updateChart(tab, id, change) {
  const i = (tab.charts ?? []).findIndex((c) => c.id === id);
  if (i < 0) return null;
  const next = cleanChart({...tab.charts[i], ...Object.fromEntries(['range', 'type', 'title', 'at', 'w', 'h'].filter((k) => change[k] !== undefined).map((k) => [k, change[k]])), id});
  if (next) tab.charts[i] = next;
  return next;
}

/**
 * The rows of a range sorted by its columns (by: [{col: 'B' or index, desc}]); header keeps the
 * first row in place. Whole cells move (values and looks) inside the range's columns, and a moved
 * formula's relative references follow it, as in a spreadsheet. Empty keys go last.
 */
export function sortRange(sheet, tab, range, by, header = false) {
  const keys = (Array.isArray(by) ? by : [by]).filter(Boolean).slice(0, 5).map((k) => {
    const c = typeof k.col === 'number' ? k.col : colIndex(String(k.col ?? k.column ?? '').trim());
    if (c < range.c1 || c > range.c2) throw bad('sort by a column inside the range (' + colName(range.c1) + ' to ' + colName(range.c2) + ').');
    return {c, desc: k.desc === true || k.order === 'desc' || k.order === 'descending'};
  });
  if (!keys.length) throw bad('sort needs by: [{column: "B", desc: false}].');
  const r0 = range.r1 + (header ? 1 : 0);
  if (r0 >= range.r2 + 1) return;
  if ((range.r2 - r0 + 1) * (range.c2 - range.c1 + 1) > MAX_CELLS) throw bad('That range is too big to sort.');
  const values = computeSheet(sheet).values[tab.id] ?? {};
  const rows = [];
  for (let r = r0; r <= range.r2; r++) {
    const cells = [];
    for (let c = range.c1; c <= range.c2; c++) cells.push(tab.cells[addr(c, r)]);
    rows.push({r, cells, keys: keys.map((k) => { const v = values[addr(k.c, r)]; return v === undefined || v === '' || isErr(v) ? null : v; })});
  }
  rows.sort((x, y) => {
    for (let i = 0; i < keys.length; i++) {
      const a = x.keys[i], b = y.keys[i];
      if (a === null && b === null) continue;
      if (a === null) return 1;
      if (b === null) return -1;
      const c = compare(a, b) * (keys[i].desc ? -1 : 1);
      if (c) return c;
    }
    return x.r - y.r;
  });
  rows.forEach((row, i) => {
    const r = r0 + i;
    row.cells.forEach((cell, j) => {
      const key = addr(range.c1 + j, r);
      if (!cell) { delete tab.cells[key]; return; }
      tab.cells[key] = cell.v && cell.v[0] === '=' ? {...cell, v: offsetFormula(cell.v, 0, r - row.r)} : cell;
    });
  });
}
/**
 * Cells copied from one range to another of a tab, as copy and paste (or fill down) does: the
 * source repeats over the target, values and looks, formulas moved with their references.
 * -> the range written.
 */
export function copyRange(sheet, tab, from, to, source = tab) {
  const w = from.c2 - from.c1 + 1, h = from.r2 - from.r1 + 1;
  const tw = Math.max(w, Math.floor((to.c2 - to.c1 + 1) / w) * w), th = Math.max(h, Math.floor((to.r2 - to.r1 + 1) / h) * h);
  const out = {c1: to.c1, r1: to.r1, c2: Math.min(MAX_COLS - 1, to.c1 + tw - 1), r2: Math.min(MAX_ROWS - 1, to.r1 + th - 1)};
  if ((out.c2 - out.c1 + 1) * (out.r2 - out.r1 + 1) > MAX_CELLS) throw bad('That range is too big.');
  const snapshot = {};
  for (let r = from.r1; r <= from.r2; r++) for (let c = from.c1; c <= from.c2; c++) snapshot[addr(c, r)] = source.cells[addr(c, r)];
  for (let r = out.r1; r <= out.r2; r++) for (let c = out.c1; c <= out.c2; c++) {
    const sc = from.c1 + (c - out.c1) % w, sr = from.r1 + (r - out.r1) % h;
    const cell = snapshot[addr(sc, sr)];
    const key = addr(c, r);
    if (!cell) { delete tab.cells[key]; continue; }
    tab.cells[key] = cell.v && cell.v[0] === '=' ? {...cell, v: offsetFormula(cell.v, c - sc, r - sr)} : {...cell};
  }
  tab.rows = Math.max(tab.rows, out.r2 + 1); tab.cols = Math.max(tab.cols, out.c2 + 1);
  return out;
}
function addRule(tab, input) {
  if ((tab.cf ?? []).length >= MAX_RULES) throw bad('A tab holds at most ' + MAX_RULES + ' conditional format rules.');
  const rule = cleanRule(input);
  if (!rule) throw bad('A rule needs a range and a type (' + RULE_TYPES.join(', ') + '), with value (and value2 for between), formula, or count as its type needs.');
  if ((tab.cf ?? []).some((r) => r.id === rule.id)) rule.id = ruleId();
  tab.cf = [...(tab.cf ?? []), rule];
  return rule;
}
function setFreeze(tab, rows, cols) {
  const next = cleanFreeze({rows: rows ?? tab.freeze?.rows ?? 0, cols: cols ?? tab.freeze?.cols ?? 0});
  if (next) tab.freeze = next; else delete tab.freeze;
}

// ------------------------------------------------------------------------- ops

/**
 * The editor's changes, cell by cell (so the person and the agent can edit different cells at
 * once). Tabs by id (or name). A change to a tab someone deleted is dropped.
 *   {op: set, tab, cell, v} or {op: set, tab, cells: {A1: v}}   raw inputs ('' clears the value, keeps the style)
 *   {op: style, tab, range, s: {b, i, u, c, f, a, n, d, cur, ty, opts}}  null removes a prop
 *   {op: borders, tab, range, mode: all|outer|bottom|none}
 *   {op: add_chart, tab, id?, range, type, title, at}, {op: update_chart, tab, chart, range?, type?, title?, at?, w?, h?}, {op: delete_chart, tab, chart}
 *   {op: clear, tab, range, what: values|all}
 *   {op: width, tab, col, w}, {op: extent, tab, rows, cols} (the grid grows)
 *   {op: insert_rows|delete_rows, tab, at (row number), count}, {op: insert_cols|delete_cols, tab, at (letter), count}
 *   {op: add_tab, id?, name, after?}, {op: rename_tab, tab, name}, {op: delete_tab, tab}, {op: move_tab, tab, to (index)}
 *   {op: freeze, tab, rows, cols}, {op: grid, tab, show}
 *   {op: add_rule, tab, rule: {id?, range, type, value, value2, formula, count, colors, s}}, {op: update_rule, tab, rule (full)}, {op: delete_rule, tab, rule (id)}
 *   {op: sort, tab, range, by: [{col, desc}], header}, {op: copy, tab, from, to, fromTab?}
 *   {op: paste, tab, at, from?, rows}  raw inputs from `at`; formulas move from `from` (where they were copied) to `at`
 */
const EDITOR_OPS = new Set(['set', 'style', 'borders', 'add_chart', 'update_chart', 'delete_chart', 'clear', 'width', 'extent', 'insert_rows', 'delete_rows', 'insert_cols', 'delete_cols', 'add_tab', 'rename_tab', 'delete_tab', 'move_tab',
  'freeze', 'grid', 'add_rule', 'update_rule', 'delete_rule', 'sort', 'copy', 'paste']);
export function applyEditorOps(sheet, ops) {
  if (!Array.isArray(ops) || ops.length > 2000) throw bad('Send 1 to 2000 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    if (!EDITOR_OPS.has(op.op)) throw bad('Unknown op "' + op.op + '".');
    if (op.op === 'add_tab') { insertTab(sheet, op.name, op.after, op.id); continue; }
    const tab = findTab(sheet, op.tab);
    if (!tab) continue;
    if (op.op === 'set') {
      const cells = op.cells && typeof op.cells === 'object' ? op.cells : {[op.cell]: op.v};
      for (const [k, v] of Object.entries(cells)) { const p = parseAddr(k); if (p) setCell(tab, p.c, p.r, v); }
    } else if (op.op === 'style') {
      const range = parseRange(op.range ?? op.cell);
      if (!range) continue;
      const s = op.s && typeof op.s === 'object' ? {...op.s} : {};
      // The native editors name the cell type `type` and send border modes in the style.
      if ('type' in s && !('ty' in s)) s.ty = s.type;
      if (typeof s.bd === 'string' && BORDER_MODES.includes(s.bd)) { setBorders(tab, range, s.bd); delete s.bd; }
      const change = {};
      for (const k of STYLE_KEYS) {
        if (!(k in s)) continue;
        if (s[k] === null || s[k] === false) change[k] = null;
        else if (k === 'opts') { const o = cleanOptions(s[k]); change[k] = o.length ? o : null; }
        else if (k === 'p') change.p = cleanPattern(s.p) || null;
        else if (k === 'n' && s.n === 'custom') change.n = 'custom';
        else change[k] = cleanStyle({[k]: s[k]})[k] ?? null;
      }
      styleRange(tab, range, change);
    } else if (op.op === 'borders') {
      const range = parseRange(op.range ?? op.cell);
      if (range && BORDER_MODES.includes(op.mode)) setBorders(tab, range, op.mode);
    } else if (op.op === 'add_chart') {
      addChart(tab, op);
    } else if (op.op === 'update_chart') {
      updateChart(tab, op.chart, op);
    } else if (op.op === 'delete_chart') {
      tab.charts = (tab.charts ?? []).filter((c) => c.id !== op.chart);
      if (!tab.charts.length) delete tab.charts;
    } else if (op.op === 'clear') {
      const range = parseRange(op.range ?? op.cell);
      if (range) clearRange(tab, range, op.what === 'values' ? 'values' : 'all');
    } else if (op.op === 'width') {
      const c = colIndex(op.col);
      if (c >= 0 && c < MAX_COLS) { if (op.w === null) delete tab.widths[colName(c)]; else tab.widths[colName(c)] = clampInt(op.w, 30, 600, 100); }
    } else if (op.op === 'insert_rows' || op.op === 'delete_rows') {
      const at = rowIndex(op.at, 'at');
      shiftTab(sheet, tab, 'row', at, (op.op === 'insert_rows' ? 1 : -1) * countOf(op.count));
    } else if (op.op === 'insert_cols' || op.op === 'delete_cols') {
      const at = colAt(op.at, 'at');
      shiftTab(sheet, tab, 'col', at, (op.op === 'insert_cols' ? 1 : -1) * countOf(op.count));
    } else if (op.op === 'extent') {
      tab.rows = clampInt(op.rows, tab.rows, MAX_ROWS, tab.rows);
      tab.cols = clampInt(op.cols, tab.cols, MAX_COLS, tab.cols);
    } else if (op.op === 'rename_tab') {
      if (cleanName(op.name)) renameTab(sheet, tab, op.name);
    } else if (op.op === 'delete_tab') {
      if (sheet.tabs.length > 1) dropTab(sheet, tab);
    } else if (op.op === 'move_tab') {
      const to = clampInt(op.to, 0, sheet.tabs.length - 1, 0);
      sheet.tabs.splice(sheet.tabs.indexOf(tab), 1); sheet.tabs.splice(to, 0, tab);
    } else if (op.op === 'freeze') {
      setFreeze(tab, op.rows, op.cols);
    } else if (op.op === 'grid') {
      if (op.show === false) tab.grid = false; else delete tab.grid;
    } else if (op.op === 'add_rule') {
      addRule(tab, op.rule);
    } else if (op.op === 'update_rule') {
      const i = (tab.cf ?? []).findIndex((r) => r.id === op.rule?.id);
      const next = i >= 0 ? cleanRule(op.rule) : null;
      if (next) tab.cf[i] = next;
    } else if (op.op === 'delete_rule') {
      tab.cf = (tab.cf ?? []).filter((r) => r.id !== op.rule);
      if (!tab.cf.length) delete tab.cf;
    } else if (op.op === 'sort') {
      const range = parseRange(op.range);
      if (range) sortRange(sheet, tab, range, op.by, op.header === true);
    } else if (op.op === 'copy') {
      const from = parseRange(op.from), to = parseRange(op.to);
      const source = op.fromTab ? findTab(sheet, op.fromTab) : tab;
      if (from && to && source) copyRange(sheet, tab, from, to, source);
    } else if (op.op === 'paste') {
      const at = parseAddr(op.at), from = parseAddr(op.from ?? op.at);
      if (!at || !Array.isArray(op.rows)) continue;
      const rows = op.rows.slice(0, MAX_ROWS).map((row, i) => (Array.isArray(row) ? row : []).slice(0, MAX_COLS).map((v, j) => {
        const raw = rawOf(v);
        return from && raw[0] === '=' ? offsetFormula(raw, at.c - from.c, at.r - from.r) : raw;
      }));
      writeRows(tab, at.c, at.r, rows.map((row) => row.slice(0, Math.max(0, MAX_COLS - at.c))).slice(0, Math.max(0, MAX_ROWS - at.r)));
    } else throw bad('Unknown op "' + op.op + '".');
  }
  return guard(sheet);
}

/**
 * The agent's edits (the `sheet` tool). Tabs by name. Returns what it touched, as 'Tab'!A1 ranges.
 *   set_cells {tab, cells: {A1: value}}, set_range {tab, start, rows}, clear {tab, range}
 *   insert_rows / delete_rows {tab, at, count}, insert_cols / delete_cols {tab, at, count}
 *   add_tab {name, rows?}, rename_tab {tab, name}, delete_tab {tab}
 *   format {tab, range, bold, italic, underline, color, fill, align, borders, number, decimals, currency, width}
 *   set_type {tab, range, type: checkbox|date|person|dropdown|none, options}
 *   add_chart {tab, range, chart_type, title, anchor}, delete_chart {tab, chart}
 */
export function applyAgentOps(sheet, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw bad('Send 1 to 200 edits.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add_tab') {
        const tab = insertTab(sheet, op.name || op.tab, null);
        if (op.rows) writeRows(tab, 0, 0, op.rows);
        touched.push(quoteName(tab.name).slice(0, -1));
        return;
      }
      const tab = findTab(sheet, op?.tab ?? (sheet.tabs.length === 1 ? sheet.tabs[0].id : ''));
      if (!tab) throw bad('no tab "' + (op?.tab ?? '') + '". The tabs: ' + sheet.tabs.map((t) => t.name).join(', ') + '.');
      const where = (text) => quoteName(tab.name) + text;
      if (kind === 'set_cells') {
        if (!op.cells || typeof op.cells !== 'object' || Array.isArray(op.cells)) throw bad('cells is an object of address: value, as {"A1": "Total", "B1": "=SUM(B2:B9)"}.');
        for (const [key, value] of Object.entries(op.cells)) {
          const p = parseAddr(key);
          if (!p) throw bad('"' + key + '" is not a cell address (A1 to ' + addr(MAX_COLS - 1, MAX_ROWS - 1) + ').');
          setCell(tab, p.c, p.r, value);
          touched.push(where(addr(p.c, p.r)));
        }
      } else if (kind === 'set_range') {
        const p = parseAddr(op.start ?? 'A1');
        if (!p) throw bad('start is a cell address, as A1.');
        writeRows(tab, p.c, p.r, op.rows);
        const h = op.rows.length, w = Math.max(1, ...op.rows.map((r) => r.length));
        touched.push(where(addr(p.c, p.r) + ':' + addr(Math.min(MAX_COLS - 1, p.c + w - 1), Math.min(MAX_ROWS - 1, p.r + Math.max(1, h) - 1))));
      } else if (kind === 'clear') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1 or A1:C9.');
        clearRange(tab, range, 'values');
        touched.push(where(op.range));
      } else if (kind === 'insert_rows' || kind === 'delete_rows') {
        shiftTab(sheet, tab, 'row', rowIndex(op.at, 'at'), (kind === 'insert_rows' ? 1 : -1) * countOf(op.count));
        touched.push(where(String(op.at)));
      } else if (kind === 'insert_cols' || kind === 'delete_cols') {
        const at = colAt(op.at, 'at');
        shiftTab(sheet, tab, 'col', at, (kind === 'insert_cols' ? 1 : -1) * countOf(op.count));
        touched.push(where(colName(at)));
      } else if (kind === 'rename_tab') {
        if (!cleanName(op.name)) throw bad('name is empty.');
        renameTab(sheet, tab, op.name);
        touched.push(quoteName(tab.name).slice(0, -1));
      } else if (kind === 'delete_tab') {
        dropTab(sheet, tab);
      } else if (kind === 'format') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1 or A1:C9.');
        const change = {};
        if (op.bold !== undefined) change.b = op.bold === true ? true : null;
        if (op.italic !== undefined) change.i = op.italic === true ? true : null;
        if (op.underline !== undefined) change.u = op.underline === true ? true : null;
        if (op.color !== undefined) { const c = cleanColor(op.color); if (op.color && !c) throw bad('color is #rrggbb.'); change.c = c; }
        if (op.fill !== undefined) { const c = cleanColor(op.fill); if (op.fill && !c) throw bad('fill is #rrggbb.'); change.f = c; }
        if (op.align !== undefined) change.a = ['center', 'right'].includes(op.align) ? op.align : op.align === 'left' ? 'left' : null;
        if (op.strike !== undefined) change.s = op.strike === true ? true : null;
        if (op.wrap !== undefined) change.w = op.wrap === true ? true : null;
        if (op.number !== undefined) { if (!NUMBER_FORMATS.includes(op.number)) throw bad('number is ' + NUMBER_FORMATS.join(', ') + '.'); if (op.number === 'custom' && !cleanPattern(op.pattern)) throw bad('number custom needs a pattern, as "#,##0.0".'); change.n = op.number === 'general' ? null : op.number; }
        if (op.pattern !== undefined) {
          const pat = cleanPattern(op.pattern);
          if (pat) { change.n = 'custom'; change.p = pat; } else if (op.number === undefined) { change.n = null; change.p = null; }
        }
        if (op.decimals !== undefined) change.d = op.decimals === null ? null : clampInt(op.decimals, 0, 8, 2);
        if (op.currency !== undefined) change.cur = typeof op.currency === 'string' && op.currency.trim() ? op.currency.trim().slice(0, 4) : null;
        if (Object.keys(change).length) styleRange(tab, range, change);
        if (op.borders !== undefined) { if (!BORDER_MODES.includes(op.borders)) throw bad('borders is ' + BORDER_MODES.join(', ') + '.'); setBorders(tab, range, op.borders); }
        if (op.width !== undefined) for (let c = range.c1; c <= range.c2; c++) tab.widths[colName(c)] = clampInt(op.width, 30, 600, 100);
        touched.push(where(op.range));
      } else if (kind === 'set_type') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1 or A1:C9.');
        const type = op.type ?? 'none';
        if (type !== 'none' && !CELL_TYPES.includes(type)) throw bad('type is ' + CELL_TYPES.join(', ') + ' or none.');
        const opts = cleanOptions(op.options);
        if (type === 'dropdown' && !opts.length) throw bad('a dropdown needs options, as ["Yes", "No"].');
        styleRange(tab, range, {ty: type === 'none' ? null : type, opts: type === 'dropdown' ? opts : null});
        touched.push(where(op.range));
      } else if (kind === 'add_chart') {
        const chart = addChart(tab, {range: op.range, type: op.chart_type ?? op.type, title: op.title, at: op.anchor});
        touched.push(where(chart.range) + ' (chart ' + chart.id + ')');
      } else if (kind === 'delete_chart') {
        if (!(tab.charts ?? []).some((c) => c.id === op.chart)) throw bad('no chart "' + (op.chart ?? '') + '" on this tab.');
        tab.charts = tab.charts.filter((c) => c.id !== op.chart);
        if (!tab.charts.length) delete tab.charts;
      } else if (kind === 'update_chart') {
        if (!updateChart(tab, op.chart, {range: op.range, type: op.chart_type ?? op.type, title: op.title, at: op.anchor, w: op.width, h: op.height})) throw bad('no chart "' + (op.chart ?? '') + '" on this tab.');
        touched.push(where('chart ' + op.chart));
      } else if (kind === 'freeze') {
        setFreeze(tab, op.frozen_rows ?? (typeof op.rows === 'number' ? op.rows : 0), op.frozen_cols ?? (typeof op.cols === 'number' ? op.cols : 0));
        touched.push(where('frozen ' + (tab.freeze?.rows ?? 0) + ' rows, ' + (tab.freeze?.cols ?? 0) + ' columns'));
      } else if (kind === 'gridlines') {
        if (op.show === false) tab.grid = false; else delete tab.grid;
        touched.push(where('gridlines ' + (op.show === false ? 'hidden' : 'shown')));
      } else if (kind === 'add_rule') {
        const rule = addRule(tab, {range: op.range, type: op.rule ?? op.when, value: op.value, value2: op.value2, formula: op.formula, count: op.count, colors: op.colors,
          s: {f: op.fill, c: op.color, b: op.bold, i: op.italic, s: op.strike}});
        touched.push(where(rule.range) + ' (rule ' + rule.id + ')');
      } else if (kind === 'delete_rule') {
        if (!(tab.cf ?? []).some((r) => r.id === op.rule)) throw bad('no rule "' + (op.rule ?? '') + '" on this tab (read gives the ids).');
        tab.cf = tab.cf.filter((r) => r.id !== op.rule);
        if (!tab.cf.length) delete tab.cf;
      } else if (kind === 'sort') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1:C9.');
        sortRange(sheet, tab, range, op.by, op.header === true);
        touched.push(where(op.range));
      } else if (kind === 'copy') {
        const from = parseRange(op.from), to = parseRange(op.to ?? op.range);
        if (!from || !to) throw bad('copy needs from (A2:C2) and to (A3:C20).');
        const out = copyRange(sheet, tab, from, to);
        touched.push(where(addr(out.c1, out.r1) + ':' + addr(out.c2, out.r2)));
      } else throw bad('op must be set_cells, set_range, clear, copy, sort, insert_rows, delete_rows, insert_cols, delete_cols, add_tab, rename_tab, delete_tab, format, set_type, add_chart, update_chart, delete_chart, add_rule, delete_rule, freeze or gridlines.');
    } catch (error) {
      throw bad('Edit ' + (k + 1) + ': ' + error.message);
    }
  });
  guard(sheet);
  return touched;
}

// --------------------------------------------------------------------- views

/** The used range of a tab: {c2, r2} (0-based, inclusive), or null when it is empty. */
export function usedRange(tab) {
  let c2 = -1, r2 = -1;
  for (const key of Object.keys(tab.cells)) { const p = parseAddr(key); if (tab.cells[key].v) { c2 = Math.max(c2, p.c); r2 = Math.max(r2, p.r); } }
  return c2 < 0 ? null : {c2, r2};
}
const styleNote = (cell) => {
  const parts = [];
  if (cell.b) parts.push('bold');
  if (cell.i) parts.push('italic');
  if (cell.u) parts.push('underline');
  if (cell.c) parts.push('color ' + cell.c);
  if (cell.f) parts.push('fill ' + cell.f);
  if (cell.a) parts.push(cell.a);
  if (cell.bd) parts.push('borders ' + cell.bd);
  if (cell.ty) parts.push(cell.ty + (cell.opts ? ' [' + cell.opts.join(', ') + ']' : ''));
  if (cell.s) parts.push('strike');
  if (cell.w) parts.push('wrap');
  if (cell.n) parts.push((cell.n === 'custom' ? 'pattern ' + JSON.stringify(cell.p) : cell.n) + (cell.d !== undefined ? ' ' + cell.d + 'dp' : '') + (cell.cur ? ' ' + cell.cur : ''));
  return parts.length ? ' {' + parts.join(', ') + '}' : '';
};
const RULE_WORDS = {gt: '>', gte: '>=', lt: '<', lte: '<=', eq: '=', ne: '<>'};
/** A conditional format rule in a line: its id, cells, test and look. */
export function ruleText(rule) {
  const test = RULE_WORDS[rule.type] ? rule.type + ' ' + rule.value : rule.type === 'between' || rule.type === 'not_between' ? rule.type + ' ' + rule.value + ' and ' + rule.value2
    : rule.type === 'contains' || rule.type === 'not_contains' ? rule.type + ' "' + rule.value + '"' : rule.type === 'formula' ? 'formula ' + rule.formula
    : rule.type === 'top' || rule.type === 'bottom' ? rule.type + ' ' + rule.count : rule.type === 'scale' ? 'scale ' + rule.colors.join(' > ') : rule.type;
  const look = rule.s ? Object.entries(rule.s).map(([k, v]) => ({f: 'fill ', c: 'color ', b: 'bold', i: 'italic', s: 'strike'})[k] + (v === true ? '' : v)).join(', ') : '';
  return rule.id + ' ' + rule.range + ' ' + test + (look ? ' {' + look + '}' : '');
}
/**
 * The agent's view of a sheet: per tab, one line per row with each cell's address and raw input,
 * the computed value after => for formulas, and its format in braces.
 */
export function readView(sheet, maxCells = 4000) {
  const computed = computedView(sheet);
  let budget = maxCells;
  return sheet.tabs.map((tab) => {
    const used = usedRange(tab);
    const lines = [];
    const rows = new Map();
    for (const key of Object.keys(tab.cells)) { const p = parseAddr(key); if (!rows.has(p.r)) rows.set(p.r, []); rows.get(p.r).push(p); }
    let cut = false;
    for (const r of [...rows.keys()].sort((a, b) => a - b)) {
      const parts = [];
      for (const p of rows.get(r).sort((a, b) => a.c - b.c)) {
        const key = addr(p.c, p.r);
        const cell = tab.cells[key];
        if (budget-- <= 0) { cut = true; break; }
        const raw = cell.v ?? '';
        const shown = raw[0] === '=' ? raw + ' => ' + (computed[tab.id][key]?.t ?? '') : raw.includes('|') || raw.includes('\n') ? JSON.stringify(raw) : raw;
        parts.push(key + ' ' + (raw ? shown : '(empty)') + styleNote(cell));
      }
      if (parts.length) lines.push(parts.join(' | '));
      if (cut) break;
    }
    const widths = Object.entries(tab.widths).map(([c, w]) => c + '=' + w).join(' ');
    const charts = (tab.charts ?? []).map((ch) => ch.id + ' ' + ch.type + ' of ' + ch.range + ' at ' + ch.at + (ch.title ? ' "' + ch.title + '"' : ''));
    const rules = (tab.cf ?? []).map(ruleText);
    return {tab: tab.name, used: used ? 'A1:' + addr(used.c2, used.r2) : 'empty', ...(tab.freeze ? {frozen: tab.freeze.rows + ' rows, ' + tab.freeze.cols + ' columns'} : {}), ...(tab.grid === false ? {gridlines: 'hidden'} : {}),
      ...(widths ? {widths} : {}), ...(charts.length ? {charts} : {}), ...(rules.length ? {rules} : {}), cells: lines.join('\n') + (cut ? '\n(more cells not shown: read a smaller sheet or ask for a range)' : '')};
  });
}

// ----------------------------------------------------------------- walkthrough

/** The words that name a cell: the nearest text to its left in its row, and above it in its column. */
export function cellLabel(tab, c, r, values) {
  const text = (cc, rr) => { const v = values[addr(cc, rr)]; return typeof v === 'string' && v.trim() && !(tab.cells[addr(cc, rr)]?.v ?? '').startsWith('=') ? v.trim() : ''; };
  let row = '', col = '';
  for (let k = c - 1; k >= Math.max(0, c - 12) && !row; k--) row = text(k, r);
  for (let k = r - 1; k >= Math.max(0, r - 200) && !col; k--) col = text(c, k);
  return [row, col].filter((s, i, all) => s && (i === 0 || s.toLowerCase() !== all[0].toLowerCase())).map((s) => oneLine(s, 40)).join(' / ');
}
/**
 * How a cell's figure comes about, for the walkthrough: its raw input, what it shows, the words
 * that name it, its error explained, and each reference of its formula with its label and value
 * (one cell's own formula too, so the person can follow it further), and the functions it uses.
 */
export function explainCell(sheet, tabKey, key, computed = computeSheet(sheet)) {
  const tab = findTab(sheet, tabKey);
  const p = parseAddr(key);
  if (!tab || !p) return null;
  const view = computedView(sheet, computed);
  const values = computed.values[tab.id] ?? {};
  const cell = tab.cells[addr(p.c, p.r)] ?? {};
  const raw = cell.v ?? '';
  const shown = view[tab.id]?.[addr(p.c, p.r)] ?? {t: '', k: 's'};
  const out = {tab: tab.name, cell: addr(p.c, p.r), raw, shown: shown.t, kind: !raw ? 'empty' : raw[0] === '=' ? 'formula' : 'input', label: cellLabel(tab, p.c, p.r, values), refs: [], functions: []};
  if (shown.k === 'e') out.error = {code: shown.t, why: shown.why ?? ERROR_HELP[shown.t] ?? '', ...(shown.src ? {src: shown.src} : {})};
  if (out.kind !== 'formula') return out;
  let toks = [];
  try { toks = tokenize(raw.slice(1)); } catch { return out; }
  const seen = new Set();
  for (const tk of toks) {
    if (tk.t === 'fn' && FUNCTION_HELP[tk.v] && !out.functions.some((f) => f.name === tk.v)) out.functions.push({name: tk.v, help: FUNCTION_HELP[tk.v]});
    if (tk.t !== 'ref' || out.refs.length >= 12) continue;
    const text = raw.slice(1).slice(tk.s, tk.e).replace(/\$/g, '');
    if (seen.has(text.toUpperCase())) continue;
    seen.add(text.toUpperCase());
    const t = tk.sheet === null ? tab : sheet.tabs.find((x) => x.name.toLowerCase() === tk.sheet.toLowerCase());
    if (!t) { out.refs.push({ref: text, missing: true}); continue; }
    const tv = computed.values[t.id] ?? {};
    if (!tk.b && !tk.cols) {
      const k = addr(tk.a.c, tk.a.r);
      const r0 = t.cells[k]?.v ?? '';
      out.refs.push({ref: text, tab: t.id, cell: k, label: cellLabel(t, tk.a.c, tk.a.r, tv), shown: view[t.id]?.[k]?.t ?? '', ...(r0[0] === '=' ? {formula: r0} : {})});
      continue;
    }
    const c1 = Math.min(tk.a.c, (tk.b ?? tk.a).c), c2 = Math.max(tk.a.c, (tk.b ?? tk.a).c);
    const r1 = tk.cols ? 0 : Math.min(tk.a.r, tk.b.r), r2 = tk.cols ? t.rows - 1 : Math.max(tk.a.r, tk.b.r);
    let count = 0, total = 0, filled = 0;
    for (const [k, v] of Object.entries(tv)) { const q = parseAddr(k); if (q.c < c1 || q.c > c2 || q.r < r1 || q.r > r2) continue; if (v !== null && v !== '') filled++; if (typeof v === 'number') { count++; total += v; } }
    const header = c1 === c2 ? cellLabel(t, c1, r1, tv).split(' / ').pop() : '';
    out.refs.push({ref: text, tab: t.id, range: addr(c1, r1) + ':' + addr(c2, r2), label: header, cells: (c2 - c1 + 1) * (r2 - r1 + 1), filled, numbers: count, ...(count ? {total: generalNumber(round(total, 10))} : {})});
  }
  return out;
}

// ---------------------------------------------------------------------- charts

const CHART_COLORS = ['#2a62d1', '#1e8449', '#d35400', '#7d3c98', '#c0392b', '#b7950b', '#c2417a', '#16a085'];
const shortNum = (n) => {
  const a = Math.abs(n);
  if (a >= 1e9) return generalNumber(Number((n / 1e9).toPrecision(3))) + 'B';
  if (a >= 1e6) return generalNumber(Number((n / 1e6).toPrecision(3))) + 'M';
  if (a >= 1e4) return generalNumber(Number((n / 1e3).toPrecision(3))) + 'K';
  return generalNumber(Number(n.toPrecision(4)));
};
/** A nice step for an axis from lo to hi in about `ticks` steps. */
function niceStep(span, ticks = 4) {
  const raw = span / ticks || 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/**
 * The data a chart draws from its range's computed values: {categories, series: [{name, values}]}.
 * The first row names the series when it holds text and the rows below hold numbers; the first
 * column names the categories when it holds text.
 */
export function chartData(sheet, tab, chart, values = computeSheet(sheet).values) {
  const range = parseRange(chart.range);
  const vals = values[tab.id] ?? {};
  const grid = [];
  for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 199); r++) {
    const row = [];
    for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 19); c++) { const v = vals[addr(c, r)]; row.push(isErr(v) ? null : v ?? null); }
    grid.push(row);
  }
  const isText = (v) => typeof v === 'string' && v !== '';
  const header = grid.length > 1 && grid[0].some(isText) && grid.slice(1).some((row) => row.some((v) => typeof v === 'number'));
  const body = header ? grid.slice(1) : grid;
  const width = grid[0]?.length ?? 0;
  const labelCol = width > 1 && body.some((row) => isText(row[0]));
  const categories = body.map((row, i) => labelCol ? toStr(row[0]) : String(i + 1));
  const series = [];
  for (let c = labelCol ? 1 : 0; c < width; c++) {
    // Dates and checkboxes are not amounts: their columns are not drawn.
    const first = header ? range.r1 + 1 : range.r1;
    const isDate = body.some((_row, i) => { const cell = tab.cells[addr(range.c1 + c, first + i)]; return cell && (cell.ty === 'date' || cell.n === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(cell.v ?? '')); });
    if (isDate) continue;
    const nums = body.map((row) => typeof row[c] === 'number' ? row[c] : null);
    if (!nums.some((n) => n !== null)) continue;
    series.push({name: header ? toStr(grid[0][c]) || colName(range.c1 + c) : colName(range.c1 + c), values: nums});
  }
  return {categories, series};
}

/**
 * A chart as an SVG image (our own drawing), with its title and legend: bar (columns), hbar
 * (horizontal bars), stacked (stacked columns), line, area, scatter (the first series gives x),
 * pie and donut.
 */
export function chartSvg(data, {type = 'bar', title = '', w = 480, h = 300} = {}) {
  const parts = [];
  const text = (x, y, t, attrs = '') => parts.push('<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '"' + attrs + '>' + esc(t) + '</text>');
  const color = (k) => CHART_COLORS[k % CHART_COLORS.length];
  const top = title ? 34 : 14;
  if (title) text(w / 2, 22, title.slice(0, 80), ' text-anchor="middle" font-size="14" font-weight="600" fill="#1f1f1f"');
  let series = data.series.slice(0, 8);
  let cats = data.categories;
  let xs = null;
  if (type === 'scatter') {
    if (series.length > 1) { xs = series[0].values; series = series.slice(1); } else xs = cats.map((_c, i) => i + 1);
  }
  const round = type === 'pie' || type === 'donut';
  const legend = (names) => {
    const each = (w - 24) / names.length;
    names.forEach((n, k) => {
      const x = 12 + k * each;
      parts.push('<rect x="' + x.toFixed(1) + '" y="' + (h - 15) + '" width="9" height="9" rx="2" fill="' + color(k) + '"/>');
      text(x + 13, h - 7, n.slice(0, Math.max(4, Math.floor(each / 7))), ' font-size="11" fill="#555"');
    });
  };
  const legendH = series.length > 1 || round ? 22 : 0;
  if (!series.length || !cats.length) {
    text(w / 2, h / 2, 'No numbers in this range', ' text-anchor="middle" font-size="13" fill="#8a8f98"');
  } else if (round) {
    const vals = series[0].values.map((v) => Math.max(0, v ?? 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const cx = w / 2, cy = top + (h - top - legendH) / 2, rad = Math.max(10, Math.min(w, h - top - legendH) / 2 - 10);
    const hole = type === 'donut' ? rad * 0.58 : 0;
    let a0 = -Math.PI / 2;
    if (total <= 0) text(cx, cy, 'No positive numbers', ' text-anchor="middle" font-size="13" fill="#8a8f98"');
    else vals.forEach((v, i) => {
      if (!v) return;
      const a1 = a0 + (v / total) * Math.PI * 2;
      if (v === total) parts.push('<circle cx="' + cx + '" cy="' + cy.toFixed(1) + '" r="' + rad.toFixed(1) + '" fill="' + color(i) + '"/>');
      else {
        const p = (a, r) => (cx + r * Math.cos(a)).toFixed(1) + ' ' + (cy + r * Math.sin(a)).toFixed(1);
        parts.push('<path d="M' + cx + ' ' + cy.toFixed(1) + ' L' + p(a0, rad) + ' A' + rad.toFixed(1) + ' ' + rad.toFixed(1) + ' 0 ' + (a1 - a0 > Math.PI ? 1 : 0) + ' 1 ' + p(a1, rad) + 'Z" fill="' + color(i) + '" stroke="#fff" stroke-width="1"/>');
      }
      if (v / total >= 0.06) { const mid = (a0 + a1) / 2, r = hole ? (rad + hole) / 2 : rad * 0.62; text(cx + r * Math.cos(mid), cy + r * Math.sin(mid) + 4, Math.round(v / total * 100) + '%', ' text-anchor="middle" font-size="11" font-weight="600" fill="#fff"'); }
      a0 = a1;
    });
    if (hole && total > 0) {
      parts.push('<circle cx="' + cx + '" cy="' + cy.toFixed(1) + '" r="' + hole.toFixed(1) + '" fill="#fff"/>');
      text(cx, cy + 5, shortNum(total), ' text-anchor="middle" font-size="15" font-weight="600" fill="#1f1f1f"');
    }
    legend(cats.slice(0, 8));
  } else {
    const horizontal = type === 'hbar';
    const stacked = type === 'stacked';
    let all = series.flatMap((s) => s.values).filter((v) => v !== null);
    if (stacked) {
      all = cats.flatMap((_c, i) => { let pos = 0, neg = 0; for (const s of series) { const v = s.values[i] ?? 0; if (v >= 0) pos += v; else neg += v; } return [pos, neg]; });
    }
    let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    if (type === 'scatter' || type === 'line') { lo = Math.min(...all); hi = Math.max(...all); if (lo > 0 && lo < hi * 0.5) lo = 0; }
    if (lo === hi) { hi = lo + 1; if (lo > 0) lo = 0; }
    const step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const labelW = horizontal ? Math.min(120, 12 + 6.2 * Math.max(...cats.map((c) => Math.min(16, c.length)))) : 46;
    const left = labelW, right = w - 14, bottom = h - 26 - legendH, plotH = bottom - top, plotW = right - left;
    // The value axis: y for columns, lines and areas; x for horizontal bars.
    const vpos = (v) => horizontal ? left + ((v - lo) / (hi - lo)) * plotW : bottom - ((v - lo) / (hi - lo)) * plotH;
    for (let v = lo; v <= hi + step / 2; v += step) {
      const zero = Math.abs(v) < step / 1e6;
      const p = vpos(v).toFixed(1);
      parts.push(horizontal ? '<line y1="' + top + '" y2="' + bottom + '" x1="' + p + '" x2="' + p + '" stroke="' + (zero ? '#9a9a9a' : '#e6e4de') + '"/>' : '<line x1="' + left + '" x2="' + right + '" y1="' + p + '" y2="' + p + '" stroke="' + (zero ? '#9a9a9a' : '#e6e4de') + '"/>');
      if (horizontal) text(vpos(v), bottom + 15, shortNum(zero ? 0 : v), ' text-anchor="middle" font-size="10.5" fill="#6b6b6b"');
      else text(left - 6, vpos(v) + 4, shortNum(zero ? 0 : v), ' text-anchor="end" font-size="10.5" fill="#6b6b6b"');
    }
    const n = cats.length;
    if (type === 'scatter') {
      let xlo = Math.min(...xs.filter((v) => v !== null)), xhi = Math.max(...xs.filter((v) => v !== null));
      if (!Number.isFinite(xlo)) { xlo = 0; xhi = 1; }
      if (xlo === xhi) { xlo -= 1; xhi += 1; }
      const xs2 = niceStep(xhi - xlo);
      xlo = Math.floor(xlo / xs2) * xs2; xhi = Math.ceil(xhi / xs2) * xs2;
      const xp = (v) => left + ((v - xlo) / (xhi - xlo)) * plotW;
      for (let v = xlo; v <= xhi + xs2 / 2; v += xs2) text(xp(v), bottom + 15, shortNum(Math.abs(v) < xs2 / 1e6 ? 0 : v), ' text-anchor="middle" font-size="10.5" fill="#6b6b6b"');
      series.forEach((s, k) => s.values.forEach((v, i) => { if (v === null || xs[i] === null || xs[i] === undefined) return; parts.push('<circle cx="' + xp(xs[i]).toFixed(1) + '" cy="' + vpos(v).toFixed(1) + '" r="3.6" fill="' + color(k) + '" fill-opacity=".85"/>'); }));
    } else if (horizontal) {
      const band = plotH / n, inner = band * 0.72, bh = inner / series.length;
      cats.forEach((c, i) => text(left - 6, top + band * (i + 0.5) + 4, c.slice(0, 16), ' text-anchor="end" font-size="10.5" fill="#6b6b6b"'));
      series.forEach((s, k) => s.values.forEach((v, i) => {
        if (v === null) return;
        const y = top + band * i + (band - inner) / 2 + bh * k;
        const x0 = vpos(Math.max(0, lo)), x1 = vpos(v);
        parts.push('<rect y="' + y.toFixed(1) + '" x="' + Math.min(x0, x1).toFixed(1) + '" height="' + Math.max(1, bh - 1).toFixed(1) + '" width="' + Math.abs(x1 - x0).toFixed(1) + '" rx="1.5" fill="' + color(k) + '"/>');
      }));
    } else {
      const band = plotW / n;
      const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 46))));
      cats.forEach((c, i) => { if (i % every === 0) text(left + band * (i + 0.5), bottom + 15, c.slice(0, 12), ' text-anchor="middle" font-size="10.5" fill="#6b6b6b"'); });
      if (type === 'line' || type === 'area') {
        series.forEach((s, k) => {
          const pts = s.values.map((v, i) => v === null ? null : [left + band * (i + 0.5), vpos(v)]);
          let run = [];
          const flush = () => {
            if (run.length > 1) {
              if (type === 'area') { const base = vpos(Math.max(lo, Math.min(0, hi))).toFixed(1); parts.push('<polygon points="' + run[0][0].toFixed(1) + ',' + base + ' ' + run.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + ' ' + run.at(-1)[0].toFixed(1) + ',' + base + '" fill="' + color(k) + '" fill-opacity=".18"/>'); }
              parts.push('<polyline points="' + run.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + '" fill="none" stroke="' + color(k) + '" stroke-width="2" stroke-linejoin="round"/>');
            }
            run = [];
          };
          pts.forEach((p) => { if (p) run.push(p); else flush(); });
          flush();
          if (n <= 40 && type === 'line') pts.forEach((p) => { if (p) parts.push('<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2.6" fill="' + color(k) + '"/>'); });
        });
      } else if (stacked) {
        const inner = band * 0.62;
        cats.forEach((_c, i) => {
          let pos = 0, neg = 0;
          series.forEach((s, k) => {
            const v = s.values[i];
            if (!v) return;
            const from = v >= 0 ? pos : neg, to = from + v;
            if (v >= 0) pos = to; else neg = to;
            const y0 = vpos(from), y1 = vpos(to);
            parts.push('<rect x="' + (left + band * i + (band - inner) / 2).toFixed(1) + '" y="' + Math.min(y0, y1).toFixed(1) + '" width="' + inner.toFixed(1) + '" height="' + Math.abs(y1 - y0).toFixed(1) + '" fill="' + color(k) + '" stroke="#fff" stroke-width=".5"/>');
          });
        });
      } else {
        const inner = band * 0.75, bw = inner / series.length;
        series.forEach((s, k) => s.values.forEach((v, i) => {
          if (v === null) return;
          const x = left + band * i + (band - inner) / 2 + bw * k;
          const y0 = vpos(Math.max(0, lo)), y1 = vpos(v);
          parts.push('<rect x="' + x.toFixed(1) + '" y="' + Math.min(y0, y1).toFixed(1) + '" width="' + Math.max(1, bw - 1).toFixed(1) + '" height="' + Math.abs(y1 - y0).toFixed(1) + '" rx="1.5" fill="' + color(k) + '"/>');
        }));
      }
    }
    if (legendH) legend(series.map((s) => s.name));
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif">'
    + '<rect width="' + w + '" height="' + h + '" rx="8" fill="#fff"/>' + parts.join('') + '</svg>';
}
/** One chart of a sheet as SVG; null when the tab or the chart is not there. */
export function sheetChartSvg(sheet, tabKey, id, values) {
  const tab = findTab(sheet, tabKey);
  const chart = tab?.charts?.find((c) => c.id === id);
  if (!chart) return null;
  return chartSvg(chartData(sheet, tab, chart, values), chart);
}

const PAGE_STYLE = ':root{color-scheme:light dark}body{margin:0;padding:36px clamp(14px,4vw,48px) 60px;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#fff}'
  + 'h1.title{font:500 30px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 8px}.meta{display:flex;gap:8px;margin:0 0 24px;font-size:12.5px;color:#6b6b6b}.meta span{border:1px solid #e2e0da;border-radius:6px;padding:1px 7px}'
  + 'h2{font:600 15px/1.3 -apple-system,sans-serif;margin:28px 0 8px}.wrap{overflow:auto;max-width:100%;border:1px solid #e2e0da;border-radius:8px}'
  + 'table{border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{border:1px solid #e6e4de;padding:3px 7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:600px}th{background:#f6f5f2;color:#6b6b6b;font-weight:500;font-size:12px;text-align:center}td.n{text-align:right}td.e{color:#c0392b}td.b{text-align:center}'
  + '.cb{display:inline-block;width:13px;height:13px;border:1.5px solid #8a8f98;border-radius:3px;vertical-align:middle;text-align:center;font-size:11px;line-height:13px;color:#fff}.cb.on{background:#1e8449;border-color:#1e8449}'
  + '.chip{display:inline-flex;align-items:center;gap:5px;padding:1px 8px 1px 2px;border-radius:999px;background:#eef1f5}.chip i{width:16px;height:16px;border-radius:50%;background:#2a62d1;color:#fff;font:600 10px/16px sans-serif;text-align:center;font-style:normal}'
  + '.dd{display:inline-block;padding:0 8px;border-radius:999px;background:#e6eefc}.chart{margin:14px 0 0}.chart svg{max-width:100%;height:auto;border:1px solid #e2e0da;border-radius:8px}'
  + 'table.nogrid td{border-color:transparent}'
  + '@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#1e1e1e}th{background:#2a2a2a;color:#aaa}th,td,.wrap,.meta span{border-color:#3a3a3a}table.nogrid td{border-color:transparent}td[style*="background"]{color:#1f1f1f}}';

const SIDES = {t: 'top', r: 'right', b: 'bottom', l: 'left'};
/** A cell's inline style and content on the page: styles, borders, and its type drawn. */
export function cellHtml(cell, shown) {
  const x = shown.x ?? {};
  const deco = [cell.u ? 'underline' : '', cell.s || x.s ? 'line-through' : ''].filter(Boolean).join(' ');
  const color = x.c ?? cell.c ?? shown.c, fill = x.f ?? cell.f;
  const style = [cell.b || x.b ? 'font-weight:600' : '', cell.i || x.i ? 'font-style:italic' : '', deco ? 'text-decoration:' + deco : '', color ? 'color:' + color : '', fill ? 'background:' + fill : '', cell.a ? 'text-align:' + cell.a : '', cell.w ? 'white-space:normal;word-break:break-word' : '',
    ...[...(cell.bd ?? '')].map((k) => 'border-' + SIDES[k] + ':1px solid #1f1f1f')].filter(Boolean).join(';');
  let inner = esc(shown.t);
  if (cell.ty === 'checkbox') inner = '<span class="cb' + (shown.t === 'TRUE' ? ' on' : '') + '" role="img" aria-label="' + (shown.t === 'TRUE' ? 'Checked' : 'Not checked') + '">' + (shown.t === 'TRUE' ? '&#10003;' : '') + '</span>';
  else if (cell.ty === 'person' && shown.t) inner = '<span class="chip"><i>' + esc(shown.t.trim()[0]?.toUpperCase() ?? '') + '</i>' + esc(shown.t) + '</span>';
  else if (cell.ty === 'dropdown' && shown.t) inner = '<span class="dd">' + esc(shown.t) + '</span>';
  return {style, inner};
}
/** A sheet as a page of its own: the title, the date, then a table per tab with computed values. */
export function sheetPage(sheet, {title = 'Untitled spreadsheet', date = ''} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const all = computeSheet(sheet);
  const {values} = all;
  const computed = computedView(sheet, all);
  const tables = sheet.tabs.map((tab) => {
    const used = usedRange(tab);
    const c2 = Math.min(used?.c2 ?? 2, 60), r2 = Math.min(used?.r2 ?? 4, 2000);
    let html = '<tr><th></th>';
    for (let c = 0; c <= c2; c++) html += '<th style="min-width:' + ((tab.widths[colName(c)] ?? 100) - 14) + 'px">' + colName(c) + '</th>';
    html += '</tr>';
    for (let r = 0; r <= r2; r++) {
      html += '<tr><th>' + (r + 1) + '</th>';
      for (let c = 0; c <= c2; c++) {
        const key = addr(c, r);
        const cell = tab.cells[key] ?? {};
        const shown = computed[tab.id][key] ?? {t: '', k: 's'};
        const drawn = cellHtml(cell, shown);
        html += '<td' + (shown.k !== 's' && !cell.ty ? ' class="' + shown.k + '"' : '') + (drawn.style ? ' style="' + drawn.style + '"' : '') + '>' + drawn.inner + '</td>';
      }
      html += '</tr>';
    }
    const charts = (tab.charts ?? []).map((ch) => '<figure class="chart">' + chartSvg(chartData(sheet, tab, ch, values), ch) + '</figure>').join('');
    return (sheet.tabs.length > 1 ? '<h2>' + esc(tab.name) + '</h2>' : '') + '<div class="wrap"><table' + (tab.grid === false ? ' class="nogrid"' : '') + '>' + html + '</table></div>' + charts;
  }).join('\n');
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_STYLE + '</style></head><body>'
    + '<h1 class="title">' + esc(title) + '</h1>' + (when ? '<div class="meta"><span>' + esc(when) + '</span></div>' : '') + tables + '</body></html>';
}

/** The first cells of the first tab, computed, for the Artifacts page's card: {tab, rows: [[{t, k, b?, f?}]]}. */
export function sheetPreview(sheet, cols = 6, rows = 5) {
  const tab = sheet.tabs[0];
  const computed = computedView({...sheet, tabs: [tab]})[tab.id];
  const out = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const key = addr(c, r);
      const cell = tab.cells[key] ?? {};
      const shown = computed[key] ?? {t: '', k: 's'};
      row.push({t: shown.t.slice(0, 40), k: shown.k, ...(cell.b ? {b: true} : {}), ...(cell.i ? {i: true} : {}), ...(cell.u ? {u: true} : {}), ...(cell.c ? {c: cell.c} : {}), ...(cell.f ? {f: cell.f} : {}), ...(cell.ty ? {ty: cell.ty} : {})});
    }
    out.push(row);
  }
  return {tab: tab.name, tabs: sheet.tabs.length, rows: out, ...(tab.charts?.length ? {charts: tab.charts.length} : {})};
}

// --------------------------------------------------------------------- export

// Functions Excel files name with the _xlfn. prefix (added after Excel 2007).
const XLFN = new Set(['IFS', 'CONCAT', 'TEXTJOIN', 'MAXIFS', 'MINIFS', 'SWITCH', 'XLOOKUP', 'IFNA', 'XOR', 'DAYS', 'STDEV.S', 'STDEV.P', 'VAR.S', 'VAR.P', 'RANK.EQ']);
/** A formula as an Excel file writes it: without =, commas between arguments, newer functions prefixed. */
export function excelFormula(raw) {
  const src = String(raw).replace(/^=/, '');
  let toks;
  try { toks = tokenize(src); } catch { return src; }
  let out = '', at = 0;
  for (const tk of toks) {
    if (tk.t === 'fn' && XLFN.has(tk.v)) { out += src.slice(at, tk.s) + '_xlfn.' + src.slice(tk.s, tk.e); at = tk.e; }
    else if (tk.t === ',' && src[tk.s] === ';') { out += src.slice(at, tk.s) + ','; at = tk.e; }
    else if (tk.t === 'err' && !['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'].includes(tk.v)) { out += src.slice(at, tk.s) + '#VALUE!'; at = tk.e; }
  }
  return out + src.slice(at);
}
const xlsxOperand = (raw) => {
  if (raw[0] === '=') return excelFormula(raw);
  const v = literal(raw).v;
  return typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : '"' + String(v).replace(/"/g, '""') + '"';
};
const CELL_IS = {gt: 'greaterThan', gte: 'greaterThanOrEqual', lt: 'lessThan', lte: 'lessThanOrEqual', eq: 'equal', ne: 'notEqual', between: 'between', not_between: 'notBetween'};
/** A conditional format rule as an Excel cfRule: {attrs, body}. */
function xlsxRule(rule) {
  const range = parseRange(rule.range);
  const tl = addr(range.c1, range.r1);
  const f = (x) => '<formula>' + esc(x) + '</formula>';
  if (CELL_IS[rule.type]) return {attrs: 'type="cellIs" operator="' + CELL_IS[rule.type] + '"', body: f(xlsxOperand(rule.value)) + (rule.value2 ? f(xlsxOperand(rule.value2)) : '')};
  if (rule.type === 'contains') return {attrs: 'type="containsText" operator="containsText" text="' + esc(rule.value) + '"', body: f('NOT(ISERROR(SEARCH(' + xlsxOperand(rule.value) + ',' + tl + ')))')};
  if (rule.type === 'not_contains') return {attrs: 'type="notContainsText" operator="notContains" text="' + esc(rule.value) + '"', body: f('ISERROR(SEARCH(' + xlsxOperand(rule.value) + ',' + tl + '))')};
  if (rule.type === 'empty') return {attrs: 'type="containsBlanks"', body: f('LEN(TRIM(' + tl + '))=0')};
  if (rule.type === 'not_empty') return {attrs: 'type="notContainsBlanks"', body: f('LEN(TRIM(' + tl + '))>0')};
  if (rule.type === 'error') return {attrs: 'type="containsErrors"', body: f('ISERROR(' + tl + ')')};
  if (rule.type === 'formula') return {attrs: 'type="expression"', body: f(excelFormula(rule.formula))};
  if (rule.type === 'top' || rule.type === 'bottom') return {attrs: 'type="top10" rank="' + rule.count + '"' + (rule.type === 'bottom' ? ' bottom="1"' : '')};
  if (rule.type === 'duplicate') return {attrs: 'type="duplicateValues"'};
  const [a, b, c] = rule.colors;
  const cfvo = c ? '<cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/>' : '<cfvo type="min"/><cfvo type="max"/>';
  return {attrs: 'type="colorScale"', body: '<colorScale>' + cfvo + [a, b, c].filter(Boolean).map((x) => '<color rgb="FF' + x.slice(1).toUpperCase() + '"/>').join('') + '</colorScale>'};
}
/**
 * A sheet as an Excel workbook (.xlsx): every tab with its values, formulas (with what they come
 * to), looks, number formats, column widths, frozen panes, gridlines, conditional formats and
 * dropdown lists. Charts are not written (they stay in Vertex).
 */
export function sheetXlsx(input, {title = ''} = {}) {
  const sheet = parseSheet(sheetText(input));
  // Excel takes tab names of 31 characters at most; references follow the shorter name.
  for (const tab of sheet.tabs) if (tab.name.length > 31) renameTab(sheet, tab, tab.name.slice(0, 31).trim());
  const computed = computeSheet(sheet);
  const sheets = sheet.tabs.map((tab) => {
    const values = computed.values[tab.id] ?? {}, hints = computed.hints[tab.id] ?? {};
    const cells = [];
    const lists = new Map();
    for (const [key, cell] of Object.entries(tab.cells)) {
      const p = parseAddr(key);
      const v = values[key];
      const isF = typeof cell.v === 'string' && cell.v[0] === '=' && cell.v.length > 1;
      const s = {b: cell.b, i: cell.i, u: cell.u, s: cell.s, color: cell.c, fill: cell.f, align: cell.a, wrap: cell.w, borders: cell.bd, numFmt: typeof v === 'number' ? excelFormat(cell, hints[key]) : cell.n === 'text' ? '@' : null};
      const look = Object.values(s).some((x) => x) ? s : null;
      const value = v === undefined || v === null ? null : isErr(v) ? {error: v.code} : v;
      if (value === null && !look && !isF) continue;
      cells.push({c: p.c, r: p.r, v: value, ...(isF ? {f: excelFormula(cell.v)} : {}), ...(look ? {s: look} : {})});
      if (cell.ty === 'dropdown' && cell.opts?.length) { const k = JSON.stringify(cell.opts); if (!lists.has(k)) lists.set(k, []); lists.get(k).push(key); }
    }
    const widths = {};
    const used = usedRange(tab);
    for (let c = 0; c <= Math.max(used?.c2 ?? 0, ...Object.keys(tab.widths).map(colIndex)); c++) widths[c] = tab.widths[colName(c)] ?? 100;
    return {name: tab.name, cells, widths, freeze: tab.freeze, grid: tab.grid,
      cf: (tab.cf ?? []).map((rule) => ({sqref: rule.range, rule: xlsxRule(rule), ...(rule.s ? {dxf: {fill: rule.s.f, color: rule.s.c, b: rule.s.b, i: rule.s.i, s: rule.s.s}} : {})})),
      lists: [...lists].map(([k, keys]) => ({sqref: keys.join(' '), options: JSON.parse(k)}))};
  });
  return writeXlsx({sheets, title});
}
/** One tab as CSV: what each cell shows (values, never formulas), quoted where needed. */
export function sheetCsv(sheet, tabKey) {
  const tab = findTab(sheet, tabKey) ?? sheet.tabs[0];
  const view = computedView(sheet)[tab.id] ?? {};
  const used = usedRange(tab);
  if (!used) return '';
  const lines = [];
  for (let r = 0; r <= used.r2; r++) {
    const row = [];
    for (let c = 0; c <= used.c2; c++) { const t = view[addr(c, r)]?.t ?? ''; row.push(/[",\n\r]/.test(t) || /^\s|\s$/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t); }
    lines.push(row.join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

// --------------------------------------------------------------------- import

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const GOOGLE_TIMEOUT = 20_000;

/** File bytes as text: UTF-8 (a BOM dropped), or Latin-1 when they are not UTF-8. */
export function decodeText(buf) {
  const utf8 = new TextDecoder('utf-8', {fatal: false}).decode(buf).replace(/^\ufeff/, '');
  return utf8.includes('\ufffd') ? buf.toString('latin1') : utf8;
}
/** CSV or TSV text as rows (quoted fields may hold the delimiter, newlines and doubled quotes). The delimiter is guessed when not given. */
export function parseDelimited(text, delim) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!delim) {
    const head = src.slice(0, src.indexOf('\n') < 0 ? src.length : src.indexOf('\n'));
    const count = (ch) => head.split(ch).length - 1;
    delim = count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  }
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0, cells = 0;
  const end = () => { row.push(cell); cell = ''; if (++cells > MAX_CELLS * 2) throw bad('This file has too many cells.'); };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === delim) { end(); i++; continue; }
    if (ch === '\n') { end(); rows.push(row); row = []; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { end(); rows.push(row); }
  while (rows.length && rows.at(-1).every((v) => v === '')) rows.pop();
  return rows;
}
/** A Google Sheets link as its CSV export link; null when it is not a Google Sheets link. */
export function googleCsvUrl(link) {
  let u;
  try { u = new URL(String(link ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null;
  const m = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,})/.exec(u.pathname);
  if (!m) return null;
  const gid = /(?:^|[#&?])gid=(\d+)/.exec(u.hash)?.[1] ?? u.searchParams.get('gid');
  return 'https://docs.google.com/spreadsheets/d/' + m[1] + '/export?format=csv' + (gid && /^\d+$/.test(gid) ? '&gid=' + gid : '');
}
const NOT_PUBLIC = 'This Google Sheet is not public. In Google Sheets, choose Share, then General access: Anyone with the link (Viewer), and import it again; or download it as CSV and import the file.';
/** The CSV of a public Google Sheet, fetched here: docs.google.com (and its googleusercontent.com downloads) only, 20 s, 20 MB. */
export async function fetchGoogleCsv(link, fetchImpl = globalThis.fetch) {
  let url = googleCsvUrl(link);
  if (!url) throw bad('That is not a Google Sheets link. It looks like https://docs.google.com/spreadsheets/d/.../edit');
  const signal = AbortSignal.timeout(GOOGLE_TIMEOUT);
  let response;
  try {
    for (let hop = 0; ; hop++) {
      response = await fetchImpl(url, {redirect: 'manual', signal, headers: {accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1'}});
      if (response.status < 300 || response.status >= 400) break;
      const next = response.headers.get('location');
      if (!next || hop >= 5) throw bad('Google Sheets did not send the sheet.', 502);
      const to = new URL(next, url);
      if (to.protocol !== 'https:') throw bad(NOT_PUBLIC);
      if (to.hostname === 'accounts.google.com' || /ServiceLogin|signin/i.test(to.pathname)) throw bad(NOT_PUBLIC);
      if (to.hostname !== 'docs.google.com' && !to.hostname.endsWith('.googleusercontent.com')) throw bad(NOT_PUBLIC);
      url = to.href;
    }
  } catch (e) {
    if (e?.status) throw e;
    throw bad(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'Google Sheets did not answer within 20 seconds.' : 'Google Sheets could not be reached.', 502);
  }
  if (response.status === 401 || response.status === 403) throw bad(NOT_PUBLIC);
  if (response.status === 404) throw bad('There is no Google Sheet at that link (or its tab is gone).');
  if (!response.ok) throw bad('Google Sheets answered ' + response.status + '.', 502);
  if (/text\/html/i.test(response.headers.get('content-type') ?? '')) throw bad(NOT_PUBLIC);
  if (Number(response.headers.get('content-length')) > MAX_IMPORT_BYTES) throw bad('The sheet is larger than 20 MB.');
  const chunks = [];
  let size = 0;
  try {
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_IMPORT_BYTES) { await reader.cancel().catch(() => {}); throw bad('The sheet is larger than 20 MB.'); }
        chunks.push(Buffer.from(value));
      }
    } else chunks.push(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    if (e?.status) throw e;
    throw bad('Google Sheets did not send the whole sheet.', 502);
  }
  const buf = Buffer.concat(chunks);
  if (buf.length > MAX_IMPORT_BYTES) throw bad('The sheet is larger than 20 MB.');
  const text = decodeText(buf);
  if (/^\s*<(?:!doctype|html)/i.test(text)) throw bad(NOT_PUBLIC);
  return text;
}
/** A value of an Excel cell as a raw input: text that would read as a number or a formula is kept as text. */
function xlsxRaw(v) {
  if (typeof v !== 'string') return rawOf(v);
  if (!v) return '';
  if (v[0] === '=') return v.length > 1 ? v.replace(/_xl(?:fn|ws)\./gi, '') : "'" + v;
  return typeof literal(v).v === 'string' && v[0] !== "'" ? v : "'" + v;
}
/** An Excel cell look (xlsx.js cellStyles) as a Vertex cell style. */
export function lookStyle(look = {}) {
  const out = cleanStyle({b: look.b, i: look.i, u: look.u, s: look.s, c: look.color, f: look.fill, a: look.align, w: look.wrap, bd: look.borders});
  const code = look.numFmt;
  if (code === '@') out.n = 'text';
  else if (code === 'yyyy-mm-dd' || code === 'yyyy\\-mm\\-dd') out.n = 'date';
  else if (code && code !== 'General') { out.n = 'custom'; out.p = cleanPattern(code); }
  return out;
}
/** The tabs a file or a link brings: [{name, rows (raw inputs), looks?, widths?, freeze?, grid?, lists?}]. */
export function importTabs({filename = '', bytes}) {
  const name = String(filename).split(/[\\/]/).pop() ?? '';
  const ext = (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? '').toLowerCase();
  const base = name.replace(/\.[A-Za-z0-9]+$/, '') || 'Imported';
  const isZip = bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (ext === 'xlsx' || ext === 'xlsm' || (isZip && !['csv', 'tsv', 'txt'].includes(ext))) {
    return readXlsx(bytes, {looks: true}).map((t) => ({name: t.name, rows: t.rows.map((row) => row.map(xlsxRaw)), looks: t.looks, widths: t.widths, freeze: t.freeze, grid: t.grid, lists: t.lists}));
  }
  if (ext === 'xls') throw bad('Old Excel files (.xls) cannot be read: save it as .xlsx or CSV and import it again.');
  if (!['csv', 'tsv', 'txt', ''].includes(ext)) throw bad('Import a CSV, TSV or Excel (.xlsx) file.');
  return [{name: base, rows: parseDelimited(decodeText(bytes), ext === 'tsv' ? '\t' : undefined)}];
}
/** Whether a sheet has nothing in it yet (no value, no chart). */
export const isEmptySheet = (sheet) => sheet.tabs.every((t) => !Object.values(t.cells).some((c) => c.v) && !(t.charts ?? []).length);
/**
 * Tabs imported into a sheet: mode replace (the sheet becomes the imported tabs) or new-tab
 * (added after the others). Rows and columns past the limits are left out. -> {tab (the first
 * imported tab id), truncated}.
 */
export function importIntoSheet(sheet, tabs, mode = 'new-tab') {
  let truncated = false;
  const room = MAX_CELLS - (mode === 'replace' ? 0 : countCells(sheet));
  if (room <= 0) throw bad('This sheet is full (' + MAX_CELLS.toLocaleString('en-US') + ' cells): import into a new spreadsheet.');
  let left = room;
  const made = [];
  if (mode === 'replace') sheet.tabs = [];
  for (const t of tabs) {
    if (sheet.tabs.length >= MAX_TABS) { truncated = true; break; }
    const tab = cleanTab({name: 'x'});
    tab.name = uniqueName(sheet, t.name);
    sheet.tabs.push(tab);
    made.push(tab);
    const rows = t.rows.slice(0, MAX_ROWS);
    if (t.rows.length > MAX_ROWS) truncated = true;
    rows.forEach((row, r) => {
      if (row.length > MAX_COLS) truncated = true;
      row.slice(0, MAX_COLS).forEach((v, c) => {
        const raw = rawOf(v);
        if (!raw) return;
        if (left <= 0) { truncated = true; return; }
        left--;
        setCell(tab, c, r, raw);
      });
    });
    // An Excel file's looks, column widths, frozen panes, gridlines and list dropdowns come too.
    for (const [key, look] of Object.entries(t.looks ?? {})) {
      const p = parseAddr(key);
      if (!p) continue;
      const style = lookStyle(look);
      if (!Object.keys(style).length) continue;
      if (!tab.cells[key] && left-- <= 0) { truncated = true; continue; }
      tab.cells[key] = {...(tab.cells[key] ?? {}), ...style};
      tab.rows = Math.max(tab.rows, p.r + 1); tab.cols = Math.max(tab.cols, p.c + 1);
    }
    for (const [c, px] of Object.entries(t.widths ?? {})) if (Number(c) < MAX_COLS) tab.widths[colName(Number(c))] = clampInt(px, 30, 600, 100);
    const freeze = cleanFreeze(t.freeze);
    if (freeze) tab.freeze = freeze;
    if (t.grid === false) tab.grid = false;
    for (const list of t.lists ?? []) {
      const opts = cleanOptions(list.options);
      if (!opts.length) continue;
      for (const part of String(list.sqref).split(/\s+/).slice(0, 50)) {
        const range = parseRange(part);
        if (!range || (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > 5000) continue;
        styleRange(tab, {...range, r2: Math.min(range.r2, tab.rows - 1 + 50)}, {ty: 'dropdown', opts});
      }
    }
  }
  if (!sheet.tabs.length) sheet.tabs.push(cleanTab({name: 'Sheet1'}));
  return {tab: made[0]?.id ?? sheet.tabs[0].id, truncated};
}

// ------------------------------------------------------------------ the kind

export const SHEET_DESCRIPTION = 'Sheets: a live spreadsheet the person edits with you (tabs, formulas computed by Vertex, formats, conditional formats, charts, comments; it downloads as .xlsx). Use it for tables of numbers, budgets, trackers, models and lists people keep updating. Before you make or substantially change one, read its guide artifact-sheet (the skill tool, or the artifact tool with action guide). '
  + 'create {title, tabs: [{name, rows}]}: rows of raw inputs (text, numbers, or formulas starting with =) from A1. '
  + 'read {id} gives each tab as lines of cells (address, raw input, => what a formula comes to, {format}), its frozen panes, charts and rules with their ids, and the open comment threads. Read before you edit: the person may have changed it. '
  + 'edit {id, ops, label}, ops in order, tab by name: set_cells {cells: {"B9": "=SUM(B2:B8)"}}, set_range {start, rows}, clear {range}, copy {from: "D2", to: "D3:D40"} (fills formulas down, references follow), sort {range, by: [{column, desc}], header}, '
  + 'insert_rows|delete_rows {at (row number), count}, insert_cols|delete_cols {at (letter), count}, add_tab {name, rows?}, rename_tab, delete_tab, '
  + 'format {range, bold, italic, underline, strike, color, fill (#rrggbb), align, wrap, borders: all|outer|bottom|none, number: general|number|percent|currency|date|text, decimals, currency, pattern ("#,##0.0", "0%", "d mmm yyyy", "#,##0;[Red](#,##0)"), width (px)}, '
  + 'set_type {range, type: checkbox|date|person|dropdown|none, options}, add_chart {range, chart_type: bar|hbar|stacked|line|area|scatter|pie|donut, title, anchor}, update_chart {chart, ...}, delete_chart {chart}, '
  + 'add_rule {range, rule: gt|gte|lt|lte|eq|ne|between|not_between|contains|not_contains|empty|not_empty|error|formula|top|bottom|duplicate|scale, value, value2, formula ("=$D2>100", relative to the range\'s first cell), count, colors (scale), fill, color, bold}, delete_rule {rule}, freeze {frozen_rows, frozen_cols}, gridlines {show}. '
  + 'The edit result lists any formula errors with why: fix them. Functions: ' + FUNCTION_NAMES.join(', ') + '. '
  + 'guide {id, stops: [{range: "\'Tab\'!B2:B9", say}]} shows the person a walkthrough on the open sheet when they ask how a figure comes about or where something is. '
  + 'reply {id, comment, text, resolve} answers a comment thread. Every edit is a version the person can go back to.';

function sheetResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this spreadsheet as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you made or changed.', ...extra};
}
const cellLine = (blockId, quote) => {
  if (!blockId) return '';
  return ' at cell ' + blockId + (quote ? ' (which shows "' + oneLine(quote, 300) + '")' : '');
};

/** "'Tab'!B2:B9", "Tab!B2" or "B2" (the default tab) -> {tab, range: {c1, r1, c2, r2}}; null when it is not one. */
export function qualifiedRange(sheet, text, fallback = sheet.tabs[0]) {
  const t = String(text ?? '').trim();
  const m = /^(?:'((?:[^']|'')+)'|([^!']+))!(.+)$/.exec(t);
  const tab = m ? findTab(sheet, (m[1] ?? m[2]).replace(/''/g, "'")) : fallback;
  const range = parseRange((m ? m[3] : t).replace(/\$/g, ''));
  return tab && range ? {tab, range} : null;
}
/** A walkthrough's stops, cleaned: [{tab (id), range ("B2:B9"), say}], at most 30, each said in at most 600 characters. */
export function cleanStops(sheet, stops) {
  if (!Array.isArray(stops) || !stops.length) throw bad('A guide needs stops: [{range, say}].');
  return stops.slice(0, 30).map((x, i) => {
    const at = qualifiedRange(sheet, x?.range);
    if (!at) throw bad('Stop ' + (i + 1) + ': range is a cell or a range, as \'Tab\'!B2:B9 (the tabs: ' + sheet.tabs.map((t) => t.name).join(', ') + ').');
    const say = oneLine(x?.say, 600);
    if (!say) throw bad('Stop ' + (i + 1) + ': say what to look at, in a sentence.');
    return {tab: at.tab.id, range: addr(at.range.c1, at.range.r1) + (at.range.c1 === at.range.c2 && at.range.r1 === at.range.r2 ? '' : ':' + addr(at.range.c2, at.range.r2)), say};
  });
}
const FIX_NOTE = 'Find the cause: a cell may show an error only because it reads one that does, so fix the formula where the error begins and leave the cells that only pass it on. Check every reference of a formula you fix (a wrong range can show no error). '
  + 'Do not hide an error behind IFERROR or overwrite a formula with a typed value. If the cause is a typed value, an empty input cell, or you cannot tell what a formula was meant to do, write nothing: say what you found in the chat and ask. Leave a #N/A of a lookup whose value is not there when that is meant, and say so.';

export function createKind({service, where, ask, comments, fetch: fetchImpl} = {}) {
  // Walkthroughs the agent shows, by artifact id: the open editors show the newest once.
  const guides = new Map();
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
    return {view: out.artifact, sheet: parseSheet(out.bytes.toString('utf8'))};
  }
  const stampOf = async (view) => view.revision + '.' + (comments ? await comments.stamp(view.id) : '0') + '.' + (guides.get(view.id)?.seq ?? 0);
  async function create({title, tabs, projectId = '', sessionId, author, label}) {
    const sheet = tabs ? sheetFromTabs(tabs) : parseSheet(null);
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled spreadsheet', type: TYPE, content: sheetText(sheet), projectId, sessionId, author, label});
    if (sessionId && comments) await comments.setSession(view.id, sessionId);
    return view;
  }
  /** "'Tab'!A1" of a comment's anchor (tab id ! address). */
  const anchorOf = (sheet, blockId) => {
    const [tabId, cell] = String(blockId ?? '').split('!');
    const tab = sheet.tabs.find((t) => t.id === tabId);
    return tab && cell ? quoteName(tab.name) + cell : String(blockId ?? '');
  };

  function tool() {
    return {
      name: TOOL,
      description: SHEET_DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'guide', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the spreadsheet id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        tabs: {type: 'array', description: 'create: the tabs, each a name and rows of raw inputs from A1.', items: {type: 'object', additionalProperties: false, properties: {
          name: {type: 'string', required: true},
          rows: {type: 'array', items: {type: 'array', items: {type: 'json'}}},
        }}},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['set_cells', 'set_range', 'clear', 'copy', 'sort', 'insert_rows', 'delete_rows', 'insert_cols', 'delete_cols', 'add_tab', 'rename_tab', 'delete_tab', 'format', 'set_type', 'add_chart', 'update_chart', 'delete_chart', 'add_rule', 'delete_rule', 'freeze', 'gridlines']},
          tab: {type: 'string', description: 'The tab name (may be left out when there is one tab).'},
          cells: {type: 'object', additionalProperties: true, description: 'set_cells: {"A1": value}.'},
          start: {type: 'string', description: 'set_range: the top-left cell.'},
          rows: {type: 'array', description: 'set_range, add_tab: rows of raw inputs.', items: {type: 'array', items: {type: 'json'}}},
          range: {type: 'string', description: 'clear, format, set_type, add_chart: A1 or A1:C9.'},
          at: {type: 'json', description: 'insert_*, delete_*: a row number, or a column letter.'},
          count: {type: 'number'},
          name: {type: 'string', description: 'add_tab, rename_tab: the tab name.'},
          bold: {type: 'boolean'}, italic: {type: 'boolean'}, underline: {type: 'boolean'},
          borders: {type: 'string', enum: BORDER_MODES},
          type: {type: 'string', enum: [...CELL_TYPES, 'none'], description: 'set_type: the cell type.'},
          options: {type: 'array', items: {type: 'string'}, description: 'set_type dropdown: the choices.'},
          chart_type: {type: 'string', enum: CHART_TYPES}, title: {type: 'string', description: 'add_chart: the chart title.'},
          anchor: {type: 'string', description: 'add_chart: the cell the chart sits on.'}, chart: {type: 'string', description: 'delete_chart: the chart id.'},
          color: {type: 'string'}, fill: {type: 'string'},
          align: {type: 'string', enum: ['left', 'center', 'right']},
          number: {type: 'string', enum: NUMBER_FORMATS},
          decimals: {type: 'number'}, currency: {type: 'string'}, width: {type: 'number', description: 'format: column width in px; update_chart: chart width.'}, height: {type: 'number', description: 'update_chart: chart height in px.'},
          strike: {type: 'boolean'}, wrap: {type: 'boolean', description: 'format: wrap long text in the cell.'}, pattern: {type: 'string', description: 'format: a number pattern, as "#,##0.00", "0.0%", "d mmm yyyy", "#,##0,\\"K\\"".'},
          from: {type: 'string', description: 'copy: the cells to copy, as D2 or A2:C2.'}, to: {type: 'string', description: 'copy: where they go, as D3:D40 (the source repeats over it).'},
          by: {type: 'array', description: 'sort: the columns to sort by, in order.', items: {type: 'object', additionalProperties: false, properties: {column: {type: 'string', required: true}, desc: {type: 'boolean'}}}},
          header: {type: 'boolean', description: 'sort: the range\'s first row is a header and stays.'},
          rule: {type: 'string', description: 'add_rule: the test (gt, between, contains, formula, top, scale...); delete_rule: the rule id.'},
          value: {type: 'json', description: 'add_rule: the value to compare with (a number, a text, or a formula as "=$B$1").'}, value2: {type: 'json', description: 'add_rule between: the second value.'},
          formula: {type: 'string', description: 'add_rule formula: a test written for the range\'s first cell, as "=$D2>100".'},
          colors: {type: 'array', items: {type: 'string'}, description: 'add_rule scale: 2 or 3 colours, low to high.'},
          frozen_rows: {type: 'number', description: 'freeze: rows kept in view at the top (0 for none).'}, frozen_cols: {type: 'number', description: 'freeze: columns kept in view at the left.'},
          show: {type: 'boolean', description: 'gridlines: false hides them (dashboards).'},
        }}},
        stops: {type: 'array', description: 'guide: the walkthrough, in order: each the cells it lights and one short sentence.', items: {type: 'object', additionalProperties: false, properties: {
          range: {type: 'string', required: true, description: "Cells, as 'Tab'!B2:B9 or B2 (the first tab)."},
          say: {type: 'string', required: true, description: 'One idea in at most 25 words, its point first, naming things by their labels.'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Sheets need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const view = await create({title: args.title, tabs: Array.isArray(args.tabs) && args.tabs.length ? args.tabs : null, projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          return sheetResult(view);
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, sheet} = await load(id);
          const open = comments ? (await comments.list(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, cell: anchorOf(sheet, c.blockId), messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))})) : [];
          return {id, title: view.title, version: view.version, tabs: readView(sheet), openComments: open};
        }
        if (args.action === 'edit') {
          let touched = [];
          let computed = null;
          const out = await store().transform(id, (before, view) => {
            if (view.type !== TYPE || !isSheetText(before)) throw bad('This artifact is not a spreadsheet: use the artifact tool.');
            const sheet = parseSheet(before);
            touched = applyAgentOps(sheet, args.ops);
            computed = {sheet, values: computedView(sheet)};
            return sheetText(sheet);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          // The formulas it wrote, computed: the agent sees its errors at once.
          const errors = [];
          if (computed) for (const tab of computed.sheet.tabs) for (const [key, shown] of Object.entries(computed.values[tab.id])) if (shown.k === 'e' && errors.length < 20) errors.push(quoteName(tab.name) + key + ' ' + tab.cells[key]?.v + ' => ' + shown.t + (shown.why ? ': ' + shown.why : ''));
          return sheetResult(view, {changed: touched.slice(0, 50), ...(errors.length ? {errors} : {})});
        }
        if (args.action === 'guide') {
          const {view, sheet} = await load(id);
          const stops = cleanStops(sheet, args.stops);
          const seq = (guides.get(id)?.seq ?? 0) + 1;
          guides.set(id, {seq, at: new Date().toISOString(), stops});
          return {sheet: {id, title: view.title}, shown: true, stops: stops.length, note: 'The walkthrough is on the sheet, for the person to step through. Say so in a line; do not repeat its stops in the chat.'};
        }
        if (args.action === 'reply') {
          if (!comments) throw new Error('Comments are not available.');
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {sheet: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit, guide or reply.');
      },
    };
  }

  function routes(route, body) {
    const full = async (view, sheet) => ({stamp: await stampOf(view), artifact: view, sheet, computed: computedView(sheet)});
    route('/api/artifacts/sheet', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      // An earlier version, computed (version history): read only, no stamp.
      if (url.searchParams.get('version')) {
        const old = await store().bytes(id, Number(url.searchParams.get('version')));
        if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        const sheet = parseSheet(old.bytes.toString('utf8'));
        return {version: old.number, sheet, computed: computedView(sheet)};
      }
      const {view, sheet} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {...await full(view, sheet), comments: comments ? await comments.list(id) : [], sessionId: (comments ? await comments.sessionOf(id) : null) ?? view.sessionId ?? null, ...(guides.has(id) ? {guide: guides.get(id)} : {})};
    });
    // Download: the whole workbook as .xlsx, or one tab as .csv (what the cells show).
    route('/api/artifacts/sheet/export', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const version = url.searchParams.get('version');
      let sheet, view;
      if (version) {
        const old = await store().bytes(id, Number(version));
        if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        sheet = parseSheet(old.bytes.toString('utf8')); view = old.artifact;
      } else ({sheet, view} = await load(id));
      const base = (oneLine(view.title, 120) || 'Spreadsheet').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim() || 'Spreadsheet';
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
      let bytes, type, name;
      if (format === 'csv') {
        const tab = findTab(sheet, url.searchParams.get('tab')) ?? sheet.tabs[0];
        bytes = Buffer.from('\ufeff' + sheetCsv(sheet, tab.id), 'utf8'); type = 'text/csv; charset=utf-8'; name = base + (sheet.tabs.length > 1 ? ' - ' + tab.name.replace(/[\\/:*?"<>|]/g, ' ') : '') + '.csv';
      } else { bytes = sheetXlsx(sheet, {title: view.title}); type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; name = base + '.xlsx'; }
      const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
      return new Response(bytes, {headers: {'content-type': type, 'content-disposition': 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(name), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff'}});
    });
    // How a cell's figure comes about: its formula's parts, named and computed, and its error explained.
    route('/api/artifacts/sheet/explain', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const version = url.searchParams.get('version');
      const sheet = version ? parseSheet((await store().bytes(id, Number(version))).bytes.toString('utf8')) : (await load(id)).sheet;
      const out = explainCell(sheet, url.searchParams.get('tab'), url.searchParams.get('cell'));
      if (!out) throw bad('There is no such cell.', 404);
      return out;
    });
    route('/api/artifacts/sheet/functions', ['GET'], async () => ({functions: FUNCTION_NAMES.map((name) => ({name, help: FUNCTION_HELP[name]}))}));
    route('/api/artifacts/sheet/create', ['POST'], async (request) => {
      const input = await body(request);
      const view = await create({title: input.title, tabs: Array.isArray(input.tabs) && input.tabs.length ? input.tabs : null, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      const {sheet} = await load(view.id);
      return {...await full(view, sheet), comments: []};
    });
    route('/api/artifacts/sheet/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view, sheet = null;
      if (Array.isArray(input.ops) && input.ops.length) {
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
          sheet = parseSheet(before);
          applyEditorOps(sheet, input.ops);
          return sheetText(sheet);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !sheet) { const got = await load(id); view ??= got.view; sheet ??= got.sheet; }
      return full(view, sheet);
    });
    // Import (a person's edit, a version): a CSV, TSV or Excel file, or a public Google Sheets link.
    route('/api/artifacts/sheet/import', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      await load(id);
      let tabs, source;
      if (typeof input.url === 'string' && input.url.trim()) {
        const text = await fetchGoogleCsv(input.url, fetchImpl ?? globalThis.fetch);
        tabs = [{name: 'Google Sheet', rows: parseDelimited(text, ',')}];
        source = 'a Google Sheet';
      } else {
        if (typeof input.base64 !== 'string' || !input.base64) throw bad('Send a file (filename, base64) or a Google Sheets link (url).');
        if (input.base64.length > Math.ceil(MAX_IMPORT_BYTES / 3) * 4 + 8) throw bad('The file is larger than 20 MB.');
        const bytes = Buffer.from(input.base64, 'base64');
        if (bytes.length > MAX_IMPORT_BYTES) throw bad('The file is larger than 20 MB.');
        tabs = importTabs({filename: input.filename, bytes});
        source = oneLine(String(input.filename ?? '').split(/[\\/]/).pop(), 80) || 'a file';
      }
      if (!tabs.some((t) => t.rows.some((row) => row.some((v) => v !== '' && v !== null)))) throw bad('There is nothing to import: the file has no cells.');
      let sheet = null, result = null, mode = null;
      const out = await store().transform(id, (before, v) => {
        if (v.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        sheet = parseSheet(before);
        mode = input.mode === 'replace' || input.mode === 'new-tab' ? input.mode : isEmptySheet(sheet) ? 'replace' : 'new-tab';
        result = importIntoSheet(sheet, tabs, mode);
        return sheetText(sheet);
      }, {author: 'person', label: 'Imported ' + source});
      return {...await full(out.view, sheet), tab: result.tab, mode, ...(result.truncated ? {truncated: true} : {})};
    });
    // A chart as an SVG image.
    route('/api/artifacts/sheet/chart', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const version = url.searchParams.get('version');
      let sheet;
      if (version) {
        const old = await store().bytes(id, Number(version));
        if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        sheet = parseSheet(old.bytes.toString('utf8'));
      } else sheet = (await load(id)).sheet;
      const svg = sheetChartSvg(sheet, url.searchParams.get('tab'), url.searchParams.get('chart'));
      if (!svg) throw bad('There is no such chart.', 404);
      return new Response(svg, {headers: {'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'"}});
    });
    route('/api/artifacts/sheet/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
      const text = sheetText(parseSheet(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route('/api/artifacts/sheet/comment', ['POST'], async (request) => {
      if (!comments) throw bad('Comments are not available.', 503);
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, sheet} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const tab = findTab(sheet, input.tab);
        const p = parseAddr(input.cell);
        if (!tab || !p) throw bad('A comment needs a tab and a cell.');
        thread = await comments.add(id, {blockId: tab.id + '!' + addr(p.c, p.r), quote: typeof input.quote === 'string' ? input.quote : '', text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Sheet comment] ' + (name || 'The person') + ' mentioned you in a comment on the spreadsheet "' + view.title + '" (sheet id ' + id + ')' + cellLine(anchorOf(sheet, thread.blockId), thread.quote) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the spreadsheet (sheet tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await comments.list(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route('/api/artifacts/sheet/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, sheet} = await load(id);
      let text = String(input.text ?? '').trim().slice(0, 8000);
      const tab = findTab(sheet, input.tab);
      const box = tab && typeof input.range === 'string' ? parseRange(input.range) : null;
      const range = box ? quoteName(tab.name) + input.range.trim().toUpperCase() : '';
      if (input.fix === true) {
        // "Ask Vertex to fix": the errors of the selected cells, with why each shows, and how to go about it.
        if (!box) throw bad('Select the cells to fix.');
        const view2 = computedView(sheet)[tab.id] ?? {};
        const errs = [];
        for (let r = box.r1; r <= box.r2 && errs.length < 8; r++) for (let c = box.c1; c <= box.c2 && errs.length < 8; c++) {
          const k = addr(c, r), shown = view2[k];
          if (shown?.k === 'e') errs.push(quoteName(tab.name) + k + ' ' + (tab.cells[k]?.v ?? '') + ' shows ' + shown.t + (shown.why ? ': ' + shown.why : ''));
        }
        if (!errs.length) throw bad('These cells show no error any more.');
        text = 'Fix the errors in these cells.' + (text ? ' ' + text : '') + '\n\n' + errs.join('\n') + '\n\n' + FIX_NOTE;
      }
      if (!text) throw bad('Say what to do.');
      const asked = await ask(view, '[Sheet request] About the spreadsheet "' + view.title + '" (sheet id ' + id + ')' + (range ? ', with ' + range + ' selected' : '') + ':\n\n' + text
        + '\n\nRead the spreadsheet (sheet tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {sheet} = await load(id); return sheetPreview(sheet); } catch { return null; }
  }
  function page(text, {title, date} = {}) {
    if (!isSheetText(text)) return null;
    return sheetPage(parseSheet(text), {title, date});
  }
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page, load, create};
}

