// node --test plugins/coder/coder-devbox/index.test.mjs: the bundle against the
// environments bundle of the runners plugin (plugins/runners/environments), with a stand-in door.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import Schema from '@deepseek-ai/schemastery'

import { Config, DEVBOX_TEMPLATE_PATH, TEMPLATES_PATH, apply, askDevbox, environmentName, choiceFile, ensureKey, makeSandbox, readDevboxChoice, readDevboxTemplate, registerTemplateRoutes, sandboxRepo, statusOf, valuesOf, writeKnownHosts } from './index.js'

const HOSTKEY = `ssh-ed25519 ${'C'.repeat(68)}`
const hasKeygen = (() => { try { execFileSync('sh', ['-c', 'command -v ssh-keygen'], { stdio: 'ignore' }); return true } catch { return false } })()

test('ensureKey: made once, 0700 folder, the public line answered', { skip: !hasKeygen && 'no ssh-keygen' }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devbox-key-'))
  const a = await ensureKey({ home })
  const b = await ensureKey({ home })
  assert.equal(a.identityFile, path.join(home, '.ssh', 'id_vertex_coder'))
  assert.match(a.publicKey, /^ssh-ed25519 \S+ vertex-harness coder dev box$/)
  assert.equal(a.publicKey, b.publicKey)
  assert.equal(fs.statSync(path.join(home, '.ssh')).mode & 0o777, 0o700)
})

test('writeKnownHosts: replaces the line of the same host and port, keeps the others, refuses junk', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devbox-kh-'))
  fs.mkdirSync(path.join(home, '.ssh'))
  const file = path.join(home, '.ssh', 'known_hosts')
  fs.writeFileSync(file, `github.com ssh-ed25519 AAAA\n[coder-ada-devbox]:2222 ssh-ed25519 OLD\n`)
  assert.equal(await writeKnownHosts(home, `[coder-ada-devbox]:2222 ${HOSTKEY}`), true)
  assert.equal(fs.readFileSync(file, 'utf8'), `github.com ssh-ed25519 AAAA\n[coder-ada-devbox]:2222 ${HOSTKEY}\n`)
  assert.equal(await writeKnownHosts(home, `[coder-ada-devbox]:2222 ${HOSTKEY}`), false)
  await assert.rejects(writeKnownHosts(home, 'evil.com ssh-ed25519 AAAA\n* ssh-rsa X'), /not one/)
  // Several at once: none lost.
  await Promise.all(['a', 'b', 'c', 'd'].map((n) => writeKnownHosts(home, `[coder-ada-sbx-${n}]:2222 ${HOSTKEY}`)))
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  assert.equal(lines.length, 6)
})

test('askDevbox: the door with its key; its refusal said; a slow start said as such', async () => {
  let asked
  const box = await askDevbox({ url: 'http://127.0.0.1:1/coder', token: 't', publicKey: 'pk', fetch: async (url, init) => { asked = { url, init }; return Response.json({ host: 'h', knownHosts: 'k' }) } })
  assert.equal(box.host, 'h')
  assert.equal(asked.url, 'http://127.0.0.1:1/coder/devbox')
  assert.equal(asked.init.headers.authorization, 'Bearer t')
  await askDevbox({ url: 'u', token: 't', publicKey: 'pk', template: 'docker-node', workspace: 'my-node', fetch: async (url, init) => { asked = { url, init }; return Response.json({ host: 'h', knownHosts: 'k' }) } })
  assert.deepEqual(JSON.parse(asked.init.body), { publicKey: 'pk', template: 'docker-node', workspace: 'my-node' })
  await assert.rejects(askDevbox({ url: 'u', token: 't', publicKey: 'pk', fetch: async () => Response.json({ error: 'There is no Coder account for x.' }, { status: 409 }) }), /no Coder account/)
  // AbortSignal.timeout does not hold the event loop: this does, while the test waits.
  const hold = setInterval(() => {}, 1000)
  await assert.rejects(askDevbox({ url: 'u', token: 't', publicKey: 'pk', waitMs: 10, fetch: (u, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))) }), /still starting/).finally(() => clearInterval(hold))
})

