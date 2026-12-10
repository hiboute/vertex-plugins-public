/**
 * Skill marketplaces: Git repositories (GitHub) whose skills a person can
 * browse and install, read as they are.
 *
 * A marketplace is listed in `$DSH_HOME/vertex-marketplaces.json`, the list
 * the connectors plugin shares (`{ version: 1, marketplaces: [{ url, ref,
 * name, addedAt }] }`, written through a temp file and a rename, mode 0600),
 * plus the built-in one, hiboute/vertex-plugins-public at ref `market`, never written
 * into the file. Each repository is read two ways, both optional:
 * - `marketplace/skills.json`, a curated list: `{ version: 1, groups: [{ id,
 *   title, items: [ids] }], items: [{ id, title, description, publisher,
 *   icon, homepage, path, repo?, ref? }] }`; an item may point into another
 *   repository with `repo` (and `ref`);
 * - every `SKILL.md` of the repository's tree (`skills/<name>/SKILL.md`,
 *   `<plugin>/skills/<name>/SKILL.md`, ...), its frontmatter read for the
 *   name and description.
 *
 * GitHub is asked with the person's GitHub token (`GITHUB_TOKEN` or
 * `GH_TOKEN` in the environment, then `$DSH_HOME/git-workspace/github.json`),
 * and without one for a public repository when that token is refused.
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dshHome, parseFrontmatter, SkillError, MAX_FILES, MAX_BYTES } from './store.js';

export const BUILT_IN = { url: 'https://github.com/hiboute/vertex-plugins-public', ref: 'market', name: 'Vertex', builtIn: true };
export const CURATED_PATH = 'marketplace/skills.json';
export const MAX_MARKETPLACES = 20;
/** SKILL.md files read per repository. */
export const MAX_SKILLS = 200;
/** How long a repository's listing is reused. */
export const LIST_TTL_MS = 10 * 60_000;

/** `https://github.com/owner/repo` from the forms people paste, or null. */
export function canonicalUrl(input) {
	let text = String(input ?? '').trim();
	if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(text)) text = `https://github.com/${text}`;
	text = text.replace(/^git\+/, '');
	let url;
	try { url = new URL(text); } catch { return null; }
	if (url.protocol !== 'https:' || url.username || url.password) return null;
	url.hash = '';
	url.search = '';
	url.pathname = url.pathname.replace(/\/+$/, '').replace(/\.git$/, '');
	return url.href.replace(/\/+$/, '');
}

/** `{ owner, repo }` of a GitHub URL, or null for another host. */
export function githubRepo(url) {
	const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(url ?? '');
	return m ? { owner: m[1], repo: m[2] } : null;
}

/** The person's GitHub token, read on each use (the gate refreshes the file). */
export async function readToken(env = process.env) {
	const fromEnv = (env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '').trim();
	if (fromEnv) return fromEnv;
	try {
		const record = JSON.parse(await readFile(join(dshHome(env), 'git-workspace', 'github.json'), 'utf8'));
		return typeof record?.token === 'string' ? record.token.trim() : '';
	} catch {
		return '';
	}
}

/**
 * The marketplaces list and the repository reader.
 * @param options - `{ home, fetch, api, token, now }`; tests replace `fetch`,
 *   `api` (GitHub's API base) and `token`.
 */
