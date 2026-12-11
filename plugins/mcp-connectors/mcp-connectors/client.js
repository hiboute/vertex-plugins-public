/**
 * mcp-connectors: Client half.
 *
 * Connectors live on dsh's own Plugins page, Connectors tab. When dsh's
 * Connectors bundle (Plugins, Experimental, "Connectors") is on, this module
 * fills that tab's two extension slots: `connectors.custom` (its section below
 * the official connectors) and `connectors.actions` (its Add button), each
 * registered with a lower priority than dsh's own entry so ours is the one shown.
 * When that bundle is off, the same section comes as a `plugins.tab` entry of
 * its own under the same id, ranked after dsh's, so there is never a second
 * Connectors tab.
 *
 * Views (pages of the tab, under the Plugins page's crumb): the list (your
 * connectors, then a few marketplace picks), a connector's page (status, tools
 * split into read-only and write/delete, per-tool permissions, refresh,
 * disconnect, remove), the custom connector form (server URL first, sign-in
 * detected, OAuth client choice, headers), the marketplace (curated groups,
 * other marketplaces, the public MCP registry) and the marketplaces manager.
 *
 * It talks to the Host half through the exact Fetch routes under
 * `/api/mcp-connectors` and never receives a secret: stored header, env and
 * client-secret values come back as the mask sentinel, and sending the
 * sentinel back keeps the stored value. Styling uses dsh theme tokens only.
 */

