/**
 * The person's own skills, on disk where dsh reads them: `$DSH_HOME/skills`,
 * one folder per skill with its `SKILL.md` (dsh-skill-filesystem's `user-dsh`
 * root, watched, so a change reaches the next model step without a restart).
 * A flat `<name>.md` there is a skill too; it becomes a folder the first time
 * something other than an edit or a delete changes it.
 *
 * What dsh does not keep lives beside it in `$DSH_HOME/vertex-skills`:
 * - `meta.json`: per skill, where it came from (you, an upload, a
 *   marketplace with the commit it was installed from) and its versions;
 * - `versions/<name>/<n>/`: the files of each earlier version;
 * - `disabled/<name>/`: a skill that is switched off (out of dsh's roots).
 *
 * Every change writes into `vertex-skills/tmp` first and renames into place,
 * so dsh never sees half a skill.
 */

import { randomUUID } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { writeZip } from './zip.js';

/** A skill name: what dsh lists after `/`, and its folder. */
export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Versions kept per skill, the current one aside. */
export const MAX_VERSIONS = 20;
/** Limits of one skill's files. */
export const MAX_FILES = 300;
export const MAX_BYTES = 20 * 1024 * 1024;
/** A file the Files tab shows as text. */
export const MAX_TEXT_BYTES = 1024 * 1024;

/** A coded failure the routes answer with its status. */
export class SkillError extends Error {
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}

/** `$DSH_HOME` as dsh resolves it. */
export function dshHome(env = process.env) {
	const home = (env.DSH_HOME ?? '').trim();
	return home !== '' ? home : join(homedir(), '.dsh');
}

/**
 * The frontmatter of a SKILL.md: the YAML between the leading `---` lines,
 * read for its top-level scalars (plain, quoted, `|` and `>` blocks) and
 * one level of `metadata:` keys. Enough for name, description, version and
 * categories; anything else is kept as text.
 * @returns `{ fields, body, raw }`; `fields` is empty without frontmatter.
 */
export function parseFrontmatter(text) {
	const source = String(text ?? '').replace(/^﻿/, '');
	const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
	if (!m) return { fields: {}, body: source, raw: '' };
	const lines = m[1].split(/\r?\n/);
	const fields = {};
	let parent = null;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const top = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
		const nested = parent && /^[ \t]+([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
		const hit = top ?? nested;
		if (!hit) continue;
		const [, key, rest] = hit;
		const target = top ? fields : (fields[parent] ??= {});
		if (top) parent = null;
		let value = rest.trim();
		if (value === '' && top) {
			// A mapping (metadata:) or a list (- item) follows.
			const items = [];
			let j = i + 1;
			while (j < lines.length && /^[ \t]+-[ \t]+/.test(lines[j])) items.push(unquote(lines[j].replace(/^[ \t]+-[ \t]+/, '').trim())), j++;
			if (items.length) { target[key] = items; i = j - 1; continue; }
			parent = key;
			fields[key] ??= {};
			continue;
		}
		if (/^[|>][+-]?$/.test(value)) {
			const folded = value.startsWith('>');
			const block = [];
			let j = i + 1;
			while (j < lines.length && (/^[ \t]+/.test(lines[j]) || lines[j].trim() === '')) block.push(lines[j].trim()), j++;
			i = j - 1;
			value = folded ? block.join(' ').replace(/\s+/g, ' ').trim() : block.join('\n').trim();
		} else if (value.startsWith('[') && value.endsWith(']')) {
			value = value.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
		} else {
			value = unquote(value);
		}
		target[key] = value;
	}
	return { fields, body: source.slice(m[0].length), raw: m[1] };
}

function unquote(value) {
	if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
		const inner = value.slice(1, -1);
		return value.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\') : inner.replace(/''/g, "'");
	}
	return value;
}

/** A YAML scalar for a frontmatter value, quoted when it needs to be. */
export function yamlScalar(value) {
	const text = String(value ?? '').replace(/\r?\n/g, ' ').trim();
	return /^[A-Za-z0-9][A-Za-z0-9 ,.()/_+-]*$/.test(text) && !/: /.test(text) ? text : JSON.stringify(text);
}

/**
 * A SKILL.md with its frontmatter `name` (and `description`, when given) set,
 * the rest of the file unchanged.
 */
