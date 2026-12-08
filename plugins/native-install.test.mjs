// Every bundle must work from its own archive, at a path nobody knows in advance: a person's dsh
// installs it from a plugin index (packList: vertex-core gate/pack-list.mjs) into
// <DSH_HOME>/profiles/web/node_modules/@local/<bundle>, where nothing of the plugin's folder is
// left around it. Only dsh's own packages and @local/vertex-kit are there with it.
//
// For each bundle of each plugin this packs what the gate would pack (packList), copies exactly
// those files into a folder shaped like node_modules/@local/<name>, and looks for what breaks:
//   - a relative import, a `new URL(..., import.meta.url)` or a file read beside the module that
//     is not in the copy, from the package's entry points (exports, main, the patch, the modules
//     the patch names) and its client file; the host entries are also imported for real, with
//     dsh's packages and the kit as the only neighbours;
//   - a packed test, fixture or secret-looking file, and a packed module nothing loads;
//   - a `!!js` expression of the patch that fails in a profile, or gives a path that is not packed;
//   - a path of the image or of the plugin store, or a vertex-core import, in a runtime file;
//   - a dependency that is neither a dsh package nor the kit, or one imported and not declared.
// One test per bundle, so a bundle that is not ready is named with what it lacks. KNOWN lists the
// bundles of the plugins that also have a gate part and are not installed natively yet: their
// problems are written here, exactly, so a new one fails and a fixed one must be taken off.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { builtinModules, createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { packList } from 'vertex-core/gate/pack-list.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const { build } = require('esbuild')
// Where dsh's packages and the kit are: the core's node_modules (scripts/test.mjs).
const modules = process.env.VERTEX_TEST_MODULES || path.join(here, '..', 'node_modules')

const KNOWN = {}

const CODE = /\.(?:js|mjs|cjs)$/
const PROSE = /(?:\.md|(?:^|\/)[^/.]*LICEN[CS]E[^/]*)$/i
const TEST_FILE = /(?:^|[/.])test\.mjs$|\.test\.[cm]?js$|(?:^|\/)tests?\/|(?:^|\/)test[-_.][^/]*\.[cm]?js$|(?:^|\/)(?:fake|mock)[-_.][^/]*$/
const FIXTURE = /(?:^|\/)(?:fixtures?|__fixtures__|__mocks__|__snapshots__)\//
const SECRET = /(?:^|\/)(?:\.env[^/]*|\.npmrc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*\.(?:pem|key|p12|pfx|jks|keystore)|[^/]*(?:secret|credential|password|passwd)[^/]*)$/i
const FOREIGN = [['/opt/harness', 'a path of the image'], ['/data/plugins', 'a path of the plugin store'], ['vertex-core/', 'a vertex-core import']]
const builtin = (spec) => spec.startsWith('node:') || builtinModules.includes(spec)
const packageOf = (spec) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
// dsh's own packages: its dsh-* and cordis packages, and Schemastery, which a plugin's Config is written with (dsh docs, plugin configuration).
const provided = (name) => name === '@local/vertex-kit' || name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-') || name.startsWith('@deepseek-ai/cordis') || name === '@deepseek-ai/schemastery'

function walk(dir, base = dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full, base))
    else out.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return out
}

// As cordis-plugin-loader evaluates a `!!js` scalar (src/config/utils.ts).
const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }')

/** The files an exports target names: itself, or every file its one `*` matches. */
function targetFiles(target, files) {
  const clean = path.posix.normalize(target)
  if (!clean.includes('*')) return files.includes(clean) ? [clean] : []
  const [before, after] = clean.split('*')
  return files.filter((f) => f.startsWith(before) && f.endsWith(after) && f.length >= before.length + after.length)
}

/** Every string an exports field leads to, whatever conditions it is under. */
function exportTargets(value, key = '.', out = []) {
  if (typeof value === 'string') out.push([key, value])
  else if (Array.isArray(value)) for (const v of value) exportTargets(v, key, out)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) exportTargets(v, k.startsWith('.') ? k : key, out)
  return out
}

