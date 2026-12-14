/**
 * artifacts/kinds/data.js: the Data kind, as Claude's Data: a dashboard built from datasets.
 * A version is JSON:
 *
 *   {format: 'vx-data', v: 1,
 *    datasets: [{id, name, columns: [{name, type: number|text|date}], rows: [[cell, ...], ...]}],
 *    widgets: [{id, kind: kpi|bar|line|area|pie|scatter|table|text, title, dataset, x, y: [columns],
 *               agg: sum|avg|count|min|max|none, groupBy, filter: [{column, op, value}], sort, limit,
 *               format, w (1-4 grid columns), h (1-4 rows), text (Markdown, text widgets)}],
 *    filters: [{id, dataset, column, values: [selected values; none: all]}],
 *    layout: '' (not chosen yet) | dashboard | analysis | scrolly | short,
 *    intro: Markdown above an analysis or a scrollyteller,
 *    sections: [{id, heading, text (Markdown), widgets: [widget ids]}]   (analysis: read top to bottom)
 *    steps: [{id, heading, text (Markdown), widget (one widget id)}]     (scrolly: the sticky chart per step)
 *    short: {headline, takeaway, widget, source}                       (short: one chart, 1080x1350)
 *    theme: {name, colors: {background, text, primary, secondary, accent, muted}, fonts: {heading, body}}
 *           (a copy of the artifact's design system, kept so the shared page follows it)}
 *
 * Widgets are the pool of charts: the dashboard shows them all on its grid, the other layouts
 * place them through their sections, steps or short.
 *
 * The server computes every widget's result with the code below (computeWidget) and answers it
 * with the dashboard; the web editor (data.client.js), the native one (DataEditorView.swift), the
 * page and the card thumbnail only draw those results. The agent works with the `dashboard`
 * tool (create, read, edit, query, reply); the person edits widgets, filters and datasets in the
 * editor (POST /api/artifacts/data/ops), comments on a widget and asks the agent.
 *
 *   GET  /api/artifacts/data?id=&stamp=     {data, results, svgs, stamp, artifact, comments, sessionId} (or {same: true})
 *   POST /api/artifacts/data/create         {title?, projectId?, csv?, name?} -> a new dashboard
 *   POST /api/artifacts/data/ops            {id, ops, title?}: the person's edits (the agent's op names)
 *   POST /api/artifacts/data/restore        {id, version}
 *   POST /api/artifacts/data/comment        {id, action: add|reply|resolve|reopen|delete, widgetId?, ...}
 *   POST /api/artifacts/data/ask            {id, text, widgetId?}
 *   POST /api/artifacts/data/source         {id, filename, base64} a CSV, TSV or .xlsx file -> new datasets
 *   POST /api/artifacts/data/format         {id, format: dashboard|analysis|scrolly|short, build?} (build: the agent builds it)
 */
import { randomBytes } from 'node:crypto';
import { blocksHtml, mdBlocks, MENTION } from '../docs.js';

export const TYPE = 'data';
export const TOOL = 'dashboard';
export const FORMAT = 'vx-data';
export const WIDGET_KINDS = ['kpi', 'bar', 'line', 'area', 'pie', 'scatter', 'table', 'text'];
export const AGGS = ['sum', 'avg', 'count', 'min', 'max', 'none'];
export const FILTER_OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'in'];
export const COLUMN_TYPES = ['number', 'text', 'date'];
export const FORMATS = ['auto', 'integer', 'decimal', 'compact', 'percent', 'currency'];
export const LAYOUTS = ['dashboard', 'analysis', 'scrolly', 'short'];
export const LAYOUT_NAMES = {dashboard: 'Dashboard', analysis: 'Visual analysis', scrolly: 'Scrollyteller', short: 'Visual short'};
export const MAX_SECTIONS = 40;
export const MAX_DATASETS = 12;
export const MAX_COLUMNS = 60;
export const MAX_ROWS = 5000;
export const MAX_WIDGETS = 48;
const MAX_FILTERS = 8;
const MAX_CELL = 400;
const MAX_BYTES = 7_500_000;
const AGENT_NAME = 'Vertex';

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const newId = (p) => p + randomBytes(5).toString('hex');
const ID = /^[A-Za-z0-9_-]{1,40}$/;

// ----------------------------------------------------------------------- cells

/** A number from a cell as people type it: 1,234.5  $12  45%  (12 is not negative). */
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  let s = String(v ?? '').trim();
  if (!s) return null;
  s = s.replace(/^[$\u20ac\u00a3\u00a5]\s*/, '').replace(/\s*[$\u20ac\u00a3\u00a5%]$/, '').replace(/\s/g, '');
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A date from a cell: 2024-03-05, 2024/3/5, 2024-03, 2024-03-05T10:30 (kept as ISO text). */
export function toDate(v) {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const day = m[1] + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    if (y < 1000) return null;
    return m[4] !== undefined ? day + 'T' + m[4].padStart(2, '0') + ':' + m[5] : day;
  }
  m = /^(\d{4})-(\d{1,2})$/.exec(s);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return m[1] + '-' + m[2].padStart(2, '0');
  return null;
}

const toText = (v) => v === null || v === undefined ? '' : String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, MAX_CELL);

function coerce(v, type) {
  if (type === 'number') return toNumber(v);
  if (type === 'date') return toDate(v);
  return toText(v);
}

/** The type of a column from its values: number if every value is one, then date, else text. */
export function inferType(values) {
  const seen = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (!seen.length) return 'text';
  if (seen.every((v) => toNumber(v) !== null)) return 'number';
  if (seen.every((v) => toDate(v) !== null)) return 'date';
  return 'text';
}

/** CSV (or semicolon or tab separated) text to rows of strings; quotes as RFC 4180. */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\ufeff/, '');
  const first = source.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch) => { let n = 0, q = false; for (const c of first) { if (c === '"') q = !q; else if (c === ch && !q) n++; } return n; };
  const delim = ['\t', ';', ','].reduce((best, ch) => count(ch) > count(best) ? ch : best, ',');
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0;
  while (i < source.length) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === '') { quoted = true; i++; continue; }
    if (c === delim) { row.push(cell); cell = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
      i += c === '\r' && source[i + 1] === '\n' ? 2 : 1;
      if (rows.length > MAX_ROWS + 1) break;
      continue;
    }
    cell += c; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== '')).map((r) => r.map((c) => c.trim()));
}

const uniqueNames = (names) => {
  const seen = new Set();
  return names.map((raw, i) => {
    let base = oneLine(raw, 80) || 'Column ' + (i + 1);
    let name = base, k = 2;
    while (seen.has(name.toLowerCase())) name = base + ' (' + k++ + ')';
    seen.add(name.toLowerCase());
    return name;
  });
};

/**
 * A table from what the agent or the person sends: csv text, rows as objects, or rows as
 * arrays (the first row is the header unless columns are given). Types are inferred unless given.
 */
export function tableFrom({csv, rows, columns} = {}) {
  let header = null, body = [];
  const given = Array.isArray(columns) ? columns.slice(0, MAX_COLUMNS).map((c) => typeof c === 'string' ? {name: c} : {name: c?.name, type: c?.type}) : null;
  if (typeof csv === 'string' && csv.trim()) {
    const parsed = parseCsv(csv);
    if (given?.length) { header = given.map((c) => c.name); body = parsed; if (parsed[0] && parsed[0].map((x) => x.toLowerCase()).join('|') === header.map((x) => String(x).toLowerCase()).join('|')) body = parsed.slice(1); } else { header = parsed[0] ?? []; body = parsed.slice(1); }
  } else if (Array.isArray(rows) && rows.length) {
    if (rows.every((r) => r && typeof r === 'object' && !Array.isArray(r))) {
      const keys = given?.length ? given.map((c) => c.name) : [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))];
      header = keys;
      body = rows.map((r) => keys.map((k) => r[k]));
    } else if (given?.length) { header = given.map((c) => c.name); body = rows.map((r) => Array.isArray(r) ? r : [r]); } else { header = (Array.isArray(rows[0]) ? rows[0] : [rows[0]]).map(toText); body = rows.slice(1).map((r) => Array.isArray(r) ? r : [r]); }
  } else if (given?.length) { header = given.map((c) => c.name); body = []; } else throw bad('Give the data as csv text or rows.');
  if (body.length > MAX_ROWS) throw bad('A dataset holds at most ' + MAX_ROWS + ' rows (this one has ' + body.length + '). Aggregate it first.');
  header = header.slice(0, MAX_COLUMNS);
  const names = uniqueNames(header);
  const cols = names.map((name, i) => {
    const want = given?.[i]?.type;
    return {name, type: COLUMN_TYPES.includes(want) ? want : inferType(body.map((r) => r[i]))};
  });
  return {columns: cols, rows: body.map((r) => cols.map((c, i) => coerce(r[i], c.type)))};
}

// ---------------------------------------------------------------- calculations

// A small formula language for calculated columns (row by row: `revenue - cost`,
// `if(units > 10, "bulk", "single")`, `monthof(day)`) and for measures (over the rows of a
// group: `sum(won) / count()`, `avg([Deal size])`). Columns are bare names or [Any name];
// strings are "..." or '...'. Arithmetic with an empty cell, or a division by zero, is empty.
const MAX_EXPR = 400;
const AGG_FUNCS = new Set(['sum', 'avg', 'count', 'countd', 'min', 'max', 'median', 'first', 'last']);
const ROW_FUNCS = new Set(['if', 'round', 'abs', 'floor', 'ceil', 'min', 'max', 'coalesce', 'concat', 'lower', 'upper', 'len', 'year', 'month', 'quarter', 'monthof', 'weekof', 'yearof', 'quarterof', 'date', 'days', 'today', 'number', 'text', 'pct']);

function tokens(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c) && /[0-9]/.test(src[i + (c === '.' ? 1 : 0)] ?? '')) {
      const m = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(src.slice(i));
      out.push({t: 'num', v: Number(m[0])}); i += m[0].length; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\' && j + 1 < src.length) j++; s += src[j++]; }
      if (j >= src.length) throw bad('A text in quotes is not closed.');
      out.push({t: 'str', v: s}); i = j + 1; continue;
    }
    if (c === '[' || c === '`') {
      const end = src.indexOf(c === '[' ? ']' : '`', i + 1);
      if (end < 0) throw bad('A column name in ' + (c === '[' ? '[brackets]' : '`backticks`') + ' is not closed.');
      out.push({t: 'col', v: src.slice(i + 1, end).trim()}); i = end + 1; continue;
    }
    const id = /^[A-Za-z_À-￿][A-Za-z0-9_À-￿]*/.exec(src.slice(i));
    if (id) { out.push({t: 'id', v: id[0]}); i += id[0].length; continue; }
    const op = /^(<=|>=|!=|<>|==|&&|\|\||[-+*/%^(),<>=!])/.exec(src.slice(i));
    if (!op) throw bad('Unexpected "' + c + '" in the formula.');
    out.push({t: 'op', v: op[0]}); i += op[0].length;
  }
  return out;
}

/** Parses a formula into a tree; throws a 400 with what is wrong. */
export function parseExpr(src) {
  const text = String(src ?? '').trim();
  if (!text) throw bad('Write a formula.');
  if (text.length > MAX_EXPR) throw bad('A formula is at most ' + MAX_EXPR + ' characters.');
  const ts = tokens(text);
  let k = 0;
  const peek = () => ts[k];
  const isOp = (v) => ts[k]?.t === 'op' && ts[k].v === v;
  const isWord = (v) => ts[k]?.t === 'id' && ts[k].v.toLowerCase() === v;
  const expect = (v) => { if (!isOp(v)) throw bad('Expected "' + v + '" in the formula.'); k++; };
  let depth = 0;
  const or = () => { let a = and(); while (isOp('||') || isWord('or')) { k++; a = {op: 'or', a, b: and()}; } return a; };
  const and = () => { let a = not(); while (isOp('&&') || isWord('and')) { k++; a = {op: 'and', a, b: not()}; } return a; };
  const not = () => { if (isOp('!') || isWord('not')) { k++; return {op: 'not', a: not()}; } return cmp(); };
  const cmp = () => {
    const a = add();
    const t = peek();
    if (t?.t === 'op' && ['=', '==', '!=', '<>', '<', '<=', '>', '>='].includes(t.v)) { k++; return {op: {'==': '=', '<>': '!='}[t.v] ?? t.v, a, b: add()}; }
    return a;
  };
  const add = () => { let a = mul(); while (isOp('+') || isOp('-')) { const op = ts[k++].v; a = {op, a, b: mul()}; } return a; };
  const mul = () => { let a = unary(); while (isOp('*') || isOp('/') || isOp('%')) { const op = ts[k++].v; a = {op, a, b: unary()}; } return a; };
  const unary = () => { if (isOp('-')) { k++; return {op: 'neg', a: unary()}; } if (isOp('+')) { k++; return unary(); } return pow(); };
  const pow = () => { const a = primary(); if (isOp('^')) { k++; return {op: '^', a, b: unary()}; } return a; };
  const primary = () => {
    if (++depth > 60) throw bad('The formula is nested too deeply.');
    try {
      const t = ts[k++];
      if (!t) throw bad('The formula ends too early.');
      if (t.t === 'num') return {v: t.v};
      if (t.t === 'str') return {v: t.v};
      if (t.t === 'col') return {col: t.v};
      if (t.t === 'op' && t.v === '(') { const e = or(); expect(')'); return e; }
      if (t.t === 'id') {
        const low = t.v.toLowerCase();
        if (isOp('(')) {
          k++;
          const args = [];
          if (!isOp(')')) { args.push(or()); while (isOp(',')) { k++; args.push(or()); } }
          expect(')');
          if (!AGG_FUNCS.has(low) && !ROW_FUNCS.has(low)) throw bad('No function "' + t.v + '". Functions: ' + [...new Set([...ROW_FUNCS, ...AGG_FUNCS])].sort().join(', ') + '.');
          return {fn: low, args};
        }
        if (low === 'true' || low === 'false') return {v: low === 'true'};
        if (low === 'null') return {v: null};
        return {col: t.v};
      }
      throw bad('Unexpected "' + t.v + '" in the formula.');
    } finally { depth--; }
  };
  const tree = or();
  if (k < ts.length) throw bad('Unexpected "' + (ts[k].v) + '" in the formula.');
  return tree;
}

const exprCache = new Map();
const compiled = (src) => {
  let t = exprCache.get(src);
  if (!t) { t = parseExpr(src); if (exprCache.size > 500) exprCache.clear(); exprCache.set(src, t); }
  return t;
};

/** The column names a formula reads. */
export function exprColumns(src) {
  const out = new Set();
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (n.col !== undefined) out.add(n.col); for (const x of [n.a, n.b, ...(n.args ?? [])]) walk(x); };
  walk(compiled(String(src)));
  return [...out];
}

const num = (v) => typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : toNumber(v);
const truthy = (v) => v !== null && v !== undefined && v !== '' && v !== false && v !== 0;
const dayOf = (v) => { const d = toDate(v); return d && d.length >= 10 ? d.slice(0, 10) : d ? d + '-01' : null; };

/** A date (YYYY-MM-DD...) in a period: day, week (its Monday), month, quarter or year. */
export function dateBucket(v, grain) {
  const d = toDate(v);
  if (!d) return null;
  const y = d.slice(0, 4), m = Number(d.slice(5, 7));
  if (grain === 'year') return y;
  if (grain === 'quarter') return y + '-Q' + Math.ceil(m / 3);
  if (grain === 'month') return d.slice(0, 7);
  const day = d.length >= 10 ? d.slice(0, 10) : d + '-01';
  if (grain === 'week') {
    const t = Date.UTC(Number(y), m - 1, Number(day.slice(8, 10)));
    const dow = (new Date(t).getUTCDay() + 6) % 7;
    return new Date(t - dow * 86_400_000).toISOString().slice(0, 10);
  }
  return day;
}
export const GRAINS = ['day', 'week', 'month', 'quarter', 'year'];

function rowFn(fn, a) {
  switch (fn) {
    case 'if': return truthy(a[0]) ? a[1] ?? null : a[2] ?? null;
    case 'round': { const x = num(a[0]); const n = Math.max(0, Math.min(8, Math.round(num(a[1]) ?? 0))); return x === null ? null : Math.round(x * 10 ** n) / 10 ** n; }
    case 'abs': case 'floor': case 'ceil': { const x = num(a[0]); return x === null ? null : Math[fn](x); }
    case 'min': case 'max': { const xs = a.map(num).filter((x) => x !== null); return xs.length ? Math[fn](...xs) : null; }
    case 'coalesce': return a.find((x) => x !== null && x !== undefined && x !== '') ?? null;
    case 'concat': return a.map((x) => x === null || x === undefined ? '' : String(x)).join('');
    case 'lower': return a[0] === null ? null : String(a[0]).toLowerCase();
    case 'upper': return a[0] === null ? null : String(a[0]).toUpperCase();
    case 'len': return a[0] === null ? 0 : String(a[0]).length;
    case 'number': return num(a[0]);
    case 'text': return a[0] === null || a[0] === undefined ? '' : String(a[0]);
    case 'pct': { const x = num(a[0]), y = num(a[1]); return x === null || !y ? null : x / y; }
    case 'year': { const d = toDate(a[0]); return d ? Number(d.slice(0, 4)) : null; }
    case 'month': { const d = toDate(a[0]); return d ? Number(d.slice(5, 7)) : null; }
    case 'quarter': { const d = toDate(a[0]); return d ? Math.ceil(Number(d.slice(5, 7)) / 3) : null; }
    case 'yearof': return dateBucket(a[0], 'year');
    case 'quarterof': return dateBucket(a[0], 'quarter');
    case 'monthof': return dateBucket(a[0], 'month');
    case 'weekof': return dateBucket(a[0], 'week');
    case 'date': return dayOf(a[0]);
    case 'today': return new Date().toISOString().slice(0, 10);
    case 'days': { const x = dayOf(a[0]), y = dayOf(a[1]); return x && y ? Math.round((Date.parse(y) - Date.parse(x)) / 86_400_000) : null; }
    default: throw bad('No function "' + fn + '".');
  }
}

