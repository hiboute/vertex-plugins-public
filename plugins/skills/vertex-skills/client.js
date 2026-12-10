/**
 * vertex-skills: Client half, the Skills tab of the Plugins page.
 *
 * A `plugins.tab` entry beside Installed (and Connectors, when that plugin is
 * there) that shows:
 * - your skills (on, off, by you or from a marketplace), a search and a
 *   filter, each with a menu: Try in chat, Rename, Duplicate, Download,
 *   Upload new version, Turn off / on, Delete;
 * - the other skills dsh sees (repository, bundled), read-only;
 * - skills from your marketplaces, with Install, Installed and Update.
 *
 * A skill opens as a page of the tab (the Plugins page draws its crumb):
 * Overview (description, Try in chat, its SKILL.md, developer, source,
 * categories, version) and Files (tree, version picker, viewer with line
 * numbers, Edit, Download). The marketplace and the list of marketplaces are
 * pages too. The Add plugin menu gains Create a skill, Upload a skill and
 * Add a skill marketplace, which open this tab.
 *
 * Everything goes through the Host half (`/api/vertex-skills/*`, index.js).
 * Follows this deployment's bundle conventions: `window.__ModuleLoader__`,
 * en/zh dictionaries, injected services, `--dsw-alias-*` theme tokens, and
 * the dsh primitives when the client exposes them.
 */

