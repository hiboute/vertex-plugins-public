/**
 * Pinned dsh host: a deck drawn by an uploaded design system, end to end against a scripted model.
 * A design system is imported as a zip (its own font, logo, background and CSS), a Markdown deck is
 * put in it (design_system use says to write HTML), the model reads the kit (canvas, components,
 * pictures) and builds HTML slides (set_frame, insert_slide, set_css). The editor draws them with
 * the system's CSS and font, measures what overflows (the agent's checks), edits text in place,
 * presents, and downloads PowerPoint (editable text boxes, shapes and pictures where the browser drew
 * them) and PDF (the slides as drawn); the shared page inlines the
 * system's files. SLIDES_DS_ZIP and SLIDES_DS_DECK (JSON {frame, css, slides}) run it on another
 * system. ARTIFACTS_SHOTS=<dir> saves screenshots. No external model request is made.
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
import { readZip, writeZip } from '../artifacts/zip.js';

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
    const text = await response.text();
    try { return { status: response.status, data: JSON.parse(text) }; } catch { return { status: response.status, data: text.slice(0, 300) }; }
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
}
const until = async (what, fn, tries = 200) => {
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await delay(150); }
  throw new Error(`Timed out waiting for ${what}.`);
};

/** "Harbour": a small design system in the Claude Design layout, with its own font, logo and ground. */
async function harbourZip() {
  const font = await readFile(join(dirname(require.resolve('@deepseek-ai/dsh-client-ui-theme/package.json')), 'lib/styles/montserrat-regular.woff2'))
    .catch(() => readFile(join(dirname(require.resolve('@deepseek-ai/dsh-client-ui-theme/package.json')), 'src/styles/montserrat-regular.woff2')));
  const tokens = {
    name: 'Harbour', version: '1.0.0',
    color: { themes: [{ id: 'dark', name: 'Dark' }], tokens: [['bg', '#0b1a2b'], ['ink', '#f4f1ea'], ['accent', '#f2a33a'], ['muted', '#9fb0c3'], ['panel', '#13263d']].map(([name, v]) => ({ name, value: { dark: v } })) },
    type: { fonts: [{ family: 'Fixture Grotesk', file: 'fonts/FixtureGrotesk.woff2', weight: '400', style: 'normal' }], families: { sans: '"Fixture Grotesk", sans-serif' }, groups: [] },
    size: { tokens: [{ name: 'stage-width', value: '1280px' }, { name: 'stage-height', value: '720px' }] },
  };
  const bundle = [
    '.ground{position:relative;width:1280px;height:720px;overflow:hidden;color:var(--ink);font-family:"Fixture Grotesk",sans-serif;background:var(--bg) url("../assets/Backgrounds/tide.svg") center/cover no-repeat}',
    '.slide{position:absolute;inset:0;box-sizing:border-box;padding:64px 72px 96px;display:flex;flex-direction:column;opacity:0;visibility:hidden}.slide.active{opacity:1;visibility:visible}',
    '.eyebrow{font-size:13px;letter-spacing:.3em;text-transform:uppercase;color:var(--accent);margin:0 0 14px}',
    '.title{font-size:44px;font-weight:400;letter-spacing:.02em;text-transform:uppercase;margin:0 0 26px}',
    '.s-title{justify-content:center}.s-title .display{font-size:76px;font-weight:400;line-height:1.02;text-transform:uppercase;margin:0}',
    '.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}.card{background:var(--panel);border-top:3px solid var(--accent);border-radius:6px;padding:20px 22px}.card h3{margin:0 0 8px;font-size:20px;font-weight:600}.card p{margin:0;font-size:15px;line-height:1.5;color:var(--muted)}',
    '.box{height:64px;overflow:hidden;font-size:22px;line-height:32px}',
    '.foot{position:absolute;left:0;right:0;bottom:0;height:52px;display:flex;align-items:center;justify-content:space-between;padding:0 72px;border-top:1px solid rgba(255,255,255,.14);font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}',
    '.grad{font-size:22px;font-weight:600;margin-top:22px;background:linear-gradient(90deg,#f2a33a,#3ad1c4);-webkit-background-clip:text;background-clip:text;color:transparent;align-self:flex-start}',
    '.glow{position:absolute;inset:0;background:radial-gradient(600px 300px at 80% 0%,rgba(242,163,58,.25),transparent 60%);pointer-events:none}',
    '.logo{display:inline-block;width:132px;height:26px;background:url("../assets/Logos/harbour.svg") left center/contain no-repeat}',
  ].join('\n');
  const files = {
    'README.md': '# Harbour\n\nA dark navy ground with an amber accent, for port operations decks. Every slide sits on the tide ground with the Harbour logo in the footer. Titles in capitals; one accent per slide.\n',
    'tokens.json': JSON.stringify(tokens, null, 2),
    'fonts/FixtureGrotesk.woff2': font,
    'components/bundle.css': bundle,
    'components/Slide/README.md': '# Slide\n\nOne slide on the 1280 by 720 stage: eyebrow, title, content.\n\n```html\n<section class="slide"><div class="eyebrow">Section</div><h2 class="title">A title that states the point</h2></section>\n```\n',
    'components/Card/README.md': '# Card\n\nThree cards in a row.\n\n```html\n<div class="cards"><div class="card"><h3>Claim</h3><p>One sentence.</p></div></div>\n```\n',
    'components/Footer/README.md': '# Footer\n\nThe footer with the logo, on every slide.\n\n```html\n<div class="foot"><span class="logo" role="img" aria-label="Harbour"></span><span>Label</span><span>01 / 09</span></div>\n```\n',
    'assets/Logos/harbour.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="132" height="26" viewBox="0 0 132 26"><rect width="26" height="26" rx="6" fill="#f2a33a"/><text x="34" y="19" font-family="sans-serif" font-size="17" fill="#f4f1ea">HARBOUR</text></svg>',
    'assets/Backgrounds/tide.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="#0b1a2b"/><path d="M0 560 C320 500 640 640 1280 520 L1280 720 L0 720Z" fill="#12304d"/><circle cx="1150" cy="90" r="220" fill="#f2a33a" opacity=".08"/></svg>',
  };
  return writeZip(Object.entries(files).map(([name, data]) => ({ name, data })));
}

