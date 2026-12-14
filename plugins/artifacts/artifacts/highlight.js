/**
 * A small syntax highlighter for artifacts (render.js, pages.js): code artifacts, the viewer's
 * Code view, and code blocks in Markdown. It knows the languages artifacts are written in
 * (JavaScript, TypeScript, JSX, Python, Go, Rust, Java, Kotlin, Swift, C, C++, C#, PHP, Ruby,
 * shell, SQL, HTML, XML, SVG, CSS, JSON, YAML, TOML, Markdown, Mermaid, Dockerfile, Lua, R).
 * Tokens are coarse on purpose: comments, strings, numbers, keywords, functions, types, tags and
 * attributes. Its output is text in classes; `highlightHtml` escapes every character it emits.
 *
 * Classes: k keyword, s string, c comment, n number, f function, t type, a attribute or key,
 * g tag, '' plain.
 */

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const words = (s) => new Set(s.split(' '));

const JS_KW = words('break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await true false null undefined as type interface enum implements private protected public readonly declare namespace abstract keyof satisfies');
const KW = {
  js: JS_KW,
  python: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self match case'),
  go: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil iota'),
  rust: words('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while'),
  java: words('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static super switch synchronized this throw throws try void volatile while true false null var record'),
  kotlin: words('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias val var when while data sealed override open private public internal suspend import'),
  swift: words('associatedtype class deinit enum extension func import init inout internal let operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch false is nil rethrows super self Self throw throws true try async await some any'),
  c: words('auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false nullptr class namespace template typename public private protected virtual override new delete using std include define'),
  cs: words('abstract as base bool break byte case catch char class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sealed short sizeof static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while async await record'),
  php: words('abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global if implements include instanceof interface isset list match namespace new or print private protected public require return static switch throw trait try unset use var while yield true false null'),
  ruby: words('alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require attr_accessor puts'),
  shell: words('if then else elif fi case esac for while until do done in function return local export readonly declare set unset shift exit echo source alias cd test'),
  sql: words('select from where and or not insert into values update set delete create table view index drop alter add column primary key foreign references join left right inner outer full on group by order having limit offset as distinct union all case when then else end is null like in between exists with returning count sum avg min max default constraint unique check cascade asc desc true false integer int text varchar boolean date timestamp serial'),
  lua: words('and break do else elseif end false for function goto if in local nil not or repeat return then true until while'),
  r: words('if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA library return'),
  mermaid: words('graph flowchart subgraph end direction TB TD BT RL LR sequenceDiagram participant actor activate deactivate loop alt else opt par and rect note over left right of classDiagram class stateDiagram stateDiagram-v2 state erDiagram gantt title dateFormat section pie journey gitGraph commit branch checkout merge mindmap timeline quadrantChart xychart-beta sankey-beta block-beta style classDef click linkStyle autonumber'),
  json: words('true false null'),
  yaml: words('true false null yes no on off'),
  dockerfile: words('FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS'),
};

/** Language names and extensions, to the tokenizer that reads them. */
const ALIASES = {
  js: 'js', javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', typescript: 'js', tsx: 'js', react: 'js', node: 'js', vue: 'html', svelte: 'html',
  py: 'python', python: 'python', go: 'go', golang: 'go', rs: 'rust', rust: 'rust', java: 'java', kt: 'kotlin', kotlin: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', 'c++': 'c', cs: 'cs', csharp: 'cs', php: 'php', rb: 'ruby', ruby: 'ruby',
  sh: 'shell', bash: 'shell', zsh: 'shell', shell: 'shell', console: 'shell', ps1: 'shell', powershell: 'shell', sql: 'sql', psql: 'sql', mysql: 'sql', lua: 'lua', r: 'r',
  html: 'html', htm: 'html', xml: 'html', svg: 'html', xhtml: 'html', css: 'css', scss: 'css', less: 'css', json: 'json', jsonc: 'json', jsonl: 'json',
  yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'toml', cfg: 'toml', conf: 'toml', tf: 'toml', hcl: 'toml', terraform: 'toml',
  md: 'markdown', markdown: 'markdown', mermaid: 'mermaid', mmd: 'mermaid', dockerfile: 'dockerfile', docker: 'dockerfile', makefile: 'shell', make: 'shell',
};

/**
 * The tokenizer of a language name or file extension.
 * @param {string} language a name (typescript), an extension (ts) or a file name (app.ts).
 * @returns {string} the tokenizer's name, or '' when none fits.
 */
