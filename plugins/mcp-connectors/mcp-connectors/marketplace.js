/**
 * mcp-connectors: the connectors marketplace, Host side.
 *
 * Sources, in order:
 * - the built-in Vertex list, `marketplace/connectors.json` on the `market`
 *   branch of hiboute/vertex-plugins-public (curated, grouped: Popular, Featured...);
 * - the marketplaces the person added by URL, kept in the file shared with the
 *   skills plugin, `$DSH_HOME/vertex-marketplaces.json`
 *   (`{ "version": 1, "marketplaces": [{ url, ref, name, addedAt }] }`); a
 *   marketplace without a connectors index simply has no connectors;
 * - a search of the public MCP registry (registry.modelcontextprotocol.io),
 *   remote servers only, latest version of each.
 *
 * A GitHub URL is read through the contents API with the person's GitHub
 * sign-in (GITHUB_TOKEN / GH_TOKEN, else the git-workspace sign-in file), so a
 * private repository works; any other https URL is read as the index file
 * itself. Nothing here is pushed or installed: the browser shows the list and
 * the person adds what they choose.
 */

import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const BUILTIN_MARKETPLACE = Object.freeze({ url: 'https://github.com/hiboute/vertex-plugins-public', ref: 'market', name: 'Vertex' });
export const CONNECTORS_INDEX_PATH = 'marketplace/connectors.json';
export const SHARED_FILE = 'vertex-marketplaces.json';
const REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0/servers';
const FETCH_TIMEOUT_MS = 15000;
const CACHE_MS = 10 * 60 * 1000;
const MAX_MARKETPLACES = 20;
const MAX_ITEMS = 500;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_ICON_CHARS = 48 * 1024;
const ID_PATTERN = /^[A-Za-z0-9._:@/-]{1,128}$/;

/**
 * @param value - candidate.
 * @returns true for a non-array object.
 */
function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param value - candidate.
 * @param max - longest kept.
 * @returns a trimmed string, or ''.
 */
function text(value, max = 300) {
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * @param value - candidate URL.
 * @returns the URL when it is http(s), else ''.
 */
function httpUrl(value) {
	if (typeof value !== 'string') return '';
	try {
		const parsed = new URL(value.trim());
		return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
	} catch {
		return '';
	}
}

/**
 * Keep an icon the browser can show safely: an image data URL under the size
 * cap or an https URL.
 * @param value - candidate.
 * @returns the icon or ''.
 */
function iconOf(value) {
	if (typeof value !== 'string') return '';
	if (/^data:image\/(svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) && value.length <= MAX_ICON_CHARS) return value;
	const url = httpUrl(value);
	return url.startsWith('https://') ? url : '';
}

/**
 * The repository behind a GitHub URL.
 * @param url - marketplace URL.
 * @returns `{ owner, repo }` or null.
 */
export function githubRepo(url) {
	try {
		const parsed = new URL(url);
		if (parsed.hostname !== 'github.com') return null;
		const [owner, repo] = parsed.pathname.split('/').filter(Boolean);
		if (!owner || !repo) return null;
		return { owner, repo: repo.replace(/\.git$/, '') };
	} catch {
		return null;
	}
}

/**
 * Normalize one connectors index (format 1). Unusable entries are dropped.
 * @param raw - decoded JSON.
 * @param source - the marketplace it came from (for item keys).
 * @returns `{ items, groups }`.
 */
export function normalizeIndex(raw, source) {
	if (!isObject(raw)) throw new Error('The connectors index is not a JSON object.');
	const items = [];
	const seen = new Set();
	for (const entry of Array.isArray(raw.items) ? raw.items.slice(0, MAX_ITEMS) : []) {
		if (!isObject(entry)) continue;
		const id = text(entry.id, 128);
		const url = httpUrl(entry.url);
		if (!ID_PATTERN.test(id) || seen.has(id) || url === '') continue;
		seen.add(id);
		const auth = ['oauth', 'bearer', 'header', 'none'].includes(entry.auth) ? entry.auth : 'oauth';
		items.push({
			id,
			key: `${source}#${id}`,
			title: text(entry.title, 80) || id,
			description: text(entry.description, 300),
			publisher: text(entry.publisher, 80),
			icon: iconOf(entry.icon),
			homepage: httpUrl(entry.homepage),
			url,
			transport: 'streamable-http',
			auth,
			headerName: auth === 'header' ? text(entry.headerName, 64) : '',
			name: /^[A-Za-z0-9_-]{1,32}$/.test(entry.name ?? '') ? entry.name : '',
			tags: Array.isArray(entry.tags) ? entry.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.slice(0, 32)).slice(0, 8) : [],
		});
	}
	const known = new Set(items.map((item) => item.id));
	const groups = [];
	for (const group of Array.isArray(raw.groups) ? raw.groups.slice(0, 12) : []) {
		if (!isObject(group)) continue;
		const ids = Array.isArray(group.items) ? group.items.filter((id) => known.has(id)) : [];
		if (ids.length === 0) continue;
		groups.push({ id: text(group.id, 40) || `group-${groups.length}`, title: text(group.title, 60) || 'Connectors', items: ids });
	}
	return { items, groups };
}

