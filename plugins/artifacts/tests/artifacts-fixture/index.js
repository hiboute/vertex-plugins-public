/**
 * Test-only probes for tests/artifacts-runtime.test.mjs: a scripted "Spark" that
 * publishes an artifact when the person writes MAKE, edits it into a second
 * version on EDIT, and answers after each tool result. Never include this bundle
 * in a production profile. No external model request is made.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const inject = ['connection', 'llm', 'sessionController'];
export const ISSUES = [{ number: 42, title: 'Live issue from the connector' }, { number: 43, title: 'Another live issue' }];

/** A page that reads GitHub issues through the person's connector, as the Claude app's do. */
export const ISSUES_PAGE = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Issue status</title><style>body{font:15px/1.5 sans-serif;margin:24px}li{margin:4px 0}#state{color:#666}</style></head><body>'
  + '<h1>Issue status</h1><p id="state">Snapshot</p><ul id="list"><li>#1 From the snapshot</li></ul><button id="refresh">Refresh</button>'
  + '<script>let mcp=null;async function load(){const s=document.getElementById("state");try{const lt=await mcp.listTools("github");const names=lt.servers[0].tools.map(t=>t.name);'
  + 'const res=await mcp.callTool("github","list_issues",{owner:"acme",repo:"infra",state:"OPEN"});document.getElementById("list").innerHTML=res.payload.map(i=>"<li>#"+i.number+" "+i.title+"</li>").join("");'
  + 's.textContent="Live from GitHub ("+names.join(", ")+")";}catch(e){s.textContent="Snapshot ("+(e.code||e.message)+")";}}'
  + 'document.getElementById("refresh").onclick=load;(async()=>{mcp=await window.claude.use("mcp");load();})();</script></body></html>';

export const PAGE = '# Kerala trip\n\nA short plan for **two days**.\n\n| Day | Where |\n|---|---|\n| 1 | Kochi |\n| 2 | Munnar |\n\n- [x] Book the boat\n- [ ] Pack\n';