test('with the core: the picker gets "Coder dev box"; picking starts nothing, the first command fills in the box and its host key', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devbox-core-'))
  process.env.DSH_HOME = path.join(home, '.dsh')
  const { apply: environments } = await import('../../runners/environments/index.js')
  const provided = {}
  const routes = {}
  const injected = []
  const ctx = {
    get: (name) => { if (name === 'vertexRuntime') return {}; if (name === 'sessionController') return { resolveAgent: async (id) => ({ agent: { id: 'agent-1', session: { header: { id, cwd: home } } } }) }; if (name === 'workingDirectory') return { set: async () => {} }; throw new Error(`no ${name}`) },
    inject: (names, fn) => { injected.push({ names, fn }) },
    provide: (name, value) => { provided[name] = value },
    on: () => {},
    connection: { fetch: { register: (r) => { routes[r.path] = r } } }
  }
  environments(ctx)
  // A core from before vertex-harness gave plugins their own environments.
  if (typeof provided.vertexEnvironments?.manage !== 'function') return t.skip('this core has no vertexEnvironments.manage')
  const keygen = async (args) => {
    const file = args[args.indexOf('-f') + 1]
    fs.writeFileSync(file, 'private', { mode: 0o600 })
    fs.writeFileSync(`${file}.pub`, `ssh-ed25519 ${'A'.repeat(68)} vertex-harness coder dev box\n`)
  }
  const door = []
  const fetch = async (url, init) => {
    door.push(JSON.parse(init.body))
    return Response.json({ host: 'coder-ada-devbox', port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-devbox]:2222 ${HOSTKEY}` })
  }
  // No Coder address or no token of the person's: only the status route of the plugin page.
  const before = injected.length
  apply(ctx, {}, { env: { HOME: home } })
  apply(ctx, { url: 'https://coder.test', token: '' }, { env: { HOME: home, CODER_URL: 'https://coder.test' } })
  assert.deepEqual(injected.slice(before).map((i) => i.names), [['connection'], ['connection']])
  apply(ctx, { url: 'https://coder.test', token: 'x'.repeat(32) }, { env: { HOME: home }, fetch, keygen })
  const mine = injected.find((i) => i.names.includes('vertexEnvironments'))
  mine.fn({ vertexEnvironments: provided.vertexEnvironments, on: () => {} })
  const coder = provided.vertexEnvironments.manage('coder')
  let listed
  for (let i = 0; i < 50 && !(listed = await coder.list()).length; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(listed.length, 1)
  assert.equal(listed[0].name, 'Coder dev box')
  // Named after the dev box chosen, which the sidebar shows instead of its stand-in address.
  assert.equal(environmentName({ template: 'harness-devbox', workspace: null }), 'Coder dev box')
  assert.equal(environmentName({ template: 'nuc-python', workspace: null }), 'Coder dev box · nuc-python')
  assert.equal(environmentName({ template: 'docker-dev', workspace: 'classquiz' }), 'Coder dev box · classquiz')
  assert.deepEqual(listed[0].managed, { by: 'coder', label: 'Coder' })
  assert.equal(listed[0].ssh.host, 'coder-devbox')

  const start = await (await routes['/api/environments/start'].fetch(new Request('http://x/api/environments/start', { method: 'POST', body: JSON.stringify({ id: listed[0].id }) }))).json()
  // Picking it starts nothing: the dev box is a sandbox provider, so the session's first command makes it ready.
  assert.equal(start.deferred, true)
  assert.deepEqual(door, [])
  await provided.vertexEnvironments.bindSession('s-1', listed[0].id)
  // That first command: the plugin fills in the box and its host key, then the checks fail here (no runtime-tools in this test).
  await assert.rejects(provided.vertexEnvironments.readyForSession('s-1'), /runtime-tools/)
  // No template chosen: harness-devbox.
  assert.deepEqual(door, [{ publicKey: `ssh-ed25519 ${'A'.repeat(68)} vertex-harness coder dev box`, template: 'harness-devbox' }])
  const [after] = await coder.list()
  assert.deepEqual(after.ssh, { host: 'coder-ada-devbox', user: 'coder', root: '/home/coder/workspace', port: 2222, identityFile: path.join(home, '.ssh', 'id_vertex_coder') })
  assert.equal(fs.readFileSync(path.join(home, '.ssh', 'known_hosts'), 'utf8'), `[coder-ada-devbox]:2222 ${HOSTKEY}\n`)
})

test('makeSandbox: asks for the workspace, follows its steps, comes back after a restart of the program, and writes its host key', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devbox-sbx-'))
  const keygen = async (args) => {
    const file = args[args.indexOf('-f') + 1]
    fs.writeFileSync(file, 'private', { mode: 0o600 })
    fs.writeFileSync(`${file}.pub`, `ssh-ed25519 ${'A'.repeat(68)} vertex-harness coder dev box\n`)
  }
  const said = []
  const answers = [
    { state: 'starting', step: 'Building the workspace (about two minutes)' },
    { state: 'none' },
    { state: 'starting', step: 'Starting the workspace' },
    { state: 'ready', ssh: { host: 'coder-ada-sbx-k1k1k1', port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-sbx-k1k1k1]:2222 ${HOSTKEY}`, workspace: 'ada/sbx-k1k1k1' } }
  ]
  const fetch = async (url, init) => {
    said.push(`${new URL(url).pathname} ${init.body}`)
    return Response.json(answers.shift())
  }
  const steps = []
  const made = await makeSandbox({ url: 'http://door/coder', token: 't', key: 'k1k1k1', home, keygen, fetch, onStep: (s) => steps.push(s), wait: async () => {} })
  assert.deepEqual(made, { ssh: { host: 'coder-ada-sbx-k1k1k1', port: 2222, user: 'coder', root: '/home/coder/workspace', identityFile: path.join(home, '.ssh', 'id_vertex_coder') }, workspace: 'ada/sbx-k1k1k1' })
  assert.deepEqual(said.map((l) => l.split(' ')[0]), ['/coder/sandbox/act', '/coder/sandbox/state', '/coder/sandbox/act', '/coder/sandbox/state'])
  assert.deepEqual(steps, ['Building the workspace (about two minutes)', 'Starting the workspace'])
  assert.equal(fs.readFileSync(path.join(home, '.ssh', 'known_hosts'), 'utf8'), `[coder-ada-sbx-k1k1k1]:2222 ${HOSTKEY}\n`)
  const failing = async () => Response.json({ state: 'failed', error: 'Coder has no harness-devbox template.' })
  await assert.rejects(makeSandbox({ url: 'http://door/coder', token: 't', key: 'k1k1k1', home, keygen, fetch: failing, wait: async () => {} }), /no harness-devbox template/)
  // The session's first repository goes along: the program names the workspace after it.
  const bodies = []
  const ready = async (url, init) => { bodies.push(JSON.parse(init.body)); return Response.json(answers.length ? answers.shift() : { state: 'ready', ssh: { host: 'coder-ada-webshop-aabbccdd', port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-webshop-aabbccdd]:2222 ${HOSTKEY}`, workspace: 'ada/webshop-aabbccdd' } }) }
  await makeSandbox({ url: 'http://door/coder', token: 't', key: 'aabbccddeeff', repos: ['acme/webshop', 'acme/tools'], home, keygen, fetch: ready, wait: async () => {} })
  assert.equal(bodies[0].repo, 'acme/webshop')
  assert.equal(bodies[0].template, undefined, 'harness-devbox: nothing to say')
  await makeSandbox({ url: 'http://door/coder', token: 't', key: 'aabbccddeeff', template: 'docker-node', home, keygen, fetch: ready, wait: async () => {} })
  assert.equal(bodies.at(-1).template, 'docker-node')
  assert.equal(sandboxRepo(['../x']), '')
  assert.equal(sandboxRepo(undefined), '')
})

test('with the core: the picker offers sandboxes, and archiving the session deletes its workspace', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devbox-sbx-core-'))
  process.env.DSH_HOME = path.join(home, '.dsh')
  const { apply: environments } = await import(`../../runners/environments/index.js?sbx=${Date.now()}`)
  const provided = {}
  const routes = {}
  const injected = []
  const listeners = {}
  const ctx = {
    get: (name) => { if (name === 'vertexRuntime') return {}; throw new Error(`no ${name}`) },
    inject: (names, fn) => { injected.push({ names, fn }) },
    provide: (name, value) => { provided[name] = value },
    on: (name, fn) => { listeners[name] = fn },
    connection: { fetch: { register: (r) => { routes[r.path] = r } } }
  }
  environments(ctx)
  if (typeof provided.vertexEnvironments?.manage?.('coder')?.sandbox !== 'function') return t.skip('this core has no sandboxes')
  const keygen = async (args) => {
    const file = args[args.indexOf('-f') + 1]
    fs.writeFileSync(file, 'private', { mode: 0o600 })
    fs.writeFileSync(`${file}.pub`, `ssh-ed25519 ${'A'.repeat(68)} vertex-harness coder dev box\n`)
  }
  const door = []
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    door.push(`${new URL(url).pathname} ${body.action ?? ''}`.trim())
    if (new URL(url).pathname.endsWith('/devbox')) return Response.json({ host: 'coder-ada-devbox', port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-devbox]:2222 ${HOSTKEY}` })
    if (body.action === 'delete') return Response.json({ state: 'deleted', deleted: true })
    return Response.json({ state: 'ready', ssh: { host: `coder-ada-sbx-${body.key}`, port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-sbx-${body.key}]:2222 ${HOSTKEY}`, workspace: `ada/sbx-${body.key}` } })
  }
  apply(ctx, { url: 'https://coder.test', token: 'x'.repeat(32) }, { env: { HOME: home }, fetch, keygen })
  injected.find((i) => i.names.includes('vertexEnvironments')).fn({ vertexEnvironments: provided.vertexEnvironments, on: () => {} })
  const call = async (p, body) => (await routes[p].fetch(new Request(`http://x${p}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}))).json()
  let state
  for (let i = 0; i < 50 && !(state = await call('/api/environments/state')).options.sandbox?.coder; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(state.options.sandbox, { coder: { label: 'Coder' }, mac: true })
  // The workspace is made; the check that follows needs ssh to reach it, which this test has not:
  // the sandbox fails and its workspace is deleted at once.
  let s = await call('/api/environments/start', { sandbox: true, repos: ['acme/web'] })
  for (let i = 0; i < 200 && s.sandbox?.state === 'creating'; i++) { await new Promise((resolve) => setTimeout(resolve, 25)); s = await call('/api/environments/start', { sandbox: { key: s.sandbox.key } }) }
  assert.equal(s.sandbox.state, 'failed', JSON.stringify(s))
  for (let i = 0; i < 50 && !door.includes('/sandbox/act delete'); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(door.filter((d) => d.includes('sandbox')), ['/sandbox/act create', '/sandbox/act delete'])
  // Sandboxes are not in the picker's list.
  assert.ok((await call('/api/environments/state')).environments.every((e) => !e.sandbox))
  assert.ok(typeof listeners['workspace/session-archived'] === 'function')
})

test('Config: every field is volatile, so the Settings section of the plugin page can write it', () => {
  const schema = new Schema(Config.toJSON())
  for (const field of ['url', 'token', 'maxSandboxes']) assert.equal(schema.dict[field].meta.volatile, true, field)
  assert.equal(schema.dict.token.meta.role, 'secret')
})

test('valuesOf: volatile references and plain values, trimmed; a missing field falls back to its variable', () => {
  const ref = (value) => ({ get: () => value })
  const env = { CODER_URL: 'https://env.example', CODER_TOKEN: 'env-token', CODER_MAX_SANDBOXES: '2' }
  assert.deepEqual(valuesOf({ url: ref(' https://coder.example '), token: ref('t'), maxSandboxes: ref(6) }, env), { url: 'https://coder.example', token: 't', maxSandboxes: 6 })
  assert.deepEqual(valuesOf({ url: 'https://plain.example', token: '' }, env), { url: 'https://plain.example', token: '', maxSandboxes: 2 })
  assert.deepEqual(valuesOf({}, env), { url: 'https://env.example', token: 'env-token', maxSandboxes: 2 })
  assert.deepEqual(valuesOf({ maxSandboxes: ref(0) }, {}), { url: '', token: '', maxSandboxes: 4 })
})

test('statusOf: what is set, never the token, and whether Coder takes it', async () => {
  const token = 'tok-0123456789abcdefghijklmnop'
  const seen = []
  const fetch = async (url, init) => {
    seen.push([url, init.headers['coder-session-token']])
    return init.headers['coder-session-token'] === token
      ? new Response(JSON.stringify({ username: 'ada', status: 'active' }), { status: 200 })
      : new Response(JSON.stringify({ message: 'Invalid session token' }), { status: 401 })
  }
  const none = await statusOf({ url: '', token: '', maxSandboxes: 4 }, { fetch })
  assert.deepEqual([none.tokenSet, none.account, none.error, seen.length], [false, undefined, undefined, 0])
  const ok = await statusOf({ url: 'https://coder.example', token, maxSandboxes: 4 }, { fetch })
  assert.equal(ok.account, 'ada')
  assert.equal(ok.tokenSet, true)
  assert.equal(JSON.stringify(ok).includes(token), false)
  assert.deepEqual(seen[0], ['https://coder.example/api/v2/users/me', token])
  const bad = await statusOf({ url: 'https://coder.example', token: 'wrong-0123456789abcdefgh', maxSandboxes: 4 }, { fetch })
  assert.match(bad.error, /HTTP 401.*Invalid session token/)
  assert.equal(bad.account, undefined)
})

test('dev box template: the routes list every template, which are reached through Coder, keep the choice, refuse unknown ones', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coder-choice-'))
  const env = { HOME: home }
  const routes = {}
  const list = async () => [
    { name: 'docker-node', displayName: 'Node.js on the VPS', description: 'Node', icon: '', project: true, devbox: true },
    { name: 'harness-devbox', displayName: 'harness-devbox', description: '', icon: '', project: false, devbox: true },
    { name: 'nas-node', displayName: 'Node.js on the NAS', description: '', icon: '', project: true, devbox: false }
  ]
  registerTemplateRoutes({ connection: { fetch: { register: (r) => { routes[r.path] = r } } } }, { list, env })
  for (const r of Object.values(routes)) assert.equal(r.requestBody, 'buffered', r.path)
  const get = async () => (await routes[TEMPLATES_PATH].fetch(new Request(`http://dsh${TEMPLATES_PATH}`))).json()
  const post = async (body) => {
    const res = await routes[DEVBOX_TEMPLATE_PATH].fetch(new Request(`http://dsh${DEVBOX_TEMPLATE_PATH}`, { method: 'POST', body: JSON.stringify(body) }))
    return { status: res.status, body: await res.json() }
  }
  const first = await get()
  assert.equal(first.template, 'harness-devbox')
  assert.deepEqual(first.templates.map((t) => [t.name, t.direct]), [['docker-node', true], ['harness-devbox', true], ['nas-node', false]])
  assert.equal((await post({ template: 'rust' })).status, 400)
  assert.equal((await post({ template: '../x' })).status, 400)
  assert.equal((await readDevboxTemplate(env)), 'harness-devbox')
  assert.deepEqual(await post({ template: 'docker-node' }), { status: 200, body: { template: 'docker-node', workspace: null, direct: true } })
  assert.equal(await readDevboxTemplate(env), 'docker-node')
  assert.equal(fs.statSync(choiceFile(env)).mode & 0o777, 0o600)
  assert.equal((await get()).template, 'docker-node')
  assert.equal((await post({ template: '' })).body.template, 'harness-devbox')
  // Coder not answering: the choice is still said, with why there is no list.
  // A template on another Docker host: kept, reached through Coder.
  assert.deepEqual(await post({ template: 'nas-node' }), { status: 200, body: { template: 'nas-node', workspace: null, direct: false } })
  assert.deepEqual(await readDevboxChoice(env), { template: 'nas-node', workspace: null, direct: false })
  await post({ template: '' })
  // One of the person's existing workspaces, of any template.
  const workspaces = async () => [
    { name: 'my-node', template: 'docker-node', templateDisplayName: 'Node.js on the VPS', status: 'stopped', devbox: true, project: true },
    { name: 'nas-thing', template: 'nas-node', templateDisplayName: 'Node.js on the NAS', status: 'running', devbox: false, project: true }
  ]
  let changes = 0
  registerTemplateRoutes({ connection: { fetch: { register: (r) => { routes[r.path] = r } } } }, { list, workspaces, env, onChange: async () => { changes += 1 } })
  assert.deepEqual((await get()).workspaces.map((w) => [w.name, w.direct]), [['my-node', true], ['nas-thing', false]])
  assert.equal((await post({ workspace: 'not-mine' })).status, 400)
  assert.equal((await post({ workspace: 'Bad Name' })).status, 400)
  assert.deepEqual(await post({ workspace: 'my-node' }), { status: 200, body: { template: 'docker-node', workspace: 'my-node', direct: true } })
  assert.deepEqual(await readDevboxChoice(env), { template: 'docker-node', workspace: 'my-node', direct: true })
  assert.equal((await get()).workspace, 'my-node')
  // The environment is told at once (what sessions start from, its destination found again).
  assert.equal(changes, 1)
  assert.deepEqual((await post({ workspace: 'nas-thing' })).body, { template: 'nas-node', workspace: 'nas-thing', direct: false })
  assert.equal(changes, 2)
  // Choosing a template again drops the workspace.
  await post({ template: 'docker-node' })
  assert.deepEqual(await readDevboxChoice(env), { template: 'docker-node', workspace: null, direct: true })
  await post({ template: '' })
  registerTemplateRoutes({ connection: { fetch: { register: (r) => { routes[r.path] = r } } } }, { list: async () => { throw new Error('Coder does not answer') }, env })
  assert.deepEqual(await get(), { template: 'harness-devbox', workspace: null, default: 'harness-devbox', templates: [], workspaces: [], error: 'Coder does not answer' })
})
