/**
 * Pinned dsh host: comments pinned to spots of a plain artifact, and the page's saved data.
 * A comment is pinned to a button picked on the page, marked as a change request, and shown as a
 * numbered pin; Fix with Vertex sends it to the chat that made the page, whose scripted model
 * updates the page and answers and resolves the comment. The page keeps documents through
 * claude.use('db') (they survive a reload) and greets the person through claude.use('user'); a
 * React component gets the same API; the agent reads the documents with the data action.
 * ARTIFACTS_SHOTS=<dir> saves screenshots, light and dark.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { allowOnCoreDsh } from '../../projects/tests/core-dsh.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '../..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, '../node_modules'));
const require = createRequire(join(MODULES, '../package.json'));
const run = promisify(execFile);
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/projects', join(ROOT, 'projects')], ['@local/artifacts', join(ROOT, 'artifacts/artifacts')], ['@local/chat', join(ROOT, 'chat')], ['@local/artifacts-test', join(HERE, 'artifacts-fixture')]]) {
    assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).name, name);
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n');
  await allowOnCoreDsh(profile, MODULES, [join(ROOT, 'projects')]);
}

async function startHost(home, cwd, userHome) {
  const env = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: userHome, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_USER: 'ada', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES };
  const child = spawn(process.execPath, [join(MODULES, '@deepseek-ai/dsh/lib/bin.js'), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (c) => { log = (log + c).slice(-120_000); });
  child.stderr.on('data', (c) => { log = (log + c).slice(-120_000); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await new Promise((done) => child.once('exit', done)); }
  };
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) break;
    const url = log.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_.~-]+/)?.[0];
    if (url) return { url, stop, diagnostics: () => redact(log).slice(-9000) };
    await delay(100);
  }
  await stop();
  throw new Error('dsh did not start.\n' + redact(log).slice(-9000));
}

async function api(page, path, body, expected = 200) {
  const result = await page.evaluate(async ({ path, body }) => {
    const response = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
}
const until = async (what, fn, tries = 200) => {
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await delay(150); }
  throw new Error(`Timed out waiting for ${what}.`);
};


const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Launch</title>
<style>body{font:16px/1.5 system-ui;margin:40px;max-width:640px}button{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid #888;background:#fff;cursor:pointer}.row{display:flex;gap:12px;align-items:center;margin:16px 0}</style></head>
<body><h1 id="title">Atlas beta</h1><p id="who">Hello</p><p>Try the new planner before everyone else.</p>
<div class="row"><button id="cta" data-state="old">Sign up</button></div>
<div class="row"><button id="vote">Vote</button><span id="votes">0 votes</span></div>
<script>
(async () => {
  const user = await window.claude.use('user');
  const db = await window.claude.use('db');
  const me = await user.me();
  document.getElementById('who').textContent = 'Hello ' + me.name;
  const ref = db.doc('votes/total');
  ref.onSnapshot((s) => { document.getElementById('votes').textContent = (s.exists ? s.data().count : 0) + ' votes'; });
  document.getElementById('vote').onclick = async () => {
    const s = await ref.get();
    if (s.exists) await ref.update({count: s.data().count + 1, last: me.id}); else await ref.set({count: 1, last: me.id});
  };
  await db.doc('data/users/' + me.id + '/prefs').set({seen: 1});
  document.body.dataset.ready = 'yes';
})().catch((e) => { document.body.dataset.ready = 'error ' + (e.code || '') + ' ' + e.message; });
</script></body></html>`;
const COMPONENT = `import React, { useEffect, useState } from 'react';
export default function Notes() {
  const [state, setState] = useState('waiting');
  useEffect(() => { (async () => {
    const db = await window.claude.use('db');
    const user = await window.claude.use('user');
    await db.collection('notes').add({text: 'from react'});
    const all = await db.collection('notes').get();
    setState((await user.name()) + ':' + all.docs.length + ':' + (await window.claude.use('nothing')));
  })().catch((e) => setState('error ' + e.message)); }, []);
  return <p id="state">{state}</p>;
}
`;

test('pinned comments and saved data on a plain artifact', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-comments-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox', '--no-proxy-server'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const external = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !['data:', 'blob:', 'about:'].includes(u.protocol)) external.push(r.url()); });
    await page.goto(host.url, { waitUntil: 'networkidle' });
    // dsh's one-time preview notice can open over the viewer: acknowledge it whenever it shows.
    await page.addLocatorHandler(page.getByText('is still in preview'), async () => { await page.getByRole('button', { name: 'Continue' }).click(); });
    const fixture = (body) => api(page, '/api/artifacts-test/act', body);
    const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
    const { project } = await api(page, '/api/project-memory/act', { action: 'project.new', name: 'Atlas' });
    const { sessionId } = await api(page, '/api/project-threads/act', { action: 'coordinator.ensure', projectId: project.id });
    const publish = async (args) => {
      const before = (await api(page, `/api/artifacts/list?projectId=${project.id}`)).artifacts.length;
      await fixture({ action: 'session.prompt', sessionId, text: 'PAGECALL ' + JSON.stringify(args) });
      return until(args.title, async () => { const list = (await api(page, `/api/artifacts/list?projectId=${project.id}`)).artifacts; return list.length > before ? list.find((a) => a.title === args.title) : null; });
    };
    const viewer = page.locator('[data-testid="artifact-viewer"]');
    const frame = page.frameLocator('[data-testid="artifact-frame"]');
    const panel = page.locator('[data-testid="artifact-comments"]');
    const close = async () => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' }); };
    const open = async (id) => { await page.evaluate((id) => window.__vxOpenArtifact({ id }), id); let ready; try { await until('the page', async () => (ready = await frame.locator('body').getAttribute('data-ready').catch(() => null)) === 'yes', 100); } catch { throw new Error('The page did not start: ' + ready); } };

    let launch;
    await t.test('web: the page greets the person and keeps its votes', async () => {
      launch = await publish({ action: 'publish', title: 'Launch page', type: 'html', content: PAGE });
      await open(launch.id);
      assert.equal(await frame.locator('#who').innerText(), 'Hello ada');
      await frame.locator('#vote').click();
      await until('1 vote', async () => (await frame.locator('#votes').innerText()) === '1 votes');
      await frame.locator('#vote').click();
      await until('2 votes', async () => (await frame.locator('#votes').innerText()) === '2 votes');
      await close();
      await open(launch.id);
      await until('2 votes after a reload', async () => (await frame.locator('#votes').innerText()) === '2 votes');
    });

    await t.test('web: a comment pinned to the button asks for a change and shows as pin 1', async () => {
      await viewer.locator('[data-testid="artifact-comments-button"]').click();
      await panel.waitFor();
      await panel.locator('[data-testid="artifact-comment-pin"]').click();
      await frame.locator('#cta').click();
      const spot = panel.locator('[data-testid="artifact-comment-spot"]');
      await spot.waitFor();
      assert.match(await spot.innerText(), /Sign up/);
      await panel.locator('[data-testid="artifact-comment-text"]').fill('Say "Join the beta" instead');
      await panel.locator('[data-testid="artifact-comment-request"]').click();
      await shot('comments-draft-light');
      await panel.locator('[data-testid="artifact-comment-post"]').click();
      const first = panel.locator('[data-testid="artifact-comment"][data-n="1"]');
      await first.waitFor();
      assert.match(await first.innerText(), /Join the beta/);
      await frame.locator('vx-pins .p.req', { hasText: '1' }).waitFor({ timeout: 10_000 });
      assert.equal(await viewer.locator('[data-testid="artifact-comments-count"]').innerText(), '1');
      // A note on the whole page, then resolved: it leaves the open count.
      await panel.locator('[data-testid="artifact-comment-text"]').fill('Nice headline');
      await panel.locator('[data-testid="artifact-comment-post"]').click();
      const second = panel.locator('[data-testid="artifact-comment"][data-n="2"]');
      await second.waitFor();
      assert.equal(await viewer.locator('[data-testid="artifact-comments-count"]').innerText(), '2');
      await second.click();
      await second.locator('[data-testid="artifact-comment-resolve"]').click();
      await until('one open comment', async () => (await viewer.locator('[data-testid="artifact-comments-count"]').innerText()) === '1');
      await panel.locator('[data-testid="artifact-comments-fixbar"]').waitFor();
      await shot('comments-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await delay(300);
      await shot('comments-dark');
      await page.emulateMedia({ colorScheme: 'light' });
    });

    await t.test('web: Fix with Vertex sends the request; the chat updates the page and resolves the comment', async () => {
      await panel.locator('[data-testid="artifact-comments-fix"]').click();
      await panel.locator('[data-testid="artifact-comments-asked"]').waitFor({ timeout: 10_000 });
      const asked = await until('the prompt', async () => (await fixture({ action: 'calls' })).calls.find((c) => /\[Artifact comments\]/.test(c.lastText)));
      assert.match(asked.lastText, /#1 on Button "Sign up" \(#cta\): person: Say "Join the beta" instead/);
      assert.doesNotMatch(asked.lastText, /Nice headline/, 'a resolved note is not sent');
      const fixed = await until('version 2', async () => { const a = (await api(page, `/api/artifacts/item?id=${launch.id}`)).artifact; return a.versions.length === 2 ? a : null; }, 300);
      assert.equal(fixed.versions[1].label, 'Fixes #1');
      await until('no open comment', async () => (await viewer.locator('[data-testid="artifact-comments-count"]').count()) === 0, 300);
      await until('the new page', async () => (await frame.locator('#cta').getAttribute('data-state').catch(() => null)) === 'new');
      assert.equal(await frame.locator('#cta').innerText(), 'Join the beta');
      const list = (await api(page, `/api/artifacts/comments?id=${launch.id}`)).comments;
      const one = list.find((c) => c.n === 1);
      assert.equal(one.resolved, true);
      assert.match(one.messages.at(-1).text, /Join the beta/);
      await shot('comments-fixed-light');
    });

    await t.test('the agent reads the saved documents with the data action and sees comments on read', async () => {
      await fixture({ action: 'session.prompt', sessionId, text: 'CALL artifact ' + JSON.stringify({ action: 'data', id: launch.id, op: 'list' }) });
      const listed = await until('the data answer', async () => (await fixture({ action: 'calls' })).calls.find((c) => c.last === 'tool' && /votes\/total/.test(c.lastText)));
      assert.match(listed.lastText, /"count":\s*2/);
      await fixture({ action: 'session.prompt', sessionId, text: 'CALL artifact ' + JSON.stringify({ action: 'data', id: launch.id, op: 'set', path: 'votes/total', data: { count: 10 } }) });
      await until('10 votes on the page', async () => (await frame.locator('#votes').innerText()) === '10 votes', 200);
      await close();
    });

    await t.test('web: a React component gets the same db and user', async () => {
      const notes = await publish({ action: 'publish', title: 'Notes', type: 'react', content: COMPONENT });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), notes.id);
      await until('the component', async () => /:/.test(await frame.locator('#state').innerText().catch(() => '')));
      assert.equal(await frame.locator('#state').innerText(), 'ada:1:null');
      await close();
    });

    await t.test('no request left for the network', () => {
      assert.deepEqual(external, []);
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
