// What the Coder plugin asks Coder: the person's Coder account, their harness-devbox
// workspace (made, started, or given a new key), and the host key its sshd answers with.
//
// It speaks Coder's REST API with the person's own Coder token (the plugin's settings), so it
// acts as that person's Coder account (`coderMe`) and on their own workspaces only.

import { connect } from 'node:net'

/** The dev box's template when the person has chosen none, and the template of every sandbox. */
export const TEMPLATE = 'harness-devbox'
export const WORKSPACE = 'devbox'
export const SSH_PORT = 2222
export const ROOT = '/home/coder/workspace'
/** The home folder of a docker-dev workspace's user. */
export const HOME = '/home/coder'
export const KEY_PARAMETER = 'harness_ssh_key'
/** The parameter of a template a project workspace can be made of (templates/docker-dev). */
export const CONTEXT_PARAMETER = 'harness_context'
/** A Coder template name. */
export const TEMPLATE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?$/
export const KNOWN_HOSTS_KEY = '1_known_hosts'
/** Workspaces made for one sandboxed session each: `<repo>-<key>`, or `sbx-<key>` without a repository. */
export const SANDBOX_PREFIX = 'sbx-'
const SANDBOX_KEY = /^[a-z0-9]{6,24}$/
/** How much of the session's key ends a sandbox named after its repository. */
export const SANDBOX_ID_LENGTH = 8
/** Coder's workspace names: letters, digits and single dashes, at most 32 characters. */
export const WORKSPACE_NAME_MAX = 32
const OLD_SANDBOX_NAME = /^sbx-[a-z0-9]{6,24}$/
// The id is the first 8 hex digits of the core's random key, so a name like `my-devbox` is never taken for one.
const REPO_SANDBOX_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{8}$/
// owner/name as the harness takes it (environments repoSlug): `.github` and `_tools` too, never `.` or `..`.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/

/** `text` as a piece of a Coder workspace name: lowercase letters, digits and single dashes, at most `max` characters, or ''. */
export function nameSlug (text, max = WORKSPACE_NAME_MAX) {
  const slug = String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slug.slice(0, Math.max(0, max)).replace(/-+$/, '')
}

/** The repository name of `owner/name`, an https or git@ address, or '' (`.git` dropped). */
export function repoName (repo) {
  const text = String(repo ?? '').trim().replace(/\/+$/, '').replace(/\.git$/i, '')
  return text.split(/[/:]/).filter(Boolean).pop() ?? ''
}

/** `<repo>-<id>` within Coder's 32 characters, or '' when the repository gives no name. */
export function repoWorkspaceName (repo, id) {
  const tail = nameSlug(id)
  const head = nameSlug(repoName(repo), WORKSPACE_NAME_MAX - 1 - tail.length)
  return head && tail ? `${head}-${tail}` : ''
}

/** The workspace of a sandbox key: `<repo>-<first 8 of the key>`, or `sbx-<key>` without a repository; or a refusal. */
export function sandboxName (key, repo = '') {
  if (typeof key !== 'string' || !SANDBOX_KEY.test(key)) throw new CoderError('Invalid sandbox key.', 400)
  if (repo !== undefined && repo !== null && repo !== '' && (typeof repo !== 'string' || !REPO.test(repo))) throw new CoderError('Invalid sandbox repository.', 400)
  const id = key.slice(0, SANDBOX_ID_LENGTH)
  return (repo && /^[0-9a-f]{8}$/.test(id) && repoWorkspaceName(repo, id)) || `${SANDBOX_PREFIX}${key}`
}

/** Whether `name` is the name of a sandbox workspace (old `sbx-<key>`, or `<repo>-<id>`); never the dev box. */
export function isSandboxName (name) {
  const n = String(name ?? '')
  return n !== WORKSPACE && n.length <= WORKSPACE_NAME_MAX && (OLD_SANDBOX_NAME.test(n) || REPO_SANDBOX_NAME.test(n))
}

