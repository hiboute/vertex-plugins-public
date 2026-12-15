// node --test plugins/coder/coder-devbox/project.test.mjs: the project card's routes in a dsh, with
// a stand-in projectKnowledge and a stand-in door.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'

import { createProjectCard, defaultTemplate, guessTemplate, httpsRemote, MAX_CONTEXT, packContext, registerProjectRoutes, tarOf, workspaceName } from './project.js'

/** The templates the door lists: two take a project's context, the dev box's does not. */
const TEMPLATES = [
  { name: 'docker-node', displayName: 'Node.js on the VPS', description: '', icon: '', project: true, devbox: false },
  { name: 'harness-devbox', displayName: 'harness-devbox', description: '', icon: '', project: false, devbox: true },
  { name: 'nas-python', displayName: 'Python on the NAS', description: 'On the NAS', icon: '', project: true, devbox: false }
]

const hasTar = (() => { try { execFileSync('tar', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()

test('workspaceName: <repo>-<id>, Coder-shaped, at most 32 characters, the same for the same project', () => {
  assert.equal(workspaceName('https://github.com/acme/webshop.git', 'Webshop', 'p1'), 'webshop-f64551')
  assert.equal(workspaceName('https://github.com/acme/webshop.git', 'Anything', 'p1'), 'webshop-f64551')
  assert.notEqual(workspaceName('https://github.com/acme/webshop.git', 'Webshop', 'p1', 2), 'webshop-f64551')
  assert.notEqual(workspaceName('https://github.com/acme/webshop.git', 'Webshop', 'p2'), 'webshop-f64551')
  assert.match(workspaceName('git@github.com:acme/Web_Store.git', 'x', 'p1'), /^web-store-[0-9a-f]{6}$/)
  // No repository: the project's name.
  assert.match(workspaceName('', 'Café à Paris', 'p1'), /^cafe-a-paris-[0-9a-f]{6}$/)
  assert.match(workspaceName('', '🛠️', 'p1'), /^project-[0-9a-f]{6}$/)
  const long = workspaceName(`https://github.com/o/${'a'.repeat(50)}`, 'x', 'p1')
  assert.equal(long.length, 32)
  assert.match(long, /^a+-[0-9a-f]{6}$/)
  assert.match(workspaceName('', 'x'.repeat(24) + '-y', 'p1'), /^x+-[0-9a-f]{6}$/)
  for (const n of [long, workspaceName('', '--A--b--', 'p1')]) assert.match(n, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
})

test('httpsRemote: GitHub ssh and https remotes, without credentials; anything else is none', () => {
  assert.equal(httpsRemote('git@github.com:acme/webshop.git\n'), 'https://github.com/acme/webshop.git')
  assert.equal(httpsRemote('ssh://git@github.com/acme/webshop'), 'https://github.com/acme/webshop.git')
  assert.equal(httpsRemote('https://x-access-token:abc@github.com/acme/webshop.git'), 'https://github.com/acme/webshop.git')
  assert.equal(httpsRemote('http://github.com/a/b'), '')
  assert.equal(httpsRemote('/srv/git/x'), '')
  assert.equal(httpsRemote(''), '')
})

test('guessTemplate: from the files at the root', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'card-guess-'))
  assert.equal(await guessTemplate(root), 'docker-node')
  fs.writeFileSync(path.join(root, 'go.mod'), 'module x')
  assert.equal(await guessTemplate(root), 'docker-go')
  fs.writeFileSync(path.join(root, 'package.json'), '{}')
  assert.equal(await guessTemplate(root), 'docker-universal')
  fs.rmSync(path.join(root, 'go.mod'))
  fs.writeFileSync(path.join(root, 'pyproject.toml'), '')
  fs.rmSync(path.join(root, 'package.json'))
  assert.equal(await guessTemplate(root), 'docker-python')
})

test('packContext: a tar that tar reads, files left out largest first when it does not fit', { skip: !hasTar && 'no tar' }, () => {
  const files = [{ title: 'Network map', filename: 'network-map.md', text: 'build-1 203.0.113.15' }, { title: 'notes', filename: '../../etc/passwd', text: 'x' }]
  const packed = packContext({ name: 'Webshop', instructions: 'Answer in English.', files })
  assert.equal(packed.instructions, true)
  assert.deepEqual(packed.files, ['Network map', 'notes'])
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-tar-'))
  execFileSync('tar', ['-xz', '-C', dir], { input: Buffer.from(packed.context, 'base64') })
  assert.match(fs.readFileSync(path.join(dir, 'INSTRUCTIONS.md'), 'utf8'), /^# Webshop\n\nInstructions for the project "Webshop".*\n\nAnswer in English\.\n$/s)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'knowledge')).sort(), ['etc-passwd.md', 'network-map.md'])
  assert.equal(fs.readFileSync(path.join(dir, 'knowledge', 'network-map.md'), 'utf8'), '# Network map\n\nbuild-1 203.0.113.15\n')
  // Same input, same bytes: the card compares what Coder holds with what it would send.
  assert.equal(packContext({ name: 'Webshop', instructions: 'Answer in English.', files }).context, packed.context)

  // Random text does not compress: the big file goes, the small one stays.
  const noise = (n) => Array.from({ length: n }, () => Math.random().toString(36).slice(2)).join('')
  const big = packContext({ name: 'H', instructions: '', files: [{ title: 'big', filename: 'big.txt', text: noise(12_000) }, { title: 'small', filename: 'small.txt', text: 'ok' }] })
  assert.ok(big.context.length <= MAX_CONTEXT)
  assert.deepEqual(big.left, ['big'])
  assert.deepEqual(big.files, ['small'])
  assert.equal(big.instructions, false)

  assert.deepEqual(packContext({ name: 'H', instructions: 'x', files }, { includeInstructions: false, includeFiles: false }), { context: '', instructions: false, files: [], left: [] })
  assert.equal(gunzipSync(Buffer.from(packContext({ name: 'H', instructions: 'x' }).context, 'base64')).length % 512, 0)
  assert.throws(() => tarOf([['x'.repeat(100), '']]), /too long/)
})

function harness ({ projects = {}, remote = 'git@github.com:acme/webshop.git' } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'card-'))
  const root = path.join(home, 'webshop')
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, 'package.json'), '{}')
  const project = { id: 'p1', name: 'Webshop', root, instructions: 'Answer in English.' }
  const knowledge = {
    state: async (id) => ({ project: id === 'p1' ? project : null }),
    projectContext: async (cwd) => ({ instructions: project.instructions, files: cwd === root ? [{ title: 'map', filename: 'map.md', text: 'm' }] : [] })
  }
  const coder = { workspaces: new Map(), calls: [], existing: [
    { name: 'my-api', template: 'nas-python', templateDisplayName: 'Python on the NAS', status: 'running', project: true, devbox: false },
    { name: 'devbox', template: 'harness-devbox', templateDisplayName: 'harness-devbox', status: 'running', project: false, devbox: true }
  ] }
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    const p = new URL(url).pathname.replace('/coder', '')
    coder.calls.push([p, body])
    assert.equal(init.headers.authorization, 'Bearer door-key')
    if (p === '/templates') return Response.json({ templates: TEMPLATES })
    if (p === '/workspaces') return Response.json({ workspaces: coder.existing })
    if (p === '/project/act' && body.action === 'adopt') {
      if (!coder.existing.some((w) => w.name === body.name && w.project)) return Response.json({ error: `The ${body.name} workspace cannot hold a project.` }, { status: 400 })
      const w = { exists: true, name: body.name, state: 'ready', contextSent: '', busy: null }
      coder.workspaces.set(body.name, w)
      return Response.json(w)
    }
    if (p === '/project/state') return Response.json(coder.workspaces.get(body.name) ?? { exists: false, busy: null, lastError: null })
    if (p === '/project/act' && body.action === 'create') {
      if (coder.workspaces.has(body.name) || projects.taken?.includes(body.name)) return Response.json({ error: `You already have a workspace named ${body.name}.` }, { status: 409 })
      const w = { exists: true, name: body.name, state: 'starting', contextSent: body.context, busy: null }
      coder.workspaces.set(body.name, w)
      return Response.json(w)
    }
    if (p === '/project/act') {
      const w = coder.workspaces.get(body.name)
      if (body.action === 'delete') coder.workspaces.delete(body.name)
      else if (body.context !== undefined) w.contextSent = body.context
      return Response.json(w ?? { exists: false })
    }
    return Response.json({ error: 'no' }, { status: 404 })
  }
  const git = async (args) => {
    if (args[0] === '-C') return { stdout: remote ? `${remote}\n` : '' }
    if (args[0] === 'ls-remote') { if (args[2] === 'https://github.com/ada/dotfiles') return { stdout: 'abc HEAD' }; throw new Error('not found') }
    throw new Error('unexpected git')
  }
  const card = createProjectCard({ knowledge, url: 'http://127.0.0.1:1/coder', token: 'door-key', env: { DSH_HOME: path.join(home, '.dsh'), HARNESS_USER: 'ada' }, fetch, git })
  return { card, coder, project, home }
}

