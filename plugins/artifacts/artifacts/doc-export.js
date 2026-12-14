/**
 * artifacts: a doc exported, as Claude Docs' Download: Markdown (.md), Word (.docx) and a page
 * for printing or saving as PDF (docs.js docPage). The Word file is written here with zip.js,
 * no dependency: styles (Title, Heading 1 to 3, Quote, Code, Caption), real bulleted and
 * numbered lists, tables with a header row, links, colours and highlights, and pictures.
 * Charts and diagrams go in as pictures when the caller sends them rendered (the web editor
 * draws them to PNG), otherwise as their data: a table for a chart, the steps for a diagram.
 */
import { writeZip } from './zip.js';
import { allTabs, cleanChart, dayLabel, textOf } from './docs.js';
import { diagramLines } from './doc-diagram.js';

const xml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
const unesc = (s) => String(s).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, k) => ({amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '})[k]);

// ------------------------------------------------------------------------ Markdown

const mdInline = (html) => String(html ?? '')
  .replace(/<code>([\s\S]*?)<\/code>/g, (_m, c) => '`' + unesc(c.replace(/<[^>]+>/g, '')) + '`')
  .replace(/<b>([\s\S]*?)<\/b>/g, '**$1**').replace(/<i>([\s\S]*?)<\/i>/g, '*$1*').replace(/<s>([\s\S]*?)<\/s>/g, '~~$1~~')
  .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (_m, href, label) => '[' + label + '](' + unesc(href) + ')')
  .replace(/<br>/g, '  \n').replace(/(<\/?(?:u|span)[^>]*>)|<[^>]+>/g, (_m, kept) => kept ?? '')
  .replace(/&(amp|lt|gt|quot|#39);/g, (_m, k) => ({amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"})[k]);
const cell = (html) => mdInline(html).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|');
const slug = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');

function chartTable(chart) {
  const c = cleanChart(chart);
  const head = ['', ...c.series.map((s) => s.name + (c.unit ? ' (' + c.unit + ')' : ''))];
  return [head, ...c.labels.map((l, i) => [l, ...c.series.map((s) => String(s.values[i]))])];
}

function blocksMd(blocks) {
  const out = [];
  const heads = blocks.filter((b) => /^h[123]$/.test(b.t) && textOf(b.html).trim());
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    // Items of one list stay together, without blank lines between them.
    if (['ul', 'ol', 'todo'].includes(b.t)) {
      const items = [];
      for (; i < blocks.length && blocks[i].t === b.t; i++) {
        const x = blocks[i];
        const p = '   '.repeat(x.indent ?? 0);
        items.push(p + (x.t === 'ol' ? '1. ' : x.t === 'todo' ? '- [' + (x.checked ? 'x' : ' ') + '] ' : '- ') + mdInline(x.html).replace(/ {2}\n/g, ' '));
      }
      i--;
      out.push(items.join('\n'));
      continue;
    }
    switch (b.t) {
      case 'title': out.push('# ' + mdInline(b.html).replace(/\s*\n\s*/g, ' ')); break;
      case 'h1': out.push('## ' + mdInline(b.html).replace(/\s*\n\s*/g, ' ')); break;
      case 'h2': out.push('### ' + mdInline(b.html).replace(/\s*\n\s*/g, ' ')); break;
      case 'h3': out.push('#### ' + mdInline(b.html).replace(/\s*\n\s*/g, ' ')); break;
      case 'small': out.push('<small>' + mdInline(b.html) + '</small>'); break;
      case 'quote': out.push(mdInline(b.html).split('\n').map((l) => '> ' + l).join('\n')); break;
      case 'toggle': out.push('<details>\n<summary>' + mdInline(b.html) + '</summary>\n\n' + mdInline(b.body) + '\n\n</details>'); break;
      case 'code': out.push('```' + (b.lang || '') + '\n' + b.text + '\n```'); break;
      case 'hr': out.push('---'); break;
      case 'table': {
        const rows = b.rows.map((r) => '| ' + r.map(cell).join(' | ') + ' |');
        const sep = '|' + b.rows[0].map(() => ' --- |').join('');
        out.push(b.header ? [rows[0], sep, ...rows.slice(1)].join('\n') : ['|' + b.rows[0].map(() => '   |').join(''), sep, ...rows].join('\n'));
        break;
      }
      case 'image': if (b.src) out.push('![' + (b.alt || '') + '](' + b.src + ')' + (b.caption ? '\n\n*' + mdInline(b.caption) + '*' : '')); break;
      case 'chart': {
        const rows = chartTable(b.chart);
        out.push((b.chart.title ? '**' + b.chart.title + '**\n\n' : '') + ['| ' + rows[0].join(' | ') + ' |', '|' + rows[0].map(() => ' --- |').join(''), ...rows.slice(1).map((r) => '| ' + r.join(' | ') + ' |')].join('\n'));
        break;
      }
      case 'diagram': out.push('```mermaid\n' + b.src + '\n```'); break;
      case 'toc': if (heads.length) out.push(heads.map((x) => '   '.repeat(Number(x.t[1]) - 1) + '- [' + textOf(x.html).replace(/\n/g, ' ') + '](#' + slug(textOf(x.html)) + ')').join('\n')); break;
      case 'date': out.push(dayLabel(b.value)); break;
      case 'pending': break;
      default: if (textOf(b.html).trim()) out.push(b.align ? '<p align="' + b.align + '">' + mdInline(b.html) + '</p>' : mdInline(b.html));
    }
  }
  return out.join('\n\n');
}

/** A doc as a Markdown file: the title, then each tab (under its name when there are several). */
export function docMarkdown(doc, {title = 'Untitled document'} = {}) {
  const tabs = allTabs(doc);
  const body = tabs.length === 1 ? blocksMd(doc.blocks) : tabs.map((t) => '---\n\n**' + t.name + '**\n\n' + blocksMd(t.blocks)).join('\n\n');
  return '# ' + title + '\n\n' + body + '\n';
}

// --------------------------------------------------------------------------- Word

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const PAGE_EMU = 5731510; // A4 with 1" margins: 6.27 in of text width
const EMU_PX = 9525;

/** A picture's pixel size from its header (PNG, JPEG, GIF), or null. */
export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return {w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), ext: 'png'};
  if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'GIF') return {w: buf.readUInt16LE(6), h: buf.readUInt16LE(8), ext: 'gif'};
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return {w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), ext: 'jpeg'};
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