export function languageOf(language) {
  const value = String(language ?? '').toLowerCase().trim();
  if (ALIASES[value]) return ALIASES[value];
  const base = value.split('/').pop();
  if (base === 'dockerfile' || base === 'makefile') return ALIASES[base];
  return ALIASES[base.split('.').pop()] ?? '';
}

const STR2 = /"(?:\\.|[^"\\\n])*"?/y, STR1 = /'(?:\\.|[^'\\\n])*'?/y, TPL = /`(?:\\[\s\S]|[^`\\])*`?/y;
const NUM = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|\.\d+)[a-zA-Z%]*/y;
const SLASH = /\/\/[^\n]*/y, BLOCK = /\/\*[\s\S]*?(?:\*\/|$)/y, HASH = /#[^\n]*/y;

/** One tokenizer: rules tried in order at each position, then identifiers by `ident`. */
function scanner(rules, {kw, nocase = false, ident = /[A-Za-z_$][\w$]*/y, calls = true, types = true} = {}) {
  return (text) => {
    const out = [];
    let i = 0, plain = '';
    const push = (cls, value) => {
      if (!value) return;
      if (!cls) { plain += value; return; }
      if (plain) { out.push(['', plain]); plain = ''; }
      out.push([cls, value]);
    };
    outer: while (i < text.length) {
      for (const [re, cls] of rules) {
        re.lastIndex = i;
        const m = re.exec(text);
        if (m && m[0].length) { typeof cls === 'function' ? cls(m, push) : push(cls, m[0]); i += m[0].length; continue outer; }
      }
      ident.lastIndex = i;
      const id = ident.exec(text);
      if (id && id[0].length) {
        const w = id[0];
        const after = text.slice(i + w.length).match(/^\s*(.)/)?.[1];
        const cls = kw?.has(nocase ? w.toLowerCase() : w) ? 'k' : calls && after === '(' ? 'f' : types && /^[A-Z][a-z0-9]/.test(w) ? 't' : '';
        push(cls, w);
        i += w.length;
        continue;
      }
      push('', text[i]);
      i++;
    }
    if (plain) out.push(['', plain]);
    return out;
  };
}

