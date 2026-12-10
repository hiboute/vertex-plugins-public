// The Projects bundle declares the dsh release its Lean mode is generated from (engines.dsh), and the
// suites may run on an older dsh (the one Vertex's checkout installs). There, dsh would skip the whole
// bundle at start; the profile of a suite grants dsh's own exact-version exemption instead
// (compatibility.json, what `dsh plugin allow-version` writes), so the parts under test load. Only the
// Lean preset, which names tools of the newer release, may then fail to start.
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * Grants each bundle at `dirs` the exemption for the core's dsh in the profile at `profile`.
 * @param {string} profile a web profile folder.
 * @param {string} modules the node_modules the suite runs dsh from.
 * @param {string[]} dirs bundle folders.
 */
export async function allowOnCoreDsh(profile, modules, dirs) {
	const version = JSON.parse(readFileSync(createRequire(join(modules, 'x.js')).resolve('@deepseek-ai/dsh/package.json'), 'utf8')).version;
	const out = {};
	for (const dir of dirs) {
		const { name, version: own } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
		out[`${name}@${own}`] = [version];
	}
	await writeFile(join(profile, 'compatibility.json'), JSON.stringify(out, null, 2));
}
