// coder-devbox: the "Coder dev box" environment in the new-session picker, and the routes of the
// "Coder workspace" card of each project (project.js, client.js).
//
// It runs whole in the person's own dsh and calls Coder with their own Coder token (Config below,
// set on the plugin's page; backend.mjs). It keeps one SSH environment through the core's
// `vertexEnvironments.manage('coder')`. Each time a session starts in it, it makes, starts or
// rekeys the person's dev box, writes the box's host key line in ~/.ssh/known_hosts and hands the
// SSH destination back to the environment. The key pair is this account's own,
// ~/.ssh/id_vertex_coder, made on first use; only its public half goes to Coder. The dev box's
// template is the person's choice (harness-devbox by default), kept in
// $DSH_HOME/coder-devbox/devbox.json and set from the environment's dialog (client.js). A
// template that takes no key (another Docker host, no sshd of the plugin's) is reached through
// Coder's own connection: a tunnel on 127.0.0.1 (tunnel.mjs).
import { execFile } from 'node:child_process'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import Schema from '@deepseek-ai/schemastery'

import { BACKEND_URL, createBackend } from './backend.mjs'
import { TEMPLATE, TEMPLATE_NAME, coderApi, coderMe } from './coder.mjs'
import { createProjectCard, registerProjectRoutes } from './project.js'
import { ensureCli, scanHostKey, startTunnel } from './tunnel.mjs'

export const name = 'coder-devbox'

/**
 * The plugin's settings, set in the Settings section of its page (Plugins, Installed, @local/coder-devbox; client.js).
 * Volatile: dsh's settings forms only edit volatile fields, so that page can write them. A change is committed
 * without a remount; apply() then restarts the plugin itself with the new values.
 */
export const Config = Schema.object({
  url: Schema.string().default('').volatile().description('Coder address, http(s)://host[:port]. Empty: the plugin is off.'),
  token: Schema.string().role('secret').default('').volatile().description('A token of your own Coder account (Coder, Account, Tokens). The plugin acts as that account, on your workspaces only.'),
  maxSandboxes: Schema.natural().default(4).volatile().description('At most this many sandbox workspaces of yours at a time.')
})

/** The deployment variable each field of Config defaults to (cordis.patch.yml). */
export const CONFIG_ENV = { url: 'CODER_URL', token: 'CODER_TOKEN', maxSandboxes: 'CODER_MAX_SANDBOXES' }

/** A field's value: a volatile field arrives as a reference (`get()`), a test or an old dsh passes it plain. */
const read = (value) => (value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value)

/** The settings, trimmed; a field with no value at all (no patch row) falls back to its variable. */
export function valuesOf (config, env = process.env) {
  const text = (field) => {
    const value = read(config?.[field])
    return String(typeof value === 'string' ? value : env[CONFIG_ENV[field]] ?? '').trim()
  }
  const max = Number(read(config?.maxSandboxes) ?? env.CODER_MAX_SANDBOXES)
  return { url: text('url'), token: text('token'), maxSandboxes: Number.isInteger(max) && max > 0 ? max : 4 }
}
export const PLUGIN = 'coder'
export const KEY = 'devbox'
export const ENVIRONMENT_NAME = 'Coder dev box'
/** The environment's name for the dev box chosen: "Coder dev box", or "Coder dev box · <workspace or template>". */
export const environmentName = (choice) => {
  const which = choice?.workspace || (choice?.template && choice.template !== TEMPLATE ? choice.template : '')
  return which ? `${ENVIRONMENT_NAME} · ${which}` : ENVIRONMENT_NAME
}
export const ROOT = '/home/coder/workspace'
/** The browser's request that starts a session is cut at about 100 s on the way: answer before. */
export const WAIT_MS = 75_000

const run = promisify(execFile)
// The dev box's sshd (coder-<owner>-<name>), or a workspace agent's behind a tunnel (127.0.0.1).
const KNOWN = /^\[(coder-[a-z0-9-]+|127\.0\.0\.1)\]:(\d{1,5}) (?:ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/]+={0,2}$/

const homeOf = (env) => env.HOME || homedir()

