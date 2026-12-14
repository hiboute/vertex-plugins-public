/**
 * artifacts: diagrams in a doc. A diagram block keeps its source as text in a subset of
 * Mermaid's flowchart syntax (so a doc exported to Markdown renders on GitHub and other
 * Markdown viewers), and this file lays it out and draws it as SVG, on the Host, with no
 * dependency: the editor, the shared page, the exports and the thumbnails all use this one.
 *
 *   flowchart LR                 direction: LR, RL, TB (or TD), BT; "graph" works too
 *   A[Box] --> B{Decision}       shapes: [box] (round) ([stadium]) ((circle)) {diamond} [(database)] [[box]] {{hex}}
 *   B -- yes --> C(Done)         edge labels: -- text -->, -->|text|
 *   B -.->|no| A                 dotted -.-> and thick ==> edges; --- and -.- have no arrow
 *   C & D --> E                  & joins several nodes on one side
 *   %% a comment
 *
 * Anything else (style, classDef, subgraph, click) is ignored; nodes inside a subgraph are kept.
 */

export const MAX_SOURCE = 20_000;
const MAX_NODES = 200;
const MAX_EDGES = 400;

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const bad = (message) => Object.assign(new Error(message), {status: 400});

const SHAPES = [
  ['((', '))', 'circle'], ['([', '])', 'round'], ['[(', ')]', 'db'], ['[[', ']]', 'box'], ['{{', '}}', 'hex'],
  ['[', ']', 'box'], ['(', ')', 'round'], ['{', '}', 'diamond'], ['>', ']', 'box'],
];
// Edge operators, longest first: [regex, dotted, thick, arrow]. A label may sit inside the operator.
const EDGES = [
  [/^--\s*([^\s>-][^>]*?)\s*-->/, false, false, true],
  [/^-\.\s*([^.>\s][^>]*?)\s*\.->/, true, false, true],
  [/^==\s*([^\s=>][^>]*?)\s*==>/, false, true, true],
  [/^-\.->/, true, false, true], [/^-\.-/, true, false, false],
  [/^==>/, false, true, true], [/^===/, false, true, false],
  [/^-->/, false, false, true], [/^---/, false, false, false],
];
const ID = /^[A-Za-z0-9_À-￿][\wÀ-￿]*/;

const cleanLabel = (text) => String(text).trim().replace(/^"([\s\S]*)"$/, '$1').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 200);

/**
 * Parses diagram source to {dir, title, nodes: [{id, label, shape}], edges: [{from, to, label, dotted, thick, arrow}]}.
 * Throws (status 400) with the line that does not read.
 */
export function parseDiagram(source) {
  const text = String(source ?? '').slice(0, MAX_SOURCE).replace(/\r\n?/g, '\n');
  let lines = text.split('\n');
  let title = '';
  // Front matter: ---\ntitle: X\n---
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (end > 0) { for (const l of lines.slice(1, end)) { const m = /^\s*title\s*:\s*(.+)$/.exec(l); if (m) title = cleanLabel(m[1]); } lines = lines.slice(end + 1); }
  }
  let dir = 'TB';
  const nodes = new Map();
  const edges = [];
  const node = (id, label, shape) => {
    let n = nodes.get(id);
    if (!n) {
      if (nodes.size >= MAX_NODES) throw bad('A diagram holds at most ' + MAX_NODES + ' nodes.');
      n = {id, label: id, shape: 'box'};
      nodes.set(id, n);
    }
    if (label != null) { n.label = cleanLabel(label) || id; n.shape = shape; }
    return n;
  };
  const statements = [];
  lines.forEach((line, k) => { for (const part of line.replace(/%%.*$/, '').split(';')) if (part.trim()) statements.push([part.trim(), k + 1]); });
  let sawHeader = false;
  for (const [s, lineNo] of statements) {
    const head = /^(?:flowchart|graph)\b\s*(LR|RL|TB|TD|BT)?\s*$/i.exec(s);
    if (head) { if (!sawHeader) dir = (head[1] || 'TB').toUpperCase().replace('TD', 'TB'); sawHeader = true; continue; }
    if (/^(?:style|classDef|class|click|linkStyle|direction|subgraph|end)\b/i.test(s)) continue;
    let rest = s;
    const refs = () => {
      // One or more node refs joined by &.
      const out = [];
      for (;;) {
        rest = rest.trimStart();
        const m = ID.exec(rest);
        if (!m) throw bad('Diagram line ' + lineNo + ': expected a node id in "' + s.slice(0, 80) + '".');
        rest = rest.slice(m[0].length);
        let label = null, shape = 'box';
        for (const [open, close, kind] of SHAPES) {
          if (!rest.startsWith(open)) continue;
          const end = rest.indexOf(close, open.length);
          if (end < 0) throw bad('Diagram line ' + lineNo + ': "' + open + '" is not closed with "' + close + '".');
          label = rest.slice(open.length, end); shape = kind; rest = rest.slice(end + close.length);
          break;
        }
        out.push(node(m[0], label, shape).id);
        rest = rest.trimStart();
        if (rest.startsWith('&')) { rest = rest.slice(1); continue; }
        return out;
      }
    };
    let from = refs();
    while (rest.length) {
      let hit = null;
      for (const [re, dotted, thick, arrow] of EDGES) { const m = re.exec(rest); if (m) { hit = {m, dotted, thick, arrow}; break; } }
      if (!hit) throw bad('Diagram line ' + lineNo + ': expected an edge (-->, ---, -.->, ==>) in "' + s.slice(0, 80) + '".');
      rest = rest.slice(hit.m[0].length);
      let label = hit.m[1] ?? '';
      const pipe = /^\s*\|([^|]*)\|/.exec(rest);
      if (pipe) { label = pipe[1]; rest = rest.slice(pipe[0].length); }
      const to = refs();
      for (const a of from) for (const b of to) {
        if (edges.length >= MAX_EDGES) throw bad('A diagram holds at most ' + MAX_EDGES + ' edges.');
        edges.push({from: a, to: b, label: cleanLabel(label), dotted: hit.dotted, thick: hit.thick, arrow: hit.arrow});
      }
      from = to;
    }
  }
  if (!nodes.size) throw bad('The diagram has no nodes. Write, for example: flowchart LR\\n  A[Start] --> B[Finish]');
  return {dir, title, nodes: [...nodes.values()], edges};
}

