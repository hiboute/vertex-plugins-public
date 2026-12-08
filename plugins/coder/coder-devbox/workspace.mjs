// The Coder workspace of a harness project: one workspace of a language template (docker-node,
// docker-python, docker-go, docker-universal: plugins/coder/templates/docker-dev), owned by the
// person, with the project's repository, their dotfiles and the project's context (parameter
// `harness_context`, which the template unpacks into ~/.harness/project and CLAUDE.local.md).
//
// The bundle calls these with the person's own Coder account (coderMe) and the name it chose for
// the workspace. Only workspaces of these templates are acted on, and only the
// person's own (looked up under their username).
import { CoderError, progressOf } from './coder.mjs'

export const PROJECT_TEMPLATES = ['docker-node', 'docker-python', 'docker-go', 'docker-universal']
export const CONTEXT_PARAMETER = 'harness_context'
/** The context goes into one parameter and one environment variable of the agent: kept well under 128 KiB. */
export const MAX_CONTEXT = 64 * 1024
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/
const SETTLING = new Set(['pending', 'starting', 'stopping', 'canceling', 'deleting'])
const STACK = { 'docker-node': 'Node', 'docker-python': 'Python', 'docker-go': 'Go', 'docker-universal': 'Universal' }

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
const statusOf = (w) => w?.latest_build?.status ?? 'unknown'
const agentOf = (w) => (w?.latest_build?.resources ?? []).flatMap((r) => r.agents ?? [])[0] ?? null

export function checkName (name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new CoderError('The workspace name must be 1 to 32 lowercase letters, digits and dashes.', 400)
  return name
}

export function checkContext (context) {
  if (context === undefined || context === null || context === '') return ''
  if (typeof context !== 'string' || context.length > MAX_CONTEXT || !/^[A-Za-z0-9+/]*={0,2}$/.test(context)) throw new CoderError(`The project context must be base64, at most ${MAX_CONTEXT} characters.`, 400)
  return context
}

/** An https URL of a git repository, or '' for an empty workspace. */
export function checkRepoUrl (url) {
  if (url === undefined || url === null || url === '') return ''
  if (typeof url !== 'string' || url.length > 300 || !/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~/-]+$/.test(url) || url.includes('..')) throw new CoderError('The repository must be an https URL without credentials.', 400)
  return url
}

/** The person's own workspace of that name, or null. */
export async function findWorkspace (api, user, name) {
  try {
    return await api.get(`/api/v2/users/${encodeURIComponent(user.username)}/workspace/${encodeURIComponent(name)}`)
  } catch (error) {
    if (error.coderStatus === 404 || error.coderStatus === 400) return null
    throw error
  }
}

const ours = (workspace) => {
  if (!PROJECT_TEMPLATES.includes(workspace?.template_name)) throw new CoderError(`The workspace ${workspace?.name} is not of a project template (${PROJECT_TEMPLATES.join(', ')}).`, 409)
  return workspace
}

async function buildParameters (api, workspace) {
  const id = workspace?.latest_build?.id
  if (!id) return {}
  const list = await api.get(`/api/v2/workspacebuilds/${encodeURIComponent(id)}/parameters`).catch(() => [])
  return Object.fromEntries((Array.isArray(list) ? list : []).filter((p) => typeof p?.name === 'string').map((p) => [p.name, String(p.value ?? '')]))
}