function hex(color) {
  const c = String(color ?? '').trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) return m[1].split('').map((x) => x + x).join('').toUpperCase();
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(c);
  if (m) return m[1].toUpperCase();
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(c);
  if (m) return [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('').toUpperCase();
  return null;
}

function createWriter() {
  const rels = [];
  const media = [];
  let pic = 0;
  const rel = (type, target, external = false) => { const id = 'rId' + (rels.length + 10); rels.push({id, type, target, external}); return id; };
  const link = (href) => rel('hyperlink', href, true);

  /** Inline HTML (the doc's subset) to runs. */
  function runs(html, base = {}) {
    let out = '';
    const stack = [];
    let href = null;
    const state = () => Object.assign({}, base, ...stack.map((s) => s.f));
    const run = (text, f) => {
      const p = [];
      if (f.code) p.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
      if (f.b) p.push('<w:b/>');
      if (f.i) p.push('<w:i/>');
      if (f.s) p.push('<w:strike/>');
      if (f.color) p.push('<w:color w:val="' + f.color + '"/>');
      if (f.size) p.push('<w:sz w:val="' + f.size + '"/>');
      if (f.u || f.link) p.push('<w:u w:val="single"/>');
      if (f.bg) p.push('<w:shd w:val="clear" w:color="auto" w:fill="' + f.bg + '"/>');
      else if (f.code) p.push('<w:shd w:val="clear" w:color="auto" w:fill="F2F1EE"/>');
      const pr = (f.link ? '<w:rStyle w:val="Hyperlink"/>' : '') + p.join('');
      return '<w:r>' + (pr ? '<w:rPr>' + pr + '</w:rPr>' : '') + text + '</w:r>';
    };
    const re = /<(\/?)([a-z]+)([^>]*)>|([^<]+)/g;
    let m;
    while ((m = re.exec(String(html ?? '')))) {
      if (m[4] !== undefined) {
        const text = unesc(m[4]);
        const piece = run('<w:t xml:space="preserve">' + xml(text) + '</w:t>', {...state(), link: Boolean(href)});
        out += href ? '<w:hyperlink r:id="' + href + '">' + piece + '</w:hyperlink>' : piece;
        continue;
      }
      const [, close, tag, attrs] = m;
      if (tag === 'br') { out += '<w:r><w:br/></w:r>'; continue; }
      if (close) {
        if (tag === 'a') { href = null; continue; }
        const at = stack.map((s) => s.tag).lastIndexOf(tag);
        if (at >= 0) stack.splice(at, 1);
        continue;
      }
      if (tag === 'a') { const h = /href="([^"]*)"/.exec(attrs)?.[1]; href = h && /^(?:https?:|mailto:)/i.test(unesc(h)) ? link(unesc(h)) : null; continue; }
      if (tag === 'span') {
        const style = unesc(/style="([^"]*)"/.exec(attrs)?.[1] ?? '');
        const color = hex(/(?:^|;)\s*color\s*:\s*([^;]+)/.exec(style)?.[1]);
        const bg = hex(/background-color\s*:\s*([^;]+)/.exec(style)?.[1]);
        stack.push({tag, f: {...(color ? {color} : {}), ...(bg ? {bg} : {})}});
        continue;
      }
      if (['b', 'i', 'u', 's', 'code'].includes(tag)) stack.push({tag, f: {[tag]: true}});
    }
    return out;
  }
  const textRun = (text, f = {}) => runs(xml(text).replace(/\n/g, '<br>'), f);

  function para(content, {style, align, num, ilvl = 0, indent, border, keep, before, after, pageBreak} = {}) {
    const pr = [];
    if (style) pr.push('<w:pStyle w:val="' + style + '"/>');
    if (keep) pr.push('<w:keepNext/>');
    if (pageBreak) pr.push('<w:pageBreakBefore/>');
    if (num) pr.push('<w:numPr><w:ilvl w:val="' + ilvl + '"/><w:numId w:val="' + num + '"/></w:numPr>');
    if (border) pr.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D8D6CF"/></w:pBdr>');
    if (before != null || after != null) pr.push('<w:spacing' + (before != null ? ' w:before="' + before + '"' : '') + (after != null ? ' w:after="' + after + '"' : '') + '/>');
    if (indent) pr.push('<w:ind w:left="' + indent + '"/>');
    if (align) pr.push('<w:jc w:val="' + (align === 'right' ? 'right' : 'center') + '"/>');
    return '<w:p>' + (pr.length ? '<w:pPr>' + pr.join('') + '</w:pPr>' : '') + content + '</w:p>';
  }

  function picture(buf, {alt = '', widthPx, heightPx, percent = 100} = {}) {
    const size = imageSize(buf);
    if (!size) return null;
    const name = 'image' + (media.length + 1) + '.' + size.ext;
    media.push({name: 'word/media/' + name, data: buf});
    const id = rel('image', 'media/' + name);
    let cx = (widthPx || size.w) * EMU_PX, cy = (heightPx || size.h) * EMU_PX;
    const max = PAGE_EMU * Math.min(100, Math.max(10, percent)) / 100;
    if (cx > max) { cy = Math.round(cy * max / cx); cx = Math.round(max); }
    pic++;
    return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="' + Math.round(cx) + '" cy="' + Math.round(cy) + '"/>'
      + '<wp:docPr id="' + pic + '" name="Picture ' + pic + '" descr="' + xml(alt) + '"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>'
      + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
      + '<pic:nvPicPr><pic:cNvPr id="' + pic + '" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
      + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + Math.round(cx) + '" cy="' + Math.round(cy) + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }

  function table(rows, header) {
    const cols = rows[0]?.length || 1;
    const width = Math.floor(9026 / cols);
    const grid = '<w:tblGrid>' + Array.from({length: cols}, () => '<w:gridCol w:w="' + width + '"/>').join('') + '</w:tblGrid>';
    const body = rows.map((r, k) => '<w:tr>' + (k === 0 && header ? '<w:trPr><w:tblHeader/></w:trPr>' : '')
      + r.map((c) => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + (k === 0 && header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F1EE"/>' : '') + '</w:tcPr>'
        + String(c).split('<br>').map((line) => para(runs(line, k === 0 && header ? {b: true} : {}), {after: 0})).join('') + '</w:tc>').join('') + '</w:tr>').join('');
    return '<w:tbl><w:tblPr><w:tblStyle w:val="DocTable"/><w:tblW w:w="5000" w:type="pct"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>' + grid + body + '</w:tbl>' + para('', {after: 0});
  }

  return {rels, media, runs, textRun, para, picture, table};
}