export function withFrontmatter(text, { name, description } = {}) {
	const source = String(text ?? '');
	const m = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(source);
	if (!m) {
		const head = [`name: ${yamlScalar(name)}`, `description: ${yamlScalar(description ?? '')}`];
		return `---\n${head.join('\n')}\n---\n\n${source}`;
	}
	let lines = m[2].split(/\r?\n/);
	const set = (key, value) => {
		if (value === undefined) return;
		const at = lines.findIndex((l) => new RegExp(`^${key}:`).test(l));
		const row = `${key}: ${yamlScalar(value)}`;
		if (at < 0) { lines = [row, ...lines]; return; }
		// Drop the block lines of an old `key: |` value.
		let end = at + 1;
		while (end < lines.length && /^[ \t]+/.test(lines[end])) end++;
		lines.splice(at, end - at, row);
	};
	set('description', description);
	set('name', name);
	return `${m[1]}${lines.join('\n')}${m[3]}${source.slice(m[0].length)}`;
}

/** A relative path inside a skill, normalized, or a SkillError. */
export function safePath(path) {
	const raw = String(path ?? '').replace(/^\/+/, '');
	if (raw === '' || raw.includes('\0') || raw.includes('\\')) throw new SkillError(`Bad file path: ${path}`);
	const norm = posix.normalize(raw);
	if (norm === '.' || norm.startsWith('../') || norm === '..' || posix.isAbsolute(norm)) throw new SkillError(`Bad file path: ${path}`);
	if (norm.split('/').some((part) => part === '.git')) throw new SkillError(`Bad file path: ${path}`);
	return norm;
}

/** A skill name, checked. */
export function checkName(name) {
	const value = String(name ?? '').trim();
	if (!NAME.test(value) || value.includes('..')) throw new SkillError('A skill name is letters, digits, dots, dashes and underscores (64 at most), starting with a letter or digit.');
	return value;
}

/** A name for a new skill from any title: `Email drafter` → `email-drafter`. */
export function slug(text) {
	return String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 64);
}

/** Whether a buffer reads as text (UTF-8 without NUL bytes). */
export function isText(buf) {
	if (buf.includes(0)) return false;
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(buf);
		return true;
	} catch {
		return false;
	}
}

/**
 * The files of a set that make one skill: the folder holding SKILL.md (or the
 * one .md file), its paths made relative to that folder. Upload and install
 * both go through it.
 * @param files - [{ path, data }].
 * @returns `{ files, frontmatter }`.
 */