/**
 * Turn one public registry entry into a marketplace item, or undefined when it
 * has no remote endpoint this Host can reach.
 * @param entry - one `servers[]` element.
 * @returns the item.
 */
export function registryItem(entry) {
	const server = isObject(entry?.server) ? entry.server : entry;
	if (!isObject(server)) return undefined;
	const remotes = Array.isArray(server.remotes) ? server.remotes : [];
	const remote = remotes.find((item) => isObject(item) && item.type === 'streamable-http' && httpUrl(item.url) !== '');
	if (remote === undefined || /\{[^}]+\}/.test(remote.url)) return undefined;
	const name = text(server.name, 200);
	if (name === '') return undefined;
	const headers = Array.isArray(remote.headers) ? remote.headers.filter((header) => isObject(header) && typeof header.name === 'string') : [];
	const auth = headers.some((header) => /^authorization$/i.test(header.name)) ? 'bearer' : headers.length > 0 ? 'header' : 'oauth';
	const icons = Array.isArray(server.icons) ? server.icons : [];
	const icon = icons.map((item) => iconOf(item?.src)).find((value) => value !== '') ?? '';
	return {
		id: name,
		key: `registry#${name}`,
		title: text(server.title, 80) || name.split('/').pop(),
		description: text(server.description, 300),
		publisher: name.split('/')[0],
		icon,
		homepage: httpUrl(server.websiteUrl) || httpUrl(server.repository?.url),
		url: httpUrl(remote.url),
		transport: 'streamable-http',
		auth,
		headerName: auth === 'header' ? text(headers[0].name, 64) : '',
		name: '',
		tags: [],
		version: text(server.version, 40),
	};
}

/**
 * The marketplace service.
 * @param options - `{ home, readGitHubToken, builtin? }`.
 * @returns `{ list, add, remove, search }`.
 */