/** What the subpath of this package resolves to through its exports, or null. */
function resolveExport(manifest, subpath) {
  for (const [key, target] of exportTargets(manifest.exports ?? (manifest.main ? { '.': manifest.main } : {}))) {
    if (key === subpath) return path.posix.normalize(target)
    if (key.includes('*')) {
      const [before, after] = key.split('*')
      if (subpath.startsWith(before) && subpath.endsWith(after) && subpath.length >= before.length + after.length) return path.posix.normalize(target.replace('*', subpath.slice(before.length, subpath.length - after.length)))
    }
  }
  return null
}

/**
 * The import graph of `entries` inside `copy`, as esbuild resolves it: the files reached, the
 * packages asked for by name, and every import that does not resolve.
 */
async function graph(copy, entries, platform) {
  const bare = new Set(), errors = []
  const result = await build({
    absWorkingDir: copy, entryPoints: entries, bundle: true, write: false, metafile: true, format: 'esm', platform, logLevel: 'silent',
    outdir: path.join(copy, '.out'), loader: { '.svg': 'empty', '.yml': 'empty', '.md': 'empty', '.sh': 'empty' },
    plugins: [{ name: 'names', setup(b) { b.onResolve({ filter: /^[^./]/ }, (args) => { bare.add(args.path); return { path: args.path, external: true } }) } }],
  }).catch((e) => { for (const m of e.errors ?? [{ text: e.message }]) errors.push(`${m.location ? `${m.location.file}:${m.location.line}: ` : ''}${m.text}`); return null })
  return { reached: result ? Object.keys(result.metafile.inputs).map((f) => f.split(path.sep).join('/')) : entries, bare, errors }
}

/** The files a module reads beside itself: `new URL('x', import.meta.url)` and joins on its own folder. */
function besideReads(source) {
  const out = []
  const literal = String.raw`(?:'[^']*'|"[^"]*"|` + '`[^`]*`)'
  for (const m of source.matchAll(new RegExp(String.raw`new\s+URL\(\s*(${literal})\s*,\s*import\.meta\.url`, 'g'))) out.push([m[1].slice(1, -1)])
  const dirs = ['import\\.meta\\.dirname', String.raw`(?:path\.)?dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)`, String.raw`fileURLToPath\(\s*new\s+URL\(\s*['"]\.\/?['"]\s*,\s*import\.meta\.url\s*\)\s*\)`]
  for (const m of source.matchAll(new RegExp(String.raw`(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:${dirs.join('|')})\s*[;,\n]`, 'g'))) dirs.push(m[1].replace(/\$/g, '\\$') + '(?![\\w$])')
  for (const m of source.matchAll(new RegExp(String.raw`(?:join|resolve)\(\s*(?:${dirs.join('|')})\s*((?:,\s*${literal}\s*)+)(,?)`, 'g'))) {
    const parts = [...m[1].matchAll(new RegExp(literal, 'g'))].map((p) => p[0].slice(1, -1))
    // More arguments that are not literals follow: only the folder is known.
    out.push(m[2] && !/^\s*\)/.test(source.slice(m.index + m[0].length)) ? [...parts, '**'] : parts)
  }
  return out.filter((parts) => parts.join('') !== '.' && parts.join('') !== './')
}

function importsFine(copy, entry) {
  const code = `try { await import(${JSON.stringify(pathToFileURL(path.join(copy, entry)).href)}); process.exit(0) } catch (e) { console.error(e?.code === 'ERR_MODULE_NOT_FOUND' ? e.message : (e?.stack ?? String(e))); process.exit(1) }`
  return new Promise((done) => execFile(process.execPath, ['--input-type=module', '-e', code], { cwd: copy, timeout: 60_000, env: { PATH: process.env.PATH, HOME: copy, DSH_HOME: path.join(copy, '.dsh') } }, (error, _out, err) => done(error ? (err.trim().split('\n')[0] || error.message) : null)))
}