function aggOf(fn, values) {
  if (fn === 'count') return values.filter((v) => v !== null && v !== undefined && v !== '').length;
  if (fn === 'countd') return new Set(values.filter((v) => v !== null && v !== undefined && v !== '').map(String)).size;
  if (fn === 'first') return values.find((v) => v !== null && v !== undefined && v !== '') ?? null;
  if (fn === 'last') return values.findLast((v) => v !== null && v !== undefined && v !== '') ?? null;
  const ns = values.map(num).filter((v) => v !== null);
  if (!ns.length) return null;
  if (fn === 'sum') return ns.reduce((s, v) => s + v, 0);
  if (fn === 'avg') return ns.reduce((s, v) => s + v, 0) / ns.length;
  if (fn === 'min') return Math.min(...ns);
  if (fn === 'max') return Math.max(...ns);
  const s = ns.slice().sort((p, q) => p - q), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Evaluates a formula. ctx: {col(name) -> the column's index (throws when none), row} for a
 * row, or {col, rows} for a measure over rows (where a column outside sum(), avg()... is an error).
 */
function evalNode(n, ctx) {
  if ('v' in n) return n.v;
  if (n.col !== undefined) {
    if (!ctx.row) throw bad('In a measure, put the column "' + n.col + '" inside sum(), avg(), count(), min() or max().');
    return ctx.row[ctx.col(n.col)] ?? null;
  }
  if (n.fn) {
    const agg = AGG_FUNCS.has(n.fn) && (!ROW_FUNCS.has(n.fn) || (ctx.rows && n.args.length <= 1));
    if (agg) {
      if (!ctx.rows) throw bad(n.fn + '() adds up a group: use it in a measure, not in a calculated column.');
      if (n.fn === 'count' && !n.args.length) return ctx.rows.length;
      if (n.args.length !== 1) throw bad(n.fn + '() takes one column or formula.');
      return aggOf(n.fn, ctx.rows.map((row) => evalNode(n.args[0], {col: ctx.col, row})));
    }
    return rowFn(n.fn, n.args.map((x) => evalNode(x, ctx)));
  }
  if (n.op === 'and') return truthy(evalNode(n.a, ctx)) && truthy(evalNode(n.b, ctx));
  if (n.op === 'or') return truthy(evalNode(n.a, ctx)) || truthy(evalNode(n.b, ctx));
  if (n.op === 'not') return !truthy(evalNode(n.a, ctx));
  if (n.op === 'neg') { const x = num(evalNode(n.a, ctx)); return x === null ? null : -x; }
  const a = evalNode(n.a, ctx), b = evalNode(n.b, ctx);
  if (['=', '!=', '<', '<=', '>', '>='].includes(n.op)) {
    const x = num(a), y = num(b);
    const numeric = x !== null && y !== null;
    const p = numeric ? x : keyOf(a).toLowerCase(), q = numeric ? y : keyOf(b).toLowerCase();
    return n.op === '=' ? p === q : n.op === '!=' ? p !== q : n.op === '<' ? p < q : n.op === '<=' ? p <= q : n.op === '>' ? p > q : p >= q;
  }
  if (n.op === '+' && (typeof a === 'string' && num(a) === null || typeof b === 'string' && num(b) === null)) return keyOf(a) + keyOf(b);
  const x = num(a), y = num(b);
  if (x === null || y === null) return null;
  switch (n.op) {
    case '+': return x + y;
    case '-': return x - y;
    case '*': return x * y;
    case '/': return y === 0 ? null : x / y;
    case '%': return y === 0 ? null : x % y;
    case '^': { const r = x ** y; return Number.isFinite(r) ? r : null; }
    default: throw bad('Unknown operator.');
  }
}
const finite = (v) => typeof v === 'number' ? (Number.isFinite(v) ? round(v) : null) : v;

/** One row's value of a formula over a dataset's columns. */
export function evalRow(src, columns, row) {
  return finite(evalNode(compiled(String(src)), {col: colResolver(columns), row}));
}
/** A measure (sum(x) / count() ...) over rows of a dataset. */
export function evalMeasure(src, columns, rows) {
  const v = evalNode(compiled(String(src)), {col: colResolver(columns), rows});
  return typeof v === 'number' ? finite(v) : num(v);
}
function colResolver(columns) {
  return (name) => {
    let i = columns.findIndex((c) => c.name === name);
    if (i < 0) i = columns.findIndex((c) => c.name.toLowerCase() === String(name).toLowerCase());
    if (i < 0) throw bad('No column "' + name + '" (columns: ' + columns.map((c) => c.name).join(', ') + '). Write a name with spaces as [Column name].');
    return i;
  };
}

// ---------------------------------------------------------------- the format

/** Where a dataset's rows come from (shown in Sources, on the page and to the agent). */
export const SOURCE_KINDS = ['connector', 'file', 'paste', 'agent', 'sample'];
export const SOURCE_NAMES = {connector: 'Live connector', file: 'File', paste: 'Pasted', agent: 'Gathered by Vertex', sample: 'Sample'};
const SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/;
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const MAX_CALCS = 12;

/**
 * A dataset's source: {kind: connector, connector, tool, args, path?, fields?, refresh?} (a read
 * call the editor runs again on Refresh), {kind: file, file}, {kind: paste}, {kind: agent, note}
 * (rows Vertex gathered: a web page, a document, a tool only its chat has), {kind: sample, note}
 * (made up or illustrative). Any source may carry a note. Anything else: null.
 */
export function cleanSource(input) {
  const s = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  if (!s || !SOURCE_KINDS.includes(s.kind)) return null;
  const out = {kind: s.kind};
  if (s.kind === 'connector') {
    const connector = String(s.connector ?? s.server ?? '');
    const tool = String(s.tool ?? '');
    if (!SERVER_NAME.test(connector) || !TOOL_NAME.test(tool)) return null;
    out.connector = connector; out.tool = tool;
    const args = s.args && typeof s.args === 'object' && !Array.isArray(s.args) ? s.args : {};
    out.args = JSON.stringify(args).length <= 8000 ? JSON.parse(JSON.stringify(args)) : {};
    const path = oneLine(s.path, 120).replace(/[^A-Za-z0-9_.$-]/g, '');
    if (path) out.path = path;
    const fields = (Array.isArray(s.fields) ? s.fields : []).map((f) => oneLine(f, 160)).filter(Boolean).slice(0, MAX_COLUMNS);
    if (fields.length) out.fields = fields;
    out.refresh = s.refresh === 'manual' ? 'manual' : 'open';
  }
  if (s.kind === 'file') out.file = oneLine(s.file ?? s.name, 200);
  const note = oneLine(s.note, 300);
  if (note) out.note = note;
  return out;
}

const linkOf = (v) => { const s = oneLine(v, 500); return /^https?:\/\/[^\s<>"]+$/i.test(s) ? s : ''; };
const UPDATED_BY = ['person', 'agent', 'refresh'];
const cleanUpdated = (u) => {
  const at = typeof u?.at === 'string' && Number.isFinite(Date.parse(u.at)) ? new Date(Date.parse(u.at)).toISOString() : '';
  return at ? {at, by: UPDATED_BY.includes(u.by) ? u.by : 'person'} : null;
};
/** The calculated columns of a dataset: [{name, expr}], each formula parsed (a bad one is dropped). */
function cleanCalcs(list, columns) {
  const taken = new Set(columns.map((c) => c.name.toLowerCase()));
  const out = [];
  for (const c of (Array.isArray(list) ? list : []).slice(0, MAX_CALCS)) {
    const name = oneLine(c?.name, 80), expr = String(c?.expr ?? '').trim();
    if (!name || taken.has(name.toLowerCase())) continue;
    try { parseExpr(expr); } catch { continue; }
    taken.add(name.toLowerCase());
    out.push({name, expr});
  }
  return out;
}

/** One dataset, cleaned: unique column names, typed cells, at most 5000 rows, its source and calculations. */
export function cleanDataset(input, keepId) {
  const d = input && typeof input === 'object' ? input : {};
  const id = typeof keepId === 'string' ? keepId : (typeof d.id === 'string' && ID.test(d.id) ? d.id : newId('d'));
  const raw = (Array.isArray(d.columns) ? d.columns : []).slice(0, MAX_COLUMNS);
  const names = uniqueNames(raw.map((c) => typeof c === 'string' ? c : c?.name));
  const columns = names.map((name, i) => ({name, type: COLUMN_TYPES.includes(raw[i]?.type) ? raw[i].type : 'text'}));
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, MAX_ROWS).map((r) => columns.map((c, i) => coerce(Array.isArray(r) ? r[i] : null, c.type)));
  const out = {id, name: oneLine(d.name, 80) || 'Dataset', columns, rows};
  const source = cleanSource(d.source);
  if (source) out.source = source;
  const description = oneLine(d.description, 300);
  if (description) out.description = description;
  const link = linkOf(d.link);
  if (link) out.link = link;
  const updated = cleanUpdated(d.updated);
  if (updated) out.updated = updated;
  if (d.staleAfterHours !== undefined && d.staleAfterHours !== null && Number(d.staleAfterHours) > 0) out.staleAfterHours = clampInt(d.staleAfterHours, 1, 24 * 366, 24);
  const calcs = cleanCalcs(d.calcs, columns);
  if (calcs.length) out.calcs = calcs;
  return out;
}

// A dataset with its calculated columns filled in, as widgets, filters and queries read it.
const views = new WeakMap();
/** The dataset as widgets see it: its columns, then each calculated column (type inferred). */
export function viewOf(ds) {
  if (!ds?.calcs?.length) return ds;
  const sig = ds.rows.length + '|' + ds.columns.map((c) => c.type).join(',') + '|' + JSON.stringify(ds.calcs);
  const hit = views.get(ds.rows);
  if (hit && hit.sig === sig) return hit.view;
  const columns = ds.columns.slice();
  const rows = ds.rows.map((r) => r.slice());
  const errors = {};
  for (const c of ds.calcs) {
    const values = [];
    let error = '';
    for (const r of rows) {
      if (error) { values.push(null); continue; }
      try { values.push(evalRow(c.expr, columns, r)); } catch (e) { error = e.message; values.push(null); }
    }
    const seen = values.filter((v) => v !== null && v !== undefined && v !== '');
    const type = !seen.length ? 'number' : seen.every((v) => typeof v === 'number' || typeof v === 'boolean') ? 'number' : seen.every((v) => typeof v === 'string' && toDate(v) !== null) ? 'date' : 'text';
    columns.push({name: c.name, type, calc: c.expr});
    rows.forEach((r, i) => r.push(type === 'number' ? (typeof values[i] === 'boolean' ? (values[i] ? 1 : 0) : num(values[i])) : values[i] === null || values[i] === undefined ? (type === 'text' ? '' : null) : String(values[i])));
    if (error) errors[c.name] = error;
  }
  const view = {...ds, columns, rows, calcErrors: errors};
  views.set(ds.rows, {sig, view});
  return view;
}

const cleanValue = (v) => Array.isArray(v) ? v.slice(0, 50).map((x) => toText(x)) : typeof v === 'number' && Number.isFinite(v) ? v : toText(v);

/** One widget filter: {column, op, value}. */
export function cleanFilter(input) {
  const f = input && typeof input === 'object' ? input : {};
  const column = oneLine(f.column, 80);
  if (!column) return null;
  return {column, op: FILTER_OPS.includes(f.op) ? f.op : 'eq', value: cleanValue(f.value)};
}

const defaultW = (kind) => kind === 'kpi' ? 1 : kind === 'table' ? 4 : 2;
const defaultH = (kind) => kind === 'kpi' || kind === 'text' ? 1 : 2;
const colsOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((c) => oneLine(c, 80)).filter(Boolean).slice(0, 12);

/** One widget, cleaned. Columns are kept as names: a missing one shows as an error on the card. */
export function cleanWidget(input, data, keepId) {
  const w = input && typeof input === 'object' ? input : {};
  const kind = WIDGET_KINDS.includes(w.kind) ? w.kind : 'bar';
  const id = typeof keepId === 'string' ? keepId : (typeof w.id === 'string' && ID.test(w.id) ? w.id : newId('w'));
  const datasets = data?.datasets ?? [];
  const ds = datasets.find((d) => d.id === w.dataset) ?? datasets.find((d) => d.name.toLowerCase() === String(w.dataset ?? '').toLowerCase()) ?? datasets[0];
  const out = {id, kind, title: oneLine(w.title, 120), dataset: ds?.id ?? ''};
  if (kind === 'text') {
    out.text = String(w.text ?? '').slice(0, 6000);
  } else {
    out.x = oneLine(w.x, 80);
    out.y = colsOf(w.y);
    out.agg = AGGS.includes(w.agg) ? w.agg : (kind === 'table' || kind === 'scatter' ? 'none' : (kind === 'kpi' && !out.y.length) ? 'count' : 'sum');
    out.groupBy = oneLine(w.groupBy, 80);
    out.filter = (Array.isArray(w.filter) ? w.filter : []).slice(0, MAX_FILTERS).map(cleanFilter).filter(Boolean);
    out.sort = oneLine(w.sort, 82);
    if (w.limit !== undefined && w.limit !== null && w.limit !== '') out.limit = clampInt(w.limit, 1, 1000, 20);
    const fmt = String(w.format ?? 'auto');
    out.format = FORMATS.includes(fmt.split(':')[0]) ? fmt.slice(0, 16) : 'auto';
    if (GRAINS.includes(w.grain)) out.grain = w.grain;
    const measures = (Array.isArray(w.measures) ? w.measures : []).map((m) => typeof m === 'string' ? {expr: m} : m)
      .map((m) => ({name: oneLine(m?.name, 80), expr: String(m?.expr ?? '').trim().slice(0, MAX_EXPR)})).filter((m) => m.expr).slice(0, 4);
    if (measures.length) out.measures = measures.map((m, i) => ({name: m.name || (measures.length > 1 ? 'Measure ' + (i + 1) : 'Value'), expr: m.expr}));
    const target = typeof w.target === 'number' ? w.target : toNumber(w.target);
    if (target !== null && target !== undefined && kind === 'kpi') out.target = target;
    if (w.good === 'down') out.good = 'down';
    if (w.compare === 'none') out.compare = 'none';
    if (w.latest === true && kind === 'kpi') out.latest = true;
    if (w.horizontal === true && kind === 'bar') out.horizontal = true;
    if (w.stacked === true && (kind === 'bar' || kind === 'area')) out.stacked = true;
    const note = oneLine(w.note, 240);
    if (note) out.note = note;
  }
  out.w = clampInt(w.w, 1, 4, defaultW(kind));
  out.h = clampInt(w.h, 1, 4, defaultH(kind));
  return out;
}

/** A global filter chip: a column of a dataset, and the values chosen (none: everything). */
export function cleanGlobalFilter(input, data) {
  const f = input && typeof input === 'object' ? input : {};
  const ds = (data?.datasets ?? []).find((d) => d.id === f.dataset) ?? (data?.datasets ?? []).find((d) => d.name.toLowerCase() === String(f.dataset ?? '').toLowerCase()) ?? data?.datasets?.[0];
  const column = oneLine(f.column, 80);
  if (!ds || !column) return null;
  return {id: typeof f.id === 'string' && ID.test(f.id) ? f.id : newId('f'), dataset: ds.id, column, values: (Array.isArray(f.values) ? f.values : f.value !== undefined && f.value !== null && f.value !== '' ? [f.value] : []).slice(0, 100).map(toText)};
}

const HEX = /^#[0-9a-f]{6}$/i;
const fontOf = (v) => oneLine(v, 200).replace(/[;{}<>\\]/g, '');

/** The theme kept in the data: a design system summary (workspace.js), cleaned, or null. */
export function cleanTheme(input) {
  const t = input && typeof input === 'object' ? input : null;
  if (!t) return null;
  const colors = {};
  for (const k of ['background', 'text', 'primary', 'secondary', 'accent', 'muted']) if (typeof t.colors?.[k] === 'string' && HEX.test(t.colors[k])) colors[k] = t.colors[k].toLowerCase();
  const fonts = {};
  for (const k of ['heading', 'body']) { const f = fontOf(t.fonts?.[k]); if (f) fonts[k] = f; }
  if (!Object.keys(colors).length && !Object.keys(fonts).length) return null;
  return {name: oneLine(t.name, 80), colors, fonts};
}

const idsOf = (v, data) => {
  const known = new Set((data?.widgets ?? []).map((w) => w.id));
  return [...new Set((Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((x) => String(x).trim()).filter((x) => known.has(x)))].slice(0, 6);
};
const widgetRef = (v, data) => (data?.widgets ?? []).some((w) => w.id === v) ? v : '';

/** An analysis section: a heading, Markdown, then its charts (widget ids). */
export function cleanSection(input, data, keepId) {
  const x = input && typeof input === 'object' ? input : {};
  return {id: typeof keepId === 'string' ? keepId : typeof x.id === 'string' && ID.test(x.id) ? x.id : newId('s'),
    heading: oneLine(x.heading, 160), text: String(x.text ?? '').slice(0, 8000), widgets: idsOf(x.widgets, data)};
}
/** A scrollyteller step: a heading, Markdown, and the chart that sticks beside it. */
export function cleanStep(input, data, keepId) {
  const x = input && typeof input === 'object' ? input : {};
  return {id: typeof keepId === 'string' ? keepId : typeof x.id === 'string' && ID.test(x.id) ? x.id : newId('p'),
    heading: oneLine(x.heading, 160), text: String(x.text ?? '').slice(0, 4000), widget: widgetRef(x.widget, data)};
}
/** A visual short: one chart with a headline and a one-line takeaway. */
export function cleanShort(input, data) {
  const x = input && typeof input === 'object' ? input : {};
  return {headline: oneLine(x.headline, 140), takeaway: oneLine(x.takeaway, 240), widget: widgetRef(x.widget, data), source: oneLine(x.source, 160)};
}

/** A dashboard from its JSON text (or an empty one). */
export function parseData(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const data = {format: FORMAT, v: 1, datasets: [], widgets: [], filters: [], layout: '', summary: '', intro: '', sections: [], steps: [], short: null, theme: null};
  const seen = new Set();
  const fresh = (x, p) => { if (seen.has(x.id)) x.id = newId(p); seen.add(x.id); return x; };
  data.datasets = (Array.isArray(value?.datasets) ? value.datasets : []).slice(0, MAX_DATASETS).map((d) => fresh(cleanDataset(d), 'd'));
  data.widgets = (Array.isArray(value?.widgets) ? value.widgets : []).slice(0, MAX_WIDGETS).map((w) => fresh(cleanWidget(w, data), 'w'));
  data.filters = (Array.isArray(value?.filters) ? value.filters : []).slice(0, MAX_FILTERS).map((f) => cleanGlobalFilter(f, data)).filter(Boolean).map((f) => fresh(f, 'f'));
  data.layout = LAYOUTS.includes(value?.layout) ? value.layout : '';
  data.summary = String(value?.summary ?? '').slice(0, 600);
  data.intro = String(value?.intro ?? '').slice(0, 8000);
  data.sections = (Array.isArray(value?.sections) ? value.sections : []).slice(0, MAX_SECTIONS).map((x) => fresh(cleanSection(x, data), 's'));
  data.steps = (Array.isArray(value?.steps) ? value.steps : []).slice(0, MAX_SECTIONS).map((x) => fresh(cleanStep(x, data), 'p'));
  data.short = value?.short && typeof value.short === 'object' ? cleanShort(value.short, data) : null;
  data.theme = cleanTheme(value?.theme);
  return data;
}
export const dataText = (d) => {
  const text = JSON.stringify({format: FORMAT, v: 1, datasets: d.datasets, widgets: d.widgets, filters: d.filters,
    layout: d.layout || '', summary: d.summary || '', intro: d.intro || '', sections: d.sections ?? [], steps: d.steps ?? [], short: d.short ?? null, theme: d.theme ?? null});
  if (text.length > MAX_BYTES) throw bad('This dashboard is too big to keep (' + Math.round(text.length / 1e6) + ' MB): use fewer rows or columns.');
  return text;
};
export const isDataText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// ---------------------------------------------------------------- computing

const keyOf = (v) => v === null || v === undefined ? '' : String(v);
const blank = '(blank)';

function columnIndex(ds, name, what = 'column') {
  const i = ds.columns.findIndex((c) => c.name === name);
  if (i >= 0) return i;
  const j = ds.columns.findIndex((c) => c.name.toLowerCase() === String(name).toLowerCase());
  if (j >= 0) return j;
  throw bad('No ' + what + ' "' + name + '" in dataset "' + ds.name + '" (columns: ' + ds.columns.map((c) => c.name).join(', ') + ').');
}

function matches(cell, type, op, value) {
  if (op === 'in') { const set = (Array.isArray(value) ? value : [value]).map(keyOf); return set.includes(keyOf(cell)); }
  if (op === 'contains') return keyOf(cell).toLowerCase().includes(keyOf(Array.isArray(value) ? value[0] : value).toLowerCase());
  const want = Array.isArray(value) ? value[0] : value;
  let a = cell, b = want;
  if (type === 'number') { b = toNumber(want); if (a === null || b === null) return op === 'ne' ? a !== b : false; }
  else if (type === 'date') { a = keyOf(cell); b = toDate(want) ?? keyOf(want); }
  else { a = keyOf(cell).toLowerCase(); b = keyOf(want).toLowerCase(); }
  switch (op) {
    case 'eq': return a === b;
    case 'ne': return a !== b;
    case 'gt': return a > b;
    case 'gte': return a >= b;
    case 'lt': return a < b;
    case 'lte': return a <= b;
    default: return true;
  }
}

/** The rows of a widget's dataset after the global chips and the widget's own filter. */
export function filteredRows(data, ds, filter = []) {
  let rows = ds.rows;
  for (const f of data.filters ?? []) {
    if (f.dataset !== ds.id || !f.values?.length) continue;
    const i = ds.columns.findIndex((c) => c.name === f.column);
    if (i < 0) continue;
    const set = new Set(f.values);
    rows = rows.filter((r) => set.has(keyOf(r[i])));
  }
  for (const f of filter) {
    const i = columnIndex(ds, f.column);
    const type = ds.columns[i].type;
    rows = rows.filter((r) => matches(r[i], type, f.op, f.value));
  }
  return rows;
}

/** Aggregates a list of rows over column i (or counts them). */
export function aggregate(rows, i, agg) {
  if (agg === 'count' || i < 0) return rows.length;
  let n = 0, sum = 0, min = Infinity, max = -Infinity;
  for (const r of rows) {
    const v = r[i];
    if (typeof v !== 'number') continue;
    n++; sum += v; if (v < min) min = v; if (v > max) max = v;
  }
  if (!n) return null;
  if (agg === 'avg') return sum / n;
  if (agg === 'min') return min;
  if (agg === 'max') return max;
  return sum;
}
const round = (v) => v === null ? null : Math.round(v * 1e6) / 1e6;

/** A number as a widget's format says: auto, integer, decimal, compact, percent (a ratio), currency[:EUR]. */
export function formatNumber(v, format = 'auto') {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const [kind, code] = String(format || 'auto').split(':');
  const group = (n, digits) => n.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
  const compact = (n) => {
    const a = Math.abs(n);
    const unit = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : null;
    if (!unit) return String(Math.round(n * 100) / 100);
    const x = n / unit[0];
    return (Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10) + unit[1];
  };
  if (kind === 'integer') return group(Math.round(v), 0);
  if (kind === 'decimal') return group(v, 2);
  if (kind === 'compact') return compact(v);
  if (kind === 'percent') return (Math.round(v * 1000) / 10) + '%';
  if (kind === 'currency') {
    const sym = {USD: '$', EUR: '\u20ac', GBP: '\u00a3', JPY: '\u00a5', INR: '\u20b9', CHF: 'CHF '}[String(code || 'USD').toUpperCase()] ?? String(code).toUpperCase() + ' ';
    const a = Math.abs(v);
    return (v < 0 ? '-' : '') + sym + (a >= 1e6 ? compact(a) : group(a, a >= 1000 || Number.isInteger(a) ? 0 : 2));
  }
  if (Math.abs(v) >= 1e6) return compact(v);
  return Number.isInteger(v) ? group(v, 0) : group(v, Math.abs(v) < 1 ? 3 : 2).replace(/\.?0+$/, '');
}

const AGG_WORD = {sum: 'Sum of', avg: 'Average', count: 'Count', min: 'Min', max: 'Max', none: ''};

function sortLabels(entries, sort, xType, kind, valueOf) {
  let key = sort;
  if (!key) key = xType === 'date' || xType === 'number' ? 'x' : (kind === 'bar' || kind === 'pie') ? '-y' : '';
  if (!key) return entries;
  const desc = key.startsWith('-');
  const by = key.replace(/^-/, '');
  const cmpX = (a, b) => xType === 'number' ? (toNumber(a.label) ?? -Infinity) - (toNumber(b.label) ?? -Infinity) : a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
  const cmp = by === 'y' ? (a, b) => (valueOf(a) ?? -Infinity) - (valueOf(b) ?? -Infinity) : cmpX;
  return entries.slice().sort((a, b) => desc ? cmp(b, a) : cmp(a, b));
}

/** The key a row falls under on the x axis: its cell, or its period when x is a date and the widget has a grain. */
const xKeyFn = (ds, xi, grain) => ds.columns[xi].type === 'date' && grain ? (r) => dateBucket(r[xi], grain) ?? '' : (r) => keyOf(r[xi]);

/** Throws when a measure names a column the dataset does not have (before any row is read). */
function checkMeasures(ds, w) {
  const col = colResolver(ds.columns);
  for (const m of w.measures ?? []) {
    for (const name of exprColumns(m.expr)) col(name);
    evalMeasure(m.expr, ds.columns, []);
  }
}

/** What a chart plots per group: the widget's measures, or its value columns with its aggregation. */
function plotted(ds, w) {
  if (w.measures?.length) {
    checkMeasures(ds, w);
    return w.measures.map((m) => ({name: m.name, of: (rows) => evalMeasure(m.expr, ds.columns, rows)}));
  }
  const ys = w.y.map((y) => columnIndex(ds, y));
  for (const i of ys) if (ds.columns[i].type !== 'number' && w.agg !== 'count') throw bad('Column "' + ds.columns[i].name + '" is not a number: use agg count, or another column.');
  const agg = w.agg;
  const cols = ys.length ? ys : [-1];
  return cols.map((i) => ({name: i < 0 ? 'Count' : (AGG_WORD[agg] && agg !== 'sum' ? AGG_WORD[agg] + ' ' : '') + ds.columns[i].name, col: i, of: (rows) => aggregate(rows, i, i < 0 ? 'count' : agg)}));
}

/** The labels and series of a bar, line, area or pie widget. */
function seriesResult(data, ds, w) {
  if (!w.x) throw bad('Choose the x column (the categories or dates).');
  const xi = columnIndex(ds, w.x);
  const xType = ds.columns[xi].type;
  const xKey = xKeyFn(ds, xi, w.grain);
  const rows = filteredRows(data, ds, w.filter);
  const limit = w.limit ?? (w.kind === 'pie' ? 8 : w.kind === 'bar' ? 30 : 500);
  // agg none: one point per row, in the dataset's order (or the sort).
  if (w.agg === 'none' && !w.measures?.length) {
    const ys = w.y.map((y) => columnIndex(ds, y));
    const yi = ys[0] ?? -1;
    if (yi < 0) throw bad('Choose a y column, or an aggregation.');
    let entries = rows.map((r) => ({label: xKey(r) || blank, values: ys.map((i) => r[i])}));
    entries = sortLabels(entries, w.sort, xType, w.kind, (e) => e.values[0]);
    const all = entries.length;
    entries = entries.slice(0, limit);
    return {labels: entries.map((e) => e.label), series: ys.map((i, k) => ({name: ds.columns[i].name, values: entries.map((e) => round(e.values[k]))})), xType, total: rows.length, ...(all > entries.length ? {more: all - entries.length} : {})};
  }
  const ms = plotted(ds, w);
  const groups = new Map();
  for (const r of rows) {
    const label = xKey(r) || blank;
    let g = groups.get(label);
    if (!g) groups.set(label, g = {label, rows: []});
    g.rows.push(r);
  }
  let series;
  let entries = [...groups.values()];
  const all = entries.length;
  let folded = 0;
  const gi = w.groupBy ? columnIndex(ds, w.groupBy, 'groupBy column') : -1;
  if (gi >= 0) {
    // One series per value of groupBy (the 8 biggest), over the first measure.
    const m = ms[0];
    const byGroup = new Map();
    for (const r of rows) { const k = keyOf(r[gi]) || blank; if (!byGroup.has(k)) byGroup.set(k, []); byGroup.get(k).push(r); }
    const names = [...byGroup.entries()].map(([k, rs]) => [k, Math.abs(m.of(rs) ?? 0)]).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k);
    entries = sortLabels(entries, w.sort, xType, w.kind, (e) => m.of(e.rows)).slice(0, limit);
    series = names.map((name) => ({name, values: entries.map((e) => round(m.of(e.rows.filter((r) => (keyOf(r[gi]) || blank) === name))))}));
  } else {
    entries = sortLabels(entries, w.sort, xType, w.kind, (e) => ms[0].of(e.rows));
    const additive = !w.measures?.length && (w.agg === 'sum' || w.agg === 'count');
    let other = null;
    if (w.kind === 'pie' && entries.length > limit && additive) other = entries.slice(limit - 1);
    entries = entries.slice(0, other ? limit - 1 : limit);
    if (other) { folded = other.length; entries.push({label: 'Other', rows: other.flatMap((e) => e.rows)}); }
    series = ms.map((m) => ({name: m.name, values: entries.map((e) => round(m.of(e.rows)))}));
  }
  const more = all - (entries.length - (folded ? 1 : 0)) - folded;
  return {labels: entries.map((e) => e.label), series, xType, total: rows.length, ...(w.grain && xType === 'date' ? {grain: w.grain} : {}), ...(more > 0 ? {more} : {})};
}

/** A widget's title when it has none: "Revenue by region". */
export function autoTitle(data, w) {
  if (w.kind === 'text') return '';
  const y = w.measures?.length ? w.measures.map((m) => m.name).join(', ') : w.y?.length ? w.y.join(', ') : 'Rows';
  const what = w.measures?.length ? y : w.agg === 'count' || !w.y?.length ? (w.kind === 'table' && !w.x ? (data.datasets.find((d) => d.id === w.dataset)?.name ?? 'Table') : 'Count') : w.agg === 'avg' ? 'Average ' + y : y;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  if (w.kind === 'kpi' || (w.kind === 'table' && !w.x)) return cap(what);
  if (w.kind === 'scatter') return cap((w.y?.[0] ?? 'y') + ' vs ' + (w.x || 'x'));
  const t = what + (w.x ? ' by ' + (w.grain ? w.grain + ' of ' : '') + w.x : '') + (w.groupBy ? ' and ' + w.groupBy : '');
  return cap(t);
}

const filterWords = (f) => f.column + ' ' + ({eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', contains: 'contains', in: 'is one of'}[f.op] ?? f.op) + ' ' + (Array.isArray(f.value) ? f.value.join(', ') : f.value);

/** Where a widget's numbers come from, in words: the computation, the filters and the rows read. */
export function explain(data, ds, w, used) {
  if (!ds) return '';
  const what = w.kind === 'table' && w.agg === 'none' && !w.measures?.length ? 'Rows' + (w.y.length ? ' (' + w.y.join(', ') + ')' : '')
    : w.measures?.length ? w.measures.map((m) => m.name + ' = ' + m.expr).join('; ')
      : w.agg === 'count' || !w.y.length ? 'Count of rows' : w.agg === 'none' ? w.y.join(', ') + ' per row' : (AGG_WORD[w.agg] + ' ' + w.y.join(', ')).trim();
  const by = w.kind === 'kpi' ? (w.x ? ' (trend by ' + (w.grain ? w.grain + ' of ' : '') + w.x + ')' : '') : w.x ? ' by ' + (w.grain ? w.grain + ' of ' : '') + w.x : '';
  const split = w.groupBy && w.kind !== 'kpi' ? ', split by ' + w.groupBy : '';
  const chips = (data.filters ?? []).filter((f) => f.dataset === ds.id && f.values?.length).map((f) => f.column + ' is ' + f.values.join(' or '));
  const own = (w.filter ?? []).map(filterWords);
  const filters = [...chips, ...own];
  const calcs = (ds.calcs ?? []).filter((c) => [w.x, ...w.y, w.groupBy, ...(w.measures ?? []).flatMap((m) => { try { return exprColumns(m.expr); } catch { return []; } })].includes(c.name)).map((c) => c.name + ' = ' + c.expr);
  return what + by + split + ', from ' + ds.name + ' (' + (used === ds.rows.length ? used + ' rows' : used + ' of ' + ds.rows.length + ' rows') + ')'
    + (filters.length ? '; filtered: ' + filters.join(', ') : '') + (calcs.length ? '; calculated: ' + calcs.join('; ') : '') + (w.limit ? '; top ' + w.limit : '') + '.';
}

/** The result of one widget: what the clients draw. Errors come back as {error}. */
export function computeWidget(data, w, results = null) {
  const base = {kind: w.kind, title: w.title || autoTitle(data, w), ...(w.format ? {format: w.format} : {}), ...(w.note ? {note: w.note} : {})};
  try {
    if (w.kind === 'text') return {...base, html: liveText(textHtml(w.text), data, results)};
    const raw = data.datasets.find((d) => d.id === w.dataset);
    if (!raw) throw bad(data.datasets.length ? 'Choose a dataset.' : 'Add a dataset first.');
    const ds = viewOf(raw);
    const prov = (used) => ({src: ds.id, how: explain(data, ds, w, used)});
    if (w.kind === 'kpi') {
      const rows = filteredRows(data, ds, w.filter);
      let of, label;
      if (w.measures?.length) {
        checkMeasures(ds, w);
        const m = w.measures[0];
        of = (rs) => evalMeasure(m.expr, ds.columns, rs);
        label = m.name;
      } else {
        const yi = w.y[0] ? columnIndex(ds, w.y[0]) : -1;
        const agg = yi < 0 || w.agg === 'none' ? 'count' : w.agg;
        if (yi >= 0 && agg !== 'count' && ds.columns[yi].type !== 'number') throw bad('Column "' + ds.columns[yi].name + '" is not a number: use agg count.');
        of = (rs) => aggregate(rs, yi, agg);
        label = agg === 'count' ? 'Count of rows' : AGG_WORD[agg] + ' ' + ds.columns[yi].name;
      }
      let value = round(of(rows));
      const out = {...base, label, rows: rows.length, ...prov(rows.length)};
      // A small trend line, and the change from the period before, when x is a date column.
      if (w.x) {
        const xi = columnIndex(ds, w.x);
        if (ds.columns[xi].type === 'date') {
          const key = xKeyFn(ds, xi, w.grain);
          const g = new Map();
          for (const r of rows) { const k = key(r); if (!k) continue; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
          const keys = [...g.keys()].sort().slice(-60);
          out.spark = keys.map((k) => round(of(g.get(k))));
          out.periods = [keys[0], keys.at(-1)];
          if (w.latest && keys.length) { value = out.spark.at(-1); out.period = keys.at(-1); }
          if (out.spark.length >= 2 && w.compare !== 'none') {
            const a = out.spark.at(-2), b = out.spark.at(-1);
            if (a && b !== null) {
              out.change = round((b - a) / Math.abs(a));
              out.vs = keys.at(-2); out.period = keys.at(-1);
              out.good = w.good === 'down' ? out.change <= 0 : out.change >= 0;
            }
          }
        }
      }
      out.value = value;
      out.display = formatNumber(value, w.format);
      if (typeof w.target === 'number') {
        out.target = w.target;
        out.targetDisplay = formatNumber(w.target, w.format);
        if (w.target && value !== null) out.progress = round(value / w.target);
        out.onTarget = value !== null && (w.good === 'down' ? value <= w.target : value >= w.target);
      }
      return out;
    }
    if (w.kind === 'scatter') {
      if (!w.x || !w.y[0]) throw bad('A scatter plot needs a numeric x and y column.');
      const xi = columnIndex(ds, w.x), yi = columnIndex(ds, w.y[0]);
      if (ds.columns[xi].type !== 'number' || ds.columns[yi].type !== 'number') throw bad('A scatter plot needs numeric x and y columns.');
      const gi = w.groupBy ? columnIndex(ds, w.groupBy, 'groupBy column') : -1;
      const rows = filteredRows(data, ds, w.filter).filter((r) => typeof r[xi] === 'number' && typeof r[yi] === 'number').slice(0, w.limit ?? 2000);
      const groups = new Map();
      for (const r of rows) { const k = gi < 0 ? ds.columns[yi].name : keyOf(r[gi]) || blank; if (!groups.has(k)) groups.set(k, []); groups.get(k).push([r[xi], r[yi]]); }
      const series = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([name, points]) => ({name, points}));
      return {...base, xLabel: ds.columns[xi].name, yLabel: ds.columns[yi].name, series, total: rows.length, ...prov(rows.length)};
    }
    if (w.kind === 'table') {
      const rows = filteredRows(data, ds, w.filter);
      const dim = w.x || w.groupBy;
      if ((w.agg !== 'none' || w.measures?.length) && dim) {
        const xi = columnIndex(ds, dim);
        const key = xKeyFn(ds, xi, w.grain);
        const ms = plotted(ds, w);
        const g = new Map();
        for (const r of rows) { const k = key(r) || blank; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
        const columns = [{name: ds.columns[xi].name, type: w.grain && ds.columns[xi].type === 'date' ? 'text' : ds.columns[xi].type}, ...ms.map((m) => ({name: m.name === 'Count' || w.measures?.length ? m.name : (AGG_WORD[w.agg] + ' ' + ds.columns[m.col].name).trim(), type: 'number'}))];
        let out = [...g.entries()].map(([k, rs]) => [k === blank ? '' : (columns[0].type === 'number' ? toNumber(k) : k), ...ms.map((m) => round(m.of(rs)))]);
        out = sortRows(out, columns, w.sort || '-' + columns[1].name);
        return {...base, columns, rows: out.slice(0, w.limit ?? 1000), total: out.length, ...prov(rows.length)};
      }
      const idx = (w.y.length ? w.y : ds.columns.map((c) => c.name)).map((y) => columnIndex(ds, y));
      const columns = idx.map((i) => ({name: ds.columns[i].name, type: ds.columns[i].type}));
      let out = rows.map((r) => idx.map((i) => r[i]));
      if (w.sort) out = sortRows(out, columns, w.sort);
      return {...base, columns, rows: out.slice(0, w.limit ?? 1000), total: out.length, ...prov(rows.length)};
    }
    const r = seriesResult(data, ds, w);
    return {...base, ...r, ...(w.horizontal ? {horizontal: true} : {}), ...(w.stacked ? {stacked: true} : {}), ...prov(r.total)};
  } catch (error) {
    return {...base, error: error?.message ?? String(error)};
  }
}

function sortRows(rows, columns, sort) {
  const desc = sort.startsWith('-');
  const name = sort.replace(/^-/, '');
  let i = columns.findIndex((c) => c.name === name);
  if (i < 0 && (name === 'x' || name === 'y')) i = name === 'x' ? 0 : Math.min(1, columns.length - 1);
  if (i < 0) return rows;
  const num = columns[i].type === 'number';
  const cmp = (a, b) => {
    const x = a[i], y = b[i];
    if (x === null || x === '') return 1;
    if (y === null || y === '') return -1;
    const c = num ? x - y : String(x).localeCompare(String(y));
    return desc ? -c : c;
  };
  return rows.slice().sort(cmp);
}

/** Every widget's result, by widget id. */
export function computeAll(data) {
  const out = {};
  for (const w of data.widgets) if (w.kind !== 'text') out[w.id] = computeWidget(data, w);
  for (const w of data.widgets) if (w.kind === 'text') out[w.id] = computeWidget(data, w, out);
  return out;
}

// Live numbers in prose: {{w1}} is widget w1's headline number (a KPI's value, a chart's
// first value of its biggest label... see liveValue), {{w1.change}} its change, so a sentence
// stays true when the data changes. Unknown tokens stay as written (check reports them).
const LIVE = /\{\{\s*([A-Za-z0-9_-]{1,40})(?:\.(value|change|label|target|rows|top|period|vs))?\s*\}\}/g;

/** The text a live token shows, and the dataset it comes from; null when the widget cannot give it. */
export function liveValue(r, field = 'value') {
  if (!r || r.error) return null;
  const pct = (v) => (v >= 0 ? '+' : '') + Math.round(v * 1000) / 10 + '%';
  if (field === 'rows') return typeof r.total === 'number' ? formatNumber(r.total, 'integer') : typeof r.rows === 'number' ? formatNumber(r.rows, 'integer') : null;
  if (r.kind === 'kpi') {
    if (field === 'value') return r.display;
    if (field === 'change') return typeof r.change === 'number' ? pct(r.change) : null;
    if (field === 'label') return r.label;
    if (field === 'target') return r.targetDisplay ?? null;
    if (field === 'period') return r.period ? prettyLabel(r.period) : null;
    if (field === 'vs') return r.vs ? prettyLabel(r.vs) : null;
    return null;
  }
  if (r.series?.length && r.labels?.length && r.kind !== 'scatter') {
    const s = r.series[0];
    let best = -1;
    s.values.forEach((v, i) => { if (v !== null && (best < 0 || v > s.values[best])) best = i; });
    if (best < 0) return null;
    if (field === 'top' || field === 'label') return prettyLabel(r.labels[best]);
    if (field === 'value') return formatNumber(s.values[best], r.format);
    if (field === 'change' && s.values.length >= 2) { const a = s.values.at(-2), b = s.values.at(-1); return a ? pct((b - a) / Math.abs(a)) : null; }
  }
  return null;
}

/** HTML with each {{widget}} token replaced by its live number, marked with where it comes from. */
export function liveText(html, data, results) {
  if (!results || !html.includes('{{')) return html;
  return html.replace(LIVE, (all, id, field) => {
    const r = results[id];
    const v = liveValue(r, field || 'value');
    if (v === null) return all;
    return '<span class="vx-live" data-widget="' + esc(id) + '" data-source="' + esc(r.src ?? '') + '" title="' + esc((r.title || '') + (r.how ? ': ' + r.how : '')) + '">' + esc(v) + '</span>';
  });
}

/** A text widget's Markdown subset (headings, lists, bold, italic, code, links, tables) as HTML. */
export function textHtml(md) {
  try {
    return blocksHtml(mdBlocks(String(md ?? '')).filter((b) => b.t !== 'image' && b.t !== 'chart'));
  } catch {
    return '<p>' + esc(md) + '</p>';
  }
}

// ---------------------------------------------------------------- the ops

const datasetOf = (data, ref, what = 'dataset') => {
  const r = String(ref ?? '');
  const ds = data.datasets.find((d) => d.id === r) ?? data.datasets.find((d) => d.name.toLowerCase() === r.toLowerCase()) ?? (!r && data.datasets.length === 1 ? data.datasets[0] : null);
  if (!ds) throw bad('No ' + what + ' "' + r + '". Datasets: ' + (data.datasets.map((d) => d.id + ' (' + d.name + ')').join(', ') || 'none') + '.');
  return ds;
};
const widgetAt = (data, id) => {
  const at = data.widgets.findIndex((w) => w.id === id);
  if (at < 0) throw bad('No widget "' + id + '". Read the dashboard again (action read) for the widget ids.');
  return at;
};
const blockOf = (list, id, what) => {
  const x = list.find((y) => y.id === id);
  if (!x) throw bad('No ' + what + ' "' + id + '". Read the dashboard again (action read) for the ' + what + ' ids.');
  return x;
};
const WIDGET_FIELDS = ['kind', 'title', 'dataset', 'x', 'y', 'agg', 'groupBy', 'filter', 'sort', 'limit', 'format', 'w', 'h', 'text', 'grain', 'measures', 'target', 'good', 'compare', 'horizontal', 'stacked', 'note', 'latest'];
const fieldsOf = (op) => Object.fromEntries(WIDGET_FIELDS.filter((k) => op[k] !== undefined).map((k) => [k, op[k]]));

/** A dataset made from {name, csv | rows, columns}. */
export function datasetFrom(input) {
  const t = tableFrom(input);
  return cleanDataset({name: input?.name || 'Dataset', ...t, source: input?.source, description: input?.description, link: input?.link, staleAfterHours: input?.staleAfterHours, calcs: input?.calcs});
}
const stamp = (ds, by) => { ds.updated = {at: new Date().toISOString(), by}; };
const META_FIELDS = ['source', 'description', 'link', 'staleAfterHours'];
/** Sets a dataset's source, description, link and staleness from an op (only the fields it has). */
function setMeta(ds, op) {
  const next = cleanDataset({...ds, ...Object.fromEntries(META_FIELDS.filter((k) => op[k] !== undefined).map((k) => [k, op[k]]))}, ds.id);
  if (op.source !== undefined && op.source !== null && !next.source) throw bad('source must be {kind: connector, connector, tool, args, path?, fields?} (a read call), {kind: file, file}, {kind: paste}, {kind: agent, note} or {kind: sample, note}.');
  for (const k of META_FIELDS) { if (next[k] === undefined) delete ds[k]; else ds[k] = next[k]; }
}

/**
 * The changes to a dashboard, by the agent (the `dashboard` tool) or the person (the editor),
 * in order: add_dataset {name, csv|rows, columns?}, replace_rows {dataset, csv|rows},
 * append_rows {dataset, csv|rows}, rename_dataset {dataset, name}, delete_dataset {dataset},
 * set_column_type {dataset, column, type}, add_widget {kind, title, dataset, x, y, ..., after?},
 * update_widget {widget, ...fields}, delete_widget {widget}, move_widget {widget, to (index)},
 * set_filters {filters: [{dataset, column, values}]}, and for the layouts: set_format {layout},
 * set_intro {text}, add_section {section?, heading, text, widgets, after?}, update_section,
 * delete_section, move_section {section, to}, add_step {step?, heading, text, widget, after?},
 * update_step, delete_step, move_step {step, to}, set_short {headline, takeaway, widget, source}.
 * add_widget takes `widget` (an id of your choosing, to refer to it in the same ops), and
 * `section` or `step` to place it there at once. Returns the ids it touched.
 * Person edits (`person`) drop an op on a widget someone else deleted instead of failing.
 */
export function applyOps(data, ops, {person = false} = {}) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw bad('Send 1 to 200 ops.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      if (!op || typeof op !== 'object') throw bad('each op is an object.');
      const kind = op.op;
      if (kind === 'add_dataset') {
        if (data.datasets.length >= MAX_DATASETS) throw bad('a dashboard holds at most ' + MAX_DATASETS + ' datasets.');
        if (op.source !== undefined && op.source !== null && !cleanSource(op.source)) throw bad('source must be {kind: connector, connector, tool, args, path?, fields?} (a read call), {kind: file, file}, {kind: paste}, {kind: agent, note} or {kind: sample, note}.');
        const ds = datasetFrom({...op, source: op.source ?? (person ? {kind: 'paste'} : undefined)});
        if (op.dataset && typeof op.dataset === 'string' && ID.test(op.dataset) && !data.datasets.some((d) => d.id === op.dataset)) ds.id = op.dataset;
        stamp(ds, person ? 'person' : 'agent');
        data.datasets.push(ds);
        touched.push(ds.id);
      } else if (kind === 'set_source') {
        const ds = datasetOf(data, op.dataset);
        setMeta(ds, op);
        touched.push(ds.id);
      } else if (kind === 'add_calc' || kind === 'update_calc') {
        const ds = datasetOf(data, op.dataset);
        const name = oneLine(op.name, 80);
        if (!name) throw bad(kind + ' needs a name.');
        const calcs = ds.calcs ?? [];
        const at = calcs.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());
        if (kind === 'update_calc' && at < 0) throw bad('No calculated column "' + name + '" in "' + ds.name + '".');
        if (kind === 'add_calc' && (at >= 0 || ds.columns.some((c) => c.name.toLowerCase() === name.toLowerCase()))) throw bad('"' + name + '" is already a column of "' + ds.name + '".');
        if (kind === 'add_calc' && calcs.length >= MAX_CALCS) throw bad('a dataset holds at most ' + MAX_CALCS + ' calculated columns.');
        const expr = String(op.expr ?? '').trim();
        parseExpr(expr);
        const next = kind === 'add_calc' ? [...calcs, {name, expr}] : calcs.map((c, i) => i === at ? {name: oneLine(op.rename, 80) || c.name, expr} : c);
        const trial = viewOf({...ds, calcs: next});
        const err = trial.calcErrors?.[kind === 'add_calc' ? name : next[at].name];
        if (err) throw bad('the formula of "' + name + '" fails: ' + err);
        ds.calcs = next;
        touched.push(ds.id);
      } else if (kind === 'delete_calc') {
        const ds = datasetOf(data, op.dataset);
        const name = oneLine(op.name, 80).toLowerCase();
        const before = ds.calcs?.length ?? 0;
        ds.calcs = (ds.calcs ?? []).filter((c) => c.name.toLowerCase() !== name);
        if (ds.calcs.length === before && !person) throw bad('No calculated column "' + op.name + '" in "' + ds.name + '".');
        if (!ds.calcs.length) delete ds.calcs;
      } else if (kind === 'set_summary') {
        data.summary = String(op.text ?? '').slice(0, 600);
      } else if (kind === 'replace_rows' || kind === 'append_rows') {
        const ds = datasetOf(data, op.dataset);
        if (kind === 'replace_rows') {
          const t = tableFrom(op);
          ds.columns = t.columns; ds.rows = t.rows;
        } else {
          const objects = Array.isArray(op.rows) && op.rows.every((r) => r && typeof r === 'object' && !Array.isArray(r));
          let add;
          if (objects) add = op.rows.map((r) => ds.columns.map((c) => coerce(r[c.name], c.type)));
          else {
            const raw = typeof op.csv === 'string' ? parseCsv(op.csv) : Array.isArray(op.rows) ? op.rows.map((r) => Array.isArray(r) ? r : [r]) : [];
            const head = raw[0]?.map((x) => String(x).trim().toLowerCase());
            const isHead = head && ds.columns.every((c) => head.includes(c.name.toLowerCase()));
            const order = isHead ? ds.columns.map((c) => head.indexOf(c.name.toLowerCase())) : ds.columns.map((_c, i) => i);
            add = (isHead ? raw.slice(1) : raw).map((r) => ds.columns.map((c, i) => coerce(r[order[i]], c.type)));
          }
          if (ds.rows.length + add.length > MAX_ROWS) throw bad('a dataset holds at most ' + MAX_ROWS + ' rows.');
          ds.rows.push(...add);
        }
        if (META_FIELDS.some((k) => op[k] !== undefined)) setMeta(ds, op);
        if (ds.calcs) ds.calcs = cleanCalcs(ds.calcs, ds.columns);
        if (ds.calcs && !ds.calcs.length) delete ds.calcs;
        stamp(ds, person ? 'person' : 'agent');
        touched.push(ds.id);
      } else if (kind === 'rename_dataset') {
        const ds = datasetOf(data, op.dataset);
        ds.name = oneLine(op.name, 80) || ds.name;
        touched.push(ds.id);
      } else if (kind === 'delete_dataset') {
        let ds;
        try { ds = datasetOf(data, op.dataset); } catch (e) { if (person) return; throw e; }
        data.datasets = data.datasets.filter((d) => d !== ds);
        data.filters = data.filters.filter((f) => f.dataset !== ds.id);
      } else if (kind === 'set_column_type') {
        const ds = datasetOf(data, op.dataset);
        const i = columnIndex(ds, op.column);
        if (!COLUMN_TYPES.includes(op.type)) throw bad('type must be number, text or date.');
        const old = ds.columns[i].type;
        ds.columns[i].type = op.type;
        for (const r of ds.rows) r[i] = coerce(old === 'number' && r[i] !== null ? String(r[i]) : r[i], op.type);
        touched.push(ds.id);
      } else if (kind === 'add_widget') {
        if (data.widgets.length >= MAX_WIDGETS) throw bad('a dashboard holds at most ' + MAX_WIDGETS + ' widgets.');
        const fields = fieldsOf(op);
        if (op.widget && typeof op.widget === 'string' && ID.test(op.widget) && !data.widgets.some((w) => w.id === op.widget)) fields.id = op.widget;
        if (fields.dataset) fields.dataset = datasetOf(data, fields.dataset).id;
        const w = cleanWidget(fields, data);
        const after = op.after ? data.widgets.findIndex((x) => x.id === op.after) : -1;
        if (after >= 0) data.widgets.splice(after + 1, 0, w); else data.widgets.push(w);
        if (op.section) { const sec = blockOf(data.sections, op.section, 'section'); if (sec.widgets.length < 6) sec.widgets.push(w.id); }
        if (op.step) blockOf(data.steps, op.step, 'step').widget = w.id;
        if (data.layout === 'short' && data.short && !data.short.widget) data.short.widget = w.id;
        touched.push(w.id);
      } else if (kind === 'update_widget') {
        let at;
        try { at = widgetAt(data, op.widget); } catch (e) { if (person) return; throw e; }
        const fields = fieldsOf(op);
        if (fields.dataset) fields.dataset = datasetOf(data, fields.dataset).id;
        data.widgets[at] = cleanWidget({...data.widgets[at], ...fields}, data, data.widgets[at].id);
        touched.push(data.widgets[at].id);
      } else if (kind === 'delete_widget') {
        let at;
        try { at = widgetAt(data, op.widget); } catch (e) { if (person) return; throw e; }
        const [gone] = data.widgets.splice(at, 1);
        for (const sec of data.sections) sec.widgets = sec.widgets.filter((x) => x !== gone.id);
        for (const st of data.steps) if (st.widget === gone.id) st.widget = '';
        if (data.short?.widget === gone.id) data.short.widget = '';
      } else if (kind === 'move_widget') {
        let at;
        try { at = widgetAt(data, op.widget); } catch (e) { if (person) return; throw e; }
        const [w] = data.widgets.splice(at, 1);
        const to = clampInt(op.to, 0, data.widgets.length, data.widgets.length);
        data.widgets.splice(to, 0, w);
        touched.push(w.id);
      } else if (kind === 'set_filters') {
        if (!Array.isArray(op.filters)) throw bad('filters is a list of {dataset, column, values}.');
        data.filters = op.filters.slice(0, MAX_FILTERS).map((f) => {
          const g = cleanGlobalFilter(f, data);
          if (g) columnIndex(viewOf(datasetOf(data, g.dataset)), g.column);
          return g;
        }).filter(Boolean);
      } else if (kind === 'set_format') {
        const layout = LAYOUTS.includes(op.layout) ? op.layout : LAYOUTS.includes(op.format) ? op.format : null;
        if (!layout) throw bad('layout must be dashboard, analysis, scrolly or short.');
        data.layout = layout;
        if (layout === 'short' && !data.short) data.short = cleanShort({widget: data.widgets.find((w) => w.kind !== 'text' && w.kind !== 'table')?.id}, data);
      } else if (kind === 'set_intro') {
        data.intro = String(op.text ?? '').slice(0, 8000);
      } else if (kind === 'add_section' || kind === 'add_step') {
        const list = kind === 'add_section' ? data.sections : data.steps;
        if (list.length >= MAX_SECTIONS) throw bad('at most ' + MAX_SECTIONS + ' ' + (kind === 'add_section' ? 'sections' : 'steps') + '.');
        const wanted = kind === 'add_section' ? op.section : op.step;
        const keep = typeof wanted === 'string' && ID.test(wanted) && !list.some((x) => x.id === wanted) ? wanted : undefined;
        const x = kind === 'add_section' ? cleanSection({heading: op.heading, text: op.text, widgets: op.widgets}, data, keep) : cleanStep({heading: op.heading, text: op.text, widget: op.widget}, data, keep);
        const after = op.after ? list.findIndex((y) => y.id === op.after) : -1;
        if (after >= 0) list.splice(after + 1, 0, x); else list.push(x);
        touched.push(x.id);
      } else if (kind === 'update_section' || kind === 'update_step') {
        const sec = kind === 'update_section';
        let x;
        try { x = blockOf(sec ? data.sections : data.steps, sec ? op.section : op.step, sec ? 'section' : 'step'); } catch (e) { if (person) return; throw e; }
        if (op.heading !== undefined) x.heading = oneLine(op.heading, 160);
        if (op.text !== undefined) x.text = String(op.text ?? '').slice(0, sec ? 8000 : 4000);
        if (sec && op.widgets !== undefined) x.widgets = idsOf(op.widgets, data);
        if (!sec && op.widget !== undefined) x.widget = widgetRef(op.widget, data);
        touched.push(x.id);
      } else if (kind === 'delete_section' || kind === 'delete_step') {
        const sec = kind === 'delete_section';
        const list = sec ? data.sections : data.steps;
        let x;
        try { x = blockOf(list, sec ? op.section : op.step, sec ? 'section' : 'step'); } catch (e) { if (person) return; throw e; }
        list.splice(list.indexOf(x), 1);
      } else if (kind === 'move_section' || kind === 'move_step') {
        const sec = kind === 'move_section';
        const list = sec ? data.sections : data.steps;
        let x;
        try { x = blockOf(list, sec ? op.section : op.step, sec ? 'section' : 'step'); } catch (e) { if (person) return; throw e; }
        list.splice(list.indexOf(x), 1);
        list.splice(clampInt(op.to, 0, list.length, list.length), 0, x);
        touched.push(x.id);
      } else if (kind === 'set_short') {
        const cur = data.short ?? cleanShort({}, data);
        const next = {...cur};
        for (const k of ['headline', 'takeaway', 'widget', 'source']) if (op[k] !== undefined) next[k] = op[k];
        if (op.widget !== undefined && op.widget && !data.widgets.some((w) => w.id === op.widget)) throw bad('No widget "' + op.widget + '".');
        data.short = cleanShort(next, data);
      } else throw bad('op must be add_dataset, replace_rows, append_rows, rename_dataset, delete_dataset, set_column_type, set_source, add_calc, update_calc, delete_calc, set_summary, add_widget, update_widget, delete_widget, move_widget, set_filters, set_format, set_intro, add_section, update_section, delete_section, move_section, add_step, update_step, delete_step, move_step or set_short.');
    } catch (error) {
      throw bad('Op ' + (k + 1) + ': ' + error.message);
    }
  });
  return touched;
}

/** For the agent: an ad-hoc computation (the `query` action). */
export function query(data, {dataset, groupBy, agg = 'sum', y, filter, sort, limit, grain, measures} = {}) {
  const ds = viewOf(datasetOf(data, dataset));
  const f = (Array.isArray(filter) ? filter : []).map(cleanFilter).filter(Boolean);
  const rows = filteredRows(data, ds, f);
  const ys = colsOf(y).map((c) => columnIndex(ds, c));
  const a = AGGS.includes(agg) && agg !== 'none' ? agg : 'sum';
  if (groupBy) {
    const gi = columnIndex(ds, groupBy, 'groupBy column');
    const key = xKeyFn(ds, gi, GRAINS.includes(grain) ? grain : '');
    const g = new Map();
    for (const r of rows) { const k = key(r) || blank; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
    const ms = (Array.isArray(measures) ? measures : []).map((m, i) => typeof m === 'string' ? {name: 'measure' + (i + 1), expr: m} : {name: oneLine(m?.name, 80) || 'measure' + (i + 1), expr: String(m?.expr ?? '')}).filter((m) => m.expr).slice(0, 6);
    ms.forEach((m) => checkMeasures(ds, {measures: [m]}));
    const cols = ys.length || ms.length ? ys : [-1];
    const names = [...cols.map((i) => i < 0 ? 'count' : a + '(' + ds.columns[i].name + ')'), ...ms.map((m) => m.name)];
    let out = [...g.entries()].map(([k, rs]) => ({[ds.columns[gi].name]: k, rows: rs.length, ...Object.fromEntries([...cols.map((i, n) => [names[n], round(aggregate(rs, i, i < 0 ? 'count' : a))]), ...ms.map((m) => [m.name, evalMeasure(m.expr, ds.columns, rs)])])}));
    const order = String(sort || (ds.columns[gi].type === 'date' ? ds.columns[gi].name : '-' + names[0]));
    const by = order.replace(/^-/, '');
    const field = names.includes(by) ? by : by === ds.columns[gi].name ? by : names[0];
    out.sort((p, q) => { const x = p[field], z = q[field]; const c = typeof x === 'number' && typeof z === 'number' ? x - z : String(x).localeCompare(String(z)); return order.startsWith('-') ? -c : c; });
    const total = out.length;
    out = out.slice(0, clampInt(limit, 1, 500, 50));
    return {dataset: ds.name, rows: rows.length, groups: total, result: out};
  }
  if (Array.isArray(measures) && measures.length) {
    const ms = measures.map((m, i) => typeof m === 'string' ? {name: 'measure' + (i + 1), expr: m} : {name: oneLine(m?.name, 80) || 'measure' + (i + 1), expr: String(m?.expr ?? '')}).filter((m) => m.expr).slice(0, 6);
    ms.forEach((m) => checkMeasures(ds, {measures: [m]}));
    return {dataset: ds.name, rows: rows.length, measures: Object.fromEntries(ms.map((m) => [m.name, evalMeasure(m.expr, ds.columns, rows)]))};
  }
  const cols = ys.length ? ys : ds.columns.map((c, i) => c.type === 'number' ? i : -1).filter((i) => i >= 0);
  const stats = Object.fromEntries(cols.map((i) => [ds.columns[i].name, {count: rows.filter((r) => typeof r[i] === 'number').length, sum: round(aggregate(rows, i, 'sum')), avg: round(aggregate(rows, i, 'avg')), min: round(aggregate(rows, i, 'min')), max: round(aggregate(rows, i, 'max'))}]));
  return {dataset: ds.name, rows: rows.length, stats};
}

// ---------------------------------------------------------------- drawing

// Checked for colour-blind separation in light and dark (legends and labels carry identity too);
// the grey comes last, for Other.
const PALETTE = ['#3b6fd8', '#e07a2e', '#2f9e6e', '#7a5af5', '#c2417a', '#a8861a', '#2a8aa0', '#8a8f98'];
export const COLORS = PALETTE;
const tick = (v) => formatNumber(v, 'compact');
const cut = (s, n) => { const t = String(s); return t.length > n ? t.slice(0, n - 1) + '\u2026' : t; };
const svgOpen = (w, h, label) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(label || 'Chart') + '" font-family="-apple-system,Segoe UI,sans-serif" preserveAspectRatio="xMidYMid meet">';

/** Rounded tick steps for an axis from lo to hi. */
function niceTicks(lo, hi, count = 5) {
  if (lo === hi) { hi = lo + 1; lo = Math.min(0, lo); }
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = start; v <= end + step / 2 && out.length < 12; v += step) out.push(Math.round(v / step) * step);
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/**
 * A label as people read it: 2024-03 is "Mar 2024", 2024-03-05 "5 Mar 2024", 2024-Q1 "Q1 2024"
 * (read from the text, so no time zone moves a day). Anything else stays as it is.
 */
export function prettyLabel(label, short = false) {
  const s = String(label ?? '');
  let m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return MONTHS[Number(m[2]) - 1] + ' ' + (short ? "'" + m[1].slice(2) : m[1]);
  m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?$/.exec(s);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + (m[4] ? ' ' + m[4] : short ? '' : ' ' + m[1]);
  m = /^(\d{4})-Q([1-4])$/.exec(s);
  if (m) return 'Q' + m[2] + ' ' + (short ? "'" + m[1].slice(2) : m[1]);
  return s;
}
const KIND_WORD = {bar: 'Bar chart', line: 'Line chart', area: 'Area chart', pie: 'Donut chart', scatter: 'Scatter plot'};
// Text widths are estimated (no fonts on the server): about 0.6 em a character.
const textW = (s, size) => String(s).length * size * 0.6;
const tipAttr = (lines) => ' data-tip="' + esc(lines.filter(Boolean).join('\n')) + '"';

/** What a chart says, for a screen reader: its kind, title and the first values. */
function ariaOf(r) {
  const kind = KIND_WORD[r.kind] ?? 'Chart';
  if (r.kind === 'scatter') return kind + ': ' + (r.title || '') + ', ' + (r.total ?? 0) + ' points.';
  const s = r.series?.[0];
  if (!s) return kind + ': ' + (r.title || '');
  const pairs = (r.labels ?? []).slice(0, 12).map((l, i) => prettyLabel(l) + ' ' + formatNumber(s.values[i], r.format)).join('; ');
  return kind + ': ' + (r.title || '') + (r.series.length > 1 ? ' (' + r.series.map((x) => x.name).join(', ') + ')' : '') + '. ' + pairs + ((r.labels?.length ?? 0) > 12 ? '; and ' + (r.labels.length - 12) + ' more.' : '.');
}

const noData = (width, height, label) => svgOpen(width, height, label + ': no data') + '<text x="' + width / 2 + '" y="' + height / 2 + '" text-anchor="middle" font-size="13" fill="currentColor" fill-opacity=".55">No data</text></svg>';

/**
 * A widget's chart result as SVG: the editor on the web, the page and the share link draw this.
 * Every mark carries data-tip (its label and value) for the tooltips the editor and the page show;
 * the SVG's aria-label says what it shows. Text is sized for the width asked, so ask at the size
 * it is drawn (the editor asks again when a card is resized).
 */
export function widgetSvg(r, {width = 600, height = 280, palette = PALETTE} = {}) {
  const pal = palette?.length ? palette : PALETTE;
  if (!r || r.error) return '';
  const fmt = (v) => formatNumber(v, r.format);
  const label = ariaOf(r);
  if (r.kind === 'pie') {
    const values = (r.series?.[0]?.values ?? []).map((v) => Math.max(0, v ?? 0));
    const total = values.reduce((a, b) => a + b, 0);
    if (!total) return noData(width, height, 'Donut chart');
    // A narrow chart puts the key under the ring.
    const stacked = width < 330;
    const keyRows = stacked ? Math.min(r.labels.length, 6) : Math.max(1, Math.floor((height - 16) / 20));
    const rad = stacked ? Math.max(30, Math.min(width / 2 - 14, (height - keyRows * 18 - 24) / 2)) : Math.min(height / 2 - 12, width * 0.24);
    const cx = stacked ? width / 2 : 16 + rad, cy = stacked ? 10 + rad : height / 2, inner = rad * 0.58;
    let angle = -Math.PI / 2;
    const p = (a, rr) => (cx + rr * Math.cos(a)).toFixed(1) + ' ' + (cy + rr * Math.sin(a)).toFixed(1);
    const slices = values.map((v, i) => {
      if (!v) return '';
      const tip = tipAttr([prettyLabel(r.labels[i]), fmt(v) + ' (' + Math.round((v / total) * 1000) / 10 + '%)']);
      if (v === total) {
        const ring = (rr) => 'M ' + (cx - rr) + ' ' + cy + ' a ' + rr + ' ' + rr + ' 0 1 0 ' + 2 * rr + ' 0 a ' + rr + ' ' + rr + ' 0 1 0 ' + -2 * rr + ' 0 ';
        return '<path d="' + ring(rad) + ring(inner) + '" fill-rule="evenodd" fill="' + pal[i % pal.length] + '"' + tip + '/>';
      }
      const a2 = angle + (v / total) * Math.PI * 2;
      const large = a2 - angle > Math.PI ? 1 : 0;
      const d = 'M ' + p(angle, rad) + ' A ' + rad + ' ' + rad + ' 0 ' + large + ' 1 ' + p(a2, rad) + ' L ' + p(a2, inner) + ' A ' + inner + ' ' + inner + ' 0 ' + large + ' 0 ' + p(angle, inner) + ' Z';
      angle = a2;
      return '<path d="' + d + '" fill="' + pal[i % pal.length] + '" style="stroke:var(--vx-card,#fff)" stroke-width="1.5"' + tip + '/>';
    }).join('');
    const keyX = stacked ? 14 : cx + rad + 24;
    const keyY0 = stacked ? cy + rad + 16 : cy - Math.min(keyRows, r.labels.length) * 10 + 4;
    const room = Math.max(6, Math.floor((width - keyX - 60) / 7));
    const keys = r.labels.slice(0, keyRows).map((l, i) => '<g transform="translate(' + keyX + ',' + (keyY0 + i * (stacked ? 18 : 20)) + ')"' + tipAttr([prettyLabel(l), fmt(values[i]) + ' (' + Math.round((values[i] / total) * 1000) / 10 + '%)']) + '><rect width="10" height="10" rx="2" fill="' + pal[i % pal.length] + '"/><text x="16" y="9.5" font-size="12" fill="currentColor">' + esc(cut(prettyLabel(l), room)) + ' <tspan fill-opacity=".6">' + Math.round((values[i] / total) * 100) + '%</tspan></text></g>').join('');
    return svgOpen(width, height, label) + slices + '<text x="' + cx + '" y="' + (cy + 5) + '" text-anchor="middle" font-size="' + (rad > 60 ? 15 : 12) + '" font-weight="600" fill="currentColor">' + esc(formatNumber(total, r.format === 'percent' ? 'auto' : r.format)) + '</text>' + keys + '</svg>';
  }
  const legend = (r.series?.length ?? 0) > 1;
  const legendRows = legend ? Math.ceil(r.series.length / Math.max(1, Math.floor((width - 50) / 124))) : 0;
  const bottomPad = 24 + legendRows * 18;
  if (r.kind === 'scatter') {
    const pts = r.series.flatMap((s) => s.points);
    if (!pts.length) return noData(width, height, 'Scatter plot');
    const xt = niceTicks(Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0])), Math.max(2, Math.min(6, Math.floor(width / 90))));
    const yt = niceTicks(Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[1])), Math.max(2, Math.min(5, Math.floor(height / 50))));
    const left = 10 + Math.max(...yt.map((v) => textW(tick(v), 10))), right = width - 12, top = 10, bottom = height - bottomPad - 12;
    const X = (v) => left + ((v - xt[0]) / (xt.at(-1) - xt[0] || 1)) * (right - left);
    const Y = (v) => bottom - ((v - yt[0]) / (yt.at(-1) - yt[0] || 1)) * (bottom - top);
    let out = svgOpen(width, height, label);
    out += yt.map((v) => '<line x1="' + left + '" x2="' + right + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="currentColor" stroke-opacity=".1"/><text x="' + (left - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".62">' + esc(tick(v)) + '</text>').join('');
    out += xt.map((v) => '<text x="' + X(v).toFixed(1) + '" y="' + (bottom + 14) + '" font-size="10" text-anchor="middle" fill="currentColor" fill-opacity=".62">' + esc(tick(v)) + '</text>').join('');
    if (r.xLabel) out += '<text x="' + right + '" y="' + (bottom + 27) + '" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".62">' + esc(r.xLabel) + ' →</text>';
    r.series.forEach((s, k) => { out += s.points.map((q) => '<circle cx="' + X(q[0]).toFixed(1) + '" cy="' + Y(q[1]).toFixed(1) + '" r="3.4" fill="' + pal[k % pal.length] + '" fill-opacity=".75"' + tipAttr([legend ? s.name : '', (r.xLabel || 'x') + ': ' + fmt(q[0]), (r.yLabel || 'y') + ': ' + fmt(q[1])]) + '/>').join(''); });
    if (legend) out += legendSvg(r.series, pal, left, height, width, 'circle');
    return out + '</svg>';
  }
  const labels = r.labels ?? [];
  const n = labels.length;
  const stack = r.stacked && r.series.length > 1;
  const totals = stack ? labels.map((_l, i) => r.series.reduce((a, s) => a + Math.max(0, s.values[i] ?? 0), 0)) : null;
  const negs = stack ? labels.map((_l, i) => r.series.reduce((a, s) => a + Math.min(0, s.values[i] ?? 0), 0)) : null;
  const all = stack ? [...totals, ...negs] : (r.series ?? []).flatMap((s) => s.values).filter((v) => v !== null);
  if (!n || !all.length) return noData(width, height, KIND_WORD[r.kind] ?? 'Chart');
  const tipOf = (i) => [prettyLabel(labels[i]), ...r.series.map((s) => (r.series.length > 1 ? s.name + ': ' : '') + fmt(s.values[i])), stack ? 'Total: ' + fmt(totals[i] + negs[i]) : ''];
  if (r.kind === 'bar' && r.horizontal) {
    // Horizontal bars: the labels on the left, the value printed at the end of each bar.
    const k = stack ? 1 : r.series.length;
    const labelW = Math.min(width * 0.38, 8 + Math.max(...labels.map((l) => textW(prettyLabel(l), 11))));
    const valueW = 8 + Math.max(...all.map((v) => textW(fmt(v), 10.5)));
    const left = labelW + 6, right = width - (stack || k > 1 ? 12 : valueW), top = 6, bottom = height - (legend ? bottomPad - 6 : 6);
    const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    const X = (v) => left + ((v - lo) / (hi - lo || 1)) * (right - left);
    const step = (bottom - top) / n, bh = Math.min(28, step * 0.72) / k;
    let out = svgOpen(width, height, label) + '<line x1="' + X(0).toFixed(1) + '" x2="' + X(0).toFixed(1) + '" y1="' + top + '" y2="' + bottom + '" stroke="currentColor" stroke-opacity=".3"/>';
    labels.forEach((l, i) => {
      const y0 = top + step * i + (step - bh * k) / 2;
      out += '<text x="' + (left - 8) + '" y="' + (y0 + bh * k / 2 + 4).toFixed(1) + '" font-size="11" text-anchor="end" fill="currentColor" fill-opacity=".75">' + esc(cut(prettyLabel(l), Math.max(4, Math.floor(labelW / 6.6)))) + '</text>';
      let acc = 0, accNeg = 0;
      r.series.forEach((s, j) => {
        const v = s.values[i]; if (v === null) return;
        let a, b;
        if (stack) { if (v >= 0) { a = acc; b = acc + v; acc = b; } else { a = accNeg + v; b = accNeg; accNeg = a; } } else { a = Math.min(0, v); b = Math.max(0, v); }
        const y = stack ? y0 : y0 + bh * j;
        out += '<rect x="' + X(a).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + Math.max(1, X(b) - X(a)).toFixed(1) + '" height="' + Math.max(1, bh - 1.5).toFixed(1) + '" rx="2" fill="' + pal[j % pal.length] + '"' + tipAttr(tipOf(i)) + '/>';
        if (!stack && k === 1) out += '<text x="' + (X(b) + 5).toFixed(1) + '" y="' + (y + bh / 2 + 3.5).toFixed(1) + '" font-size="10.5" fill="currentColor" fill-opacity=".75">' + esc(fmt(v)) + '</text>';
      });
    });
    if (legend) out += legendSvg(r.series, pal, left, height, width, 'rect');
    return out + '</svg>';
  }
  const yt = niceTicks(Math.min(0, ...all), Math.max(0, ...all), Math.max(2, Math.min(5, Math.floor(height / 45))));
  const lo = yt[0], hi = yt.at(-1);
  const left = 10 + Math.max(...yt.map((v) => textW(tick(v), 10))), right = width - 12, top = 12, bottom = height - bottomPad;
  const Y = (v) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
  const step = (right - left) / n;
  let out = svgOpen(width, height, label);
  out += yt.map((v) => '<line x1="' + left + '" x2="' + right + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="currentColor" stroke-opacity="' + (v === 0 ? '.3' : '.1') + '"/><text x="' + (left - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".62">' + esc(tick(v)) + '</text>').join('');
  // X labels: as many as fit without touching, the first and last kept inside the chart.
  const shortLabels = labels.map((l) => prettyLabel(l, true));
  const widest = Math.min(90, Math.max(...shortLabels.map((l) => textW(l, 10))) + 10);
  const every = Math.max(1, Math.ceil(widest / step));
  out += shortLabels.map((l, i) => {
    if (i % every) return '';
    const x = left + step * (i + 0.5);
    const anchor = x - widest / 2 < left - 8 ? 'start' : x + widest / 2 > width ? 'end' : 'middle';
    return '<text x="' + (anchor === 'start' ? Math.max(2, x - step / 2) : anchor === 'end' ? Math.min(width - 2, x + step / 2) : x).toFixed(1) + '" y="' + (bottom + 14) + '" font-size="10" text-anchor="' + anchor + '" fill="currentColor" fill-opacity=".65">' + esc(cut(l, Math.max(4, Math.floor(step * every / 6.2)))) + '</text>';
  }).join('');
  if (r.kind === 'bar') {
    const k = stack ? 1 : r.series.length;
    const bw = (step * 0.74) / k;
    const printValues = !stack && k === 1 && n <= 16 && bw >= textW(fmt(Math.max(...all.map(Math.abs))), 9.5) + 2;
    labels.forEach((_l, i) => {
      let acc = 0, accNeg = 0;
      r.series.forEach((s, j) => {
        const v = s.values[i]; if (v === null) return;
        let a, b;
        if (stack) { if (v >= 0) { a = acc; b = acc + v; acc = b; } else { a = accNeg + v; b = accNeg; accNeg = a; } } else { a = Math.min(0, v); b = Math.max(0, v); }
        const x = left + step * i + step * 0.13 + (stack ? 0 : bw * j);
        out += '<rect x="' + x.toFixed(1) + '" y="' + Y(b).toFixed(1) + '" width="' + Math.max(1, bw - 1.5).toFixed(1) + '" height="' + Math.max(0.5, Y(a) - Y(b)).toFixed(1) + '" rx="2" fill="' + pal[j % pal.length] + '"' + tipAttr(tipOf(i)) + '/>';
        if (printValues) out += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (v >= 0 ? Y(b) - 4 : Y(a) + 11).toFixed(1) + '" font-size="9.5" text-anchor="middle" fill="currentColor" fill-opacity=".7">' + esc(fmt(v)) + '</text>';
      });
    });
  } else {
    const accs = labels.map(() => 0);
    r.series.forEach((s, j) => {
      const c = pal[j % pal.length];
      const base = stack ? accs.slice() : null;
      const pts = s.values.map((v, i) => { if (v === null) return null; const top2 = stack ? (accs[i] += Math.max(0, v)) : v; return [left + step * (i + 0.5), Y(top2), stack ? Y(base[i]) : Y(Math.max(lo, 0))]; }).filter(Boolean);
      if (!pts.length) return;
      const line = pts.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
      if (r.kind === 'area') out += '<polygon points="' + line + ' ' + pts.slice().reverse().map((q) => q[0].toFixed(1) + ',' + q[2].toFixed(1)).join(' ') + '" fill="' + c + '" fill-opacity="' + (stack ? '.55' : '.16') + '"/>';
      out += '<polyline points="' + line + '" fill="none" stroke="' + c + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      if (n <= 40) out += pts.map((q) => '<circle cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="' + (n <= 24 ? 3 : 2) + '" fill="' + c + '"/>').join('');
    });
    // One hit column per x, so a pointer anywhere above a date reads every series there.
    out += labels.map((_l, i) => '<rect class="vx-hit" x="' + (left + step * i).toFixed(1) + '" y="' + top + '" width="' + step.toFixed(1) + '" height="' + (bottom - top) + '" fill="transparent"' + tipAttr(tipOf(i)) + '/>').join('');
  }
  if (legend) out += legendSvg(r.series, pal, left, height, width, 'rect');
  return out + '</svg>';
}

