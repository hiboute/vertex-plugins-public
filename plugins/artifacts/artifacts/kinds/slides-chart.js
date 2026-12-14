/**
 * artifacts/kinds/slides-chart.js: a deck's charts at slide scale. A chart (the JSON of a Docs chart:
 * kind bar | line | area | pie, title, labels, series, unit) is laid out once as drawing parts in its
 * element's box, with type sizes a room can read (labels 18 to 26, the title 22 to 34, in the slide's
 * 1600 x 900 space) and colours from the slide: the accent first, then hues that stay apart from it.
 * The page and the editor draw the parts as SVG (chartSvg here); the PowerPoint and PDF exports draw
 * the same parts natively (slides-export.js), so a chart looks the same everywhere.
 *
 * Parts: {t: rect, x, y, w, h, fill, opacity?}, {t: line, x1, y1, x2, y2, stroke, width, opacity?},
 * {t: path, points: [[x, y]...], stroke?, width?, fill?, opacity?, closed?}, {t: circle, cx, cy, r, fill},
 * {t: wedge, cx, cy, r, a0, a1, fill} (angles in radians, clockwise from the x axis),
 * {t: text, x, y (baseline), s, size, fill, anchor: start | middle | end, bold?, opacity?}.
 */
import { cleanChart } from '../docs.js';

const BASE = ['#2a62d1', '#e07a2e', '#2f9e6e', '#c2417a', '#7a5af5', '#c9a227', '#3aa6b9', '#8a8f98'];
const rgb = (hex) => { let v = String(hex).slice(1); if (v.length === 3) v = v.split('').map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) || 0); };
const far = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
/** About how wide a text is at a size (a sans face, mixed case). */
export const textWidth = (s, size, bold = false) => String(s).length * size * (bold ? 0.58 : 0.54);

/** n series colours: the accent first, then hues far enough from it. */
export function seriesColors(accent, n) {
  const out = [accent];
  for (const c of BASE) if (out.length < n && out.every((o) => far(o, c) > 90)) out.push(c);
  for (let i = 0; out.length < n; i++) out.push(BASE[i % BASE.length]);
  return out.slice(0, Math.max(1, n));
}

