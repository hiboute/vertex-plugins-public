// Writes a DeepSeek Harness plugin index (format 1, @deepseek-ai/dsh-plugin-market-index) for the
// bundles of this repository, so any dsh installs them from its Discover tab after adding:
//   git+https://github.com/hiboute/vertex-plugins-public.git?ref=market
//   node scripts/build-market.mjs [--repo https://github.com/<owner>/<repo>] [--commit <sha>] [--out index.json]
// Every entry is read from the pinned commit (HEAD by default), not from the working tree, and
// installs from it: source {type: "git", url, commit, path}. One entry per bundle of every
// plugins/<id>/plugin.json; a bundle with no package.json at that commit (a part built at release
// time) is left out. A plugin with several bundles names each one in plugin.json `market`
// ({<bundle>: {title, description}}), so every entry reads on its own; every entry carries the
// keyword `vertex-plugin:<id>`, so an onboarding can group the entries of one plugin. A bundle `.` is
// the plugin folder itself (a plugin made of several parts in one bundle): its entry reads like the plugin. A plugin that
// needs a Vertex server (a gate part, a declared `vertex` block, deployment variables, or a bundle
// that peer-depends on Vertex's kit) carries the label `needs-vertex`: its page installs anywhere,
// but works only on a Vertex server.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const METADATA = {
	labels: {
		'needs-vertex': { title: { en: 'Needs a Vertex server', fr: 'Nécessite un serveur Vertex' } },
	},
};

/** The repository the index installs from when no --repo is given. */
export const DEFAULT_REPO = 'https://github.com/hiboute/vertex-plugins-public';

/** The keyword that names the plugin (plugins/<id>) an entry's bundle belongs to. */
export const pluginKeyword = (id) => `vertex-plugin:${id}`;

/** Upstream's limit on an inline icon's decoded bytes (MAX_INLINE_ICON_BYTES). */
export const MAX_ICON_BYTES = 32 * 1024;

/** `https://host/owner/repo` from `git+https://host/owner/repo.git` or the same without `git+` / `.git`. */
export function canonicalRepo(url) {
	const parsed = new URL(String(url).replace(/^git\+/, ''));
	if (parsed.protocol !== 'https:') throw new Error(`The repository must be an https URL: ${url}`);
	if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error(`The repository URL must have no credentials, query or fragment: ${url}`);
	parsed.pathname = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/, '');
	return parsed.href;
}

const text = (s) => (typeof s === 'string' && s.trim() ? s.trim() : undefined);

/**
 * The index for `commit` of `repo`.
 * @param list - () => the plugin ids (folders of plugins/) at the commit.
 * @param read - (path) => the file's bytes at the commit as a Buffer, or null when it is not there.
 * @param time - the commit's time in Unix seconds.
 */
export function buildMarket({ repo, commit, time, list, read }) {
	if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`The commit must be a full lowercase SHA: ${commit}`);
	const url = canonicalRepo(repo);
	const plugins = [];
	for (const id of list().sort()) {
		const raw = read(`plugins/${id}/plugin.json`);
		if (!raw) continue;
		const manifest = JSON.parse(raw.toString('utf8'));
		const bundles = Array.isArray(manifest.bundles) ? manifest.bundles : [];
		const server = Boolean(manifest.gate) || Object.keys(manifest.env ?? {}).length > 0 || (manifest.secrets ?? []).length > 0;
		for (const bundle of bundles) {
			// `.` is the plugin folder itself: one bundle made of the plugin's parts (plugin.json `parts`).
			const dir = bundle === '.' ? `plugins/${id}` : `plugins/${id}/${bundle}`;
			const pkgRaw = read(`${dir}/package.json`);
			if (!pkgRaw) continue;
			const pkg = JSON.parse(pkgRaw.toString('utf8'));
			const at = `${dir} (${pkg.name}@${pkg.version})`;
			if (!pkg.dsh?.bundle) throw new Error(`${at}: not a dsh bundle`);
			if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') throw new Error(`${at}: no name or version`);
			const svg = read(`${dir}/icon.svg`);
			if (svg && svg.length > MAX_ICON_BYTES) throw new Error(`${at}: icon.svg is ${svg.length} bytes, over ${MAX_ICON_BYTES}`);
			const kit = Object.hasOwn(pkg.peerDependencies ?? {}, '@local/vertex-kit') || Object.hasOwn(pkg.dependencies ?? {}, '@local/vertex-kit');
			const labels = server || pkg.vertex || kit ? ['needs-vertex'] : [];
			const name = text(manifest.name) ?? id;
			const own = manifest.market?.[bundle] ?? {};
			const description = text(own.description) ?? (bundles.length > 1 ? undefined : text(manifest.description)) ?? text(pkg.description);
			const keywords = [...new Set([...(pkg.keywords ?? []).filter((k) => typeof k === 'string'), pluginKeyword(id)])];
			plugins.push({
				name: pkg.name,
				title: text(own.title) ?? (bundles.length > 1 ? `${name}: ${bundle}` : name),
				...(description ? { description } : {}),
				...(svg ? { icon: `data:image/svg+xml;base64,${svg.toString('base64')}` } : {}),
				author: 'Vertex',
				homepage: `${url}/tree/${commit}/${dir}${read(`${dir}/README.md`) ? '#readme' : ''}`,
				repository: { url, directory: dir },
				metadata: { labels, keywords },
				versions: [{
					version: pkg.version,
					publishTimestamp: time,
					source: { type: 'git', url, commit, path: dir },
					...(typeof pkg.engines?.dsh === 'string' ? { engines: { dsh: pkg.engines.dsh } } : {}),
				}],
			});
		}
	}
	return {
		format: 1,
		title: { en: 'Vertex plugins', fr: 'Plugins Vertex' },
		description: {
			en: 'The public Vertex plugins for dsh. Each version installs from one pinned commit of this repository.',
			fr: 'Les plugins publics de Vertex pour dsh. Chaque version s\'installe depuis un commit précis de ce dépôt.',
		},
		metadata: METADATA,
		plugins,
	};
}

/** Reads files, folder names and the time of `commit` in the git repository at `cwd`. */
export function gitSource(cwd, ref = 'HEAD') {
	const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
	const commit = git('rev-parse', '--verify', `${ref}^{commit}`).toString().trim();
	const time = Number(git('log', '-1', '--format=%ct', commit).toString().trim());
	const read = (path) => {
		try {
			return git('show', `${commit}:${path}`);
		} catch {
			return null;
		}
	};
	const list = () => git('ls-tree', '--name-only', '-d', `${commit}:plugins`).toString().split('\n').filter(Boolean);
	return { commit, time, read, list };
}

function option(args, name) {
	const at = args.indexOf(name);
	return at === -1 ? undefined : args[at + 1];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const repo = option(args, '--repo') ?? DEFAULT_REPO;
	const index = buildMarket({ repo, ...gitSource(root, option(args, '--commit') ?? 'HEAD') });
	const out = `${JSON.stringify(index, null, 2)}\n`;
	const file = option(args, '--out');
	if (file) writeFileSync(file, out);
	else process.stdout.write(out);
}