/** The HTML deck a model writes for Harbour, as the slides tool takes it. */
const HARBOUR = {
  frame: '<div class="ground">{{slide}}<div class="foot"><span class="logo" role="img" aria-label="Harbour"></span><span>Harbour · {{title}}</span><span class="num">{{nn}} / {{count}}</span></div></div>',
  css: '.num{font-variant-numeric:tabular-nums}',
  slides: [
    '<section class="slide s-title"><div class="eyebrow">Q3 review · Draft</div><h1 class="display">Harbour<br>quarterly review</h1><aside>Open on the numbers.</aside></section>',
    '<section class="slide"><div class="eyebrow">Context</div><h2 class="title">Arrivals grew faster than berths</h2><div class="cards"><div class="card"><h3>Volume</h3><p>Ships up a fifth on last year.</p></div><div class="card"><h3>Berths</h3><p>Two new berths, one delayed.</p></div><div class="card"><h3>Waiting</h3><p>Average wait now nine hours.</p></div></div><div class="grad">Three numbers, one constraint.</div><div class="glow"></div><img src="ds:assets/Logos/missing.png" alt="Logo" style="width:80px"></section>',
    '<section class="slide"><div class="eyebrow">Waiting</div><h2 class="title">Where the nine hours go</h2><div class="box">Pilot boarding takes two hours at dawn because one boat covers both channels. Tug crews change shift at the busiest hour. Customs holds every third container for a manual check. Berth planning still runs on a spreadsheet updated twice a day.</div></section>',
    '<section class="slide s-title"><div class="eyebrow">Decision</div><h1 class="display">Decide,<br>then build.</h1></section>',
  ],
};

