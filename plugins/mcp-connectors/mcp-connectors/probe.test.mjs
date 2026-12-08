// Sign-in detection, tool listing with annotations, and the marketplace reader,
// against local HTTP servers and a local stdio MCP server (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectServer, listTools } from './probe.js';
import { createMarketplace, normalizeIndex, registryItem } from './marketplace.js';

const TOOLS = [
	{ name: 'search', title: 'Search pages', description: 'Find pages.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
	{ name: 'delete_page', description: 'Delete a page.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, destructiveHint: true } },
	{ name: 'plain', description: 'No hints.', inputSchema: { type: 'object' } },
];

function rpcAnswer(body) {
	if (body.method === 'initialize') return { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'notes', title: 'Notes' } } };
	if (body.method === 'tools/list') {
		if (body.params?.cursor === 'p2') return { jsonrpc: '2.0', id: body.id, result: { tools: TOOLS.slice(2) } };
		return { jsonrpc: '2.0', id: body.id, result: { tools: TOOLS.slice(0, 2), nextCursor: 'p2' } };
	}
	return null;
}

async function serve(handler) {
	const server = createServer(handler);
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address();
	return { url: `http://127.0.0.1:${port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function readBody(req) {
	let text = '';
	for await (const chunk of req) text += chunk;
	return text === '' ? {} : JSON.parse(text);
}

test('an open server: no sign-in, server name read, tools listed over SSE with annotations and paging', async () => {
	const server = await serve(async (req, res) => {
		if (req.method === 'DELETE') return res.writeHead(204).end();
		const body = await readBody(req);
		const answer = rpcAnswer(body);
		if (answer === null) return res.writeHead(202).end();
		res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
		res.end(`event: message\ndata: ${JSON.stringify(answer)}\n\n`);
	});
	try {
		const found = await detectServer(`${server.url}/mcp`);
		assert.equal(found.auth, 'none');
		assert.equal(found.serverInfo.title, 'Notes');
		const { tools } = await listTools({ transport: 'streamable-http', url: `${server.url}/mcp`, headers: {} });
		assert.deepEqual(tools.map((tool) => [tool.name, tool.readOnly, tool.destructive, tool.hasHints]), [
			['search', true, false, true],
			['delete_page', false, true, true],
			['plain', false, true, false],
		]);
		assert.equal(tools[0].title, 'Search pages');
	} finally {
		await server.close();
	}
});

test('an OAuth server: metadata found, dynamic registration and client ID documents reported', async () => {
	let base = '';
	const server = await serve(async (req, res) => {
		if (req.url === '/.well-known/oauth-protected-resource/mcp') {
			res.writeHead(200, { 'content-type': 'application/json' });
			return res.end(JSON.stringify({ resource: `${base}/mcp`, authorization_servers: [`${base}/auth`], scopes_supported: ['read'] }));
		}
		if (req.url === '/.well-known/oauth-authorization-server/auth') {
			res.writeHead(200, { 'content-type': 'application/json' });
			return res.end(JSON.stringify({ issuer: `${base}/auth`, authorization_endpoint: `${base}/auth/authorize`, token_endpoint: `${base}/auth/token`, registration_endpoint: `${base}/auth/register`, client_id_metadata_document_supported: true }));
		}
		await readBody(req);
		res.writeHead(401, { 'www-authenticate': 'Bearer realm="x"' });
		res.end();
	});
	base = server.url;
	try {
		const found = await detectServer(`${server.url}/mcp`);
		assert.equal(found.auth, 'oauth');
		assert.equal(found.oauth.dynamicRegistration, true);
		assert.equal(found.oauth.clientIdMetadata, true);
		assert.deepEqual(found.oauth.scopes, ['read']);
	} finally {
		await server.close();
	}
});

test('a key-protected server without OAuth metadata asks for a key', async () => {
	const server = await serve(async (req, res) => {
		await readBody(req);
		res.writeHead(req.url.startsWith('/.well-known') ? 404 : 401);
		res.end();
	});
	try {
		const found = await detectServer(`${server.url}/mcp`);
		assert.equal(found.auth, 'key');
		assert.equal(found.status, 401);
	} finally {
		await server.close();
	}
});

test('an unreachable server is reported, not thrown', async () => {
	const found = await detectServer('http://127.0.0.1:9/mcp');
	assert.equal(found.reachable, false);
	assert.match(found.error, /Could not reach/);
});

test('stdio servers list their tools too', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'mcx-'));
	const script = join(dir, 'server.mjs');
	await writeFile(script, `
import { createInterface } from 'node:readline';
const TOOLS = ${JSON.stringify(TOOLS)};
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
	const body = JSON.parse(line);
	if (body.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { serverInfo: { name: 'local' }, capabilities: {} } }) + '\\n');
	if (body.method === 'tools/list') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: TOOLS } }) + '\\n');
});
`);
	const { tools, serverInfo } = await listTools({ transport: 'stdio', command: process.execPath, args: [script], env: {} });
	assert.equal(serverInfo.name, 'local');
	assert.equal(tools.length, 3);
	assert.equal(tools.find((tool) => tool.name === 'search').readOnly, true);
});

test('index normalization keeps valid items and groups, drops the rest', () => {
	const { items, groups } = normalizeIndex({
		items: [
			{ id: 'notion', title: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', icon: 'javascript:alert(1)' },
			{ id: 'bad', url: 'ftp://x' },
			{ id: 'notion', url: 'https://dup.example' },
			{ id: 'key', url: 'https://k.example/mcp', auth: 'header', headerName: 'X-API-Key' },
		],
		groups: [{ id: 'popular', title: 'Popular', items: ['notion', 'missing'] }, { id: 'empty', items: ['missing'] }],
	}, 'src');
	assert.deepEqual(items.map((item) => item.id), ['notion', 'key']);
	assert.equal(items[0].icon, '');
	assert.equal(items[1].headerName, 'X-API-Key');
	assert.deepEqual(groups, [{ id: 'popular', title: 'Popular', items: ['notion'] }]);
});

test('registry entries: remote streamable-http only, auth from declared headers', () => {
	assert.equal(registryItem({ server: { name: 'a/b', remotes: [] } }), undefined);
	assert.equal(registryItem({ server: { name: 'a/b', remotes: [{ type: 'streamable-http', url: 'https://x/{tenant}/mcp' }] } }), undefined);
	const oauth = registryItem({ server: { name: 'com.notion/mcp', title: 'Notion', remotes: [{ type: 'streamable-http', url: 'https://mcp.notion.com/mcp' }] } });
	assert.equal(oauth.auth, 'oauth');
	assert.equal(oauth.publisher, 'com.notion');
	const bearer = registryItem({ server: { name: 'x/y', remotes: [{ type: 'streamable-http', url: 'https://y/mcp', headers: [{ name: 'Authorization' }] }] } });
	assert.equal(bearer.auth, 'bearer');
});

test('marketplaces: built-in first, added ones shared through vertex-marketplaces.json, plain URLs read as the index', async () => {
	const home = await mkdtemp(join(tmpdir(), 'mcx-home-'));
	const index = { items: [{ id: 'one', title: 'One', url: 'https://one.example/mcp' }], groups: [{ id: 'featured', title: 'Featured', items: ['one'] }] };
	const server = await serve((req, res) => {
		res.writeHead(req.url === '/connectors.json' ? 200 : 404, { 'content-type': 'application/json' });
		res.end(req.url === '/connectors.json' ? JSON.stringify(index) : '{}');
	});
	try {
		const market = createMarketplace({ home, readGitHubToken: async () => '', builtin: { url: `${server.url}/connectors.json`, ref: '', name: 'Vertex' } });
		const [builtin] = await market.list();
		assert.equal(builtin.builtin, true);
		assert.deepEqual(builtin.items.map((item) => item.id), ['one']);
		await assert.rejects(market.add({ url: 'http://insecure.example' }), /https/);
		const file = join(home, 'vertex-marketplaces.json');
		await writeFile(file, JSON.stringify({ version: 1, marketplaces: [{ url: 'https://skills.example/repo', ref: '', name: 'Skills', addedAt: 'x' }] }));
		const added = await market.add({ url: 'https://other.example/connectors.json/', name: 'Other' });
		assert.equal(added.url, 'https://other.example/connectors.json');
		const saved = JSON.parse(await readFile(file, 'utf8'));
		assert.deepEqual(saved.marketplaces.map((entry) => entry.url), ['https://skills.example/repo', 'https://other.example/connectors.json']);
		await market.remove('https://other.example/connectors.json');
		assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).marketplaces.map((entry) => entry.url), ['https://skills.example/repo']);
	} finally {
		await server.close();
	}
});
