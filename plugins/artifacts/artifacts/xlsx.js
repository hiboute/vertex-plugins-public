/**
 * artifacts/xlsx.js: reads an Excel workbook (.xlsx) with our own code: the zip (zip.js) and a
 * small XML reader for the parts a spreadsheet needs.
 *
 *   readXlsx(buffer, {maxCells}) -> [{name, rows}]
 *
 * rows is a list of rows from A1, each a list of values: a number, a string, a boolean, or a
 * formula as "=..." when the cell has one. Shared strings, inline strings (t="inlineStr"),
 * formula strings (t="str"), booleans (t="b") and errors (t="e") are read; dates stay serial
 * numbers; merged cells, styles and charts are ignored. At most maxCells cells (200,000) are read.
 */
import { readZip, writeZip } from './zip.js';

export const MAX_XLSX_CELLS = 200_000;
const bad = (message) => Object.assign(new Error(message), {status: 400});

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
/** XML text with its entities (and Excel's _xHHHH_ escapes) decoded. */
export function xmlText(s) {
  return String(s ?? '')
    .replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[e] ?? m;
    })
    .replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** The attributes of a start tag's text (`a="1" r:id='x'`), local names without their prefix too. */
export function attrs(text) {
  const out = {};
  const re = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(text))) {
    const value = xmlText(m[3] ?? m[4] ?? '');
    out[m[1]] = value;
    const local = m[1].includes(':') ? m[1].slice(m[1].indexOf(':') + 1) : null;
    if (local && !(local in out)) out[local] = value;
  }
  return out;
}

/**
 * The elements of an XML text as a flat list of events: {open: name, attrs, self} and
 * {close: name}, and {text} between them. Names lose their namespace prefix. Comments,
 * processing instructions and CDATA (as text) are handled.
 */
export function* xmlEvents(xml) {
  const s = String(xml);
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { if (i < s.length) yield {text: xmlText(s.slice(i))}; return; }
    if (lt > i) yield {text: xmlText(s.slice(i, lt))};
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt + 9); yield {text: s.slice(lt + 9, e < 0 ? s.length : e)}; i = e < 0 ? s.length : e + 3; continue; }
    if (s[lt + 1] === '?' || s[lt + 1] === '!') { const e = s.indexOf('>', lt); i = e < 0 ? s.length : e + 1; continue; }
    // The tag's end, skipping > inside quoted attribute values.
    let j = lt + 1, quote = '';
    for (; j < s.length; j++) {
      const ch = s[j];
      if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') break;
    }
    const inner = s.slice(lt + 1, j);
    i = j + 1;
    if (inner[0] === '/') { yield {close: localName(inner.slice(1).trim())}; continue; }
    const self = inner.endsWith('/');
    const body = self ? inner.slice(0, -1) : inner;
    const sp = body.search(/\s/);
    const name = localName(sp < 0 ? body : body.slice(0, sp));
    yield {open: name, attrs: sp < 0 ? {} : attrs(body.slice(sp)), self};
  }
}
const localName = (n) => { const k = n.indexOf(':'); return k < 0 ? n : n.slice(k + 1); };

/** "AB12" -> {c: 27, r: 11}; null when it is not a cell reference. */
export function cellRef(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(String(ref ?? ''));
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return {c: c - 1, r: Number(m[2]) - 1};
}

/** The shared strings table: each <si>, its <t> texts joined (rich text runs included, phonetic runs left out). */
export function sharedStrings(xml) {
  const out = [];
  let cur = null, inT = false, skip = 0;
  for (const e of xmlEvents(xml)) {
    if (e.open === 'si' && !e.self) { cur = ''; continue; }
    if (e.open === 'si' && e.self) { out.push(''); continue; }
    if (e.close === 'si') { out.push(cur ?? ''); cur = null; continue; }
    if (e.open === 'rPh' && !e.self) { skip++; continue; }
    if (e.close === 'rPh') { skip = Math.max(0, skip - 1); continue; }
    if (e.open === 't' && !e.self) { inT = true; continue; }
    if (e.close === 't') { inT = false; continue; }
    if (e.text !== undefined && inT && cur !== null && !skip) cur += e.text;
  }
  return out;
}

