// node automations/test.mjs: rules to dsh timings and back, task checks, hook verification, the move of older tasks.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkRule } from '@local/vertex-kit/schedule';
import { checkHook, checkTask, createStore, hasTrigger, hookId, lastTurnEnd, migrate, turnEndAfter } from './index.js';
import { NO_SCHEDULE, entryToRule, noSchedule, ruleToTiming } from './timing.js';

// ---- rules -> dsh timing -> rules
const rule = (r) => checkRule({ timeZone: 'Europe/Paris', ...r });
assert.deepEqual(ruleToTiming(rule({ kind: 'daily', time: '09:00' })), { kind: 'daily', daily: { time: '09:00:00', time_zone: 'Europe/Paris' } });
assert.deepEqual(ruleToTiming(rule({ kind: 'weekdays', time: '08:30' })).weekly.weekdays, [1, 2, 3, 4, 5]);
assert.deepEqual(ruleToTiming(rule({ kind: 'hourly', minute: 15 })), { kind: 'cron', cron: { expression: '15 * * * *', time_zone: 'Europe/Paris' } });
assert.deepEqual(ruleToTiming(rule({ kind: 'monthly', day: 5, time: '10:30' })).cron.expression, '30 10 5 * *');
assert.match(ruleToTiming(rule({ kind: 'monthly', day: 31, time: '10:30' })).rrule, /TZID=Europe\/Paris:20000101T103000\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1/);
assert.deepEqual(ruleToTiming(rule({ kind: 'once', date: '2030-01-02', time: '07:00' })), { kind: 'at', at: { date: '2030-01-02', time: '07:00:00', time_zone: 'Europe/Paris' } });
assert.equal(ruleToTiming(null), NO_SCHEDULE);

