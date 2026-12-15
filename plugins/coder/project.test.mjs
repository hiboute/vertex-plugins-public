// node --test plugins/coder/project.test.mjs: a project's Coder workspace against a stand-in Coder,
// and the bundle's in-process /project routes (backend.mjs).
import assert from 'node:assert/strict'
import test from 'node:test'

import { BACKEND_URL, createBackend } from './coder-devbox/backend.mjs'
import { coderApi, listTemplates, listWorkspaces } from './coder-devbox/coder.mjs'
import { actOnProjectWorkspace, adoptProjectWorkspace, checkRepoUrl, createProjectWorkspace, projectState, viewOf } from './coder-devbox/workspace.mjs'

const TOKEN = 'x'.repeat(32)
const PARAMS = ['repo', 'repo_url', 'claude_account', 'preview_port', 'harness_context']
const TEMPLATES = ['docker-node', 'docker-python', 'docker-go', 'nas-python', 'harness-devbox'].map((name, i) => ({ id: `t${i}`, name, display_name: name === 'nas-python' ? 'Python on the NAS' : '', active_version_id: `v${i}` }))

/** A stand-in Coder: one user, the project templates, workspaces that settle on the next read. */
function fakeCoder ({ workspaces = [], parameters = {}, params = PARAMS, agentLifecycle = 'ready' } = {}) {
  const seen = []
  const state = { workspaces: structuredClone(workspaces), parameters: structuredClone(parameters) }
  const agent = (ws) => ws.latest_build.status === 'running' ? { id: `agent-${ws.id}`, name: 'main', status: 'connected', lifecycle_state: agentLifecycle } : { id: `agent-${ws.id}`, name: 'main', status: 'disconnected', lifecycle_state: 'created' }
  const view = (ws) => ({ ...ws, latest_build: { ...ws.latest_build, resources: [{ agents: [agent(ws)] }] } })
  const advance = () => {
    for (const ws of state.workspaces) {
      if (ws.latest_build.status === 'starting') ws.latest_build.status = 'running'
      if (ws.latest_build.status === 'stopping') ws.latest_build.status = 'stopped'
      if (ws.latest_build.status === 'deleting') ws.latest_build.status = 'deleted'
    }
  }
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const route = `${init.method ?? 'GET'} ${u.pathname}`
    const body = init.body ? JSON.parse(init.body) : undefined
    seen.push(body ? `${route} ${JSON.stringify(body)}` : route)
    if (init.headers['coder-session-token'] !== TOKEN) return json({ message: 'Unauthorized' }, 401)
    if (route === 'GET /api/v2/users/me') return json({ id: 'u1', username: 'ada', status: 'active' })
    const own = /^GET \/api\/v2\/users\/ada\/workspace\/([^/]+)$/.exec(route)
    if (own) {
      const ws = state.workspaces.find((w) => w.name === decodeURIComponent(own[1]) && w.latest_build.status !== 'deleted')
      return ws ? json(view(ws)) : json({ message: 'not found' }, 404)
    }
    if (route === 'GET /api/v2/templates') return json(TEMPLATES)
    if (route === 'GET /api/v2/workspaces') return json({ workspaces: state.workspaces.filter((w) => w.latest_build.status !== 'deleted').map(view) })
    const one = /^GET \/api\/v2\/templates\/([^/]+)$/.exec(route)
    if (one) { const t = TEMPLATES.find((x) => x.id === one[1]); return t ? json(t) : json({ message: 'not found' }, 404) }
    const version = /^GET \/api\/v2\/templateversions\/([^/]+)\/rich-parameters$/.exec(route)
    // harness-devbox (v4) takes the SSH key, not the project context.
    if (version) return json((version[1] === 'v4' ? ['harness_ssh_key'] : params).map((name) => ({ name })))
    if (route === 'POST /api/v2/users/ada/workspaces') {
      const ws = { id: `w${state.workspaces.length + 1}`, name: body.name, owner_name: 'ada', template_id: body.template_id, template_name: TEMPLATES.find((t) => t.id === body.template_id)?.name, latest_build: { id: 'b1', status: 'starting', transition: 'start' } }
      state.workspaces.push(ws)
      state.parameters.b1 = body.rich_parameter_values
      return json(view(ws), 201)
    }
    const ws = state.workspaces.find((w) => u.pathname.startsWith(`/api/v2/workspaces/${w.id}`))
    if (route === `GET /api/v2/workspaces/${ws?.id}`) { advance(); return json(view(ws)) }
    if (route === `POST /api/v2/workspaces/${ws?.id}/builds`) {
      const id = `b${seen.length}`
      ws.latest_build = { id, transition: body.transition, status: { start: 'starting', stop: 'stopping', delete: 'deleting' }[body.transition] }
      state.parameters[id] = [...(state.parameters[Object.keys(state.parameters).at(-1)] ?? []).filter((p) => !(body.rich_parameter_values ?? []).some((q) => q.name === p.name)), ...(body.rich_parameter_values ?? [])]
      return json({ id })
    }
    const build = /^GET \/api\/v2\/workspacebuilds\/([^/]+)\/parameters$/.exec(route)
    if (build) return json(state.parameters[build[1]] ?? [])
    return json({ message: `no route ${route}` }, 500)
  }
  return { fetch, seen, state }
}
const quick = { wait: async () => {}, pollMs: 0 }
const apiOf = (coder) => coderApi({ url: 'https://coder.test', token: TOKEN, fetch: coder.fetch })
const ada = { username: 'ada' }
const builds = (coder) => coder.seen.filter((s) => s.includes('/builds')).map((s) => JSON.parse(s.slice(s.indexOf('{'))))
const running = (extra = {}) => ({ id: 'w1', name: 'p-webshop', owner_name: 'ada', template_id: 't0', template_name: 'docker-node', template_display_name: 'Node.js on the VPS', latest_build: { id: 'b0', status: 'running', transition: 'start', deadline: '2026-11-29T23:00:00Z' }, ...extra })

