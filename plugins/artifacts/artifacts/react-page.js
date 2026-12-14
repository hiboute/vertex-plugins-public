/**
 * A React artifact (type `react`, as Claude's application/vnd.ant.react): one JSX or TSX module
 * whose default export is a component. render.js turns it into a page that runs in the viewer's
 * sandbox:
 *
 * - The module is compiled on the Host with esbuild (TSX, the automatic JSX runtime). A host
 *   without esbuild sends the source with Babel standalone, which compiles it in the page.
 * - React and ReactDOM are inlined (vendor/react-runtime.js), so a component that imports only
 *   React runs without the network. `react`, `react-dom`, `react-dom/client` and
 *   `react/jsx-runtime` resolve to them through an import map.
 * - `@/components/ui/<name>` and `@/lib/utils` resolve to vendor/ui-kit.js (shadcn/ui's
 *   components and props, Tailwind classes).
 * - Any other package (lucide-react, recharts, d3, lodash...) loads from esm.sh with React
 *   external, pinned to a known version when it is in PINS. Tailwind's browser build loads from
 *   jsDelivr when the component uses className. These need the network; without it the page says
 *   what did not load.
 * - The component renders into #vx-root inside an error boundary; a compile error, a failed
 *   import or a render error is shown in the page and reported to the viewer (render.js
 *   PAGE_RUNTIME), which offers Try fixing.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REACT_RUNTIME = readFileSync(join(HERE, 'vendor', 'react-runtime.js'), 'utf8');
const UI_KIT = readFileSync(join(HERE, 'vendor', 'ui-kit.js'), 'utf8');

/** Versions of packages a component commonly imports, so a page keeps working as they move on. */
export const PINS = {
  'lucide-react': '0.468.0', recharts: '2.15.0', lodash: '4.17.21', d3: '7.9.0', 'date-fns': '4.1.0', papaparse: '5.4.1', mathjs: '13.2.3', three: '0.170.0',
  'chart.js': '4.4.7', 'react-chartjs-2': '5.3.0', 'framer-motion': '11.15.0', motion: '11.15.0', clsx: '2.1.1', 'tailwind-merge': '2.6.0',
  'class-variance-authority': '0.7.1', xlsx: '0.18.5', tone: '15.0.4', zod: '3.24.1', uuid: '11.0.3', 'react-markdown': '9.0.1', 'canvas-confetti': '1.9.3',
};
export const TAILWIND_URL = 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.1.4/dist/index.global.js';
export const BABEL_URL = 'https://cdn.jsdelivr.net/npm/@babel/standalone@7.26.4/babel.min.js';
const BUILTIN = new Set(['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']);

/** esbuild, from this package's resolution or beside dsh (a dependency of dsh-hmr); null when absent. */
async function loadEsbuild() {
  const usable = (m) => (m?.transformSync ? m : m?.default?.transformSync ? m.default : null);
  if (process.env.VERTEX_ARTIFACTS_JSX === 'browser') return null;
  try { const m = usable(await import('esbuild')); if (m) return m; } catch { /* not beside the plugin */ }
  try {
    const fromBin = createRequire(process.argv[1] || import.meta.url);
    const hmr = fromBin.resolve('@deepseek-ai/dsh-hmr/package.json');
    const m = usable(await import(pathToFileURL(createRequire(hmr).resolve('esbuild')).href));
    if (m) return m;
  } catch { /* dsh without dsh-hmr */ }
  return null;
}
let esbuild = await loadEsbuild();

/** Test seam: replace the compiler (null: compile in the page). */
export function setCompiler(value) { esbuild = value; }

/**
 * Compiles a component module.
 * @param {string} source JSX or TSX.
 * @returns {{code: string, compiled: boolean} | {error: {message: string, line: number, column: number, lineText: string}}}
 *   the module as browser JavaScript (`compiled` false: the source as it is, for Babel in the page), or the first error.
 */