/** The series key under a chart, wrapped onto as many lines as it needs. */
function legendSvg(series, pal, left, height, width, mark) {
  const per = Math.max(1, Math.floor((width - left) / 124));
  const rows = Math.ceil(series.length / per);
  return series.map((s, k) => {
    const x = left + (k % per) * 124, y = height - 8 - (rows - 1 - Math.floor(k / per)) * 18;
    return '<g transform="translate(' + x + ',' + y + ')">' + (mark === 'circle' ? '<circle cx="5" cy="-4" r="4" fill="' + pal[k % pal.length] + '"/>' : '<rect y="-9" width="10" height="10" rx="2" fill="' + pal[k % pal.length] + '"/>') + '<text x="15" font-size="11" fill="currentColor">' + esc(cut(prettyLabel(s.name), 16)) + '</text></g>';
  }).join('');
}

/** The size a chart is drawn at for a card w columns wide and h rows tall (the page and the first paint). */
export const chartSize = (w) => ({width: 300 * w.w, height: Math.max(170, 150 * w.h + 10)});
/** The SVG of each chart widget, sized by its grid cell (or by sizes: {widgetId: [width, height]}). */
export const svgsOf = (data, results, palette = paletteOf(data.theme), sizes = null) => Object.fromEntries(data.widgets.filter((w) => CHART_KINDS.includes(w.kind)).map((w) => {
  const want = sizes?.[w.id];
  const size = Array.isArray(want) ? {width: clampInt(want[0], 160, 2400, 600), height: clampInt(want[1], 120, 1600, 280)} : chartSize(w);
  return [w.id, widgetSvg(results[w.id], {...size, palette})];
}));
const CHART_KINDS = ['bar', 'line', 'area', 'pie', 'scatter'];

