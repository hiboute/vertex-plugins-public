/**
 * Standalone integration check for the mcp-connectors Host half.
 *
 * The Host registers its routes inside Connection's authentication fence, so a
 * plain curl needs the browser cookie. This check drives the same route
 * handlers through a stub context and a stub MCP bridge: the real registry file,
 * validation, supervisor, retry timer, and log-capture paths run for real, while
 * the bridge fork is replaced by a controllable fake that registers
 * `mcp__<serverName>__<tool>` schemas on the stub tool registry.
 *
 * Run with: node test.mjs
 */
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Isolated dsh home so the check never touches the live registry. */
const HOME = '/tmp/mc-home';
process.env.DSH_HOME = HOME;
await rm(HOME, { recursive: true, force: true });

const { apply } = await import('./index.js');

const LIST_PATH = '/api/mcp-connectors/connectors';
const UPDATE_PATH = '/api/mcp-connectors/connectors/update';
const DELETE_PATH = '/api/mcp-connectors/connectors/delete';
const TOGGLE_PATH = '/api/mcp-connectors/connectors/toggle';
const OAUTH_START_PATH = '/api/mcp-connectors/oauth/start';
const OAUTH_DISCONNECT_PATH = '/api/mcp-connectors/oauth/disconnect';
const OAUTH_CALLBACK_PATH = '/__mcp-connectors/oauth/callback';
const REGISTRY = join(HOME, 'mcp-connectors', 'connectors.json');
const OAUTH_STORE = join(HOME, 'mcp-connectors', 'oauth.json');
const JSON_HEADERS = { 'content-type': 'application/json' };

const routes = new Map();
const webRoutes = new Map();
const effects = [];
const exporters = new Set();
const toolSchemas = [];
const pluginCalls = [];
/** Per-server bridge script: `{ failures, failWith, tools }`. */
const behavior = new Map();
/** How often the stub bridge was asked to start one server. */
const attempts = new Map();

/** The stub bridge module handed to `apply` through the test seam. */
const stubBridge = {
	name: 'mcp-client-stub',
	inject: ['tools'],
	apply: () => {},
};

/** `webserver/authorize` listeners the plugin registered, with their prepend flag. */
const authorizeListeners = [];

const ctx = {
	on: (name, listener, prepend) => {
		if (name !== 'webserver/authorize') return () => true;
		const entry = { listener, prepend };
		authorizeListeners.push(entry);
		return () => authorizeListeners.splice(authorizeListeners.indexOf(entry), 1);
	},
	effect: (body, label) => {
		const disposer = body();
		effects.push({ label, disposer });
		return disposer;
	},
	connection: {
		fetch: {
			register: (route) => {
				routes.set(route.path, route);
				const dispose = () => routes.delete(route.path);
				effects.push({ label: `route ${route.path}`, disposer: dispose });
				return dispose;
			},
		},
	},
	webServer: {
		register: (route) => {
			webRoutes.set(route.path, route);
			const dispose = () => webRoutes.delete(route.path);
			effects.push({ label: `web ${route.path}`, disposer: dispose });
			return dispose;
		},
	},
	// dsh 0.2.3-alpha.2 and later: getAll() lists the root's definitions (github.test.mjs keeps schemas()).
	tools: {
		getAll: () => toolSchemas.map((schema) => ({ ...schema, execute: async () => ({ content: [] }) })),
	},
	logger: {
		warn: () => {},
		error: () => {},
		info: () => {},
		exporter: (exporter) => {
			exporters.add(exporter);
			return () => exporters.delete(exporter);
		},
	},
	plugin: (moduleNamespace, config) => {
		if (moduleNamespace !== stubBridge) throw new Error('unexpected bridge module');
		const call = { config, disposed: false, ready: false, failed: false };
		pluginCalls.push(call);
		const name = config.serverName;
		const attempt = (attempts.get(name) ?? 0) + 1;
		attempts.set(name, attempt);
		const script = behavior.get(name) ?? { tools: ['echo'], failures: 0 };
		const outcome = new Promise((resolve, reject) => {
			setTimeout(() => {
				if (call.disposed) {
					resolve();
					return;
				}
				if (attempt <= (script.failures ?? 0)) {
					call.failed = true;
					// failHttp mimics the shipped bridge: a generic startup error whose
					// cause is the MCP SDK's SdkHttpError carrying the HTTP answer.
					reject(script.failHttp === undefined
						? new Error(`${script.failWith ?? 'connection failed'} (attempt ${attempt})`)
						: new Error(`mcp-client(${name}): initial connection or tool synchronization failed`, {
							cause: Object.assign(new Error(`Error POSTing to endpoint: ${script.failHttp.text}`), { name: 'SdkHttpError', code: 'CLIENT_HTTP_NOT_IMPLEMENTED', data: script.failHttp }),
						}));
					return;
				}
				for (const tool of script.tools ?? ['echo']) {
					toolSchemas.push({
						name: `mcp__${name}__${tool}`,
						description: `${tool} tool from ${name}`,
						parameters: { type: 'object', properties: {} },
					});
				}
				call.ready = true;
				resolve();
			}, 10);
		});
		const wrapped = {
			uid: pluginCalls.length,
			then: (onFulfilled, onRejected) => outcome.then(() => undefined).then(onFulfilled, onRejected),
			dispose: async () => {
				if (call.disposed) return;
				call.disposed = true;
				for (let index = toolSchemas.length - 1; index >= 0; index -= 1) {
					if (toolSchemas[index].name.startsWith(`mcp__${name}__`)) toolSchemas.splice(index, 1);
				}
			},
		};
		call.wrapped = wrapped;
		return wrapped;
	},
};

await apply(ctx, { mcpClient: stubBridge, retryInitialMs: 20, retryMaxMs: 40, rateLimitRetryMs: 600000, stderrLog: false });

let passed = 0;
let failed = 0;

/**
 * Print one check result.
 * @param name - check name.
 * @param ok - whether the check passed.
 * @param detail - optional evidence.
 */
