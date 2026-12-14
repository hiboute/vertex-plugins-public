/**
 * Pinned dsh host: plain artifacts (the `artifact` tool) against the scripted model of
 * artifacts-fixture (PAGECALL publishes exactly what the test sends). A React component runs in
 * the viewer with React inlined and the ui kit; its source shows highlighted in the Code view; a
 * Mermaid diagram draws and downloads as SVG; a page that throws offers Try fixing, which asks
 * the chat that made it and shows the fixed version; Changes shows the diff and Restore brings an
 * older version back; Markdown highlights code; Download offers the type's formats; Print and Full
 * screen reach the page. The CDN libraries (Tailwind, esm.sh, Mermaid) are served by a local HTTPS
 * server the browser maps their names to, so no external request is made. ARTIFACTS_SHOTS=<dir> saves screenshots, light and dark.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:https';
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

const COMPONENT = `import React, { useState } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Sparkles } from 'lucide-react';

type Props = { start?: number };

// A counter with the ui kit and an icon package.
export default function Counter({ start = 3 }: Props) {
  const [count, setCount] = useState<number>(start);
  return (
    <div style={{ padding: 32, fontFamily: 'system-ui' }}>
      <Card className="max-w-sm">
        <CardHeader><CardTitle><Sparkles size={18} /> Tally <span id="count">{count}</span></CardTitle></CardHeader>
        <CardContent><Button id="add" onClick={() => setCount(count + 1)}>Add one</Button></CardContent>
      </Card>
    </div>
  );
}
`;
const DIAGRAM = 'flowchart LR\n  Draft[Draft] -->|review| Ready[Ready]\n  Ready --> Shipped[Shipped]\n';
const BROKEN = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Budget</title><style>body{font:16px/1.5 system-ui;margin:32px}</style></head><body><h1>Budget</h1><p id="total">Total: 1,200</p><script>window.boom();</script></body></html>';
const NOTES = '# Release notes\n\nThe loader now **retries**.\n\n```js\nconst retries = 3; // at most\nexport function load(url) { return fetch(url); }\n```\n\n```mermaid\nflowchart TD\n  A[Request] --> B[Retry]\n```\n';
// Stand-ins for the CDN modules, served by routes (no external request).
const FAKE_MERMAID = `export default { initialize() {}, async render(id, src) {
  if (/INVALID/.test(src)) throw new Error('Parse error on line 1');
  const labels = [...src.matchAll(/\\[([^\\]]+)\\]/g)].map((m) => m[1]);
  return { svg: '<svg xmlns="http://www.w3.org/2000/svg" id="' + id + '" width="420" height="80" viewBox="0 0 420 80">' + labels.map((l, i) => '<g><rect x="' + (i * 140 + 4) + '" y="20" width="120" height="40" rx="6" fill="#eef" stroke="#557"/><text x="' + (i * 140 + 64) + '" y="45" text-anchor="middle" font-size="14">' + l + '</text></g>').join('') + '</svg>' };
} };`;
const FAKE_LUCIDE = `import React from 'react';
export function Sparkles({ size = 16 }) { return React.createElement('svg', { 'data-icon': 'sparkles', width: size, height: size, viewBox: '0 0 24 24' }, React.createElement('path', { d: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z', fill: 'currentColor' })); }`;

test('plain artifacts in pinned dsh: components, diagrams, errors and Try fixing, versions, downloads', { timeout: 300_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-pages-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(temp, 'key.pem'), '-out', join(temp, 'cert.pem'), '-days', '1', '-subj', '/CN=cdn.test']);
  try {
    host = await startHost(home, cwd, userHome);
    // The CDNs a page loads from (jsDelivr, esm.sh) are a local HTTPS server here: the browser maps
    // their names to it, so the requests take the real path out of the sandboxed frame.
    const external = [];
    const cdn = createServer({ key: await readFile(join(temp, 'key.pem')), cert: await readFile(join(temp, 'cert.pem')) }, (q, r) => {
      external.push('https://' + q.headers.host + q.url);
      r.setHeader('access-control-allow-origin', '*');
      r.setHeader('content-type', 'text/javascript');
      if (q.url.includes('mermaid')) return r.end(FAKE_MERMAID);
      if (q.url.startsWith('/lucide-react')) return r.end(FAKE_LUCIDE);
      if (q.url.includes('tailwindcss')) return r.end('document.documentElement.dataset.tw = "1";');
      r.statusCode = 404; r.end('');
    }).listen(0, '127.0.0.1');
    await once(cdn, 'listening');
    t.after(() => cdn.close());
    const port = cdn.address().port;
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true,
      args: ['--no-sandbox', '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP cdn.jsdelivr.net:443 127.0.0.1:${port},MAP esm.sh:443 127.0.0.1:${port}`] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(host.url, { waitUntil: 'networkidle' });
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
    const close = async () => { await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' }); };

    await t.test('the tool offers react and mermaid, and points at the skill', async () => {
      const call = (await fixture({ action: 'calls' })).calls;
      assert.ok(Array.isArray(call));
      const desc = (await import('../artifacts/index.js')).DESCRIPTION;
      assert.match(desc, /load the skill artifact-page/);
      assert.match(desc, /react \(a JSX or TSX component/);
    });

    let component;
    await t.test('web: a React component runs in the viewer with React inlined, the ui kit and a package', async () => {
      component = await publish({ action: 'publish', title: 'Tally counter', type: 'react', content: COMPONENT, label: 'First cut' });
      assert.equal(component.type, 'react');
      assert.equal(await page.evaluate((id) => window.__vxProjectChat?.(id), project.id), true);
      const card = page.locator('[data-testid="artifact-card"]', { hasText: 'Tally counter' });
      await card.waitFor({ timeout: 30_000 });
      assert.match(await card.innerText(), /Tally counter[\s\S]*Component/);
      await card.click();
      await viewer.waitFor({ timeout: 20_000 });
      await frame.locator('#count').waitFor({ timeout: 20_000 });
      assert.equal(await frame.locator('#count').innerText(), '3');
      await frame.locator('#add').click();
      await frame.locator('#add').click();
      assert.equal(await frame.locator('#count').innerText(), '5');
      assert.equal(await frame.locator('[data-icon="sparkles"]').count(), 1, 'lucide-react came through the import map with React external');
      assert.equal(await frame.locator('html').getAttribute('data-tw'), '1', 'Tailwind loaded for className');
      assert.ok(external.some((u) => u.startsWith('https://esm.sh/lucide-react@0.468.0') && u.includes('external=react')), external.join(' '));
      assert.equal(await page.locator('[data-testid="artifact-page-error"]').count(), 0);
      await shot('react-component-light');
    });

    await t.test('web: the Code view highlights the source; Copy copies it', async () => {
      await viewer.getByRole('button', { name: 'Code', exact: true }).click();
      const source = page.locator('[data-testid="artifact-source"]');
      await source.locator('.hl-k').first().waitFor({ timeout: 20_000 });
      assert.equal(await source.getAttribute('data-language'), 'tsx');
      assert.ok((await source.locator('.hl-k', { hasText: 'export' }).count()) >= 1);
      assert.ok((await source.locator('.hl-s', { hasText: "'react'" }).count()) >= 1);
      assert.ok((await source.locator('.hl-c').count()) >= 1);
      assert.match(await source.innerText(), /useState<number>\(start\)/);
      assert.equal(await source.locator('.vxa-ln').count(), COMPONENT.replace(/\n$/, '').split('\n').length, 'a final newline adds no empty line');
      await shot('react-code-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await viewer.getByRole('button', { name: 'Preview' }).click();
      await viewer.getByRole('button', { name: 'Code', exact: true }).click();
      await source.locator('.hl-k').first().waitFor({ timeout: 20_000 });
      assert.match(await source.getAttribute('class'), /vxa-dark/);
      await shot('react-code-dark');
      await viewer.getByRole('button', { name: 'Preview' }).click();
      await frame.locator('#count').waitFor({ timeout: 20_000 });
      await shot('react-component-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await close();
    });

    await t.test('web: a component that does not compile says where, and Try fixing is offered', async () => {
      const bad = await publish({ action: 'publish', title: 'Broken widget', type: 'react', content: 'export default function W() { return <div>Hi</span>; }' });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), bad.id);
      await frame.locator('.vx-err').waitFor({ timeout: 20_000 });
      assert.match(await frame.locator('.vx-err').innerText(), /did not compile[\s\S]*Unexpected closing "span" tag/);
      const bar = page.locator('[data-testid="artifact-page-error"]');
      await bar.waitFor({ timeout: 20_000 });
      assert.match(await bar.innerText(), /This component hit an error[\s\S]*SyntaxError[\s\S]*line 1/);
      assert.equal(await bar.locator('[data-testid="artifact-try-fixing"]').count(), 1);
      await shot('react-compile-error');
      await close();
    });

    let broken;
    await t.test('web: a page that throws offers Try fixing; the chat fixes it and the viewer shows the new version', async () => {
      broken = await publish({ action: 'publish', title: 'Budget page', type: 'html', content: BROKEN, label: 'First draft' });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), broken.id);
      await frame.locator('#total').waitFor({ timeout: 20_000 });
      const bar = page.locator('[data-testid="artifact-page-error"]');
      await bar.waitFor({ timeout: 20_000 });
      assert.match(await bar.innerText(), /This page hit an error[\s\S]*window\.boom is not a function/);
      await shot('page-error');
      await bar.locator('[data-testid="artifact-try-fixing"]').click();
      await page.locator('[data-testid="artifact-fixing"]').waitFor({ timeout: 20_000 });
      const fixed = await until('the fixed version', async () => { const a = (await api(page, `/api/artifacts/item?id=${broken.id}`)).artifact; return a.versions.length === 2 ? a : null; }, 300);
      assert.equal(fixed.versions[1].label, 'Fixed the error');
      const asked = (await fixture({ action: 'calls' })).calls.find((c) => /\[Artifact error\]/.test(c.lastText));
      assert.match(asked.lastText, new RegExp('artifact id ' + broken.id + ', version 1, the newest\\) shows an error in the viewer: TypeError: window\\.boom is not a function'));
      await until('the viewer on version 2', async () => /Fixed in version 2/.test(await page.locator('[data-testid="artifact-fixing"]').innerText().catch(() => '')));
      await until('the fixed page', async () => (await frame.locator('body').getAttribute('data-fixed').catch(() => null)) === 'yes');
      assert.equal(await bar.count(), 0);
      await shot('page-fixed');
    });

    await t.test('web: Changes shows what the fix changed; Restore brings version 1 back as version 3', async () => {
      await viewer.locator('[data-testid="artifact-changes"]').click();
      const diff = page.locator('[data-testid="artifact-diff"]');
      await diff.locator('.vxa-dl.add').first().waitFor({ timeout: 20_000 });
      assert.equal(await diff.locator('[data-testid="artifact-diff-summary"]').innerText(), '+1 −1');
      assert.match(await diff.locator('.vxa-dl.del').innerText(), /window\.boom\(\);/);
      assert.match(await diff.locator('.vxa-dl.add').innerText(), /document\.body\.dataset\.fixed = "yes";/);
      await shot('page-changes-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await viewer.getByRole('button', { name: 'Preview' }).click();
      await viewer.locator('[data-testid="artifact-changes"]').click();
      await diff.locator('.vxa-dl.add').first().waitFor({ timeout: 20_000 });
      await shot('page-changes-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await viewer.getByRole('button', { name: 'Preview' }).click();
      await viewer.getByRole('button', { name: 'Previous version' }).click();
      const older = page.locator('[data-testid="artifact-older"]');
      await older.waitFor();
      assert.match(await older.innerText(), /Version 1 of 2[\s\S]*First draft/);
      await shot('page-older-version');
      await older.locator('[data-testid="artifact-restore"]').click();
      const restored = await until('version 3', async () => { const a = (await api(page, `/api/artifacts/item?id=${broken.id}`)).artifact; return a.versions.length === 3 ? a : null; });
      assert.equal(restored.versions[2].label, 'Restored version 1');
      await until('the viewer on version 3', async () => (await viewer.locator('select[aria-label="Version"]').inputValue()) === '3');
      assert.equal(await older.count(), 0);
      const raw = await page.evaluate(async (id) => (await fetch('/api/artifacts/raw?id=' + id + '&version=3')).text(), broken.id);
      assert.equal(raw, BROKEN);
      await close();
    });

    await t.test('web: a Mermaid diagram draws, and downloads as SVG and as its source', async () => {
      const diagram = await publish({ action: 'publish', title: 'Release flow', type: 'mermaid', content: DIAGRAM });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), diagram.id);
      await frame.locator('.vx-fig svg').waitFor({ timeout: 20_000 });
      assert.match(await frame.locator('.vx-fig svg').innerHTML(), /Draft[\s\S]*Ready[\s\S]*Shipped/);
      assert.match(await viewer.innerText(), /Diagram/);
      await shot('mermaid-light');
      await viewer.locator('[data-testid="artifact-download"]').click();
      const menu = viewer.locator('.vxa-menu');
      assert.match(await menu.innerText(), /Mermaid source \(\.mmd\)[\s\S]*Web page \(\.html\)[\s\S]*Diagram \(\.svg\)[\s\S]*PDF/);
      await shot('mermaid-download-menu');
      const [svgFile] = await Promise.all([page.waitForEvent('download'), menu.locator('[data-testid="artifact-download-svg"]').click()]);
      assert.equal(svgFile.suggestedFilename(), 'release-flow.svg');
      assert.match(await readFile(await svgFile.path(), 'utf8'), /^<\?xml[\s\S]*<svg[\s\S]*Shipped/);
      await viewer.locator('[data-testid="artifact-download"]').click();
      const [mmd] = await Promise.all([page.waitForEvent('download'), menu.locator('[data-testid="artifact-download-source"]').click()]);
      assert.equal(mmd.suggestedFilename(), 'release-flow.mmd');
      assert.equal(await readFile(await mmd.path(), 'utf8'), DIAGRAM);
      await viewer.getByRole('button', { name: 'Code', exact: true }).click();
      await page.locator('[data-testid="artifact-source"] .hl-k', { hasText: 'flowchart' }).waitFor({ timeout: 20_000 });
      await viewer.getByRole('button', { name: 'Preview' }).click();
      await page.emulateMedia({ colorScheme: 'dark' });
      await close();
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), diagram.id);
      await frame.locator('.vx-fig svg').waitFor({ timeout: 20_000 });
      await shot('mermaid-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await close();
    });

    await t.test('web: Markdown highlights its code and draws its diagrams; it downloads as a web page; Print and Full screen reach the page', async () => {
      const notes = await publish({ action: 'publish', title: 'Release notes', type: 'markdown', content: NOTES });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), notes.id);
      await frame.locator('h1').waitFor({ timeout: 20_000 });
      assert.equal(await frame.locator('pre code .hl-k', { hasText: 'const' }).count(), 1);
      assert.equal(await frame.locator('pre code .hl-c').count(), 1);
      await frame.locator('.vx-mermaid .vx-fig svg').waitFor({ timeout: 20_000 });
      await shot('markdown-light');
      await viewer.locator('[data-testid="artifact-download"]').click();
      const menu = viewer.locator('.vxa-menu');
      const [html] = await Promise.all([page.waitForEvent('download'), menu.locator('[data-testid="artifact-download-html"]').click()]);
      assert.equal(html.suggestedFilename(), 'release-notes.html');
      assert.match(await readFile(await html.path(), 'utf8'), /<h1>Release notes<\/h1>/);
      // Print: the viewer asks the page, which prints itself (stubbed here: headless has no dialog).
      const inner = await (await page.locator('[data-testid="artifact-frame"]').elementHandle()).contentFrame();
      await inner.evaluate(() => { window.print = () => { document.body.dataset.printed = '1'; }; });
      await viewer.locator('[data-testid="artifact-more"]').click();
      await shot('more-menu');
      await viewer.locator('[data-testid="artifact-print"]').click();
      await until('printed', async () => (await frame.locator('body').getAttribute('data-printed')) === '1');
      await viewer.locator('[data-testid="artifact-more"]').click();
      await viewer.locator('[data-testid="artifact-fullscreen"]').click();
      await until('full screen', async () => page.evaluate(() => document.fullscreenElement?.classList.contains('vxa-body') ?? false), 40);
      await page.evaluate(() => document.exitFullscreen());
      await close();
    });

    await t.test('web: code is highlighted in its preview, with Changes once it has two versions', async () => {
      const py = await publish({ action: 'publish', title: 'Retry helper', type: 'code', language: 'python', content: 'import time\n\n# Try again a few times.\ndef retry(fn, times=3):\n    for n in range(times):\n        try:\n            return fn()\n        except OSError:\n            time.sleep(2 ** n)\n' });
      await fixture({ action: 'session.prompt', sessionId, text: 'PAGECALL ' + JSON.stringify({ action: 'update', id: py.id, edits: [{ old: 'times=3', new: 'times=5' }], label: 'Five tries' }) });
      await until('version 2', async () => (await api(page, `/api/artifacts/item?id=${py.id}`)).artifact.versions.length === 2);
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), py.id);
      await frame.locator('.hl-k', { hasText: 'def' }).waitFor({ timeout: 20_000 });
      assert.equal(await viewer.getByRole('button', { name: 'Code', exact: true }).count(), 0, 'code needs no Code tab');
      await shot('code-light');
      await viewer.locator('[data-testid="artifact-changes"]').click();
      await page.locator('[data-testid="artifact-diff"] .vxa-dl.add').waitFor({ timeout: 20_000 });
      assert.match(await page.locator('[data-testid="artifact-diff"] .vxa-dl.add').innerText(), /times=5/);
      await close();
    });

    await t.test('web: on a phone the viewer keeps versions, Share and More; downloads move into More', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate((id) => window.__vxOpenArtifact({ id }), broken.id);
      await frame.locator('#total').waitFor({ timeout: 20_000 });
      await viewer.locator('[data-testid="artifact-more"]').click();
      assert.match(await viewer.locator('.vxa-menu').innerText(), /Download HTML file/);
      await shot('phone-more-menu');
      await page.keyboard.press('Escape');
      await shot('phone-viewer');
      await page.setViewportSize({ width: 1440, height: 900 });
      await close();
    });

    await t.test('no request left for the network except the stubbed CDNs', () => {
      for (const url of external) assert.match(url, /^https:\/\/(?:esm\.sh|cdn\.jsdelivr\.net)\//, url);
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