const dataUrl = (src) => { const m = /^data:image\/(?:png|jpe?g|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(src ?? '')); return m ? Buffer.from(m[1], 'base64') : null; };

/**
 * A doc as a Word file (a Buffer). `pictures` maps a chart's or diagram's block id to its
 * rendering ({data: PNG data URL, width, height} in CSS pixels); others go in as data.
 */
export function docDocx(doc, {title = 'Untitled document', date = '', pictures = {}} = {}) {
  const wr = createWriter();
  const {para, runs, textRun, table, picture} = wr;
  const nums = [];
  const body = [];
  body.push(para(textRun(title), {style: 'Title'}));
  if (date) body.push(para(textRun(new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'})), {style: 'Subtitle'}));
  const tabs = allTabs(doc);
  tabs.forEach((tab, ti) => {
    if (tabs.length > 1) body.push(para(textRun(tab.name), {style: 'TabName', pageBreak: ti > 0, keep: true}));
    const heads = tab.blocks.filter((b) => /^h[123]$/.test(b.t) && textOf(b.html).trim());
    let olNum = null;
    tab.blocks.forEach((b, i) => {
      const prev = tab.blocks[i - 1];
      if (b.t !== 'ol') olNum = null;
      const align = b.align;
      switch (b.t) {
        case 'title': body.push(para(runs(b.html), {style: 'Title', align})); break;
        case 'h1': case 'h2': case 'h3': body.push(para(runs(b.html), {style: 'Heading' + b.t[1], align})); break;
        case 'small': body.push(para(runs(b.html), {style: 'Small', align})); break;
        case 'quote': body.push(para(runs(b.html), {style: 'Quote', align})); break;
        case 'ul': body.push(para(runs(b.html), {style: 'ListParagraph', num: 1, ilvl: b.indent ?? 0})); break;
        case 'ol': {
          // Each run of numbered items counts from 1.
          if (!olNum || prev?.t !== 'ol') { olNum = 2 + nums.length; nums.push(olNum); }
          body.push(para(runs(b.html), {style: 'ListParagraph', num: olNum, ilvl: b.indent ?? 0}));
          break;
        }
        case 'todo': body.push(para(textRun(b.checked ? '☑ ' : '☐ ') + runs(b.html, b.checked ? {color: '8A8F98'} : {}), {style: 'ListParagraph', indent: 360 * ((b.indent ?? 0) + 1)})); break;
        case 'toggle':
          body.push(para(textRun('▸ ', {}) + runs(b.html, {b: true}), {keep: Boolean(b.body)}));
          if (b.body) body.push(para(runs(b.body), {indent: 360}));
          break;
        case 'code': body.push(para(textRun(b.text), {style: 'Code'})); break;
        case 'hr': body.push(para('', {border: true, after: 240})); break;
        case 'table': body.push(table(b.rows, b.header)); break;
        case 'image': {
          const buf = dataUrl(b.src);
          const drawn = buf ? picture(buf, {alt: b.alt, percent: b.width || 100}) : null;
          if (drawn) body.push(para(drawn, {keep: Boolean(b.caption), after: 60}));
          else if (b.src) body.push(para(runs('<a href="' + xml(b.src) + '">' + xml(b.alt || 'Image') + '</a>')));
          if (b.caption) body.push(para(runs(b.caption), {style: 'Caption'}));
          break;
        }
        case 'chart': case 'diagram': {
          const shot = pictures[b.id];
          const buf = shot ? dataUrl(shot.data) : null;
          const drawn = buf ? picture(buf, {alt: b.t === 'chart' ? b.chart.title || 'Chart' : diagramLines(b.src).title || 'Diagram', widthPx: shot.width, heightPx: shot.height}) : null;
          if (drawn) { body.push(para(drawn, {after: 120})); break; }
          if (b.t === 'chart') {
            if (b.chart.title) body.push(para(textRun(b.chart.title, {b: true}), {keep: true}));
            body.push(table(chartTable(b.chart).map((r) => r.map((c) => xml(c))), true));
          } else {
            const d = diagramLines(b.src);
            if (d.title) body.push(para(textRun(d.title, {b: true}), {keep: true}));
            for (const line of d.lines) body.push(para(textRun(line), {style: 'ListParagraph', num: 1}));
          }
          break;
        }
        case 'toc':
          if (!heads.length) break;
          body.push(para(textRun('Contents', {b: true}), {keep: true}));
          for (const x of heads) body.push(para(textRun(textOf(x.html).replace(/\n/g, ' ')), {indent: 360 * (Number(x.t[1]) - 1), after: 40}));
          break;
        case 'date': body.push(para(textRun(dayLabel(b.value)))); break;
        case 'pending': break;
        default: body.push(para(runs(b.html), {align}));
      }
    });
  });

  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ' + W + '><w:body>' + body.join('')
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const lvl = (i, fmt, text, font) => '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + fmt + '"/><w:lvlText w:val="' + text + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (720 + 360 * i) + '" w:hanging="360"/></w:pPr>' + (font ? '<w:rPr><w:rFonts w:ascii="' + font + '" w:hAnsi="' + font + '"/></w:rPr>' : '') + '</w:lvl>';
  const numbering = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering ' + W + '>'
    + '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>' + [0, 1, 2, 3, 4].map((i) => lvl(i, 'bullet', ['•', '◦', '▪'][i % 3])).join('') + '</w:abstractNum>'
    + '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>' + [0, 1, 2, 3, 4].map((i) => lvl(i, ['decimal', 'lowerLetter', 'lowerRoman'][i % 3], '%' + (i + 1) + '.')).join('') + '</w:abstractNum>'
    + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
    + nums.map((n) => '<w:num w:numId="' + n + '"><w:abstractNumId w:val="1"/>' + [0, 1, 2, 3, 4].map((i) => '<w:lvlOverride w:ilvl="' + i + '"><w:startOverride w:val="1"/></w:lvlOverride>').join('') + '</w:num>').join('')
    + '</w:numbering>';
  const style = (id, name, {type = 'paragraph', based = 'Normal', next, ppr = '', rpr = '', extra = ''} = {}) => '<w:style w:type="' + type + '" w:styleId="' + id + '"><w:name w:val="' + name + '"/>' + (based ? '<w:basedOn w:val="' + based + '"/>' : '') + (next ? '<w:next w:val="' + next + '"/>' : '') + '<w:qFormat/>' + extra + (ppr ? '<w:pPr>' + ppr + '</w:pPr>' : '') + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '</w:style>';
  const serif = '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/>';
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ' + W + '>'
    + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:color w:val="1F1F1F"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + style('Title', 'Title', {next: 'Normal', ppr: '<w:spacing w:after="80"/>', rpr: serif + '<w:sz w:val="52"/>'})
    + style('Subtitle', 'Subtitle', {next: 'Normal', ppr: '<w:spacing w:after="320"/>', rpr: '<w:color w:val="6B6B6B"/><w:sz w:val="20"/>'})
    + style('Heading1', 'heading 1', {next: 'Normal', ppr: '<w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>', rpr: serif + '<w:sz w:val="36"/>'})
    + style('Heading2', 'heading 2', {next: 'Normal', ppr: '<w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/>', rpr: serif + '<w:sz w:val="29"/>'})
    + style('Heading3', 'heading 3', {next: 'Normal', ppr: '<w:keepNext/><w:spacing w:before="220" w:after="80"/><w:outlineLvl w:val="2"/>', rpr: serif + '<w:sz w:val="25"/>'})
    + style('TabName', 'Tab name', {next: 'Normal', ppr: '<w:keepNext/><w:spacing w:before="120" w:after="160"/>', rpr: '<w:b/><w:caps/><w:color w:val="6B6B6B"/><w:spacing w:val="12"/><w:sz w:val="18"/>'})
    + style('Small', 'Small', {rpr: '<w:color w:val="6B6B6B"/><w:sz w:val="18"/>'})
    + style('Quote', 'Quote', {ppr: '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="D8D6CF"/></w:pBdr><w:ind w:left="240"/>', rpr: '<w:color w:val="555555"/>'})
    + style('Code', 'Code', {ppr: '<w:shd w:val="clear" w:color="auto" w:fill="F6F5F2"/><w:spacing w:after="160" w:line="240" w:lineRule="auto"/>', rpr: '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>'})
    + style('Caption', 'caption', {rpr: '<w:i/><w:color w:val="6B6B6B"/><w:sz w:val="18"/>'})
    + style('ListParagraph', 'List Paragraph', {ppr: '<w:spacing w:after="60"/><w:contextualSpacing/>'})
    + style('Hyperlink', 'Hyperlink', {type: 'character', based: '', rpr: '<w:color w:val="2A62D1"/><w:u w:val="single"/>'})
    + '<w:style w:type="table" w:styleId="DocTable"><w:name w:val="Doc table"/><w:tblPr><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => '<w:' + s + ' w:val="single" w:sz="4" w:space="0" w:color="D8D6CF"/>').join('') + '</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + '</w:styles>';
  const relsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
    + wr.rels.map((r) => '<Relationship Id="' + r.id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + r.type + '" Target="' + xml(r.target) + '"' + (r.external ? ' TargetMode="External"' : '') + '/>').join('')
    + '</Relationships>';
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return writeZip([
    {name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'},
    {name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'},
    {name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + xml(title) + '</dc:title><dc:creator>Vertex</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified></cp:coreProperties>'},
    {name: 'word/document.xml', data: document},
    {name: 'word/styles.xml', data: styles},
    {name: 'word/numbering.xml', data: numbering},
    {name: 'word/_rels/document.xml.rels', data: relsXml},
    ...wr.media,
  ]);
}

/** A file name for a download: the title, made safe, with its extension. */
export const fileName = (title, ext) => (String(title || 'Untitled document').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Document') + '.' + ext;
