/**
 * Tests for the Skills Host half: `node test.mjs`.
 *
 * Drives every route through a stub Cordis context, over a temp DSH_HOME and
 * a stub GitHub API on loopback. No network.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from './index.js';
import { createStore, parseFrontmatter, withFrontmatter } from './store.js';
import { createMarket, canonicalUrl } from './market.js';
import { readZip, writeZip } from './zip.js';

const root = await mkdtemp(join(tmpdir(), 'vskills-'));
const home = join(root, 'dsh');

// Stub GitHub: acme/skills (public, two skills, one in a plugin folder),
// hiboute/vertex-plugins-public@market (curated list pointing into acme/skills),
// and acme/private, which needs the token.
const blobs = new Map();
let n = 0;
const blob = (text) => { const sha = `b${(n++).toString(16).padStart(39, '0')}`; blobs.set(sha, Buffer.from(text)); return sha; };
const pdfV1 = blob('---\nname: pdf\ndescription: Read and fill PDF files.\n---\n\n# PDF\nv1\n');
const pdfRef = blob('Reference notes\n');
const helper = blob('---\nname: helper\ndescription: >\n  Helps with\n  support tickets.\n---\nbody\n');
const curated = blob(JSON.stringify({ version: 1, groups: [{ id: 'popular', title: 'Popular', items: ['pdf', 'nope'] }], items: [{ id: 'pdf', title: 'PDF', path: 'skills/pdf', repo: 'https://github.com/acme/skills', publisher: 'Acme' }] }));
const secret = blob('---\nname: secret\ndescription: Private one.\n---\n');
let pdfTree = 't-pdf-1';
const trees = {
	'acme/skills@main': () => ({ sha: 'root1', tree: [
		{ path: 'skills', type: 'tree', sha: 't-skills' },
		{ path: 'skills/pdf', type: 'tree', sha: pdfTree },
		{ path: 'skills/pdf/SKILL.md', type: 'blob', sha: pdfV1, size: 60 },
		{ path: 'skills/pdf/reference/notes.md', type: 'blob', sha: pdfRef, size: 16 },
		{ path: 'support/skills/helper', type: 'tree', sha: 't-helper' },
		{ path: 'support/skills/helper/SKILL.md', type: 'blob', sha: helper, size: 50 },
		{ path: 'README.md', type: 'blob', sha: blob('readme'), size: 6 },
	] }),
	'hiboute/vertex-plugins-public@market': () => ({ sha: 'root2', tree: [{ path: 'marketplace/skills.json', type: 'blob', sha: curated, size: 100 }, { path: 'index.json', type: 'blob', sha: blob('{}'), size: 2 }] }),
	'acme/private@main': () => ({ sha: 'root3', tree: [{ path: 'SKILL.md', type: 'blob', sha: secret, size: 40 }] }),
};
const calls = [];
const server = http.createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	calls.push({ path: url.pathname, auth: req.headers.authorization ?? '' });
	const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
	let m = /^\/repos\/([^/]+)\/([^/]+)$/.exec(url.pathname);
	const isPrivate = (o, r) => `${o}/${r}` === 'acme/private' && req.headers.authorization !== 'Bearer tok';
	if (m) return isPrivate(m[1], m[2]) ? send(404, {}) : send(200, { default_branch: 'main' });
	m = /^\/repos\/([^/]+)\/([^/]+)\/git\/trees\/([^/]+)$/.exec(url.pathname);
	if (m) {
		if (isPrivate(m[1], m[2])) return send(404, {});
		const t = trees[`${m[1]}/${m[2]}@${decodeURIComponent(m[3])}`];
		return t ? send(200, t()) : send(404, {});
	}
	m = /^\/repos\/([^/]+)\/([^/]+)\/git\/blobs\/([^/]+)$/.exec(url.pathname);
	if (m) {
		if (isPrivate(m[1], m[2])) return send(404, {});
		const b = blobs.get(m[3]);
		return b ? send(200, { content: b.toString('base64'), encoding: 'base64' }) : send(404, {});
	}
	m = /^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/.exec(url.pathname);
	if (m && m[3] === 'marketplace/skills.json') return send(200, blobs.get(curated), 'application/octet-stream');
	send(404, {});
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const api = `http://127.0.0.1:${server.address().port}`;

let token = '';
const store = createStore({ home });
const market = createMarket({ home, api, token: async () => token });
const routes = new Map();
const ctx = { connection: { fetch: { register: (r) => { assert.ok(!routes.has(r.path), `${r.path} registered twice`); routes.set(r.path, r); return () => {}; } } } };
apply(ctx, {}, { store, market });

async function call(path, { method = 'GET', body, query = '' } = {}) {
	const route = routes.get(`/api/vertex-skills/${path}`);
	assert.ok(route, `route ${path}`);
	assert.ok(route.methods.includes(method), `${method} ${path}`);
	const res = await route.fetch(new Request(`http://h/api/vertex-skills/${path}${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }));
	const type = res.headers.get('content-type') ?? '';
	return { status: res.status, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), headers: res.headers };
}

test.after(async () => { server.close(); await rm(root, { recursive: true, force: true }); });

test('frontmatter: folded, quoted, lists, metadata; name rewrite keeps the rest', () => {
	const { fields, body } = parseFrontmatter('---\nname: "a b"\ndescription: >\n  one\n  two\ncategories: [APIs, Logs]\nmetadata:\n  version: v2\ntags:\n  - x\n  - y\n---\nBody');
	assert.equal(fields.name, 'a b');
	assert.equal(fields.description, 'one two');
	assert.deepEqual(fields.categories, ['APIs', 'Logs']);
	assert.equal(fields.metadata.version, 'v2');
	assert.deepEqual(fields.tags, ['x', 'y']);
	assert.equal(body, 'Body');
	const out = withFrontmatter('---\nname: old\ndescription: |\n  long\n  text\nother: 1\n---\nBody', { name: 'new' });
	assert.match(out, /^---\nname: new\ndescription: \|\n  long\n  text\nother: 1\n---\nBody$/);
	assert.equal(parseFrontmatter(withFrontmatter('Just text', { name: 'n', description: 'Does: things' })).fields.description, 'Does: things');
});

test('zip round trip', () => {
	const files = [{ path: 'a/SKILL.md', data: Buffer.from('x'.repeat(1000)) }, { path: 'a/b.bin', data: Buffer.from([0, 1, 2]) }];
	const back = readZip(writeZip(files));
	assert.deepEqual(back.map((f) => [f.path, f.data.toString('hex')]), files.map((f) => [f.path, f.data.toString('hex')]));
});

test('create, list, read, edit, rename, duplicate, disable, delete', async () => {
	let r = await call('create', { method: 'POST', body: { name: 'email-drafter', description: 'Drafts emails: in my tone.', body: '# Email\nWrite well.' } });
	assert.equal(r.status, 200, JSON.stringify(r.body));
	const md = await readFile(join(home, 'skills', 'email-drafter', 'SKILL.md'), 'utf8');
	assert.equal(parseFrontmatter(md).fields.description, 'Drafts emails: in my tone.');
	r = await call('create', { method: 'POST', body: { name: 'email-drafter', description: 'x' } });
	assert.equal(r.status, 409);
	r = await call('create', { method: 'POST', body: { name: '../evil', description: 'x' } });
	assert.equal(r.status, 400);
	// A flat skill file dsh also reads.
	await writeFile(join(home, 'skills', 'flat.md'), '---\nname: flat\ndescription: Flat one.\n---\nhi\n');
	r = await call('list');
	assert.deepEqual(r.body.skills.map((s) => [s.name, s.enabled, s.source.kind]), [['email-drafter', true, 'you'], ['flat', true, 'you']]);
	r = await call('skill', { query: '?name=email-drafter' });
	assert.deepEqual(r.body.files.map((f) => f.path), ['SKILL.md']);
	r = await call('file', { method: 'POST', body: { name: 'email-drafter', path: 'refs/tone.md', content: 'Warm.' } });
	assert.equal(r.status, 200);
	r = await call('file', { method: 'POST', body: { name: 'email-drafter', path: '../x', content: 'no' } });
	assert.equal(r.status, 400);
	r = await call('file', { method: 'POST', body: { name: 'email-drafter', path: 'SKILL.md', content: 'no frontmatter' } });
	assert.equal(r.status, 400);
	r = await call('file', { query: '?name=email-drafter&path=refs/tone.md' });
	assert.equal(r.body.text, 'Warm.');
	r = await call('rename', { method: 'POST', body: { name: 'flat', to: 'flat2' } });
	assert.equal(r.status, 200);
	assert.equal(parseFrontmatter(await readFile(join(home, 'skills', 'flat2', 'SKILL.md'), 'utf8')).fields.name, 'flat2');
	await assert.rejects(stat(join(home, 'skills', 'flat.md')));
	r = await call('duplicate', { method: 'POST', body: { name: 'email-drafter' } });
	assert.equal(r.body.name, 'email-drafter-copy');
	r = await call('enabled', { method: 'POST', body: { name: 'email-drafter-copy', enabled: false } });
	await assert.rejects(stat(join(home, 'skills', 'email-drafter-copy')));
	r = await call('list');
	assert.equal(r.body.skills.find((s) => s.name === 'email-drafter-copy').enabled, false);
	r = await call('enabled', { method: 'POST', body: { name: 'email-drafter-copy', enabled: true } });
	await stat(join(home, 'skills', 'email-drafter-copy', 'SKILL.md'));
	r = await call('delete', { method: 'POST', body: { name: 'email-drafter-copy' } });
	assert.equal(r.status, 200);
	r = await call('skill', { query: '?name=email-drafter-copy' });
	assert.equal(r.status, 404);
});

test('download, upload a new version, versions, restore', async () => {
	let r = await call('download', { query: '?name=email-drafter' });
	assert.equal(r.headers.get('content-type'), 'application/zip');
	const files = readZip(r.body);
	assert.deepEqual(files.map((f) => f.path).sort(), ['email-drafter/SKILL.md', 'email-drafter/refs/tone.md']);
	const changed = files.map((f) => (f.path.endsWith('SKILL.md') ? { ...f, data: Buffer.from(f.data.toString().replace('Write well.', 'Write better.')) } : f));
	r = await call('upload', { method: 'POST', body: { name: 'email-drafter', filename: 'email-drafter.zip', data: writeZip(changed).toString('base64'), replace: true } });
	assert.equal(r.status, 200, JSON.stringify(r.body));
	// v1 created, v2 after the edit of refs/tone.md, v3 this upload.
	assert.equal(r.body.version, 3);
	r = await call('skill', { query: '?name=email-drafter' });
	assert.deepEqual(r.body.versions.map((v) => v.v), [2, 1]);
	r = await call('file', { query: '?name=email-drafter&path=refs/tone.md&version=1' });
	assert.equal(r.status, 404);
	r = await call('file', { query: '?name=email-drafter&path=SKILL.md&version=2' });
	assert.match(r.body.text, /Write well\./);
	r = await call('restore', { method: 'POST', body: { name: 'email-drafter', version: 2 } });
	assert.equal(r.body.version, 4);
	assert.match(await readFile(join(home, 'skills', 'email-drafter', 'SKILL.md'), 'utf8'), /Write well\./);
	// A plain .md upload makes a new skill named after its frontmatter.
	r = await call('upload', { method: 'POST', body: { filename: 'note.md', data: Buffer.from('---\nname: notes\ndescription: Meeting notes.\n---\nx').toString('base64') } });
	assert.equal(r.body.name, 'notes');
	r = await call('upload', { method: 'POST', body: { filename: 'note.md', data: Buffer.from('---\nname: notes\ndescription: again\n---\n').toString('base64') } });
	assert.equal(r.status, 409);
	r = await call('upload', { method: 'POST', body: { filename: 'bad.txt', data: Buffer.from('hello').toString('base64') } });
	assert.equal(r.status, 400);
});

test('marketplaces: built-in curated list, a repo read as it is, install, update', async () => {
	assert.equal(canonicalUrl('acme/skills'), 'https://github.com/acme/skills');
	assert.equal(canonicalUrl('git+https://github.com/acme/skills.git/'), 'https://github.com/acme/skills');
	let r = await call('marketplaces', { method: 'POST', body: { url: 'acme/skills' } });
	assert.equal(r.status, 200);
	r = await call('marketplaces', { method: 'POST', body: { url: 'ftp://x/y' } });
	assert.equal(r.status, 400);
	const shared = JSON.parse(await readFile(join(home, 'vertex-marketplaces.json'), 'utf8'));
	assert.deepEqual(shared.marketplaces.map((m) => m.url), ['https://github.com/acme/skills']);
	r = await call('market');
	const [builtIn, acme] = r.body.marketplaces;
	assert.equal(builtIn.builtIn, true);
	assert.deepEqual(builtIn.groups, [{ id: 'popular', title: 'Popular', items: ['pdf'] }]);
	assert.equal(builtIn.items[0].repo, 'https://github.com/acme/skills');
	assert.deepEqual(acme.items.map((i) => [i.id, i.title, i.plugin]).sort(), [['skills/pdf', 'pdf', null], ['support/skills/helper', 'helper', 'support']]);
	assert.equal(acme.items.find((i) => i.title === 'helper').description, 'Helps with support tickets.');
	r = await call('install', { method: 'POST', body: { marketplace: 'https://github.com/acme/skills', id: 'skills/pdf' } });
	assert.equal(r.status, 200, JSON.stringify(r.body));
	assert.equal(await readFile(join(home, 'skills', 'pdf', 'reference', 'notes.md'), 'utf8'), 'Reference notes\n');
	r = await call('list');
	assert.equal(r.body.skills.find((s) => s.name === 'pdf').source.kind, 'marketplace');
	r = await call('market');
	let item = r.body.marketplaces[1].items.find((i) => i.id === 'skills/pdf');
	assert.equal(item.installed, 'pdf');
	assert.equal(item.update, false);
	// The repository moves on: an update shows, and installing it again keeps the old version.
	pdfTree = 't-pdf-2';
	r = await call('market', { query: '?refresh=1' });
	item = r.body.marketplaces[1].items.find((i) => i.id === 'skills/pdf');
	assert.equal(item.update, true);
	// Installed from the built-in curated entry points at the same folder: same skill.
	assert.equal(r.body.marketplaces[0].items[0].installed, 'pdf');
	r = await call('install', { method: 'POST', body: { marketplace: 'https://github.com/acme/skills', id: 'skills/pdf' } });
	assert.equal(r.body.version, 2);
	r = await call('market');
	assert.equal(r.body.marketplaces[1].items.find((i) => i.id === 'skills/pdf').update, false);
	// The same url on another ref is another marketplace; removing with a ref leaves the other.
	await call('marketplaces', { method: 'POST', body: { url: 'https://github.com/acme/skills', ref: 'dev' } });
	r = await call('marketplaces');
	assert.equal(r.body.marketplaces.filter((m) => m.url === 'https://github.com/acme/skills').length, 2);
	r = await call('marketplaces/remove', { method: 'POST', body: { url: 'https://github.com/acme/skills', ref: 'dev' } });
	assert.equal(r.status, 200);
	r = await call('marketplaces');
	assert.deepEqual(r.body.marketplaces.filter((m) => m.url === 'https://github.com/acme/skills').map((m) => m.ref), ['']);
	r = await call('marketplaces/remove', { method: 'POST', body: { url: 'https://github.com/acme/skills' } });
	assert.equal(r.status, 200);
	r = await call('marketplaces');
	assert.deepEqual(r.body.marketplaces.map((m) => m.url), ['https://github.com/hiboute/vertex-plugins-public']);
});

test('a private repository is read with the person\'s token, and says so without it', async () => {
	await call('marketplaces', { method: 'POST', body: { url: 'https://github.com/acme/private' } });
	let r = await call('market', { query: '?refresh=1' });
	const without = r.body.marketplaces.find((m) => m.url === 'https://github.com/acme/private');
	assert.match(without.error, /private and your GitHub sign-in cannot read it/);
	token = 'tok';
	r = await call('market', { query: '?refresh=1' });
	const withToken = r.body.marketplaces.find((m) => m.url === 'https://github.com/acme/private');
	assert.equal(withToken.error, undefined);
	assert.deepEqual(withToken.items.map((i) => [i.id, i.title]), [['secret', 'secret']]);
	assert.ok(calls.some((c) => c.auth === 'Bearer tok'));
	// A skill at the repository root installs under its frontmatter name.
	r = await call('install', { method: 'POST', body: { marketplace: 'https://github.com/acme/private', id: 'secret' } });
	assert.equal(r.body.name, 'secret');
});

test('the other skills dsh sees are listed read-only', async () => {
	const routes2 = new Map();
	const ctx2 = {
		connection: { fetch: { register: (r) => { routes2.set(r.path, r); return () => {}; } } },
		inject: (_names, fn) => fn({ skills: { list: async () => [{ name: 'pdf', description: 'mine' }, { name: 'builtin-x', description: 'From a bundle', source: 'bundled', provider: 'filesystem', path: '/opt/x/SKILL.md' }] }, effect: () => {} }),
	};
	apply(ctx2, {}, { store, market });
	const res = await routes2.get('/api/vertex-skills/list').fetch(new Request('http://h/api/vertex-skills/list'));
	const body = await res.json();
	assert.deepEqual(body.others.map((s) => [s.name, s.source]), [['builtin-x', 'bundled']]);
	await mkdir(join(home, 'x'), { recursive: true });
});