test('card: defaults from the project, create, in sync until the instructions change, apply, delete', async () => {
  const { card, coder, project, home } = harness({ projects: { taken: ['webshop-f64551'] } })
  const first = await card.state('p1')
  assert.deepEqual(first.defaults, { name: 'webshop-f64551', template: 'docker-node', repoUrl: 'https://github.com/acme/webshop.git', claudeAccount: 'spark', dotfilesUri: 'https://github.com/ada/dotfiles', instructions: true, files: true })
  assert.equal(first.workspace.exists, false)
  assert.deepEqual(first.context.files, ['map'])
  // The templates a project workspace can be made of, as Coder lists them: never the dev box's.
  assert.deepEqual(first.templates.map((t) => t.name), ['docker-node', 'nas-python'])
  assert.equal(first.templates[1].displayName, 'Python on the NAS')

  // webshop-f64551 is someone else's... the person's other workspace: the next name is taken.
  const made = await card.act({ projectId: 'p1', action: 'create', choices: { ...first.defaults } })
  assert.equal(made.workspace.name, 'webshop-2c61af')
  assert.equal(made.defaults, null)
  assert.equal(made.context.current, true)
  const create = coder.calls.find(([p, b]) => p === '/project/act' && b.action === 'create' && b.name === 'webshop-2c61af')[1]
  assert.equal(create.repoUrl, 'https://github.com/acme/webshop.git')
  assert.equal(create.template, 'docker-node')
  assert.equal(create.dotfilesUri, 'https://github.com/ada/dotfiles')
  const saved = JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'coder-devbox', 'projects.json'), 'utf8'))
  assert.equal(saved.projects.p1.name, 'webshop-2c61af')
  assert.equal(fs.statSync(path.join(home, '.dsh', 'coder-devbox', 'projects.json')).mode & 0o777, 0o600)
  await assert.rejects(card.act({ projectId: 'p1', action: 'create', choices: first.defaults }), /has a workspace already/)

  project.instructions = 'Answer in French.'
  assert.equal((await card.state('p1')).context.current, false)
  assert.equal((await card.act({ projectId: 'p1', action: 'apply' })).context.current, true)
  assert.equal(coder.calls.at(-2)[1].action, 'apply')

  await card.act({ projectId: 'p1', action: 'stop' })
  assert.equal(coder.calls.filter(([, b]) => b.action === 'stop')[0][1].context, undefined)
  const gone = await card.act({ projectId: 'p1', action: 'delete' })
  assert.equal(gone.workspace.exists, false)
  assert.equal(gone.defaults.name, 'webshop-f64551')
})