/** This account's key pair for the dev box: made when missing. Answers the public line. */
export async function ensureKey ({ home, keygen = (args) => run('ssh-keygen', args) }) {
  const dir = join(home, '.ssh')
  const file = join(dir, 'id_vertex_coder')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700).catch(() => {})
  let pub
  try { pub = await readFile(`${file}.pub`, 'utf8') } catch {
    await keygen(['-q', '-t', 'ed25519', '-N', '', '-C', 'vertex-harness coder dev box', '-f', file])
    pub = await readFile(`${file}.pub`, 'utf8')
  }
  return { identityFile: file, publicKey: pub.trim() }
}

// One read/modify/write of known_hosts at a time in this process: two sandboxes made at once
// would otherwise each write the file without the other's line.
let knownHostsQueue = Promise.resolve()

/** Puts `line` in ~/.ssh/known_hosts in place of any older line for the same host and port. */
export function writeKnownHosts (home, line) {
  const turn = knownHostsQueue.then(() => writeKnownHostsNow(home, line))
  knownHostsQueue = turn.catch(() => {})
  return turn
}

async function writeKnownHostsNow (home, line) {
  const match = KNOWN.exec(line)
  if (!match) throw new Error('The dev box answered a host key line that is not one.')
  const file = join(home, '.ssh', 'known_hosts')
  let text = ''
  try { text = await readFile(file, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const prefix = `[${match[1]}]:${match[2]} `
  const all = text.split('\n').filter(Boolean)
  const mine = all.filter((l) => l.startsWith(prefix))
  if (mine.length === 1 && mine[0] === line) return false
  const lines = [...all.filter((l) => !l.startsWith(prefix)), line]
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${lines.join('\n')}\n`, { mode: 0o600 })
  await rename(tmp, file)
  return true
}

/** One JSON call to the Coder side (backend.mjs), through its fetch function. */
export async function callDoor ({ url, token, path, body, fetch: fetchImpl = globalThis.fetch, timeoutMs = 30_000 }) {
  let res
  try {
    res = await fetchImpl(`${url}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (error) {
    throw new Error(`The Coder plugin does not answer (${error?.name === 'TimeoutError' ? 'timed out' : error?.message ?? error}).`)
  }
  let data = null
  try { data = await res.json() } catch { /* said below */ }
  if (!res.ok) throw new Error(data?.error ?? `The Coder plugin answered HTTP ${res.status}.`)
  return data
}

export const SANDBOX_POLL_MS = 3_000
export const SANDBOX_LIMIT_MS = 12 * 60_000

/** The repository a sandbox is named after: the first one picked (`owner/name`), or ''. */
export function sandboxRepo (repos) {
  const first = Array.isArray(repos) ? repos.find((r) => typeof r === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/.test(r)) : null
  return first ?? ''
}

/**
 * Makes the Coder workspace of one sandboxed session (`<repo>-<id>`, named after its first
 * repository; `sbx-<key>` without one) and waits for it: the Coder side builds it in the
 * background, this follows its steps. Answers the SSH destination.
 */
export async function makeSandbox ({ url, token, key, repos = [], template, home, keygen, fetch: fetchImpl, onStep = () => {}, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) }), pollMs = SANDBOX_POLL_MS, limitMs = SANDBOX_LIMIT_MS, now = Date.now }) {
  const pair = await ensureKey({ home, keygen })
  const create = () => callDoor({ url, token, fetch: fetchImpl, path: '/sandbox/act', body: { action: 'create', key, ...(sandboxRepo(repos) ? { repo: sandboxRepo(repos) } : {}), ...(template && template !== TEMPLATE ? { template } : {}), publicKey: pair.publicKey } })
  let state = await create()
  const until = now() + limitMs
  while (state.state !== 'ready') {
    if (state.state === 'failed') throw new Error(state.error ?? 'Coder could not make the sandbox workspace.')
    if (now() > until) throw new Error('The sandbox workspace is taking too long to start: see it in Coder.')
    if (state.step) onStep(state.step, state.detail ?? null, state.startedAt ?? null)
    await wait(pollMs)
    state = await callDoor({ url, token, fetch: fetchImpl, path: '/sandbox/state', body: { key } })
    // The plugin restarted meanwhile: ask again (making a workspace that exists only waits for it).
    if (state.state === 'none') state = await create()
  }
  const box = state.ssh
  if (!box || typeof box.host !== 'string' || typeof box.knownHosts !== 'string') throw new Error('The Coder plugin answered no SSH destination.')
  await writeKnownHosts(home, box.knownHosts)
  return { ssh: { host: box.host, port: box.port, user: box.user, root: box.root, identityFile: pair.identityFile }, workspace: box.workspace }
}