export function compileComponent(source) {
  if (!esbuild) return {code: source, compiled: false};
  try {
    const out = esbuild.transformSync(source, {loader: 'tsx', jsx: 'automatic', format: 'esm', target: 'es2022', sourcefile: 'component.tsx', logLevel: 'silent'});
    return {code: out.code, compiled: true};
  } catch (error) {
    const first = error?.errors?.[0];
    return {error: {message: first?.text ?? String(error?.message ?? error), line: first?.location?.line ?? 0, column: first?.location?.column ?? 0, lineText: first?.location?.lineText ?? ''}};
  }
}

/**
 * The modules a component imports.
 * @param {string} code a module's source.
 * @returns {string[]} the specifiers, each once.
 */
export function importsOf(code) {
  const out = new Set();
  const re = /\b(?:import|export)\s*(?:type\s+)?(?:[\w$*{}\s,]+?\s*from\s*)?["']([^"'\n]+)["']|\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g;
  let m;
  while ((m = re.exec(code))) out.add(m[1] ?? m[2]);
  return [...out];
}

/**
 * Where an import is loaded from.
 * @param {string} spec a specifier.
 * @returns {string | null} a URL or a specifier of the import map, or null to leave it (React, relative paths, URLs).
 */
export function resolveImport(spec) {
  if (BUILTIN.has(spec) || /^(?:\.{0,2}\/|https?:|data:|blob:)/.test(spec)) return null;
  if (spec.startsWith('@/components/ui/') || spec === '@/lib/utils' || spec.startsWith('@/components/ui')) return 'vx-ui';
  const m = /^((?:@[\w.-]+\/)?[\w.-]+)(@[^/]+)?(\/.*)?$/.exec(spec);
  if (!m) return null;
  const version = m[2] ?? (PINS[m[1]] ? '@' + PINS[m[1]] : '');
  return 'https://esm.sh/' + m[1] + version + (m[3] ?? '') + '?external=react,react-dom';
}

const dataUrl = (code) => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code);
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const STYLE = 'html,body{margin:0;min-height:100%}body{background:var(--vx-bg);color:var(--vx-fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}#vx-root{min-height:100vh}'
  + '.vx-err{margin:24px;padding:16px 18px;border:1px solid #e5484d55;border-radius:12px;background:#e5484d14;color:var(--vx-fg);font:14px/1.5 system-ui,sans-serif}.vx-err b{display:block;margin-bottom:6px;font-size:15px}'
  + '.vx-err pre{margin:10px 0 0;padding:10px 12px;border-radius:8px;background:var(--vx-soft);overflow:auto;font:12.5px/1.55 ui-monospace,Menlo,monospace;white-space:pre-wrap}.vx-err p{margin:6px 0 0;color:var(--vx-muted)}';

