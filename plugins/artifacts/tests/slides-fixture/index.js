/**
 * Test-only probes for tests/slides-runtime.test.mjs: a scripted "Deckhand" that makes real decks
 * with the slides tool. DECK pitch makes a 16:9 deck (cover, cards, big numbers, a chart, a quote,
 * a closing slide), DECK lecture a 4:3 deck built step by step with transitions, RESTYLE edits the
 * pitch; it answers after each tool result. For tests/slides-ds-runtime.test.mjs: DSDECK makes a
 * Markdown deck, DSUSE puts it in a design system (design_system use), DSREAD reads it, DSBUILD
 * sends the edits the test planned (ds.plan): HTML slides drawn by the design system. Never include this bundle in a production profile. No
 * external model request is made.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const inject = ['connection', 'llm', 'sessionController'];

const fence = (json) => '```chart\n' + JSON.stringify(json) + '\n```';

/** The pitch: a story told one idea a slide, in the paper theme. */
export const PITCH = [
  '<!-- bg: invert -->\n# Solar co-op: year one\n## What 212 households built together\n\nNotes: Welcome. One year ago this was a meeting in the school hall; tonight we report back.',
  '# We set out to cut bills, not only carbon\n### Shared roofs\nTwelve school and church roofs, one contract.\n### Fair shares\n- One share for every member\n- Profits come back as credit\n### Local crews\nInstallers hired from the town.',
  '<!-- transition: fade -->\n# The first year in three numbers\n- **212** households joined the co-op\n- **1.4 GWh** generated on shared roofs\n- **\u20ac310** saved per home on average\n\nNotes: Pause after each number. The saving is after the loan repayments.',
  '# Output beat the forecast every quarter\n' + fence({ kind: 'bar', title: 'Output per quarter (MWh)', labels: ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: 'Forecast', values: [260, 380, 420, 250] }, { name: 'Actual', values: [281, 402, 455, 262] }] }) + '\n\nNotes: Q3 was the sunniest on record.',
  '<!-- bg: accent -->\n> We stopped arguing about the bill and started reading the meter together.\n-- Marta Ruiz, member since March',
  '# Year two: storage, more homes, open books\n- Battery storage at the school site\n- Open the waiting list to 150 homes\n- Publish the accounts every month',
  '<!-- bg: invert -->\n# Thank you\n## Questions: coop@example.org',
].join('\n\n---\n\n');

/** The lecture: 4:3, two slides built click by click, transitions. */
export const LECTURE = [
  '# How tides work\n## Physics 101, week 6',
  '<!-- build -->\n<!-- transition: push -->\n# Two bulges, not one\n- The Moon pulls the near side hardest\n- The far side is pulled least, so it lags behind\n- Earth turns under both bulges every day\n\nNotes: Draw the Earth and Moon on the board first. Ask who has seen two high tides in a day.',
  '<!-- build -->\n# Spring and neap tides\n### Spring\nSun and Moon in line: the highest highs.\n### Neap\nAt right angles: the smallest range.',
  '<!-- transition: fade -->\n# Tidal range by port\n' + fence({ kind: 'bar', title: 'Mean spring range (m)', labels: ['Bay of Fundy', 'Saint-Malo', 'Bristol', 'Hamburg'], series: [{ name: 'Range', values: [14.5, 12.2, 12.0, 3.7] }], unit: 'm' }),
  '<!-- bg: muted -->\n# Key terms\n| Term | Meaning |\n|---|---|\n| Spring tide | Large range, Sun and Moon aligned |\n| Neap tide | Small range, at right angles |\n| Tidal range | High water minus low water |',
].join('\n\n---\n\n');

/** The Markdown deck a design system deck starts from (what the person had before HTML slides). */
export const DS_BEFORE = [
  '<!-- bg: invert -->\n# Harbour quarterly review\n## Three moves for the next quarter',
  '# Arrivals grew faster than berths\n### Volume\nShips up a fifth on last year\n### Berths\nTwo new berths, one delayed\n### Waiting\nAverage wait now nine hours',
  '<!-- bg: invert -->\n# Decide, then build\n## Questions: ops@example.org',
].join('\n\n---\n\n');

