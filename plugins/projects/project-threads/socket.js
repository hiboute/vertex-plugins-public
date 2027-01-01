/**
 * The server side of one WebSocket (RFC 6455), for the talk route. A plugin has no dependency of its
 * own, and Node has a WebSocket client but no server. It does what a voice conversation needs: text
 * and binary messages both ways, fragments, pings, a clean close and limits. No extensions.
 */
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** The largest message a client may send: a few seconds of sound. */
export const MAX_MESSAGE = 1024 * 1024;
/** What may wait for a slow client before it is let go. */
export const MAX_BUFFERED = 16 * 1024 * 1024;

/** Refuses an upgrade with a plain HTTP answer. */
export function refuseUpgrade(socket, status, message = '') {
  const names = {400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 426: 'Upgrade Required', 503: 'Service Unavailable'};
  if (socket.destroyed) return;
  socket.on('error', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status} ${names[status] ?? 'Error'}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`);
}

const frame = (opcode, payload) => {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : Buffer.alloc(10);
  if (n >= 65536) { head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([head, payload]);
};

/**
 * Answers the handshake and returns the open socket, or refuses it and returns null.
 * @param on - `message(data)`, a string for text and a Buffer for binary; `close(code)`, once.
 * @returns `{send(data), close(code, reason), open}`.
 */
export function acceptSocket(req, socket, head, on, {pingMs = 20_000} = {}) {
  const key = String(req.headers['sec-websocket-key'] ?? '');
  if (req.method !== 'GET' || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket' || Buffer.from(key, 'base64').length !== 16) { refuseUpgrade(socket, 400, 'Not a WebSocket request.'); return null; }
  if (req.headers['sec-websocket-version'] !== '13') { refuseUpgrade(socket, 426, 'WebSocket version 13 only.'); return null; }
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + GUID).digest('base64')}\r\n\r\n`);
  socket.setNoDelay?.(true);
  socket.setTimeout?.(0);

  let open = true, closed = false, heard = true;
  let buffer = Buffer.alloc(0);
  let parts = [], partsSize = 0, kind = 0;
  const finish = (code) => {
    if (closed) return;
    closed = true; open = false;
    clearInterval(beat);
    on.close?.(code);
  };
  const close = (code = 1000, reason = '') => {
    if (!open) return;
    open = false;
    const body = Buffer.alloc(2 + Math.min(Buffer.byteLength(reason), 123));
    body.writeUInt16BE(code, 0);
    body.write(reason, 2);
    if (!socket.destroyed) socket.end(frame(8, body));
    // A client that never answers the close is let go.
    setTimeout(() => socket.destroy(), 2000).unref?.();
    finish(code);
  };
  const send = (data) => {
    if (!open || socket.destroyed) return;
    socket.write(typeof data === 'string' ? frame(1, Buffer.from(data)) : frame(2, data));
    if (socket.writableLength > MAX_BUFFERED) { socket.destroy(); finish(1006); }
  };
  const beat = setInterval(() => {
    if (!heard) { socket.destroy(); finish(1006); return; }
    heard = false;
    if (open) socket.write(frame(9, Buffer.alloc(0)));
  }, pingMs);
  beat.unref?.();

  const read = (chunk) => {
    heard = true;
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    while (open && buffer.length >= 2) {
      const fin = Boolean(buffer[0] & 0x80), opcode = buffer[0] & 15;
      let size = buffer[1] & 127, at = 2;
      // No extension was agreed (the reserved bits are 0) and a client always masks.
      if ((buffer[0] & 0x70) || !(buffer[1] & 0x80)) return close(1002);
      if (size === 126) { if (buffer.length < 4) return; size = buffer.readUInt16BE(2); at = 4; }
      else if (size === 127) { if (buffer.length < 10) return; const big = buffer.readBigUInt64BE(2); if (big > BigInt(MAX_MESSAGE)) return close(1009); size = Number(big); at = 10; }
      if (opcode >= 8 && (size > 125 || !fin)) return close(1002);
      if (size + partsSize > MAX_MESSAGE) return close(1009);
      if (buffer.length < at + 4 + size) return;
      const mask = buffer.subarray(at, at + 4);
      const payload = Buffer.from(buffer.subarray(at + 4, at + 4 + size));
      for (let i = 0; i < size; i++) payload[i] ^= mask[i & 3];
      buffer = buffer.subarray(at + 4 + size);
      if (opcode === 8) return close(size >= 2 ? payload.readUInt16BE(0) : 1000);
      if (opcode === 9) { socket.write(frame(10, payload)); continue; }
      if (opcode === 10) continue;
      if (opcode > 2 || (opcode === 0) !== (parts.length > 0)) return close(1002);
      if (opcode) kind = opcode;
      parts.push(payload); partsSize += size;
      if (!fin) continue;
      const whole = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      parts = []; partsSize = 0;
      try { on.message?.(kind === 1 ? whole.toString('utf8') : whole); } catch (error) { console.warn('[project-threads] talk message:', error?.message ?? error); }
    }
  };
  socket.on('data', read);
  socket.on('error', () => { socket.destroy(); finish(1006); });
  socket.once('close', () => finish(1006));
  socket.once('end', () => { socket.end(); finish(1006); });
  if (head?.length) read(head);
  return {send, close, get open() { return open; }};
}