const CLIKE = [[SLASH, 'c'], [BLOCK, 'c'], [STR2, 's'], [STR1, 's'], [TPL, 's'], [NUM, 'n']];
const TOKENIZERS = {
  js: scanner([...CLIKE, [/@[A-Za-z_]\w*/y, 'f']], {kw: KW.js}),
  go: scanner(CLIKE, {kw: KW.go}),
  rust: scanner([[SLASH, 'c'], [BLOCK, 'c'], [STR2, 's'], [/'(?:\\.|[^'\\\n])'/y, 's'], [NUM, 'n'], [/[a-z_]\w*!/y, 'f']], {kw: KW.rust}),
  java: scanner([...CLIKE, [/@\w+/y, 'f']], {kw: KW.java}),
  kotlin: scanner([...CLIKE, [/@\w+/y, 'f']], {kw: KW.kotlin}),
  swift: scanner([...CLIKE, [/@\w+/y, 'f']], {kw: KW.swift}),
  c: scanner([[SLASH, 'c'], [BLOCK, 'c'], [/#\s*\w+/y, 'k'], [STR2, 's'], [STR1, 's'], [NUM, 'n']], {kw: KW.c}),
  cs: scanner([[SLASH, 'c'], [BLOCK, 'c'], [/\$?@?"(?:\\.|[^"\\\n])*"?/y, 's'], [STR1, 's'], [NUM, 'n'], [/\[\w+/y, 't']], {kw: KW.cs}),
  php: scanner([[SLASH, 'c'], [BLOCK, 'c'], [HASH, 'c'], [STR2, 's'], [STR1, 's'], [NUM, 'n'], [/\$\w+/y, 'a'], [/<\?php|\?>/y, 'g']], {kw: KW.php}),
  python: scanner([[HASH, 'c'], [/[rRbBfFuU]{0,2}("""|''')[\s\S]*?(?:\1|$)/y, 's'], [/[rRbBfFuU]{0,2}"(?:\\.|[^"\\\n])*"?/y, 's'], [/[rRbBfFuU]{0,2}'(?:\\.|[^'\\\n])*'?/y, 's'], [NUM, 'n'], [/@[\w.]+/y, 'f']], {kw: KW.python}),
  ruby: scanner([[HASH, 'c'], [STR2, 's'], [STR1, 's'], [NUM, 'n'], [/:[A-Za-z_]\w*/y, 'a'], [/@{1,2}\w+/y, 'a']], {kw: KW.ruby}),
  shell: scanner([[/(?<![\w$])#[^\n]*/y, 'c'], [STR2, 's'], [STR1, 's'], [/\$\{[^}\n]*\}|\$[\w@#?*!-]+/y, 'a'], [/(?<![\w-])--?[A-Za-z][\w-]*/y, 'a'], [NUM, 'n']], {kw: KW.shell, ident: /[A-Za-z_][\w.-]*/y, types: false, calls: false}),
  sql: scanner([[/--[^\n]*/y, 'c'], [BLOCK, 'c'], [STR1, 's'], [STR2, 'a'], [NUM, 'n']], {kw: KW.sql, nocase: true, types: false}),
  lua: scanner([[/--\[\[[\s\S]*?(?:\]\]|$)/y, 'c'], [/--[^\n]*/y, 'c'], [/\[\[[\s\S]*?(?:\]\]|$)/y, 's'], [STR2, 's'], [STR1, 's'], [NUM, 'n']], {kw: KW.lua}),
  r: scanner([[HASH, 'c'], [STR2, 's'], [STR1, 's'], [NUM, 'n']], {kw: KW.r, ident: /[A-Za-z_.][\w.]*/y}),
  json: scanner([[SLASH, 'c'], [/"(?:\\.|[^"\\\n])*"(?=\s*:)/y, 'a'], [STR2, 's'], [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, 'n']], {kw: KW.json, calls: false, types: false}),
  yaml: scanner([[/(?<![^\s])#[^\n]*/y, 'c'], [/[^\s:#'"{}[\],&*!|>-][^\n:#]*?(?=\s*:(?:\s|$))/y, 'a'], [STR2, 's'], [STR1, 's'], [/[&*][\w-]+/y, 't'], [/-?\d+(?:\.\d+)?(?![\w.])/y, 'n']], {kw: KW.yaml, nocase: true, calls: false, types: false}),
  toml: scanner([[/(?<![^\s])[#;][^\n]*/y, 'c'], [/^\s*\[{1,2}[^\]\n]*\]{1,2}/my, 'k'], [/[\w.-]+(?=\s*=)/y, 'a'], [/"""[\s\S]*?(?:"""|$)/y, 's'], [STR2, 's'], [STR1, 's'], [NUM, 'n']], {kw: words('true false'), calls: false, types: false}),
  css: scanner([[BLOCK, 'c'], [STR2, 's'], [STR1, 's'], [/@[\w-]+/y, 'k'], [/#[\da-fA-F]{3,8}(?![\w-])/y, 'n'], [/-?(?:\d+\.?\d*|\.\d+)(?:%|[a-zA-Z]+)?/y, 'n'], [/--[\w-]+|[a-z-]+(?=\s*:[^:{;]*[;}])/y, 'a'], [/[.#][A-Za-z_-][\w-]*/y, 't'], [/!important/y, 'k']], {kw: new Set(), ident: /[A-Za-z_-][\w-]*/y, types: false}),
  dockerfile: scanner([[HASH, 'c'], [STR2, 's'], [STR1, 's'], [/\$\{?\w+\}?/y, 'a'], [NUM, 'n']], {kw: KW.dockerfile, calls: false, types: false}),
  mermaid: scanner([[/%%[^\n]*/y, 'c'], [STR2, 's'], [/(?:stateDiagram-v2|xychart-beta|sankey-beta|block-beta)\b/y, 'k'], [/[<ox]?(?:[-=.~]{2,}[>ox)]{0,2}|->>|-x|-\))/y, 'f'], [/\|[^|\n]*\|/y, 's'], [NUM, 'n']], {kw: KW.mermaid, calls: false, types: false}),
};

/** HTML and XML: tags and attributes, with <script> and <style> bodies read as JavaScript and CSS. */
function html(text) {
  const out = [];
  let i = 0;
  const plain = (v) => { if (v) out.push(['', v]); };
  while (i < text.length) {
    if (text.startsWith('<!--', i)) { const end = text.indexOf('-->', i + 4); const j = end < 0 ? text.length : end + 3; out.push(['c', text.slice(i, j)]); i = j; continue; }
    const tag = /<\/?([A-Za-z][\w:.-]*)|<!(?:doctype|DOCTYPE)[^>]*>/y;
    tag.lastIndex = i;
    const m = tag.exec(text);
    if (!m) { const next = text.indexOf('<', i + 1); const j = next < 0 ? text.length : next; plain(text.slice(i, j)); i = j; continue; }
    if (!m[1]) { out.push(['g', m[0]]); i += m[0].length; continue; }
    out.push(['g', m[0]]);
    i += m[0].length;
    // Attributes, up to the end of the tag.
    const attr = /\s+|([^\s=>/"']+)|(=)|("[^"]*"?|'[^']*'?)|(\/?>)|([\s\S])/y;
    for (;;) {
      attr.lastIndex = i;
      const a = attr.exec(text);
      if (!a) break;
      i += a[0].length;
      if (a[1]) out.push(['a', a[1]]); else if (a[3]) out.push(['s', a[3]]); else if (a[4]) { out.push(['g', a[4]]); break; } else plain(a[0]);
    }
    const name = m[1].toLowerCase();
    if (!m[0].startsWith('</') && (name === 'script' || name === 'style')) {
      const close = text.toLowerCase().indexOf('</' + name, i);
      const j = close < 0 ? text.length : close;
      out.push(...TOKENIZERS[name === 'script' ? 'js' : 'css'](text.slice(i, j)));
      i = j;
    }
  }
  return out;
}

/** Markdown: headings, fences (highlighted in their language), quotes, list marks, inline code and links. */
function markdown(text) {
  const out = [];
  const lines = text.split('\n');
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    const nl = k < lines.length - 1 ? '\n' : '';
    const fence = /^(\s*)(```|~~~)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      out.push(['c', line + nl]);
      const body = [];
      let j = k + 1;
      for (; j < lines.length && !lines[j].trim().startsWith(fence[2]); j++) body.push(lines[j]);
      if (body.length) out.push(...tokens(body.join('\n') + '\n', fence[3]));
      if (j < lines.length) out.push(['c', lines[j] + (j < lines.length - 1 ? '\n' : '')]);
      k = j;
      continue;
    }
    if (/^#{1,6}\s/.test(line)) { out.push(['k', line + nl]); continue; }
    const lead = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])?\s*(?:\[[ xX]\]\s*)?)/.exec(line)[1];
    if (lead.trim()) out.push(['t', lead]);
    const rest = line.slice(lead.length);
    const inline = /(`[^`]+`)|(\[[^\]]*\]\([^)\s]*\))|(\*\*[^*]+\*\*)/g;
    let at = 0, m;
    while ((m = inline.exec(rest))) {
      if (m.index > at) out.push(['', rest.slice(at, m.index)]);
      out.push([m[1] ? 's' : m[2] ? 'a' : 'k', m[0]]);
      at = m.index + m[0].length;
    }
    out.push(['', rest.slice(at) + nl]);
  }
  return out.filter((t) => t[1]);
}

/**
 * The tokens of a text in a language.
 * @param {string} text the source.
 * @param {string} language a language name, extension or file name ('' or unknown: plain).
 * @returns {Array<[string, string]>} [class, text] pairs that join back to `text`.
 */
export function tokens(text, language) {
  const source = String(text ?? '');
  const lang = languageOf(language);
  if (lang === 'html') return html(source);
  if (lang === 'markdown') return markdown(source);
  const run = TOKENIZERS[lang];
  return run ? run(source) : [['', source]];
}

/**
 * The tokens of a text split into lines (a token across lines is cut at each newline).
 * @param {string} text the source.
 * @param {string} language a language name, extension or file name.
 * @returns {Array<Array<[string, string]>>} one array of [class, text] per line.
 */
export function highlightLines(text, language) {
  const lines = [[]];
  for (const [cls, value] of tokens(String(text ?? '').replace(/\r\n?/g, '\n'), language)) {
    const parts = value.split('\n');
    parts.forEach((part, k) => {
      if (k) lines.push([]);
      if (part) lines.at(-1).push([cls, part]);
    });
  }
  return lines;
}

/**
 * A text highlighted as HTML: escaped, each token in <span class="hl-X">.
 * @param {string} text the source.
 * @param {string} language a language name, extension or file name.
 * @returns {string} the HTML (no line wrapper).
 */
export function highlightHtml(text, language) {
  return tokens(String(text ?? '').replace(/\r\n?/g, '\n'), language).map(([cls, value]) => cls ? '<span class="hl-' + cls + '">' + esc(value) + '</span>' : esc(value)).join('');
}

/** Token colours for light and dark (light-dark() follows the page's color-scheme). */
export const HIGHLIGHT_CSS = '.hl-k{color:light-dark(#cf222e,#ff7b72)}.hl-s{color:light-dark(#0a3069,#a5d6ff)}.hl-c{color:light-dark(#6e7781,#8b949e);font-style:italic}.hl-n{color:light-dark(#0550ae,#79c0ff)}'
  + '.hl-f{color:light-dark(#8250df,#d2a8ff)}.hl-t{color:light-dark(#953800,#ffa657)}.hl-a{color:light-dark(#0550ae,#79c0ff)}.hl-g{color:light-dark(#116329,#7ee787)}';