/** Everything that would break this bundle once installed from its archive: a list of sentences, empty when it is ready. */
async function check(dir, root) {
  const problems = []
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  const short = /^@local\/([a-z0-9][a-z0-9._-]*)$/.exec(manifest.name ?? '')?.[1]
  if (!short) return { name: String(manifest.name), files: [], problems: [`its package.json needs a name in the @local scope, not ${manifest.name}`] }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version ?? '')) problems.push('its package.json needs a version (x.y.z)')
  if (!Array.isArray(manifest.files)) problems.push('its package.json has no `files` list: the whole folder is packed')

  const packed = packList(dir)
  const files = packed.map((f) => f.rel)
  const copy = path.join(root, 'node_modules', '@local', short)
  for (const f of packed) {
    fs.mkdirSync(path.dirname(path.join(copy, f.rel)), { recursive: true })
    fs.copyFileSync(f.full, path.join(copy, f.rel))
  }
  const source = walk(dir)

  for (const f of files) {
    if (TEST_FILE.test(f)) problems.push(`packs a test: ${f}`)
    else if (FIXTURE.test(f)) problems.push(`packs a fixture: ${f}`)
    if (SECRET.test(f)) problems.push(`packs a secret-looking file: ${f}`)
    if (PROSE.test(f)) continue
    const text = fs.readFileSync(path.join(copy, f), 'utf8')
    for (const [needle, what] of FOREIGN) if (text.includes(needle)) problems.push(`${f} holds ${what} (${needle})`)
  }

  // What the package is entered by: its exports and main, its patch files, and the modules of its own the patches name.
  const host = new Set(), client = new Set()
  const enter = (via, target, into) => {
    const hit = targetFiles(target, files)
    const meant = targetFiles(target, source)
    for (const f of meant) if (!hit.includes(f)) problems.push(`${via} names ${f}, which is not packed`)
    if (!meant.length && !target.includes('*')) problems.push(`${via} names ${path.posix.normalize(target)}, which does not exist`)
    for (const f of hit) if (CODE.test(f)) into.add(f)
    return hit
  }
  for (const [key, target] of exportTargets(manifest.exports ?? {})) enter(`exports["${key}"]`, target, key === './client' ? client : host)
  if (typeof manifest.main === 'string') enter('main', manifest.main, host)
  for (const [name, target] of Object.entries(typeof manifest.bin === 'string' ? { bin: manifest.bin } : manifest.bin ?? {})) enter(`bin.${name}`, target, host)
  const patches = [manifest.dsh?.bundle?.patch ?? []].flat()
  if (!patches.length) problems.push('its package.json declares no dsh.bundle.patch')
  for (const patch of patches) {
    for (const f of enter('dsh.bundle.patch', patch, host)) {
      for (const m of fs.readFileSync(path.join(copy, f), 'utf8').matchAll(/^\s*(?:-\s+)?name:\s*['"]?(@local\/[a-z0-9._-]+)((?:\/[^'"\s#]+)?)['"]?\s*(?:#.*)?$/gm)) {
        if (m[1] === '@local/vertex-kit') continue
        if (m[1] !== manifest.name) { problems.push(`${f} mounts ${m[1]}${m[2]}, a package that is not in this archive`); continue }
        const target = resolveExport(manifest, '.' + m[2])
        if (!target) problems.push(`${f} mounts ${m[1]}${m[2]}, which the exports do not name`)
        else enter(`${f} (${m[1]}${m[2]})`, target, host)
      }
    }
  }

  // A `!!js` expression of a patch runs with the profile as `baseUrl` (cordis-plugin-loader
  // evaluates it against the entry's context): a path it gives must exist, here inside the copy.
  for (const patch of patches.flatMap((p) => targetFiles(p, files))) {
    for (const m of fs.readFileSync(path.join(copy, patch), 'utf8').matchAll(/^[^#\n]*!!js[ \t]+(.+)$/gm)) {
      let value
      try { value = evaluate({ baseUrl: pathToFileURL(root).href + '/' }, m[1].trim()) } catch (e) { problems.push(`${patch}: the expression ${m[1].trim().slice(0, 60)}... fails in a profile: ${e.message.split('\n')[0]}`); continue }
      if (typeof value === 'string' && path.isAbsolute(value) && !fs.existsSync(value)) problems.push(`${patch}: an expression gives ${path.relative(copy, value)}, which is not packed`)
    }
  }

  const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})])
  for (const name of declared) if (!provided(name)) problems.push(`depends on ${name}, which is neither a dsh package nor @local/vertex-kit`)

  const reached = new Set()
  for (const [entries, platform] of [[host, 'node'], [client, 'browser']]) {
    if (!entries.size) continue
    const g = await graph(copy, [...entries], platform)
    for (const e of g.errors) problems.push(`does not resolve in the archive: ${e}`)
    for (const f of g.reached) reached.add(f)
    if (platform !== 'node') continue
    for (const f of g.reached) {
      if (!CODE.test(f)) continue
      const text = fs.readFileSync(path.join(copy, f), 'utf8')
      for (const m of text.matchAll(/\brequire(?:\.resolve)?\(\s*['"]([^'"./][^'"]*)['"]/g)) g.bare.add(m[1])
      for (const parts of besideReads(text)) {
        const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), ...parts))
        if (rel.startsWith('..')) { problems.push(`${f} reads ${parts.join('/')}, outside the package`); continue }
        const glob = new RegExp('^' + rel.replace(/[.+^$()|[\]\\{}]/g, (c) => (c === '$' || c === '{' || c === '}' ? c : '\\' + c)).replace(/\$\{[^}]*\}/g, '[^/]*').replace(/\/\*\*$/, '(?:/.*)?').replace(/\*\*/g, '.*') + '(?:/.*)?$')
        const hit = files.filter((p) => glob.test(p))
        const meant = source.filter((p) => glob.test(p))
        if (!hit.length) problems.push(`${f} reads ${parts.join('/')}, which is not packed`)
        else if (/\$\{|\*\*/.test(rel)) for (const p of meant) if (!hit.includes(p) && !TEST_FILE.test(p)) problems.push(`${f} reads ${parts.join('/')}: ${p} is not packed`)
        for (const p of hit) reached.add(p)
      }
    }
    for (const spec of g.bare) {
      const name = packageOf(spec)
      if (builtin(spec) || name === manifest.name) continue
      if (!provided(name)) problems.push(`imports ${spec}, which is neither a dsh package nor @local/vertex-kit`)
      else if (!declared.has(name)) problems.push(`imports ${spec} without declaring ${name} in its package.json`)
    }
  }
  for (const f of files) if (CODE.test(f) && !reached.has(f)) problems.push(`packs ${f}, which nothing in the package loads`)

  // For real: each host entry imported from the copy, with dsh's packages and the kit as its only neighbours.
  if (!problems.some((p) => p.startsWith('does not resolve'))) {
    for (const entry of [...host].sort()) {
      if (!exportTargets(manifest.exports ?? {}).some(([, target]) => path.posix.normalize(target) === entry)) continue
      const failed = await importsFine(copy, entry)
      if (failed) problems.push(`import of ${entry} from the archive fails: ${failed}`)
    }
  }
  return { name: manifest.name, version: manifest.version, files, problems: [...new Set(problems)] }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vertex-native-install-'))
