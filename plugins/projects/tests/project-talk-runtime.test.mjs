/**
 * Pinned dsh host: talk mode (project-threads/talk.js) in the page, against a scripted voice service
 * and the scripted model of project-threads-fixture. No external request is made.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import http from 'node:http';
import { acceptSocket } from '../project-threads/socket.js';
import { allowOnCoreDsh } from './core-dsh.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// The plugins/ folder of this repository: each bundle is at <plugin>/<bundle>.
const ROOT = resolve(join(HERE, '../..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, '../node_modules'));
const require = createRequire(join(MODULES, '../package.json'));
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/projects', join(ROOT, 'projects')], ['@local/automations', join(ROOT, 'automations/automations')], ['@local/project-threads-test', join(HERE, 'project-threads-fixture')]]) {
    assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).name, name);
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  // The fixture stands in for project settings (VERTEX_TEST_SETTINGS_STUB), so the bundle's own row is off.
  await writeFile(join(profile, 'cordis.patch.yml'), '- id: project-settings\n  disabled: true\n');
  await allowOnCoreDsh(profile, MODULES, [join(ROOT, 'projects'), join(ROOT, 'automations/automations')]);
}

async function startHost(home, cwd, userHome, extra) {
  const env = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: userHome, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_SETTINGS_STUB: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES, ...extra };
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
  for (let i = 0; i < 900; i++) {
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

/** A voice service that plays a script: the person asks for work, the voice starts a thread and says so. */
async function fakeVoice(t) {
  const got = [];
  let ws, auth, sounds = 0;
  const emit = (...list) => { for (const e of list) ws?.send(JSON.stringify(e)); };
  const tone = Buffer.from(Int16Array.from({ length: 12_000 }, (_, i) => Math.sin(i / 6) * 9000).buffer).toString('base64');
  const reply = (words) => emit({ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_audio_transcript.delta', delta: words }, { type: 'response.output_audio.delta', delta: tone }, { type: 'response.done', response: { status: 'completed' } });
  const server = http.createServer((q, r) => q.url === '/realtime/voices'
    ? r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ default: 'Ada', voices: [{ id: 'v1', name: 'Ada', language: 'en' }, { id: 'v2', name: 'Blaise', language: 'fr' }] })) : r.writeHead(404).end());
  server.on('upgrade', (req, socket, head) => {
    auth = req.headers.authorization;
    const on = { message: (data) => {
      const e = JSON.parse(data);
      if (e.type === 'input_audio_buffer.append') { sounds++; return; }
      got.push(e);
      if (e.type === 'session.update') emit({ type: 'session.updated' });
      if (e.type === 'response.create') {
        const last = got.filter((x) => x.item).at(-1).item;
        reply(last.type === 'function_call_output' ? 'I started it.' : last.content[0].text.startsWith('[background event]') ? 'The probe is done.' : 'I read what you typed.');
      }
    } };
    ws = acceptSocket(req, socket, head, on);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { ws?.close(); server.close(); server.closeAllConnections?.(); });
  return { url: `ws://127.0.0.1:${server.address().port}/realtime`, got, emit, reply, auth: () => auth, sounds: () => sounds };
}