/** A number as a chart shows it: 1.2k, 3.4M; a currency unit before it, another unit after it. */
export function formatValue(v, unit = '') {
  const a = Math.abs(v);
  const short = (x, d) => x.toFixed(d).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  const s = a >= 1e9 ? short(v / 1e9, a >= 1e10 ? 0 : 1) + 'B' : a >= 1e6 ? short(v / 1e6, a >= 1e7 ? 0 : 1) + 'M' : a >= 1e4 ? short(v / 1e3, a >= 1e5 ? 0 : 1) + 'k'
    : Number.isInteger(v) ? String(v) : short(v, a < 10 ? 2 : 1);
  if (!unit) return s;
  return /^[$\u20ac\u00a3\u00a5]$/.test(unit) ? (v < 0 ? '-' + unit + s.slice(1) : unit + s) : s + unit;
}
const niceStep = (raw) => { const p = 10 ** Math.floor(Math.log10(raw || 1)); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
const clip = (s, chars) => (s.length > chars ? s.slice(0, Math.max(1, chars - 1)) + '\u2026' : s);

/**
 * A chart laid out in a w x h box (slide units) in a slide's look ({fg, bg, accent}).
 * @returns {object[]} the parts, in paint order.
 */
export function chartParts(input, w, h, look) {
  const c = cleanChart(input);
  const fg = look.fg, bg = look.bg;
  const parts = [];
  const T = Math.max(22, Math.min(34, Math.round(h / 15)));
  const S = Math.max(18, Math.min(26, Math.round(Math.min(h / 22, w / 34))));
  let top = 0;
  if (c.title) { parts.push({t: 'text', x: 0, y: T, s: clip(c.title, Math.floor(w / (T * 0.58))), size: T, fill: fg, anchor: 'start', bold: true}); top = Math.round(T * 1.6); }
  if (c.kind === 'pie') {
    const labels = c.labels.slice(0, 8);
    const values = c.series[0].values.slice(0, 8).map((v) => Math.max(0, v));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const colors = seriesColors(look.accent, labels.length);
    const rows = labels.map((l, i) => ({l: clip(l, 22), p: Math.round(values[i] / total * 100) + '%'}));
    const legendW = Math.min(w * 0.5, Math.max(0, ...rows.map((r) => textWidth(r.l + '  ' + r.p, S))) + S * 1.6);
    const r = Math.max(8, Math.min((w - legendW - S * 2) / 2, (h - top - 4) / 2));
    const cx = r, cy = top + (h - top) / 2;
    let a = -Math.PI / 2;
    values.forEach((v, i) => {
      const a1 = a + v / total * Math.PI * 2;
      if (v > 0) parts.push({t: 'wedge', cx, cy, r, a0: a, a1, fill: colors[i]});
      a = a1;
    });
    parts.push({t: 'circle', cx, cy, r: r * 0.56, fill: bg});
    const lineH = S * 1.75;
    const y0 = cy - (rows.length * lineH) / 2 + S * 0.8;
    const lx = cx + r + S * 1.6;
    rows.forEach((row, i) => {
      const y = y0 + i * lineH;
      parts.push({t: 'rect', x: lx, y: y - S * 0.78, w: S * 0.85, h: S * 0.85, fill: colors[i]});
      parts.push({t: 'text', x: lx + S * 1.3, y, s: row.l, size: S, fill: fg, anchor: 'start'});
      parts.push({t: 'text', x: lx + S * 1.3 + textWidth(row.l + '  ', S), y, s: row.p, size: S, fill: fg, anchor: 'start', opacity: 0.6});
    });
    return parts;
  }
  const series = c.series;
  const colors = seriesColors(look.accent, series.length);
  if (series.length > 1) {
    let x = 0;
    const y = top + S;
    series.forEach((s, i) => {
      const name = clip(s.name, 24);
      parts.push({t: 'rect', x, y: y - S * 0.78, w: S * 0.85, h: S * 0.85, fill: colors[i]});
      parts.push({t: 'text', x: x + S * 1.25, y, s: name, size: S, fill: fg, anchor: 'start', opacity: 0.85});
      x += S * 1.25 + textWidth(name, S) + S * 1.4;
    });
    top += Math.round(S * 2);
  }
  const all = series.flatMap((s) => s.values);
  const max = Math.max(0, ...all), min = Math.min(0, ...all);
  const step = niceStep((max - min) / 4 || 1);
  const lo = Math.floor(min / step) * step, hi = Math.max(lo + step, Math.ceil(max / step) * step);
  const ticks = [];
  for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  const labelW = Math.max(...ticks.map((v) => textWidth(formatValue(v, c.unit), S))) + S * 0.6;
  const n = Math.max(1, c.labels.length);
  const values1 = series.length === 1 && c.kind === 'bar' && n <= 12;
  const left = Math.round(labelW), right = w - 4, bottom = Math.round(h - S * 1.8), plotTop = top + (values1 ? S * 1.4 : S * 0.6);
  const y = (v) => bottom - (v - lo) / (hi - lo) * (bottom - plotTop);
  for (const v of ticks) {
    parts.push({t: 'line', x1: left, y1: y(v), x2: right, y2: y(v), stroke: fg, width: 1.5, opacity: 0.13});
    parts.push({t: 'text', x: left - S * 0.45, y: y(v) + S * 0.35, s: formatValue(v, c.unit), size: S, fill: fg, anchor: 'end', opacity: 0.62});
  }
  const slot = (right - left) / n;
  const longest = Math.min(14, Math.max(1, ...c.labels.map((l) => l.length)));
  const every = Math.max(1, Math.ceil((longest * S * 0.54 + S * 0.6) / slot));
  c.labels.forEach((l, i) => {
    if (i % every) return;
    parts.push({t: 'text', x: left + slot * (i + 0.5), y: bottom + S * 1.3, s: clip(l, Math.max(3, Math.floor(slot * every / (S * 0.54)))), size: S, fill: fg, anchor: 'middle', opacity: 0.75});
  });
  if (c.kind === 'bar') {
    const group = slot * (series.length > 1 ? 0.78 : 0.62);
    const bw = group / series.length;
    series.forEach((s, j) => s.values.forEach((v, i) => {
      const x = left + slot * i + (slot - group) / 2 + j * bw + bw * 0.06;
      const y1 = y(Math.max(v, 0)), y2 = y(Math.min(v, 0));
      parts.push({t: 'rect', x, y: y1, w: bw * 0.88, h: Math.max(1, y2 - y1), fill: colors[j]});
      if (values1) parts.push({t: 'text', x: x + bw * 0.44, y: v >= 0 ? y1 - S * 0.4 : y2 + S * 1.1, s: formatValue(v, c.unit), size: S, fill: fg, anchor: 'middle', bold: true});
    }));
  } else {
    const xs = (i) => left + slot * (i + 0.5);
    series.forEach((s, j) => {
      const points = s.values.map((v, i) => [xs(i), y(v)]);
      if (c.kind === 'area' && points.length) parts.push({t: 'path', points: [...points, [points.at(-1)[0], y(Math.max(lo, 0))], [points[0][0], y(Math.max(lo, 0))]], fill: colors[j], opacity: 0.16, closed: true});
      parts.push({t: 'path', points, stroke: colors[j], width: Math.max(3, Math.round(S * 0.2))});
      if (n <= 24) for (const [px, py] of points) parts.push({t: 'circle', cx: px, cy: py, r: Math.max(4, S * 0.26), fill: colors[j]});
    });
  }
  if (lo < 0) parts.push({t: 'line', x1: left, y1: y(0), x2: right, y2: y(0), stroke: fg, width: 2, opacity: 0.45});
  return parts;
}

const f1 = (v) => (Math.round(v * 10) / 10).toString();
/** Parts as SVG elements. */
export function partsSvg(parts) {
  return parts.map((p) => {
    const op = p.opacity !== undefined ? ' opacity="' + p.opacity + '"' : '';
    if (p.t === 'rect') return '<rect x="' + f1(p.x) + '" y="' + f1(p.y) + '" width="' + f1(p.w) + '" height="' + f1(p.h) + '" fill="' + p.fill + '"' + op + '/>';
    if (p.t === 'line') return '<line x1="' + f1(p.x1) + '" y1="' + f1(p.y1) + '" x2="' + f1(p.x2) + '" y2="' + f1(p.y2) + '" stroke="' + p.stroke + '" stroke-width="' + p.width + '"' + op + '/>';
    if (p.t === 'circle') return '<circle cx="' + f1(p.cx) + '" cy="' + f1(p.cy) + '" r="' + f1(p.r) + '" fill="' + p.fill + '"' + op + '/>';
    if (p.t === 'path') return '<path d="' + p.points.map(([x, y], i) => (i ? 'L' : 'M') + f1(x) + ' ' + f1(y)).join('') + (p.closed ? 'Z' : '') + '" fill="' + (p.fill ?? 'none') + '"'
      + (p.stroke ? ' stroke="' + p.stroke + '" stroke-width="' + p.width + '" stroke-linejoin="round" stroke-linecap="round"' : '') + op + '/>';
    if (p.t === 'wedge') {
      const pt = (a) => f1(p.cx + p.r * Math.cos(a)) + ' ' + f1(p.cy + p.r * Math.sin(a));
      if (p.a1 - p.a0 >= Math.PI * 2 - 1e-6) return '<circle cx="' + f1(p.cx) + '" cy="' + f1(p.cy) + '" r="' + f1(p.r) + '" fill="' + p.fill + '"/>';
      return '<path d="M' + f1(p.cx) + ' ' + f1(p.cy) + 'L' + pt(p.a0) + 'A' + f1(p.r) + ' ' + f1(p.r) + ' 0 ' + (p.a1 - p.a0 > Math.PI ? 1 : 0) + ' 1 ' + pt(p.a1) + 'Z" fill="' + p.fill + '"/>';
    }
    if (p.t === 'text') return '<text x="' + f1(p.x) + '" y="' + f1(p.y) + '" font-size="' + p.size + '"' + (p.bold ? ' font-weight="700"' : '') + ' text-anchor="' + p.anchor + '" fill="' + p.fill + '"' + op + '>' + esc(p.s) + '</text>';
    return '';
  }).join('');
}

/** A chart as an SVG of its box (slide units), in the slide's look. */
export function chartSvg(chart, w, h, look) {
  const c = cleanChart(chart);
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + Math.round(w) + ' ' + Math.round(h) + '" role="img" aria-label="' + esc(c.title || 'Chart') + '" style="overflow:visible">' + partsSvg(chartParts(c, w, h, look)) + '</svg>';
}