export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The slides fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  const calls = [];
  const made = {};
  const text = (m) => (Array.isArray(m?.content) ? m.content : []).filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
  let planned = [];
  const call = (id, args, name = 'slides') => [{ type: 'tool-call-delta', index: 0, id, name, argumentsDelta: JSON.stringify(args) }, { type: 'finish', reason: { kind: 'tool-calls' } }];
  const adapter = new class extends LlmAdapter {
    async listModels(provider) { return [{ id: 'deckhand', name: 'Deckhand', provider }]; }
    async resolveModel(provider, model) { return { provider, id: model, name: 'Deckhand', context: { contextWindow: 200_000 } }; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      const tools = options.tools ?? [];
      const messages = options.messages ?? [];
      const last = messages.at(-1);
      const asked = text(messages.findLast((m) => m.role === 'user' && ['user', undefined].includes(m.source?.kind)));
      const slidesTool = tools.find((t) => t.name === 'slides');
      calls.push({ tools: tools.map((t) => t.name), last: last?.role, lastText: text(last).slice(0, 60_000), slidesDescription: slidesTool?.description ?? null });
      if (last?.role === 'tool') {
        try { const r = JSON.parse(text(last)); if (r.artifact?.id && r.artifact?.title) made[r.artifact.title] = r.artifact.id; } catch { /* not JSON */ }
        yield { type: 'text-delta', index: 0, text: 'Done.' };
        yield { type: 'finish', reason: { kind: 'stop' } };
        return;
      }
      if (slidesTool && /DECK pitch/.test(asked)) { yield* call('call-pitch', { action: 'create', title: 'Solar co-op: year one', theme: 'paper', markdown: PITCH, label: 'First draft' }); return; }
      if (slidesTool && /DECK lecture/.test(asked)) { yield* call('call-lecture', { action: 'create', title: 'How tides work', theme: 'midnight', size: '4:3', markdown: LECTURE, label: 'Week 6' }); return; }
      if (slidesTool && /DSDECK/.test(asked)) { yield* call('call-ds-deck', { action: 'create', title: 'Harbour quarterly review', theme: 'midnight', markdown: DS_BEFORE, label: 'Markdown draft' }); return; }
      const ds = /DS(USE|READ|BUILD) (\S+)(?: (\S+))?/.exec(asked);
      if (ds?.[1] === 'USE') { yield* call('call-ds-use', { action: 'use', artifact: ds[2], id: ds[3] }, 'design_system'); return; }
      if (ds?.[1] === 'READ') { yield* call('call-ds-read-' + calls.length, { action: 'read', id: ds[2] }); return; }
      if (ds?.[1] === 'BUILD') { yield* call('call-ds-build-' + calls.length, { action: 'edit', id: ds[2], label: 'In the design system', ops: planned }); return; }
      const pitch = made['Solar co-op: year one'];
      if (slidesTool && /RESTYLE/.test(asked) && pitch) {
        // RESTYLE <slide id>: that slide is built step by step and pushed in.
        yield* call('call-restyle', { action: 'edit', id: pitch, label: 'Steps on the plan', ops: [{ op: 'style_slide', slide: /RESTYLE (\S+)/.exec(asked)?.[1] ?? '', build: true, transition: 'push' }] });
        return;
      }
      yield { type: 'text-delta', index: 0, text: 'OK.' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  ctx.llm.registerAdapter(['slides-fixture'], adapter);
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
    async calls() { return { calls, made }; },
    async 'ds.plan'(body) { planned = Array.isArray(body.ops) ? body.ops : []; return { ok: true }; },
  };
  ctx.connection.fetch.register({ path: '/api/slides-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const body = JSON.parse(await request.text());
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
