/**
 * Skills, Host half: the person's skills and skill marketplaces, for the
 * Skills tab of the Plugins page (client.js).
 *
 * Nothing of dsh changes and nothing runs in a Vertex server: a skill is a
 * folder of `$DSH_HOME/skills`, the root dsh-skill-filesystem already reads
 * and watches, so installing, editing or switching one off reaches the next
 * model step without a restart (store.js). Marketplaces are GitHub
 * repositories read with the person's own GitHub sign-in (market.js).
 *
 * Routes (exact paths, JSON unless said):
 *   GET  /api/vertex-skills/list                 your skills, and the other skills dsh sees (read-only)
 *   GET  /api/vertex-skills/skill?name=          one skill: files, versions
 *   GET  /api/vertex-skills/file?name=&path=&version=
 *   GET  /api/vertex-skills/versions?name=&version=   files of an earlier version
 *   POST /api/vertex-skills/file                 { name, path, content }: edit a file
 *   POST /api/vertex-skills/create               { name?, description, body }
 *   POST /api/vertex-skills/upload               { name?, filename, data (base64), replace }: .zip, .skill or .md
 *   POST /api/vertex-skills/rename               { name, to }
 *   POST /api/vertex-skills/duplicate            { name, to? }
 *   POST /api/vertex-skills/enabled              { name, enabled }
 *   POST /api/vertex-skills/delete               { name }
 *   POST /api/vertex-skills/restore              { name, version }
 *   GET  /api/vertex-skills/download?name=&version=   application/zip
 *   GET  /api/vertex-skills/marketplaces         the list (built-in first)
 *   POST /api/vertex-skills/marketplaces         { url, ref?, name? }: add
 *   POST /api/vertex-skills/marketplaces/remove  { url, ref? }
 *   GET  /api/vertex-skills/market?refresh=1     every marketplace's skills, with installed / update marks
 *   POST /api/vertex-skills/install              { marketplace, ref, id, name? }: install or update
 */

import { createMarket } from './market.js';
import { createStore, SkillError, readZipFiles } from './routes-helpers.js';

export const inject = ['connection'];
export const BASE = '/api/vertex-skills';

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 * @param _config - no settings.
 * @param deps - tests pass `{ store, market }`.
 */