// ------------------------------------------------------------------------ layout

const FONT = 13, CHAR = 7.1, LINE = 17;
function wrap(label, max = 24) {
  const out = [];
  for (const para of String(label).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && (line + ' ' + word).length > max) { out.push(line); line = word; } else line = line ? line + ' ' + word : word;
      while (line.length > max + 8) { out.push(line.slice(0, max)); line = line.slice(max); }
    }
    out.push(line);
  }
  return out.slice(0, 6);
}
function measure(n) {
  const lines = wrap(n.label);
  const w = Math.max(...lines.map((l) => l.length)) * CHAR + 28;
  const h = lines.length * LINE + 20;
  if (n.shape === 'diamond') return {lines, w: Math.max(90, w * 1.45), h: Math.max(56, h * 1.6)};
  if (n.shape === 'circle') { const d = Math.max(56, w, h); return {lines, w: d, h: d}; }
  if (n.shape === 'hex') return {lines, w: Math.max(90, w + 24), h: Math.max(40, h)};
  if (n.shape === 'db') return {lines, w: Math.max(80, w), h: Math.max(52, h + 14)};
  return {lines, w: Math.max(80, w), h: Math.max(40, h)};
}

/** Places the nodes: layers by the longest path (cycles broken at back edges), order by barycentres. */
export function layoutDiagram(graph) {
  const ids = graph.nodes.map((n) => n.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const out = ids.map(() => []);
  graph.edges.forEach((e, k) => { if (e.from !== e.to) out[index.get(e.from)].push(k); });
  // Back edges: those that close a cycle in a depth-first walk in the order nodes were written.
  const back = new Set();
  const state = ids.map(() => 0);
  for (let s = 0; s < ids.length; s++) {
    if (state[s]) continue;
    const stack = [[s, 0]];
    state[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [v, i] = top;
      if (i >= out[v].length) { state[v] = 2; stack.pop(); continue; }
      top[1]++;
      const k = out[v][i];
      const w = index.get(graph.edges[k].to);
      if (state[w] === 1) back.add(k);
      else if (!state[w]) { state[w] = 1; stack.push([w, 0]); }
    }
  }
  // Longest path layering over the forward edges.
  const layer = ids.map(() => 0);
  const forward = graph.edges.map((e, k) => (e.from === e.to || back.has(k) ? null : [index.get(e.from), index.get(e.to)])).filter(Boolean);
  for (let pass = 0; pass < ids.length; pass++) {
    let changed = false;
    for (const [a, b] of forward) if (layer[b] < layer[a] + 1) { layer[b] = layer[a] + 1; changed = true; }
    if (!changed) break;
  }
  const depth = Math.max(0, ...layer) + 1;
  const layers = Array.from({length: depth}, () => []);
  ids.forEach((_id, i) => layers[layer[i]].push(i));
  // Order within layers: a few barycentre sweeps down and up.
  const pos = new Map();
  const setPos = () => layers.forEach((l) => l.forEach((v, i) => pos.set(v, i)));
  setPos();
  const neighbours = (v, dirn) => forward.filter(([a, b]) => (dirn > 0 ? b === v : a === v)).map(([a, b]) => (dirn > 0 ? a : b));
  for (let sweep = 0; sweep < 6; sweep++) {
    const down = sweep % 2 === 0;
    const order = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const l of order) {
      const score = new Map(l.map((v) => { const ns = neighbours(v, down ? 1 : -1); return [v, ns.length ? ns.reduce((s, n) => s + pos.get(n), 0) / ns.length : pos.get(v)]; }));
      l.sort((a, b) => score.get(a) - score.get(b) || pos.get(a) - pos.get(b));
      l.forEach((v, i) => pos.set(v, i));
    }
  }
  const sizes = graph.nodes.map(measure);
  const horizontal = graph.dir === 'LR' || graph.dir === 'RL';
  const along = (i) => (horizontal ? sizes[i].w : sizes[i].h); // size in the flow's direction
  const across = (i) => (horizontal ? sizes[i].h : sizes[i].w);
  const gapAlong = graph.edges.some((e) => e.label) ? 84 : 60, gapAcross = horizontal ? 26 : 34;
  const thick = layers.map((l) => Math.max(0, ...l.map(along)));
  const spans = layers.map((l) => l.reduce((s, v) => s + across(v), 0) + gapAcross * Math.max(0, l.length - 1));
  const widest = Math.max(...spans);
  const centre = new Map();
  let a = 0;
  layers.forEach((l, li) => {
    let c = (widest - spans[li]) / 2;
    for (const v of l) {
      const mid = c + across(v) / 2;
      centre.set(v, horizontal ? {x: a + thick[li] / 2, y: mid} : {x: mid, y: a + thick[li] / 2});
      c += across(v) + gapAcross;
    }
    a += thick[li] + gapAlong;
  });
  let width = horizontal ? a - gapAlong : widest;
  let height = horizontal ? widest : a - gapAlong;
  // Back edges loop around the side: leave room for them.
  const room = back.size ? 46 : 0;
  if (horizontal) height += room; else width += room;
  if (graph.dir === 'RL') for (const p of centre.values()) p.x = width - p.x;
  if (graph.dir === 'BT') for (const p of centre.values()) p.y = height - p.y;
  return {nodes: graph.nodes.map((n, i) => ({...n, ...centre.get(i), w: sizes[i].w, h: sizes[i].h, lines: sizes[i].lines})), back, width, height, horizontal};
}

