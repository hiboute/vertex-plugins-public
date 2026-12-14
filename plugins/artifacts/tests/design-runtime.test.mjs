/**
 * Pinned dsh host, Design and design systems in a real browser: a design with drawn artboards and
 * live HTML artboards (a responsive page, a prototype with working controls, tweaks and a picture
 * slot) opens in the editor; Play shows an artboard on its own and follows a prototype link; the
 * print page lays every artboard out as a PDF page; a design system opens on its cover with the
 * contrast check. No external model request is made. ARTIFACTS_SHOTS=<dir> saves screenshots
 * (light and dark).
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
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { text }; }
    return { status: response.status, data };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data).slice(0, 2000)}`);
  return result.data;
}
const until = async (what, fn, tries = 200) => {
  if (process.env.DESIGN_STEPS) console.log('until', what);
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await delay(150); }
  throw new Error(`Timed out waiting for ${what}.`);
};

/** A poster drawn with layers (a drawn artboard). */
const POSTER = {name: 'Poster', preset: 'a4', fill: '#f4efe6', layers: [
  {kind: 'rect', name: 'Band', x: 0, y: 0, w: 794, h: 380, fill: '#1d3b2f'},
  {kind: 'text', name: 'Title', x: 64, y: 96, w: 660, h: 180, text: 'Night market\nby the river', font: {family: 'serif', size: 72, weight: 700, color: '#f4efe6', lineHeight: 1.05}},
  {kind: 'text', name: 'When', x: 64, y: 440, w: 660, h: 120, text: 'Saturday 14 June, 6 pm to midnight\nQuai des Tanneurs', font: {size: 28, weight: 500, color: '#1d3b2f', lineHeight: 1.4}},
  {kind: 'ellipse', name: 'Sun', x: 560, y: 760, w: 240, h: 240, fill: '#d9772b'},
]};