test('create: the workspace of the template, with only the parameters the template has', async () => {
  const coder = fakeCoder()
  await createProjectWorkspace(apiOf(coder), ada, { name: 'p-webshop', template: 'docker-node', repoUrl: 'https://github.com/acme/webshop.git', claudeAccount: 'spark', dotfilesUri: 'https://github.com/ada/dotfiles', context: 'H4sIAAAA' }, quick)
  const made = JSON.parse(coder.seen.find((s) => s.startsWith('POST /api/v2/users/ada/workspaces')).split(' ').slice(2).join(' '))
  assert.equal(made.template_id, 't0')
  assert.equal(made.name, 'p-webshop')
  // dotfiles_uri is not a parameter of this stand-in template: left out, not refused.
  assert.deepEqual(made.rich_parameter_values, [{ name: 'repo', value: 'none' }, { name: 'repo_url', value: 'https://github.com/acme/webshop.git' }, { name: 'claude_account', value: 'spark' }, { name: 'harness_context', value: 'H4sIAAAA' }])
  await assert.rejects(createProjectWorkspace(apiOf(coder), ada, { name: 'p-webshop', template: 'docker-node' }), /already have a workspace named p-webshop/)
})

test('create: any template of the Coder that takes the context (a NAS one), and the list the card offers', async () => {
  const coder = fakeCoder()
  await createProjectWorkspace(apiOf(coder), ada, { name: 'p-nas', template: 'nas-python' }, quick)
  assert.equal(JSON.parse(coder.seen.find((s) => s.startsWith('POST /api/v2/users/ada/workspaces')).split(' ').slice(2).join(' ')).template_id, 't3')
  const list = await listTemplates(apiOf(coder))
  assert.deepEqual(list.map((t) => [t.name, t.displayName, t.project, t.devbox]), [
    ['docker-go', 'docker-go', true, false],
    ['docker-node', 'docker-node', true, false],
    ['docker-python', 'docker-python', true, false],
    ['harness-devbox', 'harness-devbox', false, true],
    ['nas-python', 'Python on the NAS', true, false]
  ])
  // The backend answers it, and asks Coder again only after a minute.
  const backend = createBackend({ url: 'https://coder.test', token: TOKEN, fetch: coder.fetch })
  const ask = async () => (await (await backend.fetch(`${BACKEND_URL}/templates`, { method: 'POST', body: '{}' })).json()).templates
  assert.equal((await ask()).length, 5)
  const before = coder.seen.length
  await ask()
  assert.equal(coder.seen.filter((s) => s === 'GET /api/v2/templates').length, coder.seen.slice(0, before).filter((s) => s === 'GET /api/v2/templates').length)
})