// ------------------------------------------------------------------------ drawing

const TINT = {box: '#3b6fd8', round: '#3b6fd8', db: '#3aa6b9', hex: '#7a5af5', diamond: '#e07a2e', circle: '#2f9e6e'};
const f1 = (n) => Math.round(n * 10) / 10;

function shapeSvg(n) {
  const x = n.x - n.w / 2, y = n.y - n.h / 2, tint = TINT[n.shape] ?? TINT.box;
  const paint = ' fill="' + tint + '" fill-opacity=".1" stroke="' + tint + '" stroke-opacity=".75" stroke-width="1.4"';
  let body;
  if (n.shape === 'diamond') body = '<polygon points="' + [[n.x, y], [x + n.w, n.y], [n.x, y + n.h], [x, n.y]].map((p) => p.map(f1).join(',')).join(' ') + '"' + paint + '/>';
  else if (n.shape === 'circle') body = '<circle cx="' + f1(n.x) + '" cy="' + f1(n.y) + '" r="' + f1(n.w / 2) + '"' + paint + '/>';
  else if (n.shape === 'hex') { const k = 14; body = '<polygon points="' + [[x + k, y], [x + n.w - k, y], [x + n.w, n.y], [x + n.w - k, y + n.h], [x + k, y + n.h], [x, n.y]].map((p) => p.map(f1).join(',')).join(' ') + '"' + paint + '/>'; }
  else if (n.shape === 'db') { const e = 7; body = '<path d="M' + f1(x) + ' ' + f1(y + e) + 'v' + f1(n.h - 2 * e) + 'a' + f1(n.w / 2) + ' ' + e + ' 0 0 0 ' + f1(n.w) + ' 0v' + f1(-(n.h - 2 * e)) + 'a' + f1(n.w / 2) + ' ' + e + ' 0 0 0 ' + f1(-n.w) + ' 0a' + f1(n.w / 2) + ' ' + e + ' 0 0 0 ' + f1(n.w) + ' 0"' + paint + '/>'; }
  else body = '<rect x="' + f1(x) + '" y="' + f1(y) + '" width="' + f1(n.w) + '" height="' + f1(n.h) + '" rx="' + (n.shape === 'round' ? f1(Math.min(n.h / 2, 18)) : 6) + '"' + paint + '/>';
  const top = n.y - ((n.lines.length - 1) * LINE) / 2 + 4.5 + (n.shape === 'db' ? 4 : 0);
  const text = n.lines.map((l, i) => '<text x="' + f1(n.x) + '" y="' + f1(top + i * LINE) + '" text-anchor="middle" font-size="' + FONT + '" fill="currentColor">' + esc(l) + '</text>').join('');
  return '<g data-node="' + esc(n.id) + '"><title>' + esc(n.label) + '</title>' + body + text + '</g>';
}

