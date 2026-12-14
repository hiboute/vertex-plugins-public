/**
 * The Whiteboard editor in a pinned dsh web host with Chromium (the same host as
 * artifacts-runtime.test.mjs, its helpers copied so the two suites stay apart). A board seeded
 * through the routes opens in the editor; the test draws on it, uses the new parts of the board
 * and checks what reached the server. ARTIFACTS_SHOTS=<dir> saves screenshots (light and dark).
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
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, data, type: response.headers.get('content-type'), disposition: response.headers.get('content-disposition') };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data).slice(0, 400)}`);
  return result.data;
}
const until = async (what, fn, tries = 200) => {
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await delay(150); }
  throw new Error(`Timed out waiting for ${what}.`);
};

/** A board that uses the parts every version of the editor draws. */
const BASIC = [
  { id: 'title', kind: 'text', x: 0, y: -120, w: 700, size: 40, text: 'Launch retro' },
  { id: 'f1', kind: 'frame', x: 0, y: 0, w: 520, h: 300, text: 'Went well' },
  { id: 's1', kind: 'sticky', x: 24, y: 40, text: 'Shipped on time' },
  { id: 's2', kind: 'sticky', x: 248, y: 40, color: 'green', text: 'Docs were clear' },
  { id: 'r1', kind: 'rect', x: 640, y: 60, text: 'Next: onboarding' },
  { id: 'e1', kind: 'ellipse', x: 640, y: 260, text: 'Customers' },
  { kind: 'arrow', from: 'r1', to: 'e1', text: 'helps' },
];

/** A board with the newer parts: shapes, a table, a drawing, an embed, votes, a lock, two pages. */
const COUNTER = '<button id="b">Add one</button> <b id="n"></b><script>let s=vertexEmbed.load()||{n:0};const show=()=>{document.getElementById("n").textContent=String(s.n)};show();'
  + 'document.getElementById("b").onclick=()=>{s={n:s.n+1};vertexEmbed.save(s);show();};vertexEmbed.onLoad((v)=>{s=v||{n:0};show();});</script>';
const DRAWING = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><rect x="10" y="10" width="180" height="100" rx="14" fill="#d5e5ff" stroke="#3b6fd8" stroke-width="3"/>'
  + '<circle cx="60" cy="60" r="24" fill="#fff1a8" stroke="#d4a800" stroke-width="3"/><path d="M100 80 L130 40 L160 80 Z" fill="#d6f2d3" stroke="#2f9e44" stroke-width="3"/><script>alert(1)</script></svg>';
const RICH_PAGES = [{ id: 'p1', name: 'System' }, { id: 'p2', name: 'Plan' }];
const RICH = {
  items: [
    { id: 'title', kind: 'text', x: 0, y: -110, w: 900, size: 44, text: 'Checkout, as it runs' },
    { id: 'web', kind: 'rect', shape: 'pill', x: 0, y: 0, w: 200, h: 80, text: 'Web app', color: 'blue' },
    { id: 'api', kind: 'rect', shape: 'hexagon', x: 320, y: 0, w: 220, h: 100, text: '**Payments API**', color: 'purple' },
    { id: 'db', kind: 'rect', shape: 'cylinder', x: 660, y: -10, w: 180, h: 120, text: 'Orders', color: 'teal' },
    { id: 'bank', kind: 'rect', shape: 'cloud', x: 320, y: 220, w: 220, h: 130, text: 'Card network', color: '#e07a2e' },
    { id: 'todo', kind: 'rect', hollow: true, x: 660, y: 230, w: 180, h: 90, text: 'Fraud check (planned)', color: 'gray' },
    { kind: 'arrow', from: 'web', to: 'api', route: 'elbow', text: 'pays' },
    { kind: 'arrow', from: 'api', to: 'db', route: 'elbow', text: 'writes' },
    { kind: 'arrow', from: 'api', to: 'bank', route: 'curve', head: 'both', text: 'authorises' },
    { kind: 'arrow', from: 'api', to: 'todo', route: 'elbow', dash: true },
    { id: 'tbl', kind: 'table', x: 0, y: 420, rows: [['Option', 'Cost', 'Speed'], ['Stripe', 'Low', 'Fast'], ['In house', 'High', 'Slow']], cols: [140, 100, 100], fills: { '1,2': 'green', '2,2': 'red' } },
    { id: 'pic', kind: 'image', x: 420, y: 420, w: 200, h: 120, text: 'A sketch', svg: DRAWING },
    { id: 'emb', kind: 'embed', x: 680, y: 400, w: 260, h: 120, text: 'Counter', html: COUNTER, state: { n: 2 } },
    { id: 'vote', kind: 'sticky', x: -260, y: 0, text: 'Ship the new form', votes: ['Ana', 'Ravi'] },
    { id: 'lock', kind: 'sticky', x: -260, y: 240, color: 'pink', text: 'Locked note', locked: true },
  ],
};

