// The "Coder workspace" card of a project page (the harness's Projects, project-memory client.js):
// a pane above Instructions, registered in window.__vxProjectPanes. It reads and acts through this
// bundle's routes (project.js); where they answer 404 (not an admin's dsh, or the plugin is off) the
// card shows nothing. Keep this file ASCII: write other characters as \u escapes.
window.__ModuleLoader__.load({
  id: '@local/coder-devbox',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const {useState, useEffect, useCallback, useRef} = React;
    const BASE = '/api/coder-workspace';
    const CSS = '.vcw-dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none;background:#9ca3af}.vcw-dot.ok{background:#16a34a}.vcw-dot.busy{background:#d97706}.vcw-dot.bad{background:#d4483b}.vcw-line{display:flex;align-items:center;gap:8px;font-size:13px;flex-wrap:wrap}.vcw-kv{display:grid;grid-template-columns:96px minmax(0,1fr);gap:6px 10px;font-size:13px;margin:10px 0}.vcw-kv>span:nth-child(odd){color:var(--dsw-alias-label-secondary,#6b7280)}.vcw-kv>span{overflow-wrap:anywhere}.vcw-apps{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.vcw-apps a{font-size:13px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:8px;padding:6px 10px;text-decoration:none;color:inherit}.vcw-apps a.vcw-main{background:var(--dsw-alias-state-business-primary,#4d6bfe);border-color:var(--dsw-alias-state-business-primary,#4d6bfe);color:#fff;font-weight:500}.vcw-steps{list-style:none;margin:8px 0 0;padding:0;font-size:13px}.vcw-steps li{display:flex;gap:8px;padding:2px 0}.vcw-steps .done{color:#16a34a}.vcw-steps .running{color:var(--dsw-alias-state-business-primary,#4d6bfe)}.vcw-steps .todo{color:var(--dsw-alias-label-secondary,#9ca3af)}.vcw-steps .failed{color:#d4483b}.vcw-bar{height:5px;background:var(--dsw-alias-interactive-bg-active,#eef0f3);border-radius:4px;overflow:hidden;margin-top:8px}.vcw-bar i{display:block;height:100%;background:var(--dsw-alias-state-business-primary,#4d6bfe);transition:width .4s}.vcw-form{display:grid;gap:10px;margin-top:10px}.vcw-form label{display:grid;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}.vcw-form .vcw-check{display:flex;align-items:center;gap:8px;font-size:13px;color:inherit}.vcw-form .vcw-check input{width:auto}.vcw-seg{display:flex;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;overflow:hidden}.vcw-seg button{flex:1;border:0!important;border-radius:0!important;padding:7px 4px!important;font-size:12.5px!important}.vcw-seg button[aria-pressed=true]{background:#eef1ff;color:var(--dsw-alias-state-business-primary,#4d6bfe);font-weight:600}.vcw-err{color:#d4483b;font-size:13px;margin-top:8px;overflow-wrap:anywhere}.vcw-icon{display:inline-flex;vertical-align:-2px;margin-right:6px}.vcw-combo{position:relative;display:grid;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}.vcw-combo input{width:100%;box-sizing:border-box}.vcw-pop{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 4px);background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);max-height:280px;overflow:auto;padding:4px;font-size:13px;color:var(--dsw-alias-label-primary,#111827)}.vcw-opt{display:flex;flex-direction:column;gap:1px;padding:6px 8px;border-radius:7px;cursor:pointer}.vcw-opt[aria-selected=true]{background:var(--dsw-alias-interactive-bg-active,#eef1ff)}.vcw-opt b{font-weight:500;overflow-wrap:anywhere}.vcw-opt small{color:var(--dsw-alias-label-secondary,#6b7280);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vcw-tag{display:inline-block;margin-left:6px;font-size:10.5px;font-weight:500;padding:0 5px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);color:var(--dsw-alias-label-secondary,#6b7280)}.vcw-note{padding:6px 8px;color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px}.vcw-note a{color:var(--dsw-alias-state-business-primary,#4d6bfe)}';
    // The name Coder shows for a template of the list the card or the dev box pane got, else its name.
    const templateName = (list, name) => ((list || []).find((t) => t.name === name) || {}).displayName || name;
    /** A select of Coder templates by the name Coder shows, with the chosen one's description under it. */
    const SELECT = {font: 'inherit', fontSize: 13, padding: '7px 8px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2,#d1d5db)', background: 'var(--dsw-alias-bg-base,#fff)', color: 'inherit'};
    const statusWord = (s) => ({running: 'running', stopped: 'stopped', starting: 'starting', stopping: 'stopping', failed: 'failed'})[s] || s || '';
    /** One of the person's workspaces as an option line: name, template, state. */
    const workspaceLine = (w) => w.name + ' (' + [w.templateDisplayName || w.template, statusWord(w.status)].filter(Boolean).join(', ') + ')';
    function TemplateSelect({id, list, value, onChange, disabled}) {
      const chosen = (list || []).find((t) => t.name === value);
      return h('div', {style: {display: 'grid', gap: 4}},
        h('select', {id, value: chosen ? value : '', disabled, onChange: (e) => onChange(e.target.value), 'data-testid': id, style: SELECT},
          chosen ? null : h('option', {value: ''}, 'Choose a template'),
          (list || []).map((t) => h('option', {key: t.name, value: t.name}, t.displayName))),
        chosen && chosen.description ? h('small', {style: {fontSize: 11.5, color: 'var(--dsw-alias-label-secondary,#6b7280)', lineHeight: 1.4}}, chosen.description) : null);
    }
    async function call(path, input) {
      const response = await fetch(BASE + path, {credentials: 'same-origin', cache: 'no-store', ...(input ? {method: 'POST', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)} : {})});
      let data = null;
      try { data = await response.json(); } catch { /* below */ }
      if (response.status === 404 && !data?.error) return null;
      if (!response.ok) throw new Error(data?.error || 'Request failed (' + response.status + ').');
      return data;
    }
    const repoLabel = (url) => { const m = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(url || ''); return m ? m[1] : (url || 'Empty workspace'); };
    const timeOf = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''; };
    function CoderIcon() { return h('span', {className: 'vcw-icon', 'aria-hidden': true}, h('svg', {width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2}, h('rect', {x: 3, y: 4, width: 18, height: 14, rx: 2}), h('path', {d: 'M8 10l-2 2 2 2M16 10l2 2-2 2M13 9l-2 6'}))); }
    const contextLine = (c, d) => [
      (d ? d.instructions : c.instructions) && c.instructions ? 'instructions' : null,
      c.files.length ? c.files.length + (c.files.length === 1 ? ' file' : ' files') : null,
    ].filter(Boolean).join(', ') || 'no instructions or files';

    // The person's GitHub repositories, from the core's git-workspace bundle (GET /api/git-workspace/repos,
    // answered by their own dsh with their own GitHub token): up to REPO_PAGES pages of 50, loaded once.
    // Resolves {repos, appOnly} or {error}; null where that bundle is absent (the field stays a plain input).
    const REPOS = '/api/git-workspace/repos';
    const REPO_PAGES = 6;
    let reposOnce = null;
    async function getJson(path) {
      const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store'});
      if (response.status === 404) return null;
      let data = null;
      try { data = await response.json(); } catch { /* below */ }
      if (!response.ok) throw new Error(data?.error || 'Request failed (' + response.status + ').');
      return data;
    }
    function loadRepos() {
      if (reposOnce) return reposOnce;
      reposOnce = (async () => {
        try {
          const repos = [];
          for (let page = 1; page <= REPO_PAGES; page++) {
            const d = await getJson(REPOS + '?page=' + page);
            if (d === null) return null;
            for (const r of Array.isArray(d.repos) ? d.repos : []) if (typeof r?.fullName === 'string' && r.fullName) repos.push(r);
            if (!d.hasMore) break;
          }
          // A token from the server's sign-in is a GitHub App token: it sees only the repositories the app is installed on.
          const auth = await getJson('/api/git-workspace/auth').catch(() => null);
          return {repos, appOnly: auth?.via === 'harness-sign-in'};
        } catch (e) {
          reposOnce = null;
          return {error: e.message};
        }
      })();
      return reposOnce;
    }

    /** A repository address field that also lists the person's GitHub repositories as they type; any address can still be typed or pasted. */
    function RepoField({label, value, onChange, placeholder, toUrl, emptyLabel}) {
      const [open, setOpen] = useState(false), [list, setList] = useState(undefined), [active, setActive] = useState(0);
      const boxRef = useRef(null);
      const id = useRef('vcw-' + Math.random().toString(36).slice(2, 8)).current;
      // A failed load is tried again each time the list opens.
      useEffect(() => { if (open && list?.error) setList(undefined); }, [open]);
      useEffect(() => {
        if (!open || list !== undefined) return undefined;
        let off = false;
        void loadRepos().then((d) => { if (!off) setList(d); });
        return () => { off = true; };
      }, [open, list]);
      useEffect(() => {
        if (!open) return undefined;
        const away = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', away);
        return () => document.removeEventListener('mousedown', away);
      }, [open]);
      const q = value.trim().toLowerCase().replace(/^https?:\/\/github\.com\//, '').replace(/^git@github\.com:/, '').replace(/\.git$/, '');
      const repos = list?.repos ?? [];
      const exact = repos.some((r) => toUrl(r.fullName) === value);
      const shown = (exact || q === '' ? repos : repos.filter((r) => r.fullName.toLowerCase().includes(q))).slice(0, 80);
      const options = [{key: '', url: '', name: emptyLabel}, ...shown.map((r) => ({key: r.fullName, url: toUrl(r.fullName), name: r.fullName, repo: r}))];
      const listed = open && list !== null;
      const pick = (o) => { onChange(o.url); setOpen(false); };
      const onKeyDown = (e) => {
        if (e.key === 'Escape') { setOpen(false); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!open) { setOpen(true); return; }
          setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
          return;
        }
        if (e.key === 'Enter' && listed) {
          e.preventDefault();
          // A typed address that matches none of the repositories is kept: Enter only closes the list.
          const o = list?.repos ? options[active] : null;
          if (o && (o.url || value.trim() === '')) pick(o); else setOpen(false);
        }
      };
      return h('div', {className: 'vcw-combo', ref: boxRef},
        h('label', {htmlFor: id}, label),
        h('input', {id, value, placeholder, role: list === null ? undefined : 'combobox', autoComplete: 'off', spellCheck: false, 'aria-expanded': listed, 'aria-controls': id + '-list', 'aria-autocomplete': 'list',
          onFocus: () => setOpen(true), onClick: () => setOpen(true), onKeyDown,
          onChange: (e) => { onChange(e.target.value); setOpen(true); setActive(e.target.value.trim() ? 1 : 0); }}),
        listed ? h('div', {className: 'vcw-pop', id: id + '-list', role: 'listbox', 'aria-label': 'Your GitHub repositories'},
          list === undefined ? h('div', {className: 'vcw-note'}, 'Loading your GitHub repositories\u2026')
            : list.error ? h('div', {className: 'vcw-note', role: 'alert'}, list.error)
              : h(React.Fragment, null,
                options.map((o, i) => h('div', {key: o.key || '(empty)', className: 'vcw-opt', role: 'option', 'aria-selected': i === active, onMouseEnter: () => setActive(i), onMouseDown: (e) => { e.preventDefault(); pick(o); }},
                  h('b', null, o.name, o.repo?.private ? h('span', {className: 'vcw-tag'}, 'Private') : null),
                  o.repo?.description ? h('small', null, o.repo.description) : null)),
                !shown.length && q ? h('div', {className: 'vcw-note'}, 'None of your repositories matches; the address you typed is used as it is.') : null,
                list.appOnly ? h('div', {className: 'vcw-note'}, 'Only the repositories the GitHub app you signed in with can reach are listed. Missing one? ',
                  h('a', {href: 'https://github.com/settings/installations', target: '_blank', rel: 'noopener'}, 'Give the app access on GitHub'), '.') : null)) : null);
    }

    /** Use one of the person's existing workspaces (of a project template) for this project instead. */
    function AdoptForm({data, busy, onAdopt}) {
      const list = data.workspaces || [];
      const [name, setName] = useState('');
      if (!list.length) return null;
      return h('div', {style: {marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 6, minWidth: 0}},
        h('label', {htmlFor: 'vcw-adopt', style: {fontSize: 12, color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, 'Or use one of your existing workspaces'),
        h('div', {style: {display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 8, minWidth: 0}},
          h('select', {id: 'vcw-adopt', 'data-testid': 'vcw-adopt', value: name, disabled: busy, onChange: (e) => setName(e.target.value), style: {...SELECT, width: '100%', minWidth: 0}},
            h('option', {value: ''}, 'Choose a workspace'),
            list.map((w) => h('option', {key: w.name, value: w.name}, workspaceLine(w)))),
          h('button', {className: 'vpj-btn', disabled: busy || !name, onClick: () => onAdopt(name)}, busy ? 'Linking\u2026' : 'Use')),
        h('small', {style: {fontSize: 11.5, color: 'var(--dsw-alias-label-secondary,#6b7280)', lineHeight: 1.4}}, 'It stays as it is in Coder: the project\u2019s instructions and files go in at its next start. Unlinking it later leaves it in Coder.'));
    }
    function CreateForm({data, busy, onCreate}) {
      const d = data.defaults;
      const [open, setOpen] = useState(false);
      const [v, setV] = useState({template: d.template, repoUrl: d.repoUrl, claudeAccount: d.claudeAccount, dotfilesUri: d.dotfilesUri || '', instructions: true, files: true});
      const set = (k, x) => setV((o) => ({...o, [k]: x}));
      const offered = (data.templates || []).some((t) => t.name === v.template);
      const summary = [repoLabel(v.repoUrl), templateName(data.templates, v.template), v.claudeAccount === 'own' ? 'Claude Code on your Claude login' : 'Claude Code on the server\'s model', [v.instructions && data.context.instructions ? 'instructions' : null, v.files && data.context.files.length ? data.context.files.length + (data.context.files.length === 1 ? ' file' : ' files') : null, v.dotfilesUri ? 'dotfiles' : null].filter(Boolean).join(', ')].filter(Boolean).join(' \u00b7 ');
      return h('div', null,
        h('p', null, summary, ' ', h('button', {className: 'vpj-link', style: {padding: 0, color: 'var(--dsw-alias-state-business-primary,#4d6bfe)'}, 'aria-expanded': open, onClick: () => setOpen(!open)}, open ? 'Done' : 'Change')),
        open ? h('div', {className: 'vcw-form'},
          h(RepoField, {label: 'Repository (pick one of yours or type an https or git@ address; empty for an empty workspace)', value: v.repoUrl, onChange: (x) => set('repoUrl', x), placeholder: 'https://github.com/owner/repo.git', toUrl: (n) => 'https://github.com/' + n + '.git', emptyLabel: 'Empty workspace (no repository)'}),
          h('div', null, h('label', {htmlFor: 'vcw-template', style: {display: 'block', fontSize: 12, marginBottom: 4, color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, 'Template (the templates of your Coder that can hold a project)'),
            data.templates && data.templates.length
              ? h(TemplateSelect, {id: 'vcw-template', list: data.templates, value: v.template, onChange: (x) => set('template', x)})
              : h('div', {className: 'vcw-err', role: 'alert', style: {marginTop: 0}}, data.templatesError || 'Your Coder has no template for a project workspace (one made from plugins/coder/templates/docker-dev).')),
          h('div', null, h('div', {style: {fontSize: 12, marginBottom: 4, color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, 'Claude Code account'),
            h('div', {className: 'vcw-seg', role: 'group', 'aria-label': 'Claude Code account'}, [['spark', 'The server\'s model (LiteLLM)'], ['own', 'My Claude login']].map(([value, label]) => h('button', {key: value, type: 'button', 'aria-pressed': v.claudeAccount === value, onClick: () => set('claudeAccount', value)}, label)))),
          h('label', {className: 'vcw-check'}, h('input', {type: 'checkbox', checked: v.instructions, onChange: (e) => set('instructions', e.target.checked)}), 'Project instructions, as CLAUDE.local.md and AGENTS.md'),
          h('label', {className: 'vcw-check'}, h('input', {type: 'checkbox', checked: v.files, onChange: (e) => set('files', e.target.checked)}), (data.context.files.length || 'No') + ' project files in context, in ~/.harness/project/knowledge'),
          h(RepoField, {label: 'Dotfiles repository (optional)', value: v.dotfilesUri, onChange: (x) => set('dotfilesUri', x), placeholder: 'https://github.com/you/dotfiles', toUrl: (n) => 'https://github.com/' + n, emptyLabel: 'No dotfiles'})) : null,
        h('div', {className: 'vpj-bar', style: {marginTop: 10}},
          h('button', {className: 'vpj-primary', disabled: busy || !offered, onClick: () => onCreate(v), style: {flex: 1}}, busy ? 'Creating\u2026' : 'Create workspace')),
        !offered && !open ? h('div', {className: 'vcw-err', role: 'alert'}, data.templatesError || 'Choose a template: Change, Template.') : null);
    }

    function Steps({w}) {
      const done = w.steps.filter((s) => s.state === 'done').length;
      return h('div', null,
        h('div', {className: 'vcw-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': w.steps.length, 'aria-valuenow': done}, h('i', {style: {width: Math.round(done / w.steps.length * 100) + '%'}})),
        h('ul', {className: 'vcw-steps'}, w.steps.map((s, i) => h('li', {key: i, className: s.state}, h('span', {'aria-hidden': true}, s.state === 'done' ? '\u2713' : s.state === 'running' ? '\u25cc' : s.state === 'failed' ? '\u2715' : '\u25cb'), s.label))),
        w.progress ? h(Progress, {p: w.progress}) : null);
    }

    /** Minutes and seconds since an ISO time, as 2:07. */
    const elapsed = (since, now) => { const t = Math.max(0, Math.floor((now - Date.parse(since)) / 1000)); return Number.isFinite(t) ? Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0') : ''; };

    /** What the start does now, the last line Coder logged, and the time it has taken, ticking each second. */
    function Progress({p}) {
      const [now, setNow] = useState(Date.now());
      useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
      return h('div', {className: 'vcw-progress', role: 'status', 'aria-live': 'polite', style: {marginTop: 6, fontSize: 12.5}},
        h('div', {className: 'vcw-line'}, h('span', {style: {fontWeight: 500}}, p.step || 'Working'), p.since ? h('span', {style: {marginLeft: 'auto', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, elapsed(p.since, now)) : null),
        p.detail ? h('div', {style: {fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontSize: 11.5, color: 'var(--dsw-alias-label-secondary,#6b7280)', overflowWrap: 'anywhere', marginTop: 2}}, p.detail) : null);
    }

    function CoderWorkspace({project}) {
      const [data, setData] = useState(undefined), [error, setError] = useState(''), [acting, setActing] = useState(''), [menu, setMenu] = useState(false);
      const alive = useRef(true);
      const load = useCallback(() => call('/state?projectId=' + encodeURIComponent(project.id)).then((d) => { if (alive.current) { setData(d); setError(''); } }).catch((e) => { if (alive.current) { setError(e.message); setData((x) => x === undefined ? null : x); } }), [project.id]);
      const w = data?.workspace;
      const moving = Boolean(w?.busy) || ['starting', 'stopping', 'deleting'].includes(w?.state);
      useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);
      useEffect(() => { const timer = setInterval(() => { if (!document.hidden) void load(); }, moving ? 3000 : 20000); return () => clearInterval(timer); }, [load, moving]);
      const act = async (input) => {
        setActing(input.action); setError(''); setMenu(false);
        try { const d = await call('/act', {projectId: project.id, ...input}); if (d) setData(d); }
        catch (e) { setError(e.message); }
        finally { setActing(''); }
      };
      if (data === null && !error) return null;
      if (data === undefined) return null;
      const head = (right) => h('div', {className: 'vpj-pane-head'}, h('h2', {className: 'vpj-grow'}, h(CoderIcon), 'Coder workspace'), right);
      if (!data) return h('section', {className: 'vpj-pane', 'aria-label': 'Coder workspace'}, h('style', null, CSS), head(null), h('div', {className: 'vcw-err', role: 'alert'}, error));
      const err = error || w?.lastError || w?.error;
      if (!w?.exists) {
        return h('section', {className: 'vpj-pane', 'aria-label': 'Coder workspace'}, h('style', null, CSS), head(null),
          h(CreateForm, {data, busy: acting === 'create', onCreate: (choices) => act({action: 'create', choices})}),
          h(AdoptForm, {data, busy: acting === 'adopt', onAdopt: (workspace) => act({action: 'adopt', workspace})}),
          err ? h('div', {className: 'vcw-err', role: 'alert'}, err) : null);
      }
      const dot = w.state === 'ready' ? 'ok' : moving || w.state === 'starting' ? 'busy' : ['failed', 'scripts_failed'].includes(w.state) ? 'bad' : '';
      const label = {ready: 'Running', starting: 'Starting', stopping: 'Stopping', deleting: 'Deleting', stopped: 'Stopped', failed: 'Failed', scripts_failed: 'Running, with a failed script'}[w.state] || w.state;
      const busyLabel = {start: 'Starting', stop: 'Stopping', apply: 'Restarting with the new instructions', delete: 'Deleting'}[w.busy] || null;
      const showSteps = w.state === 'starting' || (w.busy && w.busy !== 'stop' && w.busy !== 'delete') || w.state === 'failed';
      const ready = w.state === 'ready' || w.state === 'scripts_failed';
      const synced = data.context.current;
      return h('section', {className: 'vpj-pane', 'aria-label': 'Coder workspace', style: ready ? {borderColor: '#c9d2ff', boxShadow: '0 0 0 3px #eef1ff'} : null}, h('style', null, CSS),
        head(h('div', {className: 'vpj-menu'}, h('button', {className: 'vpj-link', 'aria-label': 'Workspace actions', 'aria-expanded': menu, onClick: () => setMenu(!menu)}, '\u22ef'),
          menu ? h('div', {className: 'vpj-menu-list', role: 'menu'},
            w.links?.workspace ? h('button', {role: 'menuitem', onClick: () => { setMenu(false); window.open(w.links.workspace, '_blank', 'noopener'); }}, 'Open in Coder (logs, settings)') : null,
            w.status === 'running' ? h('button', {role: 'menuitem', disabled: Boolean(w.busy), onClick: () => void act({action: 'stop'})}, 'Stop') : h('button', {role: 'menuitem', disabled: Boolean(w.busy), onClick: () => void act({action: 'start'})}, 'Start'),
            h('button', {role: 'menuitem', disabled: Boolean(w.busy), onClick: () => void act({action: 'apply'})}, 'Restart with the current instructions'),
            h('button', {role: 'menuitem', disabled: Boolean(w.busy), onClick: () => void act({action: 'forget'})}, 'Unlink from this project (keep it in Coder)'),
            h('button', {role: 'menuitem', className: 'vpj-danger', disabled: Boolean(w.busy), onClick: () => { if (window.confirm('Delete the workspace ' + w.name + '? Its home folder, with any work not pushed, is deleted too.')) void act({action: 'delete'}); }}, 'Delete workspace')) : null)),
        h('div', {className: 'vcw-line'}, h('span', {className: 'vcw-dot ' + dot}), h('b', null, busyLabel || label), h('span', {className: 'vpj-meta'}, [w.name, w.stack, w.stopsAt ? 'stops at ' + timeOf(w.stopsAt) : null].filter(Boolean).join(' \u00b7 '))),
        showSteps ? h(Steps, {w}) : null,
        !showSteps ? h('div', {className: 'vcw-kv'},
          h('span', null, 'Repository'), h('span', null, repoLabel(w.repoUrl)),
          h('span', null, 'Claude Code'), h('span', null, w.claudeAccount === 'own' ? 'Your Claude login' : 'The server\'s model (LiteLLM)'),
          h('span', null, 'Instructions'), h('span', null, synced === false ? h('span', null, 'Changed since the last start \u00b7 ', h('button', {className: 'vpj-link', style: {padding: 0, color: 'var(--dsw-alias-state-business-primary,#4d6bfe)'}, disabled: Boolean(w.busy) || acting === 'apply', onClick: () => void act({action: 'apply'})}, w.status === 'running' ? 'Apply (restart)' : 'Apply at start')) : 'In sync \u00b7 ' + contextLine(data.context))) : null,
        ready && w.links?.vscode ? h('div', {className: 'vcw-apps'},
          h('a', {className: 'vcw-main', href: w.links.vscode, target: '_blank', rel: 'noopener'}, 'VS Code'),
          h('a', {href: w.links.claude, target: '_blank', rel: 'noopener'}, 'Claude Code'),
          h('a', {href: w.links.terminal, target: '_blank', rel: 'noopener'}, 'Terminal')) : null,
        !ready && !moving && (w.state === 'stopped' || w.state === 'failed') ? h('div', {className: 'vpj-bar', style: {marginTop: 10}}, h('button', {className: 'vpj-primary', style: {flex: 1}, disabled: acting === 'start', onClick: () => void act({action: 'start'})}, w.state === 'failed' ? 'Start again' : 'Start')) : null,
        err ? h('div', {className: 'vcw-err', role: 'alert'}, err) : null);
    }

    // The Settings section of this bundle's page (Plugins, Installed, @local/coder-devbox): dsh's
    // plugins.bundle.config slot. It edits the coder-devbox row through dsh's own settings forms
    // (configForms, volatile fields of index.js Config), so the profile patch is written the dsh way,
    // whichever way the plugin was installed. The token is write-only: dsh never sends it back, and
    // /api/coder-devbox/status says whether one is set and whether Coder takes it.
    const ENTRY = 'coder-devbox';
    const STATUS = '/api/coder-devbox/status';
    const SET_CSS = '.vcs{display:grid;gap:14px;max-width:640px;font-size:14px}.vcs p{margin:0;line-height:1.5}.vcs label{display:grid;gap:4px}.vcs .vcs-name{display:flex;gap:8px;align-items:baseline;font-weight:500}.vcs small{font-weight:400;color:var(--dsw-alias-label-secondary,#6b7280)}.vcs input{font:inherit;padding:7px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#d1d5db);background:transparent;color:inherit;min-width:0}.vcs .vcs-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.vcs .vcs-row input{flex:1}.vcs button{font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#d1d5db);background:transparent;color:inherit;cursor:pointer}.vcs button:disabled{opacity:.5;cursor:default}.vcs button.vcs-primary{background:var(--dsw-alias-state-business-primary,#4d6bfe);border-color:var(--dsw-alias-state-business-primary,#4d6bfe);color:#fff;font-weight:500}.vcs .vcs-hint{font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b7280)}.vcs code{font-size:12.5px}.vcs .vcs-link{font-size:13px;color:var(--dsw-alias-state-business-primary,#4d6bfe);text-decoration:none;justify-self:start}.vcs .vcs-link:hover{text-decoration:underline}';
    const FIELDS = [
      {key: 'url', label: 'Coder address', placeholder: 'https://coder.example.com', hint: 'The address of your Coder deployment.'},
      {key: 'token', label: 'Coder token', secret: true, hint: 'A token of your own Coder account. The plugin acts as that account, on your workspaces only.'},
      {key: 'maxSandboxes', label: 'Max sandboxes', number: true, hint: 'At most this many sandbox workspaces of yours at a time.'},
    ];
    const VARIABLE = {url: 'CODER_URL', token: 'CODER_TOKEN', maxSandboxes: 'CODER_MAX_SANDBOXES'};
    async function readStatus() {
      try {
        const response = await fetch(STATUS, {credentials: 'same-origin', cache: 'no-store'});
        return response.ok ? await response.json() : null;
      } catch { return null; }
    }
    function useForm(forms) {
      const form = forms ? forms.get(ENTRY) : null;
      const subscribe = useCallback((listener) => (form ? form.subscribe(listener) : () => {}), [form]);
      const snapshot = React.useSyncExternalStore(subscribe, () => (form ? form.getSnapshot() : null));
      return {form, state: snapshot};
    }
    function StatusLine({status, ready}) {
      if (!ready) return h('div', {className: 'vcw-line'}, h('span', {className: 'vcw-dot'}), 'Checking\u2026');
      if (status && status.account) return h('div', {className: 'vcw-line', role: 'status'}, h('span', {className: 'vcw-dot ok'}), h('span', {style: {flex: 1, minWidth: 0}}, 'Connected to Coder as ', h('b', null, status.account), '.'));
      if (status && status.error) return h('div', {className: 'vcw-line', role: 'alert'}, h('span', {className: 'vcw-dot bad'}), h('span', {style: {flex: 1, minWidth: 0}}, status.error));
      return h('div', {className: 'vcw-line', role: 'status'}, h('span', {className: 'vcw-dot busy'}), h('span', {style: {flex: 1, minWidth: 0}}, 'Not set up yet: ' + (status && status.url ? 'paste your Coder token' : 'enter the Coder address and your Coder token') + ', then Save. Until then the plugin does nothing.'));
    }
    function makeSettings(forms) {
      return function CoderSettings({view}) {
        const {form, state} = useForm(forms);
        const [edits, setEdits] = useState({});
        const [busy, setBusy] = useState(false);
        const [note, setNote] = useState('');
        const [status, setStatus] = useState(null);
        const [checked, setChecked] = useState(false);
        const refresh = useCallback(async () => { setStatus(await readStatus()); setChecked(true); }, []);
        useEffect(() => { void refresh(); }, [refresh]);
        if (view === 'summary') return 'Coder address and your Coder token.';
        const head = [h('style', {key: 'css'}, CSS + SET_CSS), h('h3', {key: 'h', style: {margin: 0, fontSize: 16}}, 'Settings')];
        if (!form || !state || state.status === 'unavailable') {
          return h('div', {className: 'vcs'}, head,
            h('p', null, 'This dsh does not offer these settings on the page. Set them in the profile patch (entry ', h('code', null, ENTRY), ': url, token, maxSandboxes) or in the environment dsh starts with: ', h('code', null, 'CODER_URL'), ', ', h('code', null, 'CODER_TOKEN'), ', ', h('code', null, 'CODER_MAX_SANDBOXES'), '.'));
        }
        if (state.status === 'loading') return h('div', {className: 'vcs'}, head, h('p', null, 'Loading\u2026'));
        const value = state.value || {};
        const user = state.user && typeof state.user === 'object' ? state.user : {};
        const tokenSet = Boolean(status && status.tokenSet);
        const save = async (ops, done) => {
          setBusy(true); setNote('');
          try {
            const ok = await form.mutate(ops, state.revision);
            if (ok) { setEdits({}); setNote(done || 'Saved. The plugin starts again with it.'); }
            else setNote('dsh refused the change: another edit came first, or a higher layer sets it. Reload the page and try again.');
          } catch (e) { setNote(String((e && e.message) || e)); } finally { setBusy(false); }
          setTimeout(() => { void refresh(); }, 1500);
        };
        const changed = Object.entries(edits).filter(([key, v]) => (FIELDS.find((f) => f.key === key).secret ? v !== '' : true)).map(([key, v]) => {
          const field = FIELDS.find((f) => f.key === key);
          return {op: 'set', path: [key], value: field.number ? Number(v) : String(v).trim()};
        });
        const invalid = changed.some((op) => (op.path[0] === 'maxSandboxes' && !(Number.isInteger(op.value) && op.value > 0)) || (op.path[0] === 'url' && op.value && !/^https?:\/\/[^\s/?#@]+(?::\d+)?\/?$/.test(op.value)));
        const disabled = !state.writable || busy;
        return h('div', {className: 'vcs', 'data-coder-settings': ''}, head,
          h(StatusLine, {status, ready: checked}),
          FIELDS.map((field) => {
            // Coder's page for personal tokens, as the first-setup window links it; Coder signs the person in first and comes back to it.
            const address = String(Object.prototype.hasOwnProperty.call(edits, 'url') ? edits.url : value.url ?? '').trim().replace(/\/+$/, '');
            const tokensUrl = /^https?:\/\/[^\s/?#@]+(?::\d+)?$/.test(address) ? address + '/settings/tokens' : null;
            const own = Object.prototype.hasOwnProperty.call(user, field.key);
            const shown = Object.prototype.hasOwnProperty.call(edits, field.key) ? edits[field.key] : field.secret ? '' : String(value[field.key] ?? '');
            const origin = field.secret ? (tokenSet ? 'set' : 'not set') : String(value[field.key] ?? '') === '' ? 'not set' : '';
            return h('label', {key: field.key},
              h('span', {className: 'vcs-name'}, field.label, origin ? h('small', null, origin) : null),
              h('div', {className: 'vcs-row'},
                h('input', {
                  type: field.secret ? 'password' : field.number ? 'number' : 'text', min: field.number ? 1 : undefined,
                  value: shown, autoComplete: field.secret ? 'new-password' : 'off', spellCheck: false, disabled, 'aria-label': field.label,
                  placeholder: field.secret ? (tokenSet ? 'Set (leave empty to keep it)' : 'Paste your Coder token') : field.placeholder || '',
                  onChange: (e) => setEdits({...edits, [field.key]: e.target.value}),
                }),
                field.secret && tokenSet ? h('button', {type: 'button', disabled, onClick: () => void save([{op: 'set', path: ['token'], value: ''}], 'Token removed. The plugin is off until you set one.')}, 'Remove') : null,
                !field.secret && own ? h('button', {type: 'button', disabled, title: 'Use ' + VARIABLE[field.key] + ' or the default', onClick: () => void save([{op: 'unset', path: [field.key]}])}, 'Default') : null),
              field.secret && tokensUrl ? h('a', {className: 'vcs-link', href: tokensUrl, target: '_blank', rel: 'noopener noreferrer'}, 'Create a token in Coder \u2197') : null,
              h('span', {className: 'vcs-hint'}, field.hint, ' Default: ', h('code', null, VARIABLE[field.key]), ' when dsh starts with it', field.key === 'maxSandboxes' ? ', else 4.' : '.'));
          }),
          h('div', {className: 'vcs-row'},
            h('button', {type: 'button', className: 'vcs-primary', disabled: disabled || !changed.length || invalid, onClick: () => void save(changed)}, busy ? 'Saving\u2026' : 'Save'),
            h('button', {type: 'button', disabled: busy, onClick: () => { setChecked(false); void refresh(); }}, 'Check connection'),
            invalid ? h('span', {className: 'vcs-hint'}, 'The address must be like https://coder.example.com, and Max sandboxes a whole number from 1.') : null,
            note ? h('span', {className: 'vcs-hint', role: 'status'}, note) : null),
          status && status.account ? h('div', {style: {display: 'grid', gap: 6}}, h('span', {className: 'vcs-name'}, 'Dev box'), h(DevboxTemplate)) : null,
          h('p', {className: 'vcs-hint'}, 'Saved in your dsh profile, for you only. The Coder deployment needs the templates of this plugin (Set up Coder, linked in the description).'));
      };
    }

    // The dev box's template: the pane of the Coder dev box's Edit environment dialog (runners'
    // window.__vxManagedEnvPanes) and of the Settings section. GET lists the templates of the person's
    // Coder that can be a dev box; a pick is saved at once and used from the next session start.
    const DEVBOX_TEMPLATES = '/api/coder-devbox/templates';
    const DEVBOX_TEMPLATE = '/api/coder-devbox/devbox-template';
    function DevboxTemplate() {
      const [data, setData] = useState(undefined), [busy, setBusy] = useState(false), [note, setNote] = useState('');
      useEffect(() => {
        let off = false;
        getJson(DEVBOX_TEMPLATES).then((d) => { if (!off) setData(d); }, (e) => { if (!off) setData({error: e.message, templates: []}); });
        return () => { off = true; };
      }, []);
      if (data === null) return null;
      // One select: a new dev box of a template (t:<name>) or one of the person's workspaces (w:<name>).
      const pick = async (value) => {
        const [kind, name] = [value.slice(0, 2), value.slice(2)];
        setBusy(true); setNote('');
        try {
          const response = await fetch(DEVBOX_TEMPLATE, {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(kind === 'w:' ? {workspace: name} : {template: name})});
          const d = await response.json().catch(() => null);
          if (!response.ok) throw new Error((d && d.error) || 'Request failed (' + response.status + ').');
          setData((x) => ({...x, template: d.template, workspace: d.workspace || null}));
          setNote((d.workspace
            ? 'Saved. The next session started here uses your workspace ' + d.workspace
            : 'Saved. The next session started here uses a ' + templateName(data.templates, d.template) + ' workspace')
            + (d.direct === false ? ', reached through Coder.' : '.'));
        } catch (e) { setNote(e.message); } finally { setBusy(false); }
      };
      const list = data ? data.templates || [] : [];
      const mine = data ? data.workspaces || [] : [];
      const value = data && data.workspace && mine.some((w) => w.name === data.workspace) ? 'w:' + data.workspace
        : data && list.some((t) => t.name === data.template) ? 't:' + data.template : '';
      const chosen = value.startsWith('t:') ? list.find((t) => 't:' + t.name === value) : null;
      const small = (text) => h('small', {style: {fontSize: 11.5, color: 'var(--dsw-alias-label-secondary,#6b7280)', lineHeight: 1.4}}, text);
      return h('div', {className: 'vcw-form', style: {marginTop: 0}, 'data-coder-devbox-template': ''},
        h('style', null, CSS),
        h('label', {htmlFor: 'vcw-devbox-template', style: {fontSize: 12, color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, 'Dev box'),
        data === undefined ? h('div', {className: 'vcw-note', style: {padding: 0}}, 'Loading the templates of your Coder\u2026')
          : list.length || mine.length ? h('select', {id: 'vcw-devbox-template', 'data-testid': 'vcw-devbox-template', value, disabled: busy, onChange: (e) => { if (e.target.value) void pick(e.target.value); }, style: SELECT},
            value ? null : h('option', {value: ''}, 'Choose a template or a workspace'),
            list.length ? h('optgroup', {label: 'A dev box made from a template'}, list.map((t) => h('option', {key: t.name, value: 't:' + t.name}, t.displayName))) : null,
            mine.length ? h('optgroup', {label: 'One of your workspaces'}, mine.map((w) => h('option', {key: w.name, value: 'w:' + w.name}, workspaceLine(w)))) : null)
            : h('div', {className: 'vcw-err', role: 'alert', style: {marginTop: 0}}, data.error || 'Your Coder has no template.'),
        chosen && chosen.description ? small(chosen.description) : null,
        list.length || mine.length ? small('A template gets its own dev box workspace, kept when you switch. One of your workspaces is used as it is, in its own folder. Templates on this server\u2019s network (harness-devbox, and the language templates pushed with harness_network) are reached directly, and a workspace of one gets this plugin\u2019s SSH key at its next start; any other template (another Docker host, such as the NAS) is reached through Coder\u2019s own connection.') : null,
        note ? h('div', {className: 'vcw-note', role: 'status', style: {padding: 0}}, note) : null);
    }

    function apply(ctx) {
      const envPanes = window.__vxManagedEnvPanes || (window.__vxManagedEnvPanes = new Map());
      envPanes.set('coder', {Component: DevboxTemplate});
      const panes = window.__vxProjectPanes || (window.__vxProjectPanes = new Map());
      panes.set('coder-workspace', {order: 0, Component: CoderWorkspace});
      window.dispatchEvent(new Event('vx-project-panes'));
      if (!ctx || !ctx.slots) return;
      const register = (c, forms) => c.slots.inject('plugins.bundle.config', () => c.slots.register({name: 'plugins.bundle.config', key: '@local/coder-devbox'}, makeSettings(forms)));
      // configForms is dsh's settings forms service; without it the section says where to set the values.
      if (typeof ctx.inject === 'function') ctx.inject(['configForms'], (sub) => { register(sub, sub.configForms); });
      else register(ctx, null);
    }
    return {inject: ['slots'], apply};
  },
});