/**
 * The chart colours of a theme: its primary, secondary and accent first, then the default
 * palette for further series (skipping colours too close to the theme's background).
 */
export function paletteOf(theme) {
  const c = theme?.colors;
  if (!c) return PALETTE;
  const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const far = (x, y) => !y || rgb(x).reduce((sum, v, i) => sum + Math.abs(v - rgb(y)[i]), 0) > 90;
  const mine = [c.primary, c.secondary, c.accent].filter((x) => x && far(x, c.background));
  return [...new Set([...mine, ...PALETTE])].slice(0, 8);
}

const PAGE_CSS = ':root{color-scheme:light dark;--bg:#f6f5f2;--card:#fff;--fg:#1f1f1f;--muted:#6b6b6b;--line:#e4e2dc;--good:#1f7a4d;--bad:#b3261e;--tipbg:#1f1f1f;--tipfg:#fff}'
  + '@media (prefers-color-scheme:dark){:root{--bg:#1a1a1a;--card:#232323;--fg:#e6e6e6;--muted:#a3a3a3;--line:#363636;--good:#5cc48c;--bad:#f07b72;--tipbg:#f2f2f2;--tipfg:#1a1a1a}}'
  + 'body{margin:0;padding:36px clamp(14px,4vw,48px) 60px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg)}'
  + 'h1{font:500 28px/1.2 ui-serif,Georgia,serif;margin:0 0 6px}.meta{color:var(--muted);font-size:12.5px;margin-bottom:10px}.summary{font-size:15.5px;line-height:1.5;margin:0 0 16px;max-width:880px}.summary p{margin:0}'
  + '.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px}.chip{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px;background:var(--card)}'
  + '.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;overflow:hidden;min-width:0;container-type:inline-size;display:flex;flex-direction:column}.card h2{font-size:13px;font-weight:600;margin:0 0 8px;opacity:.85}'
  + '.kpi{font:600 32px/1.1 -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:-.5px;font-variant-numeric:tabular-nums}.sub{font-size:12px;color:var(--muted);margin-top:4px}.chg{font-size:12.5px;font-weight:600;margin-top:4px}.chg span{font-weight:400;color:var(--muted)}.good{color:var(--good)}.bad{color:var(--bad)}'
  + '.spark{display:block;width:100%;height:30px;margin-top:6px}.bar{height:6px;border-radius:3px;background:var(--line);margin-top:6px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent,#3b6fd8)}'
  + 'svg{width:100%;height:auto;display:block;color:var(--fg);--vx-card:var(--card)}.err{color:var(--bad);font-size:12.5px}.note{font-size:12px;color:var(--muted);margin-top:6px}'
  + '.src{font-size:11.5px;color:var(--muted);margin-top:auto;padding-top:8px}.src a{color:inherit}'
  + '.sv-n{display:none}@container (max-width:520px){.sv-w{display:none}.sv-n{display:block}}'
  + 'table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);white-space:nowrap}th{font-weight:600;opacity:.8}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}.tw{overflow:auto;max-height:420px}'
  + '.text p{margin:.3em 0}.text h1,.text h2,.text h3{font-family:ui-serif,Georgia,serif;font-weight:500;margin:.4em 0}.vx-live{font-weight:600;font-variant-numeric:tabular-nums;border-bottom:1px dotted currentColor}'
  + '.sources{margin-top:28px;font-size:12.5px;color:var(--muted)}.sources summary{cursor:pointer;font-weight:600;color:var(--fg)}.sources ul{list-style:none;padding:0;margin:8px 0 0}.sources li{padding:8px 0;border-top:1px solid var(--line)}.sources b{color:var(--fg)}.sources .kind{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:0 7px;margin-left:6px;font-size:11px}.sources .stale{color:var(--bad)}'
  + '[data-tip]{cursor:default}rect[data-tip]:not(.vx-hit):hover,path[data-tip]:hover,circle[data-tip]:hover{opacity:.82}.vx-hit:hover{fill:currentColor;fill-opacity:.06}'
  + '.vx-tip{position:fixed;z-index:9;pointer-events:none;max-width:260px;padding:6px 9px;border-radius:7px;background:var(--tipbg);color:var(--tipfg);font-size:12px;line-height:1.4;white-space:pre-line;box-shadow:0 4px 14px rgba(0,0,0,.2);opacity:0;transition:opacity .08s}'
  + '@media (max-width:820px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.card{grid-column:span 2!important}.card.k{grid-column:span 1!important}}@media (max-width:440px){.card.k{grid-column:span 2!important}body{padding:20px 12px 40px}}'
  + '@media print{:root{--bg:#fff;--card:#fff}body{padding:0}.card,figure,.box{break-inside:avoid}.vx-tip{display:none}.sv-n{display:none!important}.sv-w{display:block!important}.sources[open] summary{display:none}}';

