// Talk mode: the socket, and a conversation against a fake voice service (OpenAI Realtime protocol).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { acceptSocket, refuseUpgrade } from './socket.js';
import { createTalk, listVoices, talkInstructions } from './talk.js';

/** A WebSocket server made of our own socket; `on(ws, req)` gives its handlers. */
async function serve(t, on) {
  const server = http.createServer((_q, r) => r.writeHead(404).end());
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.once('close', () => sockets.delete(s)); });
  server.on('upgrade', (req, socket, head) => {
    const h = {};
    const ws = acceptSocket(req, socket, head, h);
    if (ws) Object.assign(h, on(ws, req));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { for (const s of sockets) s.destroy(); server.close(); });
  return `ws://127.0.0.1:${server.address().port}/realtime`;
}

test('the socket: text, binary, large messages and a clean close', async (t) => {
  let closed;
  const url = await serve(t, (ws) => ({message: (d) => ws.send(d), close: (c) => { closed = c; }}));
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  await new Promise((r) => ws.addEventListener('open', r, {once: true}));
  const echo = (d) => new Promise((r) => { ws.addEventListener('message', (e) => r(e.data), {once: true}); ws.send(d); });
  assert.equal(await echo('héllo'), 'héllo');
  for (const n of [0, 125, 126, 65535, 65536, 900_000]) {
    const back = new Uint8Array(await echo(new Uint8Array(n).fill(n & 255)));
    assert.equal(back.length, n);
    assert.ok(back.every((b) => b === (n & 255)));
  }
  const bye = new Promise((r) => ws.addEventListener('close', r, {once: true}));
  ws.close(1000);
  assert.equal((await bye).code, 1000);
  assert.equal(closed, 1000);
});

test('the socket: a message too large ends it, a plain request is refused', async (t) => {
  const url = await serve(t, () => ({}));
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener('open', r, {once: true}));
  const bye = new Promise((r) => ws.addEventListener('close', r, {once: true}));
  ws.send(new Uint8Array(1_200_000));
  assert.ok([1009, 1006].includes((await bye).code));
  const wrote = [];
  refuseUpgrade({destroyed: false, on() {}, end: (d) => wrote.push(d)}, 401);
  assert.match(wrote[0], /^HTTP\/1\.1 401 Unauthorized/);
});

/** A voice service and a conversation with it. */
async function conversation(t, {first, ...options} = {}) {
  const got = [], told = [], sound = [], posted = [];
  let voice, auth, ended = null;
  const url = await serve(t, (ws, req) => {
    voice = ws; auth = req.headers.authorization;
    const send = (e) => ws.send(JSON.stringify(e));
    if (first) queueMicrotask(() => first(send, ws));
    return {message: (d) => { const e = JSON.parse(d); got.push(e); if (e.type === 'session.update' && !first) send({type: 'session.updated'}); }};
  });
  const client = {send: (d) => typeof d === 'string' ? told.push(JSON.parse(d)) : sound.push(d), close() {}};
  const talk = createTalk({url, token: 'tok', client, session: {instructions: 'Speak.', tools: [{type: 'function', name: 'start_thread'}]},
    post: async (w) => { posted.push(w); }, onEnd: (r) => { ended = r; }, retryMs: 5, ...options});
  t.after(() => talk.end('ended'));
  const until = async (f) => { for (let i = 0; i < 300; i++) { const v = f(); if (v) return v; await delay(5); } throw new Error('timed out: ' + f + JSON.stringify({told, got: got.map((g) => g.type)})); };
  if (!first) await until(() => talk.ready);
  const emit = (...list) => { for (const e of list) voice.send(JSON.stringify(e)); };
  let n = 0;
  return {talk, got, told, sound, posted, until, emit, auth: () => auth, ended: () => ended,
    speak: (words) => { const item_id = 'i' + ++n; emit({type: 'input_audio_buffer.speech_started', item_id}, {type: 'speech_to_speech.input_audio_transcription.snapshot', item_id, transcript: words.slice(0, 3)},
      {type: 'input_audio_buffer.speech_stopped', item_id}, {type: 'conversation.item.input_audio_transcription.completed', item_id, transcript: words}); },
    begin: () => emit({type: 'response.created', response: {id: 'r'}}),
    words: (w) => emit({type: 'response.output_audio_transcript.delta', delta: w}, {type: 'response.output_audio.delta', delta: Buffer.from([1, 2]).toString('base64')}),
    done: (status = 'completed') => emit({type: 'response.done', response: {status}}),
    answer: async (messages, signal) => { const out = []; for await (const c of talk.answer({messages, signal})) out.push(c); return out; }};
}
let ids = 0;
const user = (text, kind) => ({id: 'm' + ++ids, role: 'user', content: [{type: 'text', text}], ...(kind ? {source: {kind}} : {})});
const said = (text) => ({id: 'm' + ++ids, role: 'assistant', content: [{type: 'text', text}]});
const textIn = (chunks) => chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('');
const STOP = {type: 'finish', reason: {kind: 'stop'}};