function report(name, ok, detail) {
	if (ok) passed += 1;
	else failed += 1;
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `, ${detail}`}`);
}

/**
 * Drive one registered route.
 * @param path - path with optional query string.
 * @param init - optional Request init.
 * @returns the status and decoded body.
 */
async function hit(path, init) {
	const url = new URL(`http://127.0.0.1:3080${path}`);
	const route = routes.get(url.pathname);
	if (route === undefined) throw new Error(`route ${url.pathname} not registered; have ${[...routes.keys()]}`);
	const response = await route.fetch(new Request(url.toString(), init));
	let body = null;
	try {
		body = await response.json();
	} catch {
		// Error responses may not be JSON in a broken build.
	}
	return { status: response.status, body };
}

/**
 * @param list - connectors from a list response.
 * @param name - server name.
 * @returns the matching connector or undefined.
 */
function findConnector(list, name) {
	return (list ?? []).find((connector) => connector.name === name);
}

/**
 * Poll until a predicate returns a truthy value.
 * @param predicate - async probe.
 * @param timeoutMs - budget.
 * @returns the truthy value.
 */
async function waitFor(predicate, timeoutMs = 4000) {
	const start = Date.now();
	for (;;) {
		const value = await predicate();
		if (value) return value;
		if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for connector state');
		await new Promise((settle) => setTimeout(settle, 15));
	}
}

/**
 * Emit one structured log message through the registered exporters.
 * @param type - error, warn, or info.
 * @param text - message text.
 */
function emitLog(type, text) {
	for (const exporter of exporters) {
		exporter.export({ sn: 1, ts: Date.now(), type, level: type === 'error' ? 0 : type === 'warn' ? 2 : 1, name: 'mcp-client', args: [text] });
	}
}

/**
 * @param path - file to stat.
 * @returns the permission bits.
 */
async function modeOf(path) {
	return (await stat(path)).mode & 0o777;
}

// 1. routes and empty registry
const routePaths = [...routes.keys()].sort();
report(
	'fetch routes registered',
	routePaths.join(',') === [LIST_PATH, UPDATE_PATH, DELETE_PATH, TOGGLE_PATH, OAUTH_START_PATH, OAUTH_DISCONNECT_PATH,
		'/api/mcp-connectors/detect', '/api/mcp-connectors/connectors/refresh', '/api/mcp-connectors/connectors/policy',
		'/api/mcp-connectors/marketplace', '/api/mcp-connectors/marketplace/delete', '/api/mcp-connectors/registry'].sort().join(','),
	routePaths.join(', '),
);
const listMethods = routes.get(LIST_PATH)?.methods ?? [];
report('list route owns GET and POST', listMethods.includes('GET') && listMethods.includes('POST'), listMethods.join(','));
const empty = await hit(LIST_PATH);
report('empty registry lists no connectors', empty.status === 200 && Array.isArray(empty.body?.connectors) && empty.body.connectors.length === 0, JSON.stringify(empty.body));
report('list response advertises mask', typeof empty.body?.mask === 'string' && empty.body.mask !== '', empty.body?.mask);
const mask = empty.body?.mask ?? '••••••••';

// 2. create a stdio connector with secrets
const created = await hit(LIST_PATH, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({
		name: 'alpha',
		transport: 'stdio',
		command: 'npx',
		args: ['-y', '@modelcontextprotocol/server-github'],
		env: { TOKEN: 's3cret', EMPTY: '' },
		cwd: '/tmp',
		toolCallTimeoutMs: 45000,
		enabled: true,
	}),
});
report('create accepts a stdio connector', created.status === 201 && created.body?.connector?.name === 'alpha', JSON.stringify(created.body));
report('create masks env values in the response', created.body?.connector?.env?.TOKEN === mask && created.body?.connector?.env?.EMPTY === mask, JSON.stringify(created.body?.connector?.env));
report('create response never carries the secret', !JSON.stringify(created.body).includes('s3cret'));
report('create persists the real secret on the Host', (await readFile(REGISTRY, 'utf8')).includes('s3cret'));
report('registry file is 0600', (await modeOf(REGISTRY)) === 0o600, (await modeOf(REGISTRY)).toString(8));
report('registry directory is 0700', (await modeOf(join(HOME, 'mcp-connectors'))) === 0o700, (await modeOf(join(HOME, 'mcp-connectors'))).toString(8));

const alphaReady = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'alpha');
	return connector?.status?.state === 'ready' ? connector : null;
});
report('stdio connector reaches ready', alphaReady.status.state === 'ready', JSON.stringify(alphaReady.status));
report('stdio connector exposes its discovered tools', alphaReady.status.tools.some((tool) => tool.name === 'mcp__alpha__echo'), JSON.stringify(alphaReady.status.tools));
report('tool registry sees the bridge tool', toolSchemas.some((schema) => schema.name === 'mcp__alpha__echo'));
const alphaConfig = pluginCalls.at(-1)?.config;
report('bridge receives stdio config', alphaConfig?.transport === 'stdio' && alphaConfig?.command === 'npx' && alphaConfig?.env?.TOKEN === 's3cret' && alphaConfig?.failOnStartupError === true, JSON.stringify(alphaConfig));

// 3. validation
const duplicate = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'alpha', transport: 'stdio', command: 'npx' }) });
report('duplicate name refused, naming the connector that holds it', duplicate.status === 409 && /already used by the connector "/.test(duplicate.body?.error ?? ''), duplicate.body?.error);
const badName = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'bad name!', transport: 'stdio', command: 'x' }) });
report('invalid name refused', badName.status === 400 && /name must be/.test(badName.body?.error ?? ''), badName.body?.error);
const noCommand = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'nocmd', transport: 'stdio', command: '   ' }) });
report('stdio without command refused', noCommand.status === 400 && /command is required/.test(noCommand.body?.error ?? ''), noCommand.body?.error);
const badUrl = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'badurl', transport: 'streamable-http', url: 'ftp://example.com/mcp' }) });
report('non-http url refused', badUrl.status === 400 && /http/.test(badUrl.body?.error ?? ''), badUrl.body?.error);
const badEnv = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'badenv', transport: 'stdio', command: 'x', env: { '1BAD': 'v' } }) });
report('invalid env key refused', badEnv.status === 400 && /env key/.test(badEnv.body?.error ?? ''), badEnv.body?.error);
const badArgs = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'badargs', transport: 'stdio', command: 'x', args: 'nope' }) });
report('non-array args refused', badArgs.status === 400 && /args must be/.test(badArgs.body?.error ?? ''), badArgs.body?.error);
const badTimeout = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'badtimeout', transport: 'stdio', command: 'x', toolCallTimeoutMs: 999 }) });
report('out-of-range timeout refused', badTimeout.status === 400 && /Timeout/.test(badTimeout.body?.error ?? ''), badTimeout.body?.error);
const badTransport = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'badtransport', transport: 'sse' }) });
report('unknown transport refused', badTransport.status === 400 && /transport must be/.test(badTransport.body?.error ?? ''), badTransport.body?.error);

