/**
 * Pinned dsh host: a Data dashboard in the browser. Datasets with sources (one live from the
 * fixture's github connector), a calculated column, KPI change and target, charts redrawn at the
 * size they are shown with a tooltip on every mark, the Sources panel (allow the connector,
 * refresh), a summary with live numbers, exports, one chart alone, and the layout at 400 px
 * beside a chat, light and dark. No external model request is made. ARTIFACTS_SHOTS=<dir> saves
 * screenshots.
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
// The plugins/ folder of this repository: each bundle is at <plugin>/<bundle>.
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

const SALES = 'month,region,revenue,cost\n2024-01,North,1200,700\n2024-01,South,800,500\n2024-02,North,1500,800\n2024-02,South,900,600\n2024-03,North,1700,900\n2024-03,South,1300,700\n2024-04,North,2100,1000\n2024-04,South,1250,800';

test('data dashboard in pinned dsh: sources, live refresh, charts at their size, tooltips, exports, 400 px, dark', { timeout: 240_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-data-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  host = await startHost(home, cwd, userHome);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(host.url, { waitUntil: 'networkidle' });
  // The host's first-run notice is closed whenever it shows.
  await page.addLocatorHandler(page.getByRole('dialog').getByRole('button', { name: 'Continue' }), async (button) => { await button.click(); });

  // A dashboard as the agent would leave it: a file dataset with a calculated column, a live
  // connector dataset, KPIs, charts, a table, text and a summary with live numbers.
  const made = await api(page, '/api/artifacts/data/create', { title: 'Sales review', name: 'Sales', csv: SALES });
  const id = made.artifact.id;
  const salesId = made.data.datasets[0].id;
  const ops = [
    { op: 'set_source', dataset: salesId, source: { kind: 'file', file: 'sales-2024.csv' }, description: 'Monthly revenue and cost by region, from the finance export.', staleAfterHours: 24 * 400 },
    { op: 'add_calc', dataset: salesId, name: 'margin', expr: 'revenue - cost' },
    { op: 'add_dataset', dataset: 'issues', name: 'Open issues', csv: 'number,title\n1,Stale issue', source: { kind: 'connector', connector: 'github', tool: 'list_issues', args: { owner: 'acme', repo: 'infra', state: 'OPEN' } } },
    { op: 'set_format', format: 'dashboard' },
    { op: 'add_widget', widget: 'rev', kind: 'kpi', dataset: salesId, y: ['revenue'], x: 'month', agg: 'sum', title: 'Revenue', target: 12000, format: 'currency' },
    { op: 'add_widget', widget: 'cost', kind: 'kpi', dataset: salesId, y: ['cost'], x: 'month', agg: 'sum', title: 'Cost', good: 'down', latest: true, format: 'currency' },
    { op: 'add_widget', widget: 'mar', kind: 'kpi', dataset: salesId, y: ['margin'], agg: 'sum', title: 'Margin', format: 'currency' },
    { op: 'add_widget', widget: 'iss', kind: 'kpi', dataset: 'issues', agg: 'count', title: 'Open issues' },
    { op: 'add_widget', widget: 'trend', kind: 'line', dataset: salesId, x: 'month', y: ['revenue'], groupBy: 'region', agg: 'sum', title: 'Revenue by month', w: 3, h: 2, note: 'April is the last full month.' },
    { op: 'add_widget', widget: 'reg', kind: 'bar', dataset: salesId, x: 'region', y: ['revenue', 'cost'], agg: 'sum', title: 'Revenue and cost by region', w: 1, h: 2 },
    { op: 'add_widget', widget: 'list', kind: 'table', dataset: 'issues', title: 'Issues', w: 2, h: 2 },
    { op: 'add_widget', widget: 'share', kind: 'pie', dataset: salesId, x: 'region', y: ['revenue'], agg: 'sum', title: 'Share of revenue', w: 2, h: 2 },
    { op: 'set_summary', text: 'Revenue reached {{rev}} so far; {{reg.top}} leads, and margin is {{mar}}.' },
  ];
  const built = await api(page, '/api/artifacts/data/ops', { id, ops });
  assert.equal(built.check.problems.filter((p) => p.level === 'error').length, 0, JSON.stringify(built.check.problems));
  assert.match(built.summaryHtml, /class="vx-live"/);

  await t.test('the editor opens; the live source asks to be allowed, then refreshes', async () => {
    assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), id), true);
    await page.locator('[data-testid="data-grid"]').waitFor({ timeout: 20_000 });
    const notice = page.locator('[data-testid="data-refresh-notice"]');
    await notice.waitFor({ timeout: 20_000 });
    assert.match(await notice.innerText(), /Open issues reads live from github/);
    if (shots) await page.screenshot({ path: join(shots, 'data-allow-light.png') });
    await notice.locator('[data-testid="data-notice-allow"]').click();
    await until('the live rows', async () => /Live issue from the connector/.test(await page.locator('section[data-widget="list"]').innerText().catch(() => '')));
    assert.equal(await notice.count(), 0, 'the notice goes once the refresh worked');
    assert.equal(await page.locator('section[data-widget="iss"] [data-testid="data-kpi"]').innerText(), '2');
    const after = await api(page, `/api/artifacts/data?id=${id}`);
    assert.equal(after.refreshes.issues.ok, true);
    assert.equal(after.data.datasets.find((d) => d.id === 'issues').updated.by, 'refresh');
    assert.equal(after.artifact.versions.at(-1).label, 'Refreshed Open issues');
  });

  await t.test('KPIs: change against the period before, coloured by what is good, and the target', async () => {
    const rev = page.locator('section[data-widget="rev"]');
    assert.match(await rev.locator('[data-testid="data-change"]').innerText(), /\+11\.7% Apr 2024 vs Mar 2024/);
    assert.match(await rev.locator('[data-testid="data-change"]').getAttribute('class'), /vxk-good/);
    assert.match(await rev.locator('[data-testid="data-target"]').innerText(), /Target \$12,000 · 90%/);
    const cost = page.locator('section[data-widget="cost"]');
    assert.equal(await cost.locator('[data-testid="data-kpi"]').innerText(), '$1,800');
    assert.match(await cost.locator('[data-testid="data-change"]').getAttribute('class'), /vxk-bad/, 'a rising cost is bad');
    assert.match(await page.locator('[data-testid="data-summary"]').innerText(), /Revenue reached \$10,750 so far; North leads, and margin is \$4,750\./);
  });

  await t.test('charts are drawn at the size they are shown, every mark has a tooltip', async () => {
    const body = page.locator('section[data-widget="trend"] .vxk-body');
    await until('a fitted chart', async () => {
      const [bw, vb] = await body.evaluate((el) => [el.clientWidth, el.querySelector('svg')?.getAttribute('viewBox')]);
      const w = Number(String(vb).split(' ')[2]);
      return Math.abs(w - bw) <= 10;
    });
    const bar = page.locator('section[data-widget="reg"] svg rect[data-tip]').first();
    await bar.scrollIntoViewIfNeeded();
    await delay(200); // scrolling hides the tooltip; the scroll event lands a frame later
    await bar.hover();
    const tip = page.locator('.vxk-tip');
    await until('the tooltip', async () => (await tip.isVisible()) && /North/.test(await tip.innerText()));
    assert.match(await tip.innerText(), /North[\s\S]*(6,500|3,400)/);
    if (shots) await page.screenshot({ path: join(shots, 'data-dashboard-light.png') });
    await page.mouse.move(5, 5);
    await until('the tooltip hides', async () => !(await tip.isVisible()));
    assert.equal(await page.locator('section[data-widget="reg"] svg title').count(), 0, 'no native title tooltips');
  });

  await t.test('every card says where it comes from; the Sources panel explains and refreshes', async () => {
    const src = page.locator('section[data-widget="rev"] [data-testid="data-src"]');
    assert.match(await src.innerText(), /^Sales · /);
    assert.match(await src.getAttribute('title'), /Sum of revenue/);
    await src.click();
    const panel = page.locator('[data-testid="data-sources"]');
    await panel.waitFor();
    assert.match(await panel.locator('[data-testid="data-how"]').innerText(), /Sum of revenue[\s\S]*from Sales/);
    const live = panel.locator('[data-dataset="issues"]');
    assert.match(await live.innerText(), /Open issues\s*Live[\s\S]*Read from github with list_issues[\s\S]*2 rows[\s\S]*Last refresh .*2 rows, new numbers/);
    assert.match(await panel.locator(`[data-dataset="${salesId}"]`).innerText(), /File[\s\S]*Monthly revenue and cost[\s\S]*Imported from sales-2024\.csv[\s\S]*1 calculated/);
    if (shots) await page.screenshot({ path: join(shots, 'data-sources-light.png') });
    await live.locator('[data-testid="data-refresh"]').click();
    await until('no change', async () => /no change/.test(await live.locator('[data-testid="data-run"]').innerText().catch(() => '')));
    await panel.locator('button[aria-label="Close"]').click();
  });

  await t.test('the Data tab shows the calculated column; a new one is added from a formula', async () => {
    await page.locator('[data-testid="data-tab"]').click();
    await page.locator('[data-testid="data-calc-col"]').first().waitFor();
    assert.match(await page.locator('[data-testid="data-calc-col"]').first().innerText(), /margin[\s\S]*= revenue - cost/);
    assert.match(await page.locator('[data-testid="data-table"] tbody tr').first().innerText(), /500$/);
    await page.locator('[data-testid="data-add-calc"]').click();
    const form = page.locator('[data-testid="data-calc-form"]');
    await form.locator('input[aria-label="Column name"]').fill('margin pct');
    await form.locator('input[aria-label="Formula"]').fill('round(margin / revenue * 100, 1)');
    await form.getByRole('button', { name: 'Add' }).click();
    await until('the second calculated column', async () => (await page.locator('[data-testid="data-calc-col"]').count()) === 2);
    assert.match(await page.locator('[data-testid="data-table"] tbody tr').first().innerText(), /41\.7$/);
    assert.match(await page.locator('[data-testid="data-ds-source"]').innerText(), /File\s*Imported from sales-2024\.csv/);
    if (shots) await page.screenshot({ path: join(shots, 'data-tab-light.png') });
    await page.getByRole('tab', { name: 'Dashboard' }).click();
  });

  await t.test('the edit panel sets a target, grain, formulas and a note', async () => {
    const card = page.locator('section[data-widget="mar"]');
    await card.hover();
    await card.locator('button[aria-label="Edit widget"]').click();
    const edit = page.locator('[data-testid="data-edit"]');
    await edit.waitFor();
    await edit.locator('[data-testid="data-target-input"]').fill('5000');
    await until('the target on the card', async () => /Target \$5,000 · 95%/.test(await card.innerText()));
    await edit.getByRole('button', { name: 'Done' }).click();
    const trend = page.locator('section[data-widget="trend"]');
    await trend.hover();
    await trend.locator('button[aria-label="Edit widget"]').click();
    await edit.locator('[data-testid="data-grain"]').selectOption('quarter');
    await until('quarters', async () => /Q1 2024|Q2 2024/.test(await trend.locator('svg').first().innerHTML()));
    await edit.getByRole('button', { name: 'Done' }).click();
    assert.match(await trend.locator('.vxk-note').innerText(), /April is the last full month/);
  });

  await t.test('exports: CSV with calculated columns, Excel, a web page, JSON, one chart alone', async () => {
    await page.locator('[data-testid="data-export"]').click();
    const menu = page.locator('[data-testid="data-export-menu"]');
    await menu.waitFor();
    assert.match(await menu.innerText(), /CSV: Sales[\s\S]*CSV: Open issues[\s\S]*Excel workbook[\s\S]*Web page[\s\S]*Print or save as PDF/);
    const [download] = await Promise.all([page.waitForEvent('download'), menu.getByText('Excel workbook').click()]);
    assert.match(download.suggestedFilename(), /^sales-review\.xlsx$/);
    const got = await page.evaluate(async (id) => {
      const out = {};
      for (const [k, q] of [['csv', 'format=csv&dataset=Sales'], ['html', 'format=html'], ['json', 'format=json'], ['part', 'part']]) {
        const r = await fetch(k === 'part' ? '/api/artifacts/data/part?id=' + id + '&widget=reg' : '/api/artifacts/data/export?id=' + id + '&' + q);
        out[k] = { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), text: await r.text() };
      }
      return out;
    }, id);
    assert.match(got.csv.text, /^month,region,revenue,cost,margin,margin pct\r\n2024-01,North,1200,700,500,41\.7/);
    assert.match(got.html.text, /<details class="sources" id="sources">/);
    assert.equal(JSON.parse(got.json.text).format, 'vx-data');
    assert.equal(got.part.status, 200);
    assert.match(got.part.text, /Revenue and cost by region/);
    assert.match(got.part.csp, /sandbox/);
    assert.doesNotMatch(got.part.csp, /allow-same-origin/);
  });

  await t.test('400 px beside a chat: KPIs two a row, charts one a row and legible', async () => {
    await page.setViewportSize({ width: 400, height: 860 });
    // A phone-sized window shows the chat or the dashboard; the dashboard fills the 400 px.
    const back = page.locator('[data-testid="artifact-back"]');
    await back.waitFor({ timeout: 5000 }).then(() => back.click(), () => { /* already the dashboard */ });
    await page.locator('[data-testid="data-grid"]').waitFor();
    await until('two columns', async () => (await page.locator('[data-testid="data-grid"]').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)) === 2);
    const [kw, cw, gw] = await page.evaluate(() => [document.querySelector('section[data-widget="rev"]').clientWidth, document.querySelector('section[data-widget="trend"]').clientWidth, document.querySelector('[data-testid="data-grid"]').clientWidth]);
    assert.ok(kw < gw / 2 + 2 && cw > gw - 4, `KPI ${kw}, chart ${cw}, grid ${gw}`);
    const body = page.locator('section[data-widget="reg"] .vxk-body');
    await until('the bar chart redrawn narrow', async () => {
      const [bw, vb] = await body.evaluate((el) => [el.clientWidth, el.querySelector('svg')?.getAttribute('viewBox')]);
      return Math.abs(Number(String(vb).split(' ')[2]) - bw) <= 10;
    });
    if (shots) await page.screenshot({ path: join(shots, 'data-400-light.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await delay(300);
    if (shots) await page.screenshot({ path: join(shots, 'data-400-dark.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await delay(500);
    if (shots) await page.screenshot({ path: join(shots, 'data-dashboard-dark.png') });
    await page.locator('[data-testid="data-sources-btn"]').click();
    await page.locator('[data-testid="data-sources"]').waitFor();
    await delay(500);
    if (shots) await page.screenshot({ path: join(shots, 'data-sources-dark.png') });
  });

  assert.deepEqual(errors, [], 'no page errors');
});