/** Asks the Coder side for the dev box of this dsh's person. */
export async function askDevbox ({ url, token, publicKey, template, workspace, fetch: fetchImpl = globalThis.fetch, waitMs = WAIT_MS }) {
  let res
  try {
    res = await fetchImpl(`${url}/devbox`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ publicKey, ...(template ? { template } : {}), ...(workspace ? { workspace } : {}) }),
      signal: AbortSignal.timeout(waitMs)
    })
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new Error('Your Coder dev box is still starting. Start the session again in a minute.')
    throw new Error(`The Coder plugin does not answer (${error?.message ?? error}).`)
  }
  let body = null
  try { body = await res.json() } catch { /* said below */ }
  if (!res.ok) throw new Error(body?.error ?? `The Coder plugin answered HTTP ${res.status}.`)
  if (body?.via === 'coder' ? typeof body.workspace !== 'string' || typeof body.root !== 'string' : !body || typeof body.host !== 'string' || typeof body.knownHosts !== 'string') throw new Error('The Coder plugin answered no SSH destination.')
  return body
}

/**
 * The SSH destination of a workspace reached through Coder: a tunnel of this process on
 * 127.0.0.1 (one per workspace, kept in `tunnels`), its host key in known_hosts. The coder CLI
 * comes from the person's Coder into `dir`.
 */
export async function throughCoder ({ box, coder, dir, home, identityFile, tunnels, ensure = ensureCli, start = startTunnel, scan = scanHostKey, log }) {
  let tunnel = tunnels.get(box.workspace)
  if (!tunnel) {
    const cli = await ensure({ url: coder.url, token: coder.token, dir })
    tunnel = start({ ...cli, workspace: box.workspace, log })
    tunnels.set(box.workspace, tunnel)
  }
  let open
  try { open = await tunnel } catch (error) { tunnels.delete(box.workspace); throw error }
  await writeKnownHosts(home, await scan(open.port))
  return { host: '127.0.0.1', port: open.port, user: box.user || 'coder', root: box.root, identityFile }
}

/** The route the plugin page's Settings section reads (client.js). */
export const STATUS_PATH = '/api/coder-devbox/status'

/**
 * What the page shows: the address, whether a token is set (never the token), and whether Coder takes it.
 * @returns {Promise<{url: string, tokenSet: boolean, maxSandboxes: number, variables: object, account?: string, error?: string}>}
 */
export async function statusOf (settings, { fetch: fetchImpl } = {}) {
  const status = { url: settings.url, tokenSet: Boolean(settings.token), maxSandboxes: settings.maxSandboxes, variables: CONFIG_ENV }
  if (!settings.url || !settings.token) return status
  try {
    const user = await coderMe(coderApi({ url: settings.url, token: settings.token, fetch: fetchImpl, timeoutMs: 10_000 }))
    return { ...status, account: user.username }
  } catch (error) {
    return { ...status, error: error?.message ?? String(error) }
  }
}

/** The routes of the dev box's template choice (client.js, the pane of the environment's dialog). */
export const TEMPLATES_PATH = '/api/coder-devbox/templates'
export const DEVBOX_TEMPLATE_PATH = '/api/coder-devbox/devbox-template'

/** Where the person's choice of dev box template is kept: beside the project card's projects.json. */
export const choiceFile = (env = process.env) => join(env.DSH_HOME || join(homeOf(env), '.dsh'), 'coder-devbox', 'devbox.json')

const WORKSPACE_NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

/**
 * The dev box the person chose: {template, workspace, direct} (workspace: one of theirs, else null
 * for the template's own; direct: false when it is reached through Coder); harness-devbox by default.
 */
export async function readDevboxChoice (env = process.env) {
  const none = { template: TEMPLATE, workspace: null, direct: true }
  try {
    const { template, workspace, direct } = JSON.parse(await readFile(choiceFile(env), 'utf8'))
    if (typeof template !== 'string' || !TEMPLATE_NAME.test(template)) return none
    return { template, workspace: typeof workspace === 'string' && WORKSPACE_NAME.test(workspace) ? workspace : null, direct: direct !== false }
  } catch { return none }
}

/** The dev box's template: the person's choice, else harness-devbox. */
export async function readDevboxTemplate (env = process.env) {
  return (await readDevboxChoice(env)).template
}