// A KPI's small trend line, drawn as the page's own SVG.
function sparkSvg(values, color) {
  const v = (values || []).map((x) => (typeof x === 'number' ? x : 0));
  if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((x, i) => (i / (v.length - 1) * 100).toFixed(1) + ',' + (28 - (x - lo) / span * 24 - 2).toFixed(1)).join(' ');
  return '<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + pts + '" fill="none" stroke="' + esc(color) + '" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>';
}

/** A KPI's change line: "+13.3% Mar 2024 vs Feb 2024", coloured by whether the change is good. */
export function changeText(r) {
  if (typeof r?.change !== 'number') return '';
  return (r.change >= 0 ? '▲ +' : '▼ ') + Math.round(r.change * 1000) / 10 + '%';
}
const periodText = (r) => r.vs ? prettyLabel(r.period) + ' vs ' + prettyLabel(r.vs) : '';

/** A widget's body as static HTML (page, share link). Charts come as a wide and a narrow SVG. */
export function widgetHtml(w, r, {width, height, palette} = {}) {
  if (!r) return '';
  if (r.error) return '<div class="err">' + esc(r.error) + '</div>';
  if (r.kind === 'text') return '<div class="text">' + r.html + '</div>';
  if (r.kind === 'kpi') {
    const ch = changeText(r) ? '<div class="chg ' + (r.good ? 'good' : 'bad') + '">' + esc(changeText(r)) + ' <span>' + esc(periodText(r)) + '</span></div>' : '';
    const tg = typeof r.target === 'number' ? '<div class="sub">Target ' + esc(r.targetDisplay) + (typeof r.progress === 'number' ? ' · ' + Math.round(r.progress * 100) + '%' : '') + '</div><div class="bar"><i style="width:' + Math.max(0, Math.min(100, Math.round((r.progress ?? 0) * 100))) + '%"></i></div>' : '';
    return '<div class="kpi" data-source="' + esc(r.src ?? '') + '">' + esc(r.display) + '</div><div class="sub">' + esc(r.label) + (r.period && !r.vs ? ' · ' + esc(prettyLabel(r.period)) : '') + '</div>' + ch + tg + sparkSvg(r.spark, (palette ?? PALETTE)[0]);
  }
  if (r.kind === 'table') {
    const rows = r.rows.slice(0, 200);
    return '<div class="tw"><table data-source="' + esc(r.src ?? '') + '"><thead><tr>' + r.columns.map((c) => '<th' + (c.type === 'number' ? ' class="n"' : '') + '>' + esc(c.name) + '</th>').join('') + '</tr></thead><tbody>'
      + rows.map((row) => '<tr>' + row.map((v, i) => r.columns[i].type === 'number' ? '<td class="n">' + esc(formatNumber(v, i === 0 ? 'auto' : r.format)) + '</td>' : '<td>' + esc(r.columns[i].type === 'date' ? prettyLabel(v ?? '') : v ?? '') + '</td>').join('') + '</tr>').join('')
      + '</tbody></table></div>' + (r.total > rows.length ? '<div class="sub">' + rows.length + ' of ' + r.total + ' rows</div>' : '');
  }
  const size = {width: width ?? chartSize(w).width, height: height ?? chartSize(w).height};
  const wide = widgetSvg(r, {...size, palette});
  if (width || size.width <= 420) return wide;
  // The page narrows on a phone or beside a chat: a second drawing at that width keeps text legible.
  return '<div class="sv-w">' + wide + '</div><div class="sv-n">' + widgetSvg(r, {width: 400, height: Math.max(220, Math.round(size.height * 0.85)), palette}) + '</div>';
}