// 4. update keeps masked secrets and replaces changed ones
const alphaId = alphaReady.id;
const keepSecrets = await hit(`${UPDATE_PATH}?id=${encodeURIComponent(alphaId)}`, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({
		name: 'alpha',
		transport: 'stdio',
		command: 'npx',
		args: ['-y', '@modelcontextprotocol/server-github'],
		env: { TOKEN: mask, EMPTY: mask },
		cwd: '/tmp',
		toolCallTimeoutMs: 30000,
		enabled: true,
	}),
});
report('update accepts masked secret values', keepSecrets.status === 200 && keepSecrets.body?.connector?.env?.TOKEN === mask, JSON.stringify(keepSecrets.body?.connector?.env));
const keptRegistry = await readFile(REGISTRY, 'utf8');
report('masked update preserves the stored secret', keptRegistry.includes('s3cret'));
const readyAfterRestart = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'alpha');
	return connector?.status?.state === 'ready' ? connector : null;
});
report('changed timeout restarts the connector', readyAfterRestart.toolCallTimeoutMs === 30000 && readyAfterRestart.status.state === 'ready', JSON.stringify(readyAfterRestart.status));

const replaceSecret = await hit(`${UPDATE_PATH}?id=${encodeURIComponent(alphaId)}`, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({ env: { TOKEN: 'new-secret' }, toolCallTimeoutMs: 30000 }),
});
report('update replaces a secret value', replaceSecret.status === 200 && replaceSecret.body?.connector?.env?.TOKEN === mask, JSON.stringify(replaceSecret.body?.connector?.env));
const replacedRegistry = await readFile(REGISTRY, 'utf8');
report('replaced secret is stored and the old one removed', replacedRegistry.includes('new-secret') && !replacedRegistry.includes('s3cret'));
report('update response never carries the new secret', !JSON.stringify(replaceSecret.body).includes('new-secret'));

// 5. streamable HTTP connector
const beta = await hit(LIST_PATH, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({
		name: 'beta',
		transport: 'streamable-http',
		url: 'https://mcp.example.com/mcp',
		headers: { Authorization: 'Bearer abc' },
		enabled: true,
	}),
});
report('create accepts a streamable-http connector', beta.status === 201 && beta.body?.connector?.transport === 'streamable-http', JSON.stringify(beta.body));
report('http header is masked', beta.body?.connector?.headers?.Authorization === mask, JSON.stringify(beta.body?.connector?.headers));
report('http response never carries the header secret', !JSON.stringify(beta.body).includes('Bearer abc'));
const betaReady = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'beta');
	return connector?.status?.state === 'ready' ? connector : null;
});
const betaConfig = pluginCalls.at(-1)?.config;
report('bridge receives http config', betaConfig?.transport === 'streamable-http' && betaConfig?.url === 'https://mcp.example.com/mcp' && betaConfig?.headers?.Authorization === 'Bearer abc', JSON.stringify(betaConfig));
report('http connector exposes tools', betaReady.status.tools.some((tool) => tool.name === 'mcp__beta__echo'), JSON.stringify(betaReady.status.tools));

