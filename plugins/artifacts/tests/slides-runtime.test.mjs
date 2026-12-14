/**
 * Pinned dsh host: Slides end to end against a scripted model. The model makes two real decks
 * with the slides tool (a 16:9 pitch with cards, big numbers, a chart, a quote and inverted
 * covers; a 4:3 lecture built step by step with transitions), then restyles a slide. The editor
 * shows them in their looks, changes a slide's background, transition and steps, switches the
 * size, downloads PowerPoint and PDF, and presents: transitions, click steps, the notes (N) and
 * the presenter view in its own window. Light and dark. No external model request is made.
 * ARTIFACTS_SHOTS=<dir> saves screenshots.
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
import { allowOnCoreDsh } from '../../projects/tests/core-dsh.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '../..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, '../node_modules'));
const require = createRequire(join(MODULES, '../package.json'));
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/projects', join(ROOT, 'projects')], ['@local/artifacts', join(ROOT, 'artifacts/artifacts')], ['@local/chat', join(ROOT, 'chat')], ['@local/slides-test', join(HERE, 'slides-fixture')]]) {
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
  const env = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: userHome, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES };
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

test('slides in pinned dsh: real decks, the editor, downloads and presenting', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-slides-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/slides-test/act', body);
    const { sessionId } = await fixture({ action: 'session.new', cwd });
    const made = async (title) => until(title, async () => (await fixture({ action: 'calls' })).made[title]);
    const deckOf = async (id) => (await api(page, `/api/artifacts/slides?id=${id}`)).deck;
    const open = async (id) => {
      assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), id), true);
      await page.locator('[data-testid="slides-stage"] .vxs-frame').waitFor({ timeout: 20_000 });
      // With the chat beside it the slide list starts hidden; the person shows it (and it stays).
      if (await page.locator('[data-testid="slides-rail"]').getAttribute('aria-pressed') !== 'true') await page.locator('[data-testid="slides-rail"]').click();
      await page.locator('[data-testid="slides-thumb"]').first().waitFor();
    };
    const thumb = (n) => page.locator('[data-testid="slides-thumb"]').nth(n - 1);

    let pitch, lecture;
    await t.test('the model makes a 16:9 pitch and a 4:3 lecture with the slides tool; the checks find nothing', async () => {
      await fixture({ action: 'session.prompt', sessionId, text: 'DECK pitch' });
      pitch = await made('Solar co-op: year one');
      await fixture({ action: 'session.prompt', sessionId, text: 'DECK lecture' });
      lecture = await made('How tides work');
      const { calls } = await fixture({ action: 'calls' });
      assert.match(calls[0].slidesDescription, /load the skill artifact-slides/);
      assert.match(calls[0].slidesDescription, /PowerPoint/);
      const results = calls.filter((c) => c.last === 'tool').map((c) => JSON.parse(c.lastText));
      assert.equal(results.length, 2);
      for (const r of results) assert.deepEqual(r.checks, [], 'a well made deck has nothing to fix');
      const p = await deckOf(pitch);
      assert.deepEqual(p.slides.map((s) => s.layout), ['title', 'cards', 'stats', 'chart', 'quote', 'title_body', 'section']);
      assert.deepEqual(p.slides.map((s) => s.bg ?? ''), ['invert', '', '', '', 'accent', '', 'invert']);
      assert.equal(p.size, undefined);
      const l = await deckOf(lecture);
      assert.equal(l.size, '4:3');
      assert.deepEqual(l.slides.map((s) => [s.transition ?? '', Boolean(s.build)]), [['', false], ['push', true], ['', true], ['fade', false], ['', false]]);
      assert.ok(l.slides.every((s) => s.elements.every((e) => e.x + e.w <= 1200)), 'a 4:3 deck stays inside 1200');
    });

    await t.test('web: the pitch in the editor, every slide in its look', async () => {
      await open(pitch);
      assert.equal(await page.locator('[data-testid="slides-thumb"]').count(), 7);
      const stage = page.locator('[data-testid="slides-stage"] .vxs-slide');
      // The cover is inverted: the paper theme's ink as the background.
      assert.equal(await stage.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(29, 27, 24)');
      await shot(page, 'light-editor-cover');
      await thumb(2).click();
      await until('cards', async () => (await stage.locator('[data-kind="shape"]').count()) === 3);
      await shot(page, 'light-editor-cards');
      await thumb(3).click();
      const stat = stage.locator('.vxs-el', { hasText: '1.4 GWh' });
      await stat.waitFor();
      const look = await stat.evaluate((el) => ({ color: getComputedStyle(el).color, size: parseFloat(getComputedStyle(el).fontSize), lines: Math.round(el.firstChild.offsetHeight / (parseFloat(getComputedStyle(el).fontSize) * 1.05)) }));
      assert.equal(look.color, 'rgb(180, 68, 44)', 'big numbers take the accent');
      assert.equal(look.lines, 1, 'a big number fits on one line');
      await shot(page, 'light-editor-stats');
      await thumb(4).click();
      await stage.locator('svg text', { hasText: 'Output per quarter' }).waitFor({ timeout: 20_000 });
      assert.ok(await stage.locator('svg text', { hasText: 'Forecast' }).count(), 'a legend for two series');
      await shot(page, 'light-editor-chart');
      await thumb(5).click();
      assert.equal(await stage.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(180, 68, 44)', 'the quote slide on the accent');
      await shot(page, 'light-editor-quote');
    });

    await t.test('web: the slide toolbar sets the background, the transition and the steps', async () => {
      await thumb(6).click();
      const stage = page.locator('[data-testid="slides-stage"] .vxs-slide');
      await page.locator('[data-testid="slides-bg"]').selectOption('muted');
      await page.locator('[data-testid="slides-transition"]').selectOption('fade');
      await page.locator('[data-testid="slides-build"]').click();
      assert.equal(await page.locator('[data-testid="slides-build"]').getAttribute('aria-pressed'), 'true');
      const slide6 = await until('saved', async () => { const d = await deckOf(pitch); const s = d.slides[5]; return s.bg === 'muted' && s.transition === 'fade' && s.build ? s : null; });
      assert.ok(slide6);
      assert.notEqual(await stage.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(246, 243, 238)', 'muted is not the page');
      await shot(page, 'light-editor-slide-tools');
      await page.locator('[data-testid="slides-bg"]').selectOption('default');
      await until('cleared', async () => (await deckOf(pitch)).slides[5].bg === undefined);
    });

    await t.test('web: the model restyles a slide and the open editor shows it', async () => {
      const id = (await deckOf(pitch)).slides[1].id;
      await fixture({ action: 'session.prompt', sessionId, text: 'RESTYLE ' + id });
      await until('the edit', async () => { const s = (await deckOf(pitch)).slides[1]; return s.build && s.transition === 'push'; });
      await thumb(2).click();
      await until('the editor follows', async () => (await page.locator('[data-testid="slides-build"]').getAttribute('aria-pressed')) === 'true');
      assert.equal(await page.locator('[data-testid="slides-transition"]').inputValue(), 'push');
    });

    await t.test('web: the theme menu changes the theme and the slide size', async () => {
      await page.locator('[data-testid="slides-theme"]').click();
      await page.locator('[data-testid="slides-size-4x3"]').waitFor();
      await shot(page, 'light-theme-menu');
      await page.locator('[data-testid="slides-size-4x3"]').click();
      const d = await until('4:3', async () => { const x = await deckOf(pitch); return x.size === '4:3' ? x : null; });
      assert.ok(d.slides.every((s) => s.elements.every((e) => e.x + e.w <= 1200)));
      const frame = page.locator('[data-testid="slides-stage"] .vxs-frame');
      const box = await frame.boundingBox();
      assert.ok(Math.abs(box.width / box.height - 4 / 3) < 0.02, 'the stage is 4:3');
      await shot(page, 'light-editor-4x3');
      await page.locator('[data-testid="slides-theme"]').click();
      await page.locator('[data-testid="slides-size-16x9"]').click();
      await until('16:9 again', async () => (await deckOf(pitch)).size === undefined);
      await page.locator('[data-testid="slides-theme"]').click();
      await page.locator('[data-testid="slides-theme-slate"]').click();
      await until('slate', async () => (await deckOf(pitch)).theme.name === 'slate');
      await thumb(1).click();
      await shot(page, 'light-editor-slate');
      await page.locator('[data-testid="slides-theme"]').click();
      await page.locator('[data-testid="slides-theme-paper"]').click();
      await until('paper', async () => (await deckOf(pitch)).theme.name === 'paper');
    });

    await t.test('web: Download gives a PowerPoint file and a PDF', async () => {
      await page.locator('[data-testid="slides-download"]').click();
      await shot(page, 'light-download-menu');
      const [pptx] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="slides-download-pptx"]').click()]);
      assert.equal(pptx.suggestedFilename(), 'Solar co-op year one.pptx');
      const pbytes = await readFile(await pptx.path());
      assert.equal(pbytes.subarray(0, 2).toString(), 'PK');
      await page.locator('[data-testid="slides-download"]').click();
      const [pdf] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="slides-download-pdf"]').click()]);
      assert.equal(pdf.suggestedFilename(), 'Solar co-op year one.pdf');
      const bytes = await readFile(await pdf.path());
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert.equal((bytes.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length, 7);
      if (shots) { await writeFile(join(shots, 'pitch.pptx'), pbytes); await writeFile(join(shots, 'pitch.pdf'), bytes); }
    });

    await t.test('web: Present shows the lecture full screen, step by step, with transitions and notes', async () => {
      await page.keyboard.press('Escape');
      await open(lecture);
      const frame = page.locator('[data-testid="slides-stage"] .vxs-frame');
      const box = await frame.boundingBox();
      assert.ok(Math.abs(box.width / box.height - 4 / 3) < 0.02, 'the lecture is 4:3');
      await shot(page, 'light-editor-lecture');
      await page.locator('[data-testid="slides-present-btn"]').click();
      const show = page.locator('[data-testid="slides-present"]');
      await show.waitFor();
      const at = async () => [Number(await show.getAttribute('data-slide')), Number(await show.getAttribute('data-step'))];
      assert.deepEqual(await at(), [1, 0]);
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await at(), [2, 0]);
      // Slide 2 is pushed in, its three bullets hidden until clicked.
      assert.match(await show.locator('[data-testid="slides-present-slide"]').getAttribute('class'), /vxs-t-push/);
      const hidden = () => show.locator('li.hid').count();
      assert.equal(await hidden(), 3);
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await at(), [2, 1]);
      assert.equal(await hidden(), 2);
      await page.waitForTimeout(700);
      await page.keyboard.press('n');
      await show.locator('[data-testid="slides-present-notes"]').waitFor();
      assert.match(await show.locator('[data-testid="slides-present-notes"]').innerText(), /Draw the Earth and Moon/);
      await shot(page, 'light-present-step-notes');
      await page.keyboard.press('n');
      await show.click();
      await show.click();
      assert.deepEqual(await at(), [2, 3]);
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await at(), [3, 0]);
      assert.equal(await show.locator('.vxs-el.hid').count(), 6, 'two cards: shape, heading and text hidden together');
      await page.keyboard.press('ArrowRight');
      assert.equal(await show.locator('.vxs-el.hid').count(), 3);
      await page.waitForTimeout(500);
      await shot(page, 'light-present-cards-step');
      // Back: the step before, then the slide before with all of its steps shown.
      await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
      assert.deepEqual(await at(), [2, 3]);
      assert.equal(await hidden(), 0);
      await page.keyboard.press('End');
      assert.deepEqual(await at(), [5, 0]);
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await at(), [5, 0], 'the last slide stays');
      await page.keyboard.press('Escape');
      await show.waitFor({ state: 'detached' });
    });

    await t.test('web: the presenter view opens in its own window with the notes, the next step and the time', async () => {
      await thumb(2).click();
      await page.locator('[data-testid="slides-present-more"]').click();
      const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-testid="slides-presenter-btn"]').click()]);
      await popup.setViewportSize({ width: 1120, height: 720 });
      const console_ = popup.locator('[data-testid="slides-presenter"]');
      await console_.waitFor({ timeout: 20_000 });
      assert.match(await popup.locator('[data-testid="slides-presenter-at"]').innerText(), /Slide 2 of 5 \u00b7 step 0 of 3/);
      assert.match(await popup.locator('[data-testid="slides-presenter-notes"]').innerText(), /Draw the Earth and Moon/);
      assert.match(await console_.innerText(), /Next step/i);
      await popup.locator('[data-testid="slides-presenter-next"]').click();
      await until('the show follows', async () => (await page.locator('[data-testid="slides-present"]').getAttribute('data-step')) === '1');
      // Keys in the presenter window move the show too.
      await popup.keyboard.press('ArrowRight');
      await until('step 2', async () => /step 2 of 3/.test(await popup.locator('[data-testid="slides-presenter-at"]').innerText()));
      await until('the clock runs', async () => /00:00:0[1-9]/.test(await popup.locator('[data-testid="slides-presenter-clock"]').innerText()), 60);
      if (shots) await popup.screenshot({ path: join(shots, 'light-presenter-view.png') });
      await shot(page, 'light-present-audience');
      await popup.getByRole('button', { name: 'End show' }).click();
      await page.locator('[data-testid="slides-present"]').waitFor({ state: 'detached' });
      await until('the window closed', async () => popup.isClosed());
    });

    await t.test('web: the Artifacts page shows both decks in their shapes', async () => {
      await page.keyboard.press('Escape');
      await page.getByText('Artifacts', { exact: true }).first().click();
      const items = page.locator('[data-testid="artifact-item"]');
      await until('two decks', async () => (await items.count()) >= 2);
      const card = items.filter({ hasText: 'How tides work' }).locator('.vxs-card');
      const b = await card.boundingBox();
      assert.ok(Math.abs(b.width / b.height - 4 / 3) < 0.05, 'the lecture card is 4:3');
      await shot(page, 'light-artifacts-page');
    });

    await t.test('web: dark mode', async () => {
      const dark = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      const p2 = await dark.newPage();
      p2.on('pageerror', (e) => errors.push(e.message));
      await p2.goto(host.url, { waitUntil: 'networkidle' });
      assert.equal(await p2.evaluate((id) => window.__vxOpenArtifact({ id }), pitch), true);
      await p2.locator('[data-testid="slides-stage"] .vxs-frame').waitFor({ timeout: 20_000 });
      if (await p2.locator('[data-testid="slides-rail"]').getAttribute('aria-pressed') !== 'true') await p2.locator('[data-testid="slides-rail"]').click();
      await p2.locator('[data-testid="slides-thumb"]').first().waitFor();
      if (shots) await p2.screenshot({ path: join(shots, 'dark-editor-cover.png') });
      await p2.locator('[data-testid="slides-thumb"]').nth(1).click();
      if (shots) await p2.screenshot({ path: join(shots, 'dark-editor-cards.png') });
      await p2.locator('[data-testid="slides-download"]').click();
      if (shots) await p2.screenshot({ path: join(shots, 'dark-download-menu.png') });
      await p2.keyboard.press('Escape');
      assert.equal(await p2.evaluate((id) => window.__vxOpenArtifact({ id }), lecture), true);
      await p2.locator('[data-testid="slides-thumb"]').nth(2).click();
      if (shots) await p2.screenshot({ path: join(shots, 'dark-editor-lecture.png') });
      await p2.locator('[data-testid="slides-present-more"]').click();
      const [popup] = await Promise.all([p2.waitForEvent('popup'), p2.locator('[data-testid="slides-presenter-btn"]').click()]);
      await popup.setViewportSize({ width: 1120, height: 720 });
      await popup.locator('[data-testid="slides-presenter"]').waitFor({ timeout: 20_000 });
      await popup.keyboard.press('ArrowRight');
      await p2.waitForTimeout(600);
      if (shots) { await popup.screenshot({ path: join(shots, 'dark-presenter-view.png') }); await p2.screenshot({ path: join(shots, 'dark-present-audience.png') }); }
      await popup.keyboard.press('Escape');
      await p2.locator('[data-testid="slides-present"]').waitFor({ state: 'detached' });
      await p2.setViewportSize({ width: 390, height: 844 });
      await p2.waitForTimeout(400);
      if (shots) await p2.screenshot({ path: join(shots, 'dark-phone-editor.png') });
      await dark.close();
    });

    assert.deepEqual(errors, [], 'no page errors');
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