const LAYOUT_CSS = {
  analysis: '.doc{max-width:760px;margin:0 auto}.doc>.text{font-size:16px;line-height:1.65}.sec{margin:34px 0}.sec h2{font:500 22px/1.25 ui-serif,Georgia,serif;margin:0 0 8px}.sec .text{font-size:15.5px;line-height:1.65}'
    + '.fig{margin:18px 0;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;container-type:inline-size}.fig figcaption{font-size:13px;font-weight:600;opacity:.85;margin-bottom:8px}',
  scrolly: 'body{padding:0}.hero{max-width:760px;margin:0 auto;padding:56px 20px 24px}.hero .text{font-size:16px;line-height:1.65}'
    + '.scrolly{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:36px;max-width:1240px;margin:0 auto;padding:0 20px 30vh}'
    + '.step{min-height:85vh;display:flex;align-items:center}.box{flex:1;min-width:0;background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:18px 20px;opacity:.45;transition:opacity .3s;box-shadow:0 4px 18px rgba(0,0,0,.05)}.step.on .box{opacity:1}'
    + '.box h2{font:500 20px/1.3 ui-serif,Georgia,serif;margin:0 0 6px}.box .text{font-size:15px;line-height:1.6}'
    + '.stick{position:sticky;top:0;height:100vh;display:flex;align-items:center}.figs{position:relative;width:100%;min-height:60vh}'
    + '.sfig{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);margin:0;opacity:0;transition:opacity .45s;background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:14px}.sfig.on{opacity:1}.sfig figcaption,.inline figcaption{font-size:13px;font-weight:600;margin-bottom:8px}'
    + '.inline{display:none;margin-top:12px}html:not(.js) .stick{display:none}html:not(.js) .inline{display:block}html:not(.js) .scrolly{grid-template-columns:1fr}html:not(.js) .box{opacity:1}'
    + '@media (max-width:820px){.scrolly{grid-template-columns:1fr}.stick{display:none}.inline{display:block}.box{opacity:1}.step{min-height:0;margin:18px 0}}'
    + '@media (prefers-color-scheme:dark){.box,.sfig{background:#232323;border-color:#363636}}',
  short: 'body{display:flex;justify-content:center;padding:24px 14px}.short{width:min(1080px,calc(100vw - 28px));aspect-ratio:1080/1350;container-type:inline-size;box-sizing:border-box;background:#fff;color:#1f1f1f;border-radius:18px;box-shadow:0 10px 40px rgba(0,0,0,.12);padding:6cqw 6cqw 5cqw;display:flex;flex-direction:column;overflow:hidden;border-top:1.6cqw solid var(--accent,#3b6fd8)}'
    + '.short h1{font:600 6.6cqw/1.12 ui-serif,Georgia,serif;margin:0 0 3cqw;letter-spacing:-.02em}.short .chart{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}.short .chart svg{max-height:100%;color:#1f1f1f}'
    + '.short .kpi{font-size:18cqw}.short .sub{font-size:3cqw}.short .take{font-size:3.9cqw;line-height:1.35;margin:3cqw 0 2cqw;font-weight:500}.short .src{font-size:2.4cqw;color:#6b6b6b}',
};

/** The CSS a theme (the artifact's design system) adds to a page. */
function themeCss(theme) {
  const c = theme?.colors ?? {}, f = theme?.fonts ?? {};
  let css = '';
  if (c.background || c.text) css += ':root{color-scheme:light}body{' + (c.background ? 'background:' + c.background + ';' : '') + (c.text ? 'color:' + c.text + ';' : '') + '}svg{color:' + (c.text || '#1f1f1f') + '}';
  if (f.body) css += 'body{font-family:' + f.body + '}';
  if (f.heading) css += 'h1,h2,.sec h2,.box h2,.short h1{font-family:' + f.heading + '}';
  if (c.primary) css += ':root{--accent:' + c.primary + '}';
  if (c.muted) css += '.meta,.sub,.src{color:' + c.muted + '}';
  return css;
}
const pageHead = (title, css) => '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + css + '</style></head><body>';
const whenOf = (date) => date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}) : '';
const whenAt = (date) => date ? new Date(date).toLocaleString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC'}) + ' UTC' : '';
const metaLine = (data, date) => [date ? 'Version of ' + whenOf(date) : '', data.datasets.length ? data.datasets.length + (data.datasets.length > 1 ? ' sources' : ' source') : ''].filter(Boolean).map(esc).join(' · ');

/** Where a dataset comes from, in a few words: "Live from github (list_issues)", "File sales.csv". */
export function sourceWords(ds) {
  const s = ds?.source;
  if (!s) return 'Source not given';
  if (s.kind === 'connector') return 'Live from ' + s.connector + ' (' + s.tool + ')';
  if (s.kind === 'file') return 'File' + (s.file ? ' ' + s.file : '');
  if (s.kind === 'paste') return 'Pasted';
  if (s.kind === 'agent') return 'Gathered by ' + AGENT_NAME + (s.note ? ': ' + s.note : '');
  return 'Sample data' + (s.note ? ': ' + s.note : '');
}
const updatedWords = (ds) => ds.updated ? 'updated ' + whenAt(ds.updated.at) + ' by ' + ({person: 'you', agent: AGENT_NAME, refresh: 'a refresh'}[ds.updated.by] ?? 'you') : '';

/** The line under a card: its dataset and freshness, the computation in its title. */
function srcLine(data, r) {
  const ds = data.datasets.find((d) => d.id === r?.src);
  if (!ds) return '';
  return '<div class="src" title="' + esc(r.how || '') + '">' + esc(ds.name + (ds.source?.kind === 'sample' ? ' (sample)' : '') + (ds.updated ? ' · ' + whenOf(ds.updated.at) : '')) + (isStale(ds) ? ' · <span class="bad">stale</span>' : '') + '</div>';
}

/** The Sources list at the foot of a page: every dataset, where it comes from, its freshness. */
export function sourcesHtml(data) {
  if (!data.datasets.length) return '';
  const item = (ds) => '<li id="src-' + esc(ds.id) + '"><b>' + esc(ds.name) + '</b><span class="kind">' + esc(SOURCE_NAMES[ds.source?.kind] ?? 'Not given') + '</span>'
    + '<div>' + esc([sourceWords(ds), ds.rows.length + ' rows', updatedWords(ds)].filter(Boolean).join(' · ')) + (isStale(ds) ? ' · <span class="stale">stale</span>' : '') + '</div>'
    + (ds.description ? '<div>' + esc(ds.description) + '</div>' : '') + (ds.calcs?.length ? '<div>Calculated: ' + ds.calcs.map((c) => esc(c.name + ' = ' + c.expr)).join('; ') + '</div>' : '')
    + (ds.link ? '<div><a href="' + esc(ds.link) + '" target="_blank" rel="noopener noreferrer">Open the source</a></div>' : '') + '</li>';
  return '<details class="sources" id="sources"><summary>Sources (' + data.datasets.length + ')</summary><ul>' + data.datasets.map(item).join('') + '</ul></details>';
}

// The page's tooltips (every chart mark has data-tip), and #print opens the print dialog.
const PAGE_SCRIPT = '<script>(function(){var t=document.createElement("div");t.className="vx-tip";t.setAttribute("role","tooltip");document.body.appendChild(t);'
  + 'function show(e){var el=e.target&&e.target.closest?e.target.closest("[data-tip]"):null;if(!el){t.style.opacity=0;return;}t.textContent=el.getAttribute("data-tip");t.style.opacity=1;'
  + 'var w=t.offsetWidth,h=t.offsetHeight,x=e.clientX+14,y=e.clientY+14;if(x+w>innerWidth-6)x=e.clientX-w-14;if(y+h>innerHeight-6)y=e.clientY-h-14;t.style.left=Math.max(6,x)+"px";t.style.top=Math.max(6,y)+"px";}'
  + 'document.addEventListener("pointermove",show);document.addEventListener("pointerdown",show);document.addEventListener("scroll",function(){t.style.opacity=0},true);'
  + 'addEventListener("beforeprint",function(){var s=document.getElementById("sources");if(s)s.open=true;});'
  + 'if(location.hash==="#print")setTimeout(function(){print()},400);})();</script>';

/** A widget as a figure of a long-form page, with its title as the caption. */
function figureHtml(data, w, r, palette, cls = 'fig', extra = '') {
  if (!w || !r) return '';
  return '<figure class="' + cls + '" id="w-' + esc(w.id) + '"' + extra + '>' + (r.title ? '<figcaption>' + esc(r.title) + '</figcaption>' : '') + widgetHtml(w, r, {width: 720, height: 340, palette}) + (r.note ? '<div class="note">' + esc(r.note) + '</div>' : '') + srcLine(data, r) + '</figure>';
}
const live = (md, data, results) => liveText(textHtml(md), data, results);

/** A dashboard card: title, body, note and source line, with an id so a link can name it (#w-<id>). */
function cardHtml(data, w, r, palette, part = false) {
  return '<section class="card' + (w.kind === 'kpi' ? ' k' : '') + '" id="w-' + esc(w.id) + '" style="grid-column:span ' + (part ? 4 : w.w) + '">' + (r?.title ? '<h2>' + esc(r.title) + '</h2>' : '') + widgetHtml(w, r, {palette}) + (r?.note ? '<div class="note">' + esc(r.note) + '</div>' : '') + (w.kind === 'text' ? '' : srcLine(data, r)) + '</section>';
}

/**
 * The data as a page of its own, in its layout (dashboard when none was chosen). part: one
 * widget's id, for a page of that widget alone (a link or an embed of one chart).
 */
export function dataPage(data, {title = 'Untitled dashboard', date = '', part = ''} = {}) {
  const results = computeAll(data);
  const palette = paletteOf(data.theme);
  const layout = data.layout || 'dashboard';
  const byId = new Map(data.widgets.map((w) => [w.id, w]));
  if (part) {
    const w = byId.get(part);
    if (!w) return null;
    return pageHead((results[w.id]?.title || title) + ' · ' + title, PAGE_CSS + themeCss(data.theme) + 'body{padding:12px}.grid{grid-template-columns:1fr}.card{grid-column:span 1!important}')
      + '<div class="grid">' + cardHtml(data, w, results[w.id], palette, true) + '</div>' + PAGE_SCRIPT + '</body></html>';
  }
  const css = PAGE_CSS + (LAYOUT_CSS[layout] ?? '') + themeCss(data.theme);
  const summary = data.summary ? '<div class="summary">' + live(data.summary, data, results) + '</div>' : '';
  const foot = sourcesHtml(data) + PAGE_SCRIPT;
  if (layout === 'analysis') {
    const sections = data.sections.length ? data.sections : [{heading: '', text: '', widgets: data.widgets.map((w) => w.id)}];
    const body = sections.map((sec) => '<section class="sec">' + (sec.heading ? '<h2>' + esc(sec.heading) + '</h2>' : '') + (sec.text ? '<div class="text">' + live(sec.text, data, results) + '</div>' : '')
      + sec.widgets.map((id) => figureHtml(data, byId.get(id), results[id], palette)).join('') + '</section>').join('');
    return pageHead(title, css) + '<article class="doc"><h1>' + esc(title) + '</h1><div class="meta">' + metaLine(data, date) + '</div>' + summary
      + (data.intro ? '<div class="text">' + live(data.intro, data, results) + '</div>' : '') + body + foot + '</article></body></html>';
  }
  if (layout === 'scrolly') {
    // Each step shows its chart, or the last chart before it; the inline script switches the
    // sticky chart as the steps scroll by (without scripts, the charts sit inside the steps).
    let current = '';
    const steps = data.steps.map((st) => { if (st.widget) current = st.widget; return {...st, shown: current}; });
    const shownIds = [...new Set(steps.map((st) => st.shown).filter(Boolean))];
    const first = shownIds[0] ?? '';
    const figs = shownIds.map((id) => figureHtml(data, byId.get(id), results[id], palette, 'sfig' + (id === first ? ' on' : ''), ' data-w="' + esc(id) + '"').replace(' id="w-', ' data-id="w-')).join('');
    const stepsHtml = steps.map((st, i) => '<section class="step' + (i === 0 ? ' on' : '') + '" data-w="' + esc(st.shown) + '"><div class="box">' + (st.heading ? '<h2>' + esc(st.heading) + '</h2>' : '') + (st.text ? '<div class="text">' + live(st.text, data, results) + '</div>' : '')
      + (st.widget ? '<div class="inline">' + figureHtml(data, byId.get(st.widget), results[st.widget], palette, 'fig') + '</div>' : '') + '</div></section>').join('');
    const script = '<script>(function(){var steps=document.querySelectorAll(".step"),figs=document.querySelectorAll(".sfig");'
      + 'function show(w){for(var i=0;i<figs.length;i++)figs[i].classList.toggle("on",figs[i].getAttribute("data-w")===w);}'
      + 'if(!("IntersectionObserver" in window))return;var io=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;'
      + 'for(var i=0;i<steps.length;i++)steps[i].classList.remove("on");e.target.classList.add("on");var w=e.target.getAttribute("data-w");if(w)show(w);});},{rootMargin:"-45% 0px -45% 0px"});'
      + 'for(var i=0;i<steps.length;i++)io.observe(steps[i]);})();</script>';
    return pageHead(title, css + '@media print{.stick{display:none!important}.inline{display:block!important}.scrolly{grid-template-columns:1fr!important}.box{opacity:1!important}.step{min-height:0!important;break-before:page}}').replace('</head>', '<script>document.documentElement.className+=" js"</script></head>')
      + '<header class="hero"><h1>' + esc(title) + '</h1><div class="meta">' + metaLine(data, date) + '</div>' + summary + (data.intro ? '<div class="text">' + live(data.intro, data, results) + '</div>' : '') + '</header>'
      + (steps.length ? '<div class="scrolly"><div class="steps">' + stepsHtml + '</div><div class="stick"><div class="figs">' + figs + '</div></div></div>' : '<p class="hero">No steps yet.</p>') + '<div class="hero">' + sourcesHtml(data) + '</div>' + script + PAGE_SCRIPT + '</body></html>';
  }
  if (layout === 'short') {
    const sh = data.short ?? {};
    const w = byId.get(sh.widget) ?? data.widgets.find((x) => CHART_KINDS.includes(x.kind) || x.kind === 'kpi');
    const r = w ? results[w.id] : null;
    const ds = data.datasets.find((d) => d.id === r?.src);
    const source = sh.source || (ds ? ds.name + (ds.source ? ' (' + sourceWords(ds) + ')' : '') : '');
    return pageHead(title, css) + '<div class="short" role="img" aria-label="' + esc(sh.headline || title) + '"><h1>' + esc(sh.headline || title) + '</h1>'
      + '<div class="chart">' + (w && r ? widgetHtml(w, r, {width: 960, height: 760, palette}) : '<p class="sub">No chart yet.</p>') + '</div>'
      + (sh.takeaway ? '<p class="take">' + esc(sh.takeaway) + '</p>' : '') + '<div class="src">' + [source, whenOf(ds?.updated?.at || date)].filter(Boolean).map(esc).join(' · ') + '</div></div>' + PAGE_SCRIPT + '</body></html>';
  }
  const chips = data.filters.map((f) => '<span class="chip">' + esc(f.column) + ': ' + esc(f.values.length ? f.values.join(', ') : 'All') + '</span>').join('');
  const cards = data.widgets.map((w) => cardHtml(data, w, results[w.id], palette)).join('');
  return pageHead(title, css) + '<h1>' + esc(title) + '</h1><div class="meta">' + metaLine(data, date) + '</div>' + summary
    + (chips ? '<div class="chips">' + chips + '</div>' : '') + '<div class="grid">' + (cards || '<p>No widgets yet.</p>') + '</div>' + foot + '</body></html>';
}

/** For the Artifacts page's card: the first three widgets' results, reduced. */
export function dataPreview(data) {
  const out = [];
  for (let w of data.widgets) {
    if (out.length >= 3) break;
    if (w.kind === 'text') continue;
    const r = computeWidget(data, w);
    if (r.error) continue;
    w = {...w, title: r.title};
    if (r.kind === 'kpi') out.push({kind: 'kpi', title: w.title.slice(0, 40), display: r.display});
    else if (r.kind === 'table') out.push({kind: 'table', title: w.title.slice(0, 40), rows: Math.min(r.total, 99999)});
    else if (r.kind === 'scatter') out.push({kind: 'scatter', title: w.title.slice(0, 40), points: (r.series[0]?.points ?? []).slice(0, 40)});
    else {
      const s = (r.series ?? []).slice(0, 2);
      const n = r.labels.length;
      const every = Math.max(1, Math.ceil(n / 24));
      out.push({kind: r.kind, title: w.title.slice(0, 40), values: s.map((x) => x.values.filter((_v, i) => i % every === 0).map((v) => v ?? 0))});
    }
  }
  return {widgets: out, datasets: data.datasets.length, count: data.widgets.length, ...(data.layout ? {layout: data.layout} : {})};
}

// ---------------------------------------------------------------- the check

const READ_CALL = /^(?:get|list|search)_|_read$/;
const MONEY = /revenue|sales|price|cost|amount|spend|arr\b|mrr|gmv|profit|income|budget|salary|fee/i;
// A number written into prose: 1,234  12.5%  $3.2M  450k (not a year, not inside a {{token}}).
const HARD_NUMBER = /(?:[$€£]\s?)?\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b%?|(?:[$€£]\s?)\d+(?:\.\d+)?\s?[kKmMbB]?\b|\b\d+(?:\.\d+)?\s?%|\b\d+(?:\.\d+)?\s?[kKmMbB]\b|\b\d{3,}(?:\.\d+)?\b/g;
const isYear = (s) => /^(19|20)\d{2}$/.test(s.trim());

/** The hours since a dataset's rows changed, or null. */
export const ageHours = (ds, now = Date.now()) => ds.updated?.at ? (now - Date.parse(ds.updated.at)) / 3_600_000 : null;
/** Whether a dataset is older than its staleAfterHours. */
export const isStale = (ds, now = Date.now()) => Boolean(ds.staleAfterHours) && (ageHours(ds, now) ?? 0) > ds.staleAfterHours;

/**
 * What is wrong or worth fixing, for the agent after each change (as Claude's check):
 * errors (a widget or a formula fails), warnings (a misleading chart, data without a source,
 * stale data, a token that shows nothing) and notes (craft). passed: no errors and no warnings.
 */
