/**
 * artifacts/kinds/slides-export.js: a deck as a PowerPoint (.pptx) or PDF file, written here with
 * no dependency (zip.js packs the PowerPoint). Both draw what the page draws (slides.js): each slide
 * in its look (theme or design system, its own background), text in its boxes with bold, italic,
 * underline, links, colours and lists, shapes, arrows, tables, images, videos (a poster or a dark
 * frame with a play mark, linked to the video) and charts (slides-chart.js parts, drawn natively).
 *
 * PowerPoint: text stays editable text, speaker notes become the notes of each slide, fade and push
 * transitions are kept; a slide 1600 units wide is 13.33 x 7.5 in (4:3: 10 x 7.5 in), 1 unit = 0.6 pt.
 * PDF: one page a slide (960 x 540 pt, 4:3: 720 x 540 pt), the standard PDF fonts (Helvetica, Times,
 * Courier: characters outside Windows Latin 1 print as ?), links clickable. Builds are not exported.
 *
 *   deckPptx(deck, {title, system, fetchImage}) -> Promise<Buffer>
 *   deckPdf(deck, {title, system, fetchImage}) -> Promise<Buffer>
 *   cleanShapes(input, width) -> {media, slides}  an HTML slide's text boxes, shapes and pictures as the editor drew them
 *   fetchImage(src) -> Promise<{bytes, type: png|jpeg|gif|webp} | null>  a data: URL, or an https image (8 s, 8 MB, public hosts only)
 */
import { isIP } from 'node:net';
import { deflateSync, inflateSync } from 'node:zlib';
import { cleanChart, textOf } from '../docs.js';
import { writeZip } from '../zip.js';
import { chartParts, textWidth } from './slides-chart.js';
import { arrowGeometry, deckLook, deckW, H, headingRole, slideLook, textColor, videoInfo, videoPoster } from './slides.js';

const MAX_IMAGE = 8 * 1024 * 1024;
const xml = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const hex = (c) => String(c ?? '#000000').replace('#', '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3').toUpperCase().slice(0, 6);
const fillOf = (v, look) => (v === 'accent' ? look.accent : v === 'primary' ? look.primary : v === 'muted' ? look.muted : v);
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, k) => ({amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '})[k]);

// ------------------------------------------------------------------------- text

/**
 * Inline HTML (the cleanInline subset) as lines of runs: [[{text, b, i, u, s, code, href, color}]].
 * @param {string} html a text element's HTML.
 * @returns {object[][]} one array of runs a line (lines split at <br>).
 */
export function htmlRuns(html) {
  const lines = [[]];
  const stack = [];
  const re = /<(\/?)(b|i|u|s|code|a|span|br)\b([^>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(String(html ?? '')))) {
    if (m[4] !== undefined) {
      const run = {text: unesc(m[4])};
      for (const t of stack) {
        if (['b', 'i', 'u', 's', 'code'].includes(t.tag)) run[t.tag] = true;
        if (t.tag === 'a') run.href = t.href;
        if (t.color) run.color = t.color;
      }
      lines.at(-1).push(run);
      continue;
    }
    const tag = m[2];
    if (tag === 'br') { lines.push([]); continue; }
    if (m[1]) { const at = stack.map((t) => t.tag).lastIndexOf(tag); if (at >= 0) stack.splice(at); continue; }
    const t = {tag};
    if (tag === 'a') t.href = unesc(/href="([^"]*)"/.exec(m[3])?.[1] ?? '');
    if (tag === 'span') t.color = /color:\s*(#[0-9a-f]{3,6})/i.exec(m[3].replace(/background-color:[^;"]*/i, ''))?.[1];
    stack.push(t);
  }
  return lines;
}

/** Which Office font a look's family stands for (the first named family, or a safe one for a system stack). */
function officeFont(kind, stack) {
  const first = String(stack ?? '').split(',')[0].replace(/['"]/g, '').trim();
  if (first && !/^(-apple-system|BlinkMacSystemFont|ui-|system-ui|"?Helvetica Neue)/i.test(first) && !/^ui-/.test(first)) return first.slice(0, 60);
  return kind === 'serif' ? 'Georgia' : kind === 'mono' ? 'Courier New' : 'Arial';
}

/** Everything an exporter needs about one slide: its look, the element colours, fonts and the width. */
function scene(deck, system) {
  const look0 = deckLook(deck.theme, system === undefined ? deck.system : system);
  const width = deckW(deck);
  return {width, look0, slides: deck.slides.map((s) => ({slide: s, look: slideLook(look0, s)}))};
}

// ----------------------------------------------------------------------- images

const sniff = (b) => (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 ? 'png' : b.length > 3 && b[0] === 0xff && b[1] === 0xd8 ? 'jpeg' : b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8' ? 'gif'
  : b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null);
const privateHost = (host) => {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !isIP(h)) return true;
  if (isIP(h) === 4) { const [a, b] = h.split('.').map(Number); return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127); }
  if (isIP(h) === 6) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h.startsWith('::ffff:');
  return false;
};
/**
 * An image's bytes for an export: a data: URL, or an https image on a public host (redirects
 * checked too; 8 s and 8 MB at most). Null when it cannot be had.
 * @param {string} src the element's src.
 * @returns {Promise<{bytes: Buffer, type: string}|null>} the bytes and their kind.
 */
export async function fetchImage(src) {
  const data = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/.exec(String(src ?? ''));
  if (data) { const bytes = Buffer.from(data[1], 'base64'); const type = sniff(bytes); return type ? {bytes, type} : null; }
  let url = String(src ?? '');
  for (let hop = 0; hop < 4; hop++) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || privateHost(u.hostname)) return null;
    let r;
    try { r = await fetch(u, {redirect: 'manual', signal: AbortSignal.timeout(8000), headers: {accept: 'image/png,image/jpeg,image/gif,image/*;q=0.5'}}); } catch { return null; }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), u).href; continue; }
    if (!r.ok || Number(r.headers.get('content-length') || 0) > MAX_IMAGE) return null;
    const chunks = []; let size = 0;
    for await (const c of r.body ?? []) { size += c.length; if (size > MAX_IMAGE) return null; chunks.push(Buffer.from(c)); }
    const bytes = Buffer.concat(chunks);
    const type = sniff(bytes);
    return type ? {bytes, type} : null;
  }
  return null;
}

/** Width and height of a PNG, JPEG or GIF. */
export function imageSize(bytes, type) {
  if (type === 'png') return {w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20)};
  if (type === 'gif') return {w: bytes.readUInt16LE(6), h: bytes.readUInt16LE(8)};
  if (type === 'jpeg') {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return {w: bytes.readUInt16BE(i + 7), h: bytes.readUInt16BE(i + 5), comps: bytes[i + 9]};
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  return null;
}
/** A picture's box when it is fitted inside x, y, w, h keeping its proportions (object-fit: contain). */
const contain = (x, y, w, h, iw, ih) => { const k = Math.min(w / iw, h / ih); return {x: x + (w - iw * k) / 2, y: y + (h - ih * k) / 2, w: iw * k, h: ih * k}; };

/** Loads every picture a deck shows (images, video posters), once each. */
async function loadImages(deck, fetchOne) {
  const out = new Map();
  const want = new Set();
  for (const s of deck.slides) for (const e of s.elements) {
    if (e.kind === 'image' && e.src) want.add(e.src);
    if (e.kind === 'video') { const p = videoPoster(videoInfo(e.src)); if (p) want.add(p); }
  }
  for (const s of deck.slides) for (const it of s.shapes ?? []) if (it.t === 'pic' && it.src) want.add(it.src);
  await Promise.all([...want].map(async (src) => {
    try {
      const got = fetchOne ? await fetchOne(src) : null;
      const size = got && got.type !== 'webp' ? imageSize(got.bytes, got.type) : null;
      if (size?.w && size?.h) out.set(src, {...got, ...size});
    } catch { /* a picture that cannot be had is drawn as a frame */ }
  }));
  return out;
}

// ----------------------------------------------------- HTML slides as shapes