test('create: refusals in sentences', async () => {
  const coder = fakeCoder()
  const api = apiOf(coder)
  await assert.rejects(createProjectWorkspace(api, ada, { name: 'P Webshop', template: 'docker-node' }), /lowercase letters/)
  await assert.rejects(createProjectWorkspace(api, ada, { name: 'p-x', template: 'harness-devbox' }), /harness-devbox template cannot make a project workspace/)
  await assert.rejects(createProjectWorkspace(api, ada, { name: 'p-x', template: '' }), /Choose a template/)
  await assert.rejects(createProjectWorkspace(api, ada, { name: 'p-x', template: 'docker-rust' }), /Coder has no docker-rust template/)
  await assert.rejects(createProjectWorkspace(api, ada, { name: 'p-x', template: 'docker-node', context: 'not base64!' }), /must be base64/)
  await assert.rejects(createProjectWorkspace(api, ada, { name: 'p-x', template: 'docker-node', repoUrl: 'https://user:pw@github.com/x/y' }), /https URL without credentials/)
  await assert.rejects(createProjectWorkspace(apiOf(fakeCoder({ params: ['repo'] })), ada, { name: 'p-x', template: 'docker-node' }), /no harness_context parameter/)
  assert.equal(checkRepoUrl('https://github.com/acme/webshop.git'), 'https://github.com/acme/webshop.git')
  assert.throws(() => checkRepoUrl('git@github.com:acme/webshop.git'), /https URL/)
})

test('state: the steps of a start, the links of the buttons, and what context it holds', async () => {
  const coder = fakeCoder({ workspaces: [running()], parameters: { b0: [{ name: 'repo', value: 'none' }, { name: 'repo_url', value: 'https://github.com/acme/webshop.git' }, { name: 'claude_account', value: 'spark' }, { name: 'harness_context', value: 'ABC' }] } })
  const view = await projectState(apiOf(coder), ada, 'p-webshop', { url: 'https://coder.test/' })
  assert.equal(view.state, 'ready')
  assert.equal(view.stack, 'Node.js on the VPS')
  assert.equal(view.steps[0].label, 'Workspace p-webshop made (Node.js on the VPS)')
  assert.equal(view.contextSent, 'ABC')
  assert.equal(view.repoUrl, 'https://github.com/acme/webshop.git')
  assert.equal(view.stopsAt, '2026-11-29T23:00:00Z')
  assert.deepEqual(view.steps.map((s) => s.state), ['done', 'done', 'done', 'done'])
  assert.deepEqual(view.links, {
    workspace: 'https://coder.test/@ada/p-webshop',
    vscode: 'https://coder.test/@ada/p-webshop.main/apps/code-server/',
    claude: 'https://coder.test/@ada/p-webshop.main/apps/claude/',
    terminal: 'https://coder.test/@ada/p-webshop.main/terminal'
  })
  assert.deepEqual(await projectState(apiOf(coder), ada, 'p-none', { url: 'https://coder.test' }), { exists: false, busy: null, lastError: null })
  // Somebody's other workspace of another template is not a project's.
  const other = fakeCoder({ workspaces: [running({ template_id: 't4', template_name: 'harness-devbox' })] })
  await assert.rejects(projectState(apiOf(other), ada, 'p-webshop', {}), /not of a project template/)
})

test('viewOf: starting, scripts failed, build failed, stopped', () => {
  const at = (status, transition = 'start', extra = {}) => viewOf({ ...running(), latest_build: { id: 'b', status, transition, resources: [{ agents: [{ name: 'main', ...extra }] }], job: { error: 'terraform said no' } } }, { url: 'https://c' })
  assert.deepEqual(at('starting').steps.map((s) => s.state), ['done', 'running', 'todo', 'todo'])
  assert.equal(at('starting').state, 'starting')
  const scripts = at('running', 'start', { status: 'connected', lifecycle_state: 'start_error' })
  assert.equal(scripts.state, 'scripts_failed')
  assert.equal(scripts.steps[3].state, 'failed')
  assert.equal(at('failed').state, 'failed')
  assert.equal(at('failed').error, 'terraform said no')
  assert.equal(at('stopped', 'stop').state, 'stopped')
  assert.equal(at('stopping', 'stop').state, 'stopping')
})

test('act: start, stop, apply (stop then start with the new context), delete', async () => {
  const stopped = fakeCoder({ workspaces: [running({ outdated: true, latest_build: { id: 'b0', status: 'stopped', transition: 'stop' } })] })
  await actOnProjectWorkspace(apiOf(stopped), ada, { action: 'start', name: 'p-webshop', context: 'NEW' }, quick)
  assert.deepEqual(builds(stopped), [{ transition: 'start', rich_parameter_values: [{ name: 'harness_context', value: 'NEW' }], template_version_id: 'v0' }])

  const up = fakeCoder({ workspaces: [running()] })
  await actOnProjectWorkspace(apiOf(up), ada, { action: 'start', name: 'p-webshop' }, quick)
  assert.deepEqual(builds(up), [])
  await actOnProjectWorkspace(apiOf(up), ada, { action: 'apply', name: 'p-webshop', context: 'CTX' }, quick)
  assert.deepEqual(builds(up), [{ transition: 'stop' }, { transition: 'start', rich_parameter_values: [{ name: 'harness_context', value: 'CTX' }] }])

  const down = fakeCoder({ workspaces: [running()] })
  await actOnProjectWorkspace(apiOf(down), ada, { action: 'stop', name: 'p-webshop' }, quick)
  await actOnProjectWorkspace(apiOf(down), ada, { action: 'delete', name: 'p-webshop' }, quick)
  assert.deepEqual(builds(down).map((b) => b.transition), ['stop', 'delete'])

  await assert.rejects(actOnProjectWorkspace(apiOf(down), ada, { action: 'start', name: 'p-gone' }, quick), /no workspace named p-gone/)
  await assert.rejects(actOnProjectWorkspace(apiOf(down), ada, { action: 'rebuild', name: 'p-webshop' }, quick), /must be start, stop, apply or delete/)
})