export function createMarket({ home = dshHome(), fetch: fetchImpl = globalThis.fetch, api = 'https://api.github.com', token = () => readToken(), now = () => Date.now() } = {}) {
	const file = join(home, 'vertex-marketplaces.json');
	const cache = new Map(); // url@ref -> { at, value }
	const frontmatters = new Map(); // blob sha -> { name, description }

	async function readList() {
		try {
			const value = JSON.parse(await readFile(file, 'utf8'));
			const list = Array.isArray(value) ? value : Array.isArray(value?.marketplaces) ? value.marketplaces : [];
			return list.map((m) => ({ url: canonicalUrl(m?.url), ref: typeof m?.ref === 'string' ? m.ref : '', name: typeof m?.name === 'string' ? m.name : '', addedAt: m?.addedAt ?? null })).filter((m) => m.url);
		} catch {
			return [];
		}
	}
	async function writeList(list) {
		await mkdir(home, { recursive: true });
		const tmp = `${file}.${randomUUID()}.tmp`;
		await writeFile(tmp, `${JSON.stringify({ version: 1, marketplaces: list }, null, 2)}\n`, { mode: 0o600 });
		await rename(tmp, file);
	}

	/** GET on GitHub's API with the person's token, once more without it on 401/403/404. */
	async function gh(path, accept = 'application/vnd.github+json') {
		const auth = await token();
		const ask = (withToken) => fetchImpl(`${api}${path}`, {
			headers: { accept, 'user-agent': 'vertex-skills', 'x-github-api-version': '2022-11-28', ...(withToken && auth ? { authorization: `Bearer ${auth}` } : {}) },
			signal: AbortSignal.timeout(20_000),
		});
		let res = await ask(true);
		if (auth && [401, 403, 404].includes(res.status)) {
			const again = await ask(false);
			if (again.ok) res = again;
		}
		if (!res.ok) {
			const hint = res.status === 404 ? 'not found, or private and your GitHub sign-in cannot read it' : res.status === 403 ? 'refused (rate limit or no access)' : `HTTP ${res.status}`;
			throw new SkillError(`GitHub: ${path.split('?')[0].replace(/^\/repos\//, '')} ${hint}.`, 502);
		}
		return res;
	}
	const ghJson = async (path) => (await gh(path)).json();
	const ghRaw = async (owner, repo, path, ref) => Buffer.from(await (await gh(`/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`, 'application/vnd.github.raw')).arrayBuffer());
	const blob = async (owner, repo, sha) => {
		const value = await ghJson(`/repos/${owner}/${repo}/git/blobs/${sha}`);
		return Buffer.from(value.content ?? '', value.encoding === 'base64' ? 'base64' : 'utf8');
	};

	/** The tree of `ref` (default branch when empty): `{ sha, entries }`. */
	async function tree(owner, repo, ref) {
		let at = ref;
		if (!at) at = (await ghJson(`/repos/${owner}/${repo}`)).default_branch ?? 'HEAD';
		const value = await ghJson(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(at)}?recursive=1`);
		return { sha: value.sha, ref: at, entries: Array.isArray(value.tree) ? value.tree : [], truncated: Boolean(value.truncated) };
	}

	/** Runs `fn` over `items`, `limit` at a time. */
	async function pool(items, limit, fn) {
		const out = new Array(items.length);
		let next = 0;
		await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
		}));
		return out;
	}

	/**
	 * Everything a marketplace offers.
	 * @returns `{ url, ref, name, builtIn, groups, items, error? }`; each item
	 *   `{ id, title, description, publisher, icon, homepage, repo, ref, path, plugin, treeSha }`.
	 */
	async function read(market, { refresh = false } = {}) {
		const key = `${market.url}@${market.ref}`;
		const hit = cache.get(key);
		if (!refresh && hit && now() - hit.at < LIST_TTL_MS) return hit.value;
		const base = { url: market.url, ref: market.ref, name: market.name || market.url.replace(/^https:\/\/github\.com\//, ''), builtIn: Boolean(market.builtIn), addedAt: market.addedAt ?? null };
		let value;
		try {
			const gr = githubRepo(market.url);
			if (!gr) throw new SkillError('Only GitHub repositories can be skill marketplaces for now.', 400);
			const t = await tree(gr.owner, gr.repo, market.ref);
			const repoSlug = `${gr.owner}/${gr.repo}`;
			const dirs = new Map(t.entries.filter((e) => e.type === 'tree').map((e) => [e.path, e.sha]));
			// Every SKILL.md, nearest the root first, never one inside another skill.
			const found = t.entries.filter((e) => e.type === 'blob' && /(^|\/)SKILL\.md$/.test(e.path) && !/(^|\/)(node_modules|\.git)\//.test(e.path))
				.sort((a, b) => a.path.split('/').length - b.path.split('/').length);
			const skillDirs = [];
			for (const e of found) {
				const dir = e.path.replace(/\/?SKILL\.md$/, '');
				if (skillDirs.some((d) => d.dir === '' || dir.startsWith(`${d.dir}/`))) continue;
				skillDirs.push({ dir, sha: e.sha });
				if (skillDirs.length >= MAX_SKILLS) break;
			}
			const scanned = await pool(skillDirs, 8, async ({ dir, sha }) => {
				let fm = frontmatters.get(sha);
				if (!fm) {
					const { fields } = parseFrontmatter((await blob(gr.owner, gr.repo, sha).catch(() => Buffer.alloc(0))).toString('utf8'));
					fm = { name: typeof fields.name === 'string' ? fields.name : '', description: typeof fields.description === 'string' ? fields.description : '' };
					frontmatters.set(sha, fm);
				}
				const parts = dir.split('/');
				const name = fm.name || parts[parts.length - 1] || gr.repo;
				// `<plugin>/skills/<name>`: the plugin folder groups it.
				const at = parts.lastIndexOf('skills');
				const plugin = at > 0 ? parts[at - 1] : null;
				return {
					id: dir || name, title: name, description: fm.description, publisher: repoSlug,
					homepage: `${market.url}/tree/${t.ref}/${dir}`, repo: market.url, ref: t.ref, path: dir,
					plugin: plugin && plugin !== 'plugins' && !plugin.startsWith('.') ? plugin : null, treeSha: dir ? dirs.get(dir) ?? sha : t.sha,
				};
			});
			// The curated list, when the repository has one.
			let groups = [];
			const items = [...scanned];
			if (t.entries.some((e) => e.type === 'blob' && e.path === CURATED_PATH)) {
				const curated = JSON.parse((await ghRaw(gr.owner, gr.repo, CURATED_PATH, t.ref)).toString('utf8'));
				const list = Array.isArray(curated?.items) ? curated.items : [];
				for (const raw of list) {
					if (!raw || typeof raw.id !== 'string' || typeof raw.path !== 'string') continue;
					const repo = raw.repo ? canonicalUrl(raw.repo) : market.url;
					if (!repo) continue;
					const own = repo === market.url;
					const scannedHit = own ? items.findIndex((i) => i.path === raw.path) : -1;
					const item = {
						...(scannedHit >= 0 ? items[scannedHit] : { treeSha: null, plugin: null }),
						id: raw.id, title: raw.title || raw.id, description: raw.description ?? (scannedHit >= 0 ? items[scannedHit].description : ''),
						publisher: raw.publisher || (repo.replace(/^https:\/\/github\.com\//, '')), icon: typeof raw.icon === 'string' ? raw.icon : undefined,
						homepage: raw.homepage || `${repo}/tree/${raw.ref || (own ? t.ref : 'HEAD')}/${raw.path}`, repo, ref: raw.ref || (own ? t.ref : ''), path: raw.path.replace(/^\/+|\/+$/g, ''),
						categories: Array.isArray(raw.categories) ? raw.categories.map(String) : [], curated: true,
					};
					if (scannedHit >= 0) items.splice(scannedHit, 1, item);
					else items.push(item);
				}
				groups = (Array.isArray(curated?.groups) ? curated.groups : []).filter((g) => g && typeof g.id === 'string').map((g) => ({ id: g.id, title: g.title || g.id, items: (Array.isArray(g.items) ? g.items : []).filter((id) => items.some((i) => i.id === id)) }));
			}
			value = { ...base, ref: market.ref, resolvedRef: t.ref, groups, items, truncated: t.truncated };
		} catch (error) {
			value = { ...base, groups: [], items: [], error: error?.message ?? String(error) };
		}
		cache.set(key, { at: now(), value });
		return value;
	}

	return {
		file,
		/** The built-in marketplace and the person's, in the order added. */
		async list() {
			return [BUILT_IN, ...(await readList()).filter((m) => m.url !== BUILT_IN.url || m.ref !== BUILT_IN.ref)];
		},
		/** Adds a marketplace (or renames one listed); `{ url, ref, name }`. */
		async add({ url, ref = '', name = '' }) {
			const canonical = canonicalUrl(url);
			if (!canonical) throw new SkillError('A marketplace is an https address of a Git repository, or owner/repo for GitHub.');
			if (!githubRepo(canonical)) throw new SkillError('Only GitHub repositories can be skill marketplaces for now.');
			const list = await readList();
			const cleanRef = String(ref ?? '').trim();
			if (cleanRef && !/^[A-Za-z0-9._/-]{1,200}$/.test(cleanRef)) throw new SkillError('Bad branch or tag name.');
			const at = list.findIndex((m) => m.url === canonical && (m.ref ?? '') === cleanRef);
			const entry = { url: canonical, ref: cleanRef, name: String(name ?? '').trim().slice(0, 80), addedAt: at >= 0 ? list[at].addedAt : new Date(now()).toISOString() };
			if (at >= 0) list[at] = entry;
			else {
				if (list.length >= MAX_MARKETPLACES) throw new SkillError(`${MAX_MARKETPLACES} marketplaces at most.`);
				list.push(entry);
			}
			await writeList(list);
			cache.delete(`${entry.url}@${entry.ref}`);
			return entry;
		},
		/** Removes a marketplace the person added (never the built-in one); without `ref`, every ref of that url. */
		async remove(url, ref) {
			const canonical = canonicalUrl(url);
			const list = await readList();
			const next = list.filter((m) => m.url !== canonical || (ref !== undefined && (m.ref ?? '') !== String(ref)));
			if (next.length === list.length) throw new SkillError('No such marketplace.', 404);
			await writeList(next);
			return { ok: true };
		},
		read,
		/** Every marketplace read (cached). */
		async browse({ refresh = false } = {}) {
			const all = await this.list();
			return Promise.all(all.map((m) => read(m, { refresh })));
		},
		/**
		 * The files of one item, from its repository at the commit the tree is now.
		 * @returns `{ files: [{ path, data }], source }`.
		 */
		async fetchItem(item) {
			const gr = githubRepo(canonicalUrl(item.repo));
			if (!gr) throw new SkillError('Only GitHub repositories can be installed from.');
			const t = await tree(gr.owner, gr.repo, item.ref || '');
			const prefix = item.path ? `${item.path.replace(/^\/+|\/+$/g, '')}/` : '';
			const blobs = t.entries.filter((e) => e.type === 'blob' && e.path.startsWith(prefix));
			if (!blobs.some((e) => e.path === `${prefix}SKILL.md` || (!prefix && e.path === 'SKILL.md'))) throw new SkillError(`No SKILL.md at ${item.path || 'the root'} of ${gr.owner}/${gr.repo}.`, 404);
			if (blobs.length > MAX_FILES) throw new SkillError(`That skill has more than ${MAX_FILES} files.`);
			if (blobs.reduce((n, e) => n + (e.size ?? 0), 0) > MAX_BYTES) throw new SkillError('That skill is too large.');
			const files = await pool(blobs, 6, async (e) => ({ path: e.path.slice(prefix.length), data: await blob(gr.owner, gr.repo, e.sha) }));
			const treeSha = prefix ? t.entries.find((e) => e.type === 'tree' && e.path === item.path)?.sha ?? null : t.sha;
			return { files, source: { kind: 'marketplace', marketplace: item.marketplace ?? null, repo: `https://github.com/${gr.owner}/${gr.repo}`, ref: t.ref, path: item.path, treeSha, itemId: item.id ?? null, publisher: item.publisher ?? `${gr.owner}/${gr.repo}`, installedAt: new Date(now()).toISOString() } };
		},
	};
}