test('talk mode in pinned dsh: what is said and done by voice is in the project chat', { timeout: 240_000 }, async (t) => {
  const { chromium } = require('playwright');
  const shots = process.env.PROJECT_TALK_SHOTS;
  const temp = await mkdtemp(join(tmpdir(), 'vertex-project-talk-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  const voice = await fakeVoice(t);
  try {
    host = await startHost(home, cwd, userHome, { VERTEX_TALK_URL: voice.url, VERTEX_TALK_TOKEN: 'talk-token' });
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 820 } })).newPage();
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/project-threads-test/act', body);
    const { project } = await api(page, '/api/project-memory/act', { action: 'project.new', name: 'Running app' });
    const { sessionId } = await api(page, '/api/project-threads/act', { action: 'coordinator.ensure', projectId: project.id });
    const log = async () => (await fixture({ action: 'session.events', sessionId })).events;
    const has = async (type, text) => (await log()).some((e) => e.type === type && JSON.stringify(e.data).includes(text));
    assert.deepEqual(await api(page, '/api/project-threads/talk'), { available: true });
    assert.equal(await new Promise((done) => {
      const u = new URL(host.url);
      http.get({ host: u.hostname, port: u.port, path: `/api/project-threads/talk?projectId=${project.id}`, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': Buffer.alloc(16).toString('base64') } },
        (r) => { r.resume(); done(r.statusCode); }).on('upgrade', (r, s) => { s.destroy(); done(101); }).on('error', () => done(0));
    }), 401, 'someone who is not signed in gets no conversation');
    await page.evaluate((id) => window.__vxProjectChat(id), project.id);

    const bar = page.locator('[data-testid="vpt-talk"]');
    await t.test('the button turns the message box into the voice bar and opens the microphone', async () => {
      const start = page.locator('[data-testid="vpt-talk-start"]');
      await start.waitFor({ timeout: 20_000 });
      // dsh's first-run notice keeps what is behind it from being clicked.
      const notice = page.getByRole('dialog').getByRole('button').last();
      if (await notice.waitFor({ timeout: 3000 }).then(() => true, () => false)) { await notice.click({ timeout: 10_000 }); await notice.waitFor({ state: 'detached' }); }
      if (shots) await page.screenshot({ path: join(shots, 'talk-button.png') });
      await start.click();
      await page.locator('[data-testid="vpt-talk"][data-state="listening"]').waitFor({ timeout: 20_000 });
      await until('sound from the microphone', () => voice.sounds() > 5);
      assert.equal(voice.auth(), 'Bearer talk-token');
      const { session } = voice.got[0];
      assert.match(session.instructions, /project "Running app"/);
      assert(session.tools.some((x) => x.name === 'start_thread' && x.parameters?.properties?.brief));
      assert(!session.tools.some((x) => x.name === 'react'));
    });

    await t.test('spoken words, the started thread and the spoken answer are written in the chat', async () => {
      voice.emit({ type: 'input_audio_buffer.speech_started', item_id: 'a' }, { type: 'speech_to_speech.input_audio_transcription.snapshot', item_id: 'a', transcript: 'Build me a small app to track' });
      await bar.getByText('Build me a small app to track').waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'talk-hearing.png') });
      voice.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'a' }, { type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: 'Build me a small app to track my running.' },
        { type: 'response.created', response: { id: 'r1' } }, { type: 'response.function_call_arguments.done', call_id: 'call_v1', name: 'start_thread', arguments: JSON.stringify({ title: 'Build the running app', brief: 'Answer PROBE-DONE.', kind: 'code' }) }, { type: 'response.done', response: { status: 'completed' } });
      await until('the spoken message', () => has('user/message', 'track my running'));
      await until('the answer', () => has('assistant/message', 'I started it.'));
      const view = await api(page, `/api/project-threads/project?projectId=${project.id}`);
      assert.deepEqual(view.threads.map((x) => x.title), ['Build the running app']);
      const output = voice.got.find((e) => e.item?.type === 'function_call_output').item;
      assert.equal(output.call_id, 'call_v1');
      assert.match(output.output, new RegExp(view.threads[0].id));
    });

    await t.test('the report of the thread is told aloud', async () => {
      await until('the announcement', () => has('assistant/message', 'The probe is done.'));
      assert((await fixture({ action: 'calls' })).calls.every((c) => !c.tools.includes('start_thread')), 'the chat model never answered while they talked');
      await page.getByText('The probe is done.').waitFor();
      if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: join(shots, 'talk-chat.png') }); await page.setViewportSize({ width: 390, height: 780 }); await page.waitForTimeout(700); await page.screenshot({ path: join(shots, 'talk-phone.png') }); await page.setViewportSize({ width: 1280, height: 820 }); }
    });

    await t.test('the + of the bar chooses the voice, at once and for the next conversation', async () => {
      await bar.getByRole('button', { name: 'choose the voice' }).click();
      const menu = page.locator('[data-testid="vpt-talk-menu"]');
      await menu.getByRole('menuitemradio', { name: 'Ada', checked: true }).waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'talk-voices.png') });
      await menu.getByRole('menuitemradio', { name: 'Blaise' }).click();
      await menu.waitFor({ state: 'detached' });
      await until('the new voice', () => voice.got.some((e) => e.session?.audio?.output?.voice === 'v2'));
      assert.equal((await api(page, '/api/project-threads/talk/voices')).voice, 'v2');
    });

    await t.test('mute sends silence, typing keeps the conversation, a typed message is answered aloud', async () => {
      await bar.getByRole('button', { name: 'Mute', exact: true }).click();
      await bar.getByRole('button', { name: 'Unmute' }).click();
      await bar.getByRole('button', { name: 'Type instead' }).click();
      await bar.waitFor({ state: 'detached' });
      const box = page.locator('[contenteditable="true"]').first();
      await box.click(); await box.pressSequentially('and a typed one'); await page.keyboard.press('Enter');
      await until('the answer to it', () => has('assistant/message', 'I read what you typed.'));
      await page.getByRole('button', { name: 'Back to the voice conversation' }).click();
      await bar.waitFor();
    });

    await t.test('the end gives the box back, and the chat model answers again', async () => {
      await bar.getByRole('button', { name: 'End the conversation' }).click();
      await bar.waitFor({ state: 'detached' });
      await fixture({ action: 'session.prompt', sessionId, text: 'hello again' });
      await until('the chat model', () => has('assistant/message', 'Started the thread.'));
      assert.equal(await page.locator('[data-testid="vpt-talk-pill"]').count(), 0);
    });
  } catch (error) { console.error(host?.diagnostics()); throw error; }
});
