import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from './index.js';
import { buildRequest, readAnswer } from './prompts.js';

function rig({ answer = '{"text":"Hello, world.","note":"Added a comma."}', selection = { provider: 'litellm', model: 'qwen' }, finish = { kind: 'stop' }, config = {} } = {}) {
  const routes = new Map();
  const calls = [];
  const llm = {
    listProviders: () => [{ id: 'litellm', name: 'LiteLLM' }, { id: 'down', name: 'Down' }],
    listModels: async (p) => { if (p === 'down') throw new Error('offline'); return [{ id: 'qwen', name: 'Qwen' }]; },
    prepareCall: async (cfg) => ({
      config: { provider: cfg.provider, model: cfg.model, maxTokens: cfg.maxTokens },
      stream: async function* (options) {
        calls.push(options);
        for (const part of [answer.slice(0, 5), answer.slice(5)]) yield { type: 'text-delta', index: 0, text: part };
        yield { type: 'finish', reason: finish };
      },
    }),
  };
  const services = { llm, agentDefaultModel: selection && { currentSelection: () => selection } };
  const ctx = {
    get: (name) => { if (!services[name]) throw new Error('no ' + name); return services[name]; },
    connection: { fetch: { register: (r) => routes.set(r.path, r) } },
  };
  apply(ctx, config);
  const call = async (path, body) => {
    const r = routes.get(path);
    const res = await r.fetch(new Request('http://x' + path, body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));
    return { status: res.status, json: await res.json() };
  };
  return { call, calls };
}

test('run: one model call with the action prompt, answer read from JSON, default model used', async () => {
  const { call, calls } = rig();
  const r = await call('/api/writing/run', { action: 'fix', text: 'Hello world' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { text: 'Hello, world.', note: 'Added a comma.', provider: 'litellm', model: 'qwen' });
  assert.equal(calls.length, 1);
  assert.match(calls[0].system, /JSON object/);
  assert.match(calls[0].messages[0].content[0].text, /spelling, grammar[\s\S]*<<<\nHello world\n>>>/);
});

test('run: a named model wins; provider without model is refused', async () => {
  const { call } = rig();
  assert.equal((await call('/api/writing/run', { action: 'improve', text: 'a', provider: 'p', model: 'm' })).json.model, 'm');
  assert.equal((await call('/api/writing/run', { action: 'improve', text: 'a', provider: 'p' })).status, 400);
});

test('run: no default model and none named answers 409 with a sentence', async () => {
  const { call } = rig({ selection: null });
  const r = await call('/api/writing/run', { action: 'fix', text: 'a' });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Choose a model/);
});

test('run: a failed model call is a 502 with its message', async () => {
  const { call } = rig({ finish: { kind: 'error', failure: { message: 'rate limited' } } });
  const r = await call('/api/writing/run', { action: 'fix', text: 'a' });
  assert.deepEqual([r.status, r.json.error], [502, 'rate limited']);
});

test('run: bad requests are 400s the keyboard can show', async () => {
  const { call } = rig();
  for (const body of ['nope', { action: 'shout', text: 'a' }, { action: 'fix', text: '  ' }, { action: 'tone', text: 'a', tone: 'angry' }, { action: 'translate', text: 'a' }, { action: 'ask', text: 'a' }]) {
    const r = await call('/api/writing/run', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(typeof r.json.error, 'string');
  }
  assert.equal((await call('/api/writing/run', { action: 'fix', text: 'x'.repeat(8001) })).status, 413);
});

test('models: every provider that answers, with the default', async () => {
  const { call } = rig();
  const r = await call('/api/writing/models');
  assert.deepEqual(r.json, { default: { provider: 'litellm', model: 'qwen' }, models: [{ provider: 'litellm', providerName: 'LiteLLM', id: 'qwen', name: 'Qwen' }] });
});

test('prompts: tone, translate and ask say what they do', () => {
  assert.match(buildRequest({ action: 'tone', text: 'hi', tone: 'formal' }, { maxInputChars: 100 }).user, /formal and professional/);
  assert.match(buildRequest({ action: 'translate', text: 'hi', language: 'French' }, { maxInputChars: 100 }).user, /into French/);
  assert.match(buildRequest({ action: 'ask', text: '', instruction: 'a thank-you note' }, { maxInputChars: 100 }).user, /^Write what the person asks: a thank-you note/);
  assert.doesNotMatch(buildRequest({ action: 'ask', text: '', instruction: 'x' }, { maxInputChars: 100 }).user, /<<</);
});

test('readAnswer: JSON in a fence, after thinking, or plain text', () => {
  assert.deepEqual(readAnswer('```json\n{"text":"A.","note":"n"}\n```', 'a'), { text: 'A.', note: 'n' });
  assert.deepEqual(readAnswer('<think>hmm</think>{"text":"B"}', 'b'), { text: 'B', note: '' });
  assert.deepEqual(readAnswer('"Just this."', 'x'), { text: 'Just this.', note: '' });
  assert.deepEqual(readAnswer('same', 'same'), { text: 'same', note: 'Nothing to change.' });
  assert.throws(() => readAnswer('  ', 'x'), /no answer/);
});
