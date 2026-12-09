/**
 * automations/timing.js: the bridge between the addons' rules and dsh's own
 * Schedule timing.
 *
 * The iPhone app, the project settings and the old page speak the kit's rules
 * (`@local/vertex-kit/schedule`: hourly, daily, weekdays, weekly, monthly,
 * once, each with a time and a zone). dsh stores a task's timing as one of its
 * own kinds (daily, weekly, cron, rrule, at...). `ruleToTiming` turns a rule
 * into a dsh create/edit `timing`; `entryToRule` reads a dsh catalog entry
 * back as a rule when one says the same thing, or null (shown as "Custom").
 *
 * A task that starts only on a GitHub event or an API call still needs a
 * timing in dsh: it gets a single run on 1 January 9999 (`NO_SCHEDULE`), read
 * back as no schedule.
 */

/** dsh timing of a task without a schedule of its own. */
export const NO_SCHEDULE = Object.freeze({ kind: 'at', at: Object.freeze({ date: '9999-01-01', time: '00:00:00', time_zone: 'UTC' }) });
const NO_SCHEDULE_YEAR = 9999;

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const pad = (n) => String(n).padStart(2, '0');
/** dsh takes HH:mm:ss. */
const hms = (time) => `${time}:00`;

/**
 * dsh timing for a checked rule, or NO_SCHEDULE for null.
 * @param rule - a rule checked by `checkRule`, or null.
 * @returns the `timing` of a dsh create or edit request.
 */
export function ruleToTiming(rule) {
	if (!rule) return NO_SCHEDULE;
	const zone = rule.timeZone || 'UTC';
	switch (rule.kind) {
		case 'hourly': return { kind: 'cron', cron: { expression: `${rule.minute} * * * *`, time_zone: zone } };
		case 'daily': return { kind: 'daily', daily: { time: hms(rule.time), time_zone: zone } };
		case 'weekdays': return { kind: 'weekly', weekly: { time: hms(rule.time), time_zone: zone, weekdays: [1, 2, 3, 4, 5] } };
		case 'weekly': return { kind: 'weekly', weekly: { time: hms(rule.time), time_zone: zone, weekdays: [...rule.weekdays] } };
		case 'monthly': {
			const [h, m] = rule.time.split(':').map(Number);
			// dsh's Cron skips a month without that day; the 31st means "the last day", which RRULE says as -1.
			if (rule.day === 31) return { kind: 'rrule', rrule: `DTSTART;TZID=${zone}:20000101T${pad(h)}${pad(m)}00\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1` };
			return { kind: 'cron', cron: { expression: `${m} ${h} ${rule.day} * *`, time_zone: zone } };
		}
		case 'once': return { kind: 'at', at: { date: rule.date, time: hms(rule.time), time_zone: zone } };
		default: throw new Error(`Unknown rule kind ${rule.kind}.`);
	}
}

/** Wall-clock parts of an instant in a zone. */
function local(ms, zone) {
	const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms));
	const get = (type) => parts.find((p) => p.type === type)?.value;
	return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/** A five-field Cron the rules can say: `M * * * *` (hourly) or `M H D * *` (monthly). */
function cronRule(expression, zone) {
	const f = expression.trim().split(/\s+/);
	if (f.length !== 5) return null;
	const num = (s, max) => (/^\d{1,2}$/.test(s) && Number(s) <= max ? Number(s) : null);
	const minute = num(f[0], 59);
	if (minute === null) return null;
	if (f[1] === '*' && f[2] === '*' && f[3] === '*' && f[4] === '*') return { kind: 'hourly', minute, timeZone: zone };
	const hour = num(f[1], 23);
	const day = num(f[2], 31);
	if (hour === null || day === null || day < 1 || f[3] !== '*' || f[4] !== '*') return null;
	const time = `${pad(hour)}:${pad(minute)}`;
	return { kind: 'monthly', day, time, timeZone: zone };
}

function weekRule(weekdays, time, zone) {
	const days = [...new Set(weekdays)].sort((a, b) => a - b);
	if (days.join() === '1,2,3,4,5') return { kind: 'weekdays', time, timeZone: zone };
	return { kind: 'weekly', time, weekdays: days, timeZone: zone };
}

/** The RRULEs dsh's guided editor writes for a day, a week or a month, at one time. */
function rruleRule(text) {
	const start = /^DTSTART(?:;TZID=([^:\n]+))?:(\d{8})T(\d{2})(\d{2})(\d{2})(Z?)$/m.exec(text);
	const rule = /^RRULE:(.+)$/m.exec(text);
	if (!start || !rule) return null;
	const zone = start[1] ?? 'UTC';
	const parts = Object.fromEntries(rule[1].split(';').map((p) => p.split('=')));
	if (parts.INTERVAL && parts.INTERVAL !== '1') return null;
	if (parts.COUNT || parts.UNTIL || parts.BYSETPOS || parts.BYMONTH) return null;
	let hour = Number(start[3]);
	let minute = Number(start[4]);
	if (parts.BYHOUR !== undefined) { if (!/^\d{1,2}$/.test(parts.BYHOUR)) return null; hour = Number(parts.BYHOUR); }
	if (parts.BYMINUTE !== undefined) { if (!/^\d{1,2}$/.test(parts.BYMINUTE)) return null; minute = Number(parts.BYMINUTE); }
	const time = `${pad(hour)}:${pad(minute)}`;
	switch (parts.FREQ) {
		case 'DAILY':
			if (parts.BYDAY || parts.BYMONTHDAY) return null;
			return { kind: 'daily', time, timeZone: zone };
		case 'WEEKLY': {
			if (parts.BYMONTHDAY) return null;
			const days = parts.BYDAY ? parts.BYDAY.split(',').map((d) => DAYS.indexOf(d) + 1) : [];
			if (days.length === 0 || days.includes(0)) return null;
			return weekRule(days, time, zone);
		}
		case 'MONTHLY': {
			if (parts.BYDAY) return null;
			const day = Number(parts.BYMONTHDAY);
			if (parts.BYMONTHDAY === '-1') return { kind: 'monthly', day: 31, time, timeZone: zone };
			if (!Number.isInteger(day) || day < 1 || day > 31) return null;
			return { kind: 'monthly', day, time, timeZone: zone };
		}
		case 'HOURLY':
			if (parts.BYHOUR !== undefined || parts.BYDAY || parts.BYMONTHDAY) return null;
			return { kind: 'hourly', minute, timeZone: zone };
		default: return null;
	}
}

/** True for the single far run of a task that has no schedule of its own. */
export function noSchedule(entry) {
	return entry?.kind === 'at' && Number(String(entry.scheduledAt).slice(0, 4)) >= NO_SCHEDULE_YEAR;
}

/**
 * The rule a dsh catalog entry says, or null when it has none (a task started
 * only by its addons' triggers) or says something the rules cannot (shown as
 * Custom; its timing then stays as dsh has it).
 * @param entry - a dsh Schedule catalog entry.
 * @returns a rule, or null.
 */
export function entryToRule(entry) {
	switch (entry?.kind) {
		case 'daily': return { kind: 'daily', time: entry.time.slice(0, 5), timeZone: entry.timeZone };
		case 'weekly': return weekRule(entry.weekdays, entry.time.slice(0, 5), entry.timeZone);
		case 'cron': return cronRule(entry.expression, entry.timeZone);
		case 'rrule': return rruleRule(entry.rrule);
		case 'at': {
			if (noSchedule(entry)) return null;
			const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
			const at = local(Date.parse(entry.scheduledAt), zone);
			return { kind: 'once', date: at.date, time: at.time, timeZone: zone };
		}
		default: return null;
	}
}