// 6. toggle stops and starts the bridge
const disabled = await hit(`${TOGGLE_PATH}?id=${encodeURIComponent(alphaId)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled: false }) });
report('disable answers with disabled state', disabled.status === 200 && disabled.body?.connector?.status?.state === 'disabled', JSON.stringify(disabled.body?.connector?.status));
const disabledFiber = pluginCalls.filter((call) => call.config.serverName === 'alpha').at(-1);
report('disable disposes the bridge fiber', disabledFiber?.disposed === true);
report('disable removes the server tools', !toolSchemas.some((schema) => schema.name.startsWith('mcp__alpha__')));
const enabled = await hit(`${TOGGLE_PATH}?id=${encodeURIComponent(alphaId)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled: true }) });
report('enable answers with a non-disabled state', enabled.status === 200 && enabled.body?.connector?.status?.state !== 'disabled', JSON.stringify(enabled.body?.connector?.status));
const reenabled = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'alpha');
	return connector?.status?.state === 'ready' ? connector : null;
});
report('enable restarts the connector with its tools', reenabled.status.tools.some((tool) => tool.name === 'mcp__alpha__echo'), JSON.stringify(reenabled.status.tools));
const badToggle = await hit(`${TOGGLE_PATH}?id=${encodeURIComponent(alphaId)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled: 'yes' }) });
report('toggle rejects a non-boolean enabled', badToggle.status === 400, badToggle.body?.error);

// 7. bridge log capture surfaces errors and recovery
emitLog('warn', 'mcp-client(alpha): connection attempt failed: boom');
const errored = await hit(LIST_PATH);
const erroredAlpha = findConnector(errored.body?.connectors, 'alpha');
report('captured bridge warning becomes error state', erroredAlpha?.status?.state === 'error' && /boom/.test(erroredAlpha?.status?.error ?? ''), JSON.stringify(erroredAlpha?.status));
emitLog('info', 'mcp-client(alpha): reconnected and re-synced');
const recovered = await hit(LIST_PATH);
const recoveredAlpha = findConnector(recovered.body?.connectors, 'alpha');
report('recovery clears the error state', recoveredAlpha?.status?.state === 'ready' && recoveredAlpha?.status?.error === null, JSON.stringify(recoveredAlpha?.status));
emitLog('error', 'mcp-client(beta): giving up after 10 consecutive failed reconnect attempts');
const gaveUp = await hit(LIST_PATH);
const gaveUpBeta = findConnector(gaveUp.body?.connectors, 'beta');
report('giving-up error is captured for the right server', /giving up/.test(gaveUpBeta?.status?.error ?? ''), gaveUpBeta?.status?.error);
const betaRetry = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'beta');
	return connector?.status?.state === 'ready' ? connector : null;
});
report('giving-up schedules a fresh activation', betaRetry.status.state === 'ready', JSON.stringify(betaRetry.status));

// 8. failed activation retries with backoff, then recovers
behavior.set('flaky', { failures: 1, failWith: 'handshake failed', tools: ['ping'] });
const flaky = await hit(LIST_PATH, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({ name: 'flaky', transport: 'stdio', command: 'flaky-server' }),
});
report('flaky connector is accepted', flaky.status === 201);
const flakyFailed = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'flaky');
	return connector?.status?.state === 'error' ? connector : null;
});
report('failed activation reports the bridge error', /handshake failed/.test(flakyFailed.status.error ?? ''), flakyFailed.status.error);
report('failed activation is marked retrying', flakyFailed.status.retrying === true && flakyFailed.status.attempts >= 1, JSON.stringify(flakyFailed.status));
const flakyRecovered = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'flaky');
	return connector?.status?.state === 'ready' ? connector : null;
});
report('retry recovers the flaky connector', flakyRecovered.status.tools.some((tool) => tool.name === 'mcp__flaky__ping'), JSON.stringify(flakyRecovered.status));
report('retry cleared the error and attempt count', flakyRecovered.status.error === null && flakyRecovered.status.attempts === 0, JSON.stringify(flakyRecovered.status));

// 9. a connector that never connects keeps retrying until disabled
behavior.set('broken', { failures: Number.POSITIVE_INFINITY, failWith: 'unreachable' });
const broken = await hit(LIST_PATH, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({ name: 'broken', transport: 'stdio', command: 'broken-server' }),
});
report('broken connector is accepted', broken.status === 201);
const brokenErrored = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'broken');
	return connector?.status?.state === 'error' && connector.status.attempts >= 2 ? connector : null;
});
report('broken connector keeps retrying', brokenErrored.status.retrying === true, JSON.stringify(brokenErrored.status));
const brokenDisabled = await hit(`${TOGGLE_PATH}?id=${encodeURIComponent(brokenErrored.id)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled: false }) });
report('disabling a broken connector stops retries', brokenDisabled.status === 200 && brokenDisabled.body?.connector?.status?.state === 'disabled', JSON.stringify(brokenDisabled.body?.connector?.status));