/** Runs in the page after React is in: the import map, then the component. ASCII. */
const BOOT = `(function(){
var cfg = JSON.parse(document.getElementById('vx-cfg').textContent);
var R = window.React, D = window.ReactDOM, h = R.createElement;
function data(src) { return 'data:text/javascript;charset=utf-8,' + encodeURIComponent(src); }
function shim(name, obj) {
  var keys = Object.keys(obj).filter(function (k) { return /^[A-Za-z_$][\\w$]*$/.test(k) && k !== 'default'; });
  return data('const m=window.' + name + ';export default m;' + (keys.length ? 'export const {' + keys.join(',') + '}=m;' : ''));
}
var map = {'react': shim('React', R), 'react-dom': shim('ReactDOM', D), 'react-dom/client': shim('ReactDOM', D), 'react/jsx-runtime': shim('ReactJSX', window.ReactJSX), 'react/jsx-dev-runtime': shim('ReactJSX', window.ReactJSX)};
for (var k in cfg.imports) map[k] = cfg.imports[k];
var im = document.createElement('script'); im.type = 'importmap'; im.textContent = JSON.stringify({imports: map}); document.head.appendChild(im);
var root = document.getElementById('vx-root');
function report(e, where, kind) { if (window.__vxReport) window.__vxReport(e && e.message ? (e.name && e.name !== 'Error' ? e.name + ': ' : '') + e.message : String(e), where || '', kind); }
function panel(title, e, note) {
  return h('div', {className: 'vx-err', role: 'alert'}, h('b', null, title), h('pre', null, e && e.message ? e.message : String(e)), note ? h('p', null, note) : null);
}
function show(title, e, note) { try { D.createRoot(root).render(panel(title, e, note)); } catch (x) { root.textContent = title + ': ' + (e && e.message || e); } }
function Boundary(props) { R.Component.call(this, props); this.state = {error: null}; }
Boundary.prototype = Object.create(R.Component.prototype);
Boundary.prototype.constructor = Boundary;
Boundary.getDerivedStateFromError = function (error) { return {error: error}; };
Boundary.prototype.componentDidCatch = function (error) { report(error, 'while rendering'); };
Boundary.prototype.render = function () { return this.state.error ? panel('This component hit an error', this.state.error) : this.props.children; };
var code = cfg.code;
if (!cfg.compiled) {
  if (!window.Babel) { var e0 = new Error('The compiler did not load, so the component cannot run. It needs the network for it.'); show('This component could not start', e0); report(e0, '', 'load'); return; }
  try { code = window.Babel.transform(code, {filename: 'component.tsx', presets: [['react', {runtime: 'automatic'}], ['typescript', {isTSX: true, allExtensions: true}]]}).code; }
  catch (e) { show('This component did not compile', e); report(e, 'compiling'); return; }
}
import(data(code)).then(function (mod) {
  var App = mod['default'];
  if (!App) for (var name in mod) if (/^[A-Z]/.test(name) && typeof mod[name] === 'function') { App = mod[name]; break; }
  if (typeof App !== 'function' && !(App && App.$$typeof)) throw new Error('The module has no component to show: export it as the default export (export default function App() {...}).');
  D.createRoot(root).render(h(Boundary, null, h(App)));
}, function (e) {
  var load = /fetch|import|resolve|module specifier|network/i.test(String(e && e.message));
  show(load ? 'A module did not load' : 'This component did not start', e, load ? 'Packages other than React load from esm.sh, which needs the network.' : null);
  report(e, 'loading', load ? 'load' : undefined);
}).catch(function (e) { show('This component did not start', e); report(e, 'starting'); });
})();`;

/**
 * The page of a React artifact.
 * @param {string} source the component module (JSX or TSX).
 * @param {{title: string, head: string, style: string}} options the page's title, scripts put first in its head (render.js), and its theme style.
 * @returns {string} the HTML page.
 */
export function reactPage(source, {title, head = '', style = ''}) {
  const top = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title>' + head + '<style>' + style + STYLE + '</style>';
  const built = compileComponent(source);
  if (built.error) {
    const {message, line, column, lineText} = built.error;
    const frame = line ? line + ' | ' + lineText + '\n' + ' '.repeat(String(line).length + 3 + column) + '^' : '';
    return top + '</head><body><div class="vx-err" role="alert"><b>This component did not compile</b><pre>' + esc(message + (frame ? '\n\n' + frame : '')) + '</pre></div>'
      + '<script>window.__vxReport && window.__vxReport(' + json('SyntaxError: ' + message) + ', ' + json(line ? 'line ' + line + ':' + (column + 1) : '') + ');</script></body></html>';
  }
  const imports = {};
  let ui = false, tailwind = /\bclass(?:Name)?\s*[=:]/.test(source);
  for (const spec of importsOf(built.code)) {
    const to = resolveImport(spec);
    if (to === 'vx-ui') { ui = true; imports[spec] = dataUrl('export * from "@vx/ui";'); }
    else if (to) imports[spec] = to;
  }
  if (ui) { imports['@vx/ui'] = dataUrl(UI_KIT); tailwind = true; }
  return top + (tailwind ? '<script src="' + TAILWIND_URL + '"></script>' : '') + '<script>' + REACT_RUNTIME + '</script>'
    + (built.compiled ? '' : '<script src="' + BABEL_URL + '"></script>')
    + '</head><body><div id="vx-root"></div><script type="application/json" id="vx-cfg">' + json({code: built.code, compiled: built.compiled, imports}) + '</script>'
    + '<script>' + BOOT + '</script></body></html>';
}