// An HTML slide (slides-html.js) is drawn by the browser, which alone knows where its text and boxes
// land: the editor walks the drawn slide and sends what it found (cleanShapes), in slide units
// (1600 or 1200 by 900). PowerPoint then gets each text as an editable text box with its fonts,
// sizes, colours and spacing, each box as a shape (solid or gradient fill, border, rounded corners)
// and each picture as a picture, cropped as the page shows it; what has no PowerPoint equal (shadows,
// pseudo elements, filters) comes as one transparent picture under the rest.
export const MAX_SHAPE_ITEMS = 600;
const num = (v, lo, hi, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const colorOk = (v) => (/^#[0-9a-f]{6}$/i.test(String(v ?? '')) ? String(v).toLowerCase() : null);
const fontOk = (v) => String(v ?? '').replace(/[^\p{L}\p{N} ._&'-]/gu, '').trim().slice(0, 60) || null;
const MEDIA_URL = /^data:image\/(?:png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/;
function cleanGrad(g) {
  if (!g || typeof g !== 'object' || !Array.isArray(g.stops)) return null;
  const stops = g.stops.slice(0, 10).map((s) => (Array.isArray(s) && colorOk(s[1]) ? [num(s[0], 0, 1), colorOk(s[1]), num(s[2], 0, 1, 1)] : null)).filter(Boolean);
  return stops.length >= 2 ? {kind: g.kind === 'radial' ? 'radial' : 'linear', ang: num(g.ang, -3600, 3600, 180), stops} : null;
}
/**
 * What the editor sent of its HTML slides' shapes, kept within bounds: {media: {key: data URL}, slides: {id: items}}.
 * @param {object} input the request's shapes.
 * @param {number} width the slide width in units (1600 or 1200).
 * @returns {{media: Map<string, string>, slides: Map<string, object[]>}} the cleaned shapes.
 */
export function cleanShapes(input, width = 1600) {
  const media = new Map();
  let size = 0;
  for (const [k, v] of Object.entries(input?.media && typeof input.media === 'object' ? input.media : {}).slice(0, 200)) {
    if (!/^m\d{1,4}$/.test(k) || typeof v !== 'string' || !MEDIA_URL.test(v) || v.length > 12_000_000 || (size += v.length) > 60_000_000) continue;
    media.set(k, v);
  }
  const slides = new Map();
  const X = (v) => num(v, -width, width * 2), Y = (v) => num(v, -900, 1800), L = (v) => num(v, 0, width * 2);
  for (const [id, list] of Object.entries(input?.slides && typeof input.slides === 'object' ? input.slides : {}).slice(0, 200)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !Array.isArray(list)) continue;
    const items = [];
    for (const it of list.slice(0, MAX_SHAPE_ITEMS)) {
      if (!it || typeof it !== 'object') continue;
      const box = {x: X(it.x), y: Y(it.y), w: L(it.w), h: L(it.h)};
      if (it.t === 'pic' && media.has(it.m)) {
        const c = it.crop && typeof it.crop === 'object' ? {l: num(it.crop.l, 0, 0.99), t: num(it.crop.t, 0, 0.99), r: num(it.crop.r, 0, 0.99), b: num(it.crop.b, 0, 0.99)} : null;
        items.push({t: 'pic', ...box, m: it.m, crop: c, a: num(it.a, 0, 1, 1), r: L(it.r), alt: String(it.alt ?? '').slice(0, 300)});
      } else if (it.t === 'box') {
        const fill = colorOk(it.fill), grad = cleanGrad(it.grad), ln = colorOk(it.ln);
        if (!fill && !grad && !ln) continue;
        items.push({t: 'box', ...box, fill, fa: num(it.fa, 0, 1, 1), grad, ln, la: num(it.la, 0, 1, 1), lw: num(it.lw, 0, 200), r: L(it.r), ell: it.ell === true});
      } else if (it.t === 'text' && Array.isArray(it.paras)) {
        const paras = it.paras.slice(0, 80).map((p) => ({
          al: ['l', 'ctr', 'r', 'just'].includes(p?.al) ? p.al : 'l', lh: num(p?.lh, 0, 900), bul: p?.bul === true,
          runs: (Array.isArray(p?.runs) ? p.runs : []).slice(0, 120).map((r) => ({
            s: String(r?.s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, 4000), f: fontOk(r?.f), z: num(r?.z, 1, 900, 24), b: r?.b === true, i: r?.i === true, u: r?.u === true,
            c: colorOk(r?.c) ?? '#000000', ca: num(r?.ca, 0, 1, 1), sp: num(r?.sp, -200, 400), cap: r?.cap === true, grad: cleanGrad(r?.grad),
            href: typeof r?.href === 'string' && /^(https?:|mailto:)/i.test(r.href) ? r.href.slice(0, 2000) : null,
          })).filter((r) => r.s),
        })).filter((p) => p.runs.length);
        if (paras.length) items.push({t: 'text', ...box, wrap: it.wrap !== false, paras});
      }
    }
    slides.set(id, items);
  }
  return {media, slides};
}

// ==================================================================== PowerPoint

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const EMU = 7620; // one slide unit (1600 a slide) in EMU
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const e = (v) => Math.round(v * EMU);
const pt = (size) => Math.max(100, Math.round(size * 60)); // hundredths of a point
const rels = (list) => HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map((r) => '<Relationship Id="' + r.id + '" Type="' + (r.type.startsWith('http') ? r.type : REL + r.type) + '" Target="' + xml(r.target) + '"' + (r.external ? ' TargetMode="External"' : '') + '/>').join('') + '</Relationships>';
const solid = (color, opacity) => '<a:solidFill><a:srgbClr val="' + hex(color) + '">' + (opacity !== undefined && opacity < 1 ? '<a:alpha val="' + Math.round(opacity * 100000) + '"/>' : '') + '</a:srgbClr></a:solidFill>';
const xfrm = (x, y, w, h, tag = 'a:xfrm', rot = 0) => '<' + tag + (rot ? ' rot="' + rot + '"' : '') + '><a:off x="' + e(x) + '" y="' + e(y) + '"/><a:ext cx="' + Math.max(1, e(w)) + '" cy="' + Math.max(1, e(h)) + '"/></' + tag + '>';
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const CLRMAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';

function themeXml(look, name) {
  const c = (n, v) => '<a:' + n + '><a:srgbClr val="' + hex(v) + '"/></a:' + n + '>';
  const font = (f) => '<a:latin typeface="' + xml(f) + '"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill3 = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return HEAD + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="' + xml(name) + '"><a:themeElements><a:clrScheme name="' + xml(name) + '">'
    + c('dk1', look.fg) + c('lt1', look.bg) + c('dk2', look.primary) + c('lt2', look.muted) + c('accent1', look.accent) + c('accent2', '#E07A2E') + c('accent3', '#2F9E6E') + c('accent4', '#C2417A') + c('accent5', '#7A5AF5') + c('accent6', '#3AA6B9') + c('hlink', look.accent) + c('folHlink', look.accent)
    + '</a:clrScheme><a:fontScheme name="' + xml(name) + '"><a:majorFont>' + font(officeFont(look.headingFont, look.heading)) + '</a:majorFont><a:minorFont>' + font(officeFont(look.font, look.body)) + '</a:minorFont></a:fontScheme>'
    + '<a:fmtScheme name="Vertex"><a:fillStyleLst>' + fill3 + fill3 + fill3 + '</a:fillStyleLst><a:lnStyleLst>'
    + [6350, 12700, 19050].map((w) => '<a:ln w="' + w + '" cap="flat" cmpd="sng" algn="ctr">' + fill3 + '<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>').join('')
    + '</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
    + '<a:bgFillStyleLst>' + fill3 + fill3 + fill3 + '</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';
}

/** One slide's shapes, pictures, tables and charts as PresentationML. */
function slideXml(item, ctx) {
  const {slide, look} = item;
  const shapes = [];
  let id = 2;
  const next = () => id++;
  const link = (href) => { if (!href || !/^(https?:|mailto:)/i.test(href)) return ''; const rid = 'rId' + (ctx.rels.length + 1); ctx.rels.push({id: rid, type: 'hyperlink', target: href, external: true}); return rid; };
  const fontOf = (el, run) => (run?.code ? 'Courier New' : headingRole(el) ? officeFont(look.headingFont, look.heading) : officeFont(look.font, look.body));
  const runXml = (run, el, size, color) => {
    const rid = run.href ? link(run.href) : '';
    const ink = run.color ?? (run.href ? look.accent : color);
    return '<a:r><a:rPr lang="en-US" sz="' + pt(size) + '"' + (run.b || el.style?.bold ? ' b="1"' : '') + (run.i || el.style?.italic ? ' i="1"' : '') + (run.u || run.href ? ' u="sng"' : '') + (run.s ? ' strike="sngStrike"' : '') + ' dirty="0">'
      + (ink ? solid(ink) : '') + '<a:latin typeface="' + xml(fontOf(el, run)) + '"/>' + (rid ? '<a:hlinkClick r:id="' + rid + '"/>' : '') + '</a:rPr><a:t>' + xml(run.text) + '</a:t></a:r>';
  };
  /** Paragraphs of a text element (or a cell): one a line; a list's lines carry its bullet or number. */
  const paras = (el, html, size, color, align, list) => {
    const lines = htmlRuns(html);
    const items = list ? lines.filter((l) => l.some((r) => r.text.trim())) : lines;
    const algn = ({center: 'ctr', right: 'r'})[align] ?? 'l';
    return (items.length ? items : [[]]).map((runs) => {
      const bullet = list === 'number' ? '<a:buClr><a:srgbClr val="' + hex(look.accent) + '"/></a:buClr><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>'
        : list === 'bullet' ? '<a:buClr><a:srgbClr val="' + hex(look.accent) + '"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="\u2022"/>' : '<a:buNone/>';
      const ind = list ? ' marL="' + e(size * 1.3) + '" indent="-' + e(size * 1.3) + '"' : '';
      return '<a:p><a:pPr algn="' + algn + '"' + ind + '><a:lnSpc><a:spcPct val="' + (el.role === 'stat' ? 90000 : 104000) + '"/></a:lnSpc>' + (list ? '<a:spcBef><a:spcPts val="' + Math.round(size * 0.6 * 50) + '"/></a:spcBef>' : '') + bullet + '</a:pPr>'
        + runs.filter((r) => r.text).map((r) => runXml(r, el, size, color)).join('') + '<a:endParaRPr lang="en-US" sz="' + pt(size) + '" dirty="0"/></a:p>';
    }).join('');
  };
  const anchor = (el) => ({middle: 'ctr', bottom: 'b'})[el.style?.valign ?? (el.kind === 'shape' ? 'middle' : 'top')] ?? 't';
  const textBody = (el, color) => '<p:txBody><a:bodyPr wrap="square" lIns="' + e(10) + '" tIns="' + e(6) + '" rIns="' + e(10) + '" bIns="' + e(6) + '" anchor="' + anchor(el) + '" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>'
    + paras(el, el.text, el.style?.size ?? 32, color, el.style?.align, el.style?.list) + '</p:txBody>';
  const sp = (name, geom, x, y, w, h, fill, body = '', extra = {}) => '<p:sp><p:nvSpPr><p:cNvPr id="' + next() + '" name="' + xml(name) + '"' + (extra.descr ? ' descr="' + xml(extra.descr) + '"' : '') + '/><p:cNvSpPr' + (extra.txBox ? ' txBox="1"' : '') + '/><p:nvPr/></p:nvSpPr>'
    + '<p:spPr>' + xfrm(x, y, w, h, 'a:xfrm', extra.rot) + geom + (fill ? fill : '<a:noFill/>') + (extra.ln ?? '<a:ln><a:noFill/></a:ln>') + '</p:spPr>' + (body || '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody>') + '</p:sp>';
  const prst = (name, adj) => '<a:prstGeom prst="' + name + '"><a:avLst>' + (adj !== undefined ? '<a:gd name="adj" fmla="val ' + Math.round(adj) + '"/>' : '') + '</a:avLst></a:prstGeom>';
  const line = (x1, y1, x2, y2, color, width, opacity, arrow) => {
    const x = Math.min(x1, x2), y = Math.min(y1, y2);
    return '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="' + next() + '" name="Line"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm' + (x2 < x1 ? ' flipH="1"' : '') + (y2 < y1 ? ' flipV="1"' : '') + '><a:off x="' + e(x) + '" y="' + e(y) + '"/><a:ext cx="' + e(Math.abs(x2 - x1)) + '" cy="' + e(Math.abs(y2 - y1)) + '"/></a:xfrm>'
      + prst('line') + '<a:ln w="' + Math.max(1, e(width)) + '" cap="rnd">' + solid(color, opacity) + (arrow ? '<a:tailEnd type="triangle" w="med" len="med"/>' : '') + '</a:ln></p:spPr></p:cxnSp>';
  };
  const custom = (points, closed, fill, stroke, width, opacity, ox = 0, oy = 0) => {
    const xs = points.map((p) => p[0] + ox), ys = points.map((p) => p[1] + oy);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(1, Math.max(...xs) - x), h = Math.max(1, Math.max(...ys) - y);
    const path = '<a:path w="' + e(w) + '" h="' + e(h) + '"' + (fill ? '' : ' fill="none"') + '>' + points.map((p, i) => (i ? '<a:lnTo>' : '<a:moveTo>') + '<a:pt x="' + e(p[0] + ox - x) + '" y="' + e(p[1] + oy - y) + '"/>' + (i ? '</a:lnTo>' : '</a:moveTo>')).join('') + (closed ? '<a:close/>' : '') + '</a:path>';
    const geom = '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>' + path + '</a:pathLst></a:custGeom>';
    return sp('Shape', geom, x, y, w, h, fill ? solid(fill, opacity) : '', '', {ln: stroke ? '<a:ln w="' + e(width) + '" cap="rnd">' + solid(stroke, opacity) + '<a:round/></a:ln>' : '<a:ln><a:noFill/></a:ln>'});
  };
  const label = (x, y, s, size, color, anchorAt, bold, opacity, font) => {
    const w = textWidth(s, size, bold) * 1.25 + size;
    const left = anchorAt === 'middle' ? x - w / 2 : anchorAt === 'end' ? x - w : x;
    const body = '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="' + (({middle: 'ctr', end: 'r'})[anchorAt] ?? 'l') + '"/>'
      + '<a:r><a:rPr lang="en-US" sz="' + pt(size) + '"' + (bold ? ' b="1"' : '') + ' dirty="0">' + solid(color, opacity) + '<a:latin typeface="' + xml(font) + '"/></a:rPr><a:t>' + xml(s) + '</a:t></a:r></a:p></p:txBody>';
    return sp('Label', prst('rect'), left, y - size * 1.15, w, size * 1.6, '', body, {txBox: true});
  };

  if (slide.shapes) shapes.push(...shapesXml(slide.shapes, {sp, prst, next, link, ctx}));
  for (const el of slide.shapes ? [] : slide.elements) {
    const st = el.style ?? {};
    const color = textColor(el, look) ?? look.fg;
    if (el.kind === 'text') {
      shapes.push(sp(el.role ? el.role[0].toUpperCase() + el.role.slice(1) : 'Text', prst('rect'), el.x, el.y, el.w, el.h, st.fill ? solid(fillOf(st.fill, look)) : '', textBody(el, color), {txBox: true}));
    } else if (el.kind === 'shape') {
      const fill = fillOf(st.fill, look) ?? look.accent;
      if (st.shape === 'line') shapes.push(line(el.x, el.y, el.x + el.w, el.y, fill, Math.max(2, Math.round(el.h / 8))));
      else if (st.shape === 'arrow') {
        const g = arrowGeometry(el.w, el.h);
        shapes.push(line(el.x, el.y + g.y, el.x + el.w - g.head * 0.8, el.y + g.y, fill, g.t));
        shapes.push(custom(g.headPoints, true, fill, null, 0, undefined, el.x, el.y));
      } else {
        const r = Math.min(50000, look.radius / Math.max(1, Math.min(el.w, el.h)) * 100000);
        shapes.push(sp('Shape', st.shape === 'ellipse' ? prst('ellipse') : st.shape === 'round' ? prst('roundRect', r) : prst('rect'), el.x, el.y, el.w, el.h, solid(fill), textBody(el, color)));
      }
    } else if (el.kind === 'image' || el.kind === 'video') {
      const info = el.kind === 'video' ? videoInfo(el.src) : null;
      const src = el.kind === 'video' ? videoPoster(info) : el.src;
      const img = src ? ctx.images.get(src) : null;
      if (el.kind === 'video') shapes.push(sp('Video frame', prst('rect'), el.x, el.y, el.w, el.h, solid('#111111')));
      if (img) {
        const box = el.kind === 'video' ? (() => { const k = Math.max(el.w / img.w, el.h / img.h); return {x: el.x, y: el.y, w: el.w, h: el.h, crop: {l: (img.w * k - el.w) / 2 / (img.w * k), t: (img.h * k - el.h) / 2 / (img.h * k)}}; })() : contain(el.x, el.y, el.w, el.h, img.w, img.h);
        const rid = ctx.media(src, img);
        const crop = box.crop ? '<a:srcRect l="' + Math.round(box.crop.l * 100000) + '" t="' + Math.round(box.crop.t * 100000) + '" r="' + Math.round(box.crop.l * 100000) + '" b="' + Math.round(box.crop.t * 100000) + '"/>' : '';
        shapes.push('<p:pic><p:nvPicPr><p:cNvPr id="' + next() + '" name="Picture" descr="' + xml(el.alt ?? '') + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="' + rid + '"/>' + crop + '<a:stretch><a:fillRect/></a:stretch></p:blipFill>'
          + '<p:spPr>' + xfrm(box.x, box.y, box.w, box.h) + prst('rect') + '</p:spPr></p:pic>');
      } else if (el.kind === 'image') {
        const body = '<p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>' + paras({style: {}}, xml(el.alt || 'Picture'), 22, look.soft, 'center') + '</p:txBody>';
        shapes.push(sp('Picture', prst('rect'), el.x, el.y, el.w, el.h, solid(look.muted), body, {descr: el.alt}));
      }
      if (info) {
        const r = Math.min(el.w, el.h) * 0.12;
        shapes.push(sp('Play', prst('ellipse'), el.x + el.w / 2 - r, el.y + el.h / 2 - r, r * 2, r * 2, solid('#000000', 0.55)));
        shapes.push(custom([[-r * 0.32, -r * 0.45], [r * 0.5, 0], [-r * 0.32, r * 0.45]], true, '#ffffff', null, 0, undefined, el.x + el.w / 2, el.y + el.h / 2));
        const rid = link(info.src);
        const caption = '<p:txBody><a:bodyPr wrap="square" lIns="' + e(10) + '" tIns="' + e(4) + '" rIns="' + e(10) + '" bIns="' + e(4) + '" anchor="b"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="' + pt(18) + '" u="sng" dirty="0">' + solid('#ffffff')
          + '<a:latin typeface="Arial"/>' + (rid ? '<a:hlinkClick r:id="' + rid + '"/>' : '') + '</a:rPr><a:t>' + xml(el.alt || 'Play the video') + '</a:t></a:r></a:p></p:txBody>';
        shapes.push(sp('Video link', prst('rect'), el.x, el.y + el.h - 44, el.w, 44, '', caption, {txBox: true}));
      }
    } else if (el.kind === 'table') {
      const size = st.size ?? 28;
      const cols = el.rows[0]?.length || 1;
      const line2 = (tag) => '<a:' + tag + ' w="' + e(1.3) + '">' + solid(ctxMix(look.accent, look.bg, 0.55)) + '</a:' + tag + '>';
      const rowH = Math.max(e(size * 1.9), Math.round(e(el.h) / Math.max(1, el.rows.length)));
      const rowsXml = el.rows.map((r, i) => '<a:tr h="' + Math.min(rowH, e(size * 2.6)) + '">' + r.map((c) => '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>' + paras({...el, style: {...st, bold: st.header && i === 0 ? true : st.bold}}, c, size, color, st.align) + '</a:txBody>'
        + '<a:tcPr marL="' + e(size * 0.5) + '" marR="' + e(size * 0.5) + '" marT="' + e(size * 0.3) + '" marB="' + e(size * 0.3) + '">' + line2('lnL') + line2('lnR') + line2('lnT') + line2('lnB')
        + (st.header && i === 0 ? solid(ctxMix(look.bg, look.accent, 0.16)) : '<a:noFill/>') + '</a:tcPr></a:tc>').join('') + '</a:tr>').join('');
      shapes.push('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + next() + '" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' + xfrm(el.x, el.y, el.w, el.h, 'p:xfrm')
        + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr' + (st.header ? ' firstRow="1"' : '') + '/><a:tblGrid>' + Array.from({length: cols}, () => '<a:gridCol w="' + Math.floor(e(el.w) / cols) + '"/>').join('') + '</a:tblGrid>'
        + rowsXml + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>');
    } else if (el.kind === 'chart') {
      const font = officeFont(look.font, look.body);
      for (const p of chartParts(el.chart, el.w, el.h, look)) {
        if (p.t === 'rect') shapes.push(sp('Bar', prst('rect'), el.x + p.x, el.y + p.y, p.w, p.h, solid(p.fill, p.opacity)));
        else if (p.t === 'line') shapes.push(line(el.x + p.x1, el.y + p.y1, el.x + p.x2, el.y + p.y2, p.stroke, p.width, p.opacity));
        else if (p.t === 'circle') shapes.push(sp('Dot', prst('ellipse'), el.x + p.cx - p.r, el.y + p.cy - p.r, p.r * 2, p.r * 2, solid(p.fill, p.opacity)));
        else if (p.t === 'path') shapes.push(custom(p.points, p.closed, p.fill, p.stroke, p.width ?? 0, p.opacity, el.x, el.y));
        else if (p.t === 'wedge') shapes.push(custom(wedgePoints(p), true, p.fill, null, 0, undefined, el.x, el.y));
        else if (p.t === 'text') shapes.push(label(el.x + p.x, el.y + p.y, p.s, p.size, p.fill, p.anchor, p.bold, p.opacity, font));
      }
    }
  }
  const transition = slide.transition === 'fade' ? '<p:transition spd="med"><p:fade/></p:transition>' : slide.transition === 'push' ? '<p:transition spd="med"><p:push dir="u"/></p:transition>' : '';
  return HEAD + '<p:sld ' + NS + '><p:cSld><p:bg><p:bgPr>' + solid(look.bg) + '<a:effectLst/></p:bgPr></p:bg><p:spTree>' + GROUP + shapes.join('') + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>' + transition + '</p:sld>';
}
/** A gradient fill: CSS angles (0 = up, clockwise) become DrawingML's (0 = rightward, clockwise). */
const gradFill = (g, opacity = 1) => '<a:gradFill rotWithShape="1"><a:gsLst>' + g.stops.map(([pos, c, a]) => '<a:gs pos="' + Math.round(pos * 100000) + '"><a:srgbClr val="' + hex(c) + '">'
  + (a * opacity < 1 ? '<a:alpha val="' + Math.round(a * opacity * 100000) + '"/>' : '') + '</a:srgbClr></a:gs>').join('') + '</a:gsLst>'
  + (g.kind === 'radial' ? '<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path>' : '<a:lin ang="' + Math.round((((g.ang - 90) % 360) + 360) % 360 * 60000) + '" scaled="0"/>') + '</a:gradFill>';
/** An HTML slide's shapes (cleanShapes) as PresentationML: text boxes, shapes and pictures in the order the page paints them. */
function shapesXml(items, {sp, prst, next, link, ctx}) {
  const out = [];
  const round = (it) => (it.ell ? prst('ellipse') : it.r > 0.5 ? prst('roundRect', Math.min(50000, it.r / Math.max(1, Math.min(it.w, it.h)) * 100000)) : prst('rect'));
  for (const it of items) {
    if (it.t === 'box') {
      const fill = it.grad ? gradFill(it.grad, it.fa) : it.fill ? solid(it.fill, it.fa) : '';
      const ln = it.ln && it.lw > 0 ? '<a:ln w="' + Math.max(1, e(it.lw)) + '">' + solid(it.ln, it.la) + '</a:ln>' : undefined;
      // A CSS border is inside the box; a PowerPoint outline is centred on its edge.
      const k = ln ? it.lw / 2 : 0;
      out.push(sp('Shape', round(it), it.x + k, it.y + k, Math.max(1, it.w - 2 * k), Math.max(1, it.h - 2 * k), fill, '', {ln}));
    } else if (it.t === 'pic') {
      const img = ctx.images.get(it.src);
      if (!img) continue;
      const rid = ctx.media(it.src, img);
      const c = it.crop;
      const crop = c && (c.l || c.t || c.r || c.b) ? '<a:srcRect l="' + Math.round(c.l * 100000) + '" t="' + Math.round(c.t * 100000) + '" r="' + Math.round(c.r * 100000) + '" b="' + Math.round(c.b * 100000) + '"/>' : '';
      out.push('<p:pic><p:nvPicPr><p:cNvPr id="' + next() + '" name="Picture" descr="' + xml(it.alt) + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="' + rid + '">'
        + (it.a < 1 ? '<a:alphaModFix amt="' + Math.round(it.a * 100000) + '"/>' : '') + '</a:blip>' + crop + '<a:stretch><a:fillRect/></a:stretch></p:blipFill>'
        + '<p:spPr>' + xfrm(it.x, it.y, Math.max(1, it.w), Math.max(1, it.h)) + round(it) + '</p:spPr></p:pic>');
    } else if (it.t === 'text') {
      const paras = it.paras.map((p) => {
        const z = p.runs[0].z;
        const bullet = p.bul ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : '<a:buNone/>';
        return '<a:p><a:pPr algn="' + p.al + '"' + (p.bul ? ' marL="' + e(z * 1.2) + '" indent="-' + e(z * 1.2) + '"' : '') + '>' + (p.lh ? '<a:lnSpc><a:spcPts val="' + Math.round(p.lh * 60) + '"/></a:lnSpc>' : '') + bullet + '</a:pPr>'
          + p.runs.map((r) => {
            const rid = r.href ? link(r.href) : '';
            return '<a:r><a:rPr lang="en-US" sz="' + pt(r.z) + '"' + (r.b ? ' b="1"' : '') + (r.i ? ' i="1"' : '') + (r.u ? ' u="sng"' : '') + (r.cap ? ' cap="all"' : '') + (r.sp ? ' spc="' + Math.round(r.sp * 60) + '"' : '') + ' dirty="0">'
              + (r.grad ? gradFill(r.grad, r.ca) : solid(r.c, r.ca)) + (r.f ? '<a:latin typeface="' + xml(r.f) + '"/><a:cs typeface="' + xml(r.f) + '"/>' : '') + (rid ? '<a:hlinkClick r:id="' + rid + '"/>' : '') + '</a:rPr><a:t>' + xml(r.s) + '</a:t></a:r>';
          }).join('') + '<a:endParaRPr lang="en-US" sz="' + pt(z) + '" dirty="0"/></a:p>';
      }).join('');
      const body = '<p:txBody><a:bodyPr wrap="' + (it.wrap ? 'square' : 'none') + '" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>' + paras + '</p:txBody>';
      out.push(sp('Text', prst('rect'), it.x, it.y, Math.max(1, it.w), Math.max(1, it.h), '', body, {txBox: true}));
    }
  }
  return out;
}
const ctxMix = (a, b, t) => { const x = hex(a), y = hex(b); return '#' + [0, 2, 4].map((i) => Math.round(parseInt(x.slice(i, i + 2), 16) + (parseInt(y.slice(i, i + 2), 16) - parseInt(x.slice(i, i + 2), 16)) * t).toString(16).padStart(2, '0')).join(''); };
/** A pie wedge as a polygon (one point every 3 degrees). */
function wedgePoints(p) {
  const pts = [[p.cx, p.cy]];
  const n = Math.max(2, Math.ceil((p.a1 - p.a0) / (Math.PI / 60)));
  for (let i = 0; i <= n; i++) { const a = p.a0 + (p.a1 - p.a0) * i / n; pts.push([p.cx + p.r * Math.cos(a), p.cy + p.r * Math.sin(a)]); }
  return pts;
}

function notesXml(text) {
  const paras = String(text).split('\n').map((l) => '<a:p>' + (l ? '<a:r><a:rPr lang="en-US" dirty="0"/><a:t>' + xml(l) + '</a:t></a:r>' : '<a:endParaRPr lang="en-US" dirty="0"/>') + '</a:p>').join('');
  return HEAD + '<p:notes ' + NS + '><p:cSld><p:spTree>' + GROUP
    + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
    + '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>' + paras + '</p:txBody></p:sp>'
    + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>';
}
const NOTES_MASTER = HEAD + '<p:notesMaster ' + NS + '><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>' + GROUP
  + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="381000" y="685800"/><a:ext cx="6096000" cy="3429000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>'
  + '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
  + '<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>'
  + '</p:spTree></p:cSld><p:clrMap ' + CLRMAP + '/><p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>';

/**
 * A deck as a PowerPoint file.
 * @param {object} deck a parsed deck (slides.js parseDeck).
 * @param {{title?: string, system?: object|null, fetchImage?: Function}} [options] the title, the design system to draw it in, how to get pictures.
 * @returns {Promise<Buffer>} the .pptx bytes.
 */
export async function deckPptx(deck, {title = 'Untitled deck', system, fetchImage: fetchOne} = {}) {
  const sc = scene(deck, system);
  const images = await loadImages(deck, fetchOne);
  const files = [];
  const add = (name, text) => files.push({name, data: Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8')});
  const media = new Map();
  const W = sc.width;
  const n = sc.slides.length;
  sc.slides.forEach((item, i) => {
    const ctx = {rels: [{id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml'}], images,
      media(src, img) {
        if (!media.has(src)) media.set(src, {name: 'image' + (media.size + 1) + '.' + (img.type === 'jpeg' ? 'jpeg' : img.type), img});
        const rid = 'rId' + (this.rels.length + 1);
        this.rels.push({id: rid, type: 'image', target: '../media/' + media.get(src).name});
        return rid;
      }};
    add('ppt/slides/slide' + (i + 1) + '.xml', slideXml(item, ctx));
    if (item.slide.notes) {
      ctx.rels.push({id: 'rId' + (ctx.rels.length + 1), type: 'notesSlide', target: '../notesSlides/notesSlide' + (i + 1) + '.xml'});
      add('ppt/notesSlides/notesSlide' + (i + 1) + '.xml', notesXml(item.slide.notes));
      add('ppt/notesSlides/_rels/notesSlide' + (i + 1) + '.xml.rels', rels([{id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml'}, {id: 'rId2', type: 'slide', target: '../slides/slide' + (i + 1) + '.xml'}]));
    }
    add('ppt/slides/_rels/slide' + (i + 1) + '.xml.rels', rels(ctx.rels));
  });
  for (const {name, img} of media.values()) add('ppt/media/' + name, img.bytes);
  const notes = sc.slides.some((s) => s.slide.notes);
  const types = new Set([...media.values()].map((m) => m.img.type));
  add('[Content_Types].xml', HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + [...types].map((t) => '<Default Extension="' + t + '" ContentType="image/' + t + '"/>').join('')
    + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
    + '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
    + '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
    + '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    + (notes ? '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>' : '')
    + sc.slides.map((s, i) => '<Override PartName="/ppt/slides/slide' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
      + (s.slide.notes ? '<Override PartName="/ppt/notesSlides/notesSlide' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>' : '')).join('')
    + '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>'
    + '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>');
  add('_rels/.rels', rels([{id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml'}, {id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml'}, {id: 'rId3', type: 'extended-properties', target: 'docProps/app.xml'}]));
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  add('docProps/core.xml', HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + '<dc:title>' + xml(title) + '</dc:title><dc:creator>Vertex</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified></cp:coreProperties>');
  add('docProps/app.xml', HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Vertex</Application><Slides>' + n + '</Slides><Notes>' + sc.slides.filter((s) => s.slide.notes).length + '</Notes><PresentationFormat>' + (W === 1200 ? 'On-screen Show (4:3)' : 'Widescreen') + '</PresentationFormat></Properties>');
  const presRels = [{id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml'}, {id: 'rId2', type: 'theme', target: 'theme/theme1.xml'}, {id: 'rId3', type: 'presProps', target: 'presProps.xml'}, {id: 'rId4', type: 'viewProps', target: 'viewProps.xml'}, {id: 'rId5', type: 'tableStyles', target: 'tableStyles.xml'}];
  if (notes) presRels.push({id: 'rId6', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml'});
  sc.slides.forEach((_s, i) => presRels.push({id: 'rId' + (10 + i), type: 'slide', target: 'slides/slide' + (i + 1) + '.xml'}));
  add('ppt/_rels/presentation.xml.rels', rels(presRels));
  add('ppt/presentation.xml', HEAD + '<p:presentation ' + NS + ' saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' + (notes ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId6"/></p:notesMasterIdLst>' : '')
    + (n ? '<p:sldIdLst>' + sc.slides.map((_s, i) => '<p:sldId id="' + (256 + i) + '" r:id="rId' + (10 + i) + '"/>').join('') + '</p:sldIdLst>' : '')
    + '<p:sldSz cx="' + e(W) + '" cy="' + e(H) + '"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>');
  add('ppt/presProps.xml', HEAD + '<p:presentationPr ' + NS + '/>');
  add('ppt/viewProps.xml', HEAD + '<p:viewPr ' + NS + '><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>');
  add('ppt/tableStyles.xml', HEAD + '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>');
  add('ppt/theme/theme1.xml', themeXml(sc.look0, 'Vertex'));
  add('ppt/slideMasters/slideMaster1.xml', HEAD + '<p:sldMaster ' + NS + '><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>' + GROUP + '</p:spTree></p:cSld><p:clrMap ' + CLRMAP + '/>'
    + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>');
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([{id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml'}, {id: 'rId2', type: 'theme', target: '../theme/theme1.xml'}]));
  add('ppt/slideLayouts/slideLayout1.xml', HEAD + '<p:sldLayout ' + NS + ' type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>' + GROUP + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>');
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([{id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml'}]));
  if (notes) {
    add('ppt/theme/theme2.xml', themeXml({...sc.look0, bg: '#ffffff', fg: '#000000', primary: '#1f1f1f', muted: '#eeeeee'}, 'Notes'));
    add('ppt/notesMasters/notesMaster1.xml', NOTES_MASTER);
    add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([{id: 'rId1', type: 'theme', target: '../theme/theme2.xml'}]));
  }
  // [Content_Types].xml first, as Office writes it.
  files.sort((a, b) => (a.name === '[Content_Types].xml' ? -1 : b.name === '[Content_Types].xml' ? 1 : 0));
  return writeZip(files);
}

// =========================================================================== PDF

// Helvetica's widths (thousandths of the size) for characters 32 to 126, regular and bold.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const HELVB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const WIN = {0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e,
  0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f};
const HIGH = {0x80: 556, 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x99: 1000};
/** Text as Windows Latin 1 bytes (the standard fonts' encoding); other characters become ?. */
export function winAnsi(text) {
  const out = [];
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c === 9) out.push(32);
    else if ((c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else if (WIN[c]) out.push(WIN[c]);
    else if (c >= 0x300 && c < 0x370) continue;
    else out.push(63);
  }
  return Buffer.from(out);
}
const FONTS = {sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'], serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'], mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']};
const kindOf = (k) => (k === 'serif' ? 'serif' : k === 'mono' ? 'mono' : 'sans');
/** How wide bytes of WinAnsi text are in a font kind, at a size. */
function measure(bytes, kind, bold, size) {
  if (kind === 'mono') return bytes.length * 0.6 * size;
  const table = bold ? HELVB : HELV;
  let w = 0;
  for (const b of bytes) w += b >= 32 && b <= 126 ? table[b - 32] : HIGH[b] ?? (b >= 0xc0 ? (b >= 0xe0 ? 556 : 700) : 556);
  return w / 1000 * size * (kind === 'serif' ? 0.93 : 1);
}
const pdfString = (bytes) => '(' + [...bytes].map((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 32 || b > 126 ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b))).join('') + ')';
const n2 = (v) => (Math.round(v * 100) / 100).toString();
const rgbOp = (c, stroke) => { const h = hex(c); return [0, 2, 4].map((i) => n2(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ') + (stroke ? ' RG' : ' rg'); };
const K = 0.5523;

/** Decodes a PNG into 8-bit RGB (or gray) samples and an alpha channel, for the PDF. Null for one we do not read (interlaced). */
export function decodePng(buf) {
  let pos = 8, w = 0, h = 0, depth = 8, ctype = 2, interlace = 0, palette = null, trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!w || !h || interlace || w * h > 40_000_000) return null;
  const channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ctype];
  if (!channels || (depth !== 8 && depth !== 16 && !(ctype === 3 || ctype === 0))) return null;
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = Math.max(1, channels * depth / 8);
  const stride = Math.ceil(w * channels * depth / 8);
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride), prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0, b = prev ? prev[i] : 0, c = prev && i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i] = v & 255;
    }
  }
  const color = ctype === 0 || ctype === 4 ? 1 : 3;
  const rgb = Buffer.alloc(w * h * color);
  const alpha = ctype === 4 || ctype === 6 || (ctype === 3 && trns) ? Buffer.alloc(w * h, 255) : null;
  const sample = (row, i) => (depth === 16 ? row[i * 2] : depth === 8 ? row[i] : (row[(i * depth) >> 3] >> (8 - depth - ((i * depth) & 7))) & ((1 << depth) - 1));
  for (let y = 0; y < h; y++) {
    const row = px.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < w; x++) {
      const o = y * w + x;
      if (ctype === 3) {
        const k = sample(row, x);
        palette?.copy(rgb, o * 3, k * 3, k * 3 + 3);
        if (alpha) alpha[o] = k < trns.length ? trns[k] : 255;
      } else if (ctype === 0) rgb[o] = depth < 8 ? Math.round(sample(row, x) * 255 / ((1 << depth) - 1)) : sample(row, x);
      else for (let k = 0; k < color; k++) rgb[o * color + k] = sample(row, x * channels + k);
      if (alpha && ctype !== 3) alpha[o] = sample(row, x * channels + channels - 1);
    }
  }
  return {w, h, color, rgb, alpha};
}

/** Builds a PDF of objects; drawing runs in slide units with y down (the page's matrix flips it). */
class PdfDoc {
  constructor() { this.objs = []; this.fonts = new Map(); this.states = new Map(); this.images = new Map(); }
  add(body) { this.objs.push(body); return this.objs.length; }
  font(name) { if (!this.fonts.has(name)) this.fonts.set(name, {res: 'F' + (this.fonts.size + 1), obj: this.add('<< /Type /Font /Subtype /Type1 /BaseFont /' + name + (name.startsWith('Symbol') ? '' : ' /Encoding /WinAnsiEncoding') + ' >>')}); return this.fonts.get(name).res; }
  alpha(a) { const k = n2(a); if (!this.states.has(k)) this.states.set(k, {res: 'G' + (this.states.size + 1), obj: this.add('<< /Type /ExtGState /ca ' + k + ' /CA ' + k + ' >>')}); return this.states.get(k).res; }
  stream(dict, data) { return this.add({dict, data}); }
  image(src, img) {
    if (this.images.has(src)) return this.images.get(src);
    let out = null;
    if (img.type === 'jpeg') {
      const cs = img.comps === 1 ? '/DeviceGray' : img.comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      const adobe = img.comps === 4 && img.bytes.includes(Buffer.from('Adobe'));
      out = {res: 'I' + (this.images.size + 1), obj: this.stream('/Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h + ' /ColorSpace ' + cs + ' /BitsPerComponent 8 /Filter /DCTDecode' + (adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : ''), img.bytes)};
    } else if (img.type === 'png') {
      const d = decodePng(img.bytes);
      if (d) {
        const mask = d.alpha ? this.stream('/Type /XObject /Subtype /Image /Width ' + d.w + ' /Height ' + d.h + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode', deflateSync(d.alpha)) : 0;
        out = {res: 'I' + (this.images.size + 1), obj: this.stream('/Type /XObject /Subtype /Image /Width ' + d.w + ' /Height ' + d.h + ' /ColorSpace /' + (d.color === 1 ? 'DeviceGray' : 'DeviceRGB') + ' /BitsPerComponent 8 /Filter /FlateDecode' + (mask ? ' /SMask ' + mask + ' 0 R' : ''), deflateSync(d.rgb))};
      }
    }
    this.images.set(src, out);
    return out;
  }
  bytes(root, info) {
    const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    const offsets = [];
    let size = parts[0].length;
    this.objs.forEach((o, i) => {
      offsets.push(size);
      const head = Buffer.from((i + 1) + ' 0 obj\n', 'latin1');
      const body = typeof o === 'string' ? Buffer.from(o + '\nendobj\n', 'latin1')
        : Buffer.concat([Buffer.from('<< ' + o.dict + ' /Length ' + o.data.length + ' >>\nstream\n', 'latin1'), o.data, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
      parts.push(head, body); size += head.length + body.length;
    });
    const xref = 'xref\n0 ' + (this.objs.length + 1) + '\n0000000000 65535 f \n' + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
      + 'trailer\n<< /Size ' + (this.objs.length + 1) + ' /Root ' + root + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + size + '\n%%EOF\n';
    parts.push(Buffer.from(xref, 'latin1'));
    return Buffer.concat(parts);
  }
}
/** A PDF text string: plain when ASCII, else UTF-16 with its mark. */
const infoString = (s) => (/^[\x20-\x7e]*$/.test(s) ? pdfString(Buffer.from(s, 'latin1')) : '<FEFF' + Buffer.from(String(s), 'utf16le').swap16().toString('hex').toUpperCase() + '>');

/** Lays out lines of runs in a width: [{segs: [{bytes, run, w, x}], w}] (word wrap; long words break). */
function wrapRuns(lines, maxW, size, kind, boldAll, fontOfRun) {
  const out = [];
  for (const runs of lines) {
    let cur = {segs: [], w: 0};
    const push = () => { while (cur.segs.length && cur.segs.at(-1).space) { cur.w -= cur.segs.at(-1).w; cur.segs.pop(); } out.push(cur); cur = {segs: [], w: 0}; };
    for (const run of runs) {
      const k = run.code ? 'mono' : kind;
      const bold = boldAll || run.b;
      for (const token of run.text.split(/(\s+)/).filter(Boolean)) {
        const space = /^\s+$/.test(token);
        let bytes = winAnsi(space ? ' ' : token);
        let w = measure(bytes, k, bold, size);
        if (space && !cur.segs.length) continue;
        if (!space && cur.segs.length && cur.w + w > maxW) push();
        while (!space && w > maxW && bytes.length > 1) {
          let cut = bytes.length - 1;
          while (cut > 1 && measure(bytes.subarray(0, cut), k, bold, size) > maxW - cur.w) cut--;
          const head = bytes.subarray(0, cut);
          cur.segs.push({bytes: head, run, w: measure(head, k, bold, size), kind: k, bold, font: fontOfRun(k, bold, run.i)}); cur.w += cur.segs.at(-1).w;
          push();
          bytes = bytes.subarray(cut); w = measure(bytes, k, bold, size);
        }
        cur.segs.push({bytes, run, w, space, kind: k, bold, font: fontOfRun(k, bold, run.i)}); cur.w += w;
      }
    }
    push();
  }
  return out;
}

/**
 * A deck as a PDF file: one page a slide.
 * @param {object} deck a parsed deck (slides.js parseDeck).
 * @param {{title?: string, system?: object|null, fetchImage?: Function}} [options] the title, the design system to draw it in, how to get pictures.
 * @returns {Promise<Buffer>} the PDF bytes.
 */
export async function deckPdf(deck, {title = 'Untitled deck', system, fetchImage: fetchOne} = {}) {
  const sc = scene(deck, system);
  const images = await loadImages(deck, fetchOne);
  const doc = new PdfDoc();
  const k = 0.6;
  const pageW = sc.width * k, pageH = H * k;
  const pagesObj = doc.add('');
  const pageIds = [];
  for (const {slide, look} of sc.slides) {
    const ops = [];
    const annots = [];
    const op = (s) => ops.push(s);
    const fontRes = (kind, bold, italic) => doc.font(FONTS[kind][(bold ? 1 : 0) + (italic ? 2 : 0)]);
    const alphaOn = (a) => { if (a !== undefined && a < 1) op('/' + doc.alpha(a) + ' gs'); };
    const rect = (x, y, w, h, color, a) => { op('q'); alphaOn(a); op(rgbOp(color) + ' ' + n2(x) + ' ' + n2(y) + ' ' + n2(w) + ' ' + n2(h) + ' re f Q'); };
    const rounded = (x, y, w, h, r) => { r = Math.min(r, w / 2, h / 2); const c = r * (1 - K); op(n2(x + r) + ' ' + n2(y) + ' m ' + n2(x + w - r) + ' ' + n2(y) + ' l ' + n2(x + w - c) + ' ' + n2(y) + ' ' + n2(x + w) + ' ' + n2(y + c) + ' ' + n2(x + w) + ' ' + n2(y + r) + ' c '
      + n2(x + w) + ' ' + n2(y + h - r) + ' l ' + n2(x + w) + ' ' + n2(y + h - c) + ' ' + n2(x + w - c) + ' ' + n2(y + h) + ' ' + n2(x + w - r) + ' ' + n2(y + h) + ' c ' + n2(x + r) + ' ' + n2(y + h) + ' l ' + n2(x + c) + ' ' + n2(y + h) + ' ' + n2(x) + ' ' + n2(y + h - c) + ' ' + n2(x) + ' ' + n2(y + h - r) + ' c '
      + n2(x) + ' ' + n2(y + r) + ' l ' + n2(x) + ' ' + n2(y + c) + ' ' + n2(x + c) + ' ' + n2(y) + ' ' + n2(x + r) + ' ' + n2(y) + ' c h'); };
    const ellipse = (cx, cy, rx, ry) => op(n2(cx + rx) + ' ' + n2(cy) + ' m ' + n2(cx + rx) + ' ' + n2(cy + ry * K) + ' ' + n2(cx + rx * K) + ' ' + n2(cy + ry) + ' ' + n2(cx) + ' ' + n2(cy + ry) + ' c ' + n2(cx - rx * K) + ' ' + n2(cy + ry) + ' ' + n2(cx - rx) + ' ' + n2(cy + ry * K) + ' ' + n2(cx - rx) + ' ' + n2(cy) + ' c '
      + n2(cx - rx) + ' ' + n2(cy - ry * K) + ' ' + n2(cx - rx * K) + ' ' + n2(cy - ry) + ' ' + n2(cx) + ' ' + n2(cy - ry) + ' c ' + n2(cx + rx * K) + ' ' + n2(cy - ry) + ' ' + n2(cx + rx) + ' ' + n2(cy - ry * K) + ' ' + n2(cx + rx) + ' ' + n2(cy) + ' c h');
    const poly = (pts) => op(pts.map(([x, y], i) => n2(x) + ' ' + n2(y) + (i ? ' l' : ' m')).join(' '));
    const textAt = (x, y, bytes, res, size, color, a) => { op('q'); alphaOn(a); op('BT /' + res + ' ' + n2(size) + ' Tf ' + rgbOp(color) + ' 1 0 0 -1 ' + n2(x) + ' ' + n2(y) + ' Tm ' + pdfString(bytes) + ' Tj ET Q'); };
    const linkAt = (x, y, w, h, href) => { if (/^(https?:|mailto:)/i.test(href ?? '')) annots.push(doc.add('<< /Type /Annot /Subtype /Link /Rect [' + [x * k, pageH - (y + h) * k, (x + w) * k, pageH - y * k].map(n2).join(' ') + '] /Border [0 0 0] /A << /S /URI /URI ' + pdfString(winAnsi(href)) + ' >> >>')); };
    /** Text in a box as the page sets it: padding, line height 1.25, lists with marks, alignment, clipped to the box. */
    const textBox = (el, html, box, size, color, opts = {}) => {
      const st = el.style ?? {};
      const kind = kindOf(headingRole(el) ? look.headingFont : look.font);
      const list = opts.list ?? st.list;
      const padX = opts.padX ?? 10, padY = opts.padY ?? 6;
      const indent = list ? size * 1.3 : 0;
      const runsLines = htmlRuns(html).filter((l) => !list || l.some((r) => r.text.trim()));
      const lh = size * (el.role === 'stat' ? 1.05 : 1.25);
      const blocks = runsLines.map((runs) => wrapRuns([runs], box.w - padX * 2 - indent, size, kind, Boolean(opts.bold ?? st.bold), (kd, b, it) => fontRes(kd, b, it || st.italic)));
      const gap = list ? size * 0.25 : 0;
      const total = blocks.reduce((s, b) => s + b.length * lh + gap * 2, 0);
      const valign = st.valign ?? (el.kind === 'shape' ? 'middle' : 'top');
      let y = box.y + padY + (valign === 'middle' ? Math.max(0, (box.h - padY * 2 - total) / 2) : valign === 'bottom' ? Math.max(0, box.h - padY * 2 - total) : 0);
      op('q ' + n2(box.x) + ' ' + n2(box.y) + ' ' + n2(box.w) + ' ' + n2(box.h) + ' re W n');
      blocks.forEach((lines, bi) => {
        y += gap;
        lines.forEach((ln, li) => {
          const base = y + (lh - size) / 2 + size * 0.86;
          const avail = box.w - padX * 2 - indent;
          let x = box.x + padX + indent + (st.align === 'center' ? (avail - ln.w) / 2 : st.align === 'right' ? avail - ln.w : 0);
          if (list && li === 0) {
            const mark = winAnsi(list === 'number' ? (bi + 1) + '.' : '\u2022');
            textAt(box.x + padX, base, mark, fontRes(kind, list === 'number', false), size, look.accent);
          }
          // Words of one font, colour and link go out as one string, so the font spaces them itself.
          const groups = [];
          for (const s of ln.segs) {
            const ink = s.run.color ?? (s.run.href ? look.accent : color);
            const g = groups.at(-1);
            if (g && g.font === s.font && g.ink === ink && g.href === s.run.href && g.u === Boolean(s.run.u) && g.s === Boolean(s.run.s)) { g.parts.push(s.bytes); g.w += s.w; }
            else groups.push({font: s.font, ink, href: s.run.href, u: Boolean(s.run.u), s: Boolean(s.run.s), parts: [s.bytes], w: s.w});
          }
          for (const g of groups) {
            textAt(x, base, Buffer.concat(g.parts), g.font, size, g.ink);
            if (g.u || g.href) rect(x, base + size * 0.1, g.w, Math.max(1, size * 0.06), g.ink);
            if (g.s) rect(x, base - size * 0.3, g.w, Math.max(1, size * 0.06), g.ink);
            if (g.href) linkAt(x, base - size * 0.9, g.w, size * 1.15, g.href);
            x += g.w;
          }
          y += lh;
        });
        y += gap;
      });
      op('Q');
    };

    rect(0, 0, sc.width, H, look.bg);
    for (const el of slide.elements) {
      const st = el.style ?? {};
      const color = textColor(el, look) ?? look.fg;
      if (el.kind === 'text') {
        if (st.fill) rect(el.x, el.y, el.w, el.h, fillOf(st.fill, look));
        textBox(el, el.text, el, st.size ?? 32, color);
      } else if (el.kind === 'shape') {
        const fill = fillOf(st.fill, look) ?? look.accent;
        if (st.shape === 'line') rect(el.x, el.y, el.w, Math.max(2, Math.round(el.h / 8)), fill);
        else if (st.shape === 'arrow') {
          const g = arrowGeometry(el.w, el.h);
          op('q ' + rgbOp(fill, true) + ' ' + rgbOp(fill) + ' ' + n2(g.t) + ' w 1 J ' + n2(el.x) + ' ' + n2(el.y + g.y) + ' m ' + n2(el.x + el.w - g.head * 0.8) + ' ' + n2(el.y + g.y) + ' l S');
          poly(g.headPoints.map(([x, y]) => [el.x + x, el.y + y])); op('h f Q');
        } else {
          op('q ' + rgbOp(fill));
          if (st.shape === 'ellipse') ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2);
          else if (st.shape === 'round') rounded(el.x, el.y, el.w, el.h, look.radius);
          else op(n2(el.x) + ' ' + n2(el.y) + ' ' + n2(el.w) + ' ' + n2(el.h) + ' re');
          op('f Q');
          if (textOf(el.text).trim()) textBox(el, el.text, el, st.size ?? 32, color);
        }
      } else if (el.kind === 'image' || el.kind === 'video') {
        const info = el.kind === 'video' ? videoInfo(el.src) : null;
        const src = el.kind === 'video' ? videoPoster(info) : el.src;
        const img = src ? images.get(src) : null;
        const x = img ? doc.image(src, img) : null;
        op('q ' + n2(el.x) + ' ' + n2(el.y) + ' ' + n2(el.w) + ' ' + n2(el.h) + ' re W n');
        if (el.kind === 'video') rect(el.x, el.y, el.w, el.h, '#111111');
        if (x) {
          const box = el.kind === 'video' ? (() => { const s = Math.max(el.w / img.w, el.h / img.h); return {x: el.x + (el.w - img.w * s) / 2, y: el.y + (el.h - img.h * s) / 2, w: img.w * s, h: img.h * s}; })() : contain(el.x, el.y, el.w, el.h, img.w, img.h);
          op('q ' + n2(box.w) + ' 0 0 ' + n2(-box.h) + ' ' + n2(box.x) + ' ' + n2(box.y + box.h) + ' cm /' + x.res + ' Do Q');
        } else if (el.kind === 'image') {
          rect(el.x, el.y, el.w, el.h, look.muted);
          textBox({style: {align: 'center', valign: 'middle'}, kind: 'shape'}, xml(el.alt || 'Picture'), el, 22, look.soft ?? look.fg);
        }
        op('Q');
        if (info) {
          const r = Math.min(el.w, el.h) * 0.12, cx = el.x + el.w / 2, cy = el.y + el.h / 2;
          op('q /' + doc.alpha(0.55) + ' gs 0 0 0 rg'); ellipse(cx, cy, r, r); op('f Q');
          op('q 1 1 1 rg'); poly([[cx - r * 0.32, cy - r * 0.45], [cx + r * 0.5, cy], [cx - r * 0.32, cy + r * 0.45]]); op('h f Q');
          linkAt(el.x, el.y, el.w, el.h, info.src);
        }
      } else if (el.kind === 'table') {
        const size = st.size ?? 28;
        const cols = el.rows[0]?.length || 1;
        const cw = el.w / cols;
        const line = ctxMix(look.accent, look.bg, 0.55);
        const kind = kindOf(look.font);
        op('q ' + n2(el.x) + ' ' + n2(el.y) + ' ' + n2(el.w) + ' ' + n2(el.h) + ' re W n');
        let y = el.y;
        el.rows.forEach((row, i) => {
          const head = st.header && i === 0;
          const cells = row.map((c) => wrapRuns(htmlRuns(c), cw - size, size, kind, head || st.bold, (kd, b, it) => fontRes(kd, b, it || st.italic)));
          const rh = Math.max(1, ...cells.map((c) => c.length)) * size * 1.25 + size * 0.6;
          if (head) rect(el.x, y, el.w, rh, ctxMix(look.bg, look.accent, 0.16));
          row.forEach((c, j) => textBox({style: {...st, bold: head || st.bold, list: undefined}}, c, {x: el.x + j * cw, y, w: cw, h: rh}, size, color, {padX: size * 0.5, padY: size * 0.3, list: null}));
          op('q ' + rgbOp(line, true) + ' 1.3 w ' + n2(el.x) + ' ' + n2(y) + ' ' + n2(el.w) + ' ' + n2(rh) + ' re S Q');
          for (let j = 1; j < cols; j++) op('q ' + rgbOp(line, true) + ' 1.3 w ' + n2(el.x + j * cw) + ' ' + n2(y) + ' m ' + n2(el.x + j * cw) + ' ' + n2(y + rh) + ' l S Q');
          y += rh;
        });
        op('Q');
      } else if (el.kind === 'chart') {
        op('q 1 0 0 1 ' + n2(el.x) + ' ' + n2(el.y) + ' cm');
        for (const p of chartParts(cleanChart(el.chart), el.w, el.h, look)) {
          if (p.t === 'rect') rect(p.x, p.y, p.w, p.h, p.fill, p.opacity);
          else if (p.t === 'line') { op('q'); alphaOn(p.opacity); op(rgbOp(p.stroke, true) + ' ' + n2(p.width) + ' w ' + n2(p.x1) + ' ' + n2(p.y1) + ' m ' + n2(p.x2) + ' ' + n2(p.y2) + ' l S Q'); }
          else if (p.t === 'circle') { op('q'); alphaOn(p.opacity); op(rgbOp(p.fill)); ellipse(p.cx, p.cy, p.r, p.r); op('f Q'); }
          else if (p.t === 'wedge') { op('q ' + rgbOp(p.fill)); poly(wedgePoints(p)); op('h f Q'); }
          else if (p.t === 'path') {
            op('q'); alphaOn(p.opacity);
            if (p.fill) { op(rgbOp(p.fill)); poly(p.points); op('h f'); }
            if (p.stroke) { op(rgbOp(p.stroke, true) + ' ' + n2(p.width) + ' w 1 J 1 j'); poly(p.points); op('S'); }
            op('Q');
          } else if (p.t === 'text') {
            const bytes = winAnsi(p.s);
            const kind = kindOf(look.font);
            const w = measure(bytes, kind, p.bold, p.size);
            textAt(p.x - (p.anchor === 'middle' ? w / 2 : p.anchor === 'end' ? w : 0), p.y, bytes, fontRes(kind, p.bold, false), p.size, p.fill, p.opacity);
          }
        }
        op('Q');
      }
    }
    const content = doc.stream('/Filter /FlateDecode', deflateSync(Buffer.from(n2(k) + ' 0 0 ' + n2(-k) + ' 0 ' + n2(pageH) + ' cm\n' + ops.join('\n'), 'latin1')));
    pageIds.push(doc.add({page: true, content, annots}));
  }
  const fontDict = '<< ' + [...doc.fonts.values()].map((f) => '/' + f.res + ' ' + f.obj + ' 0 R').join(' ') + ' >>';
  const gsDict = '<< ' + [...doc.states.values()].map((f) => '/' + f.res + ' ' + f.obj + ' 0 R').join(' ') + ' >>';
  const imDict = '<< ' + [...doc.images.values()].filter(Boolean).map((f) => '/' + f.res + ' ' + f.obj + ' 0 R').join(' ') + ' >>';
  const resources = doc.add('<< /Font ' + fontDict + ' /ExtGState ' + gsDict + ' /XObject ' + imDict + ' >>');
  for (const id of pageIds) {
    const p = doc.objs[id - 1];
    doc.objs[id - 1] = '<< /Type /Page /Parent ' + pagesObj + ' 0 R /MediaBox [0 0 ' + n2(pageW) + ' ' + n2(pageH) + '] /Resources ' + resources + ' 0 R /Contents ' + p.content + ' 0 R' + (p.annots.length ? ' /Annots [' + p.annots.map((a) => a + ' 0 R').join(' ') + ']' : '') + ' >>';
  }
  doc.objs[pagesObj - 1] = '<< /Type /Pages /Kids [' + pageIds.map((id) => id + ' 0 R').join(' ') + '] /Count ' + pageIds.length + ' >>';
  // A deck with no slides is still a PDF: one empty page.
  if (!pageIds.length) {
    const blank = doc.add('<< /Type /Page /Parent ' + pagesObj + ' 0 R /MediaBox [0 0 ' + n2(pageW) + ' ' + n2(pageH) + '] /Resources ' + resources + ' 0 R >>');
    doc.objs[pagesObj - 1] = '<< /Type /Pages /Kids [' + blank + ' 0 R] /Count 1 >>';
  }
  const root = doc.add('<< /Type /Catalog /Pages ' + pagesObj + ' 0 R >>');
  const info = doc.add('<< /Title ' + infoString(title) + ' /Producer (Vertex) /Creator (Vertex Slides) >>');
  return doc.bytes(root, info);
}