export function apply(ctx, _config = {}, deps = {}) {
	const store = deps.store ?? createStore();
	const market = deps.market ?? createMarket();
	let skillsService = null;
	// The skill registry, when the profile has one: lists the skills dsh sees from other roots.
	ctx.inject?.(['skills'], (inner) => {
		skillsService = inner.skills;
		inner.effect(() => () => { skillsService = null; }, 'vertex-skills: registry');
	});

	const routes = {
		'GET list': async () => {
			const own = await store.list();
			const names = new Set(own.map((s) => s.name));
			let others = [];
			if (skillsService) {
				try {
					const all = await skillsService.list();
					others = all.filter((s) => !names.has(s.name) && !(typeof s.path === 'string' && s.path.startsWith(`${store.root}/`)))
						.map((s) => ({ name: s.name, description: s.description ?? '', source: String(s.source ?? s.provider ?? ''), provider: s.provider ?? '', path: s.path ?? null }));
				} catch { /* the registry failed: list only the person's own skills */ }
			}
			return { root: store.root, skills: own, others };
		},
		'GET skill': async (_req, q) => store.get(q.get('name')),
		'GET versions': async (_req, q) => ({ files: await store.versionFiles(q.get('name'), q.get('version')) }),
		'GET file': async (_req, q) => store.file(q.get('name'), q.get('path'), q.get('version')),
		'POST file': async (_req, _q, body) => store.writeFile(body.name, body.path, body.content),
		'POST create': async (_req, _q, body) => store.create(body),
		'POST upload': async (_req, _q, body) => {
			const files = readZipFiles(body.filename, body.data);
			const fallbackName = String(body.filename ?? '').replace(/\.(zip|skill|md)$/i, '');
			return store.put({ name: body.name || undefined, files, replace: Boolean(body.replace), note: body.name ? 'Uploaded a new version' : 'Uploaded', source: { kind: 'upload', filename: String(body.filename ?? '') }, fallbackName });
		},
		'POST rename': async (_req, _q, body) => store.rename(body.name, body.to),
		'POST duplicate': async (_req, _q, body) => store.duplicate(body.name, body.to),
		'POST enabled': async (_req, _q, body) => store.setEnabled(body.name, body.enabled),
		'POST delete': async (_req, _q, body) => store.remove(body.name),
		'POST restore': async (_req, _q, body) => store.restore(body.name, body.version),
		'GET download': async (_req, q) => {
			const name = q.get('name');
			const zip = await store.zip(name, q.get('version'));
			return new Response(zip, { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${String(name).replace(/[^\w.-]/g, '_')}.zip"`, 'cache-control': 'no-store' } });
		},
		'GET marketplaces': async () => ({ marketplaces: await market.list(), file: market.file }),
		'POST marketplaces': async (_req, _q, body) => market.add(body),
		'POST marketplaces/remove': async (_req, _q, body) => market.remove(body.url, body.ref),
		'GET market': async (_req, q) => {
			const [lists, own, sources] = await Promise.all([market.browse({ refresh: q.get('refresh') === '1' }), store.list(), store.sources()]);
			const byName = new Map(own.map((s) => [s.name, s]));
			return {
				marketplaces: lists.map((m) => ({
					...m,
					items: m.items.map((item) => {
						// Installed: a skill of the same name, or one installed from this very folder.
						const name = Object.entries(sources).find(([, s]) => s?.kind === 'marketplace' && s.repo === item.repo && s.path === item.path)?.[0] ?? (byName.has(item.title) ? item.title : null);
						const source = name ? sources[name] : null;
						const fromHere = source?.kind === 'marketplace' && source.repo === item.repo && source.path === item.path;
						return { ...item, installed: name, update: Boolean(fromHere && item.treeSha && source.treeSha && item.treeSha !== source.treeSha) };
					}),
				})),
			};
		},
		'POST install': async (_req, _q, body) => {
			const all = await market.list();
			const m = all.find((x) => x.url === body.marketplace && (body.ref === undefined || x.ref === body.ref)) ?? all.find((x) => x.url === body.marketplace);
			if (!m) throw new SkillError('No such marketplace.', 404);
			const list = await market.read(m);
			const item = list.items.find((i) => i.id === body.id);
			if (!item) throw new SkillError('That skill is no longer in the marketplace.', 404);
			const { files, source } = await market.fetchItem({ ...item, marketplace: m.url });
			const sources = await store.sources();
			const existing = Object.entries(sources).find(([, s]) => s?.kind === 'marketplace' && s.repo === source.repo && s.path === source.path)?.[0];
			const name = body.name || existing || undefined;
			return store.put({ name, files, source, replace: Boolean(existing || body.replace), note: existing ? `Updated from ${list.name}` : `Installed from ${list.name}`, fallbackName: item.title });
		},
	};

	// One Fetch route per path (dsh refuses a path registered twice), its methods together.
	const byPath = new Map();
	for (const [key, handler] of Object.entries(routes)) {
		const [method, path] = key.split(' ');
		if (!byPath.has(path)) byPath.set(path, {});
		byPath.get(path)[method] = handler;
	}
	for (const [path, handlers] of byPath) {
		ctx.connection.fetch.register({
			path: `${BASE}/${path}`,
			methods: Object.keys(handlers),
			requestBody: 'buffered',
			fetch: async (request) => {
				try {
					const url = new URL(request.url);
					const method = request.method.toUpperCase();
					const handler = handlers[method];
					if (!handler) return json({ error: 'Method not allowed.' }, 405);
					let body = {};
					if (method === 'POST') {
						const text = await request.text();
						body = text ? JSON.parse(text) : {};
						if (!body || typeof body !== 'object') throw new SkillError('Expected a JSON object.');
					}
					const out = await handler(request, url.searchParams, body);
					return out instanceof Response ? out : json(out);
				} catch (error) {
					const status = error instanceof SkillError ? error.status : error instanceof SyntaxError ? 400 : 500;
					if (status >= 500) console.error('vertex-skills:', error);
					return json({ error: error?.message ?? String(error) }, status);
				}
			},
		});
	}
}

function json(body, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