const decoder = (data) => data.toString('utf8').replace(/^\ufeff/, '');

/**
 * One worksheet's cells as rows. budget: {left} cells still allowed. values: a formula cell gives
 * its cached result (what Excel last computed) instead of "=formula", for readers that cannot
 * compute formulas themselves (dashboards).
 */
export function sheetRows(xml, strings, budget = {left: MAX_XLSX_CELLS}, {values = false} = {}) {
  const rows = [];
  let rowIndex = -1, cell = null, field = null, inIs = false, isT = false;
  const put = () => {
    if (!cell) return;
    const {r, c} = cell;
    let value;
    if (cell.f !== null && cell.f !== '' && !(values && cell.v !== null)) value = '=' + cell.f;
    else if (cell.t === 's') { const k = Number(cell.v); value = Number.isInteger(k) && k >= 0 && k < strings.length ? strings[k] : ''; }
    else if (cell.t === 'inlineStr') value = cell.is;
    else if (cell.t === 'str' || cell.t === 'e') value = cell.v ?? '';
    else if (cell.t === 'b') value = cell.v === '1' || /^true$/i.test(cell.v ?? '');
    else if (cell.v === null || cell.v === '') value = null;
    else { const n = Number(cell.v); value = Number.isFinite(n) ? n : cell.v; }
    if (value === null || value === '') return;
    if (budget.left <= 0) throw Object.assign(bad('The workbook has more than ' + MAX_XLSX_CELLS.toLocaleString('en-US') + ' cells.'), {tooBig: true});
    budget.left--;
    while (rows.length <= r) rows.push([]);
    const row = rows[r];
    while (row.length < c) row.push('');
    row[c] = value;
  };
  for (const e of xmlEvents(xml)) {
    if (e.open === 'row') {
      const n = Number(e.attrs.r);
      rowIndex = Number.isInteger(n) && n >= 1 ? n - 1 : rowIndex + 1;
      continue;
    }
    if (e.open === 'c') {
      const at = cellRef(e.attrs.r);
      const c = at ? at.c : (cell && cell.r === rowIndex ? cell.c + 1 : 0);
      const r = at ? at.r : Math.max(0, rowIndex);
      cell = {r, c, t: e.attrs.t ?? 'n', v: null, f: null, is: ''};
      if (e.self) { put(); }
      continue;
    }
    if (e.close === 'c') { put(); continue; }
    if (!cell) continue;
    if (e.open === 'v' || e.open === 'f') { if (!e.self) field = e.open; else if (e.open === 'f') cell.f = cell.f ?? null; continue; }
    if (e.close === 'v' || e.close === 'f') { field = null; continue; }
    if (e.open === 'is') { inIs = !e.self; continue; }
    if (e.close === 'is') { inIs = false; continue; }
    if (inIs && e.open === 't') { isT = !e.self; continue; }
    if (inIs && e.close === 't') { isT = false; continue; }
    if (e.text !== undefined) {
      if (field === 'v') cell.v = (cell.v ?? '') + e.text;
      else if (field === 'f') cell.f = (cell.f ?? '') + e.text;
      else if (inIs && isT) cell.is += e.text;
    }
  }
  // Rows of equal length are not needed; trailing empty rows are not kept.
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}