test('defaultTemplate: the guess, else one of the same stack, else the first', () => {
  const list = (...names) => names.map((name) => ({ name }))
  assert.equal(defaultTemplate('docker-python', list('docker-node', 'docker-python')), 'docker-python')
  assert.equal(defaultTemplate('docker-python', list('nas-node', 'nas-python')), 'nas-python')
  assert.equal(defaultTemplate('docker-go', list('nas-node')), 'nas-node')
  assert.equal(defaultTemplate('docker-go', []), 'docker-go')
})

test('card: refusals, a workspace deleted in Coder, no remote', async () => {
  const { card, coder, project } = harness({ remote: '' })
  await assert.rejects(card.state('nope'), /Project not found/)
  await assert.rejects(card.act({ projectId: 'p1', action: 'start' }), /no workspace yet/)
  await assert.rejects(card.act({ projectId: 'p1', action: 'create', choices: { template: '' } }), /Choose a template/)
  await assert.rejects(card.act({ projectId: 'p1', action: 'create', choices: { template: 'docker-go', repoUrl: 'ftp://x/y' } }), /https address/)
  assert.equal((await card.state('p1')).defaults.repoUrl, '')
  assert.match((await card.state('p1')).defaults.name, /^webshop-[0-9a-f]{6}$/, 'no repository: the project name')
  // A project that is a folder of its own, linked to a repository: that repository, and its name.
  project.repo = 'acme/quiz'
  assert.equal((await card.state('p1')).defaults.repoUrl, 'https://github.com/acme/quiz.git')
  assert.match((await card.state('p1')).defaults.name, /^quiz-[0-9a-f]{6}$/)
  project.repo = '../x'
  assert.equal((await card.state('p1')).defaults.repoUrl, '')
  await card.act({ projectId: 'p1', action: 'create', choices: { template: 'docker-go', repoUrl: '', instructions: false, files: false } })
  assert.equal(coder.calls.at(-2)[1].context, '')
  coder.workspaces.clear()
  const after = await card.state('p1')
  assert.equal(after.workspace.exists, false)
  assert.ok(after.defaults)
})

