// node --test plugins/coder/coder.test.mjs: the manifest, the Coder calls against a stand-in Coder,
// and the bundle's in-process Coder side (backend.mjs).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { BACKEND_URL, createBackend } from './coder-devbox/backend.mjs'
import { CoderError, coderApi, coderMe, devboxName, ensureDevbox, folderOf, listTemplates, isSandboxName, readKnownHosts, repoWorkspaceName, sandboxName, sandboxOfKey } from './coder-devbox/coder.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const KEY = `ssh-ed25519 ${'A'.repeat(68)} harness`
const OTHER = `ssh-ed25519 ${'B'.repeat(68)} old`
const HOSTKEY = `ssh-ed25519 ${'C'.repeat(68)}`

test('the manifest: no server part; each person\'s own token, never handed out', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(here, 'coder-devbox', 'package.json'), 'utf8'))
  assert.equal(pkg.vertex, undefined)
  for (const file of ['backend.mjs', 'coder.mjs', 'workspace.mjs']) assert.ok(pkg.files.includes(file), file)
  const manifest = JSON.parse(fs.readFileSync(path.join(here, 'plugin.json'), 'utf8'))
  assert.deepEqual(manifest.env, { admins: ['CODER_URL'] })
  assert.equal(manifest.secrets, undefined)
  assert.ok(!fs.existsSync(path.join(here, 'service.mjs')))
})

const TEMPLATES = [{ id: 't1', name: 'harness-devbox', active_version_id: 'v2' }, { id: 't0', name: 'other' }, { id: 't2', name: 'docker-node', display_name: 'Node.js on the VPS', active_version_id: 'v3' }, { id: 't3', name: 'docker-go', display_name: 'Go on the NAS', active_version_id: 'v4' }]

