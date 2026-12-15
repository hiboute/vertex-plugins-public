// The "Coder workspace" card on the real Projects page of the core (vertex-core project-memory), in
// Chromium with real React: the project's routes and this bundle's routes run for real, only the
// plugin's program (the door) is stood in for. CARD_SHOTS=<dir> also saves screenshots.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { readDevboxChoice, readDevboxTemplate, registerTemplateRoutes } from './index.js'
import { createProjectCard, registerProjectRoutes } from './project.js'

test('Coder workspace card: create, the steps of a start, ready with its buttons, instructions changed, phone', async (t) => {
  const deps = process.env.VERTEX_BROWSER_DEPS
  const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url)
  const core = fileURLToPath(new URL('../../projects/project-memory/', import.meta.url))
  const { apply } = await import(join(core, 'index.js'))
  const { chromium } = require('playwright-core')
  const reactRoot = dirname(require.resolve('react/package.json'))
  const domRoot = dirname(require.resolve('react-dom/package.json'))
  let modernReact = null
  try { await access(join(reactRoot, 'umd/react.development.js')) } catch {
    const { build } = require('esbuild')
    modernReact = (await build({ stdin: { contents: 'import React from "react";import {createRoot} from "react-dom/client";window.React=React;window.ReactDOM={createRoot};', resolveDir: deps ? dirname(deps) : process.cwd() }, bundle: true, write: false, format: 'iife', nodePaths: deps ? [deps] : [], define: { 'process.env.NODE_ENV': '"development"' } })).outputFiles[0].text
  }
  const here = dirname(fileURLToPath(import.meta.url))
  const temp = await mkdtemp(join(tmpdir(), 'coder-card-ui-'))
  const shots = process.env.CARD_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const routes = new Map()
  const provided = {}
  const ctx = {
    connection: { fetch: { register: (route) => routes.set(route.path, route) } },
    on () {},
    provide: (name, value) => { provided[name] = value },
    get: (name) => name === 'workspaceRegistry' ? { list: () => [], create: async (path, title) => ({ id: 'ws-1', path, title }) } : name === 'sessionController' ? { list: async () => ({ items: [] }) } : undefined
  }
  apply(ctx, { home: join(temp, 'state'), projectsHome: join(temp, 'home', 'projects') })
  if (!provided.projectKnowledge) return t.skip('this core does not provide projectKnowledge')

  // The templates of the person's Coder: the VPS and NAS ones take a project, the dev box's does not.
  const TEMPLATES = [
    { name: 'docker-node', displayName: 'Node.js on the VPS + Claude Code', description: 'Node.js LTS, npm, pnpm, Yarn.', icon: '', project: true, devbox: true },
    { name: 'harness-devbox', displayName: 'harness-devbox', description: '', icon: '', project: false, devbox: true },
    { name: 'nas-python', displayName: 'Python on the NAS + Claude Code', description: 'Same as docker-python, but on the NAS.', icon: '', project: true, devbox: false }
  ]
  // The person's existing workspaces: one of a project template that can also be a dev box, one on the NAS.
  const MINE = [
    { name: 'my-api', template: 'docker-node', templateDisplayName: 'Node.js on the VPS + Claude Code', status: 'stopped', project: true, devbox: true },
    { name: 'nas-lab', template: 'nas-python', templateDisplayName: 'Python on the NAS + Claude Code', status: 'running', project: true, devbox: false }
  ]
  // The plugin's program, stood in for: a workspace that starts in a few reads.
  const coder = { w: null, reads: 0 }
  const view = () => {
    const w = coder.w
    if (!w) return { exists: false, busy: null, lastError: null }
    const phase = Math.min(4, coder.reads)
    const s = (label, i) => ({ label, state: phase > i ? 'done' : phase === i ? 'running' : 'todo' })
    const ready = phase >= 4
    return {
      exists: true, name: w.name, owner: 'ada', template: w.template, stack: 'Node', status: phase >= 2 ? 'running' : 'starting', transition: 'start',
      state: ready ? 'ready' : 'starting', error: null, outdated: false, stopsAt: ready ? '2026-11-29T23:00:00Z' : null,
      steps: [s(`Workspace ${w.name} made (Node)`, 0), s('Container started', 1), s('Agent connected', 2), s('Repository, dotfiles and project context set up', 3)],
      repoUrl: w.repoUrl, claudeAccount: 'spark', dotfilesUri: w.dotfilesUri, contextSent: w.context,
      links: { workspace: `https://coder.test/@ada/${w.name}`, vscode: `https://coder.test/@ada/${w.name}.main/apps/code-server/`, claude: `https://coder.test/@ada/${w.name}.main/apps/claude/`, terminal: `https://coder.test/@ada/${w.name}.main/terminal` },
      busy: null, lastError: null
    }
  }
  const door = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith('/templates')) return Response.json({ templates: TEMPLATES })
    if (url.endsWith('/workspaces')) return Response.json({ workspaces: MINE })
    if (url.endsWith('/project/state')) { coder.reads += 1; return Response.json(coder.w && coder.w.name !== body.name ? { exists: false, busy: null, lastError: null } : view()) }
    if (body.action === 'create') { coder.w = { ...body }; coder.reads = 0; return Response.json(view()) }
    if (body.action === 'adopt') { coder.w = { name: body.name, template: 'docker-node', repoUrl: '', context: '' }; coder.reads = 4; return Response.json(view()) }
    if (body.context !== undefined) coder.w.context = body.context
    return Response.json(view())
  }
  const git = async (args) => args[0] === '-C' ? { stdout: 'git@github.com:acme/webshop.git\n' } : { stdout: 'abc HEAD' }
  // The dev box's template routes (index.js), over the same list.
  const choiceEnv = { HOME: join(temp, 'home'), DSH_HOME: join(temp, 'dsh') }
  registerTemplateRoutes(ctx, { env: choiceEnv, list: async () => TEMPLATES, workspaces: async () => MINE })
  registerProjectRoutes(ctx, createProjectCard({ knowledge: provided.projectKnowledge, url: 'http://door/coder', token: 'k', env: { DSH_HOME: join(temp, 'dsh'), HARNESS_USER: 'ada' }, fetch: door, git }))

  // The core's git-workspace routes, as a person signed in through the server's GitHub App sees them: two pages.
  const repoPage = (n) => n === 1
    ? { repos: [{ fullName: 'acme/webshop', private: true, description: 'The shop' }, { fullName: 'acme/infra', private: true, description: 'Servers, DNS and backups' }], hasMore: true, page: 1 }
    : { repos: [{ fullName: 'ada/dotfiles', private: false, description: 'My shell setup' }, { fullName: 'ada/notes', private: false, description: '' }], hasMore: false, page: 2 }
  const repoPages = []
  let failOnce = true
  routes.set('/api/git-workspace/repos', { fetch: async (request) => { if (failOnce) { failOnce = false; return Response.json({ error: 'GitHub answered 502.' }, { status: 502 }) } const n = Number(new URL(request.url).searchParams.get('page')); repoPages.push(n); return Response.json(repoPage(n)) } })
  routes.set('/api/git-workspace/auth', { fetch: async () => Response.json({ signedIn: true, login: 'ada', source: 'stored', via: 'harness-sign-in', scopes: '' }) })

  const loader = 'window.started=[];window.__ModuleLoader__={load(entry){const plugin=entry.factory((name)=>{if(name==="react")return React;throw new Error(name)});plugin.apply({uiWorkspace:{openSession(){},startSession(){}},layout:{selectPanel(){}},slots:{inject(name,fn){fn()},register(meta,component){if(meta.name==="main"&&meta.key==="projects"){ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(component,meta.inject()))}return ()=>{}}}})}}'
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;font-family:system-ui,sans-serif"><div id="root" style="height:100vh"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script>${loader}</script><script src="/client.js"></script><script src="/card.js"></script></body></html>`
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const files = { '/react.js': join(reactRoot, 'umd/react.development.js'), '/react-dom.js': join(domRoot, 'umd/react-dom.development.js'), '/client.js': join(core, 'client.js'), '/card.js': join(here, 'client.js') }
      if (files[url.pathname]) {
        res.writeHead(200, { 'content-type': 'text/javascript' })
        res.end(modernReact && url.pathname === '/react.js' ? modernReact : modernReact && url.pathname === '/react-dom.js' ? '' : await readFile(files[url.pathname]))
        return
      }
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); return }
      const route = routes.get(url.pathname)
      if (!route) { res.writeHead(404); res.end(); return }
      const parts = []
      for await (const chunk of req) parts.push(chunk)
      const response = await route.fetch(new Request(url, { method: req.method, headers: req.headers, ...(req.method !== 'GET' ? { body: Buffer.concat(parts) } : {}) }))
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) { res.writeHead(500); res.end(String(error)) }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.getByRole('button', { name: '+ New project' }).click()
    await page.getByLabel('Name').fill('Webshop')
    await page.getByLabel('What it is about (optional)').fill('Servers, DNS and backups')
    await page.getByLabel('Instructions (optional)').fill('Answer in English. Prefer pull requests.')
    await page.getByRole('button', { name: 'Create project' }).click()
    await page.getByRole('heading', { name: 'Webshop', level: 1 }).waitFor()

    // No workspace yet: the defaults written out, one button.
    const card = page.getByRole('region', { name: 'Coder workspace' })
    await card.getByText("acme/webshop · Node.js on the VPS + Claude Code · Claude Code on the server's model · instructions, dotfiles").waitFor()
    // The person's existing workspaces of a project template, to use instead.
    const adopt = card.getByRole('combobox', { name: 'Or use one of your existing workspaces' })
    assert.deepEqual(await adopt.locator('option').allTextContents(), ['Choose a workspace', 'my-api (Node.js on the VPS + Claude Code, stopped)', 'nas-lab (Python on the NAS + Claude Code, running)'])
    assert.equal(await card.getByRole('button', { name: 'Use', exact: true }).isDisabled(), true)
    if (shots) await page.screenshot({ path: join(shots, 'card-create-desktop.png') })
    await card.getByRole('button', { name: 'Change' }).click()
    // The template: the ones of the person's Coder that can hold a project, by the name Coder shows.
    const template = card.getByRole('combobox', { name: /^Template/ })
    assert.deepEqual(await template.locator('option').allTextContents(), ['Node.js on the VPS + Claude Code', 'Python on the NAS + Claude Code'])
    assert.equal(await template.inputValue(), 'docker-node')
    await template.selectOption('nas-python')
    await card.getByText('Same as docker-python, but on the NAS.').waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'card-change-desktop.png') })

    // The repository: the person's own repositories listed (both pages), filtered as they type, picked with a click.
    const repo = card.getByRole('combobox', { name: /^Repository/ })
    await repo.click()
    const list = card.getByRole('listbox', { name: 'Your GitHub repositories' })
    // A failed load says so, and is tried again when the list opens again.
    await list.getByText('GitHub answered 502.').waitFor()
    await repo.press('Escape')
    await repo.click()
    await list.getByRole('option', { name: /ada\/notes/ }).waitFor()
    assert.deepEqual(repoPages, [1, 2])
    await list.getByText(/GitHub app you signed in with/).waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'card-repo-list-desktop.png') })
    await repo.fill('infra')
    assert.equal(await list.getByRole('option').count(), 2)
    if (shots) await page.screenshot({ path: join(shots, 'card-repo-filter-desktop.png') })
    await list.getByRole('option', { name: /acme\/infra/ }).click()
    assert.equal(await repo.inputValue(), 'https://github.com/acme/infra.git')
    assert.equal(await list.count(), 0)
    // Any other address can still be typed; Escape closes the list and keeps it.
    await repo.fill('git@gitlab.com:ada/other.git')
    await card.getByText(/None of your repositories matches/).waitFor()
    await repo.press('Enter')
    assert.equal(await repo.inputValue(), 'git@gitlab.com:ada/other.git')
    await repo.click()
    await repo.press('Escape')
    assert.equal(await repo.inputValue(), 'git@gitlab.com:ada/other.git')
    // The keyboard: down to the first match, Enter picks it; the empty row empties it.
    await repo.fill('acme/web')
    await repo.press('Enter')
    assert.equal(await repo.inputValue(), 'https://github.com/acme/webshop.git')
    await repo.click()
    await list.getByRole('option', { name: 'Empty workspace (no repository)' }).click()
    assert.equal(await repo.inputValue(), '')
    await repo.click()
    await list.getByRole('option', { name: /acme\/webshop/ }).click()
    // The dotfiles field lists the same repositories, without .git.
    const dot = card.getByRole('combobox', { name: 'Dotfiles repository (optional)' })
    await dot.fill('dotf')
    await card.getByRole('option', { name: /ada\/dotfiles/ }).click()
    assert.equal(await dot.inputValue(), 'https://github.com/ada/dotfiles')
    assert.deepEqual(repoPages, [1, 2])
    await card.getByRole('button', { name: 'Done' }).click()
    await card.getByRole('button', { name: 'Create workspace' }).click()
    assert.equal(coder.w.repoUrl, 'https://github.com/acme/webshop.git')
    assert.equal(coder.w.template, 'nas-python')
    assert.equal(coder.w.dotfilesUri, 'https://github.com/ada/dotfiles')
    assert.ok(coder.w.context.length > 100)

    // Starting: the steps in the card.
    await card.getByText('Container started').waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'card-starting-desktop.png') })
    // Ready: its buttons, in sync.
    await card.getByRole('link', { name: 'VS Code' }).waitFor({ timeout: 30_000 })
    assert.match(await card.getByRole('link', { name: 'Claude Code' }).getAttribute('href'), /^https:\/\/coder\.test\/@ada\/webshop-[0-9a-f]{6}\.main\/apps\/claude\/$/)
    await card.getByText(/In sync/).waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'card-ready-desktop.png') })

    // Instructions edited: the card says so and offers Apply.
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('textbox', { name: 'Instructions' }).fill('Answer in French.')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.reload()
    await page.getByRole('button', { name: /^Webshop Last active/ }).click()
    await card.getByRole('button', { name: 'Apply (restart)' }).waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'card-changed-desktop.png') })
    await card.getByRole('button', { name: 'Apply (restart)' }).click()
    await card.getByText(/In sync/).waitFor({ timeout: 30_000 })

    // The dev box's template, as the Coder dev box's Edit environment dialog shows it (runners' managed pane).
    await page.evaluate(() => {
      const box = document.createElement('div')
      box.id = 'devbox-pane'
      box.setAttribute('role', 'dialog')
      box.setAttribute('aria-label', 'Edit environment')
      box.style.cssText = 'position:fixed;right:16px;bottom:16px;width:420px;padding:16px;background:#fff;border:1px solid #ddd;border-radius:12px'
      document.body.append(box)
      window.ReactDOM.createRoot(box).render(window.React.createElement(window.__vxManagedEnvPanes.get('coder').Component, { environment: { managed: { by: 'coder' } } }))
    })
    const pane = page.getByRole('dialog', { name: 'Edit environment' })
    const devbox = pane.getByRole('combobox', { name: 'Dev box' })
    await devbox.waitFor()
    // Every template, then every workspace of the person's: the NAS ones are reached through Coder.
    assert.deepEqual(await devbox.locator('option').allTextContents(), ['Node.js on the VPS + Claude Code', 'harness-devbox', 'Python on the NAS + Claude Code', 'my-api (Node.js on the VPS + Claude Code, stopped)', 'nas-lab (Python on the NAS + Claude Code, running)'])
    assert.deepEqual(await devbox.locator('optgroup').evaluateAll((g) => g.map((x) => x.label)), ['A dev box made from a template', 'One of your workspaces'])
    assert.equal(await devbox.inputValue(), 't:harness-devbox')
    await devbox.selectOption('t:docker-node')
    await pane.getByText(/Saved\. The next session started here uses a Node\.js on the VPS \+ Claude Code workspace\./).waitFor()
    assert.equal(await readDevboxTemplate(choiceEnv), 'docker-node')
    await pane.getByText('Node.js LTS, npm, pnpm, Yarn.').waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'devbox-template-desktop.png') })
    await devbox.selectOption('w:my-api')
    await pane.getByText('Saved. The next session started here uses your workspace my-api.').waitFor()
    assert.deepEqual(await readDevboxChoice(choiceEnv), { template: 'docker-node', workspace: 'my-api', direct: true })
    await devbox.selectOption('w:nas-lab')
    await pane.getByText('Saved. The next session started here uses your workspace nas-lab, reached through Coder.').waitFor()
    assert.deepEqual(await readDevboxChoice(choiceEnv), { template: 'nas-python', workspace: 'nas-lab', direct: false })
    if (shots) await page.screenshot({ path: join(shots, 'devbox-workspace-desktop.png') })
    await page.evaluate(() => document.getElementById('devbox-pane').remove())

    // Unlinked from the project (Coder untouched), then one of the person's workspaces used instead.
    await card.getByRole('button', { name: 'Workspace actions' }).click()
    await card.getByRole('menuitem', { name: 'Unlink from this project (keep it in Coder)' }).click()
    const again = card.getByRole('combobox', { name: 'Or use one of your existing workspaces' })
    await again.selectOption('my-api')
    await card.getByRole('button', { name: 'Use', exact: true }).click()
    await card.getByText(/my-api/).first().waitFor()
    await card.getByRole('link', { name: 'VS Code' }).waitFor()
    assert.equal(coder.w.name, 'my-api')
    if (shots) await page.screenshot({ path: join(shots, 'card-adopted-desktop.png') })

    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    if (shots) await page.screenshot({ path: join(shots, 'card-ready-phone.png') })
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await new Promise((resolve) => server.close(resolve))
    await rm(temp, { recursive: true, force: true })
  }
})