export async function writeDevboxTemplate (template, env = process.env, workspace = null, direct = true) {
  const file = choiceFile(env)
  await mkdir(join(file, '..'), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify({ template, ...(workspace ? { workspace } : {}), direct, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 })
  await rename(tmp, file)
}

/**
 * The two routes of the choice: GET answers every template of the person's Coder, their
 * workspaces, and the chosen one (`direct`: reached on the server's network, else through Coder);
 * POST {template} keeps a template ('' goes back to harness-devbox), POST {workspace} one of
 * those workspaces. The next session start uses it.
 */
export function registerTemplateRoutes (ctx, { list, workspaces: listWorkspaces = async () => [], env = process.env, onChange = async () => {} }) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  const devboxes = async () => (await list()).map(({ name, displayName, description, icon, devbox }) => ({ name, displayName, description, icon, direct: name === TEMPLATE || Boolean(devbox) }))
  const boxes = async () => (await listWorkspaces()).map(({ name, template, templateDisplayName, status, devbox }) => ({ name, template, templateDisplayName, status, direct: template === TEMPLATE || Boolean(devbox) }))
  ctx.connection.fetch.register({
    path: TEMPLATES_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      const { template, workspace } = await readDevboxChoice(env)
      try {
        const [templates, workspaces] = await Promise.all([devboxes(), boxes().catch(() => [])])
        return json({ template, workspace, default: TEMPLATE, templates, workspaces })
      } catch (error) {
        return json({ template, workspace, default: TEMPLATE, templates: [], workspaces: [], error: error?.message ?? String(error) })
      }
    }
  })
  ctx.connection.fetch.register({
    path: DEVBOX_TEMPLATE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      let input
      try { input = JSON.parse(await request.text()) } catch { return json({ error: 'Send JSON.' }, 400) }
      if (input?.workspace !== undefined && input?.workspace !== null && input?.workspace !== '') {
        if (typeof input.workspace !== 'string' || !WORKSPACE_NAME.test(input.workspace)) return json({ error: 'Choose one of your workspaces.' }, 400)
        let found
        try { found = (await boxes()).find((w) => w.name === input.workspace) } catch (error) { return json({ error: error?.message ?? String(error) }, 502) }
        if (!found) return json({ error: `${input.workspace} is not one of your workspaces.` }, 400)
        await writeDevboxTemplate(found.template, env, found.name, found.direct)
        await onChange()
        return json({ template: found.template, workspace: found.name, direct: found.direct })
      }
      const wanted = input?.template === '' || input?.template === null ? TEMPLATE : input?.template
      if (typeof wanted !== 'string' || !TEMPLATE_NAME.test(wanted)) return json({ error: 'Choose a template.' }, 400)
      let offered
      try { offered = await devboxes() } catch (error) { return json({ error: error?.message ?? String(error) }, 502) }
      const picked = offered.find((t) => t.name === wanted)
      if (!picked) return json({ error: `Your Coder has no ${wanted} template.` }, 400)
      await writeDevboxTemplate(wanted, env, null, picked.direct)
      await onChange()
      return json({ template: wanted, workspace: null, direct: picked.direct })
    }
  })
}