// 9b. an HTTP answer in the bridge's cause chain is shown and shapes retries
behavior.set('limited', {
	failures: Number.POSITIVE_INFINITY,
	failHttp: { status: 429, statusText: 'Too Many Requests', text: '<html><body>Error 1027 This website has been temporarily rate limited</body></html>' },
});
const limited = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'limited', transport: 'streamable-http', url: 'https://limited.example.workers.dev/mcp' }) });
report('rate-limited connector is accepted', limited.status === 201);
const limitedErrored = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'limited');
	return connector?.status?.state === 'error' ? connector : null;
});
report('a 429 surfaces the HTTP status and the Cloudflare quota hint', /HTTP 429 Too Many Requests/.test(limitedErrored.status.error ?? '') && /error 1027/.test(limitedErrored.status.error ?? '') && /initial connection/.test(limitedErrored.status.error ?? ''), limitedErrored.status.error);
report('the HTML error page is not dumped into the status', !/<html>/.test(limitedErrored.status.error ?? ''), limitedErrored.status.error);
const nextRetryMs = Date.parse(limitedErrored.status.nextRetryAt ?? '') - Date.now();
report('a 429 waits for the rate-limit floor before retrying', limitedErrored.status.retrying === true && nextRetryMs > 500000 && attempts.get('limited') === 1, JSON.stringify(limitedErrored.status));
await hit(`${TOGGLE_PATH}?id=${encodeURIComponent(limitedErrored.id)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled: false }) });

behavior.set('rejected', {
	failures: Number.POSITIVE_INFINITY,
	failHttp: { status: 401, statusText: 'Unauthorized', text: '{"jsonrpc":"2.0","error":{"code":-32001,"message":"Unauthorized"},"id":null}' },
});
const rejected = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'rejected', transport: 'streamable-http', url: 'https://rejected.example.com/mcp', headers: { Authorization: 'Bearer stale' } }) });
report('rejected connector is accepted', rejected.status === 201);
const rejectedErrored = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'rejected');
	return connector?.status?.state === 'error' ? connector : null;
});
await new Promise((resolve) => setTimeout(resolve, 200));
const rejectedLater = findConnector((await hit(LIST_PATH)).body?.connectors, 'rejected');
report('a 401 says the credentials were rejected', /HTTP 401/.test(rejectedErrored.status.error ?? '') && /rejected the configured credentials/.test(rejectedErrored.status.error ?? ''), rejectedErrored.status.error);
report('a 401 does not retry', rejectedLater.status.retrying === false && attempts.get('rejected') === 1, JSON.stringify(rejectedLater.status));
await hit(`${DELETE_PATH}?id=${encodeURIComponent(rejectedErrored.id)}`, { method: 'POST' });
await hit(`${DELETE_PATH}?id=${encodeURIComponent(limitedErrored.id)}`, { method: 'POST' });

// 10. unknown ids and bad requests
const unknownUpdate = await hit(`${UPDATE_PATH}?id=nope`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'x' }) });
report('update of an unknown id answers 404', unknownUpdate.status === 404, unknownUpdate.body?.error);
const unknownToggle = await hit(`${TOGGLE_PATH}?id=nope`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled: true }) });
report('toggle of an unknown id answers 404', unknownToggle.status === 404, unknownToggle.body?.error);
const unknownDelete = await hit(`${DELETE_PATH}?id=nope`, { method: 'POST' });
report('delete of an unknown id answers 404', unknownDelete.status === 404, unknownDelete.body?.error);
const missingId = await hit(UPDATE_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'x' }) });
report('missing id answers 400', missingId.status === 400, missingId.body?.error);
const badJson = await hit(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: '{not json' });
report('invalid JSON answers 400', badJson.status === 400, badJson.body?.error);

// 11. no response ever leaks a stored secret
const everything = JSON.stringify([
	(await hit(LIST_PATH)).body,
	created.body,
	keepSecrets.body,
	replaceSecret.body,
	beta.body,
	disabled.body,
	enabled.body,
	errored.body,
	recovered.body,
]);
report('no response contains a stored secret', !everything.includes('s3cret') && !everything.includes('new-secret') && !everything.includes('Bearer abc'));

// 12. delete removes the connector, its fiber, and its tools
const flakyId = flakyRecovered.id;
const deleted = await hit(`${DELETE_PATH}?id=${encodeURIComponent(flakyId)}`, { method: 'POST' });
report('delete answers deleted', deleted.status === 200 && deleted.body?.deleted === true, JSON.stringify(deleted.body));
const afterDelete = await hit(LIST_PATH);
report('deleted connector disappears from the list', findConnector(afterDelete.body?.connectors, 'flaky') === undefined);
report('deleted connector tools are gone', !toolSchemas.some((schema) => schema.name.startsWith('mcp__flaky__')));
const flakyFiber = pluginCalls.filter((call) => call.config.serverName === 'flaky').at(-1);
report('deleted connector fiber is disposed', flakyFiber?.disposed === true);

// 12b. OAuth: discovery, dynamic registration, PKCE, callback exchange, refresh,
// and disconnect. The Host's authorization-server traffic is stubbed.
const originalHostFetch = globalThis.fetch;
const oauthCalls = [];
const oauthJson = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init) => {
	const url = String(input);
	oauthCalls.push({ url, init });
	if (url === 'https://mcp.example.test/mcp') {
		return new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"' } });
	}
	if (url === 'https://mcp.example.test/.well-known/oauth-protected-resource/mcp') {
		return oauthJson({ resource: 'https://mcp.example.test/mcp', authorization_servers: ['https://auth.example.test/'], scopes_supported: ['mcp.read', 'offline_access'] });
	}
	if (url === 'https://auth.example.test/.well-known/oauth-authorization-server') {
		return oauthJson({
			issuer: 'https://auth.example.test/',
			authorization_endpoint: 'https://auth.example.test/authorize',
			token_endpoint: 'https://auth.example.test/token',
			registration_endpoint: 'https://auth.example.test/register',
		});
	}
	if (url === 'https://auth.example.test/register') {
		const payload = JSON.parse(init.body);
		return oauthJson({ client_id: 'client-1', token_endpoint_auth_method: 'none', redirect_uris: payload.redirect_uris });
	}
	if (url === 'https://auth.example.test/token') {
		const params = new URLSearchParams(init.body);
		if (params.get('grant_type') === 'authorization_code' && params.get('code') === 'code-long') {
			// A server that issues a 365-day token and no refresh token.
			return oauthJson({ access_token: 'access-long', token_type: 'Bearer', expires_in: 365 * 24 * 3600 });
		}
		if (params.get('grant_type') === 'authorization_code') {
			return oauthJson({ access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'Bearer', expires_in: 2, scope: 'mcp.read' });
		}
		if (params.get('grant_type') === 'refresh_token') {
			return oauthJson({ access_token: 'access-2', refresh_token: 'refresh-2', token_type: 'Bearer', expires_in: 3600, scope: 'mcp.read' });
		}
		return oauthJson({ error: 'unsupported_grant_type' }, 400);
	}
	return new Response('not found', { status: 404 });
};

const oauthCreated = await hit(LIST_PATH, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({
		name: 'oauthconn',
		transport: 'streamable-http',
		url: 'https://mcp.example.test/mcp',
		auth: 'oauth',
		oauthScopes: ['mcp.read'],
		enabled: true,
	}),
});
report('create accepts an OAuth connector', oauthCreated.status === 201 && oauthCreated.body?.connector?.auth === 'oauth', JSON.stringify(oauthCreated.body?.connector?.auth));
const oauthId = oauthCreated.body?.connector?.id;
const oauthPending = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'oauthconn');
	return connector?.status?.state === 'error' ? connector : null;
});
report('an OAuth connector without tokens reports authorization required', /Sign-in required/.test(oauthPending.status.error ?? '') && oauthPending.status.auth === 'required', `${oauthPending.status.error} / ${oauthPending.status.auth}`);
report('an unauthorized OAuth connector does not retry', oauthPending.status.retrying === false, JSON.stringify(oauthPending.status));

const started = await hit(`${OAUTH_START_PATH}?id=${encodeURIComponent(oauthId)}`, {
	method: 'POST',
	headers: JSON_HEADERS,
	body: JSON.stringify({ origin: 'https://harness.example.test', returnTo: '/plugins?tab=connectors#x' }),
});
report('oauth start returns an authorization URL', started.status === 200 && typeof started.body?.authorizationUrl === 'string', JSON.stringify(started.body));
const authorizationUrl = new URL(started.body?.authorizationUrl ?? 'https://invalid.example.test');
report(
	'authorization URL carries PKCE, state, redirect and resource',
	authorizationUrl.searchParams.get('code_challenge_method') === 'S256'
		&& (authorizationUrl.searchParams.get('code_challenge') ?? '').length > 20
		&& (authorizationUrl.searchParams.get('state') ?? '').length > 10
		&& authorizationUrl.searchParams.get('redirect_uri') === 'https://harness.example.test/__mcp-connectors/oauth/callback'
		&& authorizationUrl.searchParams.get('resource') === 'https://mcp.example.test/mcp'
		&& authorizationUrl.searchParams.get('scope') === 'mcp.read',
	authorizationUrl.toString(),
);
report('oauth start registers a dynamic client', oauthCalls.some((call) => call.url === 'https://auth.example.test/register'));
const registeredPayload = JSON.parse(oauthCalls.find((call) => call.url === 'https://auth.example.test/register')?.init?.body ?? '{}');
report('client registration asks for a public client', registeredPayload.token_endpoint_auth_method === 'none' && registeredPayload.redirect_uris?.[0] === 'https://harness.example.test/__mcp-connectors/oauth/callback', JSON.stringify(registeredPayload));
report('oauth callback route is registered on the raw web server', webRoutes.has(OAUTH_CALLBACK_PATH));
report('oauth callback route needs no sign-in (the cookie is not sent cross-site)', webRoutes.get(OAUTH_CALLBACK_PATH)?.auth === 'anonymous');

const callbackState = authorizationUrl.searchParams.get('state') ?? '';
const callbackRoute = webRoutes.get(OAUTH_CALLBACK_PATH);
const callbackUrl = `${OAUTH_CALLBACK_PATH}?code=code-1&state=${encodeURIComponent(callbackState)}&iss=https%3A%2F%2Fauth.example.test`;

// The provider's redirect is a cross-site navigation, which dsh's Connection refuses with 403
// unless the plugin's prepended webserver/authorize listener admits it.
const hopListener = authorizeListeners.find((entry) => entry.prepend === true)?.listener;
report('the callback hop listener is registered first on webserver/authorize', typeof hopListener === 'function', JSON.stringify(authorizeListeners.map((entry) => entry.prepend)));
const authRequest = (over) => ({ headers: { 'sec-fetch-site': 'cross-site' }, method: 'GET', url: new URL(`https://harness.example.test${callbackUrl}`), transport: 'http', ...over });
report('the cross-site redirect to the callback is admitted', hopListener?.(authRequest({}), 'anonymous')?.kind === 'allow');
report('the cross-site redirect is admitted with Fetch Headers too', hopListener?.(authRequest({ headers: new Headers({ 'sec-fetch-site': 'cross-site' }) }), 'anonymous')?.kind === 'allow');
report('a same-origin callback request is left to Connection', hopListener?.(authRequest({ headers: { 'sec-fetch-site': 'same-origin' } }), 'anonymous') === undefined);
report('a cross-site POST to the callback is left to Connection', hopListener?.(authRequest({ method: 'POST' }), 'anonymous') === undefined);
report('a cross-site WebSocket to the callback is left to Connection', hopListener?.(authRequest({ transport: 'upgrade' }), 'anonymous') === undefined);
report('a cross-site request to another path is left to Connection', hopListener?.(authRequest({ url: new URL('https://harness.example.test/api/mcp-connectors/connectors') }), 'anonymous') === undefined);
report('a cross-site request to a signed-in route is left to Connection', hopListener?.(authRequest({}), 'required') === undefined);

const hopResult = { status: null, body: '', headers: {} };
await callbackRoute.handler(
	{ url: callbackUrl, headers: { 'sec-fetch-site': 'cross-site' } },
	{ writeHead: (status, headers) => { hopResult.status = status; hopResult.headers = headers; }, end: (body) => { hopResult.body = body; } },
);
report('the cross-site hop answers a page that reloads the same address', hopResult.status === 200 && hopResult.body.includes(`location.replace(${JSON.stringify(callbackUrl)})`), hopResult.body);
report('the cross-site hop sends no referrer', hopResult.headers['referrer-policy'] === 'no-referrer');
report('the cross-site hop does not use the code', !oauthCalls.some((call) => call.url === 'https://auth.example.test/token'));

const callbackResult = { status: null, body: '' };
await callbackRoute.handler(
	{ url: callbackUrl, headers: { 'sec-fetch-site': 'same-origin' } },
	{ writeHead: (status) => { callbackResult.status = status; }, end: (body) => { callbackResult.body = body; } },
);
report('oauth callback answers the browser', callbackResult.status === 200 && callbackResult.body.includes('authorized'), `${callbackResult.status} ${callbackResult.body.slice(0, 120)}`);
report('the callback page goes back to the page that started the sign-in', callbackResult.body.includes('location.replace("/plugins?tab=connectors#x")') && callbackResult.body.includes('href="/plugins?tab=connectors#x"'), callbackResult.body.slice(-400));
const replayResult = { status: null, body: '' };
await callbackRoute.handler(
	{ url: callbackUrl, headers: {} },
	{ writeHead: (status) => { replayResult.status = status; }, end: (body) => { replayResult.body = body; } },
);
report('a used state is refused and the error page stays open', replayResult.status === 400 && !replayResult.body.includes('window.close'), `${replayResult.status} ${replayResult.body.slice(-200)}`);
const oauthReady = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'oauthconn');
	return connector?.status?.state === 'ready' ? connector : null;
});
report('an authorized connector reaches ready', oauthReady.status.state === 'ready', JSON.stringify(oauthReady.status));
report('the list reports the OAuth token as connected', oauthReady.oauth?.connected === true && typeof oauthReady.oauth?.expiresAt === 'string', JSON.stringify(oauthReady.oauth));
const oauthBridge = pluginCalls.filter((call) => call.config.serverName === 'oauthconn');
report('the bridge receives a bearer token', oauthBridge.some((call) => /^Bearer access-/.test(call.config?.headers?.Authorization ?? '')), JSON.stringify(oauthBridge.map((call) => call.config?.headers)));
report('the list never carries the access token', !JSON.stringify(oauthReady).includes('access-'));
report('oauth.json is 0600', (await modeOf(OAUTH_STORE)) === 0o600, (await modeOf(OAUTH_STORE)).toString(8));
report('oauth.json stores the token', (await readFile(OAUTH_STORE, 'utf8')).includes('access-'));

