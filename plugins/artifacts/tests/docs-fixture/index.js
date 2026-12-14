/**
 * Test-only probes for tests/docs-runtime.test.mjs: a scripted "Quill" that answers the doc
 * editor's asks the way a model following the artifact-doc skill would. "[Doc request at a
 * line]" writes the answer in place of the line; "[Doc edit on a selection]" rewrites the
 * selected blocks; MAKE DOC creates a doc with two tabs. Never include this bundle in a
 * production profile. No external model request is made.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const inject = ['connection', 'llm', 'sessionController'];

export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The docs fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  const calls = [];
  const text = (m) => (Array.isArray(m?.content) ? m.content : []).filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
  const call = (id, args) => [{ type: 'tool-call-delta', index: 0, id, name: 'doc', argumentsDelta: JSON.stringify(args) }, { type: 'finish', reason: { kind: 'tool-calls' } }];
  const adapter = new class extends LlmAdapter {
    async listModels(provider) { return [{ id: 'quill', name: 'Quill', provider }]; }
    async resolveModel(provider, model) { return { provider, id: model, name: 'Quill', context: { contextWindow: 200_000 } }; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      const tools = (options.tools ?? []).map((t) => t.name);
      const messages = options.messages ?? [];
      const last = messages.at(-1);
      const ask = text(messages.findLast((m) => m.role === 'user' && ['user', undefined].includes(m.source?.kind)));
      calls.push({ tools, last: last?.role, lastText: text(last).slice(0, 4000), ask: ask.slice(0, 4000) });
      const n = calls.length;
      if (last?.role === 'user' && tools.includes('doc')) {
        const line = /\(doc id ([0-9a-f-]{36}), block (\S+?)[,)]/.exec(ask);
        if (ask.startsWith('[Doc request at a line]') && line) {
          for (const e of call('line-' + n, { action: 'edit', id: line[1], ops: [{ op: 'replace', block: line[2], markdown: '- Supplier delay on the boat hire\n- Monsoon rain in week two' }], label: 'Risks at the line' })) yield e;
          return;
        }
        const sel = /\(doc id ([0-9a-f-]{36})[^)]*\), the person selected blocks? (\S+?)(?: to (\S+?))?[ ,]/.exec(ask);
        if (ask.startsWith('[Doc edit on a selection]') && sel) {
          const ops = [{ op: 'replace', block: sel[2], markdown: 'Two days, one boat, no rush.' }];
          if (sel[3] && sel[3] !== sel[2]) ops.push({ op: 'delete', block: sel[3] });
          for (const e of call('sel-' + n, { action: 'edit', id: sel[1], ops, label: 'Shorter intro' })) yield e;
          return;
        }
        if (ask.includes('MAKE DOC')) {
          for (const e of call('make-' + n, { action: 'create', title: 'Agent plan', markdown: '# Goal\n\nShip it.\n\n[pending: Risks: what could slip]', tabs: [{ name: 'Sources', markdown: '- [Spec](https://example.com/spec)' }] })) yield e;
          return;
        }
      }
      yield { type: 'text-delta', index: 0, text: last?.role === 'tool' ? 'Done: written in the doc.' : 'OK.' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  ctx.llm.registerAdapter(['docs-fixture'], adapter);
  const actions = {
    async 'session.new'(body) {
      const registry = ctx.get('workspaceRegistry');
      const workspace = await registry.create(body.cwd, 'Chats');
      const sessionId = crypto.randomUUID();
      await ctx.sessionController.create({ sessionId, workspaceId: workspace.id });
      return { sessionId };
    },
    async 'session.prompt'(body) {
      await ctx.sessionController.prompt({ requestId: crypto.randomUUID(), sessionId: body.sessionId, mode: 'queue', content: [{ type: 'text', text: String(body.text) }] }, AbortSignal.timeout(10_000));
      return { ok: true };
    },
    async calls() { return { calls }; },
  };
  ctx.connection.fetch.register({ path: '/api/docs-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const body = JSON.parse(await request.text());
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