const back = (entry) => entryToRule({ id: 'x', title: 't', prompt: 'p', scheduledAt: '2030-01-01T00:00:00.000Z', ...entry });
assert.deepEqual(back({ kind: 'daily', time: '09:00:00.000', timeZone: 'Europe/Paris' }), { kind: 'daily', time: '09:00', timeZone: 'Europe/Paris' });
assert.deepEqual(back({ kind: 'weekly', time: '08:30:00.000', timeZone: 'UTC', weekdays: [5, 1, 2, 3, 4] }), { kind: 'weekdays', time: '08:30', timeZone: 'UTC' });
assert.deepEqual(back({ kind: 'weekly', time: '08:30:00.000', timeZone: 'UTC', weekdays: [3] }), { kind: 'weekly', time: '08:30', weekdays: [3], timeZone: 'UTC' });
assert.deepEqual(back({ kind: 'cron', expression: '15 * * * *', timeZone: 'UTC' }), { kind: 'hourly', minute: 15, timeZone: 'UTC' });
assert.deepEqual(back({ kind: 'cron', expression: '30 10 5 * *', timeZone: 'UTC' }), { kind: 'monthly', day: 5, time: '10:30', timeZone: 'UTC' });
assert.equal(back({ kind: 'cron', expression: '*/15 9-17 * * 1-5', timeZone: 'UTC' }), null);
// What dsh's guided editor writes.
assert.deepEqual(back({ kind: 'rrule', rrule: 'DTSTART;TZID=Asia/Shanghai:20261209T090000\nRRULE:FREQ=DAILY' }), { kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' });
assert.deepEqual(back({ kind: 'rrule', rrule: 'DTSTART;TZID=UTC:20261209T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE' }), { kind: 'weekly', time: '09:00', weekdays: [1, 3], timeZone: 'UTC' });
assert.deepEqual(back({ kind: 'rrule', rrule: 'DTSTART;TZID=UTC:20000101T103000\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1' }), { kind: 'monthly', day: 31, time: '10:30', timeZone: 'UTC' });
assert.equal(back({ kind: 'rrule', rrule: 'DTSTART;TZID=UTC:20261209T090000\nRRULE:FREQ=DAILY;INTERVAL=2' }), null);
assert.equal(back({ kind: 'every', everySeconds: 600 }), null);
// A task without a schedule of its own: dsh holds it at its single far run.
assert.equal(noSchedule({ kind: 'at', scheduledAt: '9999-01-01T00:00:00.000Z' }), true);
assert.equal(back({ kind: 'at', scheduledAt: '9999-01-01T00:00:00.000Z' }), null);
assert.equal(back({ kind: 'at', scheduledAt: '2030-01-02T06:00:00.000Z' }).kind, 'once');
// Every rule survives the round trip through dsh's own kinds.
for (const r of [{ kind: 'daily', time: '06:05' }, { kind: 'weekdays', time: '23:59' }, { kind: 'weekly', time: '12:00', weekdays: [6, 7] }, { kind: 'hourly', minute: 0 }, { kind: 'monthly', day: 12, time: '00:00' }, { kind: 'monthly', day: 31, time: '18:45' }]) {
	const timing = ruleToTiming(rule(r));
	const entry = timing.kind === 'daily' ? { kind: 'daily', time: `${timing.daily.time}.000`, timeZone: timing.daily.time_zone }
		: timing.kind === 'weekly' ? { kind: 'weekly', time: `${timing.weekly.time}.000`, timeZone: timing.weekly.time_zone, weekdays: timing.weekly.weekdays }
			: timing.kind === 'cron' ? { kind: 'cron', expression: timing.cron.expression, timeZone: timing.cron.time_zone }
				: { kind: 'rrule', rrule: timing.rrule };
	assert.deepEqual(back(entry), rule(r), JSON.stringify(r));
}

// ---- task checks
assert.throws(() => checkTask({ name: '', prompt: 'x' }));
assert.throws(() => checkTask({ name: 'a', prompt: 'b', github: { events: ['nope'] } }));
assert.throws(() => checkTask({ name: 'a', prompt: 'b', notify: { mode: 'always', url: '' } }));
assert.throws(() => checkTask({ name: 'a', prompt: 'b', workflow: { id: 'w', version: 1 } }), /Workflow/);
const fields = checkTask({ name: ' a ', prompt: 'b', github: { events: ['push'], repo: 'o/r', actions: 'opened, closed' }, api: true });
assert.deepEqual(fields.github, { events: ['push'], repo: 'o/r', actions: ['opened', 'closed'] });
assert.equal(fields.name, 'a');
assert.equal(hasTrigger({ schedule: null, github: null, api: false }), false);
assert.equal(checkTask({ name: 'Daily check', prompt: 'Look', projectId: 'p-1' }).projectId, 'p-1');
assert.throws(() => checkTask({ name: 'x', prompt: 'y', projectId: '../etc' }), /projectId/);

// ---- hooks
const task = { secret: 's3cret', github: { events: ['pull_request'], repo: 'o/r', actions: ['opened'] }, api: true };
const headers = (h) => new Headers(h);
const body = Buffer.from(JSON.stringify({ action: 'opened', repository: { full_name: 'o/r' }, pull_request: { title: 'T', html_url: 'https://x' } }));
const sig = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
const ok = checkHook(task, headers({ 'x-github-event': 'pull_request', 'x-hub-signature-256': sig }), body);
assert.equal(ok.ok, true);
assert.match(ok.input, /pull_request.*opened.*o\/r/s);
assert.equal(checkHook(task, headers({ 'x-github-event': 'pull_request', 'x-hub-signature-256': 'sha256=00' }), body).ok, false);
assert.ok(checkHook(task, headers({ 'x-github-event': 'push', 'x-hub-signature-256': `sha256=${createHmac('sha256', 's3cret').update('{}').digest('hex')}` }), Buffer.from('{}')).ignored);
assert.equal(checkHook(task, headers({ authorization: 'Bearer s3cret' }), Buffer.from('{"input":"hi"}')).input, 'Input from the API call:\nhi');
assert.match(checkHook(task, headers({ authorization: 'Bearer s3cret' }), Buffer.from('')).input, /no input/);
assert.equal(checkHook(task, headers({ authorization: 'Bearer nope' }), Buffer.from('')).ok, false);
assert.equal(checkHook({ ...task, api: false }, headers({ authorization: 'Bearer s3cret' }), Buffer.from('')).ok, false);
// The gate's door takes a bare UUID.
assert.equal(hookId('schedule-0b5d7e43-1111-4222-8333-944455556666', {}), '0b5d7e43-1111-4222-8333-944455556666');
assert.equal(hookId('schedule-x', { movedFrom: 'old-id' }), 'old-id');

// ---- turn ends
assert.deepEqual(turnEndAfter([{ type: 'message' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }], 1), { kind: 'completed' });
assert.equal(turnEndAfter([{ type: 'turn/end', data: { reason: { kind: 'error' } } }, { type: 'message' }], 1), null);

// A schedule dsh's own editor wrote that the addons cannot show still counts as a trigger.
assert.equal(hasTrigger({ custom: true }), true);
assert.equal(hasTrigger({ custom: false, schedule: null }), false);
// Re-verification reads the last ended turn, after a corrective turn too.
assert.deepEqual(lastTurnEnd([{ type: 'turn/end', data: { reason: { kind: 'error' } } }, { type: 'message' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }]), { kind: 'completed' });
assert.equal(lastTurnEnd([{ type: 'message' }]), null);

// ---- moving the older plugin's tasks into dsh
{
	const dir = await mkdtemp(join(tmpdir(), 'automations-'));
	await mkdir(join(dir, 'automations'));
	const file = join(dir, 'automations', 'tasks.json');
	await writeFile(file, JSON.stringify({ version: 1, tasks: [
		{ id: '11111111-1111-4111-8111-111111111111', name: 'Daily', prompt: 'Do it', status: 'active', schedule: { kind: 'daily', time: '09:00', timeZone: 'UTC' }, github: null, api: true, secret: 'keep', model: { provider: 'p', model: 'm' }, permission: 'auto', checks: [], notify: { mode: 'never', url: '' }, runs: [{ id: 'r', status: 'running' }] },
		{ id: '22222222-2222-4222-8222-222222222222', name: 'On PR', prompt: 'Review', status: 'paused', schedule: null, github: { events: ['pull_request'], repo: '', actions: [] }, api: false, secret: 's2' },
		{ id: '44444444-4444-4444-8444-444444444444', name: 'Old hook', prompt: 'x', status: 'active', schedule: { kind: 'once', date: '2020-01-01', time: '09:00', timeZone: 'UTC' }, api: true, secret: 's4' },
		{ id: '55555555-5555-4555-8555-555555555555', name: 'Old once', prompt: 'x', status: 'active', schedule: { kind: 'once', date: '2020-01-01', time: '09:00', timeZone: 'UTC' }, api: false, secret: 's5' },
		{ id: '33333333-3333-4333-8333-333333333333', name: 'Flow', prompt: 'x', status: 'active', workflow: { id: 'w', version: 1 } },
	] }));
	const created = [];
	const edits = [];
	const fake = {
		create: async (request) => { const entry = { id: `schedule-${created.length}`, ...request }; created.push(entry); return entry; },
		edit: async (request) => { edits.push(request); return {}; },
	};
	const store = createStore(join(dir, 'automations', 'addons.json'));
	const result = await migrate({ schedule: fake, store, targetFor: () => ({ kind: 'new' }), log: () => {}, file });
	assert.deepEqual(result, { moved: 4, left: 1 });
	assert.deepEqual(created[2].timing, NO_SCHEDULE);
	assert.deepEqual(created[0].timing, { kind: 'daily', daily: { time: '09:00:00', time_zone: 'UTC' } });
	assert.deepEqual(created[1].timing, NO_SCHEDULE);
	// A past one-time schedule keeps a webhook task active; without another trigger the task is paused.
	assert.deepEqual(edits, [{ id: 'schedule-1', action: 'update', patch: { active: false } }, { id: 'schedule-3', action: 'update', patch: { active: false } }]);
	const saved = JSON.parse(await readFile(join(dir, 'automations', 'addons.json'), 'utf8'));
	assert.equal(saved.tasks['schedule-0'].secret, 'keep');
	assert.equal(saved.tasks['schedule-0'].movedFrom, '11111111-1111-4111-8111-111111111111');
	assert.equal(saved.tasks['schedule-0'].permission, 'auto');
	assert.equal(saved.tasks['schedule-0'].runs[0].status, 'interrupted');
	assert.deepEqual(saved.tasks['schedule-1'].github.events, ['pull_request']);
	// The workflow task stays in tasks.json; the others are in tasks.moved-to-dsh.json.
	assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).tasks.map((t) => t.name), ['Flow']);
	assert.deepEqual(JSON.parse(await readFile(join(dir, 'automations', 'tasks.moved-to-dsh.json'), 'utf8')).tasks.map((t) => t.name), ['Daily', 'On PR', 'Old hook', 'Old once']);
	// A second start moves nothing again.
	assert.deepEqual(await migrate({ schedule: fake, store, targetFor: () => ({ kind: 'new' }), log: () => {}, file }), { moved: 0, left: 1 });
	assert.equal(created.length, 4);
	await access(file);
}

console.log('automations: all tests passed');