function fakeCoder ({ workspaces = [], parameters = {}, metadata = `[coder-ada-devbox]:2222 ${HOSTKEY}`, me = 'active' } = {}) {
  const seen = []
  const state = { workspaces: structuredClone(workspaces), parameters: structuredClone(parameters), polls: 0 }
  const agent = (ws) => ({ id: `agent-${ws.id}`, status: ws.latest_build.status === 'running' ? 'connected' : 'disconnected', lifecycle_state: ws.latest_build.status === 'running' ? 'ready' : 'created' })
  const view = (ws) => ({ ...ws, latest_build: { ...ws.latest_build, resources: [{ agents: [agent(ws)] }] } })
  const advance = () => {
    for (const ws of state.workspaces) {
      if (ws.latest_build.status === 'starting') ws.latest_build.status = 'running'
      if (ws.latest_build.status === 'stopping') ws.latest_build.status = 'stopped'
    }
  }
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const route = `${init.method ?? 'GET'} ${u.pathname}`
    const body = init.body ? JSON.parse(init.body) : undefined
    seen.push(body ? `${route} ${JSON.stringify(body)}` : `${route}${u.search}`)
    if (init.headers['coder-session-token'] !== 'x'.repeat(32)) return json({ message: 'Unauthorized' }, 401)
    if (route === 'GET /api/v2/users/me') return json({ id: 'u1', username: 'ada', status: me })
    const byName = /^GET \/api\/v2\/users\/ada\/workspace\/([^/]+)$/.exec(route)
    if (byName) { const w = state.workspaces.find((x) => x.name === byName[1]); return w ? json(view(w)) : json({ message: 'not found' }, 404) }
    if (route.startsWith('GET /api/v2/users/')) return json({ message: 'not found' }, 404)
    if (route === 'GET /api/v2/templates') return json(TEMPLATES)
    // docker-node (v3) was pushed with harness_network: it takes the key; docker-go (v4) does not.
    const version = /^GET \/api\/v2\/templateversions\/([^/]+)\/rich-parameters$/.exec(route)
    if (version) return json(({ v2: ['harness_ssh_key'], v3: ['repo', 'harness_context', 'harness_ssh_key'], v4: ['repo', 'harness_context'] }[version[1]] ?? []).map((name) => ({ name })))
    if (route === 'GET /api/v2/workspaces') return json({ workspaces: state.workspaces.map(view) })
    if (route === 'POST /api/v2/users/ada/workspaces') {
      const ws = { id: `w${state.workspaces.length + 1}`, name: body.name, owner_name: 'ada', template_id: body.template_id, template_name: TEMPLATES.find((t) => t.id === body.template_id)?.name, latest_build: { id: 'b1', status: 'starting' } }
      state.workspaces.push(ws)
      state.parameters.b1 = body.rich_parameter_values
      return json(view(ws), 201)
    }
    const ws = state.workspaces.find((w) => u.pathname === `/api/v2/workspaces/${w.id}` || u.pathname.startsWith(`/api/v2/workspaces/${w.id}/`))
    if (route === `GET /api/v2/workspaces/${ws?.id}`) { advance(); return json(view(ws)) }
    if (route === `POST /api/v2/workspaces/${ws?.id}/builds`) {
      const id = `b${seen.length}`
      // Like Coder: a build keeps the parameters of the one before, but those it is given.
      const before = state.parameters[ws.latest_build.id] ?? []
      ws.latest_build = { id, status: body.transition === 'start' ? 'starting' : body.transition === 'delete' ? 'deleting' : 'stopping' }
      const given = body.rich_parameter_values ?? []
      state.parameters[id] = [...before.filter((p) => !given.some((g) => g.name === p.name)), ...given]
      return json({ id })
    }
    const build = /^GET \/api\/v2\/workspacebuilds\/([^/]+)\/parameters$/.exec(route)
    if (build) return json(state.parameters[build[1]] ?? [])
    if (/^GET \/api\/v2\/workspaceagents\/[^/]+\/watch-metadata$/.test(route)) {
      const events = [
        `event: data\ndata: ${JSON.stringify([{ description: { key: '1_known_hosts' }, result: { value: '' } }])}\n\n`,
        `event: ping\ndata: \n\n`,
        `event: data\ndata: ${JSON.stringify([{ description: { key: '0_harness_ssh' }, result: { value: 'host' } }, { description: { key: '1_known_hosts' }, result: { value: `${metadata}\n` } }])}\n\n`
      ]
      return new Response(new ReadableStream({ start (c) { for (const e of events) c.enqueue(new TextEncoder().encode(e)); c.close() } }), { headers: { 'content-type': 'text/event-stream' } })
    }
    return json({ message: `no route ${route}` }, 500)
  }
  return { fetch, seen, state }
}
const quick = { wait: async () => {}, pollMs: 0, reach: async () => true }
const apiOf = (coder) => coderApi({ url: 'https://coder.test', token: 'x'.repeat(32), fetch: coder.fetch })
const backendOf = (coder, options = {}) => createBackend({ url: 'https://coder.test', token: 'x'.repeat(32), fetch: coder.fetch, ...options })
/** One route of the backend, as {status, body}, the way its fetch function answers it. */
const askOf = (backend) => async (p, body) => {
  const res = await backend.fetch(`${BACKEND_URL}${p}`, { method: 'POST', body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}

test('coderMe: the token\'s own account; a suspended one or a bad token in a sentence', async () => {
  assert.equal((await coderMe(apiOf(fakeCoder()))).username, 'ada')
  await assert.rejects(coderMe(apiOf(fakeCoder({ me: 'suspended' }))), (e) => e instanceof CoderError && e.status === 409 && /suspended/.test(e.message))
  await assert.rejects(coderMe(coderApi({ url: 'https://coder.test', token: 'y'.repeat(32), fetch: fakeCoder().fetch })), (e) => e.status === 503 && /HTTP 401/.test(e.message))
  assert.throws(() => coderApi({ url: 'https://coder.test', token: '' }), /Your Coder token is not set/)
})

test('ensureDevbox: none yet, so one is made with the key, waited for, and its host key read', async () => {
  const coder = fakeCoder()
  const box = await ensureDevbox(apiOf(coder), { username: 'ada' }, KEY, quick)
  assert.deepEqual(box, { host: 'coder-ada-devbox', port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-devbox]:2222 ${HOSTKEY}`, workspace: 'ada/devbox' })
  const made = coder.seen.find((s) => s.startsWith('POST /api/v2/users/ada/workspaces'))
  assert.match(made, /"template_id":"t1","name":"devbox","rich_parameter_values":\[\{"name":"harness_ssh_key","value":"ssh-ed25519 A+ harness"\}\]/)
})

test('ensureDevbox: a dev box of another template is its own workspace, devbox-<template>; one without the key parameter is reached through Coder', async () => {
  const coder = fakeCoder({ workspaces: [{ id: 'w9', name: 'devbox', owner_name: 'ada', template_id: 't1', template_name: 'harness-devbox', latest_build: { id: 'b0', status: 'running' } }], metadata: `[coder-ada-devbox-docker-node]:2222 ${HOSTKEY}` })
  const box = await ensureDevbox(apiOf(coder), { username: 'ada' }, KEY, { ...quick, template: 'docker-node' })
  assert.deepEqual(box, { host: 'coder-ada-devbox-docker-node', port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: `[coder-ada-devbox-docker-node]:2222 ${HOSTKEY}`, workspace: 'ada/devbox-docker-node' })
  assert.match(coder.seen.find((s) => s.startsWith('POST /api/v2/users/ada/workspaces')), /"template_id":"t2","name":"devbox-docker-node"/)
  // The harness-devbox dev box was left alone.
  assert.ok(!coder.seen.some((s) => s.startsWith('POST /api/v2/workspaces/w9/')))
  // docker-go takes no key: made without it, no sshd waited for, no host key read; sessions go through Coder.
  const go = fakeCoder()
  let reached = 0
  const far = await ensureDevbox(apiOf(go), { username: 'ada' }, KEY, { ...quick, reach: async () => { reached++; return true }, template: 'docker-go' })
  assert.deepEqual(far, { via: 'coder', user: 'coder', root: '/home/coder', workspace: 'ada/devbox-docker-go' })
  assert.match(go.seen.find((s) => s.startsWith('POST /api/v2/users/ada/workspaces')), /"template_id":"t3","name":"devbox-docker-go","rich_parameter_values":\[\]/)
  assert.equal(reached, 0)
  assert.ok(!go.seen.some((s) => /watch-metadata/.test(s)))
  await assert.rejects(ensureDevbox(apiOf(fakeCoder()), { username: 'ada' }, KEY, { ...quick, template: 'docker-rust' }), /Coder has no docker-rust template/)
  await assert.rejects(ensureDevbox(apiOf(fakeCoder()), { username: 'ada' }, KEY, { ...quick, template: '../x' }), /Invalid template name/)
  assert.equal(devboxName(), 'devbox')
  assert.equal(devboxName('docker-universal'), 'devbox-docker-universal')
})

test('listTemplates: what each template of the Coder can be', async () => {
  const list = await listTemplates(apiOf(fakeCoder()))
  assert.deepEqual(list.map((t) => [t.name, t.displayName, t.devbox, t.project]), [['docker-go', 'Go on the NAS', false, true], ['harness-devbox', 'harness-devbox', true, false], ['docker-node', 'Node.js on the VPS', true, true], ['other', 'other', false, false]])
})

test('ensureDevbox: a ready agent whose sshd does not answer is restarted once, then refused in a sentence', async () => {
  const running = [{ id: 'w1', name: 'devbox', owner_name: 'ada', template_name: 'harness-devbox', latest_build: { id: 'b0', status: 'running' } }]
  const params = { b0: [{ name: 'harness_ssh_key', value: KEY }] }
  // Answers only after the restart.
  let coder = fakeCoder({ workspaces: running, parameters: params })
  let probes = 0
  const box = await ensureDevbox(apiOf(coder), { username: 'ada' }, KEY, { ...quick, sshWaitMs: -1, reach: async (host, port) => { probes++; assert.equal(`${host}:${port}`, 'coder-ada-devbox:2222'); return coder.seen.some((s) => /"transition":"start"/.test(s)) } })
  assert.equal(box.host, 'coder-ada-devbox')
  assert.deepEqual(coder.seen.filter((s) => /^POST .*\/builds /.test(s)).map((s) => JSON.parse(s.slice(s.indexOf('{'))).transition), ['stop', 'start'])
  assert.ok(probes >= 2)
  // Never answers: one restart, then a sentence naming the port.
  coder = fakeCoder({ workspaces: running, parameters: params })
  await assert.rejects(ensureDevbox(apiOf(coder), { username: 'ada' }, KEY, { ...quick, sshWaitMs: -1, reach: async () => false }), (e) => e instanceof CoderError && /does not answer on port 2222/.test(e.message))
  assert.equal(coder.seen.filter((s) => /^POST .*\/builds /.test(s)).length, 2)
})

test('ensureDevbox: a stopped one is started; a running one with another key is stopped and started with this one', async () => {
  const stopped = fakeCoder({ workspaces: [{ id: 'w1', name: 'devbox', owner_name: 'ada', template_name: 'harness-devbox', outdated: true, latest_build: { id: 'b0', status: 'stopped' } }] })
  await ensureDevbox(apiOf(stopped), { username: 'ada' }, KEY, quick)
  const builds = stopped.seen.filter((s) => s.includes('/builds'))
  assert.equal(builds.length, 1)
  assert.match(builds[0], /"transition":"start".*"template_version_id":"v2"/)

  const rekey = fakeCoder({ workspaces: [{ id: 'w1', name: 'devbox', owner_name: 'ada', template_name: 'harness-devbox', latest_build: { id: 'b0', status: 'running' } }], parameters: { b0: [{ name: 'harness_ssh_key', value: OTHER }] } })
  await ensureDevbox(apiOf(rekey), { username: 'ada' }, KEY, quick)
  assert.deepEqual(rekey.seen.filter((s) => s.includes('/builds')).map((s) => JSON.parse(s.slice(s.indexOf('{'))).transition), ['stop', 'start'])

  const ready = fakeCoder({ workspaces: [{ id: 'w1', name: 'devbox', owner_name: 'ada', template_name: 'harness-devbox', latest_build: { id: 'b0', status: 'running' } }], parameters: { b0: [{ name: 'harness_ssh_key', value: KEY }] } })
  await ensureDevbox(apiOf(ready), { username: 'ada' }, KEY, quick)
  assert.equal(ready.seen.filter((s) => s.includes('/builds')).length, 0)
})

test('ensureDevbox: refusals in sentences', async () => {
  await assert.rejects(ensureDevbox(apiOf(fakeCoder()), { username: 'ada' }, 'ssh-rsa AAAA', quick), /one ssh-ed25519/)
  await assert.rejects(ensureDevbox(apiOf(fakeCoder({ metadata: `[elsewhere]:2222 ${HOSTKEY}` })), { username: 'ada' }, KEY, quick), /closed the dev box metadata/)
  const bad = coderApi({ url: 'https://coder.test', token: 'y'.repeat(32), fetch: fakeCoder().fetch })
  await assert.rejects(bad.get('/api/v2/users/me'), (e) => e.status === 503 && /HTTP 401/.test(e.message))
  assert.throws(() => coderApi({ url: 'https://u:p@coder.test', token: 'x'.repeat(32) }), /CODER_URL/)
})

test('the backend: the dev box of the token\'s account, refusals with their status', async () => {
  const coder = fakeCoder()
  const ask = askOf(backendOf(coder, { ensure: (api, user, key) => ensureDevbox(api, user, key, quick) }))
  const ok = await ask('/devbox', { publicKey: KEY })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.host, 'coder-ada-devbox')
  assert.equal((await ask('/nothing', {})).status, 404)
  // The template the person chose goes to ensureDevbox; none means harness-devbox.
  const chosen = []
  const choose = askOf(backendOf(coder, { ensure: async (api, user, key, options) => { chosen.push(options.template); return { host: 'h' } } }))
  await choose('/devbox', { publicKey: KEY })
  await choose('/devbox', { publicKey: KEY, template: 'docker-node' })
  assert.deepEqual(chosen, ['harness-devbox', 'docker-node'])
  assert.equal((await choose('/devbox', { publicKey: KEY, template: 'a b' })).status, 400)
  const bad = await backendOf(coder).fetch(`${BACKEND_URL}/devbox`, { method: 'POST', body: 'not json' })
  assert.equal(bad.status, 400)
  const refused = await askOf(createBackend({ url: 'https://coder.test', token: 'y'.repeat(32), fetch: coder.fetch }))('/devbox', { publicKey: KEY })
  assert.equal(refused.status, 503)
  assert.match(refused.body.error, /HTTP 401/)
  // The caller's signal ends the wait, not the work.
  let release
  const slow = backendOf(coder, { ensure: () => new Promise((resolve) => { release = resolve }) })
  const controller = new AbortController()
  const asked = slow.fetch(`${BACKEND_URL}/devbox`, { method: 'POST', body: JSON.stringify({ publicKey: KEY }), signal: controller.signal })
  controller.abort(new DOMException('timed out', 'TimeoutError'))
  await assert.rejects(asked, (e) => e.name === 'TimeoutError')
  await new Promise((resolve) => setTimeout(resolve, 10))
  release({ host: 'h' })
})

test('ensureDevbox: a failed look at the running box\'s key is an error, never a rebuild', async () => {
  const coder = fakeCoder({ workspaces: [{ id: 'w1', name: 'devbox', owner_name: 'ada', template_name: 'harness-devbox', latest_build: { id: 'b0', status: 'running' } }], parameters: { b0: [{ name: 'harness_ssh_key', value: KEY }] } })
  const flaky = async (url, init = {}) => new URL(url).pathname.endsWith('/parameters') ? new Response('{"message":"busy"}', { status: 503 }) : coder.fetch(url, init)
  await assert.rejects(ensureDevbox(coderApi({ url: 'https://coder.test', token: 'x'.repeat(32), fetch: flaky }), { username: 'ada' }, KEY, quick), /HTTP 503/)
  assert.equal(coder.seen.filter((l) => l.includes('/builds')).length, 0)
})

test('readKnownHosts: one deadline covers opening the stream too, and the abort reaches fetch', async () => {
  let aborted = false
  const stalls = async (url, init = {}) => new Promise((resolve, reject) => {
    init.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
  })
  const t0 = Date.now()
  await assert.rejects(readKnownHosts(coderApi({ url: 'https://coder.test', token: 'x'.repeat(32), fetch: stalls }), 'agent-w1', 'coder-ada-devbox', { timeoutMs: 50 }), (e) => e.status === 504 && /in time/.test(e.message))
  assert.ok(Date.now() - t0 < 2000)
  assert.ok(aborted)
  // A fetch deaf to its signal still cannot hold the preparation past the deadline.
  const hold = setInterval(() => {}, 1000)
  try {
    const deaf = () => new Promise(() => {})
    await assert.rejects(readKnownHosts(coderApi({ url: 'https://coder.test', token: 'x'.repeat(32), fetch: deaf }), 'agent-w1', 'coder-ada-devbox', { timeoutMs: 50 }), (e) => e.status === 504)
  } finally { clearInterval(hold) }
})

test('the backend: preparations of the dev box run one at a time, and a new key is never dropped', async () => {
  const coder = fakeCoder()
  const calls = []
  let active = 0
  const ensure = async (api, user, key) => {
  active++
  assert.equal(active, 1, 'two preparations at once')
  calls.push(key)
  await new Promise((r) => setTimeout(r, 30))
  active--
  return { host: 'coder-ada-devbox', key }
  }
  const backend = backendOf(coder, { ensure })
  const ask = (publicKey) => backend.call('/devbox', { publicKey })
  const [a, b, c] = await Promise.all([ask(KEY), ask(KEY), ask(OTHER)])
  assert.equal(a.key, KEY)
  assert.equal(b.key, KEY)
  assert.equal(c.key, OTHER)
  assert.deepEqual(calls, [KEY, OTHER])
})

test('ensureDevbox never takes a sandbox for the dev box; a sandbox is its own workspace by name', async () => {
  const coder = fakeCoder({ workspaces: [{ id: 'w1', name: 'sbx-abc123', owner_name: 'ada', template_name: 'harness-devbox', latest_build: { id: 'b0', status: 'running' } }], parameters: { b0: [{ name: 'harness_ssh_key', value: KEY }] }, metadata: `[coder-ada-devbox]:2222 ${HOSTKEY}` })
  const box = await ensureDevbox(apiOf(coder), { username: 'ada' }, KEY, quick)
  assert.equal(box.workspace, 'ada/devbox')
  assert.equal(coder.state.workspaces.length, 2, 'a devbox was made beside the sandbox')
  const sbx = fakeCoder({ metadata: `[coder-ada-sbx-k1k1k1]:2222 ${HOSTKEY}` })
  const made = await ensureDevbox(apiOf(sbx), { username: 'ada' }, KEY, { ...quick, name: 'sbx-k1k1k1' })
  assert.equal(made.host, 'coder-ada-sbx-k1k1k1')
  assert.equal(made.workspace, 'ada/sbx-k1k1k1')
  assert.throws(() => sandboxName('../x'), /Invalid sandbox key/)
  assert.equal(sandboxName('abc123def456'), 'sbx-abc123def456')
})

test('sandboxName: <repo>-<8 of the key> after the session\'s repository, sbx-<key> without one', () => {
  assert.equal(sandboxName('5c9ce5d0c218', 'acme/webshop'), 'webshop-5c9ce5d0')
  assert.equal(sandboxName('5c9ce5d0c218', 'acme/Web_Store'), 'web-store-5c9ce5d0')
  assert.equal(sandboxName('5c9ce5d0c218', ''), 'sbx-5c9ce5d0c218')
  assert.equal(sandboxName('5c9ce5d0c218'), 'sbx-5c9ce5d0c218')
  // A key that is not hex keeps the old name, which a sandbox's name is always recognised by.
  assert.equal(sandboxName('k1k1k1', 'acme/webshop'), 'sbx-k1k1k1')
  assert.throws(() => sandboxName('5c9ce5d0c218', '../x'), /Invalid sandbox repository/)
  assert.throws(() => sandboxName('5c9ce5d0c218', 'o/..'), /Invalid sandbox repository/)
  assert.equal(sandboxName('5c9ce5d0c218', 'o/.github'), 'github-5c9ce5d0')
  assert.equal(sandboxName('5c9ce5d0c218', 'o/_tools'), 'tools-5c9ce5d0')
  assert.throws(() => sandboxName('5c9ce5d0c218', { repo: 1 }), /Invalid sandbox repository/)
  const long = sandboxName('5c9ce5d0c218', `o/${'r'.repeat(60)}`)
  assert.equal(long.length, 32)
  assert.match(long, /^r+-5c9ce5d0$/)
  assert.equal(repoWorkspaceName('---', 'abc'), '')
  for (const n of ['webshop-5c9ce5d0', 'sbx-5c9ce5d0c218', long]) assert.ok(isSandboxName(n), n)
  for (const n of ['devbox', 'my-devbox', 'p-webshop', 'webshop-f64551', 'x'.repeat(33)]) assert.ok(!isSandboxName(n), n)
  assert.ok(sandboxOfKey('webshop-5c9ce5d0', '5c9ce5d0c218'))
  assert.ok(sandboxOfKey('sbx-5c9ce5d0c218', '5c9ce5d0c218'))
  assert.ok(!sandboxOfKey('webshop-5c9ce5d1', '5c9ce5d0c218'))
})

test('the backend: a sandbox is named after its repository, an older sbx- one of the same key is kept and deleted by key', async () => {
  const coder = fakeCoder({
  workspaces: [{ id: 'w9', name: 'sbx-0123456789ab', owner_name: 'ada', template_name: 'harness-devbox', latest_build: { id: 'b9', status: 'running' } }],
  parameters: { b9: [{ name: 'harness_ssh_key', value: KEY }] },
  metadata: `[coder-ada-webshop-aabbccdd]:2222 ${HOSTKEY}`
  })
  const names = []
  const ensure = async (api, user, key, options) => { names.push(options.name); return { host: `coder-ada-${options.name}`, port: 2222, user: 'coder', root: '/home/coder/workspace', knownHosts: 'x', workspace: `ada/${options.name}` } }
  const ask = askOf(backendOf(coder, { ensure }))
  assert.equal((await ask('/sandbox/act', { action: 'create', key: 'aabbccddeeff', repo: 'acme/webshop', publicKey: KEY })).body.state, 'ready')
  assert.equal((await ask('/sandbox/act', { action: 'create', key: 'aabbccddeeff', repo: '../x', publicKey: KEY })).status, 400)
  // Made before the update as sbx-<key>: the same session keeps that workspace.
  assert.equal((await ask('/sandbox/act', { action: 'create', key: '0123456789ab', repo: 'acme/webshop', publicKey: KEY })).body.state, 'ready')
  assert.deepEqual(names, ['webshop-aabbccdd', 'sbx-0123456789ab'])
  assert.equal((await ask('/sandbox/state', { key: 'aabbccddeeff' })).body.ssh.workspace, 'ada/webshop-aabbccdd')
  // A delete by key alone finds it, whatever its name.
  assert.deepEqual((await ask('/sandbox/act', { action: 'delete', key: '0123456789ab' })).body, { state: 'deleted', deleted: true })
  assert.ok(coder.seen.some((line) => /POST \/api\/v2\/workspaces\/w9\/builds \{"transition":"delete"\}/.test(line)))
})

test('the backend: a sandbox is made in the background, followed, limited per person, and deleted', async () => {
  const coder = fakeCoder({ metadata: `[coder-ada-sbx-k1k1k1]:2222 ${HOSTKEY}` })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const ensure = async (api, user, key, options) => { options.log(`create ada/${options.name}`); await gate; return ensureDevbox(api, user, key, { ...quick, ...options }) }
  const ask = askOf(backendOf(coder, { ensure, maxSandboxes: 1 }))
  assert.equal((await ask('/sandbox/act', { action: 'create', key: '../../x', publicKey: KEY })).status, 400)
  assert.deepEqual((await ask('/sandbox/state', { key: 'k1k1k1' })).body, { state: 'none' })
  // Two starts at once, one place: only one gets it, even before Coder lists the workspace.
  const [first, rival] = await Promise.all([
    ask('/sandbox/act', { action: 'create', key: 'k1k1k1', publicKey: KEY }),
    ask('/sandbox/act', { action: 'create', key: 'k3k3k3', publicKey: KEY }),
  ])
  assert.equal(first.body.state, 'starting')
  assert.equal(first.body.step, 'Building the workspace (about two minutes)')
  assert.equal(first.body.detail, null)
  assert.ok(!Number.isNaN(Date.parse(first.body.startedAt)), 'the start time, for the elapsed time')
  assert.equal(rival.status, 409)
  // The same create again joins the one under way.
  assert.equal((await ask('/sandbox/act', { action: 'create', key: 'k1k1k1', publicKey: KEY })).body.state, 'starting')
  release()
  let state
  for (let i = 0; i < 50 && (state = (await ask('/sandbox/state', { key: 'k1k1k1' })).body).state !== 'ready'; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(state.state, 'ready')
  assert.equal(state.ssh.host, 'coder-ada-sbx-k1k1k1')
  assert.equal(state.ssh.knownHosts, `[coder-ada-sbx-k1k1k1]:2222 ${HOSTKEY}`)
  // One per person here: a second is refused while the first lives.
  const second = await ask('/sandbox/act', { action: 'create', key: 'k2k2k2', publicKey: KEY })
  assert.equal(second.status, 409)
  assert.match(second.body.error, /at most 1/)
  const deleted = await ask('/sandbox/act', { action: 'delete', key: 'k1k1k1' })
  assert.deepEqual(deleted.body, { state: 'deleted', deleted: true })
  assert.ok(coder.seen.some((line) => /POST \/api\/v2\/workspaces\/w1\/builds \{"transition":"delete"\}/.test(line)))
  assert.deepEqual((await ask('/sandbox/state', { key: 'k1k1k1' })).body, { state: 'none' })
  // A delete of one that is gone is not an error.
  assert.deepEqual((await ask('/sandbox/act', { action: 'delete', key: 'k9k9k9' })).body, { state: 'deleted', deleted: false })
})

test('progressOf: the queue, the build log line, the agent, the startup script, in words', async () => {
  const { progressOf } = await import('./coder-devbox/coder.mjs')
  const calls = []
  const api = (answers) => ({ get: async (path) => { calls.push(path); return answers[path.split('?')[0]] } })
  const ws = (build, agents = []) => ({ latest_build: { id: 'b1', transition: 'start', ...build, resources: [{ agents }] } })
  assert.deepEqual(await progressOf(api({}), ws({ status: 'pending', job: { status: 'pending', queue_position: 2 } })), { step: "Waiting in Coder's queue", detail: '2 builds ahead' })
  const logs = { '/api/v2/workspacebuilds/b1/logs': [{ stage: 'Planning infrastructure', output: '' }, { stage: 'Starting workspace', output: '\u001b[32mdocker_container.workspace[0]: Creating...\u001b[0m' }] }
  assert.deepEqual(await progressOf(api(logs), ws({ status: 'starting', job: { status: 'running' } })), { step: 'Building the workspace', detail: 'Starting workspace: docker_container.workspace[0]: Creating...' })
  assert.deepEqual(await progressOf(api({}), ws({ status: 'running' }, [{ id: 'a1', status: 'connecting' }])), { step: 'Waiting for the agent to connect', detail: 'agent connecting' })
  const agentLogs = { '/api/v2/workspaceagents/a1/logs': [{ output: 'Cloning into webshop...' }, { output: '' }] }
  assert.deepEqual(await progressOf(api(agentLogs), ws({ status: 'running' }, [{ id: 'a1', status: 'connected', lifecycle_state: 'starting' }])), { step: 'Running the startup script (repository, tools)', detail: 'Cloning into webshop...' })
  // A log Coder refuses leaves only the step.
  const refusing = { get: async () => { throw new Error('403') } }
  assert.deepEqual(await progressOf(refusing, ws({ status: 'starting', job: { status: 'running' } })), { step: 'Building the workspace', detail: null })
})

test('the backend: the dev box can be an existing workspace of the person\'s, by name; it is given the key, never made', async () => {
  const coder = fakeCoder({ workspaces: [{ id: 'w5', name: 'my-node', owner_name: 'ada', template_id: 't2', template_name: 'docker-node', latest_build: { id: 'b0', status: 'stopped' } }], metadata: `[coder-ada-my-node]:2222 ${HOSTKEY}` })
  const ask = askOf(backendOf(coder, { ensure: (api, user, key, options) => ensureDevbox(api, user, key, { ...options, ...quick }) }))
  const box = await ask('/devbox', { publicKey: KEY, template: 'docker-node', workspace: 'my-node' })
  assert.equal(box.status, 200)
  assert.equal(box.body.host, 'coder-ada-my-node')
  assert.equal(box.body.workspace, 'ada/my-node')
  // Its own folder, not the dev box's: this stand-in build has no repository, so the home folder.
  assert.equal(box.body.root, '/home/coder')
  assert.ok(!coder.seen.some((s) => s.startsWith('POST /api/v2/users/ada/workspaces')))
  // Started with the key.
  assert.match(coder.seen.find((s) => s.startsWith('POST /api/v2/workspaces/w5/builds')), /"transition":"start".*harness_ssh_key/)
  assert.equal((await ask('/devbox', { publicKey: KEY, template: 'docker-node', workspace: 'My Node' })).status, 400)
  // The list says which of them can be a dev box.
  const listed = await ask('/workspaces', {})
  assert.deepEqual(listed.body.workspaces.map((w) => [w.name, w.devbox, w.project]), [['my-node', true, true]])
})

test('folderOf: the project folder of a docker-dev workspace, from its parameters', () => {
  assert.equal(folderOf([{ name: 'repo_url', value: 'https://github.com/acme/classquiz.git' }]), '/home/coder/classquiz')
  assert.equal(folderOf([{ name: 'repo_url', value: '' }, { name: 'repo', value: 'acme/webshop' }]), '/home/coder/webshop')
  assert.equal(folderOf([{ name: 'repo', value: 'none' }]), '/home/coder')
  assert.equal(folderOf([{ name: 'repo_url', value: 'https://x/..' }]), '/home/coder')
  assert.equal(folderOf(null), '/home/coder')
})

test('the backend: a sandbox of the chosen dev box template', async () => {
  const seen = []
  const ask = askOf(backendOf(fakeCoder(), { ensure: async (api, user, key, options) => { seen.push([options.name, options.template]); return { host: 'h', knownHosts: 'k' } } }))
  await ask('/sandbox/act', { action: 'create', key: 'k1234567', repo: 'acme/app', publicKey: KEY, template: 'docker-node' })
  await ask('/sandbox/act', { action: 'create', key: 'k7654321', publicKey: KEY })
  assert.deepEqual(seen.map(([, t]) => t), ['docker-node', 'harness-devbox'])
  assert.equal((await ask('/sandbox/act', { action: 'create', key: 'k0000000', publicKey: KEY, template: '../x' })).status, 400)
})

test('ensureDevbox: one of the person\'s workspaces of a template without the key: started as it is, never rekeyed, in its project folder', async () => {
  const coder = fakeCoder({ workspaces: [{ id: 'w5', name: 'classquiz', owner_name: 'ada', template_id: 't3', template_name: 'docker-go', latest_build: { id: 'b5', status: 'stopped' } }], parameters: { b5: [{ name: 'repo', value: 'ada/classquiz' }] } })
  const box = await ensureDevbox(apiOf(coder), { username: 'ada' }, KEY, { ...quick, template: 'docker-go', name: 'classquiz', existing: true })
  assert.equal(box.via, 'coder')
  assert.equal(box.workspace, 'ada/classquiz')
  assert.equal(box.root, '/home/coder/classquiz')
  const start = coder.seen.find((s) => s.startsWith('POST /api/v2/workspaces/w5/builds'))
  assert.equal(start, 'POST /api/v2/workspaces/w5/builds {"transition":"start"}')
  assert.ok(!coder.seen.some((s) => s.startsWith('POST /api/v2/users/ada/workspaces')))
})
