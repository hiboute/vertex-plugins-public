// The Coder side of the bundle, run inside the person's own dsh with their own Coder token: it
// makes, starts or rekeys their dev box, their project workspaces and their sandbox workspaces.
// Nothing of it runs in the Vertex server.
//
// It answers the same JSON routes the bundle's callers use (index.js, project.js), in process:
//   POST /devbox         {publicKey, template?, workspace?}: make, start or rekey the dev box (of that
//                        template, harness-devbox when none; or the person's existing workspace of that
//                        name), answer its SSH destination and host key line
//   POST /templates      {}: the templates of this Coder the plugin can use (listTemplates)
//   POST /workspaces     {}: the person's workspaces, with what each can be (listWorkspaces)
//   POST /project/state  {name}: the project workspace of that name, as Coder says it
//   POST /project/act    {action: create|start|stop|apply|delete, name, ...}: create at once;
//                        the other actions run in the background, followed through /project/state
//   POST /sandbox/act    {action: create, key, repo?, publicKey} | {action: delete, key}
//   POST /sandbox/state  {key}: {state: starting|ready|failed|none, step, ssh?, error?}
// `fetch` serves them as a fetch function, so the callers keep one way to ask.
import { CoderError, TEMPLATE, TEMPLATE_NAME, coderApi, coderMe, deleteSandbox, devboxName, ensureDevbox, listSandboxes, listTemplates, listWorkspaces, sandboxName, sandboxOfKey } from './coder.mjs'
import { actOnProjectWorkspace, adoptProjectWorkspace, checkName, createProjectWorkspace, projectState } from './workspace.mjs'

/** The address the bundle's callers use for this backend; never reaches the network. */
export const BACKEND_URL = 'http://coder-devbox.invalid'

