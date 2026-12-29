/**
 * writing, Host half: writing help for the Vertex keyboard, answered by the person's own models
 * (each person runs their own dsh, so the models are the ones they set up).
 *
 *   GET  /api/writing/models  -> {default: {provider, model} | null, models: [{provider, providerName, id, name}]}
 *   POST /api/writing/run     <- {action, text, tone?, language?, instruction?, provider?, model?}
 *                             -> {text, note, provider, model}
 *
 * Actions: fix, improve, rephrase, tone (formal, friendly, confident, concise, persuasive,
 * empathetic, casual, longer), fluent (natural English), translate (into `language`), ask (do
 * what `instruction` says, with or without a text). See prompts.js.
 *
 * One request is one model call, outside any chat: nothing is written to a session.
 */
import { randomUUID } from 'node:crypto';
import { buildRequest, InputError, readAnswer } from './prompts.js';

export const inject = ['connection'];
const MAX_BODY = 64 * 1024;
const reply = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } });

/**
 * One model call: the text blocks of the answer, joined.
 * @param {any} llm - dsh's LLM service (`ctx.llm`).
 * @param {{provider: string, model: string, system: string, user: string, maxTokens: number, signal: AbortSignal}} call
 * @returns {Promise<string>}
 */
export async function complete(llm, { provider, model, system, user, maxTokens, signal }) {
  const prepared = await llm.prepareCall({ provider, model, maxTokens }, signal);
  const messages = [{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: user }], source: { kind: 'vertex-writing' } }];
  let text = '';
  let finish;
  for await (const chunk of prepared.stream({ ...prepared.config, messages, system, signal })) {
    if (chunk.type === 'text-delta') text += chunk.text;
    else if (chunk.type === 'finish') finish = chunk.reason;
  }
  if (finish && (finish.kind === 'error' || finish.kind === 'aborted')) {
    throw Object.assign(new Error(finish.failure?.message || 'The model stopped.'), { status: 502 });
  }
  return text;
}

export function apply(ctx, config = {}) {
  const maxInputChars = Number.isInteger(config.maxInputChars) && config.maxInputChars > 0 ? config.maxInputChars : 8000;
  const timeoutMs = Number.isInteger(config.timeoutMs) && config.timeoutMs > 0 ? config.timeoutMs : 60000;
  const optional = (name) => { try { return ctx.get(name); } catch { return undefined; } };
  const llm = () => {
    const service = optional('llm');
    if (!service?.prepareCall) throw new InputError('This server has no model service.', 503);
    return service;
  };
  // The model a request without one uses: the plugin's config, else the person's default model.
  const defaultRoute = () => {
    if (config.provider && config.model) return { provider: config.provider, model: config.model };
    try {
      const s = optional('agentDefaultModel')?.currentSelection?.();
      if (s?.provider && s?.model) return { provider: s.provider, model: s.model };
    } catch { /* no default set: null below */ }
    return null;
  };

  const route = (path, methods, handler) => ctx.connection.fetch.register({
    path, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return reply(await handler(request));
      } catch (error) {
        if (error instanceof InputError || Number.isInteger(error?.status)) return reply({ error: error.message }, error.status || 400);
        console.error('[writing] request failed', error?.message ?? String(error));
        return reply({ error: 'The model could not answer. Try again, or choose another model.' }, 502);
      }
    },
  });

  route('/api/writing/models', ['GET'], async () => {
    const service = llm();
    const models = [];
    for (const p of service.listProviders?.() ?? []) {
      let list = [];
      try { list = await service.listModels(p.id); } catch { /* a provider that is down lists nothing */ }
      for (const m of list) models.push({ provider: p.id, providerName: p.name || p.id, id: m.id, name: m.name || m.id });
    }
    return { default: defaultRoute(), models };
  });

  route('/api/writing/run', ['POST'], async (request) => {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_BODY) throw new InputError('Request is too large.', 413);
    let body;
    try { body = JSON.parse(raw); } catch { throw new InputError('Send a JSON object.'); }
    const req = buildRequest(body, { maxInputChars });
    const target = req.provider ? { provider: req.provider, model: req.model } : defaultRoute();
    if (!target) throw new InputError('Choose a model for the keyboard: this account has no default model.', 409);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
    const maxTokens = Math.min(8192, Math.max(512, Math.ceil((body.text?.length ?? 0) / 2) + 400));
    let answer;
    try {
      answer = await complete(llm(), { ...target, system: req.system, user: req.user, maxTokens, signal });
    } catch (error) {
      if (signal.aborted) throw new InputError('The model took too long. Try again, or choose a faster model.', 504);
      throw error;
    }
    return { ...readAnswer(answer, body.text ?? ''), ...target };
  });
}
