/**
 * automations: Host half of "Automation tasks addons".
 *
 * dsh's own Automation tasks (@deepseek-ai/dsh-schedule and its page) are the
 * base: the tasks, their schedules, their sessions, pause, resume, run now and
 * delete all live there. This bundle adds what dsh does not have, on those same
 * tasks, through dsh's public seams only:
 *
 * - GitHub event and API triggers: a signed webhook or a call with the task's
 *   token hands its input to the task with `schedule.submit` (dsh's source
 *   delivery), as one more run of that task.
 * - The model, permission mode, background lane and capability profile of a
 *   run: set on the run's new session in the `schedule/resolve-agent`
 *   waterfall, before dsh hands it the instructions. The model is set on that
 *   session only, never as the person's default.
 * - The outcome of each run: dsh records that the instructions reached the
 *   session; the addons follow the turn, run the task's acceptance checks
 *   (`@local/vertex-kit/acceptance`), keep the last 20 outcomes, POST a result
 *   webhook, and pause a task after three failed runs in a row.
 *
 * The addon settings of each task are kept by dsh task id in
 * $DSH_HOME/automations/addons.json (0600, atomic writes). Tasks of the older
 * Automation tasks plugin ($DSH_HOME/automations/tasks.json) move into dsh's
 * list once, with their addon settings; that file is kept, renamed.
 *
 * The HTTP API of the older plugin stays, now backed by dsh's tasks, for the
 * iPhone and Mac apps, the project settings and the gate's webhook door:
 *   GET  /api/automations/state  tasks (dsh's, with their addons) and options.
 *   POST /api/automations/act    create, update, pause, resume, run, delete,
 *                                rotate, verify.
 *   POST /api/automations/hook?task=<id>  GitHub webhook or API call.
 * The `vertexAutomations` service gives the same to other bundles.
 */

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { RuleError, checkRule, describe } from '@local/vertex-kit/schedule';
import { validateChecks, verifyChecks } from '@local/vertex-kit/acceptance';
import { COMPUTE } from '@local/vertex-kit/services';
import { modelCatalog } from '@local/vertex-kit/models';
import { NO_SCHEDULE, entryToRule, noSchedule, ruleToTiming } from './timing.js';

/** Cordis services: the authenticated Fetch route table, the Session API and dsh's Schedule. */
export const inject = ['connection', 'sessionController', 'schedule'];

export const STATE_PATH = '/api/automations/state';
export const ACT_PATH = '/api/automations/act';
export const HOOK_PATH = '/api/automations/hook';

/** GitHub webhook events a task can listen to (the forms offer these). */
export const GITHUB_EVENTS = ['push', 'pull_request', 'pull_request_review', 'issues', 'issue_comment', 'release', 'workflow_run', 'check_suite', 'create', 'delete'];
const MAX_INPUT = 12_000;
const MAX_NAME = 120;
const MAX_PROMPT = 20_000;
const MAX_RUNS = 20;
const MAX_FAILURES = 3;
const RUN_LIMIT_MS = 6 * 3_600_000;
const POLL_MS = 2_000;
const NOTIFY = ['never', 'failure', 'always'];
const ADDON_FIELDS = ['github', 'api', 'permission', 'model', 'projectId', 'capabilityProfileId', 'checks', 'notify'];

export class BadRequest extends Error {}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

function messageOf(error) {
	if (error && typeof error === 'object' && typeof error.message === 'string') return error.message;
	return String(error);
}

