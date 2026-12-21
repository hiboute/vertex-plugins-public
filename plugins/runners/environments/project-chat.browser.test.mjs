// A project chat (project-threads' coordinator preset) is a blank session too until its first
// message. The picker leaves it alone: no chips, and the place and repository kept from the last
// new session are not applied to it (they used to open another session in its place). A blank
// session in another preset still gets them.
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node --test environments/project-chat.browser.test.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));

async function run(preset, source = {mode: 'git', repo: 'acme/infra'}) {
  const deps = process.env.VERTEX_BROWSER_DEPS;
  const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
  const {chromium} = require('playwright-core');
  const {build} = require('esbuild');
  const shell = `import React from 'react';import * as ReactDOM from 'react-dom';import{createRoot}from'react-dom/client';
const dicts={};let Picker=null,inject=null;
const ctx={effect(fn){fn()},locale:{register(ns,l,d){dicts[l]=d;return()=>{}},bind:()=>(k,v={})=>String(dicts.en[k]??k).replace(/\\{(\\w+)\\}/g,(_,n)=>v[n])},
slots:{inject(name,fn){return fn()},register(slot,C){if(slot.name==='conversation.hero.options'){Picker=C;inject=slot.inject}return()=>{}}},
uiWorkspace:{openWorkspace:async(id)=>{window.opened.push(id)}}};
window.opened=[];
localStorage.setItem('vertex.environments.source',JSON.stringify({default:${JSON.stringify(source)}}));
window.__ModuleLoader__={load(def){def.factory((n)=>{if(n==='react')return React;if(n==='react-dom')return ReactDOM;throw Error(n)}).apply(ctx)}};
window.__mount=()=>{const sessions={byId:{s1:{blank:true,cwd:'/data/home/projects/probe',projectionValues:{agentPreset:${JSON.stringify(preset)}}}}};const useSessions=(sel)=>sel(sessions);
createRoot(document.getElementById('slot')).render(React.createElement(Picker,{sessionId:'s1',useSessions,...inject()}))};
`;
  const client = await readFile(join(here, 'client.js'), 'utf8');
  const bundle = (await build({stdin: {contents: shell + client + '\nwindow.__mount();', resolveDir: here}, bundle: true, write: false, format: 'iife', nodePaths: deps ? [deps] : [], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;
  const html = `<!doctype html><body><div data-composer-seat><div class="composerStack"><div class="ConversationRoot_heroWorkspaceRow_x"><button type="button" data-testid="dsh-folder">probe</button><div><div id="slot"></div></div></div><div class="inputbar"><textarea></textarea></div></div></div><script src="/client.js"></script>`;
  const starts = [], binds = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const parts = []; for await (const chunk of req) parts.push(chunk);
    const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : null;
    const json = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
    if (url.pathname === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(html); return; }
    if (url.pathname === '/client.js') { res.writeHead(200, {'content-type': 'text/javascript'}); res.end(bundle); return; }
    if (url.pathname === '/api/environments/state') return json(200, {environments: [], options: {home: '/data/home'}, recentRepos: [], defaultModes: ['folder', 'git']});
    if (url.pathname === '/api/environments/session') return json(200, {binding: null});
    if (url.pathname === '/api/environments/start') { starts.push(body); return json(200, {environment: null, workspaceId: 'ws-git', path: '/data/home/repos/acme/infra', worktree: true, cloned: []}); }
    if (url.pathname === '/api/environments/bind') { binds.push(body); return json(200, {binding: null}); }
    return json(404, {error: 'no route'});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage']});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    for (let i = 0; i < 30 && !starts.length; i++) await page.waitForTimeout(50);
    await page.waitForTimeout(300);
    const result = {starts, binds, opened: await page.evaluate(() => window.opened), chip: await page.getByTestId('env-chip').count(), folderShown: await page.getByTestId('dsh-folder').isVisible(), line: (await page.locator('.env-line').allTextContents()).join('')};
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await browser?.close();
    server.close();
  }
}

test('a project chat keeps its place: no chips, no repository from last time', async () => {
  const r = await run('coordinator');
  assert.equal(r.chip, 0);
  assert.deepEqual(r.starts, []);
  assert.deepEqual(r.binds, []);
  assert.deepEqual(r.opened, []);
  assert.ok(r.folderShown);
});

test('a blank session in another preset still gets the repository picked last time', async () => {
  const r = await run('standard');
  assert.equal(r.chip, 1);
  assert.equal(r.starts.length, 1);
  assert.equal(r.starts[0].git.repo, 'acme/infra');
  assert.deepEqual(r.opened, ['ws-git']);
});

test('a chat works on no files: no chips, no line about the folder, no repository from last time', async () => {
  const r = await run('chat');
  assert.equal(r.chip, 0);
  assert.deepEqual(r.starts, []);
  assert.deepEqual(r.opened, []);
  assert.equal((await run('chat', {mode: 'folder'})).line, '');
  assert.match((await run('standard', {mode: 'folder'})).line, /^Works in this folder/);
});