export function checkData(data, results = computeAll(data), {now = Date.now()} = {}) {
  const problems = [];
  const add = (level, where, message) => { if (problems.length < 40) problems.push({level, where, message}); };
  const ids = new Set(data.widgets.map((w) => w.id));
  for (const ds of data.datasets) {
    const view = viewOf(ds);
    for (const [name, error] of Object.entries(view.calcErrors ?? {})) add('error', ds.id, 'Calculated column "' + name + '" of "' + ds.name + '" fails: ' + error);
    if (!ds.source) add('warning', ds.id, 'Dataset "' + ds.name + '" does not say where its rows come from: set_source {kind: connector|file|paste|agent|sample, ...}.');
    else if (ds.source.kind === 'sample') add('note', ds.id, 'Dataset "' + ds.name + '" is sample data: tell the person which numbers are made up.');
    else if (ds.source.kind === 'connector' && !READ_CALL.test(ds.source.tool)) add('warning', ds.id, 'Dataset "' + ds.name + '" refreshes with ' + ds.source.tool + ', which is not a read tool (get_, list_, search_, *_read): Refresh will refuse it.');
    if (isStale(ds, now)) add('warning', ds.id, 'Dataset "' + ds.name + '" was updated ' + Math.round(ageHours(ds, now)) + ' h ago, past its ' + ds.staleAfterHours + ' h: refresh it.');
    if (!ds.rows.length) add('warning', ds.id, 'Dataset "' + ds.name + '" has no rows.');
  }
  for (const w of data.widgets) {
    const r = results[w.id];
    if (!r) continue;
    if (r.error) { add('error', w.id, (r.title || w.kind) + ': ' + r.error); continue; }
    const where = w.id, name = '"' + (r.title || w.kind) + '"';
    if (['bar', 'line', 'area', 'pie'].includes(w.kind)) {
      const values = (r.series ?? []).flatMap((s) => s.values).filter((v) => v !== null);
      if (!r.labels?.length || !values.length) { add('warning', where, name + ' shows No data: its filters leave no rows, or the column is empty.'); continue; }
      if (w.kind === 'pie') {
        if (r.labels.length > 6) add('warning', where, name + ' is a donut with ' + r.labels.length + ' slices: past 5 or 6 they cannot be compared; use a bar (horizontal: true), or limit.');
        if (w.measures?.length || (w.agg !== 'sum' && w.agg !== 'count')) add('warning', where, name + ' is a donut of ' + (w.measures?.length ? 'a measure' : w.agg + ' values') + ': slices must add up to a whole (sum or count).');
        if ((r.series[0]?.values ?? []).some((v) => v < 0)) add('warning', where, name + ' has negative values, which a donut cannot show: use a bar.');
      }
      if ((w.kind === 'line' || w.kind === 'area') && r.xType === 'text') add('warning', where, name + ' draws a line across categories, which suggests an order they do not have: use a bar, or a date x.');
      if ((w.kind === 'line' || w.kind === 'area') && r.xType === 'date' && !w.grain && r.labels.length > 90) add('note', where, name + ' has ' + r.labels.length + ' points: a grain (week, month) reads better.');
      if (w.kind === 'bar' && !w.horizontal && r.labels.length > 8 && Math.max(...r.labels.map((l) => String(l).length)) > 10) add('note', where, name + ' has ' + r.labels.length + ' long category names: horizontal: true keeps them readable.');
      if (r.more) add('note', where, name + ' shows ' + r.labels.length + ' of ' + (r.labels.length + r.more) + ' categories (limit); say so in its title or note if it matters.');
      if ((r.series?.length ?? 0) > 6) add('note', where, name + ' has ' + r.series.length + ' series: more than 5 or 6 colours cannot be told apart; filter, or split into small charts.');
    }
    if (w.kind === 'kpi') {
      if (r.value === null) add('warning', where, name + ' shows "-": no rows, or no numbers in its column.');
      const col = w.measures?.[0]?.name ?? w.y?.[0] ?? '';
      if (MONEY.test(col + ' ' + (w.title || '')) && (!w.format || w.format === 'auto')) add('note', where, name + ' looks like money: format currency (or currency:EUR).');
    }
    if (w.kind === 'table' && (r.columns?.length ?? 0) > 8 && w.w < 4) add('note', where, name + ' has ' + r.columns.length + ' columns in a ' + w.w + '-wide card: pick the columns that matter (y), or make it 4 wide.');
  }
  // Prose: tokens that show nothing, and numbers written by hand that will not follow the data.
  const prose = [['summary', data.summary], ['intro', data.intro], ...data.widgets.filter((w) => w.kind === 'text').map((w) => [w.id, w.text]),
    ...data.sections.map((x) => [x.id, x.text]), ...data.steps.map((x) => [x.id, x.text]), ...(data.short ? [['short', data.short.headline + ' ' + data.short.takeaway]] : [])];
  let hard = 0;
  for (const [where, text] of prose) {
    if (!text) continue;
    for (const m of String(text).matchAll(LIVE)) {
      if (!ids.has(m[1])) add('warning', where, '{{' + m[1] + '}} names no widget: use a widget id (read gives them).');
      else if (liveValue(results[m[1]], m[2] || 'value') === null) add('warning', where, m[0] + ' shows nothing: that widget has no ' + (m[2] || 'value') + '.');
    }
    const plain = String(text).replace(LIVE, ' ');
    const found = [...plain.matchAll(HARD_NUMBER)].map((m) => m[0]).filter((x) => !isYear(x));
    if (found.length && hard < 4) { hard++; add('note', where, 'Writes ' + found.slice(0, 3).join(', ') + ' by hand: a number that comes from the data is a live token ({{widgetId}}, {{widgetId.change}}), so it stays true.'); }
  }
  if ((data.layout || 'dashboard') === 'dashboard' && data.widgets.length >= 3 && !data.summary) add('note', 'summary', 'No summary: one sentence under the title that says what the numbers say now (set_summary, with live tokens).');
  return {passed: !problems.some((p) => p.level !== 'note'), problems};
}

// ---------------------------------------------------------------- connectors, exports

const ROW_KEYS = ['rows', 'data', 'results', 'items', 'nodes', 'records', 'values', 'entries', 'list', 'issues', 'pulls', 'events', 'messages', 'files', 'tasks'];
const getPath = (o, path) => path.split('.').reduce((v, k) => (v === null || v === undefined ? undefined : v[k]), o);

/**
 * The rows of a connector's answer, as objects: the list at path (dot separated), or the list
 * under rows, data, results, items... or the first list of objects in it. fields picks and names
 * the columns: ["number", "title", "user.login as author"]; without it, nested objects give
 * dotted columns one level down (user.login). Throws when there is no list.
 */
export function rowsFromAnswer(answer, {path = '', fields = []} = {}) {
  let v = answer;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { throw bad('The connector answered with text, not rows.'); } }
  if (path) v = getPath(v, path);
  else if (v && typeof v === 'object' && !Array.isArray(v)) {
    const key = ROW_KEYS.find((k) => Array.isArray(v[k])) ?? Object.keys(v).find((k) => Array.isArray(v[k]) && v[k].some((x) => x && typeof x === 'object'));
    v = key ? v[key] : [v];
  }
  if (!Array.isArray(v)) throw bad('No list of rows in the answer' + (path ? ' at "' + path + '"' : '') + '.');
  const objects = v.slice(0, MAX_ROWS).map((x) => x && typeof x === 'object' && !Array.isArray(x) ? x : {value: x});
  if (fields.length) {
    const picks = fields.map((f) => { const m = /^(.+?)\s+as\s+(.+)$/i.exec(f); return m ? {path: m[1].trim(), name: m[2].trim()} : {path: f.trim(), name: f.trim()}; });
    return objects.map((o) => Object.fromEntries(picks.map((p) => [p.name, getPath(o, p.path) ?? null])));
  }
  return objects.map((o) => {
    const out = {};
    for (const [k, val] of Object.entries(o)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        for (const [k2, v2] of Object.entries(val)) if (v2 === null || typeof v2 !== 'object') out[k + '.' + k2] = v2;
      } else out[k] = Array.isArray(val) ? val.map((x) => x && typeof x === 'object' ? (x.name ?? x.login ?? x.title ?? x.id ?? JSON.stringify(x)) : x).join(', ') : val;
    }
    return out;
  });
}

/** New rows for a dataset (from a refresh): columns keep their types where the names match. */
export function refill(ds, objects) {
  const t = objects.length ? tableFrom({rows: objects}) : {columns: ds.columns, rows: []};
  for (const [i, c] of t.columns.entries()) {
    const old = ds.columns.find((x) => x.name === c.name);
    if (old && old.type !== c.type) { c.type = old.type; for (const r of t.rows) r[i] = coerce(r[i], old.type); }
  }
  ds.columns = t.columns; ds.rows = t.rows;
  if (ds.calcs) { ds.calcs = cleanCalcs(ds.calcs, ds.columns); if (!ds.calcs.length) delete ds.calcs; }
}

const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"' : s; };
/** A dataset as CSV (its calculated columns too), with a header row. */
export function datasetCsv(ds) {
  const v = viewOf(ds);
  return [v.columns.map((c) => csvCell(c.name)).join(','), ...v.rows.map((r) => r.map((x) => typeof x === 'number' ? String(x) : csvCell(x)).join(','))].join('\r\n') + '\r\n';
}