test.after(() => fs.rmSync(root, { recursive: true, force: true }))
// What a profile holds beside an installed bundle: dsh's packages and the kit, and nothing of this repository.
fs.mkdirSync(path.join(root, 'node_modules', '@local'), { recursive: true })
fs.symlinkSync(fs.realpathSync(path.join(modules, '@deepseek-ai')), path.join(root, 'node_modules', '@deepseek-ai'))
fs.symlinkSync(fs.realpathSync(path.join(modules, '@local', 'vertex-kit')), path.join(root, 'node_modules', '@local', 'vertex-kit'))

const seen = new Set()
for (const id of fs.readdirSync(here).sort()) {
  let plugin
  try { plugin = JSON.parse(fs.readFileSync(path.join(here, id, 'plugin.json'), 'utf8')) } catch { continue }
  for (const bundle of plugin.bundles ?? []) {
    const key = `${id}/${bundle}`
    seen.add(key)
    test(`${key} works from its own archive`, async (t) => {
      const { name, version, files, problems } = await check(path.join(here, id, bundle), root)
      t.diagnostic(`${name}@${version}: ${files.length} files packed`)
      const known = KNOWN[key]
      if (!known) return assert.deepEqual(problems, [], `${name} is not ready for a native install`)
      t.diagnostic(`known exception: ${known.why}`)
      for (const p of problems) t.diagnostic(`  ${p}`)
      assert.deepEqual(problems, known.problems, `${name}: the problems of this known exception changed; update KNOWN in ${path.basename(fileURLToPath(import.meta.url))}`)
    })
  }
}

test('every known exception names a bundle that exists and still has problems', () => {
  for (const [key, known] of Object.entries(KNOWN)) {
    assert.ok(seen.has(key), `${key} is not a bundle any more`)
    assert.ok(known.problems.length, `${key} has no problem left: take it off KNOWN`)
    assert.ok(known.why, `${key} needs a reason`)
  }
})
