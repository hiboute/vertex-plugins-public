/**
 * Just enough ZIP for skills: write an archive of a skill folder (Download),
 * and read one back (Upload new version, Upload a skill). Deflate and stored
 * entries only, no ZIP64, no encryption; that is what every common tool writes
 * for a folder of text files.
 */

import { deflateRawSync, inflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

/** CRC-32 of a buffer, as ZIP stores it. */
export function crc32(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/**
 * A ZIP archive of files.
 * @param files - [{ path, data: Buffer }], paths with forward slashes.
 * @returns the archive as a Buffer.
 */
export function writeZip(files) {
	const locals = [];
	const centrals = [];
	let offset = 0;
	for (const file of files) {
		const name = Buffer.from(file.path, 'utf8');
		const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
		const packed = deflateRawSync(data);
		const stored = packed.length >= data.length;
		const body = stored ? data : packed;
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6); // UTF-8 names
		local.writeUInt16LE(stored ? 0 : 8, 8);
		local.writeUInt32LE(0, 10); // time and date
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(name.length, 26);
		local.writeUInt16LE(0, 28);
		locals.push(local, name, body);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0x0800, 8);
		central.writeUInt16LE(stored ? 0 : 8, 10);
		central.writeUInt32LE(0, 12);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(body.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		centrals.push(central, name);
		offset += 30 + name.length + body.length;
	}
	const centralSize = centrals.reduce((n, b) => n + b.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, ...centrals, end]);
}

/**
 * The files of a ZIP archive (folders left out).
 * @param buf - the archive.
 * @param limits - `{ maxFiles, maxBytes }` over the unpacked files.
 * @returns [{ path, data: Buffer }].
 * @throws Error on an archive it cannot read or one over the limits.
 */
export function readZip(buf, { maxFiles = 500, maxBytes = 20 * 1024 * 1024 } = {}) {
	let end = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
	}
	if (end < 0) throw new Error('Not a ZIP archive.');
	const count = buf.readUInt16LE(end + 10);
	let at = buf.readUInt32LE(end + 16);
	if (count > maxFiles) throw new Error(`The archive holds ${count} entries, over ${maxFiles}.`);
	const out = [];
	let total = 0;
	for (let n = 0; n < count; n++) {
		if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged ZIP archive.');
		const flags = buf.readUInt16LE(at + 8);
		const method = buf.readUInt16LE(at + 10);
		const packedSize = buf.readUInt32LE(at + 20);
		const size = buf.readUInt32LE(at + 24);
		const nameLen = buf.readUInt16LE(at + 28);
		const extraLen = buf.readUInt16LE(at + 30);
		const commentLen = buf.readUInt16LE(at + 32);
		const localAt = buf.readUInt32LE(at + 42);
		const path = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
		at += 46 + nameLen + extraLen + commentLen;
		if (path.endsWith('/')) continue;
		if (flags & 1) throw new Error('Encrypted ZIP entries are not supported.');
		total += size;
		if (total > maxBytes) throw new Error(`The archive unpacks to more than ${maxBytes} bytes.`);
		const localName = buf.readUInt16LE(localAt + 26);
		const localExtra = buf.readUInt16LE(localAt + 28);
		const start = localAt + 30 + localName + localExtra;
		const body = buf.subarray(start, start + packedSize);
		let data;
		if (method === 0) data = Buffer.from(body);
		else if (method === 8) data = inflateRawSync(body, { maxOutputLength: Math.max(size, 1) });
		else throw new Error(`ZIP method ${method} is not supported.`);
		out.push({ path, data });
	}
	return out;
}