window.__ModuleLoader__.load({
	id: '@local/vertex-skills',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useMemo, useCallback, useRef } = React;
		let P = {};
		try { P = require('@deepseek-ai/dsh-client-ui-primitives') ?? {}; } catch { /* plain elements below */ }

		const NS = 'vertex-skills';
		const TAB = 'vertex-skills';
		const API = '/api/vertex-skills';
		/** What an Add plugin menu item asks the tab to open once it shows. */
		let pendingAction = null;
		const listeners = new Set();
		const announce = () => { for (const fn of listeners) fn(); };

		const en = {
			title: 'Skills',
			'add.create': 'Create a skill',
			'add.create.desc': 'Write instructions the agent follows when a task matches.',
			'add.upload': 'Upload a skill',
			'add.upload.desc': 'A .zip or .skill of a skill folder, or its SKILL.md.',
			'add.market': 'Add a skill marketplace',
			'add.market.desc': 'A GitHub repository of skills, read as it is.',
			search: 'Search skills',
			'filter.all': 'All', 'filter.on': 'On', 'filter.off': 'Off',
			add: 'Add', browse: 'Browse marketplace', manage: 'Manage marketplaces',
			yours: 'Your skills', others: 'Other skills dsh sees', fromMarkets: 'From your marketplaces', showAll: 'Show all',
			'yours.empty': 'No skills yet. Create one, upload one, or install one from a marketplace.',
			'others.note': 'From the project, bundled plugins or ~/.agents. Read-only here.',
			skill: 'Skill', byYou: 'By you', uploaded: 'Uploaded', from: 'From {0}',
			on: 'On', off: 'Off', install: 'Install', installed: 'Installed', update: 'Update', installing: 'Installing...',
			overview: 'Overview', files: 'Files', tryIt: 'Try it', tryInChat: 'Try in chat', skillsSection: 'Skill', file: 'File',
			developer: 'Developer', source: 'Source', categories: 'Categories', version: 'Version', updated: 'Updated', invocation: 'Used by',
			'inv.both': 'You (/{0}) and the agent', 'inv.user': 'You only (/{0})', 'inv.model': 'The agent only', 'inv.none': 'Nobody',
			you: 'You', current: 'current', edit: 'Edit', save: 'Save', cancel: 'Cancel', download: 'Download', preview: 'Preview', sourceView: 'Source',
			rename: 'Rename', duplicate: 'Duplicate', uploadVersion: 'Upload new version', turnOff: 'Turn off', turnOn: 'Turn on', delete: 'Delete', restore: 'Restore this version',
			'delete.title': 'Delete {0}?', 'delete.body': 'Its folder and every earlier version are deleted. This cannot be undone.',
			'rename.title': 'Rename skill', 'duplicate.title': 'Duplicate skill', 'name.label': 'Name', 'name.hint': 'Letters, digits, dots, dashes and underscores. You call it with /name.',
			'create.title': 'Create a skill', 'create.description': 'Description', 'create.description.hint': 'What it does and when to use it, in one or two sentences. The agent reads this to decide when to load the skill.',
			'create.body': 'Instructions', 'create.body.hint': 'Markdown. What the agent should do, step by step.', create: 'Create',
			'upload.title': 'Upload a skill', 'upload.version.title': 'Upload a new version of {0}', 'upload.pick': 'Choose a file', 'upload.go': 'Upload', 'upload.replace': 'Replace a skill with the same name',
			'market.title': 'Skill marketplace', 'market.refresh': 'Refresh', 'market.empty': 'No skills here.', 'market.loading': 'Reading marketplaces...', 'market.all': 'All skills', 'market.filter': 'Marketplace',
			'markets.title': 'Marketplaces', 'markets.add': 'Add marketplace', 'markets.url': 'GitHub repository', 'markets.url.hint': 'https://github.com/owner/repo or owner/repo. Private repositories are read with your GitHub sign-in.',
			'markets.ref': 'Branch or tag (optional)', 'markets.name': 'Name (optional)', 'markets.builtin': 'Built in', 'markets.remove': 'Remove', 'markets.note': 'Shared with the connectors marketplace: a repository added here is offered there too.',
			'files.count': 'Files · {0}', 'files.binary': 'Binary file ({0}), not shown.', 'files.versions': 'Versions', loading: 'Loading...', close: 'Close',
			'try.prompt': '/{0} ', saved: '{0} saved. The next message uses it.', revision: 'revision {0}', back: 'Back', updateAvailable: 'Update available', error: 'Something went wrong: {0}',
		};
		const DICTIONARIES = [['en', en], ['zh', en]];

		const CSS = `
.vsk{color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;display:flex;flex-direction:column;gap:20px;padding:4px 0 32px;min-width:0}
.vsk *{box-sizing:border-box}
.vsk-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.vsk-search{flex:1 1 220px;min-width:160px;height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;padding:0 10px;font:inherit;outline:none}
.vsk-search:focus{border-color:var(--dsw-alias-border-l3)}
.vsk-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;overflow:hidden}
.vsk-seg button{border:0;background:transparent;color:var(--dsw-alias-label-secondary);padding:0 10px;height:28px;font:inherit;cursor:pointer}
.vsk-seg button[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vsk-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;white-space:nowrap}
.vsk-btn:hover:not(:disabled):not(.primary){background:var(--dsw-alias-interactive-bg-hover)}
.vsk-btn.primary:hover:not(:disabled){opacity:.88}
.vsk-btn:disabled{opacity:.5;cursor:default}
.vsk-btn.primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary));color:var(--dsw-alias-label-primary-inverted,var(--dsw-alias-bg-base));border-color:transparent}
.vsk-btn.danger{color:var(--dsw-alias-state-error-primary)}
.vsk-icon-btn{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.vsk-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vsk-sec{display:flex;flex-direction:column;gap:6px}
.vsk-sec-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.vsk-sec-head h3{margin:0;font-size:14px;font-weight:600}
.vsk-link{border:0;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;padding:2px 4px;border-radius:6px}
.vsk-link:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.vsk-rows{display:flex;flex-direction:column}
.vsk-row{display:flex;align-items:center;gap:12px;padding:10px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,var(--dsw-alias-border-l2));border-radius:6px;cursor:pointer;min-width:0}
.vsk-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.vsk-row.static{cursor:default}
.vsk-row.static:hover{background:transparent}
.vsk-glyph{flex:none;width:32px;height:32px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.vsk-glyph img{width:20px;height:20px}
.vsk-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.vsk-title{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vsk-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vsk-desc{color:var(--dsw-alias-label-secondary);font-size:12px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.vsk-badge{flex:none;font-size:11px;line-height:16px;padding:1px 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.vsk-badge.on{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,transparent)}
.vsk-badge.warn{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-state-warn-primary))}
.vsk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:0 24px}
.vsk-note{color:var(--dsw-alias-label-tertiary);font-size:12px}
.vsk-err{color:var(--dsw-alias-state-error-primary);font-size:12px;white-space:pre-wrap}
.vsk-menu{position:relative}
.vsk-pop{position:absolute;right:0;top:30px;z-index:50;min-width:200px;padding:4px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));box-shadow:0 8px 24px rgba(0,0,0,.25);display:flex;flex-direction:column}
.vsk-pop button{text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-primary);padding:7px 10px;border-radius:6px;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:2px}
.vsk-pop button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.vsk-pop button.danger{color:var(--dsw-alias-state-error-primary)}
.vsk-pop hr{border:0;border-top:1px solid var(--dsw-alias-border-l2);margin:4px 2px}
.vsk-pop small{color:var(--dsw-alias-label-tertiary);font-size:11px}
.vsk-head{display:flex;align-items:flex-start;gap:14px}
.vsk-head .vsk-glyph{width:52px;height:52px;border-radius:12px}
.vsk-head h2{margin:0;font-size:20px;line-height:26px;font-weight:600;word-break:break-word}
.vsk-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.vsk-tabs button{border:0;background:none;color:var(--dsw-alias-label-secondary);padding:8px 10px;font:inherit;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.vsk-tabs button[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-label-primary)}
.vsk-ov{display:grid;grid-template-columns:minmax(0,1fr) 240px;gap:32px}
@media (max-width:760px){.vsk-ov{grid-template-columns:1fr}}
.vsk-ov h4{margin:0 0 8px;font-size:14px;font-weight:600}
.vsk-facts{display:flex;flex-direction:column;gap:16px}
.vsk-facts dt{color:var(--dsw-alias-label-tertiary);font-size:12px;margin-bottom:4px}
.vsk-facts dd{margin:0;word-break:break-word}
.vsk-chips{display:flex;flex-wrap:wrap;gap:6px}
.vsk-chip{font-size:12px;padding:2px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));border:1px solid var(--dsw-alias-border-l2)}
.vsk-card{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px;display:grid;grid-template-columns:140px 1fr;gap:8px 16px}
.vsk-card .k{color:var(--dsw-alias-label-tertiary)}
.vsk-files{display:grid;grid-template-columns:220px minmax(0,1fr);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;overflow:hidden;min-height:420px}
@media (max-width:760px){.vsk-files{grid-template-columns:1fr}}
.vsk-tree{border-right:1px solid var(--dsw-alias-border-l2);padding:8px;overflow:auto;background:var(--dsw-alias-bg-layer-1)}
.vsk-tree button{display:flex;align-items:center;gap:6px;width:100%;text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-secondary);padding:4px 6px;border-radius:6px;font:inherit;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vsk-tree button[aria-current=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vsk-tree .dir{color:var(--dsw-alias-label-tertiary);padding:4px 6px;font-size:12px}
.vsk-view{display:flex;flex-direction:column;min-width:0}
.vsk-view-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-family:var(--dsw-font-markdown-code-font-family,ui-monospace,monospace);font-size:12px}
.vsk-code{margin:0;padding:10px 0;overflow:auto;max-height:620px;font-family:var(--dsw-font-markdown-code-font-family,ui-monospace,monospace);font-size:12px;line-height:19px;counter-reset:ln}
.vsk-code div{display:flex;white-space:pre-wrap;word-break:break-word;padding-right:12px}
.vsk-code div::before{counter-increment:ln;content:counter(ln);flex:none;width:44px;padding-right:12px;text-align:right;color:var(--dsw-alias-label-tertiary);user-select:none}
.vsk-edit{flex:1;min-height:420px;border:0;outline:none;resize:vertical;background:transparent;color:inherit;font-family:var(--dsw-font-markdown-code-font-family,ui-monospace,monospace);font-size:12px;line-height:19px;padding:10px 12px}
.vsk-select{height:28px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;padding:0 8px}
.vsk-mask{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px}
.vsk-dialog{width:min(560px,100%);max-height:90vh;overflow:auto;border-radius:14px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:20px;display:flex;flex-direction:column;gap:14px;font-size:13px}
.vsk-dialog h3{margin:0;font-size:16px}
.vsk-field{display:flex;flex-direction:column;gap:6px}
.vsk-field label{font-weight:500}
.vsk-field input,.vsk-field textarea{border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;padding:7px 10px;outline:none}
.vsk-field textarea{min-height:160px;font-family:var(--dsw-font-markdown-code-font-family,ui-monospace,monospace);font-size:12px;resize:vertical}
.vsk-field small{color:var(--dsw-alias-label-tertiary)}
.vsk-actions{display:flex;justify-content:flex-end;gap:8px}
.vsk-toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:1001;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:8px 14px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
`;

		// ---- helpers --------------------------------------------------------
		const fill = (text, ...args) => String(text).replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? ''));
		async function api(path, init) {
			const res = await fetch(`${API}/${path}`, { cache: 'no-store', credentials: 'same-origin', ...init, headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.headers ?? {}) } });
			const type = res.headers.get('content-type') ?? '';
			const body = type.includes('json') ? await res.json().catch(() => ({})) : null;
			if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
			return body;
		}
		const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
		const q = (params) => `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString()}`;
		const toBase64 = (file) => new Promise((done, fail) => {
			const reader = new FileReader();
			reader.onload = () => done(String(reader.result).replace(/^data:[^,]*,/, ''));
			reader.onerror = () => fail(reader.error);
			reader.readAsDataURL(file);
		});
		const size = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
		const when = (iso) => { try { return iso ? new Date(iso).toLocaleString() : ''; } catch { return ''; } };
		const repoName = (url) => String(url ?? '').replace(/^https:\/\/github\.com\//, '');
		function sourceLine(t, s) {
			const src = s.source ?? {};
			if (src.kind === 'marketplace') return fill(t('from'), src.publisher || repoName(src.repo));
			if (src.kind === 'upload') return t('uploaded');
			return t('byYou');
		}

		const SkillGlyph = () => h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
			h('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }), h('path', { d: 'M14 3v5h5' }), h('path', { d: 'M9 13h6M9 17h4' }));
		const Dots = () => h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true }, h('circle', { cx: 5, cy: 12, r: 1.6 }), h('circle', { cx: 12, cy: 12, r: 1.6 }), h('circle', { cx: 19, cy: 12, r: 1.6 }));
		const Chevron = () => h('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, 'aria-hidden': true }, h('path', { d: 'm6 9 6 6 6-6' }));
		const Glyph = ({ icon }) => h('span', { className: 'vsk-glyph' }, icon ? h('img', { src: icon, alt: '' }) : h(SkillGlyph));

		/** A small menu: a ⋯ button and its list. */
		function MoreMenu({ items, label, trigger }) {
			const [open, setOpen] = useState(false);
			const ref = useRef(null);
			useEffect(() => {
				if (!open) return undefined;
				const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
				const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
				document.addEventListener('pointerdown', close, true);
				document.addEventListener('keydown', esc, true);
				return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', esc, true); };
			}, [open]);
			return h('span', { className: 'vsk-menu', ref, onClick: (e) => e.stopPropagation() },
				trigger ? h('button', { className: 'vsk-btn primary', 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen(!open) }, trigger, h(Chevron))
					: h('button', { className: 'vsk-icon-btn', 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen(!open) }, h(Dots)),
				open ? h('div', { className: 'vsk-pop', role: 'menu' }, items.filter(Boolean).map((item, i) => (item === '-' ? h('hr', { key: i })
					: h('button', { key: i, role: 'menuitem', className: item.danger ? 'danger' : undefined, onClick: () => { setOpen(false); item.onSelect(); } }, h('span', null, item.label), item.description ? h('small', null, item.description) : null)))) : null);
		}

		function Dialog({ title, onClose, children, footer }) {
			useEffect(() => {
				const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
				document.addEventListener('keydown', esc, true);
				return () => document.removeEventListener('keydown', esc, true);
			}, [onClose]);
			return h('div', { className: 'vsk-mask', onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); } },
				h('div', { className: 'vsk-dialog vsk', role: 'dialog', 'aria-modal': true, 'aria-label': title },
					h('h3', null, title), children, footer ? h('div', { className: 'vsk-actions' }, footer) : null));
		}
		const Field = ({ label, hint, children }) => h('div', { className: 'vsk-field' }, h('label', null, label), children, hint ? h('small', null, hint) : null);

		/** The dialogs, by kind: create, upload, rename, duplicate, delete, market. */
		function Dialogs({ t, dialog, setDialog, done }) {
			const [busy, setBusy] = useState(false);
			const [error, setError] = useState('');
			const [form, setForm] = useState({});
			useEffect(() => { setError(''); setBusy(false); setForm(dialog?.initial ?? {}); }, [dialog]);
			if (!dialog) return null;
			const close = () => setDialog(null);
			const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'file' ? e.target.files?.[0] : e.target.value });
			const run = async (fn) => {
				setBusy(true); setError('');
				try { const out = await fn(); setDialog(null); done?.(out, dialog); } catch (err) { setError(err?.message ?? String(err)); setBusy(false); }
			};
			const footer = (label, fn, opts = {}) => [
				h('button', { key: 'c', className: 'vsk-btn', onClick: close, disabled: busy }, t('cancel')),
				h('button', { key: 'g', className: `vsk-btn ${opts.danger ? 'danger' : 'primary'}`, onClick: () => run(fn), disabled: busy || opts.disabled }, busy ? t('loading') : label),
			];
			const err = error ? h('div', { className: 'vsk-err' }, error) : null;
			switch (dialog.kind) {
				case 'create':
					return h(Dialog, { title: t('create.title'), onClose: close, footer: footer(t('create'), () => post('create', { name: form.name, description: form.description, body: form.body }), { disabled: !form.description }) },
						h(Field, { label: t('name.label'), hint: t('name.hint') }, h('input', { value: form.name ?? '', onChange: set('name'), placeholder: 'email-drafter', autoFocus: true })),
						h(Field, { label: t('create.description'), hint: t('create.description.hint') }, h('input', { value: form.description ?? '', onChange: set('description') })),
						h(Field, { label: t('create.body'), hint: t('create.body.hint') }, h('textarea', { value: form.body ?? '', onChange: set('body') })), err);
				case 'upload': {
					const forName = dialog.name;
					return h(Dialog, { title: forName ? fill(t('upload.version.title'), forName) : t('upload.title'), onClose: close,
						footer: footer(t('upload.go'), async () => post('upload', { name: forName, filename: form.file.name, data: await toBase64(form.file), replace: Boolean(forName || form.replace) }), { disabled: !form.file }) },
						h(Field, { label: t('upload.pick'), hint: t('add.upload.desc') }, h('input', { type: 'file', accept: '.zip,.skill,.md', onChange: set('file') })),
						forName ? null : h('label', { style: { display: 'flex', gap: 8, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: Boolean(form.replace), onChange: set('replace') }), t('upload.replace')), err);
				}
				case 'rename':
				case 'duplicate':
					return h(Dialog, { title: t(`${dialog.kind}.title`), onClose: close, footer: footer(t(dialog.kind === 'rename' ? 'rename' : 'duplicate'), () => post(dialog.kind, { name: dialog.name, to: form.to })) },
						h(Field, { label: t('name.label'), hint: t('name.hint') }, h('input', { value: form.to ?? '', onChange: set('to'), autoFocus: true })), err);
				case 'delete':
					return h(Dialog, { title: fill(t('delete.title'), dialog.name), onClose: close, footer: footer(t('delete'), () => post('delete', { name: dialog.name }), { danger: true }) },
						h('div', null, t('delete.body')), err);
				case 'market':
					return h(Dialog, { title: t('markets.add'), onClose: close, footer: footer(t('markets.add'), () => post('marketplaces', { url: form.url, ref: form.ref, name: form.name }), { disabled: !form.url }) },
						h(Field, { label: t('markets.url'), hint: t('markets.url.hint') }, h('input', { value: form.url ?? '', onChange: set('url'), placeholder: 'owner/repo', autoFocus: true })),
						h(Field, { label: t('markets.ref') }, h('input', { value: form.ref ?? '', onChange: set('ref'), placeholder: 'main' })),
						h(Field, { label: t('markets.name') }, h('input', { value: form.name ?? '', onChange: set('name') })),
						h('div', { className: 'vsk-note' }, t('markets.note')), err);
				default:
					return null;
			}
		}

		// ---- data -------------------------------------------------------------
		function useData(loader, deps) {
			const [state, setState] = useState({ loading: true, data: null, error: '' });
			const [tick, setTick] = useState(0);
			useEffect(() => {
				let alive = true;
				setState((s) => ({ ...s, loading: true }));
				loader().then((data) => alive && setState({ loading: false, data, error: '' }), (error) => alive && setState({ loading: false, data: null, error: error?.message ?? String(error) }));
				return () => { alive = false; };
			}, [...deps, tick]);
			return [state, () => setTick((n) => n + 1)];
		}

		// ---- the tab --------------------------------------------------------
		function SkillsTab(props) {
			const { t, startSession, page, openPage, closePage } = props;
			const [dialog, setDialog] = useState(null);
			const [toast, setToast] = useState('');
			const [version, setVersion] = useState(0);
			const refresh = useCallback(() => setVersion((n) => n + 1), []);
			useEffect(() => { if (!toast) return undefined; const id = setTimeout(() => setToast(''), 3500); return () => clearTimeout(id); }, [toast]);
			// An Add plugin menu item asked for something before this tab showed.
			useEffect(() => {
				const take = () => {
					const action = pendingAction;
					pendingAction = null;
					if (!action) return;
					if (action === 'market') { openPage('markets'); setDialog({ kind: 'market' }); } else setDialog({ kind: action });
				};
				take();
				listeners.add(take);
				return () => { listeners.delete(take); };
			}, [openPage]);
			const act = useMemo(() => ({
				open: (name) => openPage(`skill:${name}`),
				tryIt: (name) => startSession(fill(t('try.prompt'), name)),
				download: (name, v) => { const a = document.createElement('a'); a.href = `${API}/download${q({ name, version: v })}`; a.download = `${name}.zip`; document.body.appendChild(a); a.click(); a.remove(); },
				toggle: async (s) => { try { await post('enabled', { name: s.name, enabled: !s.enabled }); refresh(); } catch (e) { setToast(fill(t('error'), e.message)); } },
				dialog: setDialog,
				toast: setToast,
				refresh,
			}), [openPage, startSession, t, refresh]);
			const onDone = (out, d) => {
				refresh();
				if (d.kind === 'delete' && page === `skill:${d.name}`) closePage();
				else if ((d.kind === 'rename' || d.kind === 'duplicate' || d.kind === 'create' || (d.kind === 'upload' && !d.name)) && out?.name) openPage(`skill:${out.name}`);
			};
			let body;
			if (page?.startsWith('skill:')) body = h(SkillPage, { t, name: page.slice(6), act, version });
			else if (page === 'market') body = h(MarketPage, { t, act, version, openPage });
			else if (page === 'markets') body = h(MarketsPage, { t, act, version });
			else body = h(Home, { t, act, version, openPage });
			return h(React.Fragment, null, h('style', null, CSS), body, h(Dialogs, { t, dialog, setDialog, done: onDone }), toast ? h('div', { className: 'vsk-toast', role: 'status' }, toast) : null);
		}

		function skillMenu(t, act, s) {
			return [
				{ label: t('tryInChat'), onSelect: () => act.tryIt(s.name) },
				'-',
				{ label: t('rename'), onSelect: () => act.dialog({ kind: 'rename', name: s.name, initial: { to: s.name } }) },
				{ label: t('duplicate'), onSelect: () => act.dialog({ kind: 'duplicate', name: s.name, initial: { to: `${s.name}-copy` } }) },
				{ label: t('download'), onSelect: () => act.download(s.name) },
				{ label: t('uploadVersion'), onSelect: () => act.dialog({ kind: 'upload', name: s.name }) },
				'-',
				{ label: s.enabled ? t('turnOff') : t('turnOn'), onSelect: () => act.toggle(s) },
				{ label: t('delete'), danger: true, onSelect: () => act.dialog({ kind: 'delete', name: s.name }) },
			];
		}

		function SkillRow({ t, act, s }) {
			return h('div', { className: 'vsk-row', role: 'button', tabIndex: 0, onClick: () => act.open(s.name), onKeyDown: (e) => { if (e.key === 'Enter') act.open(s.name); } },
				h(Glyph, null),
				h('div', { className: 'vsk-main' }, h('div', { className: 'vsk-title' }, s.title), h('div', { className: 'vsk-sub' }, `${t('skill')} · ${sourceLine(t, s)}`)),
				s.update ? h('span', { className: 'vsk-badge warn' }, t('updateAvailable')) : null,
				h('span', { className: `vsk-badge${s.enabled ? ' on' : ''}` }, s.enabled ? t('on') : t('off')),
				h(MoreMenu, { label: s.title, items: skillMenu(t, act, s) }));
		}

		function MarketCard({ t, act, item, market, onInstalled }) {
			const [busy, setBusy] = useState(false);
			const install = async (e) => {
				e.stopPropagation();
				setBusy(true);
				try {
					const out = await post('install', { marketplace: market.url, ref: market.ref, id: item.id });
					act.toast(`${item.title}: ${item.installed ? t('update') : t('installed')}`);
					onInstalled?.(out);
				} catch (err) { act.toast(fill(t('error'), err.message)); }
				setBusy(false);
			};
			const sub = [t('skill'), item.plugin, item.publisher || repoName(item.repo)].filter(Boolean).join(' · ');
			return h('div', { className: `vsk-row${item.installed ? '' : ' static'}`, onClick: item.installed ? () => act.open(item.installed) : undefined },
				h(Glyph, { icon: item.icon }),
				h('div', { className: 'vsk-main' }, h('div', { className: 'vsk-title' }, item.title), item.description ? h('div', { className: 'vsk-desc' }, item.description) : null, h('div', { className: 'vsk-sub' }, sub)),
				busy ? h('span', { className: 'vsk-badge' }, t('installing'))
					: item.update ? h('button', { className: 'vsk-btn', onClick: install }, t('update'))
						: item.installed ? h('span', { className: 'vsk-badge on' }, t('installed'))
							: h('button', { className: 'vsk-btn', onClick: install }, t('install')));
		}

		function AddMenu({ t, act, openPage }) {
			return h(MoreMenu, { label: t('add'), trigger: t('add'), items: [
				{ label: t('add.create'), description: t('add.create.desc'), onSelect: () => act.dialog({ kind: 'create' }) },
				{ label: t('add.upload'), description: t('add.upload.desc'), onSelect: () => act.dialog({ kind: 'upload' }) },
				'-',
				{ label: t('browse'), onSelect: () => openPage('market') },
				{ label: t('add.market'), description: t('add.market.desc'), onSelect: () => act.dialog({ kind: 'market' }) },
				{ label: t('manage'), onSelect: () => openPage('markets') },
			] });
		}

		function Home({ t, act, version, openPage }) {
			const [query, setQuery] = useState('');
			const [filter, setFilter] = useState('all');
			const [mine] = useData(() => api('list'), [version]);
			const [market, reloadMarket] = useData(() => api('market'), [version]);
			const match = (s) => !query || `${s.title} ${s.name} ${s.description ?? ''}`.toLowerCase().includes(query.toLowerCase());
			const updates = new Set();
			for (const m of market.data?.marketplaces ?? []) for (const i of m.items) if (i.update && i.installed) updates.add(i.installed);
			const skills = (mine.data?.skills ?? []).filter(match).filter((s) => filter === 'all' || (filter === 'on' ? s.enabled : !s.enabled)).map((s) => ({ ...s, update: updates.has(s.name) }));
			const others = (mine.data?.others ?? []).filter(match);
			const offers = [];
			for (const m of market.data?.marketplaces ?? []) for (const i of m.items) if (!i.installed && match(i)) offers.push({ item: i, market: m });
			return h('div', { className: 'vsk' },
				h('div', { className: 'vsk-bar' },
					h('input', { className: 'vsk-search', type: 'search', placeholder: t('search'), 'aria-label': t('search'), value: query, onChange: (e) => setQuery(e.target.value) }),
					h('div', { className: 'vsk-seg', role: 'group' }, ['all', 'on', 'off'].map((f) => h('button', { key: f, 'aria-pressed': filter === f, onClick: () => setFilter(f) }, t(`filter.${f}`)))),
					h('button', { className: 'vsk-btn', onClick: () => openPage('market') }, t('browse')),
					h(AddMenu, { t, act, openPage })),
				h('section', { className: 'vsk-sec' },
					h('div', { className: 'vsk-sec-head' }, h('h3', null, t('yours'))),
					mine.error ? h('div', { className: 'vsk-err' }, mine.error)
						: mine.loading && !mine.data ? h('div', { className: 'vsk-note' }, t('loading'))
							: skills.length ? h('div', { className: 'vsk-rows' }, skills.map((s) => h(SkillRow, { key: s.name, t, act, s })))
								: h('div', { className: 'vsk-note' }, t('yours.empty'))),
				h('section', { className: 'vsk-sec' },
					h('div', { className: 'vsk-sec-head' }, h('h3', null, t('fromMarkets')), h('button', { className: 'vsk-link', onClick: () => openPage('market') }, `${t('showAll')} →`)),
					market.loading && !market.data ? h('div', { className: 'vsk-note' }, t('market.loading'))
						: market.error ? h('div', { className: 'vsk-err' }, market.error)
							: offers.length ? h('div', { className: 'vsk-grid' }, offers.slice(0, 8).map(({ item, market: m }) => h(MarketCard, { key: `${m.url}#${item.id}`, t, act, item, market: m, onInstalled: () => { act.refresh(); reloadMarket(); } })))
								: h('div', { className: 'vsk-note' }, t('market.empty')),
					(market.data?.marketplaces ?? []).filter((m) => m.error).map((m) => h('div', { key: m.url, className: 'vsk-err' }, `${m.name}: ${m.error}`))),
				others.length ? h('section', { className: 'vsk-sec' },
					h('div', { className: 'vsk-sec-head' }, h('h3', null, t('others'))),
					h('div', { className: 'vsk-note' }, t('others.note')),
					h('div', { className: 'vsk-rows' }, others.map((s) => h('div', { key: s.name, className: 'vsk-row static' }, h(Glyph, null),
						h('div', { className: 'vsk-main' }, h('div', { className: 'vsk-title' }, s.name), h('div', { className: 'vsk-desc' }, s.description), h('div', { className: 'vsk-sub' }, [t('skill'), s.source].filter(Boolean).join(' · '))),
						h('button', { className: 'vsk-btn', onClick: () => act.tryIt(s.name) }, t('tryInChat')))))) : null);
		}

		function MarketPage({ t, act, version, openPage }) {
			const [refreshTick, setRefreshTick] = useState(0);
			const [query, setQuery] = useState('');
			const [which, setWhich] = useState('');
			const [market] = useData(() => api(`market${refreshTick ? '?refresh=1' : ''}`), [version, refreshTick]);
			const match = (i) => !query || `${i.title} ${i.description ?? ''} ${i.publisher ?? ''} ${i.plugin ?? ''}`.toLowerCase().includes(query.toLowerCase());
			const lists = (market.data?.marketplaces ?? []).filter((m) => !which || m.url === which);
			return h('div', { className: 'vsk' },
				h('div', { className: 'vsk-sec-head' }, h('h2', { style: { margin: 0, fontSize: 20 } }, t('market.title')),
					h('div', { className: 'vsk-bar' }, h('button', { className: 'vsk-btn', onClick: () => openPage('markets') }, t('manage')), h('button', { className: 'vsk-btn', onClick: () => act.dialog({ kind: 'market' }) }, t('markets.add')), h('button', { className: 'vsk-btn', onClick: () => setRefreshTick((n) => n + 1), disabled: market.loading }, t('market.refresh')))),
				h('div', { className: 'vsk-bar' },
					h('input', { className: 'vsk-search', type: 'search', placeholder: t('search'), value: query, onChange: (e) => setQuery(e.target.value) }),
					h('select', { className: 'vsk-select', 'aria-label': t('market.filter'), value: which, onChange: (e) => setWhich(e.target.value) },
						h('option', { value: '' }, t('filter.all')), (market.data?.marketplaces ?? []).map((m) => h('option', { key: m.url, value: m.url }, m.name)))),
				market.loading && !market.data ? h('div', { className: 'vsk-note' }, t('market.loading')) : null,
				market.error ? h('div', { className: 'vsk-err' }, market.error) : null,
				lists.map((m) => {
					const items = m.items.filter(match);
					const grouped = new Set(m.groups.flatMap((g) => g.items));
					const rest = items.filter((i) => !grouped.has(i.id));
					const card = (i) => h(MarketCard, { key: i.id, t, act, item: i, market: m, onInstalled: () => { act.refresh(); } });
					return h('section', { key: m.url, className: 'vsk-sec' },
						h('div', { className: 'vsk-sec-head' }, h('h3', null, m.name), h('a', { className: 'vsk-link', href: m.url, target: '_blank', rel: 'noreferrer' }, repoName(m.url) + (m.ref ? `@${m.ref}` : ''))),
						m.error ? h('div', { className: 'vsk-err' }, m.error) : null,
						m.groups.map((g) => {
							const gi = g.items.map((id) => items.find((i) => i.id === id)).filter(Boolean);
							return gi.length ? h('div', { key: g.id, className: 'vsk-sec' }, h('div', { className: 'vsk-note' }, g.title), h('div', { className: 'vsk-grid' }, gi.map(card))) : null;
						}),
						rest.length ? h('div', { className: 'vsk-sec' }, m.groups.length ? h('div', { className: 'vsk-note' }, t('market.all')) : null, h('div', { className: 'vsk-grid' }, rest.map(card)))
							: !m.error && !items.length ? h('div', { className: 'vsk-note' }, t('market.empty')) : null);
				}));
		}

		function MarketsPage({ t, act, version }) {
			const [tick, setTick] = useState(0);
			const [list] = useData(() => api('marketplaces'), [version, tick]);
			const remove = async (url, ref) => { try { await post('marketplaces/remove', { url, ref }); setTick((n) => n + 1); act.refresh(); } catch (e) { act.toast(fill(t('error'), e.message)); } };
			return h('div', { className: 'vsk' },
				h('div', { className: 'vsk-sec-head' }, h('h2', { style: { margin: 0, fontSize: 20 } }, t('markets.title')), h('button', { className: 'vsk-btn primary', onClick: () => act.dialog({ kind: 'market' }) }, t('markets.add'))),
				h('div', { className: 'vsk-note' }, t('markets.note')),
				list.error ? h('div', { className: 'vsk-err' }, list.error) : null,
				h('div', { className: 'vsk-rows' }, (list.data?.marketplaces ?? []).map((m) => h('div', { key: m.url, className: 'vsk-row static' }, h(Glyph, null),
					h('div', { className: 'vsk-main' }, h('div', { className: 'vsk-title' }, m.name || repoName(m.url)), h('div', { className: 'vsk-sub' }, `${repoName(m.url)}${m.ref ? ` @ ${m.ref}` : ''}`)),
					m.builtIn ? h('span', { className: 'vsk-badge' }, t('markets.builtin')) : h('button', { className: 'vsk-btn danger', onClick: () => remove(m.url, m.ref ?? '') }, t('markets.remove'))))));
		}

		function SkillPage({ t, name, act, version }) {
			const [tab, setTab] = useState('overview');
			const [state, reload] = useData(() => api(`skill${q({ name })}`), [name, version]);
			const s = state.data;
			if (state.error) return h('div', { className: 'vsk' }, h('div', { className: 'vsk-err' }, state.error));
			if (!s) return h('div', { className: 'vsk' }, h('div', { className: 'vsk-note' }, t('loading')));
			const src = s.source ?? {};
			const invocation = s.userInvocable && s.modelInvocable ? 'inv.both' : s.userInvocable ? 'inv.user' : s.modelInvocable ? 'inv.model' : 'inv.none';
			return h('div', { className: 'vsk' },
				h('div', { className: 'vsk-head' }, h(Glyph, null),
					h('div', { className: 'vsk-main' }, h('h2', null, s.title), h('div', { className: 'vsk-sub' }, sourceLine(t, s))),
					h('span', { className: `vsk-badge${s.enabled ? ' on' : ''}` }, s.enabled ? t('on') : t('off')),
					h(MoreMenu, { label: s.title, items: skillMenu(t, act, s) })),
				h('div', { className: 'vsk-tabs', role: 'tablist' },
					h('button', { role: 'tab', 'aria-selected': tab === 'overview', onClick: () => setTab('overview') }, t('overview')),
					h('button', { role: 'tab', 'aria-selected': tab === 'files', onClick: () => setTab('files') }, fill(t('files.count'), s.files.length))),
				tab === 'overview' ? h('div', { className: 'vsk-ov' },
					h('div', { style: { display: 'flex', flexDirection: 'column', gap: 24, minWidth: 0 } },
						h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: '20px' } }, s.description),
						h('div', null, h('h4', null, t('tryIt')), h('button', { className: 'vsk-btn', onClick: () => act.tryIt(s.name), disabled: !s.enabled }, t('tryInChat'))),
						h('div', null, h('h4', null, t('skillsSection')),
							h('div', { className: 'vsk-card' },
								h('div', { style: { fontWeight: 500 } }, s.name), h('div', { className: 'vsk-desc' }, s.description),
								h('div', { className: 'k' }, t('file')), h('div', null, h('button', { className: 'vsk-link', style: { padding: 0, textDecoration: 'underline' }, onClick: () => setTab('files') }, `skills/${s.name}/SKILL.md`))))),
					h('dl', { className: 'vsk-facts' },
						h('div', null, h('dt', null, t('developer')), h('dd', null, src.kind === 'marketplace' ? src.publisher || repoName(src.repo) : t('you'))),
						src.kind === 'marketplace' ? h('div', null, h('dt', null, t('source')), h('dd', null, h('a', { href: `${src.repo}/tree/${src.ref}/${src.path ?? ''}`, target: '_blank', rel: 'noreferrer', style: { color: 'var(--dsw-alias-link, inherit)' } }, `${repoName(src.repo)}${src.path ? `/${src.path}` : ''}`))) : null,
						h('div', null, h('dt', null, t('invocation')), h('dd', null, fill(t(invocation), s.name))),
						s.categories.length ? h('div', null, h('dt', null, t('categories')), h('dd', null, h('div', { className: 'vsk-chips' }, s.categories.map((c) => h('span', { key: c, className: 'vsk-chip' }, c))))) : null,
						h('div', null, h('dt', null, t('version')), h('dd', null, s.versionLabel ? `${s.versionLabel} (${fill(t('revision'), s.version)})` : `v${s.version}`)),
						s.updatedAt ? h('div', null, h('dt', null, t('updated')), h('dd', null, when(s.updatedAt))) : null))
					: h(FilesTab, { t, s, act, reload }));
		}

		function FilesTab({ t, s, act, reload }) {
			const [ver, setVer] = useState('current');
			const [list] = useData(() => (ver === 'current' ? Promise.resolve(s.files) : versionFiles(s.name, ver)), [s, ver]);
			const files = list.data ?? [];
			const [path, setPath] = useState('SKILL.md');
			useEffect(() => { if (files.length && !files.some((f) => f.path === path)) setPath(files[0].path); }, [files]);
			const [file, reloadFile] = useData(() => api(`file${q({ name: s.name, path, version: ver })}`), [s.name, path, ver, s]);
			const [editing, setEditing] = useState(null);
			const [saving, setSaving] = useState(false);
			const [error, setError] = useState('');
			useEffect(() => { setEditing(null); setError(''); }, [path, ver]);
			const save = async () => {
				setSaving(true); setError('');
				try { await post('file', { name: s.name, path, content: editing }); setEditing(null); reloadFile(); reload(); act.toast(fill(t('saved'), path)); } catch (e) { setError(e.message); }
				setSaving(false);
			};
			const restore = async () => { try { await post('restore', { name: s.name, version: Number(ver) }); setVer('current'); reload(); act.refresh(); } catch (e) { setError(e.message); } };
			// Tree: folders as headings, files indented by depth.
			const rows = [];
			const seenDirs = new Set();
			const ordered = [...files].sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)));
			for (const f of ordered) {
				const parts = f.path.split('/');
				for (let i = 1; i < parts.length; i++) {
					const dir = parts.slice(0, i).join('/');
					if (!seenDirs.has(dir)) { seenDirs.add(dir); rows.push(h('div', { key: `d:${dir}`, className: 'dir', style: { paddingLeft: 6 + (i - 1) * 12 } }, `${parts[i - 1]}/`)); }
				}
				rows.push(h('button', { key: f.path, 'aria-current': f.path === path, style: { paddingLeft: 6 + (parts.length - 1) * 12 }, onClick: () => setPath(f.path), title: `${f.path} (${size(f.size)})` }, parts[parts.length - 1]));
			}
			const current = ver === 'current';
			const text = file.data?.text;
			return h('div', { className: 'vsk-sec', style: { gap: 10 } },
				h('div', { className: 'vsk-bar', style: { justifyContent: 'space-between' } },
					h('select', { className: 'vsk-select', 'aria-label': t('files.versions'), value: ver, onChange: (e) => setVer(e.target.value) },
						h('option', { value: 'current' }, `${s.name} v${s.version} · ${t('current')}`),
						(s.versions ?? []).map((v) => h('option', { key: v.v, value: String(v.v) }, `${s.name} v${v.v} · ${when(v.at)}`))),
					h('div', { className: 'vsk-bar' },
						!current ? h('button', { className: 'vsk-btn', onClick: restore }, t('restore')) : null,
						h('button', { className: 'vsk-btn', onClick: () => act.download(s.name, current ? undefined : ver) }, t('download')),
						current && editing === null && typeof text === 'string' ? h('button', { className: 'vsk-btn primary', onClick: () => setEditing(text) }, t('edit')) : null,
						editing !== null ? h('button', { className: 'vsk-btn', onClick: () => setEditing(null), disabled: saving }, t('cancel')) : null,
						editing !== null ? h('button', { className: 'vsk-btn primary', onClick: save, disabled: saving }, saving ? t('loading') : t('save')) : null)),
				error ? h('div', { className: 'vsk-err' }, error) : null,
				h('div', { className: 'vsk-files' },
					h('nav', { className: 'vsk-tree', 'aria-label': t('files') }, rows),
					h('div', { className: 'vsk-view' },
						h('div', { className: 'vsk-view-bar' }, h('span', null, `/skills/${s.name}/${path}`), file.data ? h('span', null, size(file.data.size)) : null),
						editing !== null ? h('textarea', { className: 'vsk-edit', value: editing, onChange: (e) => setEditing(e.target.value), spellCheck: false, 'aria-label': path })
							: file.error ? h('div', { className: 'vsk-err', style: { padding: 12 } }, file.error)
								: file.data?.binary ? h('div', { className: 'vsk-note', style: { padding: 12 } }, fill(t('files.binary'), size(file.data.size)))
									: typeof text === 'string' ? h('div', { className: 'vsk-code' }, text.replace(/\n$/, '').split('\n').map((line, i) => h('div', { key: i }, line || ' ')))
										: h('div', { className: 'vsk-note', style: { padding: 12 } }, t('loading')))));
		}
		/** The files of an earlier version. */
		async function versionFiles(name, v) {
			const res = await api(`versions${q({ name, version: v })}`);
			return res.files;
		}

		/** One Add plugin menu item: opens the Skills tab with its dialog. */
		function addAction(kind, labelKey, descKey) {
			return function AddSkillAction({ onDismiss, t }) {
				const select = () => {
					onDismiss?.();
					pendingAction = kind;
					const tab = document.querySelector(`[role="tab"][id$="-${TAB}"]`);
					if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
					setTimeout(announce, 0);
				};
				const content = h('span', { style: { display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' } }, h('span', null, t(labelKey)), h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'normal' } }, t(descKey)));
				if (P.MenuItemButton) return h(P.MenuItemButton, { icon: h(SkillGlyph), onSelect: select }, content);
				return h('button', { type: 'button', role: 'menuitem', onClick: select, style: { display: 'flex', gap: 8, width: '100%', padding: '8px 10px', border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' } }, h(SkillGlyph), content);
			};
		}

		function apply(ctx) {
			ctx.effect(() => {
				const disposers = [];
				for (const [locale, dict] of DICTIONARIES) disposers.push(ctx.locale.register(NS, locale, dict));
				return () => { for (const dispose of disposers) dispose(); };
			}, 'vertex-skills: dictionaries');
			const t = ctx.locale.bind(NS);
			const startSession = (prompt) => {
				try { ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' }); } catch (error) { console.error('vertex-skills: could not start a chat', error); }
			};
			const Tab = (props) => h(SkillsTab, { ...props, t, startSession });
			ctx.effect(() => ctx.slots.inject('plugins.tab', () => ctx.slots.register({ name: 'plugins.tab', id: TAB, label: () => t('title'), order: 20, locale: NS }, Tab)), 'vertex-skills: tab');
			for (const [id, kind, label, desc] of [['create-skill', 'create', 'add.create', 'add.create.desc'], ['upload-skill', 'upload', 'add.upload', 'add.upload.desc'], ['add-skill-market', 'market', 'add.market', 'add.market.desc']]) {
				const Item = addAction(kind, label, desc);
				ctx.effect(() => ctx.slots.inject('plugins.add.actions', () => ctx.slots.register({ name: 'plugins.add.actions', id, locale: NS }, (props) => h(Item, { ...props, t }))), `vertex-skills: ${id}`);
			}
		}

		return { inject: ['slots', 'locale', 'uiWorkspace'], apply };
	},
});
