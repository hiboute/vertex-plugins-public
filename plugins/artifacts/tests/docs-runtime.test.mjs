/**
 * Pinned dsh host: Docs end to end in a real browser, with a scripted model (docs-fixture).
 * A doc with tabs, a table, a chart and a diagram opens in the editor: the tabs and outline at
 * the left, a new tab named in place, a diagram and a chart edited from their text, "@Vertex"
 * at an empty line answered in the doc, "Edit with Vertex" on a selection, and the downloads
 * (Word, Markdown, the print view). No external model request is made.
 * ARTIFACTS_SHOTS=<dir> saves screenshots (light, dark and phone).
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
import { readZip } from '../artifacts/zip.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(join(HERE, '../..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, '../node_modules'));
const require = createRequire(join(MODULES, '../package.json'));
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/projects', join(ROOT, 'projects')], ['@local/artifacts', join(ROOT, 'artifacts/artifacts')], ['@local/chat', join(ROOT, 'chat')], ['@local/docs-test', join(HERE, 'docs-fixture')]]) {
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
const tabsOf = (doc) => [{ id: 'main', name: doc.tab || 'Tab 1', blocks: doc.blocks }, ...(doc.tabs || [])];

const DOC = [
  '% Kerala trip plan',
  '',
  'Two days in Kerala: Kochi first, then the backwaters by boat.',
  '',
  'We fly back on Sunday night.',
  '',
  '## Route',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[Kochi] --> B{Boat free?}',
  '  B -- yes --> C(Alleppey)',
  '  B -.->|no| D[Kumarakom]',
  '```',
  '',
  '## Budget',
  '',
  '| Item | Cost (INR) | Owner |',
  '| --- | --- | --- |',
  '| Houseboat | 9000 | Ana |',
  '| Train | 1200 | Bo |',
  '',
  '```chart',
  '{"kind":"bar","title":"Spend by day (INR)","labels":["Day 1","Day 2"],"series":[{"name":"Spend","values":[4200,6000]}]}',
  '```',
  '',
  '### Packing',
  '',
  '- [x] Tickets',
  '- [ ] Rain jacket',
  '',
  '',
].join('\n');

test('docs in pinned dsh: tabs and outline, diagrams and charts, @Vertex, Edit with Vertex, downloads', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-docs-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/docs-test/act', body);
    // dsh's first-run notice.
    const notice = async (p) => { const b = p.getByRole('button', { name: 'Continue' }); if (await b.count()) await b.first().click(); };
    await delay(500); await notice(page);
    const docOf = async (id) => (await api(page, `/api/artifacts/doc?id=${id}`)).doc;

    const made = await api(page, '/api/artifacts/doc/create', { title: 'Kerala trip', markdown: DOC, tabs: [{ name: 'Notes', markdown: '## Contacts\n\nThe boatman answers after 9.\n\n## Sources\n\n- [Kerala Tourism](https://www.keralatourism.org)' }] });
    const id = made.artifact.id;
    const editor = page.locator('[data-testid="doc-page"]');

    await t.test('the editor shows the tabs and the open tab\'s outline, the diagram and the chart', async () => {
      assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), id), true);
      await editor.waitFor({ timeout: 20_000 });
      const side = page.locator('[data-testid="doc-side"]');
      await side.waitFor({ timeout: 20_000 });
      assert.deepEqual(await side.locator('[data-testid="doc-tab"]').allInnerTexts(), ['Tab 1', 'Notes']);
      assert.deepEqual(await side.locator('[data-testid="doc-outline"] button').allInnerTexts(), ['Route', 'Budget', 'Packing']);
      const diagram = editor.locator('[data-testid="doc-diagram"] svg');
      await diagram.waitFor({ timeout: 20_000 });
      assert.match(await diagram.innerHTML(), /Kochi[\s\S]*Boat free\?[\s\S]*Alleppey/);
      assert.match(await editor.locator('[data-testid="doc-chart"] svg').innerHTML(), /Spend by day/);
      if (shots) await page.screenshot({ path: join(shots, 'doc-editor-light.png') });
      await side.locator('[data-testid="doc-outline"] button', { hasText: 'Packing' }).click();
      await until('Packing in view', async () => page.evaluate(() => { const el = [...document.querySelectorAll('[data-testid="doc-page"] h3')].find((x) => x.textContent === 'Packing'); const r = el?.getBoundingClientRect(); return r && r.top >= 0 && r.top < window.innerHeight; }));
      // The second tab: its own blocks and outline.
      await side.locator('[data-testid="doc-tab"]', { hasText: 'Notes' }).click();
      await editor.getByText('The boatman answers after 9.').waitFor();
      assert.equal(await editor.getByText('Houseboat').count(), 0);
      assert.deepEqual(await side.locator('[data-testid="doc-outline"] button').allInnerTexts(), ['Contacts', 'Sources']);
      if (shots) await page.screenshot({ path: join(shots, 'doc-tab-notes.png') });
      await side.locator('[data-testid="doc-tab"]', { hasText: 'Tab 1' }).click();
      await editor.getByText('Houseboat').waitFor();
    });

    await t.test('a new tab is named in place and saved', async () => {
      await page.locator('[data-testid="doc-tab-add"]').click();
      const name = page.locator('[data-testid="doc-tab-rename"]');
      await name.waitFor();
      await name.fill('Risks');
      await name.press('Enter');
      await until('the Risks tab saved', async () => tabsOf(await docOf(id)).map((x) => x.name).join(',') === 'Tab 1,Notes,Risks');
      await editor.locator('[data-testid="doc-block"]').first().click();
      await page.keyboard.type('Weather is the main one.');
      await until('the text in the Risks tab', async () => /Weather is the main one/.test(JSON.stringify(tabsOf(await docOf(id))[2].blocks)));
      assert.doesNotMatch(JSON.stringify((await docOf(id)).blocks), /Weather/, 'the first tab is untouched');
      // Its menu renames and deletes it.
      await page.locator('[data-testid="doc-side"] .vxd-tabrow.on .vxd-tabmore').click();
      page.once('dialog', (d) => d.accept());
      await page.locator('[data-testid="doc-tab-delete"]').click();
      await until('the tab deleted', async () => tabsOf(await docOf(id)).length === 2);
      await editor.getByText('Houseboat').waitFor();
    });

    await t.test('a diagram and a chart are edited from their text', async () => {
      const diagram = editor.locator('[data-testid="doc-diagram"]');
      await diagram.hover();
      await diagram.locator('[data-testid="doc-edit-source"]').click();
      const source = diagram.locator('[data-testid="doc-source"]');
      await source.fill('flowchart LR\n  A[Kochi] --> B{Boat free?}\n  B -- yes --> C(Alleppey)\n  B -.->|no| D[Kumarakom]\n  C --> E((Fly home))');
      if (shots) await page.screenshot({ path: join(shots, 'doc-diagram-edit.png') });
      await diagram.locator('[data-testid="doc-source-apply"]').click();
      await until('the new node drawn', async () => /Fly home/.test(await diagram.locator('svg').innerHTML().catch(() => '')));
      assert.match((await docOf(id)).blocks.find((b) => b.t === 'diagram').src, /E\(\(Fly home\)\)/);
      const chart = editor.locator('[data-testid="doc-chart"]');
      await chart.hover();
      await chart.locator('[data-testid="doc-edit-source"]').click();
      await chart.locator('[data-testid="doc-source"]').fill(', Spend\nDay 1, 4200\nDay 2, 6000\nDay 3, 2500');
      await chart.locator('select[aria-label="Chart type"]').selectOption('line');
      await chart.locator('[data-testid="doc-source-apply"]').click();
      await until('the chart saved', async () => { const c = (await docOf(id)).blocks.find((b) => b.t === 'chart').chart; return c.kind === 'line' && c.labels.length === 3 && c.series[0].values[2] === 2500; });
      await until('the line drawn', async () => /polyline/.test(await chart.locator('svg').innerHTML().catch(() => '')));
    });

    await t.test('"@Vertex" at an empty line: the answer is written there', async () => {
      const last = editor.locator('[data-testid="doc-block"]').last();
      await last.click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('@Vertex list two risks for this trip');
      await page.locator('.vxd-askline').waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'doc-ask-line.png') });
      await page.keyboard.press('Enter');
      await editor.locator('[data-testid="doc-pending"]').waitFor({ timeout: 10_000 }).catch(() => {});
      if (shots && await editor.locator('[data-testid="doc-pending"]').count()) await page.screenshot({ path: join(shots, 'doc-ask-pending.png') });
      await editor.getByText('Monsoon rain in week two').waitFor({ timeout: 30_000 });
      const doc = await docOf(id);
      assert.equal(doc.blocks.some((b) => b.t === 'pending'), false, 'the placeholder is replaced');
      assert.ok(doc.blocks.some((b) => b.t === 'ul' && /Supplier delay/.test(b.html)));
      const asked = (await fixture({ action: 'calls' })).calls.find((c) => c.ask.startsWith('[Doc request at a line]'));
      assert.match(asked.ask, /list two risks for this trip/);
      assert.ok(asked.tools.includes('doc'));
      await until('the chat is idle', async () => (await api(page, `/api/artifacts/chat-status?id=${id}`)).running === false);
    });

    await t.test('"Edit with Vertex" on a selection across two blocks changes those blocks only', async () => {
      const before = await docOf(id);
      const [first, second] = before.blocks.slice(1, 3);
      await page.evaluate(([a, b]) => {
        const start = document.querySelector(`[data-block="${a}"] .vxd-t`), end = document.querySelector(`[data-block="${b}"] .vxd-t`);
        const range = document.createRange(); range.setStart(start.firstChild, 0); range.setEnd(end.firstChild, end.firstChild.length);
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      }, [first.id, second.id]);
      const toolbar = page.locator('[data-testid="doc-toolbar"]');
      await toolbar.waitFor();
      assert.equal(await toolbar.getByRole('button', { name: 'Bold' }).count(), 0, 'several blocks: no formatting');
      if (shots) await page.screenshot({ path: join(shots, 'doc-selection.png') });
      await toolbar.locator('[data-testid="doc-sel-ask"]').click();
      const box = page.locator('.vxw-ask textarea, .vxw-ask input, [data-testid="ask-bar"] textarea').first();
      await box.waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'doc-edit-with-vertex.png') });
      await box.fill('Make this one short line');
      await box.press('Enter');
      await editor.getByText('Two days, one boat, no rush.').waitFor({ timeout: 30_000 });
      const after = await docOf(id);
      assert.equal(after.blocks[1].html, 'Two days, one boat, no rush.');
      assert.equal(after.blocks.some((b) => b.id === second.id), false);
      assert.deepEqual(after.blocks.slice(2).map((b) => b.id), before.blocks.slice(3).map((b) => b.id), 'the rest is as it was');
      const asked = (await fixture({ action: 'calls' })).calls.find((c) => c.ask.startsWith('[Doc edit on a selection]'));
      assert.match(asked.ask, new RegExp('selected blocks ' + first.id + ' to ' + second.id + ' \\(inclusive\\)'));
      await until('the chat is idle', async () => (await api(page, `/api/artifacts/chat-status?id=${id}`)).running === false);
      await page.getByText('Vertex is editing\u2026').waitFor({ state: 'detached', timeout: 10_000 });
      assert.equal(await page.locator('[data-testid="artifact-working"]').count(), 0, 'no Working pill once the edit is in');
      if (shots) await page.screenshot({ path: join(shots, 'doc-edit-done.png') });
    });

    await t.test('Download: Word with the drawn chart and diagram, Markdown, and the print view', async () => {
      await page.locator('[data-testid="doc-download"]').click();
      const menu = page.locator('[data-testid="doc-download-menu"]');
      await menu.waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'doc-download-menu.png') });
      const [word] = await Promise.all([page.waitForEvent('download'), menu.locator('[data-testid="doc-download-docx"]').click()]);
      assert.equal(word.suggestedFilename(), 'Kerala trip.docx');
      const files = Object.fromEntries(readZip(await readFile(await word.path())).map((f) => [f.name, f.data]));
      const xml = files['word/document.xml'].toString();
      assert.match(xml, /Kerala trip plan/);
      assert.match(xml, /<w:pStyle w:val="Heading2"\/>[\s\S]*Budget/);
      assert.match(xml, /Houseboat/);
      assert.ok(files['word/media/image1.png'] && files['word/media/image2.png'], 'the diagram and the chart are pictures');
      assert.match(xml, /<w:pStyle w:val="TabName"\/>[\s\S]*Notes/);
      if (shots) await writeFile(join(shots, 'Kerala trip.docx'), files['word/document.xml'] ? await readFile(await word.path()) : Buffer.alloc(0));
      await page.locator('[data-testid="doc-download"]').click();
      const [md] = await Promise.all([page.waitForEvent('download'), menu.locator('[data-testid="doc-download-md"]').click()]);
      assert.equal(md.suggestedFilename(), 'Kerala trip.md');
      const text = await readFile(await md.path(), 'utf8');
      assert.match(text, /^# Kerala trip\n/);
      assert.match(text, /```mermaid\nflowchart LR[\s\S]*Fly home/);
      assert.match(text, /\| Houseboat \| 9000 \| Ana \|/);
      await page.locator('[data-testid="doc-download"]').click();
      const [popup] = await Promise.all([context.waitForEvent('page'), menu.locator('[data-testid="doc-download-print"]').click()]);
      await popup.waitForLoadState();
      await popup.locator('h1.title').waitFor();
      assert.equal(await popup.locator('h1.title').innerText(), 'Kerala trip');
      assert.match(await popup.locator('figure.diagram').innerHTML(), /Fly home/);
      assert.equal(await popup.locator('p.tabname').count(), 2);
      if (shots) await popup.screenshot({ path: join(shots, 'doc-print-view.png'), fullPage: true });
      await popup.close();
    });

    await t.test('the agent makes a doc with tabs and a placeholder', async () => {
      const { sessionId } = await fixture({ action: 'session.new', cwd });
      await fixture({ action: 'session.prompt', sessionId, text: 'MAKE DOC' });
      const doc = await until('the agent doc', async () => (await api(page, '/api/artifacts/list')).artifacts.find((a) => a.title === 'Agent plan'));
      const body = await docOf(doc.id);
      assert.deepEqual(tabsOf(body).map((x) => x.name), ['Tab 1', 'Sources']);
      assert.equal(body.blocks.at(-1).t, 'pending');
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), doc.id);
      await editor.locator('[data-testid="doc-pending"]').waitFor({ timeout: 20_000 });
      assert.match(await editor.locator('[data-testid="doc-pending"]').innerText(), /Risks: what could slip/);
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), id);
      await editor.getByText('Houseboat').waitFor({ timeout: 20_000 });
    });

    await t.test('dark mode and a phone', async () => {
      const dark = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' });
      const p2 = await dark.newPage();
      p2.on('pageerror', (e) => errors.push(e.message));
      await p2.goto(host.url, { waitUntil: 'networkidle' });
      await delay(500); await notice(p2);
      await p2.evaluate((id) => window.__vxOpenArtifact({ id }), id);
      await p2.locator('[data-testid="doc-diagram"] svg').waitFor({ timeout: 20_000 });
      if (shots) await p2.screenshot({ path: join(shots, 'doc-editor-dark.png') });
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const p3 = await phone.newPage();
      await p3.goto(host.url, { waitUntil: 'networkidle' });
      await delay(500); await notice(p3);
      await p3.evaluate((id) => window.__vxOpenArtifact({ id }), id);
      const strip = p3.locator('.vxd-tabstrip');
      await strip.waitFor({ timeout: 20_000 });
      assert.deepEqual(await strip.locator('[data-testid="doc-tabstrip-tab"]').allInnerTexts(), ['Tab 1', 'Notes']);
      assert.equal(await p3.locator('[data-testid="doc-side"]').isVisible(), false);
      if (shots) await p3.screenshot({ path: join(shots, 'doc-phone.png') });
      await dark.close(); await phone.close();
      assert.deepEqual(errors, []);
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