/** What the card shows of a workspace: its state, the steps of a start, the buttons' links. */
export function viewOf (workspace, { url, parameters = {}, busy = null, lastError = null }) {
  if (!workspace) return { exists: false, busy, lastError }
  const status = statusOf(workspace)
  const job = workspace.latest_build?.job ?? {}
  const transition = workspace.latest_build?.transition ?? 'start'
  const agent = agentOf(workspace)
  const base = String(url ?? '').replace(/\/$/, '')
  const owner = encodeURIComponent(workspace.owner_name)
  const name = encodeURIComponent(workspace.name)
  const at = agent ? `${base}/@${owner}/${name}.${encodeURIComponent(agent.name)}` : null
  const running = status === 'running' && transition === 'start'
  const connected = running && agent?.status === 'connected'
  const lifecycle = agent?.lifecycle_state ?? null
  const ready = connected && lifecycle === 'ready'
  const scriptsFailed = connected && (lifecycle === 'start_error' || lifecycle === 'start_timeout')
  const failed = status === 'failed'
  const step = (label, done, active, fail = false) => ({ label, state: fail ? 'failed' : done ? 'done' : active ? 'running' : 'todo' })
  const starting = transition === 'start' && !failed
  const steps = [
    step(`Workspace ${workspace.name} made (${STACK[workspace.template_name] ?? workspace.template_name})`, true, false),
    step('Container started', running, starting && SETTLING.has(status), failed && transition === 'start'),
    step('Agent connected', connected, running && !connected),
    step('Repository, dotfiles and project context set up', ready, connected && !ready && !scriptsFailed, scriptsFailed)
  ]
  return {
    exists: true,
    name: workspace.name,
    owner: workspace.owner_name,
    template: workspace.template_name,
    stack: STACK[workspace.template_name] ?? workspace.template_name,
    status,
    transition,
    state: failed ? 'failed' : ready ? 'ready' : scriptsFailed ? 'scripts_failed' : running ? 'starting' : SETTLING.has(status) ? (transition === 'stop' ? 'stopping' : transition === 'delete' ? 'deleting' : 'starting') : status === 'stopped' ? 'stopped' : status === 'deleted' ? 'deleted' : status,
    error: failed ? String(job.error ?? 'The build failed.').slice(0, 400) : scriptsFailed ? 'A startup script failed: see the workspace logs in Coder.' : null,
    outdated: Boolean(workspace.outdated),
    stopsAt: running && workspace.latest_build?.deadline && !String(workspace.latest_build.deadline).startsWith('0001') ? workspace.latest_build.deadline : null,
    steps,
    repoUrl: parameters.repo_url || (parameters.repo && parameters.repo !== 'none' ? `https://github.com/${parameters.repo}.git` : ''),
    claudeAccount: parameters.claude_account || null,
    dotfilesUri: parameters.dotfiles_uri || '',
    contextSent: parameters[CONTEXT_PARAMETER] ?? '',
    links: {
      workspace: `${base}/@${owner}/${name}`,
      vscode: at ? `${at}/apps/code-server/` : null,
      claude: at ? `${at}/apps/claude/` : null,
      terminal: at ? `${at}/terminal` : null
    },
    busy,
    lastError
  }
}

export async function projectState (api, user, name, { url, busy = null, lastError = null, since = null } = {}) {
  const workspace = await findWorkspace(api, user, checkName(name))
  if (workspace) ours(workspace)
  const view = viewOf(workspace, { url, parameters: workspace ? await buildParameters(api, workspace) : {}, busy, lastError })
  // While it moves: what it does now, the last line Coder logged, and since when (for the elapsed time).
  if (view.exists && (busy || ['starting', 'stopping', 'deleting'].includes(view.state))) {
    const p = await progressOf(api, workspace)
    view.progress = { step: p.step, detail: p.detail, since: since ?? workspace.latest_build?.created_at ?? null }
  }
  return view
}

/** The template by name, with the names of its active version's parameters. */
async function templateOf (api, name) {
  if (!PROJECT_TEMPLATES.includes(name)) throw new CoderError(`The template must be one of ${PROJECT_TEMPLATES.join(', ')}.`, 400)
  const templates = await api.get('/api/v2/templates')
  const template = (Array.isArray(templates) ? templates : []).find((t) => t?.name === name && !t.deprecated)
  if (!template) throw new CoderError(`Coder has no ${name} template.`, 503)
  const params = await api.get(`/api/v2/templateversions/${encodeURIComponent(template.active_version_id)}/rich-parameters`).catch(() => [])
  return { template, names: new Set((Array.isArray(params) ? params : []).map((p) => p?.name).filter(Boolean)) }
}