/** A landing page (a live, responsive artboard) with tweaks, a picture slot and a prototype link. */
const LANDING = {name: 'Landing', w: 1280, h: 900, responsive: true, props: [
  {key: 'accent', label: 'Accent', type: 'color', value: '#1d6b4f'},
  {key: 'layout', label: 'Hero layout', type: 'select', options: ['split', 'stacked'], value: 'split'},
  {key: 'headline', label: 'Headline', type: 'text', value: 'Fresh bread before seven'},
  {key: 'gap', label: 'Gap', type: 'number', min: 8, max: 64, unit: 'px', value: 32}],
  html: `<main class="page"><header class="top"><b>Fournil</b><nav aria-label="Main"><a href="#">Bakes</a><a href="#">Visit</a></nav></header>
<section class="hero"><div class="copy"><h1 data-prop="headline">Fresh bread before seven</h1><p>Sourdough, rye and morning buns from a wood oven on Rue Oberkampf.</p>
<a class="cta" href="#artboard-Sign up">Reserve a loaf</a></div><div class="photo" data-picture-slot="hero">Bakery photo</div></section></main>
<style>body{margin:0;font-family:var(--ds-font-body,system-ui,sans-serif);color:var(--ds-text,#1f1f1f);background:var(--ds-background,#fff)}
.page{max-width:1120px;margin:0 auto;padding:0 clamp(16px,4vw,48px)}.top{display:flex;justify-content:space-between;align-items:center;padding:24px 0}.top nav{display:flex;gap:20px}.top a{color:inherit}
.hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:var(--gap);align-items:center;padding:48px 0}
html[data-layout=stacked] .hero{grid-template-columns:1fr}
h1{margin:0 0 16px;font:700 clamp(40px,5vw,64px)/1.05 var(--ds-font-heading,system-ui);text-wrap:balance}.copy p{font-size:19px;line-height:1.55;margin:0 0 24px}
.cta{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border-radius:var(--ds-radius,8px);background:var(--accent);color:#fff;text-decoration:none;font-weight:600}
.photo{aspect-ratio:4/3;border-radius:12px;background-color:#e9e2d6;display:grid;place-items:center;color:#6b6257}</style>`};
const SIGNUP = {name: 'Sign up', w: 390, h: 844, html: `<main style="box-sizing:border-box;width:390px;height:844px;padding:24px;display:flex;flex-direction:column;gap:16px;font-family:system-ui">
<h1 style="margin:48px 0 0;font-size:32px">Reserve a loaf</h1><label for="n">Name</label><input id="n" style="min-height:44px">
<button type="button" style="min-height:48px">Reserve</button><a id="back" href="#artboard-Landing">Back to the page</a></main>`};
/** A 2 x 2 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');

test('design and design systems in pinned dsh', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-design-'));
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(host.url, { waitUntil: 'networkidle' });
    // The host's preview notice, once.
    const notice = page.getByRole('button', { name: 'Continue' });
    await notice.first().waitFor({ timeout: 8000 }).then(() => notice.first().click()).catch(() => {});

    let designId;
    await t.test('a drawn design opens in the editor', async () => {
      const made = await api(page, '/api/artifacts/design/create', { title: 'Market', frames: [POSTER] });
      designId = made.artifact.id;
      assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), designId), true);
      await page.locator('[data-testid="design-editor"]').first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(800);
      await shot(page, 'design-editor-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(400);
      await shot(page, 'design-editor-dark');
      await page.emulateMedia({ colorScheme: 'light' });
    });

    let liveId;
    await t.test('live artboards: tweaks, a picture slot, a prototype link, code, the design system', async () => {
      await page.keyboard.press('Escape');
      const made = await api(page, '/api/artifacts/design/create', { title: 'Fournil', frames: [LANDING, SIGNUP, POSTER] });
      liveId = made.artifact.id;
      const landing = made.design.frames.find((f) => f.name === 'Landing');
      assert.equal(landing.responsive, true);
      assert.equal(landing.props.length, 4);
      await api(page, '/api/artifacts/meta', { id: liveId, designSystem: 'builtin-editorial' });
      assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), liveId), true);
      const editor = page.locator('[data-testid="design-editor"]').first();
      await editor.waitFor({ timeout: 20_000 });
      await until('two live frames', async () => (await page.locator('[data-testid="design-live-frame"]').count()) === 2);
      const live = page.frameLocator('[data-testid="design-live-frame"][data-frame-live="' + landing.id + '"]');
      await live.locator('h1').waitFor({ timeout: 20_000 });
      // The design system and the tweaks reach the page.
      const look = await live.locator('.cta').evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, ds: getComputedStyle(document.documentElement).getPropertyValue('--ds-accent').trim(), token: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), layout: document.documentElement.dataset.layout }));
      assert.equal(look.bg, 'rgb(29, 107, 79)');
      assert.equal(look.ds, '#c2410c', 'the design system is in the artboard');
      assert.equal(look.layout, 'split');
      // The canvas at the page's size, beside no chat: the frame selected, its Interact and Play chip.
      await page.locator('[data-testid="artifact-fullscreen"]').click();
      const row = page.locator('[aria-label="Layers"] .vds-row.fr', { hasText: 'Landing' });
      await row.click();
      await row.locator('button[title="Zoom to frame"]').click();
      await page.locator('[data-testid="design-interact"]').waitFor();
      await page.getByText('Unable to create default workspace').waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(600);
      await shot(page, 'live-canvas-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(400);
      await shot(page, 'live-canvas-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      // Select the page (its frame lets the pointer through to the canvas) and change a tweak.
      await page.locator('[data-testid="design-zoom"]').click();
      await page.locator('[data-testid="design-zoom-fit"]').click();
      const box = await page.locator('[data-testid="design-live-frame"][data-frame-live="' + landing.id + '"]').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const inspector = page.locator('[data-testid="design-live-inspector"]');
      await inspector.waitFor({ timeout: 10_000 });
      assert.equal(await inspector.locator('[data-testid="design-prop"]').count(), 4);
      await inspector.locator('#vds-p-accent').fill('#8a2be2');
      await inspector.locator('#vds-p-layout').selectOption('stacked');
      await until('the tweak in the artboard', async () => (await live.locator('.cta').evaluate((el) => getComputedStyle(el).backgroundColor)) === 'rgb(138, 43, 226)');
      assert.equal(await live.locator('html').getAttribute('data-layout'), 'stacked');
      await until('the tweaks saved', async () => { const d = await api(page, '/api/artifacts/design?id=' + liveId); const f = d.design.frames.find((x) => x.name === 'Landing'); return f.props.find((p) => p.key === 'accent').value === '#8a2be2' && f.props.find((p) => p.key === 'layout').value === 'stacked'; });
      // A picture in the slot.
      await inspector.locator('[data-testid="design-slot"]').getByRole('button', { name: 'Choose' }).click();
      await page.locator('[data-testid="design-picture-input"]').setInputFiles({ name: 'bakery.png', mimeType: 'image/png', buffer: PNG });
      await until('the picture in the slot', async () => (await live.locator('[data-picture-slot="hero"]').getAttribute('data-vx-filled')) !== null);
      await until('the picture saved', async () => { const d = await api(page, '/api/artifacts/design?id=' + liveId); return /^data:image\/png;base64,/.test(d.design.frames.find((x) => x.name === 'Landing').pictures?.hero ?? ''); });
      await shot(page, 'live-inspector-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(400);
      await shot(page, 'live-inspector-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      // Interact: the link in the page goes to the Sign up artboard.
      await page.locator('[data-testid="design-interact"]').click();
      // While the person interacts, the artboard takes the pointer; the canvas is far out, so the click
      // is sent to the link itself (a page click on a scaled frame lands by its unscaled box).
      await until('the artboard takes the pointer', async () => (await page.locator('[data-testid="design-live-frame"][data-frame-live="' + landing.id + '"]').evaluate((el) => getComputedStyle(el).pointerEvents)) === 'auto');
      await live.locator('.cta').dispatchEvent('click');
      await until('Sign up selected', async () => (await inspector.locator('input[aria-label="Frame name"]').inputValue({ timeout: 1000 }).catch(() => '')) === 'Sign up');
      // Code: the person edits the HTML.
      await inspector.locator('[data-testid="design-code"]').click();
      const dialog = page.locator('[data-testid="design-code-dialog"]');
      await dialog.waitFor();
      const text = await dialog.locator('textarea').inputValue();
      await dialog.locator('textarea').fill(text.replace('Reserve a loaf</h1>', 'Book a loaf</h1>'));
      await dialog.locator('[data-testid="design-code-save"]').click();
      await until('the code saved', async () => { const d = await api(page, '/api/artifacts/design?id=' + liveId); return d.design.frames.find((x) => x.name === 'Sign up').html.includes('Book a loaf</h1>'); });
      const signup = made.design.frames.find((f) => f.name === 'Sign up');
      await page.frameLocator('[data-testid="design-live-frame"][data-frame-live="' + signup.id + '"]').locator('h1', { hasText: 'Book a loaf' }).waitFor({ timeout: 10_000 });
    });

    await t.test('Play shows an artboard on its own at phone width and follows links', async () => {
      await page.locator('[data-testid="design-play-top"]').click();
      const play = page.locator('[data-testid="design-play"]');
      await play.waitFor();
      assert.equal(await play.locator('[data-testid="design-play-name"]').innerText(), 'Sign up');
      await play.getByRole('button', { name: 'Previous artboard' }).click();
      assert.equal(await play.locator('[data-testid="design-play-name"]').innerText(), 'Landing');
      await play.locator('[data-testid="design-play-width-phone"]').click();
      const frame = play.locator('[data-testid="design-play-frame-live"]');
      await until('phone width', async () => Math.round((await frame.boundingBox())?.width ?? 0) === 390);
      const inside = page.frameLocator('[data-testid="design-play-frame-live"]');
      await inside.locator('h1').waitFor();
      await page.waitForTimeout(400);
      await shot(page, 'play-phone-light');
      await inside.locator('.cta').click();
      await until('the link followed', async () => (await play.locator('[data-testid="design-play-name"]').innerText()) === 'Sign up');
      await play.locator('[data-testid="design-play-width-desktop"]').count().then((n) => assert.equal(n, 0, 'a fixed artboard has no widths'));
      await shot(page, 'play-fixed-light');
      await play.locator('[data-testid="design-play-close"]').click();
      await play.waitFor({ state: 'detached' });
    });

    await t.test('the print page has one sheet per artboard, and saves as a PDF of that many pages', async () => {
      const printer = await context.newPage();
      await printer.goto(new URL('/api/artifacts/design/print?auto=0&id=' + liveId, host.url).href, { waitUntil: 'networkidle' });
      assert.equal(await printer.locator('section.sheet').count(), 3);
      await printer.frameLocator('section.sheet iframe').first().locator('h1').waitFor({ timeout: 10_000 });
      if (shots) await printer.screenshot({ path: join(shots, 'print-light.png') });
      const pdf = await printer.pdf({ preferCSSPageSize: true, printBackground: true });
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      assert.equal(pages, 3);
      if (shots) await writeFile(join(shots, 'print.pdf'), pdf);
      await printer.close();
    });

    await t.test('a design system opens in its viewer', async () => {
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => { window.__vxOpenDesignSystem('builtin-editorial'); return true; }), true);
      await page.locator('[data-testid="design-system-viewer"]').waitFor({ timeout: 20_000 });
      const viewer = page.locator('[data-testid="design-system-viewer"]');
      // Without a Cover component, the cover is made from the tokens.
      const cover = viewer.locator('[data-testid="design-system-cover"]');
      await cover.waitFor();
      assert.equal(await cover.getAttribute('data-auto'), '');
      assert.match(await cover.innerText(), /Editorial/);
      await page.waitForTimeout(500);
      await shot(page, 'design-system-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(400);
      await shot(page, 'design-system-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      // Colours: every text colour on its backgrounds, per theme.
      await viewer.locator('nav[aria-label="Sections"] button', { hasText: 'Colors' }).click();
      const contrast = viewer.locator('[data-testid="design-system-contrast"]');
      await contrast.waitFor();
      assert.ok(await contrast.locator('tr[data-ok="yes"]').count() >= 4);
      assert.equal(await contrast.locator('tr[data-ok="no"]').count(), 0);
      await contrast.scrollIntoViewIfNeeded();
      await shot(page, 'design-system-contrast-light');
      await viewer.getByRole('button', { name: 'Dark', exact: true }).click();
      await until('the dark theme pairs', async () => (await contrast.locator('.vxdsy-aa').first().evaluate((el) => getComputedStyle(el).backgroundColor)) === 'rgb(26, 24, 22)');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(300);
      await shot(page, 'design-system-contrast-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      // A system of the person's own: its Cover component is the cover; a weak muted text is flagged.
      const made = (await api(page, '/api/artifacts/design-systems', { action: 'create', name: 'Fournil brand' })).system;
      await api(page, '/api/artifacts/design-systems', { action: 'tokens', id: made.id, tokens: JSON.stringify({ name: 'Fournil brand', color: { tokens: [
        { name: 'background', value: '#fbf8f3', usage: 'Page' }, { name: 'text', value: '#1b1b1b', usage: 'Body text' }, { name: 'text-muted', value: '#b5ada3', usage: 'Captions' }] } }) });
      await api(page, '/api/artifacts/design-systems', { action: 'write', id: made.id, path: 'components/Cover/preview.html', content: '<!DOCTYPE html><html><body style="margin:0;height:100vh;display:grid;place-items:center;background:#1d6b4f;color:#fbf8f3;font:600 48px Georgia,serif"><h1 id="name">Fournil brand</h1></body></html>' });
      await page.evaluate((id) => window.__vxOpenDesignSystem(id), made.id);
      await until('the cover component', async () => (await viewer.locator('[data-testid="design-system-cover"] iframe').count()) === 1);
      assert.equal(await page.frameLocator('[data-testid="design-system-cover"] iframe').locator('#name').innerText(), 'Fournil brand');
      assert.equal(await viewer.locator('nav[aria-label="Sections"] button', { hasText: 'Components' }).locator('em').count(), 0, 'the cover is not listed as a component');
      await shot(page, 'design-system-cover-light');
      await viewer.locator('nav[aria-label="Sections"] button', { hasText: 'Colors' }).click();
      await until('the weak pair flagged', async () => (await viewer.locator('[data-testid="design-system-contrast"] tr[data-ok="no"]').count()) === 1);
      assert.match(await viewer.locator('[data-testid="design-system-contrast"] tr[data-ok="no"]').innerText(), /text-muted[\s\S]*background[\s\S]*Under 4.5:1/);
    });
    assert.deepEqual(errors, []);
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