test('slides in a design system: HTML slides drawn by the system, checks, editing, presenting, downloads', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-slides-ds-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  const own = Boolean(process.env.SLIDES_DS_ZIP);
  const plan = own ? JSON.parse(await readFile(process.env.SLIDES_DS_DECK, 'utf8')) : HARBOUR;
  let host, browser;
  t.after(async () => { if (process.env.SLIDES_DS_LOG && host) console.error(host.diagnostics()); await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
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
    const toolResult = async (from) => until('a tool result', async () => {
      const { calls } = await fixture({ action: 'calls' });
      const r = calls.slice(from).find((c) => c.last === 'tool');
      return r ? JSON.parse(r.lastText) : null;
    });
    const ask = async (text) => { const from = (await fixture({ action: 'calls' })).calls.length; await fixture({ action: 'session.prompt', sessionId, text }); return toolResult(from); };
    const deckOf = async (id) => (await api(page, `/api/artifacts/slides?id=${id}`)).deck;
    const open = async (id) => {
      assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), id), true);
      await page.locator('[data-testid="slides-stage"] .vxs-frame').waitFor({ timeout: 20_000 });
      if (await page.locator('[data-testid="slides-rail"]').getAttribute('aria-pressed') !== 'true') await page.locator('[data-testid="slides-rail"]').click();
      await page.locator('[data-testid="slides-thumb"]').first().waitFor();
    };
    const stageFrame = () => page.frameLocator('[data-testid="slides-stage"] [data-testid="slides-html"] iframe');

    let system, deck;
    await t.test('the design system is imported and a Markdown deck is put in it; the tool says to write HTML', async () => {
      const zip = own ? await readFile(process.env.SLIDES_DS_ZIP) : await harbourZip();
      system = (await api(page, '/api/artifacts/design-systems', { action: 'import', name: own ? '' : 'Harbour', filename: 'system.zip', base64: zip.toString('base64') })).system;
      assert.ok(system.id);
      const made = await ask('DSDECK');
      deck = made.artifact.id;
      await open(deck);
      await shot(page, 'ds-1-markdown-theme');
      const used = await ask(`DSUSE ${deck} ${system.id}`);
      assert.equal(used.meta.designSystem, system.id);
      assert.match(used.next, /HTML/);
      await page.waitForTimeout(3000);
      await shot(page, 'ds-2-before-markdown-in-system');
    });

    let read;
    await t.test('read gives the kit: the canvas, the components with their HTML, the pictures, and what to do next', async () => {
      read = await ask(`DSREAD ${deck}`);
      const kit = read.designSystem.html;
      assert.ok(kit, JSON.stringify(read).slice(0, 400));
      if (!own) {
        assert.deepEqual(read.canvas, { w: 1280, h: 720 });
        assert.ok(kit.components.some((c) => c.name === 'Card' && c.html.some((x) => x.includes('class="cards"'))));
        assert.ok(kit.pictures.some((p) => p.files.includes('ds:assets/Logos/harbour.svg')), JSON.stringify(kit.pictures));
      }
      assert.match(read.next, /HTML/);
      assert.ok(JSON.stringify(kit).length < 16_000);
    });

    await t.test('the model builds HTML slides; the checks name a file the system does not have, and the fix clears it', async () => {
      const old = (await deckOf(deck)).slides.map((s) => s.id);
      await fixture({ action: 'ds.plan', ops: [{ op: 'set_frame', frame: plan.frame }, ...(plan.css ? [{ op: 'set_css', css: plan.css }] : []), { op: 'insert_slide', after: 'end', html: plan.slides.join('\n') }, ...old.map((id) => ({ op: 'delete_slide', slide: id }))] });
      const built = await ask(`DSBUILD ${deck}`);
      assert.ok(!built.error, JSON.stringify(built));
      const d = await deckOf(deck);
      assert.equal(d.slides.length, plan.slides.length);
      assert.ok(d.slides.every((s) => s.html && s.html.startsWith('<section')));
      assert.equal(d.slides[0].notes || '', own ? d.slides[0].notes || '' : 'Open on the numbers.');
      if (!own) {
        assert.ok(built.checks.some((c) => /ds:assets\/Logos\/missing\.png is not a file/.test(c)), JSON.stringify(built.checks));
        await fixture({ action: 'ds.plan', ops: [{ op: 'replace_slide', slide: d.slides[1].id, html: plan.slides[1].replace('missing.png', 'harbour.svg') }] });
        const fixed = await ask(`DSBUILD ${deck}`);
        assert.ok(!fixed.checks.some((c) => /is not a file/.test(c)), JSON.stringify(fixed.checks));
      }
    });

    await t.test('the editor draws the slides with the system: its CSS, its font, its logo, the frame and numbering', async () => {
      await until('HTML slides on the stage', async () => (await page.locator('[data-testid="slides-stage"] [data-testid="slides-html"]').count()) === 1);
      const f = stageFrame();
      await f.locator('section.active').waitFor({ timeout: 20_000 });
      const look = await f.locator('body').evaluate(async (body) => {
        const d = body.ownerDocument;
        await d.fonts.ready;
        const sec = d.querySelector('section');
        const fonts = [...d.fonts].filter((x) => x.status === 'loaded').map((x) => x.family.replace(/"/g, ''));
        const bgs = [...d.querySelectorAll('*')].map((el) => getComputedStyle(el).backgroundImage).filter((b) => b && b !== 'none');
        return { visible: getComputedStyle(sec).visibility, opacity: getComputedStyle(sec).opacity, fonts, bgs, left: /(?:url\(\s*["']?|src=")ds:/.test(d.documentElement.outerHTML), text: d.body.textContent, w: d.documentElement.clientWidth };
      });
      assert.equal(look.visible, 'visible');
      assert.equal(look.opacity, '1');
      assert.ok(look.fonts.length, 'a font of the system is loaded');
      assert.ok(look.bgs.length, 'the system draws backgrounds');
      assert.equal(look.left, false);
      if (!own) {
        assert.ok(look.fonts.includes('Fixture Grotesk'), JSON.stringify(look.fonts));
        assert.ok(look.bgs.some((b) => b.includes('design-systems/file')), JSON.stringify(look.bgs).slice(0, 400));
        assert.equal(look.w, 1280);
        assert.match(look.text, /01 \/ 4/);
        assert.match(look.text, /Harbour · Harbour quarterly review/);
      }
      assert.equal(await page.locator('[data-testid="slides-thumb"] [data-testid="slides-html"]').count(), plan.slides.length);
      assert.ok(await page.locator('[data-testid="slides-html-note"]').isVisible());
      await page.waitForTimeout(800);
      await shot(page, 'ds-3-after-editor');
      for (let i = 2; i <= Math.min(plan.slides.length, 5); i++) {
        await page.locator('[data-testid="slides-thumb"]').nth(i - 1).click();
        await page.waitForTimeout(700);
        await shot(page, 'ds-3-after-editor-' + i);
      }
    });

    if (!own) await t.test('what the editor measured reaches the agent: the text cut off in its box', async () => {
      const again = await until('measured checks', async () => { const r = await ask(`DSREAD ${deck}`); return r.checks.some((c) => /cut off/.test(c)) ? r : null; }, 20);
      assert.ok(again.checks.some((c) => /Slide 3 .*cut off in its box: "Pilot boarding/.test(c)), JSON.stringify(again.checks));
    });

    await t.test('text is edited in place on the slide and saved as its HTML', async () => {
      await page.locator('[data-testid="slides-thumb"]').first().click();
      await page.waitForTimeout(500);
      const target = await stageFrame().locator('section h1, section h2').first();
      await page.locator('[data-testid="slides-stage"] [data-testid="slides-html"]').dblclick();
      await target.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' 2027');
      await page.locator('[data-testid="slides-stage"]').click({ position: { x: 8, y: 8 } });
      const d = await until('the edited slide saved', async () => { const x = await deckOf(deck); return x.slides[0].html.includes('2027') ? x : null; });
      assert.doesNotMatch(d.slides[0].html, /contenteditable|class="[^"]*\bactive\b/);
      assert.match(d.slides[0].html, /^<section class="slide s-title/);
    });

    await t.test('presenting shows the slides as drawn, one at a time', async () => {
      await page.locator('[data-testid="slides-present-btn"]').click();
      const show = page.locator('[data-testid="slides-present"]');
      await show.waitFor();
      await page.waitForTimeout(900);
      await shot(page, 'ds-4-present');
      await page.keyboard.press('ArrowRight');
      await until('slide 2', async () => (await show.getAttribute('data-slide')) === '2');
      assert.equal(await show.locator('[data-testid="slides-html"]').count(), 1);
      await page.keyboard.press('Escape');
      await show.waitFor({ state: 'detached' });
    });

    await t.test('PowerPoint has editable text, shapes and pictures as drawn; PDF the slides as pictures; the apps download the same', async () => {
      const get = async (format) => {
        await page.locator('[data-testid="slides-download"]').click();
        const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), page.locator(`[data-testid="slides-download-${format}"]`).click()]);
        return readFile(await download.path());
      };
      const pptx = await get('pptx');
      if (shots) await writeFile(join(shots, 'ds-5-deck.pptx'), pptx);
      const files = readZip(pptx);
      const slideXml = files.filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name)).sort((a, b) => parseInt(a.name.slice(16), 10) - parseInt(b.name.slice(16), 10)).map((e) => e.data.toString('utf8'));
      assert.equal(slideXml.length, plan.slides.length);
      const texts = slideXml.map((x) => [...x.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(' '));
      // Every slide's words are text in PowerPoint, not a picture of them.
      for (const [i, x] of slideXml.entries()) {
        assert.match(x, /<p:sp><p:nvSpPr><p:cNvPr id="\d+" name="Text"\/><p:cNvSpPr txBox="1"\/>/, 'slide ' + (i + 1) + ' has text boxes');
        assert.doesNotMatch(x, /name="Picture" descr="[^"]*"\/>[\s\S]*<a:ext cx="12192000" cy="6858000"\/><\/a:xfrm><a:prstGeom prst="rect"><a:avLst\/><\/a:prstGeom><\/p:spPr><\/p:pic>$/, 'slide ' + (i + 1) + ' is not one picture on top');
      }
      const words = (html) => (html.replace(/<aside[\s\S]*?<\/aside>/g, '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ' ').match(/[A-Za-z]{4,}/g) ?? []).slice(0, 6);
      for (const [i, html] of plan.slides.entries()) for (const w of words(html)) assert.ok(texts[i].toLowerCase().includes(w.toLowerCase()), 'slide ' + (i + 1) + ' has "' + w + '" as text');
      if (!own) {
        // The system's font, its capitals, colours and the amber eyebrow carried as run properties.
        assert.match(slideXml[0], /<a:latin typeface="Fixture Grotesk"\/>/);
        assert.match(slideXml[0], /cap="all"/);
        assert.match(slideXml[0], /<a:srgbClr val="F2A33A"/);
        assert.match(texts[0], /Harbour quarterly review|Harbour\s+quarterly review/i);
        // The cards are shapes in the panel colour; the ground and logo are pictures.
        assert.match(slideXml[1], /<a:prstGeom prst="roundRect">[\s\S]*?<a:srgbClr val="13263D"/);
        // Gradient text keeps its gradient on the run; a radial glow comes as a picture.
        assert.match(slideXml[1], /<a:rPr[^>]*><a:gradFill[^>]*><a:gsLst><a:gs pos="0"><a:srgbClr val="F2A33A"><\/a:srgbClr><\/a:gs>[\s\S]*?<\/a:rPr><a:t>Three numbers, one constraint\.<\/a:t>/);
        assert.ok((slideXml[1].match(/<p:pic>/g) ?? []).length >= 3, 'ground, glow and logo pictures');
        assert.ok(files.some((e) => /^ppt\/media\/.*\.png$/.test(e.name)), 'the ground and logo are pictures');
        assert.match(texts[0], /01 \/ 4/);
      }
      const pdf = await get('pdf');
      assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
      assert.equal((pdf.toString('latin1').match(/\/DCTDecode/g) ?? []).length, plan.slides.length);
      const fromApp = await page.evaluate(async (id) => { const r = await fetch('/api/artifacts/slides/export?format=pdf&id=' + id); return { ok: r.ok, text: await r.text() }; }, deck);
      assert.ok(fromApp.ok);
      assert.equal((fromApp.text.match(/\/DCTDecode/g) ?? []).length, plan.slides.length);
      const appPptx = await page.evaluate(async (id) => { const r = await fetch('/api/artifacts/slides/export?format=pptx&id=' + id); return { ok: r.ok, size: (await r.arrayBuffer()).byteLength }; }, deck);
      assert.ok(appPptx.ok && appPptx.size > 1000);
    });

    await t.test('the shared page inlines the system: no ds: left, its font and pictures as data', async () => {
      const html = await page.evaluate(async (id) => (await fetch('/api/artifacts/view?id=' + id)).text(), deck);
      assert.doesNotMatch(html, /url\(\s*["']?ds:|src="ds:/);
      assert.match(html, /@font-face[^}]*url\("?data:/);
      if (!own) assert.match(html, /--vx-ds-0:url\("data:image\//);
      const view = await context.newPage();
      await view.setContent(html.replace(/<meta http-equiv[^>]*>/gi, ''), { waitUntil: 'load' });
      await view.waitForTimeout(600);
      if (shots) await view.screenshot({ path: join(shots, 'ds-6-shared-page.png'), fullPage: false });
      const sec = await view.locator('.vx-canvas section').first().evaluate((s) => ({ visible: getComputedStyle(s).visibility, family: getComputedStyle(s).fontFamily }));
      assert.equal(sec.visible, 'visible');
      await view.close();
    });

    assert.deepEqual(errors, []);
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