/** Only the parameters the template version has (a template without dotfiles_uri, say, is not refused). */
const known = (names, values) => Object.entries(values).filter(([k, v]) => v !== undefined && (names.size === 0 || names.has(k))).map(([name, value]) => ({ name, value: String(value) }))

export async function createProjectWorkspace (api, user, input, { log = () => {} } = {}) {
  const name = checkName(input?.name)
  const repoUrl = checkRepoUrl(input?.repoUrl)
  const dotfiles = checkRepoUrl(input?.dotfilesUri)
  const context = checkContext(input?.context)
  const claude = input?.claudeAccount === 'own' ? 'own' : 'spark'
  if (await findWorkspace(api, user, name)) throw new CoderError(`You already have a workspace named ${name}.`, 409)
  const { template, names } = await templateOf(api, input?.template)
  if (names.size && !names.has(CONTEXT_PARAMETER)) throw new CoderError(`The ${template.name} template has no ${CONTEXT_PARAMETER} parameter yet: push the template again (plugins/coder/templates/docker-dev).`, 503)
  log(`create ${user.username}/${name} (${template.name})`)
  return api.post(`/api/v2/users/${encodeURIComponent(user.username)}/workspaces`, {
    template_id: template.id,
    name,
    automatic_updates: 'always',
    rich_parameter_values: known(names, { repo: 'none', repo_url: repoUrl, claude_account: claude, dotfiles_uri: dotfiles, [CONTEXT_PARAMETER]: context })
  })
}

/**
 * A start, a stop, a delete, or `apply` (the project's context sent again: a running workspace is
 * stopped and started with it). Waits until the workspace settles between two builds; the caller runs
 * it in the background and the card follows it through projectState.
 */
export async function actOnProjectWorkspace (api, user, input, { wait = sleep, pollMs = 2_000, deadlineMs = 10 * 60_000, now = Date.now, log = () => {} } = {}) {
  const name = checkName(input?.name)
  const action = input?.action
  if (!['start', 'stop', 'apply', 'delete'].includes(action)) throw new CoderError('The action must be start, stop, apply or delete.', 400)
  let workspace = await findWorkspace(api, user, name)
  if (!workspace) throw new CoderError(`You have no workspace named ${name}.`, 404)
  ours(workspace)
  const until = now() + deadlineMs
  const refresh = async () => { workspace = await api.get(`/api/v2/workspaces/${encodeURIComponent(workspace.id)}`) }
  const settle = async () => {
    while (SETTLING.has(statusOf(workspace))) {
      if (now() > until) throw new CoderError(`The workspace is still ${statusOf(workspace)}.`, 504)
      await wait(pollMs)
      await refresh()
    }
  }
  const build = async (transition, extra = {}) => {
    log(`${transition} ${workspace.owner_name}/${workspace.name}`)
    await api.post(`/api/v2/workspaces/${encodeURIComponent(workspace.id)}/builds`, { transition, ...extra })
    await refresh()
  }
  await settle()
  if (action === 'stop') {
    if (statusOf(workspace) === 'running') await build('stop')
    return
  }
  if (action === 'delete') {
    await build('delete')
    return
  }
  const fresh = async () => {
    const extra = {}
    // A start takes the project's context as it is now too, when the dsh sends it.
    if (action === 'apply' || input?.context !== undefined) {
      const { names } = await templateOf(api, workspace.template_name)
      extra.rich_parameter_values = known(names, { [CONTEXT_PARAMETER]: checkContext(input?.context) })
    }
    if (workspace.outdated) {
      const { template } = await templateOf(api, workspace.template_name)
      extra.template_version_id = template.active_version_id
    }
    return extra
  }
  if (statusOf(workspace) === 'running') {
    if (action === 'start') return
    await build('stop')
    await settle()
  }
  await build('start', await fresh())
}