test('what is said is posted, and the spoken reply answers it in the chat', async (t) => {
  const c = await conversation(t);
  assert.equal(c.auth(), 'Bearer tok');
  assert.deepEqual(c.got[0].session.tools, [{type: 'function', name: 'start_thread'}]);
  c.talk.receive(Buffer.from([1, 0, 2, 0]));
  await c.until(() => c.got.some((e) => e.type === 'input_audio_buffer.append' && e.audio === 'AQACAA=='));
  c.speak('Where are we?');
  await c.until(() => c.posted[0] === 'Where are we?');
  const answer = c.answer([user('Before'), said('Yes.'), user('Where are we?')]);
  c.begin(); c.words('All '); c.words('done.'); c.done();
  const chunks = await answer;
  assert.equal(textIn(chunks), 'All done.');
  assert.deepEqual(chunks.at(-1), STOP);
  await c.until(() => c.sound.length === 2);
  assert.equal(c.got.some((e) => e.type === 'response.create' || e.type === 'conversation.item.create'), false, 'the voice heard it: it is not given again');
  assert.deepEqual(c.told.filter((e) => e.type === 'heard').map((e) => [e.text, e.final]), [['Whe', false], ['Where are we?', true]]);
});

test('a reply made before the chat asks is not lost', async (t) => {
  const c = await conversation(t);
  c.speak('Hello'); c.begin(); c.words('Hi.'); c.done();
  await c.until(() => c.told.some((e) => e.type === 'done'));
  assert.equal(textIn(await c.answer([user('Hello')])), 'Hi.');
});

test('a tool call runs in the chat and its result goes back to the voice', async (t) => {
  const c = await conversation(t);
  c.speak('Build a site'); c.begin();
  c.emit({type: 'response.function_call_arguments.done', call_id: 'call1', name: 'start_thread', arguments: '{"title":"Build a site"}'}); c.done();
  await c.until(() => c.posted.length);
  const first = user('Build a site');
  const chunks = await c.answer([first]);
  assert.deepEqual(chunks, [{type: 'tool-call-delta', index: 1, id: 'call1', name: 'start_thread', argumentsDelta: '{"title":"Build a site"}'}, {type: 'finish', reason: {kind: 'tool-calls'}}]);
  const answer = c.answer([first, {role: 'assistant', content: []}, {role: 'tool', toolCallId: 'call1', content: [{type: 'text', text: '{"thread":"t1"}'}]}]);
  await c.until(() => c.got.some((e) => e.type === 'response.create'));
  const output = c.got.find((e) => e.item?.type === 'function_call_output');
  assert.deepEqual(output.item, {type: 'function_call_output', call_id: 'call1', output: '{"thread":"t1"}'});
  c.begin(); c.words('It is started.'); c.done();
  assert.equal(textIn(await answer), 'It is started.');
});

test('a thread report and a typed message are answered aloud; a busy voice is asked again', async (t) => {
  const c = await conversation(t);
  const answer = c.answer([user('[Thread report]\n\nDone.', 'project-thread'), user('typed'), user('the time', 'time-context')]);
  await c.until(() => c.got.filter((e) => e.type === 'response.create').length === 1);
  c.emit({type: 'error', error: {type: 'conversation_already_has_active_response', message: 'busy'}});
  await c.until(() => c.got.filter((e) => e.type === 'response.create').length === 2);
  assert.deepEqual(c.got.filter((e) => e.item).map((e) => e.item.content[0].text), ['[background event] [Thread report]\n\nDone.', 'typed']);
  c.begin(); c.words('The site is ready.'); c.done();
  assert.equal(textIn(await answer), 'The site is ready.');
});

test('a reply that is cut keeps what was said; the next words get their own reply', async (t) => {
  const c = await conversation(t);
  c.speak('One'); c.begin(); c.words('Well, ');
  const one = user('One');
  const answer = c.answer([one]);
  await c.until(() => c.sound.length === 1);
  c.speak('Two'); c.words('lost'); c.done('cancelled');
  const chunks = await answer;
  assert.deepEqual(chunks.at(-1), STOP);
  assert.equal(c.sound.length, 1, 'nothing more plays once they speak');
  c.begin(); c.words('Two it is.'); c.done();
  assert.equal(textIn(await c.answer([one, said('Well,'), user('Two')])), 'Two it is.');
});

test('cut before its first word: the step ends empty, not with the other model', async (t) => {
  const c = await conversation(t);
  c.speak('One'); c.begin();
  const one = user('One');
  const answer = c.answer([one]);
  c.speak('Two'); c.done('cancelled');
  assert.deepEqual(await answer, [STOP]);
});

test('one reply to two things said: the second step has nothing to add', async (t) => {
  const c = await conversation(t);
  const one = user('One'), two = user('Two');
  c.speak('One');
  await c.until(() => c.posted.length === 1);
  const answer = c.answer([one]);
  c.speak('Two'); c.begin(); c.words('Both.'); c.done();
  assert.equal(textIn(await answer), 'Both.');
  assert.deepEqual(await c.answer([one, said('Both.'), two]), [STOP]);
});

