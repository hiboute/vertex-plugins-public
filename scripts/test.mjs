// The tests of the plugins, grouped like Vertex's own (hiboute/vertex scripts/test.mjs):
//   node scripts/test.mjs [unit|browser|runtime|all]
// They run against a Vertex checkout: node_modules is that checkout's (npm run link-core),
// where vertex-core is Vertex itself and every dependency the plugins use is installed.
import { tmpdir } from 'node:os';
import { readdir, realpath } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modules = process.env.VERTEX_TEST_MODULES || join(root, 'node_modules');
const mode = process.argv[2] || 'unit';
if (!['unit', 'browser', 'runtime', 'all'].includes(mode)) throw new Error('Use unit, browser, runtime or all.');
async function files(dir) {
  const out = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await files(path));
    else if (path !== 'scripts/test.mjs' && /(?:^|[/.])test\.mjs$/.test(path)) out.push(path);
  }
  return out;
}
const found = [...await files('plugins'), ...await files('scripts')].sort();
const runtime = found.filter((p) => /^plugins\/[^/]+\/tests\//.test(p));
const browser = found.filter((p) => !runtime.includes(p) && /(?:browser|client)\.test\.mjs$/.test(p));
const unit = found.filter((p) => !runtime.includes(p) && !browser.includes(p) && !p.endsWith('.contract.test.mjs') && !p.endsWith('/live.test.mjs'));
const env = { ...process.env, VERTEX_TEST_MODULES: modules, VERTEX_TEST_NODE_MODULES: modules, VERTEX_TEST_NODE_PATH: modules, DSH_NODE_PATH: modules, DSH_TEST_MODULES: modules, VERTEX_BROWSER_DEPS: modules, NODE_PATHS: modules };
// Git and child processes report physical paths even when TMPDIR is a symlink.
env.TMPDIR = await realpath(tmpdir());
async function run(label, list) {
  if (!list.length) throw new Error(`No ${label} tests were found.`);
  console.log(`\n${label}: ${list.length} test files`);
  const child = spawn(process.execPath, ['--test', '--test-concurrency=2', ...list], { cwd: root, env, stdio: 'inherit' });
  const code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', (c) => done(c ?? 1)); });
  if (code) process.exit(code);
}
if (mode === 'all' || mode === 'unit') await run('Unit', unit);
if (mode === 'all' || mode === 'browser') await run('Chromium workflows', browser);
if (mode === 'all' || mode === 'runtime') await run('Pinned host integration', runtime);
