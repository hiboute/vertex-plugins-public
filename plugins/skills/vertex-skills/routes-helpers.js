/** What the routes need from store.js and zip.js, and reading an upload. */

import { readZip } from './zip.js';
import { SkillError, MAX_FILES, MAX_BYTES } from './store.js';

export { createStore, SkillError } from './store.js';

/**
 * The files of an upload.
 * @param filename - the uploaded file's name: `.zip` and `.skill` are ZIP
 *   archives, `.md` one skill file.
 * @param data - the file, base64.
 * @returns [{ path, data }].
 */
export function readZipFiles(filename, data) {
	const name = String(filename ?? '');
	const buf = Buffer.from(String(data ?? ''), 'base64');
	if (!buf.length) throw new SkillError('The file is empty.');
	if (buf.length > MAX_BYTES * 2) throw new SkillError('The file is too large.');
	if (/\.md$/i.test(name)) return [{ path: 'SKILL.md', data: buf }];
	if (/\.(zip|skill)$/i.test(name) || buf.readUInt32LE(0) === 0x04034b50) {
		try {
			return readZip(buf, { maxFiles: MAX_FILES * 2, maxBytes: MAX_BYTES });
		} catch (error) {
			throw new SkillError(error.message);
		}
	}
	throw new SkillError('Upload a .zip or .skill archive of a skill folder, or its SKILL.md.');
}
