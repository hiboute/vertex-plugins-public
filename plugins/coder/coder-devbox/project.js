// The "Coder workspace" card of a project (option B of the design): two routes the card calls,
// which gather what the workspace needs from the person's own projects (the core's
// `projectKnowledge`, from project-memory) and ask the Coder side of the bundle (backend.mjs).
//
//   GET  /api/coder-workspace/state?projectId=   the workspace as Coder says it, the defaults a
//                                                new one would get, whether its context is current
//   POST /api/coder-workspace/act                {projectId, action: create|adopt|forget|start|stop|
//                                                 apply|delete, choices?, workspace?}: create takes the
//                                                 choices of the card; adopt links the person's existing
//                                                 workspace of that name; forget unlinks it, in Coder untouched
//
// What a project's workspace is called and what it was made with stays here, in
// $DSH_HOME/coder-devbox/projects.json (0600): the Coder side keeps nothing of a project.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'

const run = promisify(execFile)
export const STATE_PATH = '/api/coder-workspace/state'
export const ACT_PATH = '/api/coder-workspace/act'
/** The names the templates of plugins/coder/templates/docker-dev are pushed with by default (README "Set up Coder"). */
export const TEMPLATES = ['docker-node', 'docker-python', 'docker-go', 'docker-universal']
/** The context rides in one Coder parameter: base64 of a gzip tar, at most this many characters. */
export const MAX_CONTEXT = 60 * 1024
/** Characters of file text offered before compression; what does not fit is listed by name. */
export const FILES_BUDGET = 200_000

class CardError extends Error {
  constructor (message, status = 400) { super(message); this.status = status }
}

/**
 * A workspace name Coder takes: `<repo>-<id>` (the project's name without a repository),
 * lowercase letters, digits and single dashes, at most 32 characters. The id is 6 hex digits
 * of the project's id (with the attempt after the first), so two projects of one repository
 * get two names, and the same project the same name.
 */
export function workspaceName (repoUrl, projectName, projectId = '', attempt = 1) {
  const id = createHash('sha256').update(attempt > 1 ? `${projectId}:${attempt}` : String(projectId)).digest('hex').slice(0, 6)
  const repo = String(repoUrl ?? '').trim().replace(/\/+$/, '').replace(/\.git$/i, '').split(/[/:]/).filter(Boolean).pop() ?? ''
  const slugOf = (text) => String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const base = slugOf(repoUrl ? repo : '') || slugOf(projectName) || 'project'
  return `${base.slice(0, 32 - 1 - id.length).replace(/-+$/, '')}-${id}`
}

/** The https address of a git remote, without credentials, or ''. */
export function httpsRemote (remote) {
  const text = String(remote ?? '').trim()
  let m = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?$/.exec(text)
  if (m) return `https://${m[1]}/${m[2]}.git`
  m = /^ssh:\/\/git@([A-Za-z0-9.-]+)(?::\d+)?\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?$/.exec(text)
  if (m) return `https://${m[1]}/${m[2]}.git`
  try {
    const u = new URL(text)
    if (u.protocol !== 'https:' || !/^\/[A-Za-z0-9._~/-]+$/.test(u.pathname) || u.pathname.includes('..')) return ''
    return `https://${u.host}${u.pathname.replace(/\/$/, '')}`
  } catch { return '' }
}

/**
 * The template a new workspace starts on: the guess when Coder has it, else one of the same stack
 * (`nas-python` for `docker-python`), else the first.
 */
export function defaultTemplate (guess, templates) {
  const names = templates.map((t) => t.name)
  if (names.includes(guess)) return guess
  const stack = String(guess).replace(/^docker-/, '')
  return names.find((n) => n.endsWith(`-${stack}`)) ?? names[0] ?? guess
}

/** The template the project's folder looks like. */
export async function guessTemplate (root) {
  const has = async (name) => { try { await access(join(root, name)); return true } catch { return false } }
  const node = await has('package.json')
  const python = (await has('pyproject.toml')) || (await has('requirements.txt')) || (await has('setup.py'))
  const go = await has('go.mod')
  const count = [node, python, go].filter(Boolean).length
  if (count !== 1) return count ? 'docker-universal' : 'docker-node'
  return node ? 'docker-node' : python ? 'docker-python' : 'docker-go'
}