function registerStatusRoute (ctx, status) {
  ctx.connection.fetch.register({
    path: STATUS_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => new Response(JSON.stringify(await status()), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  })
}

export function apply (ctx, config = {}, { env = process.env, fetch: doorFetch, coderFetch, keygen, log = (line) => ctx.logger?.('coder-devbox')?.info?.(line) } = {}) {
  const settings = valuesOf(config, env)
  // A change saved on the plugin's page arrives as a volatile update: start again with it.
  ctx.on?.('loader/volatile-update', () => {
    setTimeout(() => { ctx.fiber?.restart?.()?.catch?.((error) => log?.(`could not restart with the new settings: ${error?.message ?? error}`)) }, 0)
  })
  // The Settings section of the plugin's page reads what is set, and whether Coder takes the token, here.
  ctx.inject?.(['connection'], (sub) => {
    registerStatusRoute(sub, () => statusOf(settings, { fetch: coderFetch }))
  })
  // No Coder address or no token of the person's: nothing to keep. The page says what to set.
  if (!settings.url || !settings.token) return
  const backend = createBackend({ url: settings.url, token: settings.token, fetch: coderFetch, log, maxSandboxes: settings.maxSandboxes })
  const url = BACKEND_URL
  const token = 'own'
  const fetchImpl = doorFetch ?? backend.fetch
  const home = homeOf(env)
  // Workspaces reached through Coder: one tunnel each, for as long as the plugin runs.
  const tunnels = new Map()
  const cliDir = join(env.DSH_HOME || join(home, '.dsh'), 'coder-devbox')

  const keep = async (environments) => {
    const coder = environments.manage(PLUGIN, { label: 'Coder' })
    // Sandboxed sessions: a workspace of its own per session (where the core has sandboxes).
    const unsandbox = typeof coder.sandbox === 'function'
      ? coder.sandbox({
        // A workspace of the session's own, of the dev box template the person chose.
        create: async ({ key, repos, onStep }) => {
          const choice = await readDevboxChoice(env)
          return makeSandbox({ url, token, key, repos, template: choice.direct ? choice.template : TEMPLATE, home, keygen, fetch: fetchImpl, onStep })
        },
        remove: async ({ key }) => { await callDoor({ url, token, fetch: fetchImpl, path: '/sandbox/act', body: { action: 'delete', key }, timeoutMs: 90_000 }) },
        // One of the person's existing workspaces, or a template reached through Coder, chosen as the
        // dev box: sessions run there (prepare), in none of their own.
        perSession: async () => { const choice = await readDevboxChoice(env); return !choice.workspace && choice.direct }
      })
      : () => {}
    const unprepare = coder.prepare(async () => {
      const key = await ensureKey({ home, keygen })
      const choice = await readDevboxChoice(env)
      const box = await askDevbox({ url, token, publicKey: key.publicKey, template: choice.template, workspace: choice.workspace, fetch: fetchImpl })
      if (box.via === 'coder') return { ssh: await throughCoder({ box, coder: settings, dir: cliDir, home, identityFile: key.identityFile, tunnels, log }) }
      await writeKnownHosts(home, box.knownHosts)
      return { ssh: { host: box.host, port: box.port, user: box.user, root: box.root, identityFile: key.identityFile } }
    })
    // One of the person's own workspaces: its project folder, as it is (no Git source); else a Git source.
    const modesNow = async () => (await readDevboxChoice(env)).workspace ? ['folder'] : ['git']
    const [existing] = await coder.list()
    // Until its first start the destination is a placeholder: the first start fills it in.
    const ssh = existing?.ssh ?? { host: 'coder-devbox', port: 2222, user: 'coder', root: ROOT, identityFile: join(home, '.ssh', 'id_vertex_coder') }
    // Stale: a tunnel's port is this run's own, so the first command finds the destination again.
    // Named after the dev box chosen (sessions are grouped under it in the sidebar).
    await coder.upsert({ key: KEY, name: environmentName(await readDevboxChoice(env)), ssh, modes: await modesNow(), stale: true })
    // Another dev box chosen: what sessions start from, and its destination found again at the next command.
    chosen = async () => {
      const [now] = await coder.list()
      if (now) await coder.upsert({ key: KEY, name: environmentName(await readDevboxChoice(env)), ssh: now.ssh, modes: await modesNow(), stale: true })
    }
    return () => {
      unprepare(); unsandbox(); chosen = async () => {}
      for (const t of tunnels.values()) t.then((open) => open.close(), () => {})
      tunnels.clear()
    }
  }
  let chosen = async () => {}

  // The "Coder workspace" card of each project (project.js), where the core has projects.
  // The dev box's template choice (the pane of its environment's dialog, client.js).
  ctx.inject(['connection'], (sub) => {
    registerTemplateRoutes(sub, {
      env,
      onChange: () => chosen().catch((error) => log?.(`could not apply the dev box choice: ${error?.message ?? error}`)),
      list: async () => (await callDoor({ url, token, fetch: fetchImpl, path: '/templates', body: {} })).templates ?? [],
      workspaces: async () => (await callDoor({ url, token, fetch: fetchImpl, path: '/workspaces', body: {} })).workspaces ?? []
    })
  })

  ctx.inject(['projectKnowledge', 'connection'], (sub) => {
    registerProjectRoutes(sub, createProjectCard({ knowledge: sub.projectKnowledge, url, token, env, fetch: fetchImpl }))
  })

  ctx.inject(['vertexEnvironments'], (sub) => {
    let stop = null
    keep(sub.vertexEnvironments).then((s) => { stop = s }, (error) => log?.(`could not keep the Coder dev box environment: ${error?.message ?? error}`))
    sub.on?.('dispose', () => stop?.())
  })
}
