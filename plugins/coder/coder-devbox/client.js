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
    const CSS = '.vcw-dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none;background:#9ca3af}.vcw-dot.ok{background:#16a34a}.vcw-dot.busy{background:#d97706}.vcw-dot.bad{background:#d4483b}.vcw-line{display:flex;align-items:center;gap:8px;font-size:13px;flex-wrap:wrap}.vcw-kv{display:grid;grid-template-columns:96px minmax(0,1fr);gap:6px 10px;font-size:13px;margin:10px 0}.vcw-kv>span:nth-child(odd){color:var(--dsw-alias-label-secondary,#6b7280)}.vcw-kv>span{overflow-wrap:anywhere}.vcw-apps{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.vcw-apps a{font-size:13px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:8px;padding:6px 10px;text-decoration:none;color:inherit}.vcw-apps a.vcw-main{background:var(--dsw-alias-state-business-primary,#4d6bfe);border-color:var(--dsw-alias-state-business-primary,#4d6bfe);color:#fff;font-weight:500}.vcw-steps{list-style:none;margin:8px 0 0;padding:0;font-size:13px}.vcw-steps li{display:flex;gap:8px;padding:2px 0}.vcw-steps .done{color:#16a34a}.vcw-steps .running{color:var(--dsw-alias-state-business-primary,#4d6bfe)}.vcw-steps .todo{color:var(--dsw-alias-label-secondary,#9ca3af)}.vcw-steps .failed{color:#d4483b}.vcw-bar{height:5px;background:var(--dsw-alias-interactive-bg-active,#eef0f3);border-radius:4px;overflow:hidden;margin-top:8px}.vcw-bar i{display:block;height:100%;background:var(--dsw-alias-state-business-primary,#4d6bfe);transition:width .4s}.vcw-form{display:grid;gap:10px;margin-top:10px}.vcw-form label{display:grid;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}.vcw-form .vcw-check{display:flex;align-items:center;gap:8px;font-size:13px;color:inherit}.vcw-form .vcw-check input{width:auto}.vcw-seg{display:flex;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:10px;overflow:hidden}.vcw-seg button{flex:1;border:0!important;border-radius:0!important;padding:7px 4px!important;font-size:12.5px!important}.vcw-seg button[aria-pressed=true]{background:#eef1ff;color:var(--dsw-alias-state-business-primary,#4d6bfe);font-weight:600}.vcw-err{color:#d4483b;font-size:13px;margin-top:8px;overflow-wrap:anywhere}.vcw-icon{display:inline-flex;vertical-align:-2px;margin-right:6px}';
    const STACKS = [['docker-node', 'Node'], ['docker-python', 'Python'], ['docker-go', 'Go'], ['docker-universal', 'Universal']];
    const stackName = (t) => (STACKS.find(([v]) => v === t) || [t, t])[1];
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

    function CreateForm({data, busy, onCreate}) {
      const d = data.defaults;
      const [open, setOpen] = useState(false);
      const [v, setV] = useState({template: d.template, repoUrl: d.repoUrl, claudeAccount: d.claudeAccount, dotfilesUri: d.dotfilesUri || '', instructions: true, files: true});
      const set = (k, x) => setV((o) => ({...o, [k]: x}));
      const summary = [repoLabel(v.repoUrl), stackName(v.template), v.claudeAccount === 'own' ? 'Claude Code on your Claude login' : 'Claude Code on the server\'s model', [v.instructions && data.context.instructions ? 'instructions' : null, v.files && data.context.files.length ? data.context.files.length + (data.context.files.length === 1 ? ' file' : ' files') : null, v.dotfilesUri ? 'dotfiles' : null].filter(Boolean).join(', ')].filter(Boolean).join(' \u00b7 ');
      return h('div', null,
        h('p', null, summary, ' ', h('button', {className: 'vpj-link', style: {padding: 0, color: 'var(--dsw-alias-state-business-primary,#4d6bfe)'}, 'aria-expanded': open, onClick: () => setOpen(!open)}, open ? 'Done' : 'Change')),
        open ? h('div', {className: 'vcw-form'},
          h('label', null, 'Repository (https or git@ address; empty for an empty workspace)', h('input', {value: v.repoUrl, onChange: (e) => set('repoUrl', e.target.value), placeholder: 'https://github.com/owner/repo.git'})),
          h('div', null, h('div', {style: {fontSize: 12, marginBottom: 4, color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, 'Template'),
            h('div', {className: 'vcw-seg', role: 'group', 'aria-label': 'Template'}, STACKS.map(([value, label]) => h('button', {key: value, type: 'button', 'aria-pressed': v.template === value, onClick: () => set('template', value)}, label)))),
          h('div', null, h('div', {style: {fontSize: 12, marginBottom: 4, color: 'var(--dsw-alias-label-secondary,#6b7280)'}}, 'Claude Code account'),
            h('div', {className: 'vcw-seg', role: 'group', 'aria-label': 'Claude Code account'}, [['spark', 'The server\'s model (LiteLLM)'], ['own', 'My Claude login']].map(([value, label]) => h('button', {key: value, type: 'button', 'aria-pressed': v.claudeAccount === value, onClick: () => set('claudeAccount', value)}, label)))),
          h('label', {className: 'vcw-check'}, h('input', {type: 'checkbox', checked: v.instructions, onChange: (e) => set('instructions', e.target.checked)}), 'Project instructions, as CLAUDE.local.md and AGENTS.md'),
          h('label', {className: 'vcw-check'}, h('input', {type: 'checkbox', checked: v.files, onChange: (e) => set('files', e.target.checked)}), (data.context.files.length || 'No') + ' project files in context, in ~/.harness/project/knowledge'),
          h('label', null, 'Dotfiles repository (optional)', h('input', {value: v.dotfilesUri, onChange: (e) => set('dotfilesUri', e.target.value), placeholder: 'https://github.com/you/dotfiles'}))) : null,
        h('div', {className: 'vpj-bar', style: {marginTop: 10}},
          h('button', {className: 'vpj-primary', disabled: busy, onClick: () => onCreate(v), style: {flex: 1}}, busy ? 'Creating\u2026' : 'Create workspace')));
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

    function apply() {
      const panes = window.__vxProjectPanes || (window.__vxProjectPanes = new Map());
      panes.set('coder-workspace', {order: 0, Component: CoderWorkspace});
      window.dispatchEvent(new Event('vx-project-panes'));
    }
    return {inject: ['slots'], apply};
  },
});
