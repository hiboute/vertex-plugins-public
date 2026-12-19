/**
 * The document an artifact version is shown as (artifacts/): a page as it is, a
 * Markdown document rendered, code and text in a page of their own, an SVG drawn
 * as an image (its scripts do not run). The viewer puts the result in a
 * sandboxed frame without the harness origin (iframe srcdoc on the web, a
 * WKWebView with no base URL on iOS and the Mac); /api/artifacts/view serves it
 * with a CSP sandbox for "Open in a new tab".
 */

import { RUNTIME as CONNECTOR_RUNTIME, withRuntime } from './connectors.js';
import { docPage, parseDoc } from './docs.js';
import { HIGHLIGHT_CSS, highlightHtml, highlightLines, languageOf } from './highlight.js';
import { KIND_PAGES } from './kinds/index.js';
import { PIN_RUNTIME } from './page-pins.js';
import { reactPage } from './react-page.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

/** Only these link targets survive in a rendered document. */
function safeUrl(url) {
  const value = String(url).trim();
  return /^(?:https?:|mailto:|#)/i.test(value) ? value : null;
}

function inline(source) {
  // Code spans first: their text is not formatted.
  const codes = [];
  let text = source.replace(/`([^`\n]+)`/g, (_m, code) => '\u0000' + (codes.push(code) - 1) + '\u0000');
  text = esc(text)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt, url) => {
      const href = /^(?:https?:|data:image\/(?:png|jpe?g|gif|webp);)/i.test(url) ? url : null;
      return href ? '<img alt="' + alt + '" src="' + href + '">' : m;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => { const href = safeUrl(url.replace(/&amp;/g, '&')); return href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : m; })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  return text.replace(/\u0000(\d+)\u0000/g, (_m, i) => '<code>' + esc(codes[Number(i)]) + '</code>');
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** GitHub-flavoured Markdown, the parts documents use: headings, lists, tasks, quotes, code, tables, rules. */
export function markdownHtml(source) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const para = [];
  const flush = () => { if (para.length) { out.push('<p>' + inline(para.join('\n')).replace(/\n/g, '<br>') + '</p>'); para.length = 0; } };
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flush();
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      i++;
      // A mermaid fence is drawn as a diagram (MERMAID_SCRIPT); other code is highlighted.
      if (/^mermaid$/i.test(fence[2])) out.push(mermaidBlock(body.join('\n')));
      else out.push('<pre><code' + (fence[2] ? ' class="language-' + esc(fence[2]) + '"' : '') + '>' + highlightHtml(body.join('\n'), fence[2]) + '</code></pre>');
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flush(); out.push('<h' + heading[1].length + '>' + inline(heading[2]) + '</h' + heading[1].length + '>'); i++; continue; }
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + markdownHtml(body.join('\n')) + '</blockquote>');
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flush();
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '');
      const attr = (k) => align[k] ? ' style="text-align:' + align[k] + '"' : '';
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      out.push('<table><thead><tr>' + head.map((c, k) => '<th' + attr(k) + '>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + head.map((_c, k) => '<td' + attr(k) + '>' + inline(r[k] ?? '') + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const indent = item[1].length;
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m && m[1].length === indent) { items.push([m[3]]); i++; continue; }
        if (lines[i].trim() && (/^\s+/.test(lines[i]) && (lines[i].match(/^\s*/)[0].length > indent)) && items.length) { items.at(-1).push(lines[i].slice(Math.min(indent + 2, lines[i].match(/^\s*/)[0].length))); i++; continue; }
        break;
      }
      out.push((ordered ? '<ol>' : '<ul>') + items.map(([first, ...rest]) => {
        const task = /^\[([ xX])\]\s+(.*)$/.exec(first);
        const head = task ? '<input type="checkbox" disabled' + (task[1] !== ' ' ? ' checked' : '') + '> ' + inline(task[2]) : inline(first);
        return '<li' + (task ? ' class="task"' : '') + '>' + head + (rest.length ? markdownHtml(rest.join('\n')) : '') + '</li>';
      }).join('') + (ordered ? '</ol>' : '</ul>'));
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return out.join('\n');
}

/**
 * The style of a rendered Markdown or text page. Its colours and fonts are --vx-* properties with
 * light and dark defaults; the web viewer appends THEME_MARK's rule with the app's theme tokens
 * (client.js themedPage), so the page follows dark mode and themes such as L'Oréal's.
 */
export const THEME_MARK = '/*vx-theme*/';
const ROOT = THEME_MARK + ':root{color-scheme:light dark;--vx-bg:#fff;--vx-fg:#1f1f1f;--vx-muted:#555;--vx-border:#e2e0da;--vx-soft:#f6f5f2;--vx-code:#f2f1ee;--vx-link:#2a62d1;--vx-font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;--vx-head:ui-serif,Georgia,"Times New Roman",serif}'
  + '@media (prefers-color-scheme:dark){:root{--vx-bg:#1e1e1e;--vx-fg:#e6e6e6;--vx-muted:#bbb;--vx-border:#3a3a3a;--vx-soft:#2a2a2a;--vx-code:#2a2a2a;--vx-link:#8ab4ff}}';
const STYLE = ROOT
  + 'html{background:var(--vx-bg)}body{margin:0;padding:32px clamp(16px,5vw,56px) 64px;font:16px/1.65 var(--vx-font);color:var(--vx-fg);background:var(--vx-bg);max-width:820px;margin-inline:auto}'
  + 'h1,h2,h3,h4{font-family:var(--vx-head);font-weight:600;line-height:1.25;margin:1.6em 0 .6em}h1{font-size:2em;margin-top:.4em}h2{font-size:1.5em}h3{font-size:1.2em}'
  + 'a{color:var(--vx-link)}code{font:13.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--vx-code);border-radius:4px;padding:.1em .35em}pre{background:var(--vx-soft);border-radius:8px;padding:14px 16px;overflow:auto}pre code{background:none;padding:0}'
  + 'blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid var(--vx-border);color:var(--vx-muted)}table{border-collapse:collapse;margin:1em 0;display:block;overflow:auto}th,td{border:1px solid var(--vx-border);padding:6px 10px}th{background:var(--vx-soft)}img{max-width:100%}hr{border:0;border-top:1px solid var(--vx-border);margin:2em 0}li.task{list-style:none;margin-left:-1.3em}'
  + HIGHLIGHT_CSS;
// Code: line numbers in a gutter, the text highlighted, both following the theme.
const CODE_STYLE = ROOT + HIGHLIGHT_CSS + 'html,body{margin:0;background:var(--vx-bg);color:var(--vx-fg)}pre{margin:0;padding:16px 20px 16px 0;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre;tab-size:2;counter-reset:l}'
  + '.n{display:inline-block;width:3.4em;padding-right:1.2em;margin-right:4px;color:var(--vx-muted);opacity:.65;user-select:none;text-align:right;border-right:1px solid var(--vx-border)}';
// A Mermaid diagram (a fence in Markdown, or a mermaid artifact), drawn by MERMAID_SCRIPT.
const MERMAID_STYLE = '.vx-mermaid{margin:1.2em 0}.vx-mermaid .vx-fig{display:flex;justify-content:center;overflow:auto}.vx-mermaid .vx-fig svg{max-width:100%;height:auto}'
  + '.vx-mermaid .vx-fig:empty:before{content:"Drawing the diagram\\2026";color:var(--vx-muted);font-size:14px}.vx-mermaid .vx-src{display:none}.vx-mermaid.vx-off .vx-src,.vx-mermaid.vx-bad .vx-src{display:block}'
  + '.vx-mermaid.vx-off .vx-fig,.vx-mermaid.vx-bad .vx-fig{display:none}.vx-mermaid .vx-msg{color:#c62828;font-size:14px;white-space:pre-wrap;margin:.4em 0}';
export const MERMAID_URL = 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs';
const MERMAID_SCRIPT = `(async function () {
var blocks = [].slice.call(document.querySelectorAll('.vx-mermaid'));
if (!blocks.length) return;
var mermaid;
try { mermaid = (await import('${MERMAID_URL}')).default; }
catch (e) {
  blocks.forEach(function (b) { b.classList.add('vx-off'); var m = b.querySelector('.vx-msg'); m.hidden = false; m.textContent = 'This diagram needs the network to draw (Mermaid did not load). Its source:'; });
  if (window.__vxReport) window.__vxReport('Mermaid did not load: ' + (e && e.message || e), '', 'load');
  return;
}
var bg = (getComputedStyle(document.body).backgroundColor.match(/[\\d.]+/g) || [255, 255, 255]).map(Number);
var dark = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) < 128;
mermaid.initialize({startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: getComputedStyle(document.body).fontFamily});
for (var i = 0; i < blocks.length; i++) {
  var b = blocks[i];
  try { var out = await mermaid.render('vxm' + i, b.querySelector('.vx-src').textContent); b.querySelector('.vx-fig').innerHTML = out.svg; b.classList.add('vx-ok'); }
  catch (e) {
    var stray = document.getElementById('dvxm' + i); if (stray) stray.remove();
    var text = String(e && e.message || e);
    b.classList.add('vx-bad'); var m = b.querySelector('.vx-msg'); m.hidden = false; m.textContent = text;
    if (window.__vxReport) window.__vxReport('Mermaid: ' + text.split('\\n').slice(0, 4).join(' '), blocks.length > 1 ? 'diagram ' + (i + 1) : '');
  }
}
document.documentElement.dataset.vxDrawn = '1';
})();`;
function mermaidBlock(source) {
  return '<figure class="vx-mermaid"><div class="vx-fig" data-vx-export></div><p class="vx-msg" hidden></p><pre class="vx-src">' + esc(source) + '</pre></figure>';
}

/**
 * The script put first in every page the viewer shows (render.js): it reports the page's errors
 * to the viewer (`{vxPage: 1, type: 'error', message, where, kind}`; kind 'load' when a script
 * did not load), prints when the viewer asks (`{vxPage: 1, op: 'print'}`), and answers
 * `{vxPage: 1, op: 'svg', id}` with the page's drawing as SVG text. On the web it talks to the
 * parent frame; on iPhone, iPad and the Mac to the `vxPage` script handler. `window.__vxReport`
 * reports an error the page caught itself (a component's error boundary, a diagram). It also
 * picks spots and draws the pins of comments (page-pins.js PIN_RUNTIME: ops pick, pins, focus).
 */
export const PAGE_RUNTIME = `(function(){
if (window.__vxReport) return;
var hook = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.vxPage;
function send(m) { m.vxPage = 1; try { if (hook) hook.postMessage(m); else if (window.parent && window.parent !== window) window.parent.postMessage(m, '*'); } catch (e) {} }
var count = 0, seen = {};
function report(message, where, kind) {
  message = String(message || 'Error').slice(0, 2000);
  if (/ResizeObserver loop/.test(message) || seen[message] || count >= 8) return;
  seen[message] = 1; count++;
  send({type: 'error', message: message, where: String(where || '').slice(0, 200), kind: kind === 'load' ? 'load' : 'error'});
}
window.__vxReport = report;
${PIN_RUNTIME}
window.addEventListener('error', function (e) {
  var t = e.target;
  if (t && t !== window && t.tagName === 'SCRIPT') { report('Could not load ' + (t.src || 'a script'), '', 'load'); return; }
  if (t && t !== window) return;
  var err = e.error;
  report(err && err.message ? (err.name && err.name !== 'Error' ? err.name + ': ' : '') + err.message : e.message, e.lineno ? 'line ' + e.lineno + (e.colno ? ':' + e.colno : '') : '');
}, true);
window.addEventListener('unhandledrejection', function (e) { var r = e.reason; report(r && r.message ? r.message : String(r), 'in a promise'); });
window.addEventListener('message', function (e) {
  var m = e.data;
  if (e.source !== window.parent || !m || m.vxPage !== 1) return;
  if (pinOp(m)) return;
  if (m.op === 'print') { try { window.print(); } catch (x) {} }
  if (m.op === 'svg') { var s = document.querySelector('[data-vx-export] svg') || document.querySelector('body > svg'); send({type: 'svg', id: m.id, svg: s ? new XMLSerializer().serializeToString(s) : null}); }
});
})();`;

/**
 * @param html - a page.
 * @returns the page with PAGE_RUNTIME as its first script.
 */
export function withPageRuntime(html) {
  const tag = '<script>' + PAGE_RUNTIME + '</script>';
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + tag + html.slice(doctype[0].length);
  return tag + html;
}

const page = (title, style, body, tail = '') => '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><script>' + PAGE_RUNTIME + '</script><style>' + style + '</style></head><body>' + body + tail + '</body></html>';

/** The language a version's text is written in, for highlighting. */
export function languageOfVersion({mime, filename}) {
  if (mime === 'text/html') return 'html';
  if (mime === 'text/markdown') return 'markdown';
  if (mime === 'image/svg+xml') return 'svg';
  if (mime === 'text/jsx') return 'tsx';
  if (mime === 'text/vnd.mermaid') return 'mermaid';
  return languageOf(filename ?? '') ? String(filename) : '';
}

/**
 * The HTML document of a version, and how to show it: `html` (put in a sandboxed frame),
 * `image` / `pdf` (show the raw bytes), or `binary` (nothing to show: download it).
 */
export function renderArtifact({bytes, mime, filename, title, date, extra = {}}) {
  const text = () => new TextDecoder('utf-8', {fatal: false}).decode(bytes);
  // A doc (docs.js): its blocks as a page, with the title and the date.
  if (mime === 'application/json' && /\.doc\.json$/i.test(filename ?? '')) return {kind: 'html', html: docPage(parseDoc(text()), {title, date})};
  // The other kinds (kinds/): a page of their own once the kind is made.
  const kind = mime === 'application/json' ? /\.(\w+)\.json$/i.exec(filename ?? '')?.[1] : null;
  const kindPage = kind ? KIND_PAGES.get(kind.toLowerCase())?.(text(), {title, date, ...extra}) : null;
  if (kindPage) return {kind: 'html', html: kindPage};
  // A page gets window.claude.use('mcp'): the person's connectors, through the viewer (connectors.js).
  if (mime === 'text/html') return {kind: 'html', html: withRuntime(withPageRuntime(text()))};
  // A React component (react-page.js): compiled, React inlined, in an error boundary; it gets window.claude too.
  if (mime === 'text/jsx') return {kind: 'html', html: reactPage(text(), {title, head: '<script>' + PAGE_RUNTIME + '</script><script>' + CONNECTOR_RUNTIME + '</script>', style: ROOT})};
  if (mime === 'text/vnd.mermaid') {
    return {kind: 'html', html: page(title, ROOT + MERMAID_STYLE + 'html,body{margin:0;background:var(--vx-bg);color:var(--vx-fg);font:15px/1.5 var(--vx-font)}body{padding:24px clamp(12px,4vw,40px)}.vx-mermaid{margin:0}.vx-src{font:13px/1.55 ui-monospace,Menlo,monospace;background:var(--vx-soft);padding:12px 14px;border-radius:8px;overflow:auto}',
      mermaidBlock(text()), '<script>' + MERMAID_SCRIPT + '</script>')};
  }
  if (mime === 'text/markdown') {
    const body = markdownHtml(text());
    return {kind: 'html', html: page(title, STYLE + (body.includes('vx-mermaid') ? MERMAID_STYLE : ''), body, body.includes('vx-mermaid') ? '<script>' + MERMAID_SCRIPT + '</script>' : '')};
  }
  if (mime === 'image/svg+xml') return {kind: 'html', html: page(title, 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff}img{max-width:100%;max-height:100vh}', '<img alt="' + esc(title) + '" src="data:image/svg+xml;base64,' + Buffer.from(bytes).toString('base64') + '">')};
  if (/^image\/(?:png|jpeg|gif|webp)$/.test(mime)) return {kind: 'image', html: page(title, 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111}img{max-width:100%;max-height:100vh}', '<img alt="' + esc(title) + '" src="data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64') + '">')};
  if (mime === 'application/pdf') return {kind: 'pdf', html: null};
  if (/^text\/|^application\/(?:json|xml)$/.test(mime) || (!bytes.includes(0) && bytes.length < 2_000_000)) {
    const prose = /\.(?:txt|text|log)$/i.test(filename ?? '');
    if (prose) return {kind: 'html', html: page(title, STYLE + 'pre{white-space:pre-wrap;background:none;padding:0;font:15px/1.6 ui-monospace,Menlo,monospace}', '<pre>' + esc(text()) + '</pre>')};
    // Highlighting stops at 1 MB of text: past that, plain lines.
    const source = text();
    const lines = source.length > 1_000_000 ? source.split('\n').map((l) => l ? [['', l]] : []) : highlightLines(source, languageOfVersion({mime, filename}));
    return {kind: 'html', html: page(title, CODE_STYLE, '<pre>' + lines.map((line, k) => '<span class="n">' + (k + 1) + '</span>' + line.map(([c, v]) => c ? '<span class="hl-' + c + '">' + esc(v) + '</span>' : esc(v)).join('')).join('\n') + '</pre>')};
  }
  return {kind: 'binary', html: null};
}

/** The policy a rendered artifact is served with on its own tab: a sandbox, so it has no harness origin. */
export const VIEW_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads; frame-ancestors 'self'; base-uri 'none'";

/** A shared artifact's public page (/s/<login>/<token>): the same sandbox, and no site may frame it. */
export const SHARED_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads; frame-ancestors 'none'; base-uri 'none'";