export function createBackend ({ url, token, fetch: fetchImpl, log = () => {}, ensure = ensureDevbox, act = actOnProjectWorkspace, drop = deleteSandbox, maxSandboxes = 4 } = {}) {
  const api = () => coderApi({ url, token, fetch: fetchImpl })
  /** One preparation of the dev box at a time: a second session waits for the first. */
  let running = null

  const devbox = async (input) => {
    const coder = api()
    const user = await coderMe(coder)
    const publicKey = input?.publicKey
    const template = input?.template === undefined || input?.template === null || input?.template === '' ? TEMPLATE : input.template
    if (typeof template !== 'string' || !TEMPLATE_NAME.test(template)) throw new CoderError('Invalid template name.', 400)
    // An existing workspace of the person's, by name (its template says what it is), or the template's own dev box.
    const name = input?.workspace ? checkName(input.workspace) : devboxName(template)
    const before = running
    // A request with the same key and box joins the one under way; another waits, then makes its own.
    if (before && before.publicKey === publicKey && before.template === template && before.name === name) return before.done
    const entry = { publicKey, template, name }
    entry.done = (before ? before.done.catch(() => {}) : Promise.resolve())
      .then(() => ensure(coder, user, publicKey, { template, name, existing: Boolean(input?.workspace), log }))
      .finally(() => { if (running === entry) running = null })
    running = entry
    return entry.done
  }

  /** Project workspace actions running in the background, and the last one's failure, by name. */
  const projectBusy = new Map()
  const projectFailed = new Map()
  const projectView = (coder, user, name) => projectState(coder, user, name, { url, busy: projectBusy.get(name)?.action ?? null, lastError: projectFailed.get(name) ?? null, since: projectBusy.get(name)?.since ?? null })
  const project = async (input, path) => {
    checkName(input.name)
    const coder = api()
    const user = await coderMe(coder)
    const name = input.name
    if (path === '/project/state') return projectView(coder, user, name)
    if (projectBusy.has(name)) throw new CoderError(`The workspace is busy (${projectBusy.get(name).action}): wait for it.`, 409)
    projectFailed.delete(name)
    if (input.action === 'create') {
      await createProjectWorkspace(coder, user, input, { log })
      return projectView(coder, user, name)
    }
    if (input.action === 'adopt') {
      await adoptProjectWorkspace(coder, user, name)
      return projectView(coder, user, name)
    }
    if (!['start', 'stop', 'apply', 'delete'].includes(input.action)) throw new CoderError('The action must be create, start, stop, apply or delete.', 400)
    const job = { action: input.action, since: new Date().toISOString(), done: act(coder, user, input, { log }) }
    projectBusy.set(name, job)
    job.done.catch((error) => {
      projectFailed.set(name, String(error?.message ?? error).slice(0, 400))
      if (!(error instanceof CoderError)) log(`project ${name} ${input.action} failed: ${error?.stack ?? error}`)
    }).finally(() => projectBusy.delete(name))
    // A quick refusal (no such workspace, a bad action) is answered as such.
    const quick = await Promise.race([job.done.then(() => null, (error) => error), new Promise((resolve) => { setTimeout(() => resolve(null), 300) })])
    if (quick instanceof CoderError && quick.status < 500) throw quick
    return projectView(coder, user, name)
  }

  // Sandboxes: one workspace per sandboxed session, made in the background (a few minutes),
  // followed by /sandbox/state. By session key: {name, step, done, result?, error?}.
  const sandboxes = new Map()
  const sandboxView = (entry) => {
    if (!entry) return { state: 'none' }
    if (entry.error) return { state: 'failed', error: entry.error }
    if (entry.result) return { state: 'ready', ssh: entry.result }
    return { state: 'starting', step: entry.step, detail: entry.detail ?? null, startedAt: entry.startedAt }
  }
  // Admission one at a time, so two starts at once cannot both pass the limit.
  let admitting = Promise.resolve()
  const sandbox = async (raw, path) => {
    const input = { ...raw, name: sandboxName(raw.key, raw.repo ?? '') }
    if (path === '/sandbox/state') return sandboxView(sandboxes.get(input.key))
    const coder = api()
    const user = await coderMe(coder)
    if (input.action === 'delete') {
      const entry = sandboxes.get(input.key)
      sandboxes.delete(input.key)
      // A making under way finishes its build first; then it goes.
      await entry?.done?.catch(() => {})
      // Whatever it was named (an older `sbx-<key>`, or before the dsh restarted): Coder's list says.
      const name = entry?.name ?? (await listSandboxes(coder, user)).find((w) => sandboxOfKey(w.name, input.key))?.name
      const deleted = name ? await drop(coder, user, name, { log }) : false
      return { state: 'deleted', deleted }
    }
    if (input.action !== 'create') throw new CoderError('The action must be create or delete.', 400)
    const previous = admitting
    let release
    admitting = new Promise((resolve) => { release = resolve })
    await previous
    try {
      return await admit(coder, user, input)
    } finally {
      release()
    }
  }
  const admit = async (coder, user, input) => {
    const existing = sandboxes.get(input.key)
    if (existing && !existing.error) return sandboxView(existing)
    // Workspaces Coder lists, and makings still under way that it may not list yet.
    const listed = await listSandboxes(coder, user)
    // This session's workspace made before (by an older name, or before the dsh restarted) is kept.
    const name = listed.find((w) => sandboxOfKey(w.name, input.key))?.name ?? input.name
    const names = new Set(listed.map((w) => w.name))
    for (const e of sandboxes.values()) if (!e.error && !e.result) names.add(e.name)
    names.delete(name)
    if (names.size >= maxSandboxes) throw new CoderError(`You already have ${names.size} sandbox workspaces in Coder (at most ${maxSandboxes}): archive sessions you are done with first.`, 409)
    const template = input.template === undefined || input.template === null || input.template === '' ? TEMPLATE : input.template
    if (typeof template !== 'string' || !TEMPLATE_NAME.test(template)) throw new CoderError('Invalid template name.', 400)
    const entry = { name, step: 'Making the workspace', detail: null, startedAt: new Date().toISOString() }
    entry.done = ensure(coder, user, input.publicKey, {
      name,
      template,
      log: (line) => { entry.step = /^create/.test(line) ? 'Building the workspace (about two minutes)' : /^start/.test(line) ? 'Starting the workspace' : entry.step; log(line) },
      onStep: (step, detail) => { entry.step = String(step).slice(0, 120); entry.detail = detail ? String(detail).slice(0, 160) : null }
    })
      .then((box) => { entry.result = box }, (error) => {
        entry.error = String(error?.message ?? error).slice(0, 400)
        if (!(error instanceof CoderError)) log(`sandbox ${user.username}/${name} failed: ${error?.stack ?? error}`)
      })
    sandboxes.set(input.key, entry)
    // Answers at once: a known refusal (a bad key) fails quick.
    await Promise.race([entry.done, new Promise((resolve) => { setTimeout(resolve, 300) })])
    return sandboxView(entry)
  }

  // The template list asks Coder once per template: kept a minute, as the project card asks on each look.
  let listed = null
  const templates = async () => {
    if (listed && Date.now() - listed.at < 60_000) return listed.done
    const entry = { at: Date.now(), done: listTemplates(api()) }
    listed = entry
    entry.done.catch(() => { if (listed === entry) listed = null })
    return entry.done
  }

  /** One route, its JSON answer; a refusal throws a CoderError with its HTTP status. */
  const call = async (path, input) => {
    if (!input || typeof input !== 'object') throw new CoderError('Send JSON.', 400)
    if (path === '/devbox') return devbox(input)
    if (path === '/templates') return { templates: await templates() }
    if (path === '/workspaces') { const coder = api(); return { workspaces: await listWorkspaces(coder, await coderMe(coder), await templates()) } }
    if (path === '/project/state' || path === '/project/act') return project(input, path)
    if (path === '/sandbox/state' || path === '/sandbox/act') return sandbox(input, path)
    throw new CoderError('not found', 404)
  }

  /** `call` as a fetch function: a JSON answer, or `{error}` with the refusal's status. The caller's signal ends the wait, not the work. */
  const asFetch = async (address, init = {}) => {
    const path = new URL(address).pathname
    let input
    try { input = JSON.parse(String(init.body ?? '')) } catch { return Response.json({ error: 'Send JSON.' }, { status: 400 }) }
    const work = call(path, input).then((body) => Response.json(body), (error) => {
      if (!(error instanceof CoderError)) log(`failed: ${error?.stack ?? error}`)
      return Response.json({ error: error instanceof CoderError ? error.message : 'The Coder plugin failed.' }, { status: error instanceof CoderError ? error.status : 500 })
    })
    const signal = init.signal
    if (!signal) return work
    if (signal.aborted) throw signal.reason
    return new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
      work.then((res) => { signal.removeEventListener('abort', stop); resolve(res) })
    })
  }

  return { call, fetch: asFetch }
}