test('the backend: /project/state and /project/act; actions in the background', async () => {
  const coder = fakeCoder({ workspaces: [running()] })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const act = async (api, user, input) => { await gate; return actOnProjectWorkspace(api, user, input, quick) }
  const backend = createBackend({ url: 'https://coder.test', token: TOKEN, fetch: coder.fetch, act })
  const ask = async (p, body) => {
  const res = await backend.fetch(`${BACKEND_URL}${p}`, { method: 'POST', body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
  }
  const state = await ask('/project/state', { name: 'p-webshop' })
  assert.equal(state.status, 200)
  assert.equal(state.body.state, 'ready')
  const stopping = await ask('/project/act', { action: 'stop', name: 'p-webshop' })
  assert.equal(stopping.status, 200)
  assert.equal(stopping.body.busy, 'stop')
  assert.equal((await ask('/project/act', { action: 'start', name: 'p-webshop' })).status, 409)
  release()
  await new Promise((resolve) => { setTimeout(resolve, 50) })
  const after = await ask('/project/state', { name: 'p-webshop' })
  assert.equal(after.body.busy, null)
  assert.equal(after.body.state, 'stopped')
  const made = await ask('/project/act', { action: 'create', name: 'p-new', template: 'docker-python', repoUrl: '', context: '' })
  assert.equal(made.status, 200)
  assert.equal(made.body.exists, true)
  assert.equal((await ask('/project/act', { action: 'start', name: 'p-gone' })).status, 404)
  assert.equal((await ask('/project/state', { name: '../x' })).status, 400)
})

test('existing workspaces: listed with what each can be; one of a project template can be adopted, others refused', async () => {
  const coder = fakeCoder({ workspaces: [
    running(),
    running({ id: 'w2', name: 'my-api', template_id: 't3', template_name: 'nas-python', template_display_name: '' }),
    running({ id: 'w3', name: 'devbox', template_id: 't4', template_name: 'harness-devbox', template_display_name: '' }),
    running({ id: 'w4', name: 'webshop-0123abcd', template_id: 't4', template_name: 'harness-devbox' })
  ] })
  const api = apiOf(coder)
  const list = await listWorkspaces(api, ada, await listTemplates(api))
  // The sandbox (webshop-<8 hex>) is left out; the NAS one says its template's name.
  assert.deepEqual(list.map((w) => [w.name, w.template, w.templateDisplayName, w.project, w.devbox]), [
    ['devbox', 'harness-devbox', 'harness-devbox', false, true],
    ['my-api', 'nas-python', 'Python on the NAS', true, false],
    ['p-webshop', 'docker-node', 'Node.js on the VPS', true, false]
  ])
  await adoptProjectWorkspace(api, ada, 'my-api')
  await assert.rejects(adoptProjectWorkspace(api, ada, 'devbox'), /cannot make a project workspace|harness_context/)
  await assert.rejects(adoptProjectWorkspace(api, ada, 'nope'), /no workspace named nope/)
  // Through the backend: /workspaces and the adopt action.
  const backend = createBackend({ url: 'https://coder.test', token: TOKEN, fetch: coder.fetch })
  const ask = async (p, body) => {
    const res = await backend.fetch(`${BACKEND_URL}${p}`, { method: 'POST', body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  assert.deepEqual((await ask('/workspaces', {})).body.workspaces.map((w) => w.name), ['devbox', 'my-api', 'p-webshop'])
  const adopted = await ask('/project/act', { action: 'adopt', name: 'my-api' })
  assert.equal(adopted.status, 200)
  assert.equal(adopted.body.exists, true)
  assert.equal((await ask('/project/act', { action: 'adopt', name: 'nope' })).status, 404)
  // Adopting changes nothing in Coder.
  assert.equal(coder.seen.some((s) => s.startsWith('POST ')), false)
})