const BUILTIN_FORMATS = {1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0;(#,##0)', 38: '#,##0;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 49: '@'};
const rgbOf = (a) => { const v = String(a?.rgb ?? ''); return /^[0-9a-f]{8}$/i.test(v) ? '#' + v.slice(2).toLowerCase() : /^[0-9a-f]{6}$/i.test(v) ? '#' + v.toLowerCase() : null; };
/**
 * The looks of a workbook's cell styles (styles.xml): one per cellXfs entry, as
 * {b, i, u, s, color, fill, align, wrap, borders ("trbl"), numFmt (its format code)}.
 */
export function cellStyles(xml) {
  const numFmts = new Map();
  const fonts = [], fills = [], borders = [], xfs = [];
  let where = null, cur = null;
  for (const e of xmlEvents(xml)) {
    if (e.open === 'numFmt') { numFmts.set(Number(e.attrs.numFmtId), e.attrs.formatCode ?? ''); continue; }
    if (e.open === 'fonts' || e.open === 'fills' || e.open === 'borders' || e.open === 'cellXfs' || e.open === 'cellStyleXfs' || e.open === 'dxfs') { where = e.self ? null : e.open; continue; }
    if (e.close && e.close === where) { where = null; continue; }
    if (where === 'fonts') {
      if (e.open === 'font') { cur = {}; fonts.push(cur); continue; }
      if (!cur) continue;
      if (e.open === 'b' && e.attrs.val !== '0' && e.attrs.val !== 'false') cur.b = true;
      if (e.open === 'i' && e.attrs.val !== '0' && e.attrs.val !== 'false') cur.i = true;
      if (e.open === 'u' && e.attrs.val !== 'none') cur.u = true;
      if (e.open === 'strike' && e.attrs.val !== '0' && e.attrs.val !== 'false') cur.s = true;
      if (e.open === 'color') { const c = rgbOf(e.attrs); if (c && c !== '#000000') cur.color = c; }
    } else if (where === 'fills') {
      if (e.open === 'fill') { cur = {}; fills.push(cur); continue; }
      if (!cur) continue;
      if (e.open === 'patternFill') cur.solid = e.attrs.patternType === 'solid';
      if (e.open === 'fgColor' && cur.solid) { const c = rgbOf(e.attrs); if (c) cur.fill = c; }
    } else if (where === 'borders') {
      if (e.open === 'border') { cur = {sides: ''}; borders.push(cur); continue; }
      if (!cur) continue;
      if (['left', 'right', 'top', 'bottom'].includes(e.open) && e.attrs.style && e.attrs.style !== 'none') cur.sides += e.open[0];
    } else if (where === 'cellXfs') {
      if (e.open === 'xf') { cur = {numFmtId: Number(e.attrs.numFmtId ?? 0), fontId: Number(e.attrs.fontId ?? 0), fillId: Number(e.attrs.fillId ?? 0), borderId: Number(e.attrs.borderId ?? 0)}; xfs.push(cur); continue; }
      if (cur && e.open === 'alignment') { if (['left', 'center', 'right'].includes(e.attrs.horizontal)) cur.align = e.attrs.horizontal; if (e.attrs.wrapText === '1' || e.attrs.wrapText === 'true') cur.wrap = true; }
    }
  }
  return xfs.map((x) => {
    const font = fonts[x.fontId] ?? {}, fill = fills[x.fillId] ?? {}, border = borders[x.borderId] ?? {sides: ''};
    const code = numFmts.get(x.numFmtId) ?? BUILTIN_FORMATS[x.numFmtId] ?? null;
    const out = {};
    for (const k of ['b', 'i', 'u', 's']) if (font[k]) out[k] = true;
    if (font.color) out.color = font.color;
    if (fill.fill) out.fill = fill.fill;
    if (x.align) out.align = x.align;
    if (x.wrap) out.wrap = true;
    if (border.sides) out.borders = ['t', 'r', 'b', 'l'].filter((k) => border.sides.includes(k)).join('');
    if (code && code !== 'General') out.numFmt = code;
    return out;
  });
}
/**
 * A worksheet's layout and looks: {looks: {A1: style index}, widths: {col: px}, freeze: {rows, cols},
 * grid (false when gridlines are hidden), lists: [{sqref, options}] (list dropdowns written in the
 * rule itself)}.
 */
export function sheetLayout(xml) {
  const looks = {}, widths = {}, lists = [];
  let freeze = null, grid = true, list = null, inF1 = false;
  for (const e of xmlEvents(xml)) {
    if (e.open === 'c' && e.attrs.s && e.attrs.r && Number(e.attrs.s) > 0) looks[e.attrs.r.toUpperCase()] = Number(e.attrs.s);
    else if (e.open === 'col' && e.attrs.width && (e.attrs.customWidth === '1' || e.attrs.customWidth === 'true')) {
      const lo = Number(e.attrs.min), hi = Math.min(Number(e.attrs.max), lo + 200);
      const px = Math.round(Number(e.attrs.width) * 7 + 5);
      if (Number.isFinite(px)) for (let c = lo; c <= hi; c++) widths[c - 1] = px;
    } else if (e.open === 'sheetView' && (e.attrs.showGridLines === '0' || e.attrs.showGridLines === 'false')) grid = false;
    else if (e.open === 'pane' && e.attrs.state === 'frozen') freeze = {rows: Math.round(Number(e.attrs.ySplit ?? 0)) || 0, cols: Math.round(Number(e.attrs.xSplit ?? 0)) || 0};
    else if (e.open === 'dataValidation') list = e.attrs.type === 'list' && !e.self ? {sqref: e.attrs.sqref ?? '', text: ''} : null;
    else if (e.open === 'formula1' && list) inF1 = true;
    else if (e.close === 'formula1') inF1 = false;
    else if (e.close === 'dataValidation') { if (list && /^".*"$/.test(list.text.trim())) lists.push({sqref: list.sqref, options: list.text.trim().slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean)}); list = null; }
    else if (e.text !== undefined && inF1 && list) list.text += e.text;
  }
  return {looks, widths, freeze, grid, lists};
}

/** A target of workbook.xml.rels resolved against xl/. */
function partPath(target) {
  const t = String(target ?? '').replace(/\\/g, '/');
  if (t.startsWith('/')) return t.slice(1);
  const parts = ('xl/' + t).split('/');
  const out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
}

/**
 * The sheets of a workbook, in order: [{name, rows}]. values: cached formula results, see
 * sheetRows. looks: each sheet also has its layout (sheetLayout) with each cell's look resolved,
 * {looks: {A1: {b, i, ..., numFmt}}, widths, freeze, grid, lists}.
 */
export function readXlsx(input, {maxCells = MAX_XLSX_CELLS, values = false, looks = false} = {}) {
  let files;
  try { files = readZip(input, {maxEntries: 5000, maxBytes: 400 * 1024 * 1024}); } catch (e) { throw bad(/zip/.test(e.message) ? 'This is not an Excel (.xlsx) file.' : e.message); }
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f.data]));
  const part = (name) => byName.get(name.toLowerCase()) ?? null;
  const workbook = part('xl/workbook.xml');
  if (!workbook) throw bad('This is not an Excel (.xlsx) file: it has no workbook.');
  const rels = new Map();
  const relsXml = part('xl/_rels/workbook.xml.rels');
  if (relsXml) for (const e of xmlEvents(decoder(relsXml))) if (e.open === 'Relationship' && e.attrs.Id) rels.set(e.attrs.Id, partPath(e.attrs.Target));
  const sheets = [];
  for (const e of xmlEvents(decoder(workbook))) if (e.open === 'sheet') sheets.push({name: e.attrs.name || 'Sheet' + (sheets.length + 1), rid: e.attrs['r:id'] ?? e.attrs.id});
  const ssXml = part('xl/sharedStrings.xml');
  const strings = ssXml ? sharedStrings(decoder(ssXml)) : [];
  const budget = {left: maxCells};
  const stylesXml = looks ? part('xl/styles.xml') : null;
  const styles = stylesXml ? cellStyles(decoder(stylesXml)) : [];
  const out = [];
  sheets.forEach((s, k) => {
    const path = rels.get(s.rid) ?? 'xl/worksheets/sheet' + (k + 1) + '.xml';
    const xml = part(path);
    if (!xml) return; // a chart sheet or a missing part
    const text = decoder(xml);
    const tab = {name: s.name, rows: sheetRows(text, strings, budget, {values})};
    if (looks) {
      const layout = sheetLayout(text);
      const resolved = {};
      for (const [key, i] of Object.entries(layout.looks)) { const look = styles[i]; if (look && Object.keys(look).length) resolved[key] = look; }
      Object.assign(tab, {...layout, looks: resolved});
    }
    out.push(tab);
  });
  if (!out.length) throw bad('This workbook has no worksheets.');
  return out;
}