export function skillFiles(files) {
	const list = files.filter((f) => !/(^|\/)(__MACOSX|\.DS_Store|\.git)(\/|$)/.test(f.path));
	const skillMd = list.filter((f) => /(^|\/)SKILL\.md$/i.test(f.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];
	let picked;
	if (skillMd) {
		const base = skillMd.path.slice(0, skillMd.path.length - 'SKILL.md'.length);
		picked = list.filter((f) => f.path.startsWith(base)).map((f) => ({ path: f.path.slice(base.length), data: f.data }));
		picked = picked.map((f) => (/^SKILL\.md$/i.test(f.path) ? { ...f, path: 'SKILL.md' } : f));
	} else {
		const md = list.filter((f) => /\.md$/i.test(f.path));
		if (md.length !== 1) throw new SkillError('No SKILL.md found: a skill is a folder with a SKILL.md, or one Markdown file.');
		picked = [{ path: 'SKILL.md', data: md[0].data }];
	}
	if (picked.length > MAX_FILES) throw new SkillError(`A skill holds ${MAX_FILES} files at most.`);
	if (picked.reduce((n, f) => n + f.data.length, 0) > MAX_BYTES) throw new SkillError(`A skill holds ${MAX_BYTES / 1024 / 1024} MB at most.`);
	for (const f of picked) f.path = safePath(f.path);
	const main = picked.find((f) => f.path === 'SKILL.md');
	return { files: picked, frontmatter: parseFrontmatter(main.data.toString('utf8')).fields };
}

/**
 * The store over one dsh home.
 * @param options - `{ home }` (default `$DSH_HOME` or `~/.dsh`), `now` for tests.
 */
export function createStore({ home = dshHome(), now = () => new Date() } = {}) {
	const root = join(home, 'skills');
	const state = join(home, 'vertex-skills');
	const metaFile = join(state, 'meta.json');
	const disabledRoot = join(state, 'disabled');
	const versionsRoot = join(state, 'versions');
	const tmpRoot = join(state, 'tmp');
	let queue = Promise.resolve();

	/** Runs `fn` after every earlier change, so two writes never interleave. */
	const serial = (fn) => {
		const run = queue.then(fn, fn);
		queue = run.catch(() => {});
		return run;
	};

	async function readMeta() {
		try {
			const value = JSON.parse(await readFile(metaFile, 'utf8'));
			return value && typeof value === 'object' && value.skills && typeof value.skills === 'object' ? value : { skills: {} };
		} catch {
			return { skills: {} };
		}
	}
	async function writeMeta(meta) {
		await mkdir(state, { recursive: true });
		const tmp = `${metaFile}.${randomUUID()}.tmp`;
		await writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600 });
		await rename(tmp, metaFile);
	}

	const exists = async (path) => stat(path).then(() => true, () => false);

	/**
	 * Where a skill is now: `{ dir, flat, enabled }` (flat: the `<name>.md`
	 * file itself), or null.
	 */
	async function locate(name) {
		const dir = join(root, name);
		if (await stat(join(dir, 'SKILL.md')).then((s) => s.isFile(), () => false)) return { dir, flat: null, enabled: true };
		const flat = join(root, `${name}.md`);
		if (await stat(flat).then((s) => s.isFile(), () => false)) return { dir: null, flat, enabled: true };
		const off = join(disabledRoot, name);
		if (await exists(join(off, 'SKILL.md'))) return { dir: off, flat: null, enabled: false };
		return null;
	}
	async function mustLocate(name) {
		const at = await locate(checkName(name));
		if (!at) throw new SkillError(`No skill named ${name}.`, 404);
		return at;
	}

	/** The files under a folder: [{ path, size }], sorted, dot folders and links left out. */
	async function walk(dir, prefix = '') {
		const out = [];
		let entries = [];
		try { entries = await readdir(join(dir, prefix), { withFileTypes: true }); } catch { return out; }
		for (const entry of entries) {
			if (entry.name === '.git' || entry.name === '.DS_Store') continue;
			const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
			if (entry.isDirectory()) out.push(...await walk(dir, rel));
			else if (entry.isFile()) out.push({ path: rel, size: (await stat(join(dir, rel))).size });
			if (out.length > MAX_FILES) break;
		}
		return out.sort((a, b) => a.path.localeCompare(b.path));
	}

	async function filesOf(at) {
		if (at.flat) return [{ path: 'SKILL.md', size: (await stat(at.flat)).size }];
		return walk(at.dir);
	}
	async function readAt(at, path) {
		if (at.flat) {
			if (path !== 'SKILL.md') throw new SkillError(`No file ${path}.`, 404);
			return readFile(at.flat);
		}
		return readFile(join(at.dir, safePath(path))).catch(() => { throw new SkillError(`No file ${path}.`, 404); });
	}

	/** A flat `<name>.md` becomes `<name>/SKILL.md`. */
	async function asFolder(name, at) {
		if (!at.flat) return at;
		const data = await readFile(at.flat);
		await installFiles(join(root, name), [{ path: 'SKILL.md', data }]);
		await rm(at.flat, { force: true });
		return { dir: join(root, name), flat: null, enabled: true };
	}

	/** Writes `files` as folder `target`, replacing what was there, through tmp. */
	async function installFiles(target, files) {
		await mkdir(tmpRoot, { recursive: true });
		const tmp = join(tmpRoot, randomUUID());
		for (const f of files) {
			const path = join(tmp, safePath(f.path));
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, f.data);
		}
		await mkdir(dirname(target), { recursive: true });
		const old = (await exists(target)) ? join(tmpRoot, `${randomUUID()}.old`) : null;
		if (old) await rename(target, old);
		try {
			await rename(tmp, target);
		} catch (error) {
			if (old) await rename(old, target).catch(() => {});
			throw error;
		}
		if (old) await rm(old, { recursive: true, force: true });
	}

	async function readAll(at) {
		const files = await filesOf(at);
		return Promise.all(files.map(async (f) => ({ path: f.path, data: await readAt(at, f.path) })));
	}

	/** Keeps the current files as version `entry.version` before they change. */
	async function snapshot(name, at, entry) {
		const v = entry.version ?? 1;
		await installFiles(join(versionsRoot, name, String(v)), await readAll(at));
		entry.versions = [...(entry.versions ?? []).filter((x) => x.v !== v), { v, at: entry.updatedAt ?? entry.createdAt ?? now().toISOString(), note: entry.note ?? '', source: entry.source ?? null }];
		while (entry.versions.length > MAX_VERSIONS) {
			const dropped = entry.versions.shift();
			await rm(join(versionsRoot, name, String(dropped.v)), { recursive: true, force: true });
		}
		entry.version = Math.max(v, ...entry.versions.map((x) => x.v)) + 1;
	}

	function summary(name, at, fm, meta, files) {
		const entry = meta.skills[name] ?? {};
		const metadata = fm.metadata && typeof fm.metadata === 'object' ? fm.metadata : {};
		const categories = [fm.categories, metadata.categories, fm.tags, metadata.tags].find((v) => Array.isArray(v) || typeof v === 'string');
		return {
			name,
			title: typeof fm.title === 'string' && fm.title ? fm.title : name,
			description: typeof fm.description === 'string' ? fm.description : '',
			enabled: at.enabled,
			version: entry.version ?? 1,
			versionLabel: typeof (fm.version ?? metadata.version) === 'string' ? fm.version ?? metadata.version : undefined,
			categories: Array.isArray(categories) ? categories.map(String) : typeof categories === 'string' ? categories.split(',').map((s) => s.trim()).filter(Boolean) : [],
			source: entry.source ?? { kind: 'you' },
			updatedAt: entry.updatedAt ?? null,
			userInvocable: !/^(false|no|off|0)$/i.test(String(fm['user-invocable'] ?? 'true')),
			modelInvocable: !/^(true|yes|on|1)$/i.test(String(fm['disable-model-invocation'] ?? 'false')),
			...(files ? { files } : {}),
		};
	}

	return {
		root,
		state,

		/** Every skill of the person's root and the switched-off ones, by name. */
		async list() {
			const meta = await readMeta();
			const out = [];
			const seen = new Set();
			const scan = async (dir, enabled) => {
				let entries = [];
				try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
				for (const entry of entries) {
					if (entry.name.startsWith('.')) continue;
					let name = null;
					let at = null;
					if (entry.isDirectory() || entry.isSymbolicLink()) {
						if (await exists(join(dir, entry.name, 'SKILL.md'))) { name = entry.name; at = { dir: join(dir, entry.name), flat: null, enabled }; }
					} else if (enabled && entry.isFile() && entry.name.endsWith('.md')) {
						name = entry.name.slice(0, -3);
						at = { dir: null, flat: join(dir, entry.name), enabled };
					}
					if (!name || !NAME.test(name) || seen.has(name)) continue;
					seen.add(name);
					const text = await readAt(at, 'SKILL.md').then((b) => b.toString('utf8'), () => '');
					out.push(summary(name, at, parseFrontmatter(text).fields, meta));
				}
			};
			await scan(root, true);
			await scan(disabledRoot, false);
			return out.sort((a, b) => a.title.localeCompare(b.title));
		},

		/** One skill with its files and versions. */
		async get(name) {
			const at = await mustLocate(name);
			const meta = await readMeta();
			const text = (await readAt(at, 'SKILL.md')).toString('utf8');
			const fm = parseFrontmatter(text);
			const entry = meta.skills[name] ?? {};
			return { ...summary(name, at, fm.fields, meta, await filesOf(at)), versions: (entry.versions ?? []).slice().reverse(), body: fm.body };
		},

		/**
		 * One file, of the current version or of `version`.
		 * @returns `{ path, size, text }` for text, `{ path, size, binary: true }` else.
		 */
		async file(name, path, version) {
			const rel = safePath(path);
			let data;
			if (version !== undefined && version !== null && version !== '' && String(version) !== 'current') {
				checkName(name);
				data = await readFile(join(versionsRoot, name, String(Number(version)), rel)).catch(() => { throw new SkillError(`No file ${path} in version ${version}.`, 404); });
			} else {
				data = await readAt(await mustLocate(name), rel);
			}
			if (data.length > MAX_TEXT_BYTES || !isText(data)) return { path: rel, size: data.length, binary: true };
			return { path: rel, size: data.length, text: data.toString('utf8') };
		},

		/** Files of a version, for a version listing. */
		async versionFiles(name, version) {
			checkName(name);
			return walk(join(versionsRoot, name, String(Number(version))));
		},

		/** Writes one file of the current version (the Files tab's Edit). */
		writeFile: (name, path, content) => serial(async () => {
			let at = await mustLocate(name);
			const rel = safePath(path);
			if (at.flat && rel !== 'SKILL.md') at = await asFolder(name, at);
			const target = at.flat ?? join(at.dir, rel);
			const data = Buffer.from(String(content ?? ''), 'utf8');
			if (data.length > MAX_TEXT_BYTES) throw new SkillError('A file edited here is 1 MB at most.');
			if (rel === 'SKILL.md' && !parseFrontmatter(data.toString('utf8')).fields.description) throw new SkillError('SKILL.md needs a frontmatter with a description.');
			const meta = await readMeta();
			const entry = (meta.skills[name] ??= { source: { kind: 'you' }, version: 1, createdAt: now().toISOString() });
			// Each saved edit keeps the files before it as a version.
			await snapshot(name, at, entry);
			await mkdir(dirname(target), { recursive: true });
			const tmp = `${target}.${randomUUID()}.tmp`;
			await writeFile(tmp, data);
			await rename(tmp, target);
			entry.updatedAt = now().toISOString();
			entry.note = `Edited ${rel}`;
			entry.edited = true;
			await writeMeta(meta);
			return { ok: true };
		}),

		/** A new skill of the person's own. */
		create: ({ name, description, body }) => serial(async () => {
			const value = checkName(name || slug(description));
			if (await locate(value)) throw new SkillError(`A skill named ${value} already exists.`, 409);
			if (!String(description ?? '').trim()) throw new SkillError('Say in one sentence what the skill is for and when to use it.');
			const text = `---\nname: ${yamlScalar(value)}\ndescription: ${yamlScalar(description)}\n---\n\n${String(body ?? '').trim() || `# ${value}\n`}\n`;
			await installFiles(join(root, value), [{ path: 'SKILL.md', data: Buffer.from(text) }]);
			const meta = await readMeta();
			meta.skills[value] = { source: { kind: 'you' }, version: 1, createdAt: now().toISOString(), updatedAt: now().toISOString() };
			await writeMeta(meta);
			return { name: value };
		}),

		/**
		 * Installs files as a skill: a new one, or a new version of `name`.
		 * @param options - `{ name?, files, source, note, replace }`: without
		 *   `name` the frontmatter's name (or the folder's) is used; `replace`
		 *   false refuses an existing skill.
		 */
		put: ({ name, files, source, note = '', replace = false, fallbackName }) => serial(async () => {
			const picked = skillFiles(files);
			const value = checkName(name || picked.frontmatter.name || fallbackName || '');
			if (!picked.frontmatter.description) throw new SkillError('SKILL.md needs a frontmatter with a description.');
			// dsh lists the skill under its frontmatter name: keep it equal to the folder.
			const main = picked.files.find((f) => f.path === 'SKILL.md');
			if (picked.frontmatter.name !== value) main.data = Buffer.from(withFrontmatter(main.data.toString('utf8'), { name: value }));
			const meta = await readMeta();
			let at = await locate(value);
			if (at && !replace) throw new SkillError(`A skill named ${value} already exists.`, 409);
			const entry = (meta.skills[value] ??= { version: 1, createdAt: now().toISOString() });
			if (at) {
				at = await asFolder(value, at);
				await snapshot(value, at, entry);
			}
			await installFiles(at?.dir ?? join(root, value), picked.files);
			entry.source = source ?? { kind: 'you' };
			entry.note = note;
			entry.updatedAt = now().toISOString();
			delete entry.edited;
			await writeMeta(meta);
			return { name: value, version: entry.version };
		}),

		/** Back to an earlier version; the current files become a version too. */
		restore: (name, version) => serial(async () => {
			let at = await mustLocate(name);
			const v = Number(version);
			const files = await walk(join(versionsRoot, name, String(v)));
			if (!files.length) throw new SkillError(`No version ${version}.`, 404);
			const data = await Promise.all(files.map(async (f) => ({ path: f.path, data: await readFile(join(versionsRoot, name, String(v), f.path)) })));
			const meta = await readMeta();
			const entry = (meta.skills[name] ??= { version: 1 });
			const source = entry.versions?.find((x) => x.v === v)?.source ?? entry.source;
			at = await asFolder(name, at);
			await snapshot(name, at, entry);
			await installFiles(at.dir, data);
			entry.source = source ?? { kind: 'you' };
			entry.note = `Restored version ${v}`;
			entry.updatedAt = now().toISOString();
			await writeMeta(meta);
			return { name, version: entry.version };
		}),

		rename: (name, to) => serial(async () => {
			const from = checkName(name);
			const target = checkName(to);
			if (from === target) return { name: target };
			if (await locate(target)) throw new SkillError(`A skill named ${target} already exists.`, 409);
			let at = await asFolder(from, await mustLocate(from));
			const md = join(at.dir, 'SKILL.md');
			await writeFile(md, withFrontmatter(await readFile(md, 'utf8'), { name: target }));
			const dest = join(at.enabled ? root : disabledRoot, target);
			await rename(at.dir, dest);
			const meta = await readMeta();
			if (meta.skills[from]) { meta.skills[target] = meta.skills[from]; delete meta.skills[from]; }
			if (await exists(join(versionsRoot, from))) await rename(join(versionsRoot, from), join(versionsRoot, target));
			await writeMeta(meta);
			return { name: target };
		}),

		duplicate: (name, to) => serial(async () => {
			const from = checkName(name);
			const at = await mustLocate(from);
			let target = to ? checkName(to) : null;
			if (!target) for (let n = 1; !target || (await locate(target)); n++) target = checkName(`${from.slice(0, 56)}-copy${n > 1 ? `-${n}` : ''}`);
			if (await locate(target)) throw new SkillError(`A skill named ${target} already exists.`, 409);
			const files = await readAll(at);
			const main = files.find((f) => f.path === 'SKILL.md');
			main.data = Buffer.from(withFrontmatter(main.data.toString('utf8'), { name: target }));
			await installFiles(join(root, target), files);
			const meta = await readMeta();
			meta.skills[target] = { source: { kind: 'you', copiedFrom: from }, version: 1, createdAt: now().toISOString(), updatedAt: now().toISOString() };
			await writeMeta(meta);
			return { name: target };
		}),

		/** Switches a skill on (back in dsh's root) or off (out of it). */
		setEnabled: (name, enabled) => serial(async () => {
			let at = await mustLocate(name);
			if (at.enabled === Boolean(enabled)) return { name, enabled: at.enabled };
			if (enabled) {
				if (await exists(join(root, name))) throw new SkillError(`A skill named ${name} already exists.`, 409);
				await mkdir(root, { recursive: true });
				await rename(at.dir, join(root, name));
			} else {
				at = await asFolder(name, at);
				await mkdir(disabledRoot, { recursive: true });
				await rm(join(disabledRoot, name), { recursive: true, force: true });
				await rename(at.dir, join(disabledRoot, name));
			}
			return { name, enabled: Boolean(enabled) };
		}),

		/** Deletes a skill, its versions and its record. */
		remove: (name) => serial(async () => {
			const at = await mustLocate(name);
			if (at.flat) await rm(at.flat, { force: true });
			else await rm(at.dir, { recursive: true, force: true });
			await rm(join(versionsRoot, name), { recursive: true, force: true });
			const meta = await readMeta();
			delete meta.skills[name];
			await writeMeta(meta);
			return { ok: true };
		}),

		/** A ZIP of the skill (current or one version), its folder at the top. */
		async zip(name, version) {
			checkName(name);
			let files;
			if (version !== undefined && version !== null && version !== '' && String(version) !== 'current') {
				const dir = join(versionsRoot, name, String(Number(version)));
				files = await Promise.all((await walk(dir)).map(async (f) => ({ path: f.path, data: await readFile(join(dir, f.path)) })));
				if (!files.length) throw new SkillError(`No version ${version}.`, 404);
			} else {
				files = await readAll(await mustLocate(name));
			}
			return writeZip(files.map((f) => ({ path: `${name}/${f.path}`, data: f.data })));
		},

		/** The meta record of each skill, for update checks. */
		async sources() {
			const meta = await readMeta();
			return Object.fromEntries(Object.entries(meta.skills).map(([k, v]) => [k, v.source ?? { kind: 'you' }]));
		},

		/** For tests: copy a folder in as-is. */
		async _seed(name, dir) {
			await cp(dir, join(root, name), { recursive: true });
		},
	};
}