window.__ModuleLoader__.load({
	id: '@local/mcp-connectors',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		let ui = {};
		try {
			ui = require('@deepseek-ai/dsh-client-ui-primitives') || {};
		} catch {
			// Plain elements below.
		}

		const NS = 'mcp-connectors';
		const TAB = 'connectors';
		const ADD_ACTION = 'add-server';
		const API = '/api/mcp-connectors';
		const LIST_PATH = `${API}/connectors`;
		const POLL_MS = 3000;
		const MASK = '••••••••';
		const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
		const JSON_HEADERS = { 'content-type': 'application/json' };
		const PAGE_MARKET = '@market';
		const PAGE_MANAGE = '@marketplaces';

		const en = {
			title: 'Connectors',
			yours: 'Your connectors',
			none: 'No connectors yet. Add one from the marketplace or with its server URL.',
			loading: 'Loading connectors…',
			loadFailed: 'Connectors cannot be read: {why}',
			retry: 'Retry',
			add: 'Add',
			addCustom: 'Add custom connector',
			browse: 'Browse marketplace',
			addMarketplace: 'Add marketplace',
			manageMarketplaces: 'Manage marketplaces',
			showAll: 'Show all',
			custom: 'Custom connector',
			fromMarket: 'From {name}',
			local: 'Local command',
			github: 'Your GitHub sign-in',
			state: {
				off: 'Off',
				connecting: 'Connecting…',
				ready: 'Connected',
				required: 'Sign-in needed',
				expired: 'Sign-in expired',
				rejected: 'Key rejected',
				error: 'Error',
				configured: 'Starting…',
			},
			actions: { connect: 'Connect', reconnect: 'Reconnect' },
			switchLabel: 'Turn {name} on',
			actionFailed: 'That did not work: {why}',
			detail: {
				overview: 'Overview',
				tools: 'Tools',
				permissions: 'Permissions',
				status: 'Status',
				url: 'Server URL',
				command: 'Command',
				signIn: 'Sign-in',
				oauthOn: 'Signed in with OAuth',
				oauthOff: 'Not signed in',
				expires: 'renews {time}',
				keyAuth: 'API key or headers',
				noAuth: 'No sign-in',
				githubAuth: 'Your GitHub sign-in ({login})',
				githubOff: 'Not signed in to GitHub. Sign in from Add workspace, Clone from GitHub.',
				lastError: 'Last error',
				retrying: 'Trying again at {time} (attempt {attempt})',
				refresh: 'Refresh tools list',
				edit: 'Edit',
				disconnect: 'Disconnect',
				remove: 'Remove',
				confirmRemove: 'Remove {name}? Its sign-in and keys are deleted too.',
				removeYes: 'Remove',
				cancel: 'Cancel',
				readOnly: 'Read-only tools',
				writeTools: 'Write and delete tools',
				otherTools: 'Tools',
				noTools: 'No tools yet. They appear once the connector is connected.',
				toolsNote: 'Read-only and write tools come from the server\'s own hints; a tool without hints counts as write.',
				toolsError: 'Tool details unavailable: {why}',
				allTools: 'All tools',
				policy: {
					auto: 'Session rules',
					always: 'Always allow',
					ask: 'Needs approval',
					block: 'Blocked',
				},
				permissionsIntro: 'Choose how each tool may run. Session rules follows the session\'s own access mode.',
				defaultPolicy: 'Tools without their own choice',
				namespace: 'Tool names: mcp__{name}__…',
			},
			form: {
				newTitle: 'Add custom connector',
				editTitle: 'Edit {name}',
				url: 'Server URL',
				urlHint: 'The MCP endpoint, for example https://mcp.example.com/mcp.',
				check: 'Continue',
				checking: 'Checking the server…',
				detected: {
					none: 'The server answers without sign-in.',
					oauth: 'The server signs you in with OAuth.',
					key: 'The server needs a key (it answered {status}).',
					unknown: 'The server could not be checked: {why}',
				},
				name: 'Name',
				nameHint: 'Shown in Plugins.',
				namespace: 'Tool namespace',
				namespaceHint: 'Tools are named mcp__<namespace>__<tool>: 1 to 32 letters, digits, "_" or "-". Changing it renames the tools.',
				method: 'Sign-in method',
				methods: {
					oauth: 'OAuth (sign in in your browser)',
					bearer: 'API key (sent as Authorization: Bearer)',
					header: 'API key in another header',
					none: 'No sign-in',
					github: 'Your GitHub sign-in',
				},
				key: 'API key',
				headerName: 'Header name',
				client: 'OAuth client',
				clients: {
					auto: 'Automatic (recommended)',
					dcr: 'Register Vertex automatically (dynamic registration)',
					cimd: 'Vertex\'s own client ID (client ID metadata document)',
					custom: 'Your own OAuth app',
				},
				clientHint: {
					auto: 'Registers automatically when the server allows it, else uses Vertex\'s client ID document.',
					dcr: 'The authorization server registers Vertex as a client the first time you connect.',
					cimd: 'The authorization server reads Vertex\'s client document at {url}; it must be reachable from there.',
					custom: 'Create an OAuth app at the provider with the callback address {url}.',
				},
				supports: 'This server supports: {list}.',
				supportDcr: 'automatic registration',
				supportCimd: 'client ID documents',
				clientId: 'Client ID',
				clientSecret: 'Client secret (optional)',
				scopes: 'Scopes (optional)',
				scopesHint: 'Space separated. Empty asks for the scopes the server lists.',
				headers: 'Extra headers',
				headersHint: 'Sent with every request. Values stay on the server and never come back to this page.',
				addHeader: 'Add header',
				remove: 'Remove',
				advanced: 'Advanced',
				localCommand: 'Run a local command instead (stdio)',
				command: 'Command',
				args: 'Arguments, one per line',
				env: 'Environment variables',
				cwd: 'Working directory',
				timeout: 'Tool call timeout (ms)',
				save: 'Add',
				saveEdit: 'Save',
				saving: 'Saving…',
				cancel: 'Cancel',
				signInNow: 'After adding, a sign-in window opens.',
				invalidUrl: 'Enter an http:// or https:// address.',
				invalidName: 'Enter a name.',
				invalidNamespace: 'The tool namespace "{name}" is not valid: use 1 to 32 letters, digits, "_" or "-". It is under Advanced.',
				namespaceTaken: 'Your connector "{holder}" already uses the tool namespace "{name}". "{free}" is free and is now filled in under Advanced: press {save} to use it, or change it.',
				invalidKey: 'Enter the API key.',
				invalidHeader: 'Enter the header name.',
				invalidClient: 'Enter your OAuth app\'s client ID.',
				invalidCommand: 'Enter the command to run.',
			},
			market: {
				title: 'Connectors marketplace',
				intro: 'Ready-made connectors. Adding one opens its form so you can check it first.',
				search: 'Search connectors',
				registry: 'Public MCP registry',
				registryHint: 'Type to search the public MCP registry too.',
				registryEmpty: 'Nothing found in the public MCP registry.',
				more: 'More results',
				added: 'Added',
				addOne: 'Add',
				loading: 'Loading the marketplace…',
				failed: '{name} cannot be read: {why}',
				nothing: 'No connector matches.',
				builtin: 'Built in',
				items: '{count} connectors',
				noIndex: 'No connectors here',
				manageIntro: 'Marketplaces are lists of connectors. The Vertex list is built in; add others by their address (a GitHub repository with marketplace/connectors.json, or the address of such a file). The list is shared with Skills.',
				url: 'Address',
				ref: 'Branch or tag (optional)',
				name: 'Name (optional)',
				addIt: 'Add marketplace',
				remove: 'Remove',
				by: 'By {publisher}',
				auth: { oauth: 'Sign-in', bearer: 'API key', header: 'API key', none: 'No sign-in' },
			},
		};
		const DICTIONARIES = [['en', flatten(en)], ['zh', flatten(en)]];

		function flatten(source, prefix = '') {
			const flat = {};
			for (const [key, value] of Object.entries(source)) {
				const path = prefix === '' ? key : `${prefix}.${key}`;
				if (typeof value === 'string') flat[path] = value;
				else Object.assign(flat, flatten(value, path));
			}
			return flat;
		}
		const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (all, key) => (values && values[key] !== undefined ? String(values[key]) : all));

		const CSS = `
.mcx{display:flex;flex-direction:column;gap:20px;color:var(--dsw-alias-label-primary);font-size:14px}
.mcx-group{display:flex;flex-direction:column;gap:8px}
.mcx-head{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}
.mcx-h{flex:1;margin:0;font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-secondary)}
.mcx-h1{margin:0;font-size:18px;font-weight:600;line-height:26px}
.mcx-sub{margin:0;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.mcx-note{margin:0;font-size:13px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.mcx-bad{color:var(--dsw-alias-state-error-primary)}
.mcx-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.mcx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:2px 16px;margin:0;padding:0;list-style:none}
.mcx-row{position:relative;display:flex;align-items:center;gap:14px;margin:0 -8px;padding:8px;border-radius:var(--dsw-radius-xl,12px)}
.mcx-row[data-link]:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mcx-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:40px;height:40px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg,10px);overflow:hidden;color:var(--dsw-alias-label-secondary);font-weight:600;font-size:16px;background:var(--dsw-alias-bg-layer-1)}
.mcx-icon img{width:28px;height:28px;object-fit:contain}
.mcx-icon[data-big]{width:56px;height:56px;font-size:22px}
.mcx-icon[data-big] img{width:40px;height:40px}
.mcx-main{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.mcx-title{font-size:14px;font-weight:500;line-height:20px;overflow-wrap:anywhere}
.mcx-open{align-self:flex-start;padding:0;border:0;background:none;color:inherit;font:inherit;font-weight:500;text-align:start;cursor:pointer}
.mcx-open::after{content:'';position:absolute;inset:0;border-radius:var(--dsw-radius-xl,12px)}
.mcx-desc{display:-webkit-box;overflow:hidden;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary);-webkit-box-orient:vertical;-webkit-line-clamp:1}
.mcx-desc[data-two]{-webkit-line-clamp:2}
.mcx-end{position:relative;z-index:1;display:inline-flex;flex:none;align-items:center;gap:10px}
.mcx-pill{font-size:12px;line-height:16px;padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.mcx-pill[data-tone=ok]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,transparent)}
.mcx-pill[data-tone=warn]{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 40%,transparent)}
.mcx-pill[data-tone=bad]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}
.mcx-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:5px 12px;font:inherit;font-size:13px;line-height:18px;cursor:pointer;white-space:nowrap}
.mcx-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.mcx-btn:disabled{opacity:.55;cursor:default}
.mcx-btn[data-primary]{background:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base)}
.mcx-btn[data-danger]{color:var(--dsw-alias-state-error-primary)}
.mcx-btn[data-small]{padding:3px 10px;font-size:12px}
.mcx-menu{position:relative;display:inline-block}
.mcx-pop{position:absolute;right:0;top:calc(100% + 4px);z-index:20;min-width:220px;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px rgba(0,0,0,.18);display:flex;flex-direction:column}
.mcx-pop button{appearance:none;border:0;background:none;color:inherit;font:inherit;font-size:13px;text-align:start;padding:7px 10px;border-radius:6px;cursor:pointer}
.mcx-pop button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mcx-pop hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:4px 0}
.mcx-top{display:flex;align-items:center;gap:14px}
.mcx-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.mcx-tab{appearance:none;border:0;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;padding:8px 10px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.mcx-tab[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-label-primary)}
.mcx-dl{display:grid;grid-template-columns:140px minmax(0,1fr);gap:8px 12px;margin:0;font-size:13px}
.mcx-dl dt{color:var(--dsw-alias-label-tertiary)}
.mcx-dl dd{margin:0;overflow-wrap:anywhere}
.mcx-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.mcx-actions{display:flex;gap:8px;flex-wrap:wrap}
.mcx-tool{display:flex;align-items:flex-start;gap:12px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.mcx-tool:last-child{border-bottom:0}
.mcx-tool .mcx-main{gap:1px}
.mcx-tool-name{font-size:13px;font-weight:500}
.mcx-select,.mcx-input,.mcx-textarea{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;padding:6px 9px}
.mcx-input,.mcx-textarea{width:100%}
.mcx-textarea{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;min-height:64px;resize:vertical}
.mcx-input:focus,.mcx-select:focus,.mcx-textarea:focus{outline:1px solid var(--dsw-alias-label-secondary)}
.mcx-form{display:flex;flex-direction:column;gap:16px;max-width:640px}
.mcx-field{display:flex;flex-direction:column;gap:6px}
.mcx-label{font-size:13px;font-weight:500}
.mcx-hint{margin:0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.mcx-radio{display:flex;flex-direction:column;gap:6px}
.mcx-radio label{display:flex;gap:8px;align-items:flex-start;font-size:13px;cursor:pointer}
.mcx-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr) auto;gap:6px}
.mcx-box{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:10px}
.mcx-search{max-width:420px}
.mcx-switch{appearance:none;width:34px;height:20px;border-radius:999px;border:0;background:var(--dsw-alias-border-l2);position:relative;cursor:pointer;flex:none}
.mcx-switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}
.mcx-switch[aria-checked=true]{background:var(--dsw-alias-state-success-primary)}
.mcx-switch[aria-checked=true]::after{left:16px}
`;

		function messageOf(error) {
			return error instanceof Error ? error.message : String(error);
		}

		async function api(path, init) {
			const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...init });
			let body = null;
			try {
				body = await response.json();
			} catch {
				// Non-JSON answer: the status says enough.
			}
			if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`);
			return body;
		}
		const post = (path, body) => api(path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body ?? {}) });

		// ---- Shared state: the connector list (polled while a view is mounted) and the form's prefill ----
		const store = (() => {
			let snapshot = { status: 'loading', connectors: [], error: null };
			const listeners = new Set();
			let timer = null;
			let users = 0;
			const emit = () => { for (const listener of listeners) listener(snapshot); };
			const load = async () => {
				try {
					const data = await api(LIST_PATH);
					snapshot = { status: 'ready', connectors: Array.isArray(data?.connectors) ? data.connectors : [], error: null };
				} catch (error) {
					snapshot = { ...snapshot, status: snapshot.connectors.length > 0 ? 'ready' : 'error', error: messageOf(error) };
				}
				emit();
			};
			return {
				get: () => snapshot,
				load,
				subscribe(listener) {
					listeners.add(listener);
					users += 1;
					if (users === 1) {
						void load();
						timer = setInterval(() => { void load(); }, POLL_MS);
					}
					return () => {
						listeners.delete(listener);
						users -= 1;
						if (users === 0 && timer !== null) {
							clearInterval(timer);
							timer = null;
						}
					};
				},
				put(connector) {
					const list = snapshot.connectors.filter((item) => item.id !== connector.id);
					const index = snapshot.connectors.findIndex((item) => item.id === connector.id);
					if (index >= 0) list.splice(index, 0, connector);
					else list.push(connector);
					snapshot = { ...snapshot, connectors: list };
					emit();
				},
				drop(id) {
					snapshot = { ...snapshot, connectors: snapshot.connectors.filter((item) => item.id !== id) };
					emit();
				},
			};
		})();
		function useConnectors() {
			const [state, setState] = React.useState(store.get());
			React.useEffect(() => store.subscribe(setState), []);
			return state;
		}
		/** A marketplace item handed to the form by Add. */
		let prefill = null;

		const market = (() => {
			let promise = null;
			return {
				load(fresh = false) {
					if (fresh || promise === null) {
						promise = api(`${API}/marketplace${fresh ? '?fresh=1' : ''}`).then((data) => data.marketplaces ?? []);
						promise.catch(() => { promise = null; });
					}
					return promise;
				},
			};
		})();
		function useMarketplaces() {
			const [state, setState] = React.useState({ status: 'loading', list: [], error: null });
			const reload = React.useCallback((fresh) => {
				market.load(fresh).then(
					(list) => setState({ status: 'ready', list, error: null }),
					(error) => setState({ status: 'error', list: [], error: messageOf(error) }),
				);
			}, []);
			React.useEffect(() => { reload(false); }, [reload]);
			return [state, reload];
		}

		// ---- Small pieces ----
		function Btn({ primary, danger, small, ...rest }) {
			return h('button', { type: 'button', className: 'mcx-btn', 'data-primary': primary ? '' : undefined, 'data-danger': danger ? '' : undefined, 'data-small': small ? '' : undefined, ...rest });
		}
		function Toggle({ checked, onChange, label, disabled }) {
			if (typeof ui.Switch === 'function') return h(ui.Switch, { checked, onChange, label, disabled });
			return h('button', { type: 'button', role: 'switch', className: 'mcx-switch', 'aria-checked': checked ? 'true' : 'false', 'aria-label': label, disabled, onClick: () => onChange(!checked) });
		}
		function Icon({ icon, title, big }) {
			const letter = String(title || '?').trim().charAt(0).toUpperCase() || '?';
			const [broken, setBroken] = React.useState('');
			const shown = icon && broken !== icon ? icon : '';
			return h('span', { className: 'mcx-icon', 'aria-hidden': 'true', 'data-big': big ? '' : undefined },
				shown ? h('img', { src: shown, alt: '', referrerPolicy: 'no-referrer', onError: () => setBroken(shown) }) : letter);
		}
		function Field({ label, hint, children }) {
			return h('label', { className: 'mcx-field' }, h('span', { className: 'mcx-label' }, label), children, hint ? h('p', { className: 'mcx-hint' }, hint) : null);
		}
		const hostOf = (url) => {
			try {
				return new URL(url).host;
			} catch {
				return url;
			}
		};
		const titleOf = (connector) => connector.title || connector.name;
		const whenText = (at) => {
			const date = new Date(at ?? NaN);
			return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
		};

		/** Visible state of a connector: label key and tone. */
		function stateOf(connector) {
			const status = connector.status ?? {};
			if (!connector.enabled) return { key: 'off', tone: '' };
			if (status.auth === 'required') return { key: 'required', tone: 'warn', action: 'connect' };
			if (status.auth === 'expired') return { key: 'expired', tone: 'warn', action: 'reconnect' };
			if (status.auth === 'rejected') return { key: 'rejected', tone: 'bad' };
			if (status.state === 'ready') return { key: 'ready', tone: 'ok' };
			if (status.state === 'connecting') return { key: 'connecting', tone: '' };
			if (status.state === 'error') return { key: 'error', tone: 'bad', action: connector.auth === 'oauth' ? 'reconnect' : undefined };
			return { key: 'configured', tone: '' };
		}

		/**
		 * Sign in to one OAuth connector. The sign-in window is opened before the
		 * first await, while the click still counts as a user gesture, so the
		 * browser does not block it; it is pointed at the provider once the server
		 * answers. Where the browser blocks it anyway, this tab goes to the
		 * provider, and the callback page brings the person back here.
		 */
		async function signIn(connector) {
			const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			const popup = window.open('', '_blank');
			let data;
			try {
				data = await post(`${API}/oauth/start?id=${encodeURIComponent(connector.id)}`, { origin: window.location.origin, returnTo });
			} catch (error) {
				popup?.close();
				throw error;
			}
			if (popup && !popup.closed) {
				popup.opener = null;
				popup.location.href = data.authorizationUrl;
				void store.load();
				return;
			}
			window.location.assign(data.authorizationUrl);
		}

		function subtitleOf(connector, t) {
			if (connector.auth === 'github') return `${t('github')} · ${connector.transport === 'stdio' ? t('local') : hostOf(connector.url)}`;
			const kind = connector.source?.marketplace ? fill(t('fromMarket'), { name: connector.source.marketplaceName || 'marketplace' }) : connector.transport === 'stdio' ? t('local') : t('custom');
			return `${kind} · ${connector.transport === 'stdio' ? connector.command : hostOf(connector.url)}`;
		}

		// ---- The Add menu (the tab's actions slot, or the fallback tab's heading) ----
		function AddMenu({ t, setView }) {
			const [open, setOpen] = React.useState(false);
			const ref = React.useRef(null);
			React.useEffect(() => {
				if (!open) return undefined;
				const close = (event) => { if (ref.current && !ref.current.contains(event.target)) setOpen(false); };
				document.addEventListener('pointerdown', close);
				return () => document.removeEventListener('pointerdown', close);
			}, [open]);
			const go = (view) => () => {
				setOpen(false);
				if (view.kind === 'new') prefill = null;
				setView(view);
			};
			return h('div', { className: 'mcx-menu', ref, 'data-mcx-add': '' },
				h(Btn, { 'aria-haspopup': 'menu', 'aria-expanded': open ? 'true' : 'false', onClick: () => setOpen(!open) }, `${t('add')} ▾`),
				open && h('div', { className: 'mcx-pop', role: 'menu' },
					h('button', { type: 'button', role: 'menuitem', onClick: go({ kind: 'new' }) }, t('addCustom')),
					h('button', { type: 'button', role: 'menuitem', onClick: go({ kind: 'server', id: PAGE_MARKET }) }, t('browse')),
					h('hr'),
					h('button', { type: 'button', role: 'menuitem', onClick: go({ kind: 'server', id: `${PAGE_MANAGE}:add` }) }, t('addMarketplace')),
					h('button', { type: 'button', role: 'menuitem', onClick: go({ kind: 'server', id: PAGE_MANAGE }) }, t('manageMarketplaces'))));
		}

		// ---- List view ----
		function ConnectorRow({ connector, t, setView, setNote }) {
			const [busy, setBusy] = React.useState(false);
			const state = stateOf(connector);
			const title = titleOf(connector);
			const toggle = async (next) => {
				setBusy(true);
				try {
					const data = await post(`${API}/connectors/toggle?id=${encodeURIComponent(connector.id)}`, { enabled: next });
					store.put(data.connector);
				} catch (error) {
					setNote(fill(t('actionFailed'), { why: messageOf(error) }));
				} finally {
					setBusy(false);
				}
			};
			const act = async () => {
				setBusy(true);
				try {
					await signIn(connector);
				} catch (error) {
					setNote(fill(t('actionFailed'), { why: messageOf(error) }));
				} finally {
					setBusy(false);
				}
			};
			return h('li', { className: 'mcx-row', 'data-link': '', 'data-connector': connector.name },
				h(Icon, { icon: connector.icon, title }),
				h('div', { className: 'mcx-main' },
					h('button', { type: 'button', className: 'mcx-open mcx-title', onClick: () => setView({ kind: 'server', id: connector.id }) }, title),
					h('span', { className: 'mcx-desc' }, subtitleOf(connector, t))),
				h('div', { className: 'mcx-end' },
					h('span', { className: 'mcx-pill', 'data-tone': state.tone || undefined, 'data-state': state.key }, t(`state.${state.key}`)),
					state.action && connector.auth === 'oauth' && h(Btn, { small: true, disabled: busy, onClick: act }, t(`actions.${state.action}`)),
					h(Toggle, { checked: connector.enabled === true, disabled: busy, label: fill(t('switchLabel'), { name: title }), onChange: toggle })));
		}

		function MarketRow({ item, t, added, onAdd, wide }) {
			return h('li', { className: 'mcx-row', 'data-market-item': item.id },
				h(Icon, { icon: item.icon, title: item.title }),
				h('div', { className: 'mcx-main' },
					h('span', { className: 'mcx-title' }, item.title),
					h('span', { className: 'mcx-desc', 'data-two': wide ? '' : undefined, title: item.description }, item.description || item.url),
					h('span', { className: 'mcx-desc' }, [item.publisher ? fill(t('market.by'), { publisher: item.publisher }) : hostOf(item.url), t(`market.auth.${item.auth}`)].filter(Boolean).join(' · '))),
				h('div', { className: 'mcx-end' },
					added ? h('span', { className: 'mcx-pill', 'data-tone': 'ok' }, t('market.added')) : h(Btn, { small: true, onClick: () => onAdd(item) }, t('market.addOne'))));
		}

		const isAdded = (connectors, item) => connectors.some((connector) => (connector.source?.id === item.id && connector.source?.marketplace === item.key.split('#')[0]) || (connector.url && connector.url.replace(/\/$/, '') === item.url.replace(/\/$/, '')));

		function addFromMarket(item, marketplace, setView) {
			prefill = { ...item, marketplaceName: marketplace?.name ?? '' };
			setView({ kind: 'new' });
		}

		function ListView({ t, setView }) {
			const state = useConnectors();
			const [note, setNote] = React.useState(null);
			const [markets] = useMarketplaces();
			const builtin = markets.list.find((item) => item.builtin && item.items.length > 0) ?? markets.list.find((item) => item.items.length > 0);
			const picks = builtin ? (builtin.groups[0]?.items ?? builtin.items.map((item) => item.id)).slice(0, 6).map((id) => builtin.items.find((item) => item.id === id)).filter(Boolean) : [];
			const pickTitle = builtin?.groups[0]?.title ?? t('browse');
			return h('div', { className: 'mcx', 'data-mcp-connectors': '' },
				h('section', { className: 'mcx-group' },
					h('div', { className: 'mcx-head' }, h('h3', { className: 'mcx-h' }, t('yours'))),
					note && h('p', { className: 'mcx-note mcx-bad', role: 'alert' }, note),
					state.status === 'loading' && h('p', { className: 'mcx-note' }, t('loading')),
					state.status === 'error' && h('p', { className: 'mcx-note mcx-bad', role: 'alert' }, fill(t('loadFailed'), { why: state.error }), ' ', h(Btn, { small: true, onClick: () => store.load() }, t('retry'))),
					state.status === 'ready' && state.connectors.length === 0 && h('p', { className: 'mcx-note' }, t('none')),
					state.connectors.length > 0 && h('ul', { className: 'mcx-list' }, state.connectors.map((connector) => h(ConnectorRow, { key: connector.id, connector, t, setView, setNote })))),
				picks.length > 0 && h('section', { className: 'mcx-group', 'data-market-picks': '' },
					h('div', { className: 'mcx-head' },
						h('h3', { className: 'mcx-h' }, pickTitle),
						h(Btn, { small: true, onClick: () => setView({ kind: 'server', id: PAGE_MARKET }) }, `${t('showAll')} →`)),
					h('ul', { className: 'mcx-grid' }, picks.map((item) => h(MarketRow, { key: item.key, item, t, added: isAdded(state.connectors, item), onAdd: (it) => addFromMarket(it, builtin, setView) })))));
		}

		// ---- A connector's page ----
		function DetailView({ t, id, setView }) {
			const state = useConnectors();
			const connector = state.connectors.find((item) => item.id === id);
			const [tab, setTab] = React.useState('overview');
			const [busy, setBusy] = React.useState(false);
			const [note, setNote] = React.useState(null);
			const [confirm, setConfirm] = React.useState(false);
			if (connector === undefined) {
				return h('div', { className: 'mcx' }, h('p', { className: 'mcx-note' }, state.status === 'loading' ? t('loading') : t('none')));
			}
			const run = (work) => async () => {
				setBusy(true);
				setNote(null);
				try {
					await work();
				} catch (error) {
					setNote(fill(t('actionFailed'), { why: messageOf(error) }));
				} finally {
					setBusy(false);
				}
			};
			const q = `?id=${encodeURIComponent(connector.id)}`;
			const state0 = stateOf(connector);
			const status = connector.status ?? {};
			const title = titleOf(connector);
			const tools = Array.isArray(status.tools) ? status.tools : [];
			const readOnly = tools.filter((tool) => tool.readOnly);
			const write = tools.filter((tool) => !tool.readOnly);
			const hinted = tools.some((tool) => tool.hasHints);

			const setPolicy = (body) => run(async () => {
				const data = await post(`${API}/connectors/policy${q}`, body);
				store.put(data.connector);
			})();
			const policySelect = (value, onChange, label) => h('select', { className: 'mcx-select', value, 'aria-label': label, disabled: busy, onChange: (event) => onChange(event.target.value) },
				['auto', 'always', 'ask', 'block'].map((policy) => h('option', { key: policy, value: policy }, t(`detail.policy.${policy}`))));
			const toolRow = (tool, withPolicy) => h('div', { className: 'mcx-tool', key: tool.raw, 'data-tool': tool.raw },
				h('div', { className: 'mcx-main' },
					h('span', { className: 'mcx-tool-name' }, tool.title || tool.raw),
					tool.title && h('span', { className: 'mcx-desc mcx-mono' }, tool.raw),
					tool.description && h('span', { className: 'mcx-desc', 'data-two': '', title: tool.description }, tool.description)),
				withPolicy && policySelect(tool.policy, (policy) => setPolicy({ tool: tool.raw, policy }), tool.raw));
			const toolGroup = (label, list, withPolicy) => list.length > 0 && h('section', { className: 'mcx-group', 'data-tools-group': label },
				h('div', { className: 'mcx-head' },
					h('h3', { className: 'mcx-h' }, `${label} (${list.length})`),
					withPolicy && policySelect('', (policy) => setPolicy({ toolPolicy: Object.fromEntries(list.map((tool) => [tool.raw, policy])) }), label)),
				h('div', null, list.map((tool) => toolRow(tool, withPolicy))));
			const toolsBody = (withPolicy) => tools.length === 0
				? h('p', { className: 'mcx-note' }, t('detail.noTools'))
				: h(React.Fragment, null,
					status.toolsError && h('p', { className: 'mcx-hint' }, fill(t('detail.toolsError'), { why: status.toolsError })),
					hinted ? h(React.Fragment, null, toolGroup(t('detail.readOnly'), readOnly, withPolicy), toolGroup(t('detail.writeTools'), write, withPolicy))
						: toolGroup(t('detail.otherTools'), tools, withPolicy),
					h('p', { className: 'mcx-hint' }, t('detail.toolsNote')));

			let signInText = t('detail.noAuth');
			if (connector.auth === 'oauth') signInText = connector.oauth?.connected ? t('detail.oauthOn') + (connector.oauth.expiresAt ? ` · ${fill(t('detail.expires'), { time: whenText(connector.oauth.expiresAt) })}` : '') : t('detail.oauthOff');
			else if (connector.auth === 'github') signInText = connector.github?.signedIn ? fill(t('detail.githubAuth'), { login: connector.github.login || 'GitHub' }) : t('detail.githubOff');
			else if (Object.keys(connector.headers ?? {}).length > 0) signInText = t('detail.keyAuth');

			const overview = h('div', { className: 'mcx-group' },
				h('dl', { className: 'mcx-dl' },
					h('dt', null, t('detail.status')), h('dd', null, h('span', { className: 'mcx-pill', 'data-tone': state0.tone || undefined }, t(`state.${state0.key}`)),
						status.retrying && status.nextRetryAt ? ` ${fill(t('detail.retrying'), { time: whenText(status.nextRetryAt), attempt: status.attempts })}` : ''),
					connector.transport === 'stdio'
						? [h('dt', { key: 'k' }, t('detail.command')), h('dd', { key: 'v', className: 'mcx-mono' }, [connector.command, ...(connector.args ?? [])].join(' '))]
						: [h('dt', { key: 'k' }, t('detail.url')), h('dd', { key: 'v', className: 'mcx-mono' }, connector.url)],
					h('dt', null, t('detail.signIn')), h('dd', null, signInText),
					status.error && [h('dt', { key: 'k' }, t('detail.lastError')), h('dd', { key: 'v', className: 'mcx-bad' }, status.error)]),
				h('p', { className: 'mcx-hint mcx-mono' }, fill(t('detail.namespace'), { name: connector.name })),
				h('div', { className: 'mcx-actions' },
					connector.auth === 'oauth' && h(Btn, { primary: !connector.oauth?.connected, disabled: busy, onClick: run(() => signIn(connector)) }, t(`actions.${connector.oauth?.connected ? 'reconnect' : 'connect'}`)),
					h(Btn, { disabled: busy || !connector.enabled, onClick: run(async () => store.put((await post(`${API}/connectors/refresh${q}`)).connector)) }, t('detail.refresh')),
					h(Btn, { disabled: busy, onClick: () => { prefill = null; setView({ kind: 'server', id: `@edit:${connector.id}` }); } }, t('detail.edit')),
					connector.auth === 'oauth' && connector.oauth?.connected && h(Btn, { disabled: busy, onClick: run(async () => store.put((await post(`${API}/oauth/disconnect${q}`)).connector)) }, t('detail.disconnect')),
					h(Btn, { danger: true, disabled: busy, onClick: () => setConfirm(true) }, t('detail.remove'))),
				confirm && h('div', { className: 'mcx-box', role: 'alertdialog' },
					h('p', { className: 'mcx-note' }, fill(t('detail.confirmRemove'), { name: title })),
					h('div', { className: 'mcx-actions' },
						h(Btn, { danger: true, disabled: busy, onClick: run(async () => { await post(`${API}/connectors/delete${q}`); store.drop(connector.id); setView({ kind: 'list' }); }) }, t('detail.removeYes')),
						h(Btn, { onClick: () => setConfirm(false) }, t('detail.cancel')))),
				h('div', { className: 'mcx-group' }, h('h3', { className: 'mcx-h' }, t('detail.tools')), toolsBody(false)));

			const permissions = h('div', { className: 'mcx-group' },
				h('p', { className: 'mcx-note' }, t('detail.permissionsIntro')),
				h('div', { className: 'mcx-head' }, h('span', { className: 'mcx-label' }, t('detail.defaultPolicy')), policySelect(connector.defaultPolicy ?? 'auto', (policy) => setPolicy({ defaultPolicy: policy }), t('detail.defaultPolicy'))),
				toolsBody(true));

			return h('div', { className: 'mcx', 'data-connector-page': connector.name },
				h('div', { className: 'mcx-top' },
					h(Icon, { icon: connector.icon, title, big: true }),
					h('div', { className: 'mcx-main' }, h('h2', { className: 'mcx-h1' }, title), h('p', { className: 'mcx-sub' }, subtitleOf(connector, t))),
					h('div', { className: 'mcx-end' }, h(Toggle, { checked: connector.enabled === true, disabled: busy, label: fill(t('switchLabel'), { name: title }), onChange: (next) => run(async () => store.put((await post(`${API}/connectors/toggle${q}`, { enabled: next })).connector))() }))),
				note && h('p', { className: 'mcx-note mcx-bad', role: 'alert' }, note),
				h('div', { className: 'mcx-tabs', role: 'tablist' },
					['overview', 'permissions'].map((key) => h('button', { key, type: 'button', role: 'tab', className: 'mcx-tab', 'aria-selected': tab === key ? 'true' : 'false', onClick: () => setTab(key) }, t(`detail.${key}`)))),
				tab === 'overview' ? overview : permissions);
		}

		// ---- Custom connector form (new, from the marketplace, or edit) ----
		const slug = (text) => String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'connector';
		function uniqueName(base, connectors, self) {
			let name = slug(base);
			let n = 2;
			while (connectors.some((item) => item.name === name && item.id !== self)) {
				const suffix = `-${n++}`;
				name = `${slug(base).slice(0, 32 - suffix.length)}${suffix}`;
			}
			return name;
		}
		/**
		 * Tool namespace for a new connector: the preferred name when it is valid and
		 * free, else a free slug of the fallback text.
		 */
		function freeName(preferred, fallback, connectors, self) {
			if (NAME_PATTERN.test(preferred ?? '') && !connectors.some((item) => item.name === preferred && item.id !== self)) return preferred;
			return uniqueName(preferred || fallback || 'connector', connectors, self);
		}
		const holderOf = (name, connectors, self) => connectors.find((item) => item.name === name && item.id !== self);
		function draftFor(existing, item, connectors = []) {
			if (existing) {
				const headers = Object.entries(existing.headers ?? {}).map(([key, value]) => ({ key, value }));
				return {
					id: existing.id,
					stage: 'details',
					url: existing.url ?? '',
					title: existing.title || existing.name,
					name: existing.name,
					nameTouched: true,
					method: existing.auth === 'oauth' ? 'oauth' : existing.auth === 'github' ? 'github' : 'none',
					key: '',
					headerName: '',
					clientMode: existing.oauthClient?.mode ?? 'auto',
					clientId: existing.oauthClient?.clientId ?? '',
					clientSecret: existing.oauthClient?.clientSecret ?? '',
					scopes: (existing.oauthScopes ?? []).join(' '),
					headers,
					stdio: existing.transport === 'stdio',
					command: existing.command ?? '',
					args: (existing.args ?? []).join('\n'),
					env: Object.entries(existing.env ?? {}).map(([key, value]) => ({ key, value })),
					cwd: existing.cwd ?? '',
					timeout: existing.toolCallTimeoutMs ?? 60000,
					icon: existing.icon ?? '',
					source: existing.source ?? null,
					detected: null,
				};
			}
			return {
				id: null,
				stage: item ? 'details' : 'url',
				url: item?.url ?? '',
				title: item?.title ?? '',
				// A catalog entry usually has no namespace of its own: derive it from the title.
				name: item ? freeName(item.name, item.title || item.id, connectors, null) : '',
				nameTouched: Boolean(item?.name),
				method: item ? item.auth : 'oauth',
				key: '',
				headerName: item?.headerName ?? '',
				clientMode: 'auto',
				clientId: '',
				clientSecret: '',
				scopes: '',
				headers: [],
				stdio: false,
				command: '',
				args: '',
				env: [],
				cwd: '',
				timeout: 60000,
				icon: item?.icon ?? '',
				source: item ? { marketplace: item.key.split('#')[0], id: item.id, marketplaceName: item.marketplaceName } : null,
				detected: null,
			};
		}

		function Rows({ rows, onChange, t, keyLabel }) {
			const set = (index, patch) => onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
			return h('div', { className: 'mcx-field' },
				rows.map((row, index) => h('div', { className: 'mcx-pair', key: index },
					h('input', { className: 'mcx-input', value: row.key, placeholder: keyLabel, spellCheck: false, autoComplete: 'off', onChange: (event) => set(index, { key: event.target.value }) }),
					h('input', { className: 'mcx-input', value: row.value, placeholder: 'value', type: row.value === MASK ? 'password' : 'text', spellCheck: false, autoComplete: 'off', onChange: (event) => set(index, { value: event.target.value }) }),
					h(Btn, { small: true, onClick: () => onChange(rows.filter((_, at) => at !== index)) }, t('form.remove')))),
				h('div', null, h(Btn, { small: true, onClick: () => onChange([...rows, { key: '', value: '' }]) }, t('form.addHeader'))));
		}

		function FormView({ t, editId, setView }) {
			const state = useConnectors();
			const existing = editId ? state.connectors.find((item) => item.id === editId) : undefined;
			const [draft, setDraft] = React.useState(() => draftFor(existing, editId ? null : prefill, state.connectors));
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState(null);
			const [advanced, setAdvanced] = React.useState(Boolean(existing && existing.transport === 'stdio'));
			// The Add button sits below the fold on a long form: bring a new error into view.
			const errorRef = React.useRef(null);
			React.useEffect(() => {
				if (error && errorRef.current) errorRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
			}, [error]);
			React.useEffect(() => {
				if (editId && existing && draft.id === null) setDraft(draftFor(existing, null));
			}, [editId, existing, draft.id]);
			const patch = (next) => setDraft((current) => {
				const merged = { ...current, ...next };
				if (!merged.nameTouched && next.title !== undefined) merged.name = uniqueName(merged.title || 'connector', state.connectors, merged.id);
				return merged;
			});
			const origin = window.location.origin;

			const detect = async () => {
				let url;
				try {
					url = new URL(draft.url.trim());
					if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
				} catch {
					setError(t('form.invalidUrl'));
					return;
				}
				setBusy(true);
				setError(null);
				try {
					const found = await post(`${API}/detect`, { url: url.toString() });
					const method = found.auth === 'oauth' ? 'oauth' : found.auth === 'key' ? 'bearer' : found.auth === 'none' ? 'none' : draft.method;
					const suggested = found.serverInfo?.title || found.serverInfo?.name || url.hostname.replace(/^(www|mcp|api)\./, '').split('.')[0];
					const title = draft.title || (suggested ? suggested.charAt(0).toUpperCase() + suggested.slice(1) : '');
					setDraft((current) => ({
						...current,
						stage: 'details',
						url: url.toString(),
						detected: found,
						method,
						title,
						name: current.nameTouched ? current.name : uniqueName(title || 'connector', state.connectors, current.id),
					}));
				} catch (failure) {
					setDraft((current) => ({ ...current, stage: 'details', detected: { auth: 'unknown', error: messageOf(failure) } }));
				} finally {
					setBusy(false);
				}
			};

			const save = async () => {
				const stdio = draft.stdio;
				if (!draft.title.trim()) return setError(t('form.invalidName'));
				// An untouched namespace follows the name, against the latest connector list.
				const name = draft.nameTouched ? draft.name.trim() : freeName('', draft.title.trim(), state.connectors, draft.id);
				if (!NAME_PATTERN.test(name)) {
					setAdvanced(true);
					return setError(fill(t('form.invalidNamespace'), { name }));
				}
				const holder = holderOf(name, state.connectors, draft.id);
				if (holder) {
					const free = uniqueName(name, state.connectors, draft.id);
					setAdvanced(true);
					setDraft((current) => ({ ...current, name: free, nameTouched: true }));
					return setError(fill(t('form.namespaceTaken'), { name, holder: holder.title || holder.name, free, save: draft.id === null ? t('form.save') : t('form.saveEdit') }));
				}
				if (stdio && !draft.command.trim()) return setError(t('form.invalidCommand'));
				if (!stdio) {
					try {
						new URL(draft.url.trim());
					} catch {
						return setError(t('form.invalidUrl'));
					}
				}
				const isNew = draft.id === null;
				if (isNew && (draft.method === 'bearer' || draft.method === 'header') && !draft.key.trim()) return setError(t('form.invalidKey'));
				if (isNew && draft.method === 'header' && !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(draft.headerName)) return setError(t('form.invalidHeader'));
				if (draft.method === 'oauth' && draft.clientMode === 'custom' && !draft.clientId.trim()) return setError(t('form.invalidClient'));
				const headers = {};
				for (const row of draft.headers) if (row.key.trim()) headers[row.key.trim()] = row.value;
				if (isNew && draft.method === 'bearer') headers.Authorization = `Bearer ${draft.key.trim()}`;
				if (isNew && draft.method === 'header') headers[draft.headerName] = draft.key.trim();
				const env = {};
				for (const row of draft.env) if (row.key.trim()) env[row.key.trim()] = row.value;
				const body = {
					name,
					title: draft.title.trim(),
					icon: draft.icon || undefined,
					source: draft.source ?? undefined,
					transport: stdio ? 'stdio' : 'streamable-http',
					url: stdio ? '' : draft.url.trim(),
					headers: stdio ? {} : headers,
					command: stdio ? draft.command.trim() : '',
					args: stdio ? draft.args.split('\n').map((line) => line.trim()).filter(Boolean) : [],
					env: stdio ? env : {},
					cwd: stdio ? draft.cwd.trim() : '',
					auth: draft.method === 'github' ? 'github' : !stdio && draft.method === 'oauth' ? 'oauth' : 'none',
					oauthScopes: !stdio && draft.method === 'oauth' ? draft.scopes.split(/\s+/).filter(Boolean) : [],
					oauthClient: { mode: draft.clientMode, clientId: draft.clientId.trim(), clientSecret: draft.clientSecret },
					toolCallTimeoutMs: Number(draft.timeout) || 60000,
					enabled: isNew ? true : existing?.enabled !== false,
				};
				setBusy(true);
				setError(null);
				try {
					const data = isNew ? await post(LIST_PATH, body) : await post(`${LIST_PATH}/update?id=${encodeURIComponent(draft.id)}`, body);
					store.put(data.connector);
					prefill = null;
					if (isNew && data.connector.auth === 'oauth') {
						try {
							await signIn(data.connector);
						} catch (failure) {
							setError(fill(t('actionFailed'), { why: messageOf(failure) }));
						}
					}
					setView({ kind: 'server', id: data.connector.id });
				} catch (failure) {
					setError(fill(t('actionFailed'), { why: messageOf(failure) }));
				} finally {
					setBusy(false);
				}
			};

			const found = draft.detected;
			const oauthInfo = found?.oauth;
			const supports = oauthInfo ? [oauthInfo.dynamicRegistration && t('form.supportDcr'), oauthInfo.clientIdMetadata && t('form.supportCimd')].filter(Boolean) : [];
			const methods = ['oauth', 'bearer', 'header', 'none', ...(draft.method === 'github' ? ['github'] : [])];
			const isEdit = draft.id !== null;
			const editingKeyHeaders = isEdit && draft.method !== 'oauth';

			return h('div', { className: 'mcx', 'data-connector-form': draft.stage },
				h('div', { className: 'mcx-top' },
					draft.icon ? h(Icon, { icon: draft.icon, title: draft.title, big: true }) : null,
					h('div', { className: 'mcx-main' }, h('h2', { className: 'mcx-h1' }, isEdit ? fill(t('form.editTitle'), { name: draft.title || draft.name }) : draft.source ? draft.title : t('form.newTitle')))),
				error && h('p', { className: 'mcx-note mcx-bad', role: 'alert', ref: errorRef }, error),
				h('div', { className: 'mcx-form' },
					!draft.stdio && h(Field, { label: t('form.url'), hint: t('form.urlHint') },
						h('input', { className: 'mcx-input mcx-mono', value: draft.url, placeholder: 'https://mcp.example.com/mcp', autoFocus: draft.stage === 'url', spellCheck: false, autoComplete: 'off',
							onChange: (event) => patch({ url: event.target.value, detected: null }), onKeyDown: (event) => { if (event.key === 'Enter' && draft.stage === 'url') void detect(); } })),
					draft.stage === 'url' && h('div', { className: 'mcx-actions' },
						h(Btn, { primary: true, disabled: busy || draft.url.trim() === '', onClick: detect }, busy ? t('form.checking') : t('form.check')),
						h(Btn, { onClick: () => setView({ kind: 'list' }) }, t('form.cancel')),
						h(Btn, { onClick: () => { setAdvanced(true); patch({ stage: 'details', stdio: true, method: 'none' }); } }, t('form.localCommand'))),
					draft.stage === 'details' && h(React.Fragment, null,
						found && h('p', { className: 'mcx-note', 'data-detected': found.auth }, found.auth === 'unknown' ? fill(t('form.detected.unknown'), { why: found.error ?? '' }) : fill(t(`form.detected.${found.auth}`), { status: found.status })),
						h(Field, { label: t('form.name'), hint: t('form.nameHint') },
							h('input', { className: 'mcx-input', value: draft.title, spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ title: event.target.value }) })),
						!draft.stdio && h('div', { className: 'mcx-field' },
							h('span', { className: 'mcx-label' }, t('form.method')),
							h('div', { className: 'mcx-radio', role: 'radiogroup' }, methods.map((method) => h('label', { key: method },
								h('input', { type: 'radio', name: 'mcx-method', checked: draft.method === method, onChange: () => patch({ method }), disabled: method === 'github' }),
								h('span', null, t(`form.methods.${method}`)))))),
						!draft.stdio && !editingKeyHeaders && (draft.method === 'bearer' || draft.method === 'header') && h('div', { className: 'mcx-box' },
							draft.method === 'header' && h(Field, { label: t('form.headerName') },
								h('input', { className: 'mcx-input mcx-mono', value: draft.headerName, placeholder: 'X-API-Key', spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ headerName: event.target.value }) })),
							h(Field, { label: t('form.key') },
								h('input', { className: 'mcx-input mcx-mono', type: 'password', value: draft.key, spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ key: event.target.value }) }))),
						!draft.stdio && draft.method === 'oauth' && h('div', { className: 'mcx-box' },
							h('div', { className: 'mcx-field' },
								h('span', { className: 'mcx-label' }, t('form.client')),
								supports.length > 0 && h('p', { className: 'mcx-hint' }, fill(t('form.supports'), { list: supports.join(', ') })),
								h('div', { className: 'mcx-radio', role: 'radiogroup' }, ['auto', 'dcr', 'cimd', 'custom'].map((mode) => h('label', { key: mode },
									h('input', { type: 'radio', name: 'mcx-client', checked: draft.clientMode === mode, onChange: () => patch({ clientMode: mode }) }),
									h('span', null, t(`form.clients.${mode}`))))),
								h('p', { className: 'mcx-hint' }, fill(t(`form.clientHint.${draft.clientMode}`), { url: draft.clientMode === 'cimd' ? `${origin}/__mcp-connectors/oauth/client.json` : `${origin}/__mcp-connectors/oauth/callback` }))),
							draft.clientMode === 'custom' && h(React.Fragment, null,
								h(Field, { label: t('form.clientId') }, h('input', { className: 'mcx-input mcx-mono', value: draft.clientId, spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ clientId: event.target.value }) })),
								h(Field, { label: t('form.clientSecret') }, h('input', { className: 'mcx-input mcx-mono', type: 'password', value: draft.clientSecret, spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ clientSecret: event.target.value }) }))),
							h(Field, { label: t('form.scopes'), hint: t('form.scopesHint') },
								h('input', { className: 'mcx-input mcx-mono', value: draft.scopes, spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ scopes: event.target.value }) })),
							!isEdit && h('p', { className: 'mcx-hint' }, t('form.signInNow'))),
						!draft.stdio && h('div', { className: 'mcx-field' },
							h('span', { className: 'mcx-label' }, t('form.headers')),
							h(Rows, { rows: draft.headers, onChange: (headers) => patch({ headers }), t, keyLabel: 'Header' }),
							h('p', { className: 'mcx-hint' }, t('form.headersHint'))),
						h('div', null, h(Btn, { small: true, onClick: () => setAdvanced(!advanced) }, `${t('form.advanced')} ${advanced ? '▴' : '▾'}`)),
						advanced && h('div', { className: 'mcx-box' },
							h(Field, { label: t('form.namespace'), hint: t('form.namespaceHint') },
								h('input', { className: 'mcx-input mcx-mono', value: draft.name, spellCheck: false, autoComplete: 'off', onChange: (event) => patch({ name: event.target.value, nameTouched: true }) })),
							!isEdit && h('label', { className: 'mcx-radio' }, h('label', null,
								h('input', { type: 'checkbox', checked: draft.stdio, onChange: (event) => patch({ stdio: event.target.checked, method: event.target.checked ? 'none' : draft.method }) }),
								h('span', null, t('form.localCommand')))),
							draft.stdio && h(React.Fragment, null,
								h(Field, { label: t('form.command') }, h('input', { className: 'mcx-input mcx-mono', value: draft.command, placeholder: 'npx', spellCheck: false, onChange: (event) => patch({ command: event.target.value }) })),
								h(Field, { label: t('form.args') }, h('textarea', { className: 'mcx-textarea', value: draft.args, spellCheck: false, onChange: (event) => patch({ args: event.target.value }) })),
								h('div', { className: 'mcx-field' }, h('span', { className: 'mcx-label' }, t('form.env')), h(Rows, { rows: draft.env, onChange: (env) => patch({ env }), t, keyLabel: 'NAME' })),
								h(Field, { label: t('form.cwd') }, h('input', { className: 'mcx-input mcx-mono', value: draft.cwd, spellCheck: false, onChange: (event) => patch({ cwd: event.target.value }) }))),
							h(Field, { label: t('form.timeout') }, h('input', { className: 'mcx-input', type: 'number', min: 1000, max: 600000, step: 1000, value: draft.timeout, onChange: (event) => patch({ timeout: event.target.value }) }))),
						h('div', { className: 'mcx-actions' },
							h(Btn, { primary: true, disabled: busy, onClick: save, 'data-save': '' }, busy ? t('form.saving') : isEdit ? t('form.saveEdit') : t('form.save')),
							h(Btn, { onClick: () => setView(isEdit ? { kind: 'server', id: draft.id } : { kind: 'list' }) }, t('form.cancel'))))));
		}

		// ---- Marketplace ----
		function MarketView({ t, setView }) {
			const state = useConnectors();
			const [markets] = useMarketplaces();
			const [query, setQuery] = React.useState('');
			const [registry, setRegistry] = React.useState({ status: 'idle', items: [], next: null, error: null });
			React.useEffect(() => {
				const q = query.trim();
				if (q.length < 2) {
					setRegistry({ status: 'idle', items: [], next: null, error: null });
					return undefined;
				}
				let live = true;
				const timer = setTimeout(() => {
					setRegistry((current) => ({ ...current, status: 'loading' }));
					api(`${API}/registry?q=${encodeURIComponent(q)}`).then(
						(data) => { if (live) setRegistry({ status: 'ready', items: data.items ?? [], next: data.nextCursor ?? null, error: null }); },
						(error) => { if (live) setRegistry({ status: 'error', items: [], next: null, error: messageOf(error) }); },
					);
				}, 350);
				return () => { live = false; clearTimeout(timer); };
			}, [query]);
			const more = () => {
				api(`${API}/registry?q=${encodeURIComponent(query.trim())}&cursor=${encodeURIComponent(registry.next)}`).then(
					(data) => setRegistry((current) => ({ status: 'ready', items: [...current.items, ...(data.items ?? [])], next: data.nextCursor ?? null, error: null })),
					(error) => setRegistry((current) => ({ ...current, error: messageOf(error) })),
				);
			};
			const q = query.trim().toLowerCase();
			const matches = (item) => q === '' || `${item.title} ${item.description} ${item.publisher} ${item.url}`.toLowerCase().includes(q);
			const row = (item, marketplace) => h(MarketRow, { key: item.key, item, t, wide: true, added: isAdded(state.connectors, item), onAdd: (it) => addFromMarket(it, marketplace, setView) });
			const sections = [];
			for (const marketplace of markets.list) {
				if (marketplace.error) {
					sections.push(h('p', { key: `${marketplace.url}@${marketplace.ref}-error`, className: 'mcx-note mcx-bad' }, fill(t('market.failed'), { name: marketplace.name, why: marketplace.error })));
					continue;
				}
				const byId = new Map(marketplace.items.map((item) => [item.id, item]));
				const grouped = new Set();
				const groups = q === '' ? marketplace.groups : [];
				for (const group of groups) {
					const items = group.items.map((id) => byId.get(id)).filter(Boolean);
					items.forEach((item) => grouped.add(item.id));
					sections.push(h('section', { key: `${marketplace.url}@${marketplace.ref}-${group.id}`, className: 'mcx-group', 'data-market-group': group.id },
						h('div', { className: 'mcx-head' }, h('h3', { className: 'mcx-h' }, marketplace.builtin ? group.title : `${marketplace.name} · ${group.title}`)),
						h('ul', { className: 'mcx-grid' }, items.map((item) => row(item, marketplace)))));
				}
				const rest = marketplace.items.filter((item) => !grouped.has(item.id) && matches(item));
				if (rest.length > 0) {
					sections.push(h('section', { key: `${marketplace.url}@${marketplace.ref}-all`, className: 'mcx-group', 'data-market-group': 'all' },
						h('div', { className: 'mcx-head' }, h('h3', { className: 'mcx-h' }, q === '' && groups.length > 0 ? `${marketplace.name} · ${t('showAll')}` : marketplace.name)),
						h('ul', { className: 'mcx-grid' }, rest.map((item) => row(item, marketplace)))));
				}
			}
			return h('div', { className: 'mcx', 'data-marketplace': '' },
				h('div', { className: 'mcx-head' },
					h('div', { className: 'mcx-main' }, h('h2', { className: 'mcx-h1' }, t('market.title')), h('p', { className: 'mcx-sub' }, t('market.intro'))),
					h(Btn, { small: true, onClick: () => setView({ kind: 'server', id: PAGE_MANAGE }) }, t('manageMarketplaces'))),
				h('input', { className: 'mcx-input mcx-search', type: 'search', value: query, placeholder: t('market.search'), 'aria-label': t('market.search'), onChange: (event) => setQuery(event.target.value) }),
				markets.status === 'loading' && h('p', { className: 'mcx-note' }, t('market.loading')),
				markets.status === 'error' && h('p', { className: 'mcx-note mcx-bad' }, markets.error),
				...sections,
				markets.status === 'ready' && sections.length === 0 && q !== '' && h('p', { className: 'mcx-note' }, t('market.nothing')),
				h('section', { className: 'mcx-group', 'data-market-group': 'registry' },
					h('div', { className: 'mcx-head' }, h('h3', { className: 'mcx-h' }, t('market.registry'))),
					registry.status === 'idle' && h('p', { className: 'mcx-hint' }, t('market.registryHint')),
					registry.status === 'loading' && registry.items.length === 0 && h('p', { className: 'mcx-note' }, t('market.loading')),
					registry.error && h('p', { className: 'mcx-note mcx-bad' }, registry.error),
					registry.status === 'ready' && registry.items.length === 0 && h('p', { className: 'mcx-note' }, t('market.registryEmpty')),
					registry.items.length > 0 && h('ul', { className: 'mcx-grid' }, registry.items.map((item) => row(item, { name: t('market.registry') }))),
					registry.next && h('div', null, h(Btn, { small: true, onClick: more }, t('market.more')))));
		}

		function ManageView({ t, adding }) {
			const [markets, reload] = useMarketplaces();
			const [form, setForm] = React.useState({ url: '', ref: '', name: '' });
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState(null);
			const add = async () => {
				setBusy(true);
				setError(null);
				try {
					await post(`${API}/marketplace`, form);
					setForm({ url: '', ref: '', name: '' });
					reload(true);
				} catch (failure) {
					setError(messageOf(failure));
				} finally {
					setBusy(false);
				}
			};
			const remove = async (url, ref) => {
				setBusy(true);
				try {
					await post(`${API}/marketplace/delete`, { url, ref });
					reload(true);
				} catch (failure) {
					setError(messageOf(failure));
				} finally {
					setBusy(false);
				}
			};
			return h('div', { className: 'mcx', 'data-marketplaces': '' },
				h('div', { className: 'mcx-main' }, h('h2', { className: 'mcx-h1' }, t('manageMarketplaces')), h('p', { className: 'mcx-sub' }, t('market.manageIntro'))),
				markets.status === 'loading' && h('p', { className: 'mcx-note' }, t('market.loading')),
				h('ul', { className: 'mcx-list' }, markets.list.map((marketplace) => h('li', { key: `${marketplace.url}@${marketplace.ref}`, className: 'mcx-row', 'data-marketplace-row': marketplace.url },
					h(Icon, { title: marketplace.name }),
					h('div', { className: 'mcx-main' },
						h('span', { className: 'mcx-title' }, marketplace.name),
						h('span', { className: 'mcx-desc mcx-mono' }, marketplace.ref ? `${marketplace.url} @ ${marketplace.ref}` : marketplace.url),
						h('span', { className: `mcx-desc${marketplace.error ? ' mcx-bad' : ''}` }, marketplace.error ?? (marketplace.empty ? t('market.noIndex') : fill(t('market.items'), { count: marketplace.items.length })))),
					h('div', { className: 'mcx-end' }, marketplace.builtin ? h('span', { className: 'mcx-pill' }, t('market.builtin')) : h(Btn, { small: true, danger: true, disabled: busy, onClick: () => remove(marketplace.url, marketplace.ref) }, t('market.remove')))))),
				h('div', { className: 'mcx-box mcx-form', 'data-add-marketplace': '' },
					h('h3', { className: 'mcx-h' }, t('addMarketplace')),
					error && h('p', { className: 'mcx-note mcx-bad', role: 'alert' }, error),
					h(Field, { label: t('market.url') }, h('input', { className: 'mcx-input mcx-mono', autoFocus: adding, value: form.url, placeholder: 'https://github.com/owner/repo', spellCheck: false, onChange: (event) => setForm({ ...form, url: event.target.value }) })),
					h(Field, { label: t('market.ref') }, h('input', { className: 'mcx-input mcx-mono', value: form.ref, placeholder: 'main', spellCheck: false, onChange: (event) => setForm({ ...form, ref: event.target.value }) })),
					h(Field, { label: t('market.name') }, h('input', { className: 'mcx-input', value: form.name, onChange: (event) => setForm({ ...form, name: event.target.value }) })),
					h('div', { className: 'mcx-actions' }, h(Btn, { primary: true, disabled: busy || form.url.trim() === '', onClick: add }, t('market.addIt')))));
		}

		// ---- The section: one component that shows the view the tab hands it ----
		function Section({ t, view, setView }) {
			const current = view ?? { kind: 'list' };
			let body;
			if (current.kind === 'new') body = h(FormView, { key: 'new', t, setView });
			else if (current.kind === 'server' && current.id === PAGE_MARKET) body = h(MarketView, { t, setView });
			else if (current.kind === 'server' && current.id.startsWith(PAGE_MANAGE)) body = h(ManageView, { t, adding: current.id.endsWith(':add') });
			else if (current.kind === 'server' && current.id.startsWith('@edit:')) body = h(FormView, { key: current.id, t, editId: current.id.slice(6), setView });
			else if (current.kind === 'server') body = h(DetailView, { key: current.id, t, id: current.id, setView });
			else body = h(ListView, { t, setView });
			return h(React.Fragment, null, h('style', null, CSS), body);
		}

		/** The tab of its own, shown only while dsh's Connectors bundle (the same tab id, ranked first) is off. */
		function OwnTab(props) {
			const t = props.t;
			const page = props.page;
			const view = page === undefined || page === null ? { kind: 'list' } : page === 'new' ? { kind: 'new' } : { kind: 'server', id: String(page).replace(/^server:/, '') };
			const setView = (next) => {
				if (next.kind === 'list') props.closePage?.();
				else if (next.kind === 'new') props.openPage?.('new');
				else props.openPage?.(`server:${next.id}`);
			};
			return h('section', { className: 'mcx', 'data-connectors': 'vertex' },
				view.kind === 'list' && h('div', { className: 'mcx-head' }, h('h3', { className: 'mcx-h' }, t('title')), h(AddMenu, { t, setView })),
				h(Section, { t, view, setView }));
		}

		function apply(ctx) {
			ctx.effect(() => {
				const disposers = DICTIONARIES.map(([locale, dictionary]) => ctx.locale.register(NS, locale, dictionary));
				return () => { for (const dispose of disposers) dispose(); };
			}, 'mcp-connectors: dictionaries');
			const t = ctx.locale.bind(NS);
			const tr = (key, values) => {
				const out = t(key, values);
				return typeof out === 'string' && out !== key ? fill(out, values) : fill(flatten(en)[key] ?? key, values);
			};
			const SectionEntry = (props) => h(Section, { t: tr, view: props.view, setView: props.setView });
			const ActionEntry = (props) => h(AddMenu, { t: tr, setView: props.setView });
			const TabEntry = (props) => h(OwnTab, { ...props, t: tr });
			// Inside dsh's Connectors tab: ours shadows its custom servers section and its add button.
			ctx.slots.inject('connectors.custom', () => ctx.slots.register({ name: 'connectors.custom', priority: -1, locale: NS }, SectionEntry));
			ctx.slots.inject('connectors.actions', () => ctx.slots.register({ name: 'connectors.actions', id: ADD_ACTION, priority: -1, locale: NS }, ActionEntry));
			// Without dsh's Connectors bundle: a Connectors tab of our own. The Plugins page lists every
			// `plugins.tab` entry as a tab, so ours is registered only while no other `connectors` tab exists.
			ctx.slots.inject('plugins.tab', () => {
				let own;
				let syncing = false;
				const sync = () => {
					// A registry that notifies synchronously re-enters here from register()/dispose().
					if (syncing) return;
					syncing = true;
					try {
						syncOnce();
					} finally {
						syncing = false;
					}
				};
				const syncOnce = () => {
					const other = ctx.slots.entries('plugins.tab').some((entry) => entry.options.id === TAB && entry.component !== TabEntry);
					if (other && own !== undefined) {
						const dispose = own;
						own = undefined;
						dispose();
					} else if (!other && own === undefined) {
						own = ctx.slots.register({ name: 'plugins.tab', id: TAB, priority: 1, order: 40, label: () => tr('title'), locale: NS }, TabEntry);
					}
				};
				sync();
				const off = ctx.slots.subscribe('plugins.tab', sync);
				return () => {
					off();
					if (own !== undefined) own();
					own = undefined;
				};
			});
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