// ------------------------------------------------------------------------ writing

const xesc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const argb = (hex) => 'FF' + String(hex).replace('#', '').toUpperCase();
/** 0 -> A, 26 -> AA (column letters of a cell reference). */
export function colLetters(index) {
  let n = index + 1, out = '';
  while (n > 0) { const m = (n - 1) % 26; out = String.fromCharCode(65 + m) + out; n = Math.floor((n - 1) / 26); }
  return out;
}
const EXCEL_ERRORS = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A']);
const fontXml = (f) => '<font>' + (f.b ? '<b/>' : '') + (f.i ? '<i/>' : '') + (f.s ? '<strike/>' : '') + (f.u ? '<u/>' : '') + '<sz val="10"/>' + (f.color ? '<color rgb="' + argb(f.color) + '"/>' : '') + '<name val="Arial"/></font>';
const fillXml = (hex) => '<fill><patternFill patternType="solid"><fgColor rgb="' + argb(hex) + '"/><bgColor indexed="64"/></patternFill></fill>';
const borderXml = (sides) => '<border>' + ['left', 'right', 'top', 'bottom'].map((k) => sides.includes(k[0] === 'l' ? 'l' : k[0]) ? '<' + k + ' style="thin"><color rgb="FF1F1F1F"/></' + k + '>' : '<' + k + '/>').join('') + '<diagonal/></border>';

