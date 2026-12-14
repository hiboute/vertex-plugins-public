/**
 * Pinned dsh host: the Sheets editor in Chromium against a scripted model. A sheet of orders
 * with a frozen header, a conditional format, dropdowns, a chart and an error is opened in the
 * editor; the test checks the frozen rows, the rule's colours, the error strip with "How is this
 * computed?" and "Ask Vertex to fix", function hints, the filter, the conditional formatting
 * dialog, sorting, fill down, the downloads (.xlsx and .csv), importing the downloaded workbook
 * and a walkthrough. No external model request is made. ARTIFACTS_SHOTS=<dir> saves screenshots,
 * in light and dark.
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
import { readXlsx } from '../artifacts/xlsx.js';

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

// 30 orders: Item, Qty, Price, Total (=Qty*Price), Status (a dropdown); a total row, and an
// average whose divisor is an empty cell (#DIV/0!).
const ITEMS = ['Tea', 'Coffee', 'Sugar', 'Milk', 'Bread', 'Rice', 'Lentils', 'Spice mix', 'Oil', 'Flour'];
const STATUS = ['Paid', 'Due', 'Late'];
function ordersCells() {
  const cells = { A1: 'Item', B1: 'Qty', C1: 'Price', D1: 'Total', E1: 'Status' };
  for (let i = 0; i < 30; i++) {
    const r = i + 2;
    cells['A' + r] = ITEMS[i % ITEMS.length] + ' ' + (Math.floor(i / ITEMS.length) + 1);
    cells['B' + r] = String((i * 7) % 11 + 1);
    cells['C' + r] = String(10 + (i * 13) % 90);
    cells['D' + r] = `=B${r}*C${r}`;
    cells['E' + r] = STATUS[i % 3];
  }
  Object.assign(cells, { A32: 'Total', B32: '=SUM(B2:B31)', D32: '=SUM(D2:D31)', A34: 'Average per unit', D34: '=D32/B33' });
  return cells;
}

test('sheets in pinned dsh: frozen rows, rules, errors explained and fixed, filter, sort, downloads, walkthrough', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-sheet-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  if (shots) await mkdir(shots, { recursive: true });
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, name) }); };
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/artifacts-test/act', body);
    // dsh's first-run notice covers the page until it is dismissed.
    const notice = page.getByRole('button', { name: 'Continue', exact: true });
    await notice.waitFor({ timeout: 8000 }).then(() => notice.click(), () => {});

    const made = await api(page, '/api/artifacts/sheet/create', { title: 'Shop orders' });
    const id = made.artifact.id, tab = made.sheet.tabs[0].id;
    await api(page, '/api/artifacts/sheet/ops', { id, ops: [
      { op: 'rename_tab', tab, name: 'Orders' },
      { op: 'set', tab, cells: ordersCells() },
      { op: 'style', tab, range: 'A1:E1', s: { b: true, f: '#f2f1ee' } },
      { op: 'style', tab, range: 'A32:D32', s: { b: true } },
      { op: 'style', tab, range: 'C2:D32', s: { n: 'custom', p: '#,##0.00' } },
      { op: 'style', tab, range: 'E2:E31', s: { ty: 'dropdown', opts: STATUS } },
      { op: 'freeze', tab, rows: 1 },
      { op: 'add_rule', tab, rule: { range: 'D2:D31', type: 'gt', value: '500', s: { f: '#fde2e1', c: '#9b1c1c' } } },
      { op: 'width', tab, col: 'A', w: 150 },
      { op: 'add_chart', tab, id: 'c1', type: 'hbar', range: 'A1:B11', title: 'Quantity', at: 'H3', w: 460, h: 300 },
    ] });
    const read = async () => (await api(page, `/api/artifacts/sheet?id=${id}`));
    const shown = (d, key) => d.computed[tab][key]?.t;

    await page.evaluate((id) => window.__vxOpenArtifact({ id }), id);
    const grid = page.locator('[data-testid="sheet-grid"]');
    await grid.getByText('Tea 1', { exact: true }).waitFor({ timeout: 20_000 });
    const td = (key) => { const m = /^([A-Z]+)(\d+)$/.exec(key); return grid.locator(`td[data-c="${m[1].charCodeAt(0) - 65}"][data-r="${Number(m[2]) - 1}"]`); };
    const nameBox = page.locator('[data-testid="sheet-name-box"]');
    const goTo = async (ref) => { await nameBox.click(); await nameBox.fill(ref); await nameBox.press('Enter'); await until(ref, async () => (await nameBox.inputValue()) === ref); };
    await shot(page, 'sheet-main-light.png');

    await t.test('the frozen header stays at the top while the rows scroll', async () => {
      await td('D2').waitFor();
      await grid.evaluate((g) => { g.scrollTop = 400; });
      await delay(300);
      const gridBox = await grid.boundingBox(), head = await td('A1').boundingBox();
      assert.ok(Math.abs(head.y - (gridBox.y + 23)) <= 2, `row 1 sits under the column letters: ${head.y} vs ${gridBox.y}`);
      assert.equal(await td('A1').innerText(), 'Item');
      await grid.evaluate((g) => { g.scrollTop = 0; });
    });

    await t.test('a conditional format colours the cells that meet it, and number patterns show', async () => {
      const d = await read();
      const over = Object.keys(d.computed[tab]).find((k) => /^D([2-9]|[12]\d|3[01])$/.test(k) && Number(String(shown(d, k)).replace(/,/g, '')) > 500);
      const under = Object.keys(d.computed[tab]).find((k) => /^D([2-9]|[12]\d|3[01])$/.test(k) && Number(String(shown(d, k)).replace(/,/g, '')) <= 500);
      assert.ok(over && under);
      assert.equal(d.computed[tab][over].x?.f, '#fde2e1');
      assert.match(shown(d, 'C2'), /^\d[\d,]*\.\d\d$/);
      const look = await td(over).evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.equal(look, 'rgb(253, 226, 225)');
      assert.notEqual(await td(under).evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(253, 226, 225)');
      // Dropdown values are pills, coloured by their place in the list.
      const pills = await grid.locator('.vxsh-dd b').evaluateAll((els) => [...new Set(els.slice(0, 3).map((e) => getComputedStyle(e).backgroundColor))]);
      assert.equal(pills.length, 3, 'Paid, Due and Late each have their colour');
    });

    await t.test('an error explains itself, shows how the figure comes about, and asks Vertex to fix it', async () => {
      await goTo('D34');
      const strip = page.locator('[data-testid="sheet-error"]');
      await strip.waitFor({ timeout: 10_000 });
      assert.match(await strip.innerText(), /#DIV\/0![\s\S]*divides by zero/);
      await shot(page, 'sheet-error-light.png');
      await strip.getByRole('button', { name: 'How is this computed?' }).click();
      const panel = page.locator('[data-testid="sheet-explain-panel"]');
      await until('the explanation', async () => /B33/.test(await panel.innerText().catch(() => '')));
      const text = await panel.innerText();
      assert.match(text, /=D32\/B33/);
      assert.match(text, /D32[\s\S]*Total/);
      assert.match(text, /from =SUM\(D2:D31\)/);
      // The cells it reads are outlined in the grid.
      assert.ok(await td('D32').evaluate((el) => el.classList.contains('ref')));
      await shot(page, 'sheet-explain-light.png');
      // Drilling into D32 explains the total: a range of 30 cells.
      await panel.locator('button.ref').first().click();
      await until('the total explained', async () => /D2:D31[\s\S]*30 cells, 30 numbers/.test(await panel.innerText().catch(() => '')));
      await panel.getByRole('button', { name: 'Close' }).click();
      await goTo('D34');
      const before = (await fixture({ action: 'calls' })).calls.length;
      await strip.getByRole('button', { name: 'Ask Vertex to fix' }).click();
      const call = await until('the fix request', async () => (await fixture({ action: 'calls' })).calls.slice(before).find((c) => c.lastText.includes('Fix the errors in these cells')));
      assert.match(call.lastText, /Orders!D34 =D32\/B33 shows #DIV\/0!/);
      assert.match(call.lastText, /Do not hide an error behind IFERROR/);
    });

    await t.test('typing a formula suggests functions and explains the one it is in', async () => {
      await goTo('H2');
      await grid.focus();
      await page.keyboard.type('=SU');
      const hint = page.locator('[data-testid="sheet-hint"]');
      await hint.waitFor({ timeout: 10_000 });
      assert.match(await hint.innerText(), /SUM[\s\S]*SUMIF/);
      await shot(page, 'sheet-hint-light.png');
      await hint.getByRole('button', { name: 'SUM', exact: true }).click();
      const input = page.locator('[data-testid="sheet-cell-input"]');
      assert.equal(await input.inputValue(), '=SUM(');
      await until('the help of SUM', async () => /SUM\(values\.\.\.\): the total/.test(await hint.innerText().catch(() => '')));
      await page.keyboard.press('Escape');
    });

    await t.test('a filter hides rows for this person only', async () => {
      await goTo('E2');
      await page.locator('.vxsh-pill button[aria-label="Filter by this column"]').click();
      const pop = page.locator('[data-testid="sheet-filter"]');
      await pop.waitFor();
      assert.match(await pop.innerText(), /Late[\s\S]*Paid/);
      await pop.locator('label', { hasText: 'Paid' }).locator('input').uncheck();
      const bar = page.locator('[data-testid="sheet-filter-bar"]');
      await until('rows hidden', async () => /10 rows hidden/.test(await bar.innerText().catch(() => '')));
      assert.equal(await grid.getByText('Tea 1', { exact: true }).count(), 0, 'a Paid row is hidden');
      assert.equal(await grid.getByText('Coffee 1', { exact: true }).count(), 1);
      await shot(page, 'sheet-filter-light.png');
      await pop.getByRole('button', { name: 'Done' }).click();
      // The sheet itself is unchanged.
      assert.equal((await read()).sheet.tabs[0].cells.A2.v, 'Tea 1');
      await bar.getByRole('button', { name: 'Clear filter' }).click();
      await grid.getByText('Tea 1', { exact: true }).waitFor();
    });

    await t.test('the conditional formatting dialog adds and deletes rules', async () => {
      await goTo('B2:B31');
      await page.locator('[data-testid="sheet-cf-button"]').click();
      const dlg = page.locator('[data-testid="sheet-cf"]');
      await dlg.waitFor();
      assert.match(await dlg.innerText(), /D2:D31: greater than 500/);
      assert.equal(await dlg.locator('[data-testid="sheet-cf-range"]').inputValue(), 'B2:B31');
      await dlg.locator('[data-testid="sheet-cf-type"]').selectOption('lt');
      await dlg.locator('[data-testid="sheet-cf-value"]').fill('3');
      await dlg.getByRole('radio', { name: 'Yellow' }).click();
      await shot(page, 'sheet-cf-light.png');
      await dlg.locator('[data-testid="sheet-cf-add"]').click();
      const d = await until('the rule saved', async () => { const x = await read(); return x.sheet.tabs[0].cf?.length === 2 ? x : null; });
      assert.deepEqual({ ...d.sheet.tabs[0].cf[1], id: undefined }, { id: undefined, range: 'B2:B31', type: 'lt', value: '3', s: { f: '#fff3a3', c: '#7a5c00' } });
      const low = Object.keys(d.computed[tab]).find((k) => /^B([2-9]|[12]\d|3[01])$/.test(k) && Number(shown(d, k)) < 3);
      assert.equal(d.computed[tab][low].x.f, '#fff3a3');
      await dlg.locator('[data-testid="sheet-cf-rule"]').nth(1).getByRole('button', { name: 'Delete' }).click();
      await until('the rule deleted', async () => (await read()).sheet.tabs[0].cf?.length === 1);
      await dlg.getByRole('button', { name: 'Done' }).click();
      await dlg.waitFor({ state: 'detached' });
    });

    await t.test('sorting by a column keeps the header and moves whole rows with their formulas', async () => {
      await goTo('B2:E31');
      await page.locator('.vxsh-pill button[aria-label="More"]').click();
      await page.getByRole('menuitem', { name: 'Sort Z to A by column B' }).click();
      const d = await until('sorted', async () => { const x = await read(); return Number(shown(x, 'B2')) === 11 ? x : null; });
      const qty = Array.from({ length: 30 }, (_x, i) => Number(shown(d, 'B' + (i + 2))));
      assert.deepEqual(qty, [...qty].sort((a, b) => b - a));
      assert.equal(d.sheet.tabs[0].cells.A1.v, 'Item');
      assert.equal(d.sheet.tabs[0].cells.D2.v, '=B2*C2', 'a moved formula reads its own row');
    });

    await t.test('fill down copies the first row with its references moved', async () => {
      await api(page, '/api/artifacts/sheet/ops', { id, ops: [{ op: 'set', tab, cells: { G2: '=B2*2' } }] });
      await goTo('G2:G5');
      await grid.focus();
      await page.keyboard.press('Control+d');
      const d = await until('filled', async () => { const x = await read(); return x.sheet.tabs[0].cells.G5?.v ? x : null; });
      assert.equal(d.sheet.tabs[0].cells.G3.v, '=B3*2');
      assert.equal(d.sheet.tabs[0].cells.G5.v, '=B5*2');
      assert.equal(Number(shown(d, 'G4')), Number(shown(d, 'B4')) * 2);
    });

    let xlsxPath;
    await t.test('downloads: the workbook as .xlsx and the tab as .csv', async () => {
      await page.locator('[data-testid="sheet-download"]').click();
      const [xlsx] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="sheet-download-xlsx"]').click()]);
      assert.equal(xlsx.suggestedFilename(), 'Shop orders.xlsx');
      xlsxPath = join(temp, 'orders.xlsx');
      await xlsx.saveAs(xlsxPath);
      const [book] = readXlsx(await readFile(xlsxPath), { looks: true });
      assert.equal(book.name, 'Orders');
      const rows = book.rows;
      assert.equal(rows[0][0], 'Item');
      assert.equal(rows[1][3], '=B2*C2');
      assert.equal(rows[31][3], '=SUM(D2:D31)');
      assert.deepEqual(book.freeze, { rows: 1, cols: 0 });
      assert.deepEqual(book.lists?.[0]?.options, STATUS);
      await page.locator('[data-testid="sheet-download"]').click();
      const [csv] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="sheet-download-csv"]').click()]);
      assert.equal(csv.suggestedFilename(), 'Shop orders.csv');
      const text = (await readFile(await csv.path(), 'utf8')).replace(/^﻿/, '');
      const lines = text.split(/\r?\n/);
      assert.match(lines[0], /^Item,Qty,Price,Total,Status\b/);
      assert.match(lines[33], /^Average per unit,,,#DIV\/0!/);
    });

    await t.test('importing the downloaded workbook keeps formulas, looks, the frozen row and the dropdowns', async () => {
      const blank = await api(page, '/api/artifacts/sheet/create', { title: 'Imported' });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), blank.artifact.id);
      await page.locator('[data-testid="sheet-import-bar"]').waitFor({ timeout: 20_000 });
      await page.locator('[data-testid="sheet-file"]').setInputFiles(xlsxPath);
      const d = await until('imported', async () => { const x = await api(page, `/api/artifacts/sheet?id=${blank.artifact.id}`); return x.sheet.tabs.some((t) => t.name === 'Orders') ? x : null; });
      const t2 = d.sheet.tabs.find((x) => x.name === 'Orders');
      assert.equal(t2.cells.D2.v, '=B2*C2');
      assert.equal(t2.cells.A1.b, true);
      assert.equal(t2.cells.A1.f, '#f2f1ee');
      assert.deepEqual(t2.freeze, { rows: 1, cols: 0 });
      assert.deepEqual(t2.cells.E2.opts, STATUS);
      assert.equal(t2.cells.C2.p, '#,##0.00');
      assert.equal(d.computed[t2.id].D32.t, (await read()).computed[tab].D32.t);
      await page.locator('[data-testid="sheet-grid"]').getByText('Item', { exact: true }).first().waitFor({ timeout: 20_000 });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), id);
      await grid.getByText('Item', { exact: true }).first().waitFor({ timeout: 20_000 });
    });

    await t.test('a walkthrough the agent sends shows step by step, lighting its cells', async () => {
      const guide = { seq: 1, at: new Date().toISOString(), stops: [
        { tab, range: 'B2:C31', say: 'Each order has a quantity and a unit price, typed in.' },
        { tab, range: 'D2:D31', say: 'Total multiplies them, row by row.' },
        { tab, range: 'D32', say: 'The grand total adds up every row.' },
      ] };
      await page.route(/\/api\/artifacts\/sheet\?id=/, async (route) => {
        // As the server answers once the agent has sent a guide: the whole sheet, with it.
        const response = await route.fetch({ url: route.request().url().replace(/&stamp=[^&]*/, '') });
        await route.fulfill({ response, json: { ...await response.json(), guide } });
      });
      const card = page.locator('[data-testid="sheet-guide"]');
      await card.waitFor({ timeout: 20_000 });
      assert.match(await card.innerText(), /Step 1 of 3[\s\S]*B2:C31[\s\S]*typed in/);
      assert.equal(await nameBox.inputValue(), 'B2:C31');
      assert.ok(await td('C5').evaluate((el) => el.classList.contains('lit')));
      await shot(page, 'sheet-guide-light.png');
      await card.locator('[data-testid="sheet-guide-next"]').click();
      await until('step 2', async () => (await nameBox.inputValue()) === 'D2:D31');
      assert.match(await card.innerText(), /Step 2 of 3/);
      await card.locator('[data-testid="sheet-guide-next"]').click();
      await card.getByRole('button', { name: 'Done' }).click();
      await card.waitFor({ state: 'detached' });
      await page.unroute(/\/api\/artifacts\/sheet\?id=/);
    });

    await t.test('dark mode: the grid, the error strip and the explain panel stay readable', async () => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.evaluate(() => { for (const [k, v] of [['--dsw-alias-bg-base', 'rgb(24, 24, 24)'], ['--dsw-alias-label-primary', 'rgb(236, 236, 236)'], ['--dsw-alias-card-fill', 'rgb(36, 36, 36)']]) document.body.style.setProperty(k, v); document.body.style.color = 'rgb(236, 236, 236)'; });
      await goTo('A1');
      await delay(300);
      await shot(page, 'sheet-main-dark.png');
      await goTo('D34');
      await page.locator('[data-testid="sheet-error"]').waitFor();
      await page.locator('[data-testid="sheet-explain"]').click();
      await until('the explanation', async () => /B33/.test(await page.locator('[data-testid="sheet-explain-panel"]').innerText().catch(() => '')));
      await shot(page, 'sheet-explain-dark.png');
      const ink = await td('A1').evaluate((el) => getComputedStyle(el).color);
      assert.equal(ink, 'rgb(31, 31, 31)', 'dark text on the light header fill');
      await page.locator('[data-testid="sheet-cf-button"]').click();
      await page.locator('[data-testid="sheet-cf"]').waitFor();
      await shot(page, 'sheet-cf-dark.png');
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.body.removeAttribute('style'));
      await page.emulateMedia({ colorScheme: 'light' });
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
