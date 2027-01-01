/**
 * Talk mode: a live voice conversation in a project chat, as in the Claude app.
 *
 * The voice service (OpenAI Realtime protocol, PCM 24 kHz) hears the person, thinks and speaks. While
 * a conversation is open it also stands in for the model of the project chat, so that everything stays
 * one conversation, written down in the chat:
 *
 * - what the person said is posted in the chat as their message once it is final;
 * - the chat's next model call is answered with the reply being spoken, not with the chat's model
 *   (`answer()`, called for dsh's `llm/stream`);
 * - a tool the voice calls is a tool call of that reply, so dsh runs it with its usual rules
 *   (start_thread, message_thread...) and its result goes back to the voice;
 * - a message typed meanwhile, or a [Thread report], is handed to the voice, which answers aloud.
 *
 * When the conversation ends, or the voice fails, the chat's own model goes on from the same log.
 *
 * With the client (the page, the apps): binary messages are PCM 16-bit mono 24 kHz both ways; text
 * messages are JSON. To the client: `ready`, `hearing` (the person started: drop what still plays),
 * `heard {text, final}`, `thinking`, `speaking`, `said {text}`, `working {tool}`, `done`,
 * `ended {reason, message}`. From the client: `end`, `interrupt`.
 */
import { randomUUID } from 'node:crypto';
import { REPORT_SOURCE, clip } from './model.js';

/** The tools a voice gets: a conversation needs few, and each one makes its answer slower. */
export const TALK_TOOLS = ['start_thread', 'message_thread', 'read_thread', 'list_threads', 'resolve_thread', 'stop_thread', 'move_thread', 'list_hosts',
  'schedule_task', 'list_scheduled_tasks', 'change_scheduled_task', 'web_search', 'web_fetch'];
/** A conversation nobody speaks in ends by itself: the voice service holds few at a time. */
export const IDLE_MS = 10 * 60_000;
/** The sound settings of a session. The rate is always stated: a service may assume another one without it. */
const PCM = {type: 'audio/pcm', rate: 24_000};
const sound = (voice) => ({input: {format: PCM}, output: {format: PCM, ...(voice ? {voice} : {})}});
const ENDED = {
  busy: 'The voice is in another conversation. Try again when it has ended.',
  starting: 'The voice service is starting. Try again in a minute.',
  unreachable: 'The voice service does not answer.',
  lost: 'The voice service ended the conversation.',
  idle: 'The conversation ended after ten minutes of silence.',
  replaced: 'The conversation goes on in another window.',
  ended: '',
};

const textOf = (content) => typeof content === 'string' ? content : (Array.isArray(content) ? content : []).map((p) => p?.type === 'text' ? p.text : p?.type === 'image' ? '[an image]' : '').filter(Boolean).join('\n');

/** What the voice is told: who it is, how to speak, the project and what was just said in the chat. */
export function talkInstructions({projectName, description = '', instructions = '', conversation = []}) {
  const recent = conversation.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-12)
    .map((m) => `${m.role === 'user' ? 'Person' : 'You'}: ${clip(m.text.replace(/\s+/g, ' ').trim(), 600)}`).join('\n');
  return [
    `You are the coordinator of the project "${projectName}", in a live voice conversation with the person you work for. What you both say is written in the project chat.`,
    `How you speak:
- One to three short sentences, as in a conversation, in the language the person speaks. No lists, no Markdown, no code, no links read out.
- Lead with the answer. Ask at most one question at a time.`,
    `How you work:
- You do not do the work yourself: each piece of work runs as a thread, its own session with a strong model, a computer and tools. When the person asks to build, change, fix, write or research something, call start_thread: a title of three to six words, kind "code" when it touches code, files, commands or infrastructure, "chat" for research and writing. The brief must stand on its own (the thread hears nothing of this talk): the goal, what the person said about it, and what done means. Ask first only when you could not write that brief.
- Then say in one sentence what you started. Never say that something is started or done unless a tool result says so.
- To say how work is going, call list_threads or read_thread first. To change or stop work, use message_thread or stop_thread.
- A message that starts with [background event] is not the person speaking: it is news of a thread. Tell them in one or two sentences what they need to know or do. For routine progress say only a few words.
- Only the person approves. What waits for their approval in a thread, they answer in that thread.`,
    description && `About the project: ${clip(description, 600)}`,
    instructions && `The person's instructions for this project:\n${clip(instructions, 4000)}`,
    recent && `The latest messages of the project chat:\n${recent}`,
  ].filter(Boolean).join('\n\n');
}