test('routes: GET state and POST act, refusals as JSON', async () => {
  const { card } = harness()
  const routes = {}
  registerProjectRoutes({ connection: { fetch: { register: (r) => { routes[r.path] = r } } } }, card)
  for (const r of Object.values(routes)) assert.equal(r.requestBody, 'buffered', r.path)
  const state = await routes['/api/coder-workspace/state'].fetch(new Request('http://dsh/api/coder-workspace/state?projectId=p1'))
  assert.equal(state.status, 200)
  assert.equal((await state.json()).defaults.name, 'webshop-f64551')
  const bad = await routes['/api/coder-workspace/act'].fetch(new Request('http://dsh/api/coder-workspace/act', { method: 'POST', body: 'nope' }))
  assert.equal(bad.status, 400)
  const missing = await routes['/api/coder-workspace/state'].fetch(new Request('http://dsh/api/coder-workspace/state?projectId=x'))
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'Project not found.' })
})

test('card: an existing workspace of the person\'s is offered, adopted, then unlinked without touching Coder', async () => {
  const { card, coder, home } = harness()
  const first = await card.state('p1')
  // Only those of a project template, and not another project's.
  assert.deepEqual(first.workspaces.map((w) => w.name), ['my-api'])
  assert.equal(first.adopted, false)
  await assert.rejects(card.act({ projectId: 'p1', action: 'adopt', workspace: 'Bad Name' }), /Choose one of your workspaces/)
  await assert.rejects(card.act({ projectId: 'p1', action: 'adopt', workspace: 'devbox' }), /cannot hold a project/)
  const adopted = await card.act({ projectId: 'p1', action: 'adopt', workspace: 'my-api' })
  assert.equal(adopted.workspace.name, 'my-api')
  assert.equal(adopted.adopted, true)
  assert.deepEqual(adopted.workspaces, [])
  const saved = JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'coder-devbox', 'projects.json'), 'utf8'))
  assert.equal(saved.projects.p1.adopted, true)
  await assert.rejects(card.act({ projectId: 'p1', action: 'adopt', workspace: 'my-api' }), /has a workspace already/)
  const before = coder.calls.length
  const forgotten = await card.act({ projectId: 'p1', action: 'forget' })
  assert.equal(forgotten.workspace.exists, false)
  assert.ok(forgotten.defaults)
  // Forget asked nothing of Coder: the workspace is still there, and offered again.
  assert.ok(!coder.calls.slice(before).some(([p]) => p === '/project/act'))
  assert.deepEqual(forgotten.workspaces.map((w) => w.name), ['my-api'])
})