test('whiteboard editor in pinned dsh', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-wb-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  host = await startHost(home, cwd, userHome);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(host.url, { waitUntil: 'networkidle' });
  // dsh's first-run notice covers the page.
  const notice = page.getByRole('button', { name: 'Continue' });
  await notice.waitFor({ timeout: 8000 }).then(() => notice.click(), () => {});
  const shot = async (name) => {
    if (!shots) return;
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  // A step that fails leaves a screenshot of the page (with ARTIFACTS_SHOTS).
  const step = (name, fn) => t.test(name, async (st) => {
    try { await fn(st); } catch (error) {
      if (shots) await page.screenshot({ path: join(shots, 'failed-' + name.slice(0, 40).replace(/[^a-z0-9]+/gi, '-') + '.png') }).catch(() => {});
      throw error;
    }
  });
  const open = async (id) => {
    assert.equal(await page.evaluate((x) => window.__vxOpenArtifact({ id: x }), id), true);
    await page.locator('[data-testid="whiteboard-canvas"]').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
  };

  await step('a seeded board opens in the editor', async () => {
    const made = await api(page, '/api/artifacts/whiteboard/create', { title: 'Launch retro', items: BASIC });
    await open(made.artifact.id);
    assert.equal(await page.locator('[data-wb="s1"]').count(), 1);
    await shot('basic');
  });

  let id;
  const board = async () => (await api(page, '/api/artifacts/whiteboard?id=' + encodeURIComponent(id))).board;
  const item = async (iid) => (await board()).items.find((x) => x.id === iid);
  /** A point of the board on the screen (the editor's view transform). */
  const toScreen = (bx, by) => page.evaluate(([bx, by]) => {
    const wrap = document.querySelector('[data-testid="whiteboard-canvas"]');
    const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(wrap.querySelector('svg > g').getAttribute('transform'));
    const r = wrap.getBoundingClientRect();
    return { x: r.left + Number(m[1]) + bx * Number(m[3]), y: r.top + Number(m[2]) + by * Number(m[3]) };
  }, [bx, by]);

  /** Puts the selection down (Escape with nothing selected closes the editor). */
  const deselect = async () => { if (await page.getByTestId('whiteboard-selection').count()) await page.keyboard.press('Escape'); };
  /** A free stretch of the canvas on the screen, w by h screen pixels: its top-left and bottom-right. */
  const freeSpot = async (w, h) => {
    const spot = await page.evaluate(([w, h]) => {
      const wrap = document.querySelector('[data-testid="whiteboard-canvas"]');
      const r = wrap.getBoundingClientRect();
      const free = (x, y) => { const el = document.elementFromPoint(x, y); return Boolean(el && wrap.contains(el) && !el.closest('[data-wb],.vxb-panel,.vxw-sel,.vxb-fly')); };
      for (let y = r.top + 120; y + h < r.bottom - 90; y += 20) {
        for (let x = r.left + 80; x + w < r.right - 20; x += 20) {
          let ok = true;
          for (let i = 0; ok && i <= 4; i++) for (let j = 0; ok && j <= 4; j++) ok = free(x + (w * i) / 4, y + (h * j) / 4);
          if (ok) return { x, y };
        }
      }
      return null;
    }, [w, h]);
    assert.ok(spot, 'a free stretch of the canvas');
    return { a: spot, b: { x: spot.x + w, y: spot.y + h } };
  };

  await step('the newer parts draw: shapes, routed arrows, a table, a drawing, an embed, votes, a lock', async () => {
    const made = await api(page, '/api/artifacts/whiteboard/create', { title: 'Checkout', items: RICH.items });
    id = made.artifact.id;
    await api(page, '/api/artifacts/whiteboard/ops', { id, ops: [{ op: 'pages', pages: RICH_PAGES }, { op: 'add', item: { id: 'p2a', kind: 'sticky', x: 0, y: 0, text: 'On the plan page', page: 'p2' } }] });
    const pic = await item('pic');
    assert.match(pic.src, /^data:image\/svg\+xml/);
    assert.doesNotMatch(decodeURIComponent(pic.src.replace(/^data:image\/svg\+xml(;base64)?,/, '')), /script|alert/, 'the drawing loses its script');
    await open(id);
    for (const iid of ['web', 'api', 'db', 'bank', 'todo', 'tbl', 'pic', 'emb', 'vote', 'lock']) assert.equal(await page.locator(`[data-wb="${iid}"]`).count(), 1, iid);
    assert.equal(await page.locator('[data-wb="p2a"]').count(), 0, 'the other page is not drawn');
    assert.equal(await page.locator('[data-wb="db"] path').count() >= 2, true, 'a cylinder has its body and its rim');
    const frame = page.locator('[data-testid="whiteboard-embed-frame"]');
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await page.frameLocator('[data-testid="whiteboard-embed-frame"]').locator('#n').textContent(), '2');
    assert.match(await page.locator('[data-wb="vote"] [data-testid="whiteboard-votes"]').textContent(), /2/);
    assert.equal(await page.locator('[data-wb="tbl"]').getByText('Stripe').count(), 1);
    assert.equal(await page.getByTestId('whiteboard-pages').textContent().then((x) => x.includes('System')), true);
    await shot('rich');
  });

  await step('an embed keeps what the person enters on the board', async () => {
    await page.locator('[data-wb="emb"]').click();
    await page.frameLocator('[data-testid="whiteboard-embed-frame"]').locator('#b').waitFor();
    await page.waitForTimeout(600);
    assert.equal(await page.getByTestId('whiteboard-embed-frame').evaluate((f) => f.style.pointerEvents), 'auto', 'a selected embed takes the pointer');
    // The frame is drawn at the board's zoom: click where the button is on the screen.
    const outer = await page.getByTestId('whiteboard-embed-frame').evaluate((f) => { const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, s: r.width / f.offsetWidth }; });
    const inner = await page.frameLocator('[data-testid="whiteboard-embed-frame"]').locator('#b').evaluate((b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.click(outer.x + inner.x * outer.s, outer.y + inner.y * outer.s);
    assert.equal(await page.frameLocator('[data-testid="whiteboard-embed-frame"]').locator('#n').textContent(), '3', 'the click reached the embed');
    await until('the embed state', async () => (await item('emb')).state?.n === 3);
    await deselect();
  });

  await step('votes and locks', async () => {
    await page.locator('[data-wb="vote"]').click();
    await page.getByTestId('whiteboard-vote').click();
    await until('the vote', async () => (await item('vote')).votes?.length === 3);
    await page.locator('[data-wb="lock"]').click();
    assert.equal(await page.getByTestId('whiteboard-lock').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByTestId('whiteboard-selection').getByRole('button', { name: 'Delete' }).isDisabled(), true);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(1500);
    assert.ok(await item('lock'), 'a locked item stays');
    assert.equal(await page.getByTestId('whiteboard-canvas').count(), 1, 'Delete keeps the editor open');
    assert.equal(await page.getByTestId('whiteboard-selection').count(), 1, 'the locked item stays selected');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal(await page.getByTestId('whiteboard-selection').count(), 0, 'Escape puts the selection down');
    assert.equal(await page.getByTestId('whiteboard-canvas').count(), 1, 'and keeps the editor open');
  });

  await step('a shape from the shapes menu; undo and redo', async () => {
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await page.waitForTimeout(300);
    const before = (await board()).items.length;
    await page.getByTestId('whiteboard-tool-shape').click();
    await page.getByTestId('whiteboard-shape-cylinder').click();
    const { a, b } = await freeSpot(90, 70);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
    const made = await until('the new shape', async () => (await board()).items.find((x) => x.kind === 'rect' && x.shape === 'cylinder'));
    assert.ok(made.w > 120 && made.h > 100, 'drawn to the size dragged (at 80%)');
    await deselect();
    await page.getByTestId('whiteboard-undo').click();
    await until('the undo', async () => (await board()).items.length === before);
    await page.getByTestId('whiteboard-redo').click();
    await until('the redo', async () => (await board()).items.some((x) => x.id === made.id));
  });

  await step('a table: a cell typed in, a row added', async () => {
    await page.getByTestId('whiteboard-tool-table').click();
    const { a, b } = await freeSpot(320, 120);
    await page.mouse.click((a.x + b.x) / 2, (a.y + b.y) / 2);
    const tbl = await until('the table', async () => (await board()).items.find((x) => x.kind === 'table' && x.id !== 'tbl'));
    const c = await toScreen(tbl.x + 30, tbl.y + 12);
    await page.mouse.dblclick(c.x, c.y);
    const box = page.getByTestId('whiteboard-text');
    await box.waitFor();
    await box.fill('Region');
    await page.keyboard.press('Enter');
    // Enter goes on to the cell below; Escape ends the writing there and keeps the table selected.
    await until('the next cell', async () => (await page.getByTestId('whiteboard-text').getAttribute('aria-label').catch(() => '')) === 'Cell' && (await page.getByTestId('whiteboard-text').inputValue()) === '');
    await page.keyboard.press('Escape');
    await until('the cell', async () => (await item(tbl.id))?.rows[0][0] === 'Region');
    await page.getByTestId('whiteboard-row-add').click();
    await until('the row', async () => (await item(tbl.id))?.rows.length === 4);
    await deselect();
  });

  await step('pages: add one, switch between them', async () => {
    page.once('dialog', (d) => d.accept('Ideas'));
    await page.getByTestId('whiteboard-pages').click();
    await page.getByTestId('whiteboard-page-add').click();
    await until('the page', async () => (await board()).pages?.some((p) => p.name === 'Ideas'));
    await until('the empty page', async () => (await page.locator('[data-wb]').count()) === 0);
    await page.getByTestId('whiteboard-pages').click();
    await page.getByTestId('whiteboard-page').filter({ hasText: 'Plan' }).click();
    await page.locator('[data-wb="p2a"]').waitFor();
    await page.getByTestId('whiteboard-pages').click();
    await page.getByTestId('whiteboard-page').filter({ hasText: 'System' }).click();
    await page.locator('[data-wb="web"]').waitFor();
    await deselect();
  });

  await step('the agent claims ground, the person sees it, its edit ends it', async () => {
    const fixture = (body) => api(page, '/api/artifacts-test/act', body);
    // The chat beside the board: its agent has the whiteboard tool.
    const { sessionId } = await api(page, '/api/artifacts/chat', { id });
    const before = (await fixture({ action: 'calls' })).calls.length;
    await page.getByTestId('whiteboard-fit').click();
    await fixture({ action: 'session.prompt', sessionId, text: 'CALL whiteboard ' + JSON.stringify({ action: 'claim', id, x: -300, y: 620, w: 700, h: 240, text: 'Adding the risks' }) });
    const said = await until('the claim call', async () => (await fixture({ action: 'calls' })).calls.slice(before).find((c) => c.last === 'tool'), 100)
      .catch(async (error) => { throw new Error(error.message + ' ' + JSON.stringify((await fixture({ action: 'calls' })).calls.slice(before)).slice(0, 3000)); });
    assert.match(said.lastText, /"claimed":true/);
    await page.getByTestId('whiteboard-claim').waitFor({ timeout: 20_000 });
    assert.equal(await page.getByText('Adding the risks').count() >= 1, true, 'the claim says what the agent does');
    await shot('claim');
    await fixture({ action: 'session.prompt', sessionId, text: 'CALL whiteboard ' + JSON.stringify({ action: 'edit', id, label: 'Risks', ops: [{ op: 'add', items: [{ kind: 'sticky', x: -280, y: 640, color: 'red', text: 'Risk: card declines' }, { kind: 'sticky', x: -56, y: 640, color: 'red', text: 'Risk: slow bank' }] }] }) });
    await until('the agent edit', async () => (await board()).items.filter((x) => /^Risk:/.test(x.text)).length === 2);
    await until('the claim ended', async () => (await page.getByTestId('whiteboard-claim').count()) === 0);
    await page.getByText('Risk: slow bank').first().waitFor();
    await page.getByTestId('whiteboard-fit').click();
    await page.waitForTimeout(400);
    await shot('after');
  });

  let png;
  await step('export as SVG and as PNG', async () => {
    await page.getByTestId('whiteboard-export').click();
    const [svgFile] = await Promise.all([page.waitForEvent('download'), page.getByTestId('whiteboard-export-svg').click()]);
    assert.match(svgFile.suggestedFilename(), /^Checkout.*\.svg$/);
    const svg = await readFile(await svgFile.path(), 'utf8');
    assert.match(svg, /^<svg|<\?xml/);
    assert.doesNotMatch(svg, /foreignObject/);
    assert.match(svg, /Payments API/);
    await page.getByTestId('whiteboard-export').click();
    const [pngFile] = await Promise.all([page.waitForEvent('download'), page.getByTestId('whiteboard-export-png').click()]);
    assert.match(pngFile.suggestedFilename(), /\.png$/);
    png = await readFile(await pngFile.path());
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.ok(png.length > 5000, 'a real picture');
    if (shots) await writeFile(join(shots, 'export.png'), png);
  });

  await step('a picture uploaded from a file', async () => {
    const before = (await board()).items.filter((x) => x.kind === 'image').length;
    await page.getByTestId('whiteboard-file').setInputFiles({ name: 'board.png', mimeType: 'image/png', buffer: png });
    await until('the picture', async () => (await board()).items.filter((x) => x.kind === 'image' && /^data:image\//.test(x.src)).length === before + 1);
  });

  assert.deepEqual(errors, []);
});