// Where the segment from the centre of n toward (tx, ty) leaves n's box (or diamond, or circle).
function exit(n, tx, ty) {
  const dx = tx - n.x, dy = ty - n.y;
  if (!dx && !dy) return {x: n.x, y: n.y};
  if (n.shape === 'circle') { const d = Math.hypot(dx, dy); return {x: n.x + (dx / d) * n.w / 2, y: n.y + (dy / d) * n.w / 2}; }
  let s;
  if (n.shape === 'diamond') s = 1 / (Math.abs(dx) / (n.w / 2) + Math.abs(dy) / (n.h / 2));
  else s = Math.min(Math.abs(dx) ? (n.w / 2) / Math.abs(dx) : Infinity, Math.abs(dy) ? (n.h / 2) / Math.abs(dy) : Infinity);
  return {x: n.x + dx * s, y: n.y + dy * s};
}

/** A diagram's source as {svg, width, height} (or {error} when it does not read). */
export function diagramSvg(source, {maxWidth = 0} = {}) {
  let graph;
  try { graph = parseDiagram(source); } catch (error) { return {error: error.message, svg: errorSvg(error.message), width: 480, height: 64}; }
  const L = layoutDiagram(graph);
  const pad = 18, titleH = graph.title ? 30 : 0;
  const byId = new Map(L.nodes.map((n) => [n.id, n]));
  let edges = '', labels = '';
  graph.edges.forEach((e, k) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    const stroke = ' fill="none" stroke="currentColor" stroke-opacity="' + (e.thick ? '.8' : '.55') + '" stroke-width="' + (e.thick ? 2.6 : 1.4) + '"' + (e.dotted ? ' stroke-dasharray="5 4"' : '');
    // Every edge is a cubic curve s -> t with controls c1, c2; the arrowhead is drawn at t, along c2 -> t.
    let s, c1, c2, t, mid;
    if (a === b) {
      // A loop on one node: a small arc on its side.
      s = {x: a.x + a.w / 2, y: a.y - 8}; t = {x: a.x + a.w / 2, y: a.y + 8};
      c1 = {x: s.x + 34, y: s.y - 26}; c2 = {x: t.x + 34, y: t.y + 26};
      mid = {x: s.x + 28, y: a.y};
    } else if (L.back.has(k)) {
      // A back edge goes round the side of the drawing, away from the forward edges.
      if (L.horizontal) {
        s = {x: a.x, y: a.y + a.h / 2}; t = {x: b.x, y: b.y + b.h / 2};
        const low = Math.max(s.y, t.y) + 34;
        c1 = {x: s.x, y: low}; c2 = {x: t.x, y: low};
        mid = {x: (s.x + t.x) / 2, y: low - 8};
      } else {
        s = {x: a.x + a.w / 2, y: a.y}; t = {x: b.x + b.w / 2, y: b.y};
        const side = Math.max(s.x, t.x) + 40;
        c1 = {x: side, y: s.y}; c2 = {x: side, y: t.y};
        mid = {x: side - 8, y: (s.y + t.y) / 2};
      }
    } else {
      const same = L.horizontal ? Math.abs(a.x - b.x) < 1 : Math.abs(a.y - b.y) < 1;
      if (same) {
        s = exit(a, b.x, b.y); t = exit(b, a.x, a.y);
        c1 = {x: s.x + (t.x - s.x) / 3, y: s.y + (t.y - s.y) / 3}; c2 = {x: s.x + (t.x - s.x) * 2 / 3, y: s.y + (t.y - s.y) * 2 / 3};
      } else if (L.horizontal) {
        const dirn = b.x > a.x ? 1 : -1;
        s = {x: a.x + dirn * a.w / 2, y: a.y}; t = {x: b.x - dirn * b.w / 2, y: b.y};
        const c = (t.x - s.x) / 2;
        c1 = {x: s.x + c, y: s.y}; c2 = {x: t.x - c, y: t.y};
      } else {
        const dirn = b.y > a.y ? 1 : -1;
        s = {x: a.x, y: a.y + dirn * a.h / 2}; t = {x: b.x, y: b.y - dirn * b.h / 2};
        const c = (t.y - s.y) / 2;
        c1 = {x: s.x, y: s.y + c}; c2 = {x: t.x, y: t.y - c};
      }
      mid = {x: (s.x + t.x) / 2, y: (s.y + t.y) / 2};
    }
    let head = '';
    if (e.arrow) {
      let dx = t.x - c2.x, dy = t.y - c2.y;
      if (Math.hypot(dx, dy) < 0.5) { dx = t.x - s.x; dy = t.y - s.y; }
      const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, size = e.thick ? 11 : 9;
      const base = {x: t.x - ux * size, y: t.y - uy * size};
      head = '<path d="M' + f1(t.x) + ' ' + f1(t.y) + 'L' + f1(base.x - uy * size / 2) + ' ' + f1(base.y + ux * size / 2) + 'L' + f1(base.x + uy * size / 2) + ' ' + f1(base.y - ux * size / 2) + 'Z" fill="currentColor" fill-opacity="' + (e.thick ? '.85' : '.65') + '"/>';
      t = {x: t.x - ux * (size - 1), y: t.y - uy * (size - 1)};
    }
    const d = 'M' + f1(s.x) + ' ' + f1(s.y) + 'C' + f1(c1.x) + ' ' + f1(c1.y) + ' ' + f1(c2.x) + ' ' + f1(c2.y) + ' ' + f1(t.x) + ' ' + f1(t.y);
    edges += '<path d="' + d + '"' + stroke + '/>' + head;
    if (e.label) {
      const w = Math.min(180, e.label.length * 6.6 + 12);
      labels += '<g><rect x="' + f1(mid.x - w / 2) + '" y="' + f1(mid.y - 10) + '" width="' + f1(w) + '" height="20" rx="4" style="fill:var(--vxd-diagram-bg,#fff)" fill="#fff"/><text x="' + f1(mid.x) + '" y="' + f1(mid.y + 4) + '" text-anchor="middle" font-size="11.5" fill="currentColor" fill-opacity=".8">' + esc(e.label.length > 26 ? e.label.slice(0, 25) + '…' : e.label) + '</text></g>';
    }
  });
  const width = Math.ceil(L.width + pad * 2), height = Math.ceil(L.height + pad * 2 + titleH);
  const shown = maxWidth && width > maxWidth ? maxWidth : width;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + shown + '" role="img" aria-label="' + esc(graph.title || 'Diagram') + '" font-family="-apple-system,Segoe UI,sans-serif">'
    + (graph.title ? '<text x="' + pad + '" y="' + (pad + 8) + '" font-size="14" font-weight="600" fill="currentColor">' + esc(graph.title) + '</text>' : '')
    + '<g transform="translate(' + pad + ',' + (pad + titleH) + ')">' + edges + L.nodes.map(shapeSvg).join('') + labels + '</g></svg>';
  return {svg, width, height};
}