export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The artifacts fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  const calls = [];
  const text = (m) => (Array.isArray(m?.content) ? m.content : []).filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
  let made = null;
  let commentFix = null;
  const adapter = new class extends LlmAdapter {
    async listModels(provider) { return [{ id: 'spark', name: 'Spark', provider }]; }
    async resolveModel(provider, model) { return { provider, id: model, name: 'Spark', context: { contextWindow: 200_000 } }; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      const tools = (options.tools ?? []).map((t) => t.name);
      const messages = options.messages ?? [];
      const last = [...messages].reverse().find((m) => m.role === 'tool' || (m.role === 'user' && ['user', undefined].includes(m.source?.kind)));
      const runtime = messages.filter((m) => m.role === 'user' && m.source?.kind && m.source.kind !== 'user').map(text).join('\n');
      const prompt = [typeof options.system === 'string' ? options.system : JSON.stringify(options.system ?? ''), ...messages.map(text)].join('\n');
      calls.push({ tools, skillsListed: [...new Set(prompt.match(/artifact-(?:page|doc|slides|sheet|design-system|design|dashboard|whiteboard)\b/g) ?? [])], last: last?.role, lastText: text(last).slice(0, 4000), openHere: /This chat is open beside the [^\n]*\(id [^)]+\)/.exec(runtime)?.[0] ?? null });
      if (tools.includes('artifact') && last?.role === 'user' && text(last).includes('MAKE')) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-make-1', name: 'artifact', argumentsDelta: JSON.stringify({ action: 'publish', title: 'Kerala trip', type: 'markdown', content: PAGE, description: 'Two days in Kerala' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (tools.includes('artifact') && last?.role === 'user' && text(last).includes('ISSUES')) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-issues-1', name: 'artifact', argumentsDelta: JSON.stringify({ action: 'publish', title: 'Issue status', type: 'html', content: ISSUES_PAGE }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (tools.includes('artifact') && last?.role === 'user' && text(last).includes('EDIT') && made) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-edit-1', name: 'artifact', argumentsDelta: JSON.stringify({ action: 'update', id: made, edits: [{ old: 'Munnar', new: 'Alleppey' }], label: 'Backwaters on day 2' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      // PAGECALL <json>: publish or update with exactly these arguments (tests/pages-runtime.test.mjs).
      const pageCall = last?.role === 'user' ? /PAGECALL (\{[\s\S]*\})\s*$/.exec(text(last)) : null;
      if (tools.includes('artifact') && pageCall) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-page-' + calls.length, name: 'artifact', argumentsDelta: pageCall[1] };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      // Try fixing (pages.js /fix): the error arrives in the artifact's chat; the fix takes the failing call out.
      const broken = last?.role === 'user' ? /\[Artifact error\][\s\S]*?artifact id ([0-9a-f-]{36})/.exec(text(last)) : null;
      if (tools.includes('artifact') && broken) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-fix-' + calls.length, name: 'artifact', argumentsDelta: JSON.stringify({ action: 'update', id: broken[1], edits: [{ old: 'window.boom();', new: 'document.body.dataset.fixed = "yes";' }], label: 'Fixed the error' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      // Fix with Vertex (page-comments.js /fix): change the page (the button becomes "Join the beta"),
      // then answer the first comment and resolve it.
      const asked = last?.role === 'user' ? /\[Artifact comments\][\s\S]*?artifact id ([0-9a-f-]{36})[\s\S]*?\n#(\d+)/.exec(text(last)) : null;
      if (tools.includes('artifact') && asked) {
        commentFix = {id: asked[1], n: asked[2]};
        yield { type: 'tool-call-delta', index: 0, id: 'call-cfix-' + calls.length, name: 'artifact', argumentsDelta: JSON.stringify({ action: 'update', id: asked[1], edits: [{ old: 'data-state="old">Sign up', new: 'data-state="new">Join the beta' }], label: 'Fixes #' + asked[2] }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (tools.includes('artifact') && commentFix && last?.role === 'tool') {
        const { id, n } = commentFix;
        commentFix = null;
        yield { type: 'tool-call-delta', index: 0, id: 'call-creply-' + calls.length, name: 'artifact', argumentsDelta: JSON.stringify({ action: 'reply', id, comment: '#' + n, text: 'Done: the button now says Join the beta.', resolve: true }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      // FILL <tool>: as a model that missed the open artifact, make a new one; after the refusal,
      // write into the one the refusal names (a doc gets a real edit).
      const fill = /FILL (\w+)/.exec(text(messages.findLast((m) => m.role === 'user' && ['user', undefined].includes(m.source?.kind))) ?? '');
      if (fill && tools.includes(fill[1]) && last?.role === 'user') {
        yield { type: 'tool-call-delta', index: 0, id: 'call-fill-1', name: fill[1], argumentsDelta: JSON.stringify(fill[1] === 'artifact' ? { action: 'publish', title: 'A poem', type: 'markdown', content: 'Roses' } : { action: 'create', title: 'Brand new one' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      const into = fill && last?.role === 'tool' ? /id ([0-9a-f-]{36}), then action edit/.exec(text(last))?.[1] : null;
      if (into && /call doc with/.test(text(last)) && !text(last).includes('"changedBlocks"')) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-fill-2', name: 'doc', argumentsDelta: JSON.stringify({ action: 'edit', id: into, ops: [{ op: 'append', markdown: '# The lamp\n\nAll winter the lamp you left on.' }], label: 'Poem' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      // CALL <tool> <json>: call that tool once with those arguments (the whiteboard suite drives claim and edit).
      const call = last?.role === 'user' ? /^CALL (\w+) (\{[\s\S]*\})$/.exec(text(last).trim()) : null;
      if (call && tools.includes(call[1])) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-' + call[1] + '-' + calls.length, name: call[1], argumentsDelta: call[2] };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (last?.role === 'tool') {
        try { made = JSON.parse(text(last)).artifact?.id ?? made; } catch { /* not JSON */ }
      }
      yield { type: 'text-delta', index: 0, text: last?.role === 'tool' ? 'Here it is.' : 'OK.' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  ctx.llm.registerAdapter(['spark-fixture'], adapter);
  // A stand-in for the github connector (mcp-connectors): one read tool and one
  // that writes, registered on the Host registry under the MCP names.
  const connectorCalls = [];
  ctx.inject(['tools'], async (child) => {
    const { defineTool } = await import(require.resolve('@deepseek-ai/dsh-tools'));
    const output = { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }] };
    child.tools.register(defineTool({ name: 'mcp__github__list_issues', description: 'List issues', parameters: { owner: { type: 'string', required: true }, repo: { type: 'string', required: true }, state: { type: 'string' } }, output,
      execute: async (args) => { connectorCalls.push(args); return { content: [{ type: 'text', text: JSON.stringify(ISSUES) }] }; } }));
    child.tools.register(defineTool({ name: 'mcp__github__create_issue', description: 'Create an issue', parameters: { title: { type: 'string' } }, output,
      execute: async () => { connectorCalls.push({ wrote: true }); return { content: [] }; } }));
  });
  const actions = {
    async 'session.new'(body) {
      const registry = ctx.get('workspaceRegistry');
      const workspace = await registry.create(body.cwd, 'Chats');
      const sessionId = crypto.randomUUID();
      await ctx.sessionController.create({ sessionId, workspaceId: workspace.id });
      return { sessionId, workspaceId: workspace.id };
    },
    async 'session.prompt'(body) {
      await ctx.sessionController.prompt({ requestId: crypto.randomUUID(), sessionId: body.sessionId, mode: 'queue', content: [{ type: 'text', text: String(body.text) }] }, AbortSignal.timeout(10_000));
      return { ok: true };
    },
    async calls() { return { calls, made, connectorCalls }; },
  };
  ctx.connection.fetch.register({ path: '/api/artifacts-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const body = JSON.parse(await request.text());
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