test('they speak while news waits: their words are answered in their own step', async (t) => {
  const c = await conversation(t);
  c.emit({type: 'input_audio_buffer.speech_started', item_id: 'x'});
  await c.until(() => c.told.some((e) => e.type === 'hearing'));
  const news = user('[Thread report]\n\nDone.', 'project-thread');
  const answer = c.answer([news]);
  c.emit({type: 'conversation.item.input_audio_transcription.completed', item_id: 'x', transcript: 'And now?'});
  c.begin(); c.words('It is done.'); c.done();
  assert.deepEqual(await answer, [STOP]);
  assert.equal(c.got.some((e) => e.type === 'response.create'), false);
  assert.equal(textIn(await c.answer([news, said(''), user('And now?')])), 'It is done.');
});

test('a reply to a noise does not answer the next words', async (t) => {
  const c = await conversation(t);
  c.speak(' '); c.begin(); c.words('Pardon?'); c.done();
  await c.until(() => c.told.some((e) => e.type === 'done'));
  c.speak('Hello'); c.begin(); c.words('Hi.'); c.done();
  await c.until(() => c.posted.length);
  assert.equal(textIn(await c.answer([user('Hello')])), 'Hi.');
  assert.deepEqual(c.posted, ['Hello']);
});

test('the end: words not final are kept, an unanswered call is left to the other model', async (t) => {
  const c = await conversation(t);
  c.speak('Hello');
  const answer = c.answer([user('Hello')]);
  c.emit({type: 'speech_to_speech.input_audio_transcription.snapshot', item_id: 'z', transcript: 'and one more'});
  await c.until(() => c.told.filter((e) => e.type === 'heard').length === 3);
  c.talk.receive('{"type":"end"}');
  assert.deepEqual(await answer, []);
  await c.until(() => c.posted.length === 2);
  assert.equal(c.posted[1], 'and one more');
  assert.equal(c.ended(), 'ended');
});

test('a stopped chat call ends at once', async (t) => {
  const c = await conversation(t);
  c.speak('Hello');
  const stop = new AbortController();
  const answer = c.answer([user('Hello')], stop.signal);
  setTimeout(() => stop.abort(), 20);
  assert.deepEqual(await answer, []);
});

test('busy, starting, silent and absent services say so', async (t) => {
  const refuse = (error, code) => (send, ws) => { send({type: 'error', error}); ws.close(code); };
  const busy = await conversation(t, {first: refuse({type: 'session_limit_reached'}, 1008)});
  await busy.until(() => busy.ended() === 'busy');
  assert.match(busy.told.at(-1).message, /another conversation/);
  const starting = await conversation(t, {first: refuse({type: 'server_error', code: 'starting'}, 1013)});
  await starting.until(() => starting.ended() === 'starting');
  const quiet = await conversation(t, {idleMs: 30});
  await quiet.until(() => quiet.ended() === 'idle');
  let reason;
  createTalk({url: 'ws://127.0.0.1:9/realtime', token: '', client: {send() {}, close() {}}, session: {}, post: async () => {}, onEnd: (r) => { reason = r; }});
  for (let i = 0; i < 200 && !reason; i++) await delay(5);
  assert.equal(reason, 'unreachable');
});

test('the voice knows the project, its instructions and the last messages', () => {
  const text = talkInstructions({projectName: 'Atlas', instructions: 'Use French.', conversation: [{role: 'user', text: 'Hi'}, {role: 'tools', count: 1, names: []}, {role: 'assistant', text: 'Hello\nAda'}]});
  assert.match(text, /project "Atlas"/);
  assert.match(text, /Use French\./);
  assert.match(text, /Person: Hi\nYou: Hello Ada/);
});

test('the voice the person chose, and another one while they talk', async (t) => {
  const c = await conversation(t, {session: {instructions: 'Speak.', tools: [], voice: 'v1'}});
  assert.equal(c.got[0].session.audio.output.voice, 'v1');
  c.talk.voice('v2');
  await c.until(() => c.got[1]?.session.audio.output.voice === 'v2');
  assert.equal('instructions' in c.got[1].session, false);
});

test('the list of voices: read from the service, null when it has none', async () => {
  const from = (status, body) => listVoices({url: 'ws://voice.example.com/realtime', token: 'tok'}, async (url, options) => {
    assert.equal(url, 'http://voice.example.com/realtime/voices');
    assert.equal(options.headers.authorization, 'Bearer tok');
    return new Response(body, {status});
  });
  assert.deepEqual(await from(200, '{"default":"Ada","voices":[{"id":1,"name":"Ada","language":"en","source":"built-in"},{"name":"Bo"},{"id":"x"}]}'),
    {default: 'Ada', voices: [{id: '1', name: 'Ada', language: 'en'}, {id: 'Bo', name: 'Bo', language: ''}]});
  assert.equal(await from(404, 'Not found.'), null);
  assert.equal(await from(200, '{"voices":[]}'), null);
  assert.equal(await from(200, 'oops'), null);
});