/**
 * The voices the service offers, read each time: people add their own. Resolves to `{default, voices}`,
 * or null when the service lists none.
 */
export async function listVoices({url, token}, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(url.replace(/^ws/, 'http') + '/voices', {headers: {authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(8000)});
    const list = r.ok ? await r.json() : null;
    const voices = (Array.isArray(list?.voices) ? list.voices : []).filter((v) => typeof v?.name === 'string' && v.name)
      .map((v) => ({id: String(v.id ?? v.name), name: clip(v.name, 80), language: clip(String(v.language ?? ''), 20)}));
    return voices.length ? {default: String(list.default ?? ''), voices} : null;
  } catch { return null; }
}

/** One spoken reply: its text and tool calls arrive while the chat reads them. */
class Reply {
  parts = []; ended = null; text = ''; muted = false;
  #wake = [];
  /** @param asked - the chat asked for it; else it answers `turns` things the person said (0: their words are not final yet, or were noise). */
  constructor(asked, turns) { this.asked = asked; this.turns = turns; }
  push(part) { if (!this.ended) { this.parts.push(part); this.#stir(); } }
  end(status) { if (!this.ended) { this.ended = status; this.#stir(); } }
  #stir() { for (const w of this.#wake.splice(0)) w(); }
  async *read(signal) {
    for (let i = 0; ; i++) {
      while (i >= this.parts.length && !this.ended && !signal?.aborted) {
        await new Promise((done) => { this.#wake.push(done); signal?.addEventListener('abort', done, {once: true}); });
      }
      if (i >= this.parts.length || signal?.aborted) return;
      yield this.parts[i];
    }
  }
}

/**
 * One conversation.
 * @param options.url, options.token - the voice service (the gate's talk route).
 * @param options.client - the person's socket: `{send, close}`.
 * @param options.session - `{instructions, tools, voice}` for the voice; `voice`: the name or id the person chose, or nothing.
 * @param options.post - posts what the person said in the chat.
 * @param options.onEnd - called once, when the conversation is over.
 */
export function createTalk({url, token, client, session, post, onEnd, idleMs = IDLE_MS, replyMs = 45_000, retryMs = 400, WebSocketImpl = globalThis.WebSocket}) {
  let over = null, ready = false;
  let hearing = false;          // the person is speaking
  let turnOpen = false;         // they spoke and the voice has not answered yet
  let active = null;            // the reply being made
  let requesting = false;       // a reply was asked for and has not begun
  let refusal = null;           // why the last request was refused
  const replies = [];           // made, not read by the chat yet
  let owed = 0;                 // things said that no reply answers yet
  let ahead = 0;                // things said whose reply the chat read before them
  const spoken = [];            // posted in the chat, not seen in a model call yet
  const given = new Set();      // tool results and messages the voice already has
  const live = new Map();       // item -> words heard so far
  const waiters = new Set();
  const stir = () => { for (const w of [...waiters]) w(); };
  let posting = Promise.resolve();
  let idle;
  const awake = () => { clearTimeout(idle); idle = setTimeout(() => end('idle'), idleMs); idle.unref?.(); };
  const tell = (event) => client.send(JSON.stringify(event));

  const up = new WebSocketImpl(url, {headers: {authorization: `Bearer ${token}`}});
  const say = (event) => { if (up.readyState === 1) up.send(JSON.stringify(event)); };
  const late = setTimeout(() => end('unreachable'), 20_000);
  late.unref?.();
  awake();

  function end(reason) {
    if (over) return;
    over = reason;
    clearTimeout(idle); clearTimeout(late);
    // Words still on their way to being final are kept: the person said them.
    for (const text of live.values()) if (text.trim()) write(text);
    live.clear();
    active?.end('cancelled');
    for (const r of replies) r.end('cancelled');
    try { up.close(1000); } catch { /* not open yet */ }
    tell({type: 'ended', reason, message: ENDED[reason] ?? ''});
    client.close(1000, reason);
    stir();
    onEnd?.(reason);
  }
  function write(text) {
    const clean = text.trim();
    spoken.push(clean);
    posting = posting.then(() => post(clean)).catch((error) => {
      const at = spoken.indexOf(clean);
      if (at >= 0) spoken.splice(at, 1);
      console.warn('[project-threads] talk: a message was not written in the chat:', error?.message ?? error);
    });
  }

  up.addEventListener('open', () => {
    say({type: 'session.update', session: {
      type: 'realtime', instructions: session.instructions, tools: session.tools, tool_choice: 'auto',
      extensions: ['speech_to_speech.input_audio_transcription.snapshot'],
      audio: sound(session.voice),
    }});
  });
  up.addEventListener('error', () => end(ready ? 'lost' : 'unreachable'));
  up.addEventListener('close', () => end(ready ? 'lost' : 'unreachable'));
  up.addEventListener('message', ({data}) => {
    let e;
    try { e = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString()); } catch { return; }
    if (over) return;
    switch (e.type) {
      case 'session.updated':
        if (!ready) { ready = true; clearTimeout(late); tell({type: 'ready'}); }
        break;
      case 'input_audio_buffer.speech_started':
        awake();
        hearing = true; turnOpen = true;
        // The reply is cut: what was said of it stays in the chat, what still plays stops.
        if (active) active.muted = true;
        tell({type: 'hearing'});
        break;
      case 'input_audio_buffer.speech_stopped':
        hearing = false;
        tell({type: 'thinking'});
        break;
      case 'speech_to_speech.input_audio_transcription.snapshot':
        live.set(e.item_id, e.transcript ?? '');
        tell({type: 'heard', text: e.transcript ?? '', final: false});
        break;
      case 'conversation.item.input_audio_transcription.completed':
        live.delete(e.item_id);
        hearing = false;
        if (e.transcript?.trim()) { tell({type: 'heard', text: e.transcript.trim(), final: true}); write(e.transcript); if (active && !active.asked && !active.turns) active.turns = 1; else owed++; } else turnOpen = false;
        break;
      case 'conversation.item.input_audio_transcription.failed':
        live.delete(e.item_id);
        hearing = false; turnOpen = false;
        break;
      case 'response.created':
        awake();
        active?.end('cancelled');
        active = new Reply(requesting, requesting ? 0 : owed);
        if (requesting) requesting = false; else { owed = 0; turnOpen = false; }
        replies.push(active);
        tell({type: 'speaking'});
        break;
      case 'response.output_audio.delta':
        if (active && !active.muted) client.send(Buffer.from(e.delta, 'base64'));
        return; // nobody waits for sound
      case 'response.output_audio_transcript.delta':
        if (active && e.delta) { active.text += e.delta; active.push({text: e.delta}); if (!active.muted) tell({type: 'said', text: e.delta}); }
        break;
      case 'response.output_audio_transcript.done':
        // A service that sends no deltas says it all here.
        if (active && !active.text && e.transcript) { active.text = e.transcript; active.push({text: e.transcript}); tell({type: 'said', text: e.transcript}); }
        break;
      case 'response.function_call_arguments.done':
        active?.push({call: {id: e.call_id, name: e.name, arguments: e.arguments || '{}'}});
        tell({type: 'working', tool: e.name});
        break;
      case 'response.done':
        awake();
        active?.end(e.response?.status ?? 'completed');
        active = null;
        tell({type: 'done'});
        break;
      case 'error': {
        const kind = [e.error?.type, e.error?.code];
        if (kind.includes('session_limit_reached')) return end('busy');
        if (kind.includes('starting')) return end('starting');
        if (requesting) { requesting = false; refusal = kind.find(Boolean) ?? 'error'; } else console.warn('[project-threads] talk: the voice service says', clip(String(e.error?.message ?? kind.join(' ')), 300));
        break;
      }
      default: return;
    }
    stir();
  });

  /** Waits until `ready()` gives something, the conversation ends, the chat stops the call or the time is up. */
  async function until(test, signal, ms) {
    const limit = Date.now() + ms;
    for (;;) {
      const value = test();
      if (value || over || signal?.aborted || Date.now() >= limit) return value;
      await new Promise((done) => {
        const go = () => { clearTimeout(timer); waiters.delete(go); signal?.removeEventListener('abort', go); done(); };
        const timer = setTimeout(go, Math.max(1, limit - Date.now()));
        waiters.add(go);
        signal?.addEventListener('abort', go, {once: true});
      });
    }
  }
  /** Asks the voice to speak, once it is free and the person is not speaking. */
  async function ask(signal) {
    const limit = Date.now() + replyMs;
    while (!over && !signal?.aborted && !replies.length && Date.now() < limit) {
      await until(() => replies.length || (!hearing && !turnOpen && !active && !requesting), signal, limit - Date.now());
      // The person spoke first: the voice answers them, with what it was just given in mind.
      if (over || signal?.aborted || replies.length || Date.now() >= limit) return;
      requesting = true; refusal = null;
      say({type: 'response.create'});
      await until(() => replies.length || refusal, signal, limit - Date.now());
      if (!refusal) return;
      await new Promise((done) => setTimeout(done, retryMs));
    }
  }

  /** Gives the voice what the chat has and it does not: how many things said aloud are in it, and whether the voice must be asked to speak. */
  function take(messages) {
    let from = messages.length;
    while (from > 0 && messages[from - 1].role !== 'assistant') from--;
    let heard = 0, news = false;
    for (const m of messages.slice(from)) {
      if (m.role === 'tool') {
        for (const r of resultsOf(m)) {
          if (given.has(r.id)) continue;
          given.add(r.id); news = true;
          say({type: 'conversation.item.create', item: {type: 'function_call_output', call_id: r.id, output: clip(r.text || 'Done.', 8000)}});
        }
        continue;
      }
      if (m.role !== 'user' || ![undefined, null, 'user', REPORT_SOURCE].includes(m.source?.kind)) continue;
      const text = textOf(m.content).trim();
      const key = m.id ?? text;
      if (!text || given.has(key)) continue;
      given.add(key);
      const at = m.source?.kind === REPORT_SOURCE ? -1 : spoken.indexOf(text);
      if (at >= 0) { spoken.splice(at, 1); heard++; continue; }
      news = true;
      say({type: 'conversation.item.create', item: {type: 'message', role: 'user', content: [{type: 'input_text', text: (m.source?.kind === REPORT_SOURCE ? '[background event] ' : '') + clip(text, 8000)}]}});
    }
    return {heard, news};
  }

  return {
    get over() { return over; },
    get ready() { return ready; },
    end,
    /** Another voice, from the next answer on. */
    voice(voice) { if (ready) say({type: 'session.update', session: {type: 'realtime', audio: sound(voice)}}); },
    /** A message of the client. */
    receive(data) {
      if (over) return;
      if (typeof data !== 'string') { if (ready && data.length && data.length % 2 === 0) say({type: 'input_audio_buffer.append', audio: data.toString('base64')}); return; }
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (m?.type === 'end') end('ended');
      // A tap on the bar: stop speaking, without a word.
      if (m?.type === 'interrupt' && active) { active.muted = true; say({type: 'response.cancel'}); tell({type: 'hearing'}); }
    },
    /**
     * Answers a model call of the project chat with what the voice says. Yields dsh's stream chunks, or
     * nothing at all when the voice has no answer: the chat's own model then answers.
     */
    async *answer({messages, signal}) {
      let {heard, news} = take(messages);
      let said = false, calls = 0, settled = false;
      // What the chat now reads may have been answered in the step before.
      if (heard && ahead) { const known = Math.min(heard, ahead); heard -= known; ahead -= known; settled = !heard; }
      while ((heard > 0 || news) && !over && !signal?.aborted) {
        const asking = !heard;
        if (asking) { news = false; await ask(signal); }
        const reply = await until(() => {
          // A reply to a noise: nothing in the chat asks for it.
          while (replies[0] && !replies[0].asked && !replies[0].turns && replies[0].ended) replies.shift();
          return replies[0];
        }, signal, replyMs);
        if (!reply || signal?.aborted) break;
        // They spoke meanwhile: their words are the chat's next message, and this reply is its answer.
        if (asking && !reply.asked) { settled = true; break; }
        replies.shift();
        for await (const part of reply.read(signal)) {
          if (part.text) { said = true; yield {type: 'text-delta', index: 0, text: part.text}; continue; }
          calls++;
          yield {type: 'tool-call-delta', index: calls, id: part.call.id, name: part.call.name, argumentsDelta: part.call.arguments};
        }
        if (over && !said && !calls) break;
        settled = true;
        if (!reply.asked) { const turns = Math.max(1, reply.turns); ahead += Math.max(0, turns - heard); heard = Math.max(0, heard - turns); }
        if (calls) break;
      }
      if (signal?.aborted) return;
      if (calls) yield {type: 'finish', reason: {kind: 'tool-calls'}};
      else if (said || settled) yield {type: 'finish', reason: {kind: 'stop'}};
    },
  };
}

/** The results in a tool message, whichever of dsh's two shapes it has. */
function resultsOf(m) {
  const id = m.toolCallId ?? m.tool_call_id;
  if (id) return [{id, text: textOf(m.content)}];
  return (Array.isArray(m.content) ? m.content : []).filter((p) => p?.toolCallId).map((p) => ({id: p.toolCallId, text: textOf(p.content ?? p.output ?? p.result)}));
}