const xmlEsc = (s) => String(s).replace(/[<>&"]/g, (c) => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;'})[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colLetter = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
function sheetXml(rows) {
  const body = rows.map((r, y) => '<row r="' + (y + 1) + '">' + r.map((v, x) => {
    const ref = colLetter(x) + (y + 1);
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'number' && Number.isFinite(v)) return '<c r="' + ref + '"><v>' + v + '</v></c>';
    return '<c r="' + ref + '" t="inlineStr"' + (y === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
  }).join('') + '</row>').join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>' + body + '</sheetData></worksheet>';
}

/** Every dataset as a sheet of an Excel workbook, then a Sources sheet (where each comes from). */
export async function dataXlsx(data) {
  const {writeZip} = await import('../zip.js');
  const used = new Set();
  const nameOf = (n) => { let base = String(n).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 28) || 'Data', name = base, k = 2; while (used.has(name.toLowerCase())) name = base.slice(0, 26) + ' ' + k++; used.add(name.toLowerCase()); return name; };
  const sheets = data.datasets.map((ds) => { const v = viewOf(ds); return {name: nameOf(ds.name), rows: [v.columns.map((c) => c.name), ...v.rows]}; });
  sheets.push({name: nameOf('Sources'), rows: [['Dataset', 'Source', 'Rows', 'Updated', 'Description', 'Link', 'Calculated'], ...data.datasets.map((ds) => [ds.name, sourceWords(ds), ds.rows.length, ds.updated?.at ?? '', ds.description ?? '', ds.link ?? '', (ds.calcs ?? []).map((c) => c.name + ' = ' + c.expr).join('; ')])]});
  const files = [
    {name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>'},
    {name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => '<sheet name="' + xmlEsc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
    {name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>'},
    ...sheets.map((s, i) => ({name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s.rows)})),
  ];
  return writeZip(files);
}

// ---------------------------------------------------------------- files

const MAX_SOURCE = 12_000_000;
// As render.js VIEW_CSP (not imported: render.js loads the kinds).
const PART_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads; frame-ancestors 'self'; base-uri 'none'";

/** The tables of a file the person imports: [{name, rows}] (rows: arrays, the header first). */
export async function tablesOfFile(filename, bytes) {
  const base = String(filename).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'Data';
  const ext = (/\.([a-z0-9]+)$/i.exec(filename)?.[1] ?? '').toLowerCase();
  if (ext === 'xlsx' || ext === 'xlsm' || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    let readXlsx;
    try { ({readXlsx} = await import('../xlsx.js')); } catch { readXlsx = null; }
    if (typeof readXlsx !== 'function') throw bad('Excel import is not available yet, export as CSV.');
    let sheets;
    try { sheets = await readXlsx(bytes, {values: true}); } catch (e) { throw bad('Could not read the workbook: ' + (e?.message || 'unknown error') + '.'); }
    const full = (sheets ?? []).filter((x) => Array.isArray(x?.rows) && x.rows.some((r) => Array.isArray(r) && r.some((c) => c !== null && c !== undefined && String(c).trim() !== '')));
    return full.map((x) => {
      const rows = x.rows.filter((r) => Array.isArray(r) && r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
      return {name: full.length > 1 ? oneLine(x.name, 80) || base : base, rows: rows.slice(0, MAX_ROWS + 1)};
    });
  }
  if (ext === 'xls') throw bad('Old .xls workbooks are not supported: save it as .xlsx or CSV.');
  const text = bytes.toString('utf8');
  if (ext === 'json') {
    let rows;
    try { rows = JSON.parse(text); } catch { throw bad('This JSON file does not parse.'); }
    if (!Array.isArray(rows)) throw bad('A JSON file must hold a list of rows.');
    return rows.length ? [{name: base, rows}] : [];
  }
  if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) throw bad('This file is not text: import a CSV, TSV or .xlsx file.');
  return parseCsv(text).length > 1 ? [{name: base, csv: text}] : [];
}

// ---------------------------------------------------------------- the kind

const json = (data) => data;

export const DESCRIPTION = 'Data: a live dashboard (or a visual analysis, a scrollyteller, a visual short) built from datasets, which the person edits with you; every number shows where it came from. '
  + 'Before you make or substantially change one, read its guide artifact-dashboard (the skill tool, or the artifact tool with action guide): it says how to find the data, record its source, choose charts and write the hand-over. '
  + 'create {title, datasets, widgets, layout?, ops?} makes one; read {id} gives datasets (source, freshness, columns, first rows), widgets with ids and computed results, filters, comments, the last refresh of each live source, and check; '
  + 'edit {id, ops, label} changes it (every edit is a version); query {id, dataset, groupBy, agg, y, measures, grain, filter, sort, limit} computes numbers without changing anything: never guess numbers from the first rows; '
  + 'reply {id, comment, text, resolve} answers a comment thread. '
  + 'A dataset: {name, csv | rows, source, description?, link?, staleAfterHours?}. source says where the rows come from: {kind: connector, connector, tool, args, path?, fields?} for rows you read with a read tool (get_, list_, search_, *_read) of a connector (the person can Refresh it), {kind: file, file}, {kind: paste}, {kind: agent, note} for rows you gathered elsewhere, {kind: sample, note} for made-up rows. Never invent numbers without kind sample. '
  + 'A widget: {kind: kpi|bar|line|area|pie|scatter|table|text, title, dataset, x, y, agg: sum|avg|count|min|max|none, measures: [{name, expr}] (formulas over the group: sum(won) / count()), groupBy, grain: day|week|month|quarter|year (for a date x), filter: [{column, op, value}], sort, limit, format: auto|integer|decimal|compact|percent|currency[:EUR], w 1-4, h 1-4, text (Markdown), note, horizontal, stacked, and for a kpi: target, good: up|down, latest, compare: none}. '
  + 'Ops: add_dataset, replace_rows, append_rows (each may set source), set_source, rename_dataset, delete_dataset, set_column_type, add_calc {dataset, name, expr} (a calculated column: revenue - cost, monthof(day)), update_calc, delete_calc, add_widget (widget: an id you choose; section or step to place it), update_widget, delete_widget, move_widget, set_filters, set_summary {text}, set_format, set_intro, add_section, update_section, delete_section, move_section, add_step, update_step, delete_step, move_step, set_short. '
  + 'In text (summary, intro, sections, steps, text widgets) write numbers from the data as live tokens: {{widgetId}}, {{widgetId.change}}, {{widgetId.top}}, so they stay true. '
  + 'Each result carries check: fix its errors and warnings before you hand over.';

/** The layout blocks, as the agent reads them. */
const layoutOf = (data) => ({layout: data.layout || '', intro: data.intro || '', sections: data.sections, steps: data.steps, short: data.short});

/** What the agent is asked to build when the person picks a format. */
export function buildPrompt(layout) {
  if (layout === 'analysis') return 'Build a visual analysis from its data: a short intro, then 3 to 6 sections, each a heading, a few sentences of findings and the charts that show them (add the widgets, then add_section with their ids).';
  if (layout === 'scrolly') return 'Build a scrollyteller from its data: a short intro, then 4 to 8 steps that tell the story one point at a time, each with the chart that shows its point (add the widgets with ids you choose, then add_step with widget).';
  if (layout === 'short') return 'Build a visual short from its data: the one most striking chart (add it as a widget), a headline that states the finding, a one-line takeaway and the source (set_short).';
  return 'Build a dashboard from its data: 3 or 4 KPIs on top, then the charts and a table that matter most, sized on the 4-column grid.';
}

function resultOf(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this dashboard as a card in the chat and can open it beside the chat. Do not paste its content into your reply. Hand over in a few plain sentences: what it shows and the insight worth knowing, which numbers are sample or assumed, and where the data comes from (a live connector source refreshes with the person\'s own access when they press Refresh or open it).', ...extra};
}

/** The agent's view of a widget's result, kept short. */
function briefResult(r) {
  if (!r) return null;
  if (r.error) return {error: r.error};
  if (r.kind === 'text') return null;
  if (r.kind === 'kpi') return {value: r.value, display: r.display, rows: r.rows, ...(r.change !== undefined ? {change: r.change, period: r.period, vs: r.vs} : {}), ...(r.target !== undefined ? {target: r.target, progress: r.progress} : {})};
  if (r.kind === 'table') return {columns: r.columns.map((c) => c.name), total: r.total, first: r.rows.slice(0, 5)};
  if (r.kind === 'scatter') return {points: r.total, series: r.series.map((s) => s.name)};
  return {labels: r.labels.slice(0, 20), series: r.series.map((s) => ({name: s.name, values: s.values.slice(0, 20)})), ...(r.labels.length > 20 ? {more: r.labels.length - 20} : {})};
}

/** The headline number of each KPI: {widgetId: {title, value}} (the display text). */
function headlines(data, results = computeAll(data)) {
  return Object.fromEntries(data.widgets.filter((w) => w.kind === 'kpi' && results[w.id] && !results[w.id].error).map((w) => [w.id, {title: results[w.id].title, value: results[w.id].display}]));
}

/** The calculated columns' cells of each dataset that has some, for the editor's Data tab. */
export function calcCells(data) {
  const out = {};
  for (const ds of data.datasets) {
    if (!ds.calcs?.length) continue;
    const v = viewOf(ds), n = ds.columns.length;
    out[ds.id] = {columns: v.columns.slice(n), rows: v.rows.map((r) => r.slice(n)), errors: v.calcErrors ?? {}};
  }
  return out;
}

/** The agent's view of a dataset: where it comes from, how fresh, its columns and calculations. */
function briefDataset(ds, now = Date.now()) {
  const v = viewOf(ds);
  return {id: ds.id, name: ds.name, rows: ds.rows.length, columns: v.columns.map((c) => c.calc ? {name: c.name, type: c.type, calc: c.calc} : c),
    source: ds.source ?? null, ...(ds.description ? {description: ds.description} : {}), ...(ds.link ? {link: ds.link} : {}),
    ...(ds.updated ? {updated: ds.updated, ageHours: Math.round(ageHours(ds, now) * 10) / 10} : {}), ...(ds.staleAfterHours ? {staleAfterHours: ds.staleAfterHours, stale: isStale(ds, now)} : {})};
}

export function createKind({service, where, ask, comments, designSystemOf, connectors} = {}) {
  // The last refresh of each live source, by dashboard then dataset: what the agent reads as runs.
  const refreshes = new Map();
  // The artifact's design system as the data's theme (null when none or when it cannot be read).
  const themeFor = async (id) => { try { return cleanTheme(designSystemOf ? await designSystemOf(id) : null); } catch { return null; } };
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this server.', 503);
    return s.artifacts;
  };
  async function load(id, version) {
    const out = await store().bytes(String(id ?? ''), version);
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a dashboard.', 409);
    return {view: out.artifact, data: parseData(out.bytes.toString('utf8')), number: out.number};
  }
  const stampOf = async (view) => view.revision + '.' + (comments ? await comments.stamp(view.id) : '0');
  const full = async (view, data) => {
    const results = computeAll(data);
    const theme = designSystemOf ? await themeFor(view.id) : data.theme;
    return {stamp: await stampOf(view), artifact: view, data, results, svgs: svgsOf(data, results, paletteOf(theme)), palette: paletteOf(theme), theme,
      calcs: calcCells(data), summaryHtml: data.summary ? live(data.summary, data, results) : '', check: checkData(data, results), refreshes: Object.fromEntries(refreshes.get(view.id) ?? [])};
  };
  /** A change by the person (author person, coalesced): fn(data) edits the parsed data. */
  const personEdit = async (id, fn, label = 'Edited by you') => {
    const theme = await themeFor(id);
    let data = null, extra;
    const out = await store().transform(id, (before, v) => {
      if (v.type !== TYPE) throw bad('This artifact is not a dashboard.', 409);
      data = parseData(before);
      extra = fn(data);
      if (designSystemOf) data.theme = theme;
      return dataText(data);
    }, {author: 'person', coalesce: true, label});
    return {view: out.view, data, extra};
  };

  async function create({title, datasets = [], widgets = [], filters = [], layout = '', ops = [], projectId = '', sessionId, author, label}) {
    const data = parseData({});
    if (layout) applyOps(data, [{op: 'set_format', layout}]);
    if (!Array.isArray(datasets)) throw bad('datasets is a list of {name, csv} or {name, rows}.');
    if (datasets.length > MAX_DATASETS) throw bad('At most ' + MAX_DATASETS + ' datasets.');
    datasets.forEach((d, i) => {
      try {
        if (d?.source !== undefined && d?.source !== null && !cleanSource(d.source)) throw bad('source must be {kind: connector, connector, tool, args}, {kind: file, file}, {kind: paste}, {kind: agent, note} or {kind: sample, note}.');
        const ds = datasetFrom(d);
        stamp(ds, author === 'agent' ? 'agent' : 'person');
        data.datasets.push(ds);
      } catch (e) { throw bad('Dataset ' + (i + 1) + ': ' + e.message); }
    });
    if (Array.isArray(widgets) && widgets.length) applyOps(data, widgets.map((w) => ({...w, op: 'add_widget'})));
    if (Array.isArray(filters) && filters.length) applyOps(data, [{op: 'set_filters', filters}]);
    if (Array.isArray(ops) && ops.length) applyOps(data, ops);
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled dashboard', type: TYPE, content: dataText(data), projectId, sessionId, author, label});
    if (sessionId && comments) await comments.setSession(view.id, sessionId);
    return {view, data};
  }

  // ----------------------------------------------------------------- the tool

  const filterItem = {type: 'array', description: 'Rows to keep: each {column, op, value}.', items: {type: 'object', additionalProperties: false, properties: {
    column: {type: 'string', required: true}, op: {type: 'string', required: true, enum: FILTER_OPS}, value: {type: 'json', description: 'A string or number; a list of them for op in.'},
  }}};
  const widgetProps = {
    kind: {type: 'string', enum: WIDGET_KINDS}, title: {type: 'string'}, dataset: {type: 'string', description: 'A dataset id or name.'},
    x: {type: 'string', description: 'The category or date column.'}, y: {type: 'array', items: {type: 'string'}, description: 'Value columns.'},
    agg: {type: 'string', enum: AGGS}, groupBy: {type: 'string'}, filter: filterItem, sort: {type: 'string'}, limit: {type: 'number'},
    format: {type: 'string', description: 'auto, integer, decimal, compact, percent, currency or currency:EUR.'}, w: {type: 'number', description: '1 to 4 grid columns.'}, h: {type: 'number', description: '1 to 4.'},
    text: {type: 'string', description: 'Markdown, for a text widget.'},
    measures: {type: 'array', description: 'Formulas over each group, in place of y and agg: [{name, expr}], expr like sum(won) / count() or avg([Deal size]).', items: {type: 'object', additionalProperties: false, properties: {name: {type: 'string'}, expr: {type: 'string', required: true}}}},
    grain: {type: 'string', enum: GRAINS, description: 'For a date x: group by day, week, month, quarter or year.'},
    note: {type: 'string', description: 'A short caveat shown under the widget.'},
    horizontal: {type: 'boolean', description: 'bar: horizontal bars (long category names, rankings).'},
    stacked: {type: 'boolean', description: 'bar, area with groupBy: stack the series.'},
    target: {type: 'number', description: 'kpi: the goal it is measured against.'},
    good: {type: 'string', enum: ['up', 'down'], description: 'kpi: whether a rise is good (up, default) or bad (down: costs, churn).'},
    latest: {type: 'boolean', description: 'kpi with a date x: show the latest period, not the total.'},
    compare: {type: 'string', enum: ['previous', 'none'], description: 'kpi with a date x: compare with the previous period (default) or not.'},
  };
  const sourceProp = {type: 'json', description: 'Where the rows come from: {kind: connector, connector, tool, args, path?, fields?} | {kind: file, file} | {kind: paste} | {kind: agent, note} | {kind: sample, note}.'};
  const rowsProp = {type: 'array', items: {type: 'json'}, description: 'Rows: objects keyed by column, or arrays with the header row first.'};
  const globalFilters = {type: 'array', description: 'set_filters: the filter chips.', items: {type: 'object', additionalProperties: false, properties: {
    dataset: {type: 'string', required: true}, column: {type: 'string', required: true}, values: {type: 'array', items: {type: 'string'}, description: 'Chosen values; empty: all.'},
  }}};

  function tool() {
    return {
      name: TOOL,
      description: DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'query', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, query, reply: the dashboard id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        layout: {type: 'string', enum: LAYOUTS, description: 'create: the format (default dashboard).'},
        datasets: {type: 'array', description: 'create: the datasets.', items: {type: 'object', additionalProperties: false, properties: {
          name: {type: 'string', required: true}, csv: {type: 'string', description: 'CSV text with a header row.'}, rows: rowsProp,
          source: sourceProp, description: {type: 'string', description: 'One sentence: what the rows are.'}, link: {type: 'string', description: 'The https address of the source (a sheet, a report), if known.'},
          staleAfterHours: {type: 'number', description: 'Hours after which the rows count as stale.'}, columns: {type: 'json', description: 'Optional: column names, or [{name, type: number|text|date}].'},
        }}},
        widgets: {type: 'array', description: 'create: the widgets, in order.', items: {type: 'object', additionalProperties: false, properties: widgetProps}},
        filters: globalFilters,
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['add_dataset', 'replace_rows', 'append_rows', 'rename_dataset', 'delete_dataset', 'set_column_type', 'set_source', 'add_calc', 'update_calc', 'delete_calc', 'set_summary', 'add_widget', 'update_widget', 'delete_widget', 'move_widget', 'set_filters',
            'set_format', 'set_intro', 'add_section', 'update_section', 'delete_section', 'move_section', 'add_step', 'update_step', 'delete_step', 'move_step', 'set_short']},
          widget: {type: 'string', description: 'update_widget, delete_widget, move_widget: the widget id; add_widget: an id you choose (optional); add_step, update_step, set_short: the chart.'},
          layout: {type: 'string', enum: LAYOUTS, description: 'set_format: dashboard, analysis, scrolly or short.'},
          section: {type: 'string', description: 'The section id (add_section: one you choose, optional; add_widget: place it in this section).'},
          step: {type: 'string', description: 'The step id (add_step: one you choose, optional; add_widget: make it this step\'s chart).'},
          heading: {type: 'string', description: 'add_section, update_section, add_step, update_step: the heading.'},
          widgets: {type: 'array', items: {type: 'string'}, description: 'add_section, update_section: the widget ids shown in the section, in order.'},
          headline: {type: 'string', description: 'set_short: the headline (the finding).'},
          takeaway: {type: 'string', description: 'set_short: the one-line takeaway.'},
          source: {type: 'string', description: 'set_short: where the data comes from.'},
          name: {type: 'string', description: 'add_dataset, rename_dataset: its name; add_calc, update_calc, delete_calc: the calculated column.'}, csv: {type: 'string'}, rows: rowsProp,
          expr: {type: 'string', description: 'add_calc, update_calc: the formula, row by row (revenue - cost, if(units > 10, "bulk", "single"), monthof(day)).'},
          rename: {type: 'string', description: 'update_calc: a new name.'},
          source: sourceProp, description: {type: 'string', description: 'add_dataset, set_source: one sentence on what the rows are.'}, link: {type: 'string', description: 'add_dataset, set_source: the https address of the source.'},
          staleAfterHours: {type: 'number', description: 'add_dataset, set_source: hours after which the rows count as stale.'},
          column: {type: 'string', description: 'set_column_type: the column.'}, type: {type: 'string', enum: COLUMN_TYPES, description: 'set_column_type: number, text or date.'},
          to: {type: 'number', description: 'move_widget: the new position, from 0.'}, after: {type: 'string', description: 'add_widget: the widget id to place it after.'},
          filters: globalFilters,
          ...widgetProps,
          text: {type: 'string', description: 'add_widget (a text widget), set_summary (one sentence under the title), set_intro, add_section, update_section, add_step, update_step: Markdown with live tokens such as {{widgetId}}.'},
          dataset: {type: 'string', description: 'A dataset id or name.'},
        }}},
        dataset: {type: 'string', description: 'query: the dataset id or name.'},
        groupBy: {type: 'string', description: 'query: the column to group by.'},
        agg: {type: 'string', enum: AGGS, description: 'query: the aggregation (default sum).'},
        y: {type: 'array', items: {type: 'string'}, description: 'query: the value columns.'},
        filter: filterItem,
        sort: {type: 'string', description: 'query: a result column, - for descending.'},
        limit: {type: 'number', description: 'query: at most this many groups.'},
        measures: {type: 'array', items: {type: 'json'}, description: 'query: formulas over each group or all rows: ["sum(won) / count()"] or [{name, expr}].'},
        grain: {type: 'string', enum: GRAINS, description: 'query: with a date groupBy, the period (month...).'},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Dashboards need an agent session.');
        const {sessionId, projectId} = await where(session);
        return run(args, {sessionId, projectId});
      },
    };
  }

  /** One tool call (also used by the tests without a session). */
  async function run(args, {sessionId, projectId} = {}) {
    if (args.action === 'create') {
      if (!args.title) throw new Error('A title is required.');
      const {view, data} = await create({title: args.title, datasets: args.datasets ?? [], widgets: args.widgets ?? [], filters: args.filters ?? [], layout: args.layout ?? '', ops: args.ops ?? [], projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
      const results = computeAll(data);
      return resultOf(view, {...layoutOf(data), datasets: data.datasets.map((d) => briefDataset(d)), widgets: data.widgets.map((w) => ({id: w.id, kind: w.kind, title: w.title, result: briefResult(results[w.id])})), check: checkData(data, results)});
    }
    const id = String(args.id ?? '');
    if (args.action === 'read') {
      const {view, data} = await load(id);
      const results = computeAll(data);
      const open = comments ? (await comments.list(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, widget: c.blockId, messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))})) : [];
      return {id, title: view.title, version: view.version,
        datasets: data.datasets.map((d) => ({...briefDataset(d), first: viewOf(d).rows.slice(0, 5)})),
        widgets: data.widgets.map((w) => ({...w, result: briefResult(results[w.id])})),
        filters: data.filters, summary: data.summary, ...layoutOf(data), openComments: open,
        refreshes: Object.fromEntries(refreshes.get(id) ?? []), check: checkData(data, results)};
    }
    if (args.action === 'edit') {
      let touched = [];
      let data = null;
      let headline = {};
      const theme = await themeFor(id);
      const out = await store().transform(id, (before, v) => {
        if (v.type !== TYPE || !isDataText(before)) throw bad('This artifact is not a dashboard.');
        data = parseData(before);
        headline = headlines(data);
        touched = applyOps(data, args.ops);
        if (designSystemOf) data.theme = theme;
        return dataText(data);
      }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
      let view = out.view;
      if (args.title) view = await store().rename(id, args.title);
      const results = computeAll(data);
      const errors = data.widgets.filter((w) => results[w.id]?.error).map((w) => ({widget: w.id, error: results[w.id].error}));
      // Headline numbers that moved (old and new), so the agent can tell the person.
      const after = headlines(data, results);
      const moved = Object.entries(headline).filter(([k, x]) => after[k] && after[k].value !== x.value).map(([k, x]) => ({widget: k, title: after[k].title, before: x.value, after: after[k].value}));
      return resultOf(view, {changed: touched, layout: data.layout || 'dashboard', widgets: data.widgets.filter((w) => touched.includes(w.id)).map((w) => ({id: w.id, kind: w.kind, title: w.title, result: briefResult(results[w.id])})), ...(errors.length ? {widgetErrors: errors} : {}), ...(moved.length ? {moved} : {}), check: checkData(data, results)});
    }
    if (args.action === 'query') {
      const {view, data} = await load(id);
      return {...resultOf(view), note: 'Computed from the dashboard\'s data; nothing changed.', query: query(data, args)};
    }
    if (args.action === 'reply') {
      const {view} = await load(id);
      const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
      return {dashboard: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
    }
    throw new Error('Use create, read, edit, query or reply.');
  }

  // ----------------------------------------------------------------- the routes

  function routes(route, body) {
    route('/api/artifacts/data', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, data} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {...await full(view, data), comments: comments ? await comments.list(id) : [], sessionId: (comments ? await comments.sessionOf(id) : null) ?? view.sessionId ?? null};
    });
    route('/api/artifacts/data/version', ['GET'], async (_r, url) => {
      const {view, data, number} = await load(url.searchParams.get('id') ?? '', Number(url.searchParams.get('version')) || undefined);
      const results = computeAll(data);
      return {artifact: view, number, data, results, svgs: svgsOf(data, results), calcs: calcCells(data), summaryHtml: data.summary ? live(data.summary, data, results) : ''};
    });
    route('/api/artifacts/data/create', ['POST'], async (request) => {
      const input = await body(request);
      const datasets = typeof input.csv === 'string' && input.csv.trim() ? [{name: oneLine(input.name, 80) || 'Data', csv: input.csv}] : [];
      const {view, data} = await create({title: input.title, datasets, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      return json(await full(view, data));
    });
    route('/api/artifacts/data/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view, data = null;
      if (Array.isArray(input.ops) && input.ops.length) ({view, data} = await personEdit(id, (d) => applyOps(d, input.ops, {person: true})));
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !data) { const l = await load(id); view = view ?? l.view; data = data ?? l.data; }
      return full(view, data);
    });
    route('/api/artifacts/data/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a dashboard.', 409);
      const text = dataText(parseData(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route('/api/artifacts/data/comment', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, data} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const w = data.widgets.find((x) => x.id === input.widgetId);
        thread = await comments.add(id, {blockId: w?.id ?? '', quote: w ? (w.title || autoTitle(data, w) || w.kind) : '', text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Dashboard comment] ' + (name || 'The person') + ' mentioned you in a comment on the dashboard "' + view.title + '" (dashboard id ' + id + ')' + (thread.blockId ? ', on widget ' + thread.blockId + (thread.quote ? ' ("' + oneLine(thread.quote, 120) + '")' : '') : '') + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the dashboard (dashboard tool, action read; action query for numbers), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await comments.list(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    // A file the person brings: CSV or TSV text, a JSON list of rows, or an Excel workbook
    // (each sheet with rows becomes a dataset; artifacts/xlsx.js reads it when it is there).
    route('/api/artifacts/data/source', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const filename = oneLine(input.filename, 200) || 'data.csv';
      const b64 = String(input.base64 ?? '');
      if (!b64) throw bad('Send the file as base64.');
      if (b64.length > MAX_SOURCE * 4 / 3 + 8) throw bad('The file is too big (at most ' + Math.round(MAX_SOURCE / 1e6) + ' MB).', 413);
      const bytes = Buffer.from(b64, 'base64');
      const tables = await tablesOfFile(filename, bytes);
      if (!tables.length) throw bad('No rows in ' + filename + '.');
      const {view, data, extra} = await personEdit(id, (d) => applyOps(d, tables.slice(0, Math.max(1, MAX_DATASETS - d.datasets.length)).map((t) => ({op: 'add_dataset', ...t}))), 'Imported ' + filename);
      return {...await full(view, data), added: extra};
    });
    // The format the person picked; with build, the agent is asked to build it from the data.
    route('/api/artifacts/data/format', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const layout = String(input.format ?? input.layout ?? '');
      if (!LAYOUTS.includes(layout)) throw bad('format must be dashboard, analysis, scrolly or short.');
      const {view, data} = await personEdit(id, (d) => applyOps(d, [{op: 'set_format', layout}]), LAYOUT_NAMES[layout]);
      let asked = null;
      if (input.build === true && ask) {
        asked = await ask(view, '[' + LAYOUT_NAMES[layout] + ' request] The person picked the format "' + LAYOUT_NAMES[layout] + '" for "' + view.title + '" (dashboard id ' + id + '). ' + buildPrompt(layout)
          + (data.datasets.length ? ' Its data: ' + data.datasets.map((d) => d.name + ' (' + d.rows.length + ' rows; ' + d.columns.map((c) => c.name).join(', ') + ')').join('; ') + '.' : ' It has no data yet: ask the person where the numbers come from.')
          + (typeof input.text === 'string' && input.text.trim() ? ' They add: ' + input.text.trim().slice(0, 2000) : '')
          + ' Read it first (dashboard tool, action read; action query for numbers), then build it with action edit. In the chat, say in one or two lines what you built.');
      }
      return {...await full(view, data), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route('/api/artifacts/data/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, data} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const w = data.widgets.find((x) => x.id === input.widgetId);
      const asked = await ask(view, '[Dashboard request] About the dashboard "' + view.title + '" (dashboard id ' + id + ')' + (w ? ', widget ' + w.id + ' ("' + oneLine(w.title || w.kind, 120) + '")' : '') + ':\n\n' + text
        + '\n\nRead the dashboard (dashboard tool, action read; action query for numbers) and make the change with action edit. When the request is about data from the person\'s connectors, read it with your connector tools and add what you read with op add_dataset (name, rows), then build what fits the format (' + (LAYOUT_NAMES[data.layout] || 'Dashboard') + '). In the chat, say in one or two lines what you changed or found.');
      return {asked: true, sessionId: asked.sessionId};
    });
    // Refresh: run each live source's stored read call again through the person's connector
    // (connectors.js: read tools only, and only once they allowed that connector for this
    // dashboard). New rows make a version; the same rows only record when they were checked.
    route('/api/artifacts/data/refresh', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, data} = await load(id);
      const live = (d) => d.source?.kind === 'connector';
      const targets = input.dataset ? [datasetOf(data, input.dataset)] : data.datasets.filter((d) => live(d) && (input.auto !== true || d.source.refresh !== 'manual'));
      if (!targets.length) throw bad('This dashboard has no live source to refresh.');
      if (!connectors) throw bad('Connectors are not available on this server.', 503);
      const outcome = {};
      const fresh = new Map();
      for (const ds of targets) {
        const at = new Date().toISOString();
        if (!live(ds)) { outcome[ds.id] = {ok: false, at, code: 'not_live', message: '"' + ds.name + '" is not a live source: ' + sourceWords(ds) + '.'}; continue; }
        const answer = await connectors.handle({id, op: 'callTool', data: {server: ds.source.connector, tool: ds.source.tool, args: ds.source.args ?? {}}});
        if (answer.error) { outcome[ds.id] = {ok: false, at, connector: ds.source.connector, code: answer.error.code, message: answer.error.message}; continue; }
        try {
          const objects = rowsFromAnswer(answer.result?.payload, ds.source);
          const next = {...ds, columns: ds.columns.map((c) => ({...c})), rows: []};
          refill(next, objects);
          const same = JSON.stringify([next.columns, next.rows]) === JSON.stringify([ds.columns, ds.rows]);
          outcome[ds.id] = {ok: true, at, rows: next.rows.length, changed: !same};
          if (!same) fresh.set(ds.id, objects);
        } catch (e) { outcome[ds.id] = {ok: false, at, connector: ds.source.connector, code: 'unreadable', message: e.message}; }
      }
      const log = refreshes.get(id) ?? new Map();
      for (const [k, v] of Object.entries(outcome)) log.set(k, v);
      refreshes.set(id, log);
      let shown = {view, data};
      if (fresh.size) {
        const names = data.datasets.filter((d) => fresh.has(d.id)).map((d) => d.name).join(', ');
        shown = await personEdit(id, (d) => { for (const ds of d.datasets) if (fresh.has(ds.id)) { refill(ds, fresh.get(ds.id)); stamp(ds, 'refresh'); } }, 'Refreshed ' + names);
      }
      return {...await full(shown.view, shown.data), refreshed: outcome};
    });
    // The charts again at the sizes the editor draws them (text stays legible at any width).
    route('/api/artifacts/data/svgs', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, data} = await load(id, Number(input.version) || undefined);
      const sizes = input.sizes && typeof input.sizes === 'object' ? Object.fromEntries(Object.entries(input.sizes).slice(0, MAX_WIDGETS)) : {};
      const theme = designSystemOf ? await themeFor(view.id) : data.theme;
      const results = computeAll(data);
      const all = svgsOf({...data, widgets: data.widgets.filter((w) => sizes[w.id])}, results, paletteOf(theme), sizes);
      return {svgs: all};
    });
    // Downloads: a dataset as CSV, every dataset as an Excel workbook (with a Sources sheet), the
    // dashboard's JSON, or the page as one HTML file.
    route('/api/artifacts/data/export', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, data} = await load(id, Number(url.searchParams.get('version')) || undefined);
      const format = url.searchParams.get('format') ?? 'csv';
      const slug = String(view.title || 'dashboard').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'dashboard';
      const send = (bytes, type, name) => new Response(bytes, {headers: {'content-type': type, 'content-disposition': 'attachment; filename="' + name + '"', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
      if (format === 'csv') {
        const ds = datasetOf(data, url.searchParams.get('dataset') ?? '');
        const name = String(ds.name).normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'data';
        return send('\ufeff' + datasetCsv(ds), 'text/csv; charset=utf-8', name + '.csv');
      }
      if (format === 'xlsx') return send(await dataXlsx(data), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', slug + '.xlsx');
      if (format === 'json') return send(dataText(data), 'application/json; charset=utf-8', slug + '.json');
      if (format === 'html') {
        const theme = designSystemOf ? await themeFor(view.id) : data.theme;
        return send(dataPage({...data, theme}, {title: view.title, date: view.versions?.at(-1)?.createdAt ?? ''}), 'text/html; charset=utf-8', slug + '.html');
      }
      throw bad('format must be csv, xlsx, json or html.');
    });
    // One widget on a page of its own (Copy link to a chart; an embed of one part).
    route('/api/artifacts/data/part', ['GET'], async (_r, url) => {
      const {view, data} = await load(url.searchParams.get('id') ?? '');
      const theme = designSystemOf ? await themeFor(view.id) : data.theme;
      const html = dataPage({...data, theme}, {title: view.title, part: url.searchParams.get('widget') ?? ''});
      if (!html) throw bad('No such widget on this dashboard.', 404);
      return new Response(html, {headers: {'content-type': 'text/html; charset=utf-8', 'content-security-policy': PART_CSP, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'}});
    });
  }

  async function preview(id) {
    try { const {data} = await load(id); return dataPreview(data); } catch { return null; }
  }
  function page(text, {title, date} = {}) {
    if (!isDataText(text)) return null;
    return dataPage(parseData(text), {title, date});
  }

  return {type: TYPE, toolName: TOOL, tool, routes, preview, page, run};
}