/** Whether the sandbox workspace `name` is the one of the session key `key`. */
export function sandboxOfKey (name, key) {
  const n = String(name ?? '')
  return n === `${SANDBOX_PREFIX}${key}` || (REPO_SANDBOX_NAME.test(n) && n.endsWith(`-${String(key).slice(0, SANDBOX_ID_LENGTH)}`))
}

const CODER_NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/i
export const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]{68}(?:={0,2})?(?: [^\n\r]{0,200})?$/
const SETTLING = new Set(['pending', 'starting', 'stopping', 'canceling', 'deleting'])

export class CoderError extends Error {
  constructor (message, status = 502) { super(message); this.status = status }
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/** Whether something answers TCP on host:port within `timeoutMs` (the workspace's sshd). */
export function tcpOpen (host, port, { timeoutMs = 3_000 } = {}) {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const done = (open) => { socket.destroy(); resolve(open) }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** The API of one Coder, with the service's token. */
export function coderApi ({ url, token, fetch: fetchImpl = globalThis.fetch, timeoutMs = 20_000 }) {
  if (typeof url !== 'string' || !/^https?:\/\/[^\s/?#@]+(?::\d+)?\/?$/.test(url)) throw new CoderError('The Coder address must be like https://coder.example.com (the plugin\'s settings, or CODER_URL).', 503)
  if (typeof token !== 'string' || token.length < 20) throw new CoderError('Your Coder token is not set: paste a token of your Coder account in the plugin\'s settings (Plugins, Coder dev box).', 503)
  const base = url.replace(/\/$/, '')
  const call = async (method, path, body, { stream = false, signal: given } = {}) => {
    // A stream lives as long as its reader wants; the caller bounds it with its own signal.
    const signal = stream ? given : AbortSignal.timeout(timeoutMs)
    let res
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: { 'coder-session-token': token, 'user-agent': 'vertex-coder-devbox/1', accept: stream ? 'text/event-stream' : 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        redirect: 'error'
      })
    } catch (error) {
      throw new CoderError(`Coder does not answer (${error?.name === 'TimeoutError' ? 'timed out' : error?.message ?? error}).`)
    }
    if (stream) {
      if (!res.ok) throw new CoderError(`Coder refused ${path.split('?')[0]} (HTTP ${res.status}).`)
      return res
    }
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { /* not JSON */ }
    if (!res.ok) {
      const said = typeof data?.message === 'string' ? `: ${data.message.slice(0, 300)}` : ''
      const error = new CoderError(`Coder refused ${method} ${path.split('?')[0]} (HTTP ${res.status})${said}`, res.status === 401 || res.status === 403 ? 503 : 502)
      error.coderStatus = res.status
      throw error
    }
    return data
  }
  return {
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body ?? {}),
    stream: (path, { signal } = {}) => call('GET', path, undefined, { stream: true, signal })
  }
}

/** The Coder account the token belongs to: the person's own. */
export async function coderMe (api) {
  const user = await api.get('/api/v2/users/me')
  if (user?.status === 'suspended') throw new CoderError(`The Coder account ${user.username} is suspended.`, 409)
  if (typeof user?.username !== 'string' || !CODER_NAME.test(user.username)) throw new CoderError('Coder answered an account without a name.')
  return user
}

const agentOf = (workspace) => (workspace?.latest_build?.resources ?? []).flatMap((r) => r.agents ?? [])[0] ?? null
const status = (workspace) => workspace?.latest_build?.status ?? 'unknown'
const hostOf = (workspace) => `coder-${workspace.owner_name}-${String(workspace.name).toLowerCase()}`

const plain = (text) => String(text ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim()

/**
 * Where a workspace is in its start, in words, with the last line Coder logged for it:
 * {step, detail}. `step` is one of a few stages (queued, building, agent, startup script);
 * `detail` is the newest build or startup log line, cut short. Best effort: a log Coder
 * does not give leaves `detail` null, and nothing here throws.
 */
export async function progressOf (api, workspace) {
  const build = workspace?.latest_build
  const last = (lines) => {
    const list = (Array.isArray(lines) ? lines : []).map((l) => plain(l?.output)).filter(Boolean)
    const line = list[list.length - 1]
    return line ? line.slice(0, 160) : null
  }
  try {
    if (SETTLING.has(status(workspace))) {
      if (build?.job?.status === 'pending') {
        const ahead = Number(build.job.queue_position ?? 0)
        return { step: 'Waiting in Coder\'s queue', detail: ahead > 0 ? `${ahead} build${ahead === 1 ? '' : 's'} ahead` : null }
      }
      const logs = await api.get(`/api/v2/workspacebuilds/${encodeURIComponent(build.id)}/logs`).catch(() => null)
      const list = (Array.isArray(logs) ? logs : []).filter((l) => plain(l?.output) || plain(l?.stage))
      const tail = list[list.length - 1]
      const stage = plain(tail?.stage)
      const word = build?.transition === 'stop' ? 'Stopping the workspace' : build?.transition === 'delete' ? 'Deleting the workspace' : 'Building the workspace'
      return { step: word, detail: tail ? [stage, plain(tail.output)].filter(Boolean).join(': ').slice(0, 160) || null : null }
    }
    if (status(workspace) !== 'running') return { step: null, detail: null }
    const agent = agentOf(workspace)
    if (!agent || agent.status !== 'connected') return { step: 'Waiting for the agent to connect', detail: agent?.status ? `agent ${agent.status}` : null }
    if (agent.lifecycle_state === 'ready') return { step: 'Ready', detail: null }
    const logs = await api.get(`/api/v2/workspaceagents/${encodeURIComponent(agent.id)}/logs`).catch(() => null)
    return { step: 'Running the startup script (repository, tools)', detail: last(logs) }
  } catch {
    return { step: null, detail: null }
  }
}

/** The first `data` event of an agent's metadata stream that holds the known_hosts line. */
export async function readKnownHosts (api, agentId, host, { timeoutMs = 90_000 } = {}) {
  const want = new RegExp(`^\\[${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]:${SSH_PORT} (ssh-ed25519 [A-Za-z0-9+/]+={0,2})$`)
  const decoder = new TextDecoder()
  let buffer = ''
  let timer
  let reader
  // One deadline for opening the stream and reading it: the abort reaches fetch, the race any reader.
  const controller = new AbortController()
  const timeout = new Promise((resolve) => { timer = setTimeout(() => { controller.abort(); resolve('timeout') }, timeoutMs) })
  const late = () => new CoderError('The dev box did not say its SSH host key in time.', 504)
  try {
    const res = await Promise.race([api.stream(`/api/v2/workspaceagents/${encodeURIComponent(agentId)}/watch-metadata`, { signal: controller.signal }), timeout])
    if (res === 'timeout' || controller.signal.aborted) throw late()
    reader = res.body.getReader()
    for (;;) {
      const next = await Promise.race([reader.read(), timeout])
      if (next === 'timeout') throw late()
      if (next.done) throw new CoderError('Coder closed the dev box metadata before its SSH host key came.')
      buffer += decoder.decode(next.value, { stream: true })
      if (buffer.length > 1_000_000) buffer = buffer.slice(-100_000)
      let cut
      while ((cut = buffer.indexOf('\n\n')) !== -1) {
        const event = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
        if (!data) continue
        let items
        try { items = JSON.parse(data) } catch { continue }
        if (!Array.isArray(items)) continue
        const item = items.find((m) => m?.description?.key === KNOWN_HOSTS_KEY)
        const line = String(item?.result?.value ?? '').trim()
        const match = want.exec(line)
        if (match) return { line, key: match[1] }
      }
    }
  } catch (error) {
    throw controller.signal.aborted && !(error instanceof CoderError) ? late() : error
  } finally {
    clearTimeout(timer)
    controller.abort()
    reader?.cancel().catch(() => {})
  }
}

/**
 * The templates of this Coder that the plugin can use, as the person's token sees them: every one
 * not deprecated, with what its active version takes. `devbox`: it has the SSH key parameter, so it
 * can be a dev box (harness-devbox, or a language template pushed with harness_network);
 * `project`: it has the project context parameter, so a project workspace can be made of it.
 * Sorted by the name Coder shows.
 */
export async function listTemplates (api) {
  const all = await api.get('/api/v2/templates')
  const live = (Array.isArray(all) ? all : []).filter((t) => t && !t.deprecated && typeof t.name === 'string' && TEMPLATE_NAME.test(t.name))
  const out = await Promise.all(live.map(async (t) => {
    const params = await api.get(`/api/v2/templateversions/${encodeURIComponent(t.active_version_id)}/rich-parameters`).catch(() => null)
    const names = new Set((Array.isArray(params) ? params : []).map((p) => p?.name).filter(Boolean))
    return {
      name: t.name,
      displayName: String(t.display_name || t.name).slice(0, 120),
      description: String(t.description ?? '').slice(0, 300),
      icon: typeof t.icon === 'string' ? t.icon.slice(0, 300) : '',
      devbox: names.has(KEY_PARAMETER),
      project: names.has(CONTEXT_PARAMETER)
    }
  }))
  return out.sort((a, b) => a.displayName.localeCompare(b.displayName))
}

/**
 * The person's own workspaces (not deleted), with what their template can be (from `templates`,
 * listTemplates' answer): {name, template, templateDisplayName, status, devbox, project}. Sandboxes
 * are left out. At most 100.
 */
export async function listWorkspaces (api, user, templates) {
  const found = await api.get(`/api/v2/workspaces?q=${encodeURIComponent(`owner:${user.username}`)}&limit=100`)
  const by = new Map((templates ?? []).map((t) => [t.name, t]))
  return (found?.workspaces ?? [])
    .filter((w) => w && typeof w.name === 'string' && w.owner_name === user.username && w.latest_build?.status !== 'deleted' && !isSandboxName(w.name))
    .map((w) => {
      const t = by.get(w.template_name)
      return { name: w.name, template: w.template_name, templateDisplayName: w.template_display_name || t?.displayName || w.template_name, status: w.latest_build?.status ?? 'unknown', devbox: Boolean(t?.devbox), project: Boolean(t?.project) }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The dev box workspace of a template: `devbox` for harness-devbox, `devbox-<template>` for another. */
export function devboxName (template = TEMPLATE) {
  return template === TEMPLATE ? WORKSPACE : nameSlug(`${WORKSPACE}-${template}`)
}

/**
 * Makes the person's dev box ready for an SSH session with `publicKey`: made when they have
 * none, started when stopped, rebuilt when its key is another, and waited for until its agent is
 * ready. Answers what the harness's SSH environment needs: {host, port, user, root, knownHosts,
 * workspace} for a template that takes the key; {via: 'coder', user, root, workspace} for any
 * other, which sessions reach through Coder (tunnel.mjs).
 */
export async function ensureDevbox (api, user, publicKey, { template: templateName = TEMPLATE, name = devboxName(templateName), existing = false, wait = sleep, pollMs = 2_000, deadlineMs = 6 * 60_000, now = Date.now, log = () => {}, reach = tcpOpen, sshWaitMs = 60_000, onStep = () => {} } = {}) {
  if (typeof publicKey !== 'string' || !PUBLIC_KEY.test(publicKey.trim())) throw new CoderError('publicKey must be one ssh-ed25519 public key line.', 400)
  const key = publicKey.trim()
  if (typeof templateName !== 'string' || !TEMPLATE_NAME.test(templateName)) throw new CoderError('Invalid template name.', 400)
  const templates = await api.get('/api/v2/templates')
  const template = (Array.isArray(templates) ? templates : []).find((t) => t?.name === templateName && !t.deprecated)
  if (!template) throw new CoderError(`Coder has no ${templateName} template.`, 503)
  // A template that takes the key runs the plugin's sshd on the server's network: SSH goes there
  // straight. Any other is reached through Coder's own connection (tunnel.mjs): no key, no sshd.
  let direct = templateName === TEMPLATE
  if (!direct) {
    const versionParams = await api.get(`/api/v2/templateversions/${encodeURIComponent(template.active_version_id)}/rich-parameters`)
    direct = (Array.isArray(versionParams) ? versionParams : []).some((p) => p?.name === KEY_PARAMETER)
  }
  const params = direct ? [{ name: KEY_PARAMETER, value: key }] : []
  const owner = encodeURIComponent(user.username)
  const found = await api.get(`/api/v2/workspaces?q=${encodeURIComponent(`owner:${user.username} template:${templateName}`)}&limit=25`)
  const all = (found?.workspaces ?? []).filter((w) => w?.template_name === templateName || w?.template_id === template.id)
  // The dev box is `devbox`, else the person's other harness-devbox workspace, never a sandbox's;
  // a sandbox is its own workspace, by name. A dev box of another template is `devbox-<template>`.
  let workspace = name === WORKSPACE
    ? all.find((w) => w.name === WORKSPACE) ?? all.find((w) => !isSandboxName(w.name))
    : all.find((w) => w.name === name)
  const until = now() + deadlineMs
  const refresh = async () => { workspace = await api.get(`/api/v2/workspaces/${workspace.id}`) }
  // Tells the person where the start is: never stops it when it fails.
  const tell = async () => { try { const p = await progressOf(api, workspace); if (p.step) onStep(p.step, p.detail) } catch { /* only words */ } }
  const settle = async () => {
    while (SETTLING.has(status(workspace))) {
      if (now() > until) throw new CoderError(`The dev box is still ${status(workspace)} after ${Math.round(deadlineMs / 60_000)} minutes.`, 504)
      await tell()
      await wait(pollMs)
      await refresh()
    }
  }
  const build = async (transition, extra = {}) => {
    log(`${transition} ${workspace.owner_name}/${workspace.name}`)
    await api.post(`/api/v2/workspaces/${workspace.id}/builds`, { transition, ...extra })
    await refresh()
    await settle()
  }

  if (!workspace) {
    log(`create ${user.username}/${name}`)
    workspace = await api.post(`/api/v2/users/${owner}/workspaces`, { template_id: template.id, name, rich_parameter_values: params, automatic_updates: 'always' })
    await settle()
  } else {
    await settle()
    // An unknown key is not a wrong key: a failed lookup must not rebuild a box in use.
    const current = direct ? await api.get(`/api/v2/workspacebuilds/${workspace.latest_build.id}/parameters`) : []
    const hasKey = !direct || (Array.isArray(current) ? current : []).some((p) => p?.name === KEY_PARAMETER && String(p.value ?? '').trim() === key)
    const fresh = { ...(direct ? { rich_parameter_values: params } : {}), ...(workspace.outdated ? { template_version_id: template.active_version_id } : {}) }
    if (status(workspace) === 'running' && !hasKey) {
      await build('stop')
      await build('start', fresh)
    } else if (status(workspace) !== 'running') {
      await build('start', fresh)
    }
  }
  if (status(workspace) !== 'running') {
    const said = workspace?.latest_build?.job?.error
    throw new CoderError(`The dev box did not start (${status(workspace)}${said ? `: ${String(said).slice(0, 300)}` : ''}).`)
  }
  // The agent: connected, and its startup script (which starts sshd) done.
  const agentReady = async () => {
    for (;;) {
      const agent = agentOf(workspace)
      const lifecycle = agent?.lifecycle_state
      if (agent?.status === 'connected' && (lifecycle === 'ready' || lifecycle === 'start_error')) {
        if (lifecycle === 'start_error') throw new CoderError('The dev box started, but its startup script failed: see its logs in Coder.')
        return
      }
      if (now() > until) throw new CoderError('The dev box is running, but its agent is not ready yet. Try again in a minute.', 504)
      await tell()
      await wait(pollMs)
      await refresh()
    }
  }
  // Its sshd answering: a ready agent is not enough (a startup script that did not start
  // sshd still ends "ready"), and the harness's first connection must not be refused.
  const sshAnswers = async () => {
    const host = hostOf(workspace)
    onStep('Waiting for SSH', null)
    const by = now() + sshWaitMs
    for (;;) {
      if (await reach(host, SSH_PORT)) return true
      if (now() > by) return false
      await wait(pollMs)
    }
  }
  await agentReady()
  if (!direct) {
    // Through Coder: its agent's own SSH server, in the folder the workspace opens in.
    const agent = agentOf(workspace)
    const folder = existing ? folderOf(await api.get(`/api/v2/workspacebuilds/${workspace.latest_build.id}/parameters`)) : null
    const dir = typeof agent?.expanded_directory === 'string' && /^\/[^\x00-\x1f]{1,1000}$/.test(agent.expanded_directory) && agent.expanded_directory !== '/' ? agent.expanded_directory : null
    const root = folder && folder !== HOME ? folder : dir ?? HOME
    return { via: 'coder', user: 'coder', root, workspace: `${workspace.owner_name}/${workspace.name}` }
  }
  if (!(await sshAnswers())) {
    // Once: a restart runs the startup script again (a box started by an older template).
    log(`restart ${workspace.owner_name}/${workspace.name}: no sshd on ${SSH_PORT}`)
    await build('stop')
    await build('start', { rich_parameter_values: params, ...(workspace.outdated ? { template_version_id: template.active_version_id } : {}) })
    await agentReady()
    if (!(await sshAnswers())) throw new CoderError(`The workspace started, but its SSH server does not answer on port ${SSH_PORT}: see ~/.sshd/sshd.log and the startup log in Coder.`, 504)
  }
  const host = hostOf(workspace)
  const { line } = await readKnownHosts(api, agentOf(workspace).id, host)
  // One of the person's own workspaces: sessions open its project folder, the repository it was made with.
  const root = existing ? folderOf(await api.get(`/api/v2/workspacebuilds/${workspace.latest_build.id}/parameters`)) : ROOT
  return { host, port: SSH_PORT, user: 'coder', root, knownHosts: line, workspace: `${workspace.owner_name}/${workspace.name}` }
}

/**
 * The project folder of a docker-dev workspace, from its build parameters: ~/<repo> for the
 * repository it clones (repo_url, else repo owner/name), else the home folder.
 */
export function folderOf (parameters) {
  const value = (n) => String((Array.isArray(parameters) ? parameters : []).find((p) => p?.name === n)?.value ?? '').trim()
  const url = value('repo_url') || (value('repo') && value('repo') !== 'none' ? `https://github.com/${value('repo')}.git` : '')
  const name = url ? url.replace(/\/+$/, '').split('/').pop().replace(/\.git$/, '') : ''
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== '.' && name !== '..' ? `${HOME}/${name}` : HOME
}

/** Sandboxes of a person that are not deleted, by name. */
export async function listSandboxes (api, user) {
  // Of any template: a session's own workspace is of the dev box template chosen when it was made.
  const found = await api.get(`/api/v2/workspaces?q=${encodeURIComponent(`owner:${user.username}`)}&limit=100`)
  return (found?.workspaces ?? []).filter((w) => isSandboxName(w?.name) && status(w) !== 'deleted')
}

/** Deletes the sandbox workspace `name` of a person: its container and its volumes. Answers false when there is none. */
export async function deleteSandbox (api, user, name, { log = () => {} } = {}) {
  if (!isSandboxName(name)) throw new CoderError('Invalid sandbox name.', 400)
  let workspace
  try {
    workspace = await api.get(`/api/v2/users/${encodeURIComponent(user.username)}/workspace/${encodeURIComponent(name)}`)
  } catch (error) {
    if (error.coderStatus === 404 || error.coderStatus === 410) return false
    throw error
  }
  if (!workspace || status(workspace) === 'deleted' || (status(workspace) === 'deleting')) return false
  log(`delete ${workspace.owner_name}/${workspace.name}`)
  await api.post(`/api/v2/workspaces/${workspace.id}/builds`, { transition: 'delete' })
  return true
}