const refreshed = await waitFor(async () => {
	const calls = pluginCalls.filter((call) => call.config.serverName === 'oauthconn');
	const latest = calls.at(-1);
	return latest?.config?.headers?.Authorization === 'Bearer access-2' ? latest : null;
});
report('a short-lived token is refreshed before activation', refreshed?.config?.headers?.Authorization === 'Bearer access-2', JSON.stringify(refreshed?.config?.headers));

const disconnected = await hit(`${OAUTH_DISCONNECT_PATH}?id=${encodeURIComponent(oauthId)}`, { method: 'POST' });
report('disconnect answers with the connector', disconnected.status === 200 && disconnected.body?.connector?.oauth?.connected === false, JSON.stringify(disconnected.body?.connector?.oauth));
const oauthAfterDisconnect = await waitFor(async () => {
	const list = await hit(LIST_PATH);
	const connector = findConnector(list.body?.connectors, 'oauthconn');
	return connector?.status?.state === 'error' ? connector : null;
});
report('disconnect returns the connector to authorization required', /Sign-in required/.test(oauthAfterDisconnect.status.error ?? ''), oauthAfterDisconnect.status.error);

// A token valid for a year, with no refresh token, must not restart the
// connector: setTimeout treats a delay above 2^31-1 ms as 1 ms, which once
// reconnected such a connector several times a second.
const longStart = await hit(`${OAUTH_START_PATH}?id=${encodeURIComponent(oauthId)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ origin: 'https://harness.example.test' }) });
const longState = new URL(longStart.body?.authorizationUrl ?? 'https://x.test').searchParams.get('state') ?? '';
const startsBeforeLong = pluginCalls.filter((call) => call.config.serverName === 'oauthconn').length;
await webRoutes.get(OAUTH_CALLBACK_PATH).handler(
	{ url: `${OAUTH_CALLBACK_PATH}?code=code-long&state=${encodeURIComponent(longState)}` },
	{ writeHead: () => {}, end: () => {} },
);
const longReady = await waitFor(async () => {
	const connector = findConnector((await hit(LIST_PATH)).body?.connectors, 'oauthconn');
	return connector?.status?.state === 'ready' ? connector : null;
});
await new Promise((resolve) => setTimeout(resolve, 1500));
const longStarts = pluginCalls.filter((call) => call.config.serverName === 'oauthconn').slice(startsBeforeLong);
report('a year-long token without refresh token reaches ready', longReady?.status?.state === 'ready' && longStarts[0]?.config?.headers?.Authorization === 'Bearer access-long', JSON.stringify(longReady?.status));
report('a year-long token does not trigger a reconnect loop', longStarts.length === 1, `${longStarts.length} bridge starts in 1.5 s`);

const oauthDeleted = await hit(`${DELETE_PATH}?id=${encodeURIComponent(oauthId)}`, { method: 'POST' });
report('delete answers deleted for the OAuth connector', oauthDeleted.status === 200 && oauthDeleted.body?.deleted === true);
const oauthStoreAfterDelete = JSON.parse(await readFile(OAUTH_STORE, 'utf8'));
report('delete forgets the OAuth client and tokens', oauthStoreAfterDelete.clients?.[oauthId] === undefined && oauthStoreAfterDelete.tokens?.[oauthId] === undefined);
globalThis.fetch = originalHostFetch;

// 13. unload disposes every bridge fiber and removes the routes
for (const { disposer } of effects.reverse()) {
	if (typeof disposer === 'function') await disposer();
}
report('unload disposes every bridge fiber', pluginCalls.every((call) => call.disposed === true));
report('unload removes the fetch routes', routes.size === 0);
report('unload clears the tool registry', toolSchemas.length === 0);

// 14. the Client half registers its dictionaries and its Plugins > Connectors entries
const loadedModules = [];
globalThis.window = {
	location: { origin: 'https://harness.example.test' },
	__ModuleLoader__: {
		load: (spec) => {
			loadedModules.push(spec);
		},
	},
};
const { createRequire } = await import('node:module');
const requireFromHere = createRequire(import.meta.url);
let React;
let renderToStaticMarkup;
try {
	React = requireFromHere('react');
	({ renderToStaticMarkup } = requireFromHere('react-dom/server'));
} catch {
	React = null;
}
await import('./client.js');
report('client module registers with the module loader', loadedModules.length === 1 && loadedModules[0].id === '@local/mcp-connectors', JSON.stringify(loadedModules.map((spec) => spec.id)));
const clientModule = loadedModules[0]?.factory((specifier) => {
	if (specifier === 'react') return React ?? { createElement: () => ({}) };
	if (specifier === '@deepseek-ai/dsh-client-ui-primitives') throw new Error('not in tests');
	throw new Error(`unexpected client require: ${specifier}`);
});
report(
	'client module injects slots and locale',
	Array.isArray(clientModule?.inject) && clientModule.inject.includes('slots') && clientModule.inject.includes('locale'),
	JSON.stringify(clientModule?.inject),
);
const registeredDictionaries = [];
const slotRegistrations = [];
const clientCtx = {
	effect: (body) => body(),
	locale: {
		register: (namespace, locale, dictionary) => {
			registeredDictionaries.push({ namespace, locale, dictionary });
			return () => {};
		},
		bind: () => (key) => key,
	},
	slots: {
		inject: (slotName, callback) => callback(),
		register: (options, component) => {
			const entry = { options, component };
			slotRegistrations.push(entry);
			slotListeners.get(options.name)?.forEach((listener) => listener());
			return () => {
				const index = slotRegistrations.indexOf(entry);
				if (index >= 0) slotRegistrations.splice(index, 1);
				slotListeners.get(options.name)?.forEach((listener) => listener());
			};
		},
		entries: (name) => slotRegistrations.filter((entry) => entry.options.name === name),
		subscribe: (name, listener) => {
			if (!slotListeners.has(name)) slotListeners.set(name, new Set());
			slotListeners.get(name).add(listener);
			return () => slotListeners.get(name).delete(listener);
		},
	},
};
const slotListeners = new Map();
clientModule.apply(clientCtx);
report(
	'client registers English and Simplified Chinese dictionaries',
	registeredDictionaries.length === 2
		&& registeredDictionaries.every((entry) => entry.namespace === 'mcp-connectors')
		&& registeredDictionaries.map((entry) => entry.locale).sort().join(',') === 'en,zh',
	JSON.stringify(registeredDictionaries.map((entry) => `${entry.namespace}/${entry.locale}`)),
);
const enDictionary = registeredDictionaries.find((entry) => entry.locale === 'en')?.dictionary ?? {};
const zhDictionary = registeredDictionaries.find((entry) => entry.locale === 'zh')?.dictionary ?? {};
const enKeys = Object.keys(enDictionary).sort();
const zhKeys = Object.keys(zhDictionary).sort();
report('client dictionaries cover the same keys', enKeys.length > 0 && enKeys.join(',') === zhKeys.join(','), `${enKeys.length} keys`);
report('client dictionary values are all strings', [...Object.values(enDictionary), ...Object.values(zhDictionary)].every((value) => typeof value === 'string'));
const clientSource = await readFile(new URL('./client.js', import.meta.url), 'utf8');
const usedKeys = new Set();
for (const match of clientSource.matchAll(/\bt\('([^']+)'/g)) usedKeys.add(match[1]);
const usedPrefixes = [...clientSource.matchAll(/\bt\(`([A-Za-z.]+)\$\{/g)].map((match) => match[1]);
const missingEn = [...usedKeys].filter((key) => !(key in enDictionary));
const missingZh = [...usedKeys].filter((key) => !(key in zhDictionary));
report('every translated key exists in both dictionaries', usedKeys.size > 0 && missingEn.length === 0 && missingZh.length === 0, `used ${usedKeys.size}; missing en ${JSON.stringify(missingEn)}; missing zh ${JSON.stringify(missingZh)}`);
const unusedKeys = enKeys.filter((key) => !usedKeys.has(key) && !usedPrefixes.some((prefix) => key.startsWith(prefix)));
report('dictionaries carry no unused keys', unusedKeys.length === 0, JSON.stringify(unusedKeys));
const tokenNames = [...new Set([...clientSource.matchAll(/--dsw-[a-z0-9-]*[a-z0-9]/g)].map((match) => match[0]))];
report('client CSS uses only dsh theme tokens (--dsw-alias-*, --dsw-radius-*)', tokenNames.length > 0 && tokenNames.every((token) => token.startsWith('--dsw-alias-') || token.startsWith('--dsw-radius-')), JSON.stringify(tokenNames));
const customRegistration = slotRegistrations.find((entry) => entry.options.name === 'connectors.custom');
const actionRegistration = slotRegistrations.find((entry) => entry.options.name === 'connectors.actions');
const tabRegistration = slotRegistrations.find((entry) => entry.options.name === 'plugins.tab');
report('client fills the Connectors tab section, ranked before dsh\'s own', customRegistration !== undefined && customRegistration.options.priority < 0 && typeof customRegistration.component === 'function', JSON.stringify(customRegistration?.options));
report('client fills the Connectors tab Add button under dsh\'s id', actionRegistration?.options.id === 'add-server' && actionRegistration.options.priority < 0, JSON.stringify(actionRegistration?.options));
report('client offers its own Connectors tab ranked after dsh\'s (same id)', tabRegistration?.options.id === 'connectors' && tabRegistration.options.priority > 0 && typeof tabRegistration.options.label === 'function', JSON.stringify(tabRegistration?.options));
{
	const upstream = clientCtx.slots.register({ name: 'plugins.tab', id: 'connectors' }, () => null);
	const tabs = () => slotRegistrations.filter((entry) => entry.options.name === 'plugins.tab').length;
	report('own Connectors tab steps aside while dsh\'s Connectors tab is present', tabs() === 1, `${tabs()} tabs`);
	upstream();
	report('own Connectors tab comes back when dsh\'s goes', tabs() === 1 && slotRegistrations.some((entry) => entry.options.name === 'plugins.tab' && entry.options.priority === 1), `${tabs()} tabs`);
}
report(
	'client registers no Settings section, sidebar entry or main panel',
	!slotRegistrations.some((entry) => ['settings.section', 'main', 'sidebar.panellist'].includes(entry.options.name)),
	JSON.stringify(slotRegistrations.map((entry) => entry.options.name)),
);
const enMeta = JSON.parse(await readFile(new URL('./locale/en.json', import.meta.url), 'utf8'));
const zhMeta = JSON.parse(await readFile(new URL('./locale/zh.json', import.meta.url), 'utf8'));
report(
	'locale meta files carry matching title and description',
	typeof enMeta?.meta?.title === 'string'
		&& typeof enMeta?.meta?.description === 'string'
		&& typeof zhMeta?.meta?.title === 'string'
		&& typeof zhMeta?.meta?.description === 'string'
		&& Object.keys(enMeta.meta).sort().join(',') === Object.keys(zhMeta.meta).sort().join(','),
	JSON.stringify({ en: enMeta?.meta, zh: zhMeta?.meta }),
);

