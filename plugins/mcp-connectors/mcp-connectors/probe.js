/**
 * mcp-connectors: direct MCP probes that the shipped bridge does not expose.
 *
 * - `detectServer` reads what a server URL asks for before a connector exists:
 *   reachable without sign-in, OAuth (with the authorization server's client
 *   registration options: dynamic registration, client ID metadata documents),
 *   or a bare 401/403 that needs a key in a header.
 * - `listTools` opens a short MCP session of its own (Streamable HTTP or stdio)
 *   and returns each tool with its annotations, so the browser can split
 *   read-only tools from tools that change or delete things. The bridge keeps
 *   only names, descriptions and schemas.
 *
 * Neither function stores anything. Both are bounded by timeouts and never
 * follow redirects into another origin for authenticated requests.
 */

import { spawn } from 'node:child_process';

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'vertex-mcp-connectors', version: '2.0.0' };
const HTTP_TIMEOUT_MS = 15000;
const STDIO_TIMEOUT_MS = 30000;
/** Pages of tools/list read at most; servers with more tools are cut there. */
const MAX_PAGES = 20;
const MAX_TOOLS = 500;
const MAX_DESCRIPTION = 600;

/**
 * @param value - candidate.
 * @returns true for a non-array object.
 */
function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param error - thrown value.
 * @returns its message.
 */
function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Read one JSON-RPC answer from a Streamable HTTP response, JSON or SSE.
 * @param response - Fetch response.
 * @param id - JSON-RPC id expected.
 * @returns the JSON-RPC message, or null.
 */
async function readRpc(response, id) {
	const type = response.headers.get('content-type') ?? '';
	const text = await response.text();
	if (type.includes('text/event-stream')) {
		for (const block of text.split(/\r?\n\r?\n/)) {
			const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
			if (data === '') continue;
			try {
				const message = JSON.parse(data);
				if (isObject(message) && message.id === id) return message;
			} catch {
				// A keep-alive or a partial event: not ours.
			}
		}
		return null;
	}
	try {
		const message = JSON.parse(text);
		if (Array.isArray(message)) return message.find((item) => isObject(item) && item.id === id) ?? null;
		return isObject(message) ? message : null;
	} catch {
		return null;
	}
}

/**
 * Normalize one tool entry from tools/list.
 * @param tool - raw tool.
 * @returns the browser-safe description, or undefined when unusable.
 */
function toolEntry(tool) {
	if (!isObject(tool) || typeof tool.name !== 'string' || tool.name === '') return undefined;
	const annotations = isObject(tool.annotations) ? tool.annotations : {};
	const description = typeof tool.description === 'string' ? tool.description : '';
	const title = typeof tool.title === 'string' ? tool.title : typeof annotations.title === 'string' ? annotations.title : '';
	return {
		name: tool.name,
		title,
		description: description.length > MAX_DESCRIPTION ? `${description.slice(0, MAX_DESCRIPTION - 3)}...` : description,
		readOnly: annotations.readOnlyHint === true,
		destructive: annotations.readOnlyHint !== true && annotations.destructiveHint !== false,
		hasHints: typeof annotations.readOnlyHint === 'boolean' || typeof annotations.destructiveHint === 'boolean',
	};
}

/**
 * A short Streamable HTTP MCP session.
 * @param url - endpoint.
 * @param headers - request headers (credentials included).
 * @returns `{ call, close, serverInfo }` once initialized.
 */