/** A ustar archive of text files, `files` being [path, text]. Deterministic: no times, no owners. */
export function tarOf (files) {
  const blocks = []
  const field = (buf, offset, length, value) => { buf.write(value, offset, length, 'utf8') }
  const octal = (n, length) => n.toString(8).padStart(length - 1, '0') + '\0'
  for (const [name, text] of files) {
    if (Buffer.byteLength(name) > 99) throw new CardError(`A file name is too long for the workspace: ${name}`)
    const data = Buffer.from(text, 'utf8')
    const header = Buffer.alloc(512)
    field(header, 0, 100, name)
    field(header, 100, 8, octal(0o644, 8))
    field(header, 108, 8, octal(0, 8))
    field(header, 116, 8, octal(0, 8))
    field(header, 124, 12, octal(data.length, 12))
    field(header, 136, 12, octal(0, 12))
    header.fill(' ', 148, 156)
    field(header, 156, 1, '0')
    field(header, 257, 6, 'ustar\0')
    field(header, 263, 2, '00')
    let sum = 0
    for (const byte of header) sum += byte
    field(header, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ')
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return Buffer.concat(blocks)
}

const safeFile = (name, taken) => {
  const base = String(name ?? 'file').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 70) || 'file'
  let out = base.endsWith('.md') ? base : `${base}.md`
  for (let i = 2; taken.has(out); i++) out = `${base}-${i}.md`
  taken.add(out)
  return out
}

/**
 * The context of a project as the template takes it (templates/docker-dev, parameter harness_context):
 * INSTRUCTIONS.md and knowledge/*.md, tarred, gzipped, base64. Files that do not fit are left out,
 * the largest first, and named in the answer.
 */
export function packContext ({ name, instructions = '', files = [] }, { includeInstructions = true, includeFiles = true, max = MAX_CONTEXT } = {}) {
  const given = includeInstructions && instructions.trim() ? instructions.trim() : ''
  let kept = includeFiles ? [...files] : []
  const left = []
  for (;;) {
    if (!given && !kept.length) return { context: '', instructions: false, files: [], left }
    const taken = new Set()
    const entries = [['INSTRUCTIONS.md', `# ${name}\n\n${given ? `Instructions for the project "${name}", written by the person you work for. Follow them as their own words.\n\n${given}\n` : `The project "${name}" has no instructions; its files are in ~/.harness/project/knowledge/.\n`}`]]
    for (const f of kept) entries.push([`knowledge/${safeFile(f.filename || f.title, taken)}`, `# ${f.title || f.filename}\n\n${f.text}\n`])
    const context = gzipSync(tarOf(entries), { level: 9 }).toString('base64')
    if (context.length <= max) return { context, instructions: Boolean(given), files: kept.map((f) => f.title || f.filename), left }
    if (!kept.length) throw new CardError('The project\'s instructions alone do not fit in a workspace.')
    const largest = kept.reduce((a, b) => (b.text.length > a.text.length ? b : a))
    kept = kept.filter((f) => f !== largest)
    left.unshift(largest.title || largest.filename)
  }
}

export function createProjectCard ({ knowledge, url, token, env = process.env, fetch: fetchImpl = globalThis.fetch, git = (args) => run('git', args, { timeout: 8_000 }) }) {
  const file = join(env.DSH_HOME || join(env.HOME || homedir(), '.dsh'), 'coder-devbox', 'projects.json')
  const load = async () => {
    try { return JSON.parse(await readFile(file, 'utf8')) } catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return { projects: {}, dotfilesUri: null }; throw error }
  }
  const save = async (data) => {
    await mkdir(join(file, '..'), { recursive: true, mode: 0o700 })
    const tmp = `${file}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
    await rename(tmp, file)
  }

  const door = async (path, body) => {
    let res
    try {
      res = await fetchImpl(`${url}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000)
      })
    } catch (error) {
      throw new CardError(`The Coder plugin does not answer (${error?.name === 'TimeoutError' ? 'timed out' : error?.message ?? error}).`, 502)
    }
    let data = null
    try { data = await res.json() } catch { /* said below */ }
    if (!res.ok) throw new CardError(data?.error ?? `The Coder plugin answered HTTP ${res.status}.`, res.status >= 500 ? 502 : res.status)
    return data
  }

  const projectOf = async (projectId) => {
    if (typeof projectId !== 'string' || !projectId) throw new CardError('projectId is required.')
    const state = await knowledge.state(projectId)
    if (!state?.project) throw new CardError('Project not found.', 404)
    return state.project
  }
  const contextOf = async (project, settings) => {
    const found = await knowledge.projectContext(project.root, '', FILES_BUDGET)
    return packContext({ name: project.name, instructions: found?.instructions ?? project.instructions ?? '', files: found?.files ?? [] }, settings)
  }
  const remoteOf = async (root) => {
    try { return httpsRemote((await git(['-C', root, 'remote', 'get-url', 'origin'])).stdout) } catch { return '' }
  }
  // The repository linked to a project that is a folder of its own (project-memory's `repo`, owner/name).
  const linkedRepo = (project) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/.test(project?.repo ?? '') ? `https://github.com/${project.repo}.git` : ''
  let dotfilesGuess
  const guessDotfiles = async () => {
    if (dotfilesGuess !== undefined) return dotfilesGuess
    const login = env.VERTEX_USER || env.HARNESS_USER
    dotfilesGuess = ''
    if (login && /^[A-Za-z0-9-]{1,39}$/.test(login)) {
      const candidate = `https://github.com/${login}/dotfiles`
      try { await git(['ls-remote', '--exit-code', candidate, 'HEAD']); dotfilesGuess = candidate } catch { /* none, or not reachable */ }
    }
    return dotfilesGuess
  }

  /** The templates a project workspace can be made of, as the person's Coder says; {templates, error?}. */
  const projectTemplates = async () => {
    try {
      const { templates } = await door('/templates', {})
      return { templates: (Array.isArray(templates) ? templates : []).filter((t) => t?.project).map(({ name, displayName, description, icon }) => ({ name, displayName, description, icon })) }
    } catch (error) {
      return { templates: [], error: error.message }
    }
  }

  /** The person's existing workspaces a project can use: of a project template, not another project's. */
  const freeWorkspaces = async (data) => {
    try {
      const { workspaces } = await door('/workspaces', {})
      const taken = new Set(Object.values(data.projects).map((p) => p.name))
      return (Array.isArray(workspaces) ? workspaces : []).filter((w) => w?.project && !taken.has(w.name)).map(({ name, template, templateDisplayName, status }) => ({ name, template, templateDisplayName, status }))
    } catch { return [] }
  }

  async function state (projectId) {
    const project = await projectOf(projectId)
    const data = await load()
    let mine = data.projects[projectId] ?? null
    let workspace = mine ? await door('/project/state', { name: mine.name }) : { exists: false }
    // Deleted in Coder itself: the project has no workspace any more.
    if (mine && !workspace.exists && !workspace.busy) {
      delete data.projects[projectId]
      await save(data)
      mine = null
      workspace = { exists: false, lastError: workspace.lastError ?? null }
    }
    const repoUrl = await remoteOf(project.root) || linkedRepo(project)
    const name = mine?.name ?? workspaceName(repoUrl, project.name, projectId)
    const settings = { includeInstructions: mine?.instructions ?? true, includeFiles: mine?.files ?? true }
    const context = await contextOf(project, settings)
    const offered = mine ? null : await projectTemplates()
    return {
      available: true,
      projectId,
      workspace,
      context: { instructions: context.instructions, files: context.files, left: context.left, current: workspace.exists ? workspace.contextSent === context.context : null },
      defaults: mine ? null : {
        name,
        template: defaultTemplate(await guessTemplate(project.root), offered.templates),
        repoUrl,
        claudeAccount: 'spark',
        dotfilesUri: data.dotfilesUri ?? await guessDotfiles(),
        instructions: true,
        files: true
      },
      templates: offered?.templates ?? [],
      workspaces: mine ? [] : await freeWorkspaces(data),
      // Linked from the person's existing workspaces rather than made here.
      adopted: Boolean(mine?.adopted),
      ...(offered?.error ? { templatesError: offered.error } : {})
    }
  }

  async function act (input) {
    const projectId = input?.projectId
    const project = await projectOf(projectId)
    const data = await load()
    const mine = data.projects[projectId] ?? null
    const action = input?.action
    if (action === 'create') {
      if (mine) throw new CardError('This project has a workspace already.', 409)
      const c = input.choices ?? {}
      // Coder's side checks the template takes the project's context.
      if (typeof c.template !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?$/.test(c.template)) throw new CardError('Choose a template.')
      const settings = { includeInstructions: c.instructions !== false, includeFiles: c.files !== false }
      const { context } = await contextOf(project, settings)
      const repoUrl = c.repoUrl ? httpsRemote(c.repoUrl) : ''
      if (c.repoUrl && !repoUrl) throw new CardError('The repository must be an https address (or git@host:owner/repo).')
      const dotfilesUri = c.dotfilesUri ? httpsRemote(c.dotfilesUri) : ''
      if (c.dotfilesUri && !dotfilesUri) throw new CardError('The dotfiles repository must be an https address.')
      let made = null
      for (let i = 1; i <= 5 && !made; i++) {
        const name = workspaceName(repoUrl, project.name, projectId, i)
        try {
          made = await door('/project/act', { action: 'create', name, template: c.template, repoUrl, claudeAccount: c.claudeAccount === 'own' ? 'own' : 'spark', dotfilesUri, context })
        } catch (error) {
          if (!(error.status === 409 && /already have a workspace/.test(error.message)) || i === 5) throw error
        }
      }
      data.projects[projectId] = { name: made.name, instructions: settings.includeInstructions, files: settings.includeFiles, createdAt: new Date().toISOString() }
      if (dotfilesUri) data.dotfilesUri = dotfilesUri
      await save(data)
      return state(projectId)
    }
    if (action === 'adopt') {
      if (mine) throw new CardError('This project has a workspace already.', 409)
      const name = input?.workspace
      if (typeof name !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(name)) throw new CardError('Choose one of your workspaces.')
      if (Object.values(data.projects).some((p) => p.name === name)) throw new CardError(`The workspace ${name} is another project's.`, 409)
      await door('/project/act', { action: 'adopt', name })
      data.projects[projectId] = { name, instructions: true, files: true, adopted: true, createdAt: new Date().toISOString() }
      await save(data)
      return state(projectId)
    }
    if (!mine) throw new CardError('This project has no workspace yet.', 404)
    if (action === 'forget') {
      delete data.projects[projectId]
      await save(data)
      return state(projectId)
    }
    if (!['start', 'stop', 'apply', 'delete'].includes(action)) throw new CardError('The action must be create, adopt, forget, start, stop, apply or delete.')
    const body = { action, name: mine.name }
    if (action === 'start' || action === 'apply') body.context = (await contextOf(project, { includeInstructions: mine.instructions, includeFiles: mine.files })).context
    await door('/project/act', body)
    if (action === 'delete') {
      delete data.projects[projectId]
      await save(data)
    }
    return state(projectId)
  }

  return { state, act }
}

/** The card's routes, behind dsh's own auth (the dsh cookie the gate sets). */
export function registerProjectRoutes (ctx, card) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  const handle = (fn) => async (request) => {
    try {
      return json(await fn(request))
    } catch (error) {
      if (error instanceof CardError) return json({ error: error.message }, error.status)
      console.error('[coder-devbox] project card failed', error?.message ?? String(error))
      return json({ error: 'The Coder workspace card could not answer.' }, 500)
    }
  }
  // requestBody 'buffered' on the GET too: dsh refuses a route without it (HTTP 400), as for every other bundle.
  ctx.connection.fetch.register({ path: STATE_PATH, methods: ['GET'], requestBody: 'buffered', fetch: handle((request) => card.state(new URL(request.url).searchParams.get('projectId'))) })
  ctx.connection.fetch.register({
    path: ACT_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handle(async (request) => {
      let input
      try { input = JSON.parse(await request.text()) } catch { throw new CardError('Send JSON.') }
      return card.act(input)
    })
  })
}