// 15. render smoke test of every view (server rendering, no effects).
if (React === null) {
	report('views render (react available)', false, 'react not installed: run npm run link-core');
} else {
	const views = [
		['list', { kind: 'list' }],
		['new connector form', { kind: 'new' }],
		['marketplace', { kind: 'server', id: '@market' }],
		['marketplaces manager', { kind: 'server', id: '@marketplaces' }],
		['connector page', { kind: 'server', id: 'nope' }],
		['edit form', { kind: 'server', id: '@edit:nope' }],
	];
	for (const [label, view] of views) {
		let html = '';
		let failure = null;
		try {
			html = renderToStaticMarkup(React.createElement(customRegistration.component, { view, setView: () => {} }));
		} catch (error) {
			failure = error instanceof Error ? error.stack : String(error);
		}
		report(`${label} renders`, failure === null && html.length > 0, failure ?? html.slice(0, 120));
	}
	const action = renderToStaticMarkup(React.createElement(actionRegistration.component, { setView: () => {} }));
	report('Add button renders', action.includes('data-mcx-add'), action.slice(0, 120));
	const own = renderToStaticMarkup(React.createElement(tabRegistration.component, { page: undefined, openPage: () => {}, closePage: () => {} }));
	report('own Connectors tab renders its heading and Add', own.includes('data-connectors="vertex"') && own.includes('data-mcx-add'), own.slice(0, 160));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