export function createMarketplace(options) {
	const file = join(options.home, SHARED_FILE);
	const builtin = options.builtin ?? BUILTIN_MARKETPLACE;
	/** @type {Map<string, { at: number, value: object }>} */
	const cache = new Map();

	/**
	 * @returns the person's added marketplaces (shared with the skills plugin).
	 */
	async function readShared() {
		try {
			const raw = JSON.parse(await readFile(file, 'utf8'));
			const list = Array.isArray(raw) ? raw : Array.isArray(raw?.marketplaces) ? raw.marketplaces : [];
			return list.filter((entry) => isObject(entry) && httpUrl(entry.url) !== '');
		} catch {
			return [];
		}
	}

	/**
	 * Read-modify-write of the whole shared file, keyed by url.
	 * @param change - receives the list, returns the new list.
	 */
	async function writeShared(change) {
		const next = change(await readShared()).slice(0, MAX_MARKETPLACES);
		await mkdir(dirname(file), { recursive: true, mode: 0o700 });
		const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
		await writeFile(temp, `${JSON.stringify({ version: 1, marketplaces: next }, null, 2)}\n`, { mode: 0o600 });
		await rename(temp, file);
		await chmod(file, 0o600).catch(() => {});
	}

	/**
	 * Fetch one marketplace's connectors index.
	 * @param source - `{ url, ref }`.
	 * @returns the decoded JSON, or null when the marketplace has no connectors index.
	 */
	async function fetchIndex(source) {
		const repo = githubRepo(source.url);
		let response;
		if (repo !== null) {
			const token = await options.readGitHubToken().catch(() => '');
			const api = new URL(`https://api.github.com/repos/${repo.owner}/${repo.repo}/contents/${CONNECTORS_INDEX_PATH}`);
			if (source.ref) api.searchParams.set('ref', source.ref);
			response = await fetch(api, {
				headers: {
					accept: 'application/vnd.github.raw',
					'user-agent': 'vertex-mcp-connectors',
					...(token ? { authorization: `Bearer ${token}` } : {}),
				},
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
			});
		} else {
			response = await fetch(source.url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		}
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`HTTP ${response.status} reading ${source.url}`);
		const body = await response.text();
		if (body.length > MAX_INDEX_BYTES) throw new Error('The connectors index is too large.');
		return JSON.parse(body);
	}

	/**
	 * One marketplace with its items (cached for a few minutes).
	 * @param source - `{ url, ref, name, builtin }`.
	 * @param fresh - skip the cache.
	 * @returns the marketplace as the browser shows it.
	 */
	async function load(source, fresh) {
		const key = `${source.url}@${source.ref ?? ''}`;
		const hit = cache.get(key);
		if (!fresh && hit !== undefined && Date.now() - hit.at < CACHE_MS) return hit.value;
		let value;
		try {
			const raw = await fetchIndex(source);
			const { items, groups } = raw === null ? { items: [], groups: [] } : normalizeIndex(raw, key);
			value = { url: source.url, ref: source.ref ?? '', name: source.name || text(raw?.name, 60) || source.url, builtin: source.builtin === true, items, groups, error: null, empty: raw === null };
		} catch (error) {
			value = { url: source.url, ref: source.ref ?? '', name: source.name || source.url, builtin: source.builtin === true, items: [], groups: [], error: error instanceof Error ? error.message : String(error), empty: false };
		}
		cache.set(key, { at: Date.now(), value });
		return value;
	}

	return {
		file,
		async list(fresh = false) {
			const added = await readShared();
			const same = (entry) => entry.url === builtin.url && (entry.ref ?? '') === (builtin.ref ?? '');
			const sources = [{ ...builtin, builtin: true }, ...added.filter((entry) => !same(entry))];
			return Promise.all(sources.map((source) => load(source, fresh)));
		},
		async add(entry) {
			const url = httpUrl(entry?.url);
			if (url === '' || !url.startsWith('https://')) throw new Error('A marketplace URL must start with https://.');
			const normalized = url.replace(/\/$/, '');
			const ref = text(entry?.ref, 100);
			const name = text(entry?.name, 60);
			await writeShared((list) => [...list.filter((item) => item.url !== normalized || (item.ref ?? '') !== ref), { url: normalized, ref, name, addedAt: new Date().toISOString() }]);
			return load({ url: normalized, ref, name }, true);
		},
		async remove(url, ref) {
			// Without a ref, every entry for that URL goes.
			await writeShared((list) => list.filter((item) => item.url !== url || (ref !== undefined && (item.ref ?? '') !== ref)));
		},
		async search(query, cursor) {
			const api = new URL(REGISTRY_URL);
			api.searchParams.set('limit', '30');
			api.searchParams.set('version', 'latest');
			if (query) api.searchParams.set('search', String(query).slice(0, 100));
			if (cursor) api.searchParams.set('cursor', String(cursor).slice(0, 300));
			const response = await fetch(api, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
			if (!response.ok) throw new Error(`The MCP registry answered HTTP ${response.status}.`);
			const body = await response.json();
			const items = [];
			const seen = new Set();
			for (const entry of Array.isArray(body?.servers) ? body.servers : []) {
				const item = registryItem(entry);
				if (item === undefined || seen.has(item.id)) continue;
				seen.add(item.id);
				items.push(item);
			}
			const next = typeof body?.metadata?.nextCursor === 'string' ? body.metadata.nextCursor : null;
			return { items, nextCursor: next };
		},
	};
}