function dshHome() {
	return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

/** The Host's own zone, the forms' default. */
export function hostZone() {
	return process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

const log = (text) => console.error(`[automations] ${text}`);

// ------------------------------------------------------------------ store

/**
 * addons.json: `{ version: 2, tasks: { [dshTaskId]: Addons } }`, read once,
 * written whole on every change.
 */
export function createStore(file = join(dshHome(), 'automations', 'addons.json')) {
	let data = null;
	let writing = Promise.resolve();
	return {
		file,
		async load() {
			if (data !== null) return data;
			try {
				const parsed = JSON.parse(await readFile(file, 'utf8'));
				data = { version: 2, tasks: parsed?.tasks && typeof parsed.tasks === 'object' ? parsed.tasks : {} };
			} catch (error) {
				if (error?.code !== 'ENOENT') log(`could not read ${file}: ${messageOf(error)}`);
				data = { version: 2, tasks: {} };
			}
			return data;
		},
		save() {
			const payload = `${JSON.stringify(data, null, 2)}\n`;
			writing = writing.then(async () => {
				await mkdir(join(file, '..'), { recursive: true, mode: 0o700 });
				const tmp = `${file}.${process.pid}.tmp`;
				await writeFile(tmp, payload, { mode: 0o600 });
				await rename(tmp, file);
			}).catch((error) => log(`could not write ${file}: ${messageOf(error)}`));
			return writing;
		},
	};
}

// -------------------------------------------------------------- validation

function text(value, field, max, required) {
	if (value === undefined || value === null) {
		if (required) throw new BadRequest(`${field} is required.`);
		return undefined;
	}
	if (typeof value !== 'string') throw new BadRequest(`${field} must be text.`);
	const trimmed = value.trim();
	if (required && trimmed === '') throw new BadRequest(`${field} is required.`);
	if (trimmed.length > max) throw new BadRequest(`${field} is longer than ${max} characters.`);
	return trimmed;
}

/** Keep the fields a task may carry, checked. `partial` for updates. */
export function checkTask(input, partial = false) {
	if (input === null || typeof input !== 'object') throw new BadRequest('task must be an object.');
	const out = {};
	const name = text(input.name, 'Name', MAX_NAME, !partial);
	if (name !== undefined) out.name = name;
	const prompt = text(input.prompt, 'Instructions', MAX_PROMPT, !partial);
	if (prompt !== undefined) out.prompt = prompt;
	if (input.workflow) throw new BadRequest('Workflow tasks are not supported by dsh\'s Automation tasks; run the workflow from Missions.');
	if (input.schedule !== undefined) {
		try {
			out.schedule = input.schedule === null ? null : checkRule(input.schedule);
		} catch (error) {
			if (error instanceof RuleError) throw new BadRequest(error.message);
			throw error;
		}
	}
	if (input.github !== undefined) {
		const g = input.github;
		if (g !== null) {
			const events = Array.isArray(g?.events) ? [...new Set(g.events)] : [];
			if (events.length === 0 || events.some((e) => !GITHUB_EVENTS.includes(e))) throw new BadRequest(`github.events must list events from ${GITHUB_EVENTS.join(', ')}.`);
			const repo = typeof g.repo === 'string' ? g.repo.trim() : '';
			if (repo !== '' && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new BadRequest('github.repo must be owner/name, or empty for any repository.');
			const actions = typeof g.actions === 'string' ? g.actions.split(',').map((a) => a.trim()).filter(Boolean) : Array.isArray(g.actions) ? g.actions.filter((a) => typeof a === 'string' && a) : [];
			if (actions.some((a) => !/^[a-z_]{1,40}$/.test(a))) throw new BadRequest('github.actions must be action names like opened, closed.');
			out.github = { events, repo, actions };
		} else out.github = null;
	}
	if (input.api !== undefined) out.api = input.api === true;
	if (input.permission !== undefined) {
		if (input.permission !== null && (typeof input.permission !== 'string' || !/^[\w-]{0,64}$/.test(input.permission))) throw new BadRequest('permission must be a preset name.');
		out.permission = input.permission || null;
	}
	if (input.model !== undefined) {
		const m = input.model;
		if (m !== null && (typeof m?.provider !== 'string' || typeof m?.model !== 'string' || m.provider === '' || m.model === '')) throw new BadRequest('model must be { provider, model } or null.');
		out.model = m === null ? null : { provider: m.provider, model: m.model, ...(typeof m.reasoningEffort === 'string' && m.reasoningEffort ? { reasoningEffort: m.reasoningEffort } : {}) };
	}
	if (input.projectId !== undefined) {
		if (input.projectId !== null && (typeof input.projectId !== 'string' || !/^[\w.-]{1,200}$/.test(input.projectId))) throw new BadRequest('projectId must name a project, or be null.');
		out.projectId = input.projectId || null;
	}
	if (input.workspaceId !== undefined) {
		if (input.workspaceId !== null && typeof input.workspaceId !== 'string') throw new BadRequest('workspaceId must be text or null.');
		out.workspaceId = input.workspaceId || null;
	}
	if (input.capabilityProfileId !== undefined) {
		if (input.capabilityProfileId !== null && (typeof input.capabilityProfileId !== 'string' || !/^[\w.-]{1,100}$/.test(input.capabilityProfileId))) throw new BadRequest('capabilityProfileId must name a capability profile.');
		out.capabilityProfileId = input.capabilityProfileId || null;
	}
	if (input.checks !== undefined) {
		try { out.checks = validateChecks(input.checks ?? []); } catch (error) { throw new BadRequest(error.message); }
	}
	if (input.notify !== undefined) {
		const n = input.notify ?? {};
		const mode = n.mode ?? 'never';
		if (!NOTIFY.includes(mode)) throw new BadRequest(`notify.mode must be one of ${NOTIFY.join(', ')}.`);
		const url = typeof n.url === 'string' ? n.url.trim() : '';
		if (url !== '') {
			let parsed;
			try {
				parsed = new URL(url);
			} catch {
				throw new BadRequest('notify.url must be a URL.');
			}
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new BadRequest('notify.url must be http or https.');
		}
		if (mode !== 'never' && url === '') throw new BadRequest('Add a webhook URL to be notified.');
		out.notify = { mode, url };
	}
	return out;
}

/** True when the task has at least one way to start. */
export function hasTrigger(task) {
	return Boolean(task.schedule || task.custom || task.github || task.api);
}

const newSecret = () => randomBytes(24).toString('hex');

function safeEqual(a, b) {
	const x = Buffer.from(String(a));
	const y = Buffer.from(String(b));
	return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Check one hook request against a task's addons. Returns { ok, input, why, pong, ignored }.
 * GitHub: X-Hub-Signature-256 over the raw body, event in the task's list,
 * repository and action filters. API: `Authorization: Bearer <secret>`, the
 * body (JSON `input`, or text) handed to the run.
 */
export function checkHook(task, headers, raw) {
	const event = headers.get('x-github-event');
	if (event) {
		if (!task.github) return { ok: false, why: 'no GitHub trigger' };
		const signature = headers.get('x-hub-signature-256') ?? '';
		const expected = `sha256=${createHmac('sha256', task.secret).update(raw).digest('hex')}`;
		if (!safeEqual(signature, expected)) return { ok: false, why: 'bad signature' };
		if (event === 'ping') return { ok: true, pong: true };
		if (!task.github.events.includes(event)) return { ok: true, ignored: `event ${event} is not one this task listens to` };
		let payload;
		try {
			payload = JSON.parse(raw.toString('utf8'));
		} catch {
			return { ok: true, ignored: 'the payload is not JSON (set the webhook content type to application/json)' };
		}
		const repo = payload?.repository?.full_name ?? '';
		if (task.github.repo && repo.toLowerCase() !== task.github.repo.toLowerCase()) return { ok: true, ignored: `repository ${repo} is filtered out` };
		const action = payload?.action ?? '';
		if (task.github.actions?.length && !task.github.actions.includes(action)) return { ok: true, ignored: `action ${action || '(none)'} is filtered out` };
		return { ok: true, input: githubInput(event, payload, headers.get('x-github-delivery')) };
	}
	if (!task.api) return { ok: false, why: 'no API trigger' };
	const auth = headers.get('authorization') ?? '';
	if (!safeEqual(auth, `Bearer ${task.secret}`)) return { ok: false, why: 'bad token' };
	let input = '';
	const body = raw.toString('utf8').trim();
	if (body) {
		try {
			const parsed = JSON.parse(body);
			input = typeof parsed?.input === 'string' ? parsed.input : JSON.stringify(parsed, null, 2);
		} catch {
			input = body;
		}
	}
	return { ok: true, input: input ? `Input from the API call:\n${input.slice(0, MAX_INPUT)}` : 'Started by an API call, with no input.' };
}

/** A readable summary of a GitHub event, then the payload, capped. */
function githubInput(event, p, delivery) {
	const lines = [`This run was triggered by the GitHub event \`${event}\`${p?.action ? ` (action \`${p.action}\`)` : ''}${p?.repository?.full_name ? ` on ${p.repository.full_name}` : ''}.`];
	const item = p?.pull_request ?? p?.issue ?? p?.release ?? p?.workflow_run ?? p?.check_suite ?? null;
	if (item?.title || item?.name) lines.push(`Title: ${item.title ?? item.name}`);
	if (item?.html_url) lines.push(`Link: ${item.html_url}`);
	if (p?.ref) lines.push(`Ref: ${p.ref}`);
	if (p?.sender?.login) lines.push(`By: ${p.sender.login}`);
	if (event === 'push' && Array.isArray(p?.commits)) lines.push(`Commits: ${p.commits.length}${p.compare ? ` (${p.compare})` : ''}`);
	if (delivery) lines.push(`Delivery: ${delivery}`);
	let payload = JSON.stringify(p);
	if (payload.length > MAX_INPUT) payload = `${payload.slice(0, MAX_INPUT)}…(truncated)`;
	lines.push('', 'Payload:', '```json', payload, '```');
	return lines.join('\n');
}

// ------------------------------------------------------------------- runs

async function notify(task, run) {
	const mode = task.notify?.mode ?? 'never';
	if (mode === 'never' || !task.notify?.url) return;
	const bad = run.status === 'failed' || run.status === 'uncertain';
	if (mode === 'failure' && !bad) return;
	const title = bad ? `Automation failed: ${task.name}` : `Automation finished: ${task.name}`;
	const body = bad ? (run.error ?? 'The run failed.') : `Run started ${run.startedAt}, finished ${run.finishedAt} (${run.status}).`;
	try {
		await fetch(task.notify.url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', title, tags: bad ? 'warning' : 'white_check_mark' },
			body: JSON.stringify({ title, message: body, task: { id: task.id, name: task.name }, run }),
			signal: AbortSignal.timeout(15_000),
		});
	} catch (error) {
		log(`notify ${task.id}: ${messageOf(error)}`);
	}
}

function events(agent) {
	try {
		return agent.session.ownEvents();
	} catch (error) {
		log(`read session events: ${messageOf(error)}`);
		return [];
	}
}

/** Index of the event that carries a delivered message, or -1. */
function messageIndex(list, messageId) {
	for (let i = list.length - 1; i >= 0; i--) {
		try {
			if (JSON.stringify(list[i]).includes(messageId)) return i;
		} catch { /* an event that cannot be read is not the message */ }
	}
	return -1;
}

/** How the first turn after `from` ended: { kind, error? }, or null. */
export function turnEndAfter(list, from) {
	for (let i = Math.max(from, 0); i < list.length; i++) {
		const event = list[i];
		if (event?.type === 'turn/end') return (event.data ?? event).reason ?? { kind: 'completed' };
	}
	return null;
}

/** Reason of the last `turn/end` in the event list, or null when no turn has ended. */
export function lastTurnEnd(list) {
	for (let i = list.length - 1; i >= 0; i--) {
		const event = list[i];
		if (event?.type === 'turn/end') return (event.data ?? event).reason ?? { kind: 'completed' };
	}
	return null;
}

function cwdOf(agent, optional) {
	let cwd = agent.session?.header?.cwd ?? agent.session?.meta?.cwd;
	try { cwd = optional('workingDirectory')?.get(agent.session) ?? cwd; } catch { /* the header's folder */ }
	return cwd;
}

// --------------------------------------------------------------- the view

function blankAddons() {
	return { github: null, api: false, secret: newSecret(), permission: null, model: null, projectId: null, capabilityProfileId: null, checks: [], notify: { mode: 'never', url: '' }, runs: [], failures: 0, pending: [] };
}

/**
 * The id in a task's webhook address. The gate's door takes a bare UUID, so a dsh
 * id `schedule-<uuid>` goes without its prefix; a moved task keeps its old id.
 */
export const hookId = (id, addons) => addons?.movedFrom ?? id.replace(/^schedule-/, '');

/** The task as the apps and the older page know it: dsh's task with its addons. */
function viewOf(entry, addons, { registry, running }) {
	const login = process.env.VERTEX_USER || process.env.HARNESS_USER;
	const rule = entryToRule(entry);
	const cwd = entry.target?.create?.cwd;
	let workspaceId = null;
	try { workspaceId = cwd ? (registry?.list() ?? []).find((w) => w.path === cwd)?.id ?? null : null; } catch { /* no workspaces */ }
	const status = entry.status === 'paused' && addons.disabledReason ? 'disabled' : entry.status;
	const floor = entry.deliveryFloorEndsAt && entry.deliveryFloorEndsAt > entry.scheduledAt ? entry.deliveryFloorEndsAt : entry.scheduledAt;
	return {
		id: entry.id,
		name: entry.title,
		prompt: entry.prompt,
		status,
		schedule: rule,
		custom: !rule && !noSchedule(entry),
		github: addons.github ?? null,
		api: addons.api === true,
		secret: addons.secret,
		permission: addons.permission ?? null,
		model: addons.model ?? null,
		workspaceId,
		cwd: cwd ?? null,
		target: entry.target?.kind ?? null,
		connectors: null,
		checks: addons.checks ?? [],
		notify: addons.notify ?? { mode: 'never', url: '' },
		projectId: addons.projectId ?? null,
		capabilityProfileId: addons.capabilityProfileId ?? null,
		nextRunAt: entry.status === 'active' && !noSchedule(entry) ? floor : null,
		runs: addons.runs ?? [],
		running: running.has(entry.id) || entry.executionActive === true,
		label: rule ? describe(rule) : noSchedule(entry) ? '' : 'Custom schedule',
		hookPath: login ? `/__hooks/${login}/${hookId(entry.id, addons)}` : `${HOOK_PATH}?task=${hookId(entry.id, addons)}`,
		disabledReason: addons.disabledReason ?? null,
		createdAt: entry.createdAt ?? null,
		updatedAt: entry.updatedAt ?? null,
	};
}

// -------------------------------------------------------------------- body

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
	const store = createStore();
	const sc = ctx.sessionController;
	const schedule = ctx.schedule;
	/** Task id -> run being followed. */
	const running = new Map();
	/** Sessions whose run settings were already applied. */
	const prepared = new Set();
	let stopped = false;
	const optional = (name) => {
		try {
			return ctx.get(name);
		} catch {
			return undefined;
		}
	};
	const registry = () => optional('workspaceRegistry');

	const addonsOf = async (id) => {
		const data = await store.load();
		data.tasks[id] ??= blankAddons();
		return data.tasks[id];
	};
	const entryOf = async (id) => {
		const entry = await schedule.view({ id });
		if (!entry || 'code' in entry) throw new BadRequest('No such task. Refresh the page.');
		return entry;
	};
	const viewFor = async (entry) => viewOf(entry, await addonsOf(entry.id), { registry: registry(), running });

	// ------------------------------------------------- the run's session

	/** The dsh task whose delivery is creating `sessionId`, if any. */
	const taskOfSession = async (sessionId) => {
		const entries = await schedule.catalog();
		const once = entries.find((e) => e.target?.kind === 'new_once' && e.target.sessionId === sessionId);
		if (once) return once;
		// A `new` target reserves the Session id in the stored task before creating it;
		// dsh keeps that reservation out of its catalog, so it is read from the Schedule
		// domain the service opened. Absent on another dsh: settings then apply to
		// `new_once` targets only.
		try {
			const domain = await schedule.ready;
			for (const [id, task] of domain?.table?.('tasks')?.entries?.() ?? []) {
				if (task?.pendingDelivery?.targetSessionId === sessionId) return entries.find((e) => e.id === id);
			}
		} catch (error) {
			log(`read the Schedule reservations: ${messageOf(error)}`);
		}
		return undefined;
	};

	/** Model, permission mode, lane and capability profile of one run's session. */
	const prepare = async (sessionId, agent) => {
		if (prepared.has(sessionId)) return;
		const entry = await taskOfSession(sessionId);
		if (!entry || entry.target?.kind === 'session') return;
		prepared.add(sessionId);
		try {
			await applySettings(sessionId, agent, entry);
		} catch (error) {
			// Retried deliveries of this session go through every setting again.
			prepared.delete(sessionId);
			throw error;
		}
	};

	/** Whether the task's project (project settings plugin) is paused. */
	const projectPaused = async (projectId) => {
		if (!projectId) return false;
		try { return Boolean((await optional('projectSettings')?.get?.(projectId))?.paused); } catch { return false; }
	};

	const applySettings = async (sessionId, agent, entry) => {
		const addons = (await store.load()).tasks[entry.id];
		if (!addons) return;
		// A paused project starts nothing, its scheduled tasks included: the delivery
		// is refused here, and dsh retries it once the project is resumed.
		if (await projectPaused(addons.projectId)) {
			if (!(addons.runs ?? []).some((r) => r.status === 'skipped' && r.sessionId === sessionId)) {
				const now = new Date().toISOString();
				addons.runs = [{ id: randomUUID(), trigger: addons.pending?.[0]?.trigger ?? 'schedule', scheduledAt: now, startedAt: now, finishedAt: now, status: 'skipped', sessionId, error: 'The project is paused.' }, ...(addons.runs ?? [])].slice(0, MAX_RUNS);
				await store.save();
			}
			throw new Error('The project is paused; the automation does not start.');
		}
		if (addons.capabilityProfileId) {
			const capabilities = optional('vertexCapabilities');
			if (!capabilities?.bindSession) throw new Error('Capability enforcement is unavailable; the automation cannot start.');
			await capabilities.bindSession(sessionId, addons.capabilityProfileId);
		}
		await optional(COMPUTE)?.setLane?.(sessionId, 'background');
		if (addons.model) {
			const selected = { provider: addons.model.provider, model: addons.model.model, ...(addons.model.reasoningEffort ? { reasoningEffort: addons.model.reasoningEffort } : {}) };
			try {
				await optional('llm')?.resolveCallConfig?.(selected);
				agent.model.select(selected);
			} catch (error) {
				log(`model ${selected.provider}/${selected.model} for ${entry.id}: ${messageOf(error)}; the default model runs`);
			}
		}
		if (addons.permission) {
			const presets = optional('permissionPresets');
			if (presets === undefined) log('permission modes are not available on this server');
			else presets.set(agent.session, addons.permission);
		}
	};

	ctx.on('schedule/resolve-agent', async (sessionId, next) => {
		const agent = await next();
		if (!stopped) await prepare(sessionId, agent);
		return agent;
	});

	// ----------------------------------------------------- following runs

	const record = (addons, run) => {
		addons.runs = [run, ...(addons.runs ?? []).filter((r) => r.id !== run.id)].slice(0, MAX_RUNS);
	};

	/** Follow one delivered run to the end of its turn, then check, record and notify. */
	const follow = (entry, addons, run) => {
		running.set(entry.id, run);
		(async () => {
			const resolved = await sc.resolveAgent(run.sessionId);
			if ('error' in resolved) throw resolved.error;
			const agent = resolved.agent;
			const deadline = Date.parse(run.startedAt) + RUN_LIMIT_MS;
			let end = null;
			while (!stopped) {
				const list = events(agent);
				const at = messageIndex(list, run.messageId);
				end = at >= 0 && agent.status === 'idle' ? turnEndAfter(list, at + 1) : null;
				if (end || Date.now() > deadline) break;
				await new Promise((resolve) => setTimeout(resolve, POLL_MS).unref?.());
			}
			if (stopped) return;
			if (!end) {
				run.status = 'uncertain';
				run.error = 'Still running after 6 hours; outcome is uncertain. Open the session before starting another run.';
			} else if (end.kind === 'error') {
				run.status = 'failed';
				run.error = String(end.error?.message ?? 'The turn failed.').slice(0, 500);
			} else if (end.kind === 'aborted') {
				run.status = 'failed';
				run.error = 'The run was stopped.';
			} else if (end.kind !== 'completed') {
				run.status = 'unverified';
				run.error = `The turn ended with ${end.kind}; completion has not been verified.`;
			} else {
				run.receipt = await verifyChecks(run.checks ?? [], { cwd: cwdOf(agent, optional) });
				run.status = run.receipt.status;
				if (run.status === 'failed') run.error = 'One or more acceptance checks failed.';
			}
		})().catch((error) => {
			run.status = 'failed';
			run.error = messageOf(error);
		}).finally(async () => {
			if (stopped) return;
			if (running.get(entry.id) === run) running.delete(entry.id);
			run.finishedAt = new Date().toISOString();
			const turnFailed = run.status === 'failed' && !run.receipt;
			addons.failures = turnFailed ? (addons.failures ?? 0) + 1 : 0;
			if (addons.failures >= MAX_FAILURES && entry.target?.kind !== 'session') {
				try {
					const now = await schedule.view({ id: entry.id });
					if (now && !('code' in now) && now.status === 'active') {
						await schedule.edit({ id: entry.id, action: 'update', patch: { active: false } });
						addons.disabledReason = `Paused after ${addons.failures} failed runs in a row: ${run.error}`;
					}
				} catch (error) {
					log(`pause ${entry.id}: ${messageOf(error)}`);
				}
			}
			await store.save();
			await notify({ id: entry.id, name: entry.title, notify: addons.notify }, run);
		});
	};

	/**
	 * Read dsh's catalog: a new delivery of a task becomes a run of its addons,
	 * followed to its end. The first read of a task only notes its latest delivery.
	 */
	let syncing = Promise.resolve();
	const sync = () => {
		syncing = syncing.then(async () => {
			if (stopped) return;
			const data = await store.load();
			const entries = await schedule.catalog();
			let changed = false;
			for (const entry of entries) {
				const addons = data.tasks[entry.id] ??= blankAddons();
				// Resumed on dsh's page after the addons paused it.
				if (addons.disabledReason && entry.status === 'active') { delete addons.disabledReason; addons.failures = 0; changed = true; }
				const last = entry.lastDelivery;
				if (!last || last.messageId === addons.lastMessageId) {
					if (addons.seen !== true) { addons.seen = true; changed = true; }
					continue;
				}
				addons.lastMessageId = last.messageId;
				changed = true;
				if (addons.seen !== true && !addons.pending?.length) { addons.seen = true; continue; }
				addons.seen = true;
				const trigger = addons.pending?.shift()?.trigger ?? 'schedule';
				const run = { id: last.messageId, messageId: last.messageId, trigger, scheduledAt: last.scheduledAt, startedAt: last.deliveredAt, status: 'running', sessionId: last.targetSessionId, checks: structuredClone(addons.checks ?? []) };
				record(addons, run);
				follow(entry, addons, run);
			}
			// The addons of a task deleted on dsh's page go with it.
			const ids = new Set(entries.map((e) => e.id));
			for (const id of Object.keys(data.tasks)) {
				if (!ids.has(id)) { delete data.tasks[id]; changed = true; }
			}
			if (changed) await store.save();
		}).catch((error) => log(`sync: ${messageOf(error)}`));
		return syncing;
	};
	ctx.on('schedule/changed', () => { sync(); });

	// ------------------------------------------------------------ actions

	const cwdFor = (workspaceId) => {
		if (!workspaceId) return undefined;
		try { return registry()?.get?.(workspaceId)?.path ?? registry()?.list?.().find((w) => w.id === workspaceId)?.path; } catch { return undefined; }
	};
	const targetFor = (workspaceId) => {
		const cwd = cwdFor(workspaceId);
		return { kind: 'new', ...(cwd ? { create: { cwd } } : {}) };
	};
	const mustSucceed = (result) => {
		if (result && 'code' in result) {
			if (result.code === 'schedule_conflict') throw new BadRequest('The task changed meanwhile. Refresh and try again.');
			if (result.code === 'schedule_execution_pending') throw new BadRequest('This task is already running.');
			throw new BadRequest('No such task. Refresh the page.');
		}
		return result;
	};
	const remoteMessage = (error) => {
		if (error?.code === 'schedule/input-invalid' || error?.name === 'ScheduleInputError') return new BadRequest(messageOf(error));
		return error;
	};
	const setAddons = (addons, fields) => {
		for (const key of ADDON_FIELDS) if (fields[key] !== undefined) addons[key] = fields[key];
	};

	/** Hand one trigger's input to a task, as a run of dsh's. */
	const deliver = async (entry, trigger, input) => {
		const addons = await addonsOf(entry.id);
		(addons.pending ??= []).push({ trigger, at: new Date().toISOString() });
		try {
			if (input) await schedule.submit(entry.id, { text: input });
			else mustSucceed(await schedule.run({ id: entry.id }));
		} catch (error) {
			addons.pending.pop();
			if (error?.code === 'SOURCE_TASK_BUSY') throw new BadRequest('The previous run is still going, or the task ran less than a minute ago.');
			if (error?.code === 'SOURCE_TASK_INACTIVE') throw new BadRequest('The task is paused. Resume it first.');
			throw remoteMessage(error);
		}
		await sync();
		return (await addonsOf(entry.id)).runs?.[0] ?? null;
	};

	const act = async (body) => {
		const action = body?.action;
		switch (action) {
			case 'create': {
				const fields = checkTask(body.task);
				if (!hasTrigger(fields)) throw new BadRequest('Add at least one trigger.');
				let entry;
				try {
					entry = await schedule.create({ title: fields.name, prompt: fields.prompt, timing: ruleToTiming(fields.schedule ?? null), target: targetFor(fields.workspaceId) });
				} catch (error) { throw remoteMessage(error); }
				const data = await store.load();
				const addons = data.tasks[entry.id] = { ...blankAddons(), seen: true };
				setAddons(addons, fields);
				await store.save();
				return { task: await viewFor(entry) };
			}
			case 'update': {
				const entry = await entryOf(body.id);
				const addons = await addonsOf(entry.id);
				const fields = checkTask(body.task, true);
				const before = viewOf(entry, addons, { registry: registry(), running });
				if (!hasTrigger({ ...before, ...fields, custom: fields.schedule === undefined && before.custom === true })) throw new BadRequest('Add at least one trigger.');
				const patch = {};
				if (fields.name !== undefined && fields.name !== entry.title) patch.title = fields.name;
				if (fields.prompt !== undefined && fields.prompt !== entry.prompt) patch.prompt = fields.prompt;
				if (fields.schedule !== undefined && JSON.stringify(fields.schedule) !== JSON.stringify(before.schedule)) patch.timing = ruleToTiming(fields.schedule);
				if (fields.workspaceId !== undefined && fields.workspaceId !== before.workspaceId) patch.target = targetFor(fields.workspaceId);
				if (entry.status === 'ended' && (fields.schedule || fields.github || fields.api)) patch.active = true;
				let next = entry;
				if (Object.keys(patch).length > 0) {
					try { next = mustSucceed(await schedule.edit({ id: entry.id, action: 'update', patch })); } catch (error) { throw remoteMessage(error); }
				}
				setAddons(addons, fields);
				await store.save();
				return { task: await viewFor(next) };
			}
			case 'pause':
			case 'resume': {
				const entry = await entryOf(body.id);
				const addons = await addonsOf(entry.id);
				let next = entry;
				if (action === 'resume' && noSchedule(entry) && entry.status === 'ended') {
					next = mustSucceed(await schedule.edit({ id: entry.id, action: 'update', patch: { timing: NO_SCHEDULE, active: true } }));
				} else if ((entry.status === 'active') !== (action === 'resume')) {
					try { next = mustSucceed(await schedule.edit({ id: entry.id, action: 'update', patch: { active: action === 'resume' } })); } catch (error) { throw remoteMessage(error); }
				}
				addons.failures = 0;
				delete addons.disabledReason;
				await store.save();
				return { task: await viewFor(next) };
			}
			case 'delete': {
				const entry = await entryOf(body.id);
				mustSucceed(await schedule.edit({ id: entry.id, action: 'delete' }));
				const data = await store.load();
				delete data.tasks[entry.id];
				await store.save();
				return { deleted: entry.id };
			}
			case 'run': {
				const entry = await entryOf(body.id);
				const input = typeof body.input === 'string' && body.input.trim() ? `Input:\n${body.input.trim().slice(0, MAX_INPUT)}` : '';
				const run = await deliver(entry, 'manual', input);
				return { run, task: await viewFor(await entryOf(entry.id)) };
			}
			case 'verify': {
				const entry = await entryOf(body.id);
				const addons = await addonsOf(entry.id);
				const run = (addons.runs ?? []).find((r) => r.id === body.runId);
				if (!run?.sessionId) throw new BadRequest('No session exists for this run.');
				if (running.get(entry.id) === run) throw new BadRequest('This run is still being followed.');
				const resolved = await sc.resolveAgent(run.sessionId);
				if ('error' in resolved) throw resolved.error;
				const agent = resolved.agent;
				const list = events(agent);
				if (agent.status !== 'idle' || messageIndex(list, run.messageId) < 0 || lastTurnEnd(list)?.kind !== 'completed') throw new BadRequest('The original session must be idle after a completed turn before rechecking its final outcome.');
				run.receipt = await verifyChecks(run.checks ?? addons.checks ?? [], { cwd: cwdOf(agent, optional) });
				run.status = run.receipt.status;
				run.error = run.status === 'failed' ? 'One or more acceptance checks failed.' : null;
				await store.save();
				return { run, task: await viewFor(entry) };
			}
			case 'rotate': {
				const entry = await entryOf(body.id);
				const addons = await addonsOf(entry.id);
				addons.secret = newSecret();
				await store.save();
				return { task: await viewFor(entry) };
			}
			default:
				throw new BadRequest('Unknown action. Allowed: create, update, pause, resume, delete, run, verify, rotate.');
		}
	};

	const options = async () => {
		const capabilityProfiles = optional('vertexCapabilities');
		const out = { workflows: [], capabilityProfiles: capabilityProfiles?.state ? (await capabilityProfiles.state()).profiles ?? [] : [], timeZone: hostZone(), githubEvents: GITHUB_EVENTS, models: [], defaultModel: null, permissions: [], defaultPermission: null, workspaces: [], connectors: [], reminders: 0, addons: true };
		try {
			const catalog = await modelCatalog({ modelController: optional('modelController'), sessionController: sc });
			out.defaultModel = catalog.default ?? null;
			out.models = (catalog.groups ?? []).flatMap((g) => g.models.map((m) => ({ provider: g.id, providerName: g.name, model: m.id, name: m.name, efforts: Object.keys(m.reasoning?.efforts ?? {}) })));
		} catch (error) {
			log(`model catalog: ${messageOf(error)}`);
		}
		const presets = optional('permissionPresets');
		if (presets) {
			try {
				const catalog = presets.catalog();
				out.permissions = catalog.defaultOptions.map((o) => {
					let approval = null;
					try { approval = presets.resolve(o.value).approval ?? null; } catch { /* no approval hint */ }
					return { value: o.value, name: o.name, description: o.description ?? '', approval };
				});
				out.defaultPermission = presets.defaultPreset;
			} catch (error) {
				log(`permission catalog: ${messageOf(error)}`);
			}
		}
		try {
			out.workspaces = (registry()?.list() ?? []).map((w) => ({ id: w.id, title: w.title, path: w.path }));
		} catch (error) {
			log(`workspaces: ${messageOf(error)}`);
		}
		return out;
	};

	const tasks = async () => {
		await syncing;
		const data = await store.load();
		const reg = registry();
		return (await schedule.catalog()).map((entry) => viewOf(entry, data.tasks[entry.id] ?? blankAddons(), { registry: reg, running }));
	};

	// For other bundles (project-threads: a project's scheduled tasks), the same as the routes.
	ctx.provide?.('vertexAutomations', { tasks, act });

	ctx.connection.fetch.register({
		path: STATE_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => {
			try {
				return json({ tasks: await tasks(), options: await options() });
			} catch (error) {
				return json({ error: messageOf(error) }, 500);
			}
		},
	});

	ctx.connection.fetch.register({
		path: ACT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			try {
				return json(await act(body));
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof BadRequest ? 400 : 500);
			}
		},
	});

	ctx.connection.fetch.register({
		path: HOOK_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const id = new URL(request.url).searchParams.get('task') ?? '';
			const raw = Buffer.from(await request.arrayBuffer());
			const data = await store.load();
			// A task moved from the older plugin keeps answering at its old address.
			const known = Object.keys(data.tasks).find((key) => key === id || hookId(key, data.tasks[key]) === id);
			const found = known ? await schedule.view({ id: known }).catch(() => undefined) : undefined;
			const entry = found && !('code' in found) ? found : undefined;
			const addons = entry ? data.tasks[entry.id] : undefined;
			const verdict = addons ? checkHook(addons, request.headers, raw) : { ok: false, why: 'no such task' };
			if (!verdict.ok) {
				log(`hook ${id.slice(0, 8)} refused: ${verdict.why}`);
				return json({ error: 'not found' }, 404);
			}
			if (verdict.pong) return json({ ok: true, pong: true });
			if (verdict.ignored) return json({ ok: true, ignored: verdict.ignored }, 202);
			if (entry.status !== 'active') return json({ ok: true, ignored: `the task is ${entry.status}` }, 202);
			const trigger = request.headers.get('x-github-event') ? 'github' : 'api';
			try {
				const run = await deliver(entry, trigger, verdict.input);
				return json({ ok: true, run: run && { id: run.id, status: run.status, sessionId: run.sessionId, error: run.error ?? null } }, 202);
			} catch (error) {
				if (error instanceof BadRequest) return json({ ok: true, ignored: error.message }, 202);
				log(`hook ${id.slice(0, 8)}: ${messageOf(error)}`);
				return json({ ok: false, error: messageOf(error) }, 500);
			}
		},
	});

	// Start: move the older plugin's tasks into dsh once, take up runs that were
	// being followed, then read the catalog.
	(async () => {
		await migrate({ schedule, store, targetFor, log });
		const data = await store.load();
		const entries = await schedule.catalog();
		for (const entry of entries) {
			const addons = data.tasks[entry.id];
			for (const run of addons?.runs ?? []) {
				if (run.status === 'running' && run.sessionId && run.messageId && !running.has(entry.id)) follow(entry, addons, run);
			}
		}
		await sync();
	})().catch((error) => log(`start: ${messageOf(error)}`));

	ctx.effect(() => () => { stopped = true; }, 'automations: runs');
}

// ---------------------------------------------------------------- migration

/**
 * Move the tasks of the older plugin (tasks.json) into dsh's Automation tasks,
 * once: each becomes a dsh task (its own schedule, or none, a new session at
 * every run, in its workspace) with its triggers, model, permission mode,
 * checks and webhook as addons, its secret kept so webhooks keep working. Its
 * webhook address changes with its id, so the old id is kept in `movedFrom`.
 * The file is then renamed tasks.moved-to-dsh.json.
 */
export async function migrate({ schedule, store, targetFor, log, file = join(dshHome(), 'automations', 'tasks.json') }) {
	let old;
	try {
		old = JSON.parse(await readFile(file, 'utf8'));
	} catch (error) {
		if (error?.code !== 'ENOENT') log(`could not read ${file}: ${messageOf(error)}`);
		return { moved: 0 };
	}
	const data = await store.load();
	let moved = 0;
	const left = [];
	for (const task of Array.isArray(old?.tasks) ? old.tasks : []) {
		if (Object.values(data.tasks).some((a) => a.movedFrom === task.id)) continue;
		if (task.workflow) { left.push(task); continue; }
		try {
			const schedule0 = task.schedule ? checkRule(task.schedule) : null;
			const once = schedule0?.kind === 'once' && Date.parse(`${schedule0.date}T${schedule0.time}:00Z`) < Date.now() - 86_400_000;
			const entry = await schedule.create({ title: String(task.name || 'Automation task').slice(0, MAX_NAME), prompt: String(task.prompt || task.name || 'Run.'), timing: once || !schedule0 ? NO_SCHEDULE : ruleToTiming(schedule0), target: targetFor(task.workspaceId) });
			const addons = { ...blankAddons(), seen: true, movedFrom: task.id, secret: task.secret || newSecret(), runs: (task.runs ?? []).map((r) => (r.status === 'running' || r.status === 'starting' ? { ...r, status: 'interrupted' } : r)).slice(0, MAX_RUNS) };
			for (const key of ADDON_FIELDS) if (task[key] !== undefined) addons[key] = task[key];
			if (task.status === 'disabled') addons.disabledReason = task.disabledReason || 'Disabled after failed runs.';
			data.tasks[entry.id] = addons;
			await store.save();
			if (task.status !== 'active' || (once && !task.github && !task.api)) await schedule.edit({ id: entry.id, action: 'update', patch: { active: false } });
			moved += 1;
		} catch (error) {
			log(`task "${task.name}" was not moved: ${messageOf(error)}`);
			left.push(task);
		}
	}
	if (left.length === 0) {
		await rename(file, file.replace(/tasks\.json$/, 'tasks.moved-to-dsh.json'));
	} else {
		log(`${left.length} task(s) stay in ${file} (workflow tasks, or not movable)`);
		await writeFile(file, `${JSON.stringify({ ...old, tasks: left }, null, 2)}\n`, { mode: 0o600 });
		await writeFile(file.replace(/tasks\.json$/, 'tasks.moved-to-dsh.json'), `${JSON.stringify({ ...old, tasks: (old.tasks ?? []).filter((t) => !left.includes(t)) }, null, 2)}\n`, { mode: 0o600 });
	}
	return { moved, left: left.length };
}