async function httpSession(url, headers) {
	let sessionId = null;
	let nextId = 1;
	const post = async (body) => {
		const response = await fetch(url, {
			method: 'POST',
			redirect: 'error',
			headers: {
				...headers,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
				...(sessionId === null ? {} : { 'mcp-session-id': sessionId, 'mcp-protocol-version': PROTOCOL_VERSION }),
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
		});
		return response;
	};
	const call = async (method, params) => {
		const id = nextId++;
		const response = await post({ jsonrpc: '2.0', id, method, params });
		if (!response.ok) {
			const error = new Error(`HTTP ${response.status} ${response.statusText}`.trim());
			error.status = response.status;
			throw error;
		}
		const header = response.headers.get('mcp-session-id');
		if (header !== null && header !== '') sessionId = header;
		const message = await readRpc(response, id);
		if (message === null) throw new Error(`No answer to ${method}.`);
		if (isObject(message.error)) throw new Error(String(message.error.message ?? `${method} failed`));
		return message.result;
	};
	const init = await call('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO });
	try {
		await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
	} catch {
		// Servers answer 202 or ignore it; a failure shows on the next call.
	}
	const close = async () => {
		if (sessionId === null) return;
		try {
			await fetch(url, { method: 'DELETE', headers: { ...headers, 'mcp-session-id': sessionId }, signal: AbortSignal.timeout(5000) });
		} catch {
			// Closing the session is a courtesy.
		}
	};
	return { call, close, serverInfo: isObject(init?.serverInfo) ? init.serverInfo : {}, instructions: typeof init?.instructions === 'string' ? init.instructions : '' };
}

/**
 * A short stdio MCP session (newline-delimited JSON-RPC).
 * @param spec - `{ command, args, env, cwd }`.
 * @returns `{ call, close, serverInfo }` once initialized.
 */
async function stdioSession(spec) {
	const child = spawn(spec.command, spec.args ?? [], {
		cwd: spec.cwd || undefined,
		env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: process.env.LANG ?? 'C.UTF-8', ...(spec.env ?? {}) },
		stdio: ['pipe', 'pipe', 'ignore'],
	});
	const waiting = new Map();
	let buffer = '';
	let failure = null;
	const fail = (error) => {
		failure = error;
		for (const { reject } of waiting.values()) reject(error);
		waiting.clear();
	};
	child.on('error', fail);
	child.on('exit', (code) => fail(new Error(`The server process exited (${code ?? 'signal'}).`)));
	// A child that exits early closes its stdin; the write error is reported through `fail`.
	child.stdin.on('error', (error) => fail(failure ?? error));
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (chunk) => {
		buffer += chunk;
		let index;
		while ((index = buffer.indexOf('\n')) >= 0) {
			const line = buffer.slice(0, index).trim();
			buffer = buffer.slice(index + 1);
			if (line === '') continue;
			let message;
			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}
			const entry = isObject(message) ? waiting.get(message.id) : undefined;
			if (entry === undefined) continue;
			waiting.delete(message.id);
			if (isObject(message.error)) entry.reject(new Error(String(message.error.message ?? 'MCP error')));
			else entry.resolve(message.result);
		}
	});
	let nextId = 1;
	const send = (message) => {
		if (failure === null && child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
	};
	const call = (method, params) => new Promise((resolve, reject) => {
		if (failure !== null) {
			reject(failure);
			return;
		}
		const id = nextId++;
		waiting.set(id, { resolve, reject });
		send({ jsonrpc: '2.0', id, method, params });
	});
	const close = async () => {
		try {
			child.stdin.end();
		} catch {
			// Already closed.
		}
		child.kill('SIGTERM');
	};
	try {
		const init = await call('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO });
		send({ jsonrpc: '2.0', method: 'notifications/initialized' });
		return { call, close, serverInfo: isObject(init?.serverInfo) ? init.serverInfo : {}, instructions: '' };
	} catch (error) {
		await close();
		throw error;
	}
}

/**
 * Run `work` with a timeout that closes the session.
 * @param promise - work.
 * @param ms - budget.
 * @param label - what timed out.
 * @returns the work's result.
 */
async function withTimeout(promise, ms, label) {
	let timer;
	try {
		return await Promise.race([
			promise,
			new Promise((_, reject) => {
				timer = setTimeout(() => reject(new Error(`${label} took longer than ${Math.round(ms / 1000)} s.`)), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * List a server's tools with their annotations through a short session of our own.
 * @param spec - `{ transport, url, headers, command, args, env, cwd }`.
 * @returns `{ tools, serverInfo }`.
 */
export async function listTools(spec) {
	const session = spec.transport === 'stdio'
		? await withTimeout(stdioSession(spec), STDIO_TIMEOUT_MS, 'Starting the server')
		: await httpSession(spec.url, spec.headers ?? {});
	try {
		const tools = [];
		let cursor;
		for (let page = 0; page < MAX_PAGES && tools.length < MAX_TOOLS; page += 1) {
			const result = await withTimeout(session.call('tools/list', cursor === undefined ? {} : { cursor }), HTTP_TIMEOUT_MS, 'Listing tools');
			for (const tool of Array.isArray(result?.tools) ? result.tools : []) {
				const entry = toolEntry(tool);
				if (entry !== undefined) tools.push(entry);
			}
			cursor = typeof result?.nextCursor === 'string' && result.nextCursor !== '' ? result.nextCursor : undefined;
			if (cursor === undefined) break;
		}
		return { tools: tools.slice(0, MAX_TOOLS), serverInfo: session.serverInfo };
	} finally {
		await session.close();
	}
}

/**
 * One GET of a JSON metadata document.
 * @param url - absolute URL.
 * @returns the decoded object, or null.
 */
async function getJson(url) {
	try {
		const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
		if (!response.ok) return null;
		const body = await response.json();
		return isObject(body) ? body : null;
	} catch {
		return null;
	}
}

/**
 * Authorization server metadata, by RFC 8414 (path inserted after the
 * well-known prefix, then appended for older servers) and OpenID discovery.
 * @param issuer - issuer URL.
 * @returns the metadata and where it was found, or null.
 */
export async function authorizationServerMetadata(issuer) {
	let parsed;
	try {
		parsed = new URL(issuer);
	} catch {
		return null;
	}
	const path = parsed.pathname.replace(/\/$/, '');
	const candidates = [
		`${parsed.origin}/.well-known/oauth-authorization-server${path}`,
		`${parsed.origin}/.well-known/openid-configuration${path}`,
		`${parsed.origin}${path}/.well-known/oauth-authorization-server`,
		`${parsed.origin}${path}/.well-known/openid-configuration`,
	];
	for (const url of [...new Set(candidates)]) {
		const body = await getJson(url);
		if (body !== null && typeof body.authorization_endpoint === 'string' && typeof body.token_endpoint === 'string') return { url, body };
	}
	return null;
}

/**
 * Protected resource metadata URL from a 401 challenge, else the well-known
 * locations (path-aware first).
 * @param url - MCP endpoint.
 * @param challenge - WWW-Authenticate header value.
 * @returns candidate URLs in order.
 */
export function resourceMetadataCandidates(url, challenge) {
	const parsed = new URL(url);
	const quoted = /resource_metadata="([^"]+)"/i.exec(challenge ?? '');
	const bare = /resource_metadata=([^\s,]+)/i.exec(challenge ?? '');
	const fromChallenge = quoted?.[1] ?? bare?.[1];
	const path = parsed.pathname.replace(/\/$/, '');
	return [...new Set([
		...(fromChallenge === undefined ? [] : [fromChallenge]),
		`${parsed.origin}/.well-known/oauth-protected-resource${path}`,
		`${parsed.origin}/.well-known/oauth-protected-resource`,
	])];
}

/**
 * Work out what a server URL needs before the connector exists.
 * @param url - MCP endpoint.
 * @param headers - extra headers the person typed already (may be empty).
 * @returns `{ reachable, status, auth, serverInfo, oauth, error }`; `auth` is
 *   `none`, `oauth`, `key` (401/403 without OAuth metadata) or `unknown`.
 */
export async function detectServer(url, headers = {}) {
	let response;
	try {
		response = await fetch(url, {
			method: 'POST',
			redirect: 'follow',
			headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO } }),
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
		});
	} catch (error) {
		return { reachable: false, status: 0, auth: 'unknown', serverInfo: {}, oauth: null, error: `Could not reach ${url}: ${messageOf(error)}` };
	}
	if (response.ok) {
		const message = await readRpc(response, 1).catch(() => null);
		const serverInfo = isObject(message?.result?.serverInfo) ? message.result.serverInfo : {};
		return { reachable: true, status: response.status, auth: 'none', serverInfo, oauth: null, error: null };
	}
	await response.body?.cancel().catch(() => {});
	if (response.status !== 401 && response.status !== 403) {
		return { reachable: true, status: response.status, auth: 'unknown', serverInfo: {}, oauth: null, error: `The server answered HTTP ${response.status}.` };
	}
	const challenge = response.headers.get('www-authenticate') ?? '';
	for (const candidate of resourceMetadataCandidates(url, challenge)) {
		const metadata = await getJson(candidate);
		const issuers = Array.isArray(metadata?.authorization_servers) ? metadata.authorization_servers.filter((issuer) => typeof issuer === 'string') : [];
		if (issuers.length === 0) continue;
		const as = await authorizationServerMetadata(issuers[0]);
		const scopes = Array.isArray(metadata.scopes_supported) ? metadata.scopes_supported.filter((scope) => typeof scope === 'string') : [];
		return {
			reachable: true,
			status: response.status,
			auth: 'oauth',
			serverInfo: {},
			oauth: {
				issuer: issuers[0],
				dynamicRegistration: typeof as?.body.registration_endpoint === 'string',
				clientIdMetadata: as?.body.client_id_metadata_document_supported === true,
				scopes,
				found: as !== null,
			},
			error: as === null ? `The authorization server ${issuers[0]} publishes no metadata.` : null,
		};
	}
	return { reachable: true, status: response.status, auth: 'key', serverInfo: {}, oauth: null, error: null };
}