/**
 * Writes an Excel workbook (.xlsx) with our own code: shared strings, styles (fonts, fills,
 * borders, alignment, number formats), formulas with their computed values, column widths, frozen
 * panes, hidden gridlines, conditional formats and dropdown lists.
 *
 *   writeXlsx({sheets: [{name, cells: [{c, r, v, f?, s?}], widths?: {col: px}, freeze?: {rows, cols},
 *     grid?: false, cf?: [{sqref, rule (cfRule XML attributes and body), dxf?}], lists?: [{sqref, options}]}]}) -> Buffer
 *
 * v is a number, a string, a boolean, null, or {error: '#DIV/0!'}; f a formula without its =;
 * s a style {b, i, u, s, color, fill, align, wrap, borders ("trbl"), numFmt}.
 */
export function writeXlsx({sheets, title = ''}) {
  const strings = [], stringIndex = new Map();
  const sst = (s) => { if (!stringIndex.has(s)) { stringIndex.set(s, strings.length); strings.push(s); } return stringIndex.get(s); };
  const fonts = [fontXml({})], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], borders = [borderXml('')];
  const numFmts = new Map(), xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'], dxfs = [];
  const idOf = (list, xml) => { let i = list.indexOf(xml); if (i < 0) { i = list.length; list.push(xml); } return i; };
  const BUILTIN = {'General': 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '0.00E+00': 11, '@': 49};
  const fmtId = (code) => { if (!code) return 0; if (code in BUILTIN) return BUILTIN[code]; if (!numFmts.has(code)) numFmts.set(code, 164 + numFmts.size); return numFmts.get(code); };
  const styleId = (s) => {
    if (!s) return 0;
    const font = idOf(fonts, fontXml({b: s.b, i: s.i, u: s.u, s: s.s, color: s.color}));
    const fill = s.fill ? idOf(fills, fillXml(s.fill)) : 0;
    const border = s.borders ? idOf(borders, borderXml(s.borders)) : 0;
    const num = fmtId(s.numFmt);
    const align = s.align || s.wrap ? '<alignment' + (s.align ? ' horizontal="' + s.align + '"' : '') + (s.wrap ? ' wrapText="1"' : '') + ' vertical="top"/>' : '';
    const xml = '<xf numFmtId="' + num + '" fontId="' + font + '" fillId="' + fill + '" borderId="' + border + '" xfId="0"' + (num ? ' applyNumberFormat="1"' : '') + (font ? ' applyFont="1"' : '') + (fill ? ' applyFill="1"' : '') + (border ? ' applyBorder="1"' : '') + (align ? ' applyAlignment="1">' + align + '</xf>' : '/>');
    return idOf(xfs, xml);
  };
  const dxfId = (d) => idOf(dxfs, '<dxf>' + (d.b || d.i || d.s || d.color ? '<font>' + (d.b ? '<b/>' : '') + (d.i ? '<i/>' : '') + (d.s ? '<strike/>' : '') + (d.color ? '<color rgb="' + argb(d.color) + '"/>' : '') + '</font>' : '') + (d.fill ? '<fill><patternFill patternType="solid"><fgColor rgb="' + argb(d.fill) + '"/><bgColor rgb="' + argb(d.fill) + '"/></patternFill></fill>' : '') + '</dxf>');

  const files = [];
  const used = new Set();
  const names = sheets.map((sh, i) => {
    let n = String(sh.name ?? '').replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet' + (i + 1);
    for (let k = 2; used.has(n.toLowerCase()); k++) n = n.slice(0, 27) + ' (' + k + ')';
    used.add(n.toLowerCase());
    return n;
  });
  sheets.forEach((sh, i) => {
    const byRow = new Map();
    let maxC = 0, maxR = 0;
    for (const cell of sh.cells ?? []) { if (!byRow.has(cell.r)) byRow.set(cell.r, []); byRow.get(cell.r).push(cell); maxC = Math.max(maxC, cell.c); maxR = Math.max(maxR, cell.r); }
    const rows = [...byRow.keys()].sort((a, b) => a - b).map((r) => {
      const cells = byRow.get(r).sort((a, b) => a.c - b.c).map((cell) => {
        const ref = colLetters(cell.c) + (r + 1);
        const s = styleId(cell.s);
        const sa = s ? ' s="' + s + '"' : '';
        const f = cell.f ? '<f>' + xesc(cell.f) + '</f>' : '';
        const v = cell.v;
        if (v && typeof v === 'object' && v.error) return '<c r="' + ref + '"' + sa + ' t="e">' + f + '<v>' + (EXCEL_ERRORS.has(v.error) ? v.error : '#VALUE!') + '</v></c>';
        if (typeof v === 'number' && Number.isFinite(v)) return '<c r="' + ref + '"' + sa + '>' + f + '<v>' + v + '</v></c>';
        if (typeof v === 'boolean') return '<c r="' + ref + '"' + sa + ' t="b">' + f + '<v>' + (v ? 1 : 0) + '</v></c>';
        if (typeof v === 'string' && v !== '') return f ? '<c r="' + ref + '"' + sa + ' t="str">' + f + '<v>' + xesc(v) + '</v></c>' : '<c r="' + ref + '"' + sa + ' t="s"><v>' + sst(v) + '</v></c>';
        return '<c r="' + ref + '"' + sa + '>' + f + '</c>';
      }).join('');
      return '<row r="' + (r + 1) + '">' + cells + '</row>';
    }).join('');
    const fr = sh.freeze?.rows ?? 0, fc = sh.freeze?.cols ?? 0;
    const pane = fr || fc ? '<pane' + (fc ? ' xSplit="' + fc + '"' : '') + (fr ? ' ySplit="' + fr + '"' : '') + ' topLeftCell="' + colLetters(fc) + (fr + 1) + '" activePane="' + (fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight') + '" state="frozen"/>' : '';
    const view = '<sheetViews><sheetView workbookViewId="0"' + (sh.grid === false ? ' showGridLines="0"' : '') + (i === 0 ? ' tabSelected="1"' : '') + '>' + pane + '</sheetView></sheetViews>';
    const widths = Object.entries(sh.widths ?? {}).map(([c, px]) => [Number(c), px]).filter(([c]) => Number.isInteger(c)).sort((a, b) => a[0] - b[0]);
    const cols = widths.length ? '<cols>' + widths.map(([c, px]) => '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + Math.max(1, Math.round((px - 5) / 7 * 100) / 100) + '" customWidth="1"/>').join('') + '</cols>' : '';
    let priority = 1;
    const cf = (sh.cf ?? []).map((x) => '<conditionalFormatting sqref="' + x.sqref + '"><cfRule ' + x.rule.attrs + (x.dxf ? ' dxfId="' + dxfId(x.dxf) + '"' : '') + ' priority="' + priority++ + '">' + (x.rule.body ?? '') + '</cfRule></conditionalFormatting>').join('');
    const lists = (sh.lists ?? []).filter((l) => l.options.length);
    const dv = lists.length ? '<dataValidations count="' + lists.length + '">' + lists.map((l) => '<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="' + l.sqref + '"><formula1>' + xesc('"' + l.options.map((o) => o.replace(/[",]/g, ' ')).join(',').slice(0, 250) + '"') + '</formula1></dataValidation>').join('') + '</dataValidations>' : '';
    files.push({name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: XML_HEAD + '<worksheet xmlns="' + MAIN_NS + '" xmlns:r="' + REL_NS + '"><dimension ref="A1:' + colLetters(maxC) + (maxR + 1) + '"/>' + view
      + '<sheetFormatPr defaultRowHeight="15"/>' + cols + '<sheetData>' + rows + '</sheetData>' + cf + dv + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>'});
  });
  const styles = XML_HEAD + '<styleSheet xmlns="' + MAIN_NS + '">'
    + (numFmts.size ? '<numFmts count="' + numFmts.size + '">' + [...numFmts].map(([code, id]) => '<numFmt numFmtId="' + id + '" formatCode="' + xesc(code) + '"/>').join('') + '</numFmts>' : '')
    + '<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts><fills count="' + fills.length + '">' + fills.join('') + '</fills><borders count="' + borders.length + '">' + borders.join('') + '</borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="' + dxfs.length + '">' + dxfs.join('') + '</dxfs></styleSheet>';
  const ct = XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + sheets.map((_s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return writeZip([
    {name: '[Content_Types].xml', data: ct},
    {name: '_rels/.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL_NS + '/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="' + REL_NS + '/extended-properties" Target="docProps/app.xml"/></Relationships>'},
    {name: 'docProps/core.xml', data: XML_HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + xesc(title) + '</dc:title><dc:creator>Vertex</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified></cp:coreProperties>'},
    {name: 'docProps/app.xml', data: XML_HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Vertex</Application></Properties>'},
    {name: 'xl/workbook.xml', data: XML_HEAD + '<workbook xmlns="' + MAIN_NS + '" xmlns:r="' + REL_NS + '"><bookViews><workbookView/></bookViews><sheets>' + names.map((n, i) => '<sheet name="' + xesc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', data: XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + REL_NS + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('')
      + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + REL_NS + '/styles" Target="styles.xml"/><Relationship Id="rId' + (sheets.length + 2) + '" Type="' + REL_NS + '/sharedStrings" Target="sharedStrings.xml"/></Relationships>'},
    {name: 'xl/styles.xml', data: styles},
    {name: 'xl/sharedStrings.xml', data: XML_HEAD + '<sst xmlns="' + MAIN_NS + '" count="' + strings.length + '" uniqueCount="' + strings.length + '">' + strings.map((s) => '<si><t xml:space="preserve">' + xesc(s) + '</t></si>').join('') + '</sst>'},
    ...files,
  ]);
}