function errorSvg(message) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 64" width="480" role="img" aria-label="Diagram error" font-family="-apple-system,Segoe UI,sans-serif"><rect x="1" y="1" width="478" height="62" rx="8" fill="#c0392b" fill-opacity=".06" stroke="#c0392b" stroke-opacity=".5"/>'
    + '<text x="16" y="28" font-size="13" font-weight="600" fill="#c0392b">This diagram does not read</text><text x="16" y="47" font-size="11.5" fill="currentColor" fill-opacity=".75">' + esc(String(message).slice(0, 90)) + '</text></svg>';
}

/** The diagram as plain lines (an export with no picture): "A -> B (label)". */
export function diagramLines(source) {
  try {
    const g = parseDiagram(source);
    const name = new Map(g.nodes.map((n) => [n.id, n.label.replace(/\n/g, ' ')]));
    const lines = g.edges.map((e) => name.get(e.from) + ' → ' + name.get(e.to) + (e.label ? ' (' + e.label + ')' : ''));
    const linked = new Set(g.edges.flatMap((e) => [e.from, e.to]));
    for (const n of g.nodes) if (!linked.has(n.id)) lines.push(name.get(n.id));
    return {title: g.title, lines};
  } catch (error) { return {title: '', lines: [String(source).slice(0, 400)]}; }
}
