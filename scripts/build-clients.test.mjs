// The joined client half of a plugin made of parts in one bundle (scripts/build-clients.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expected, joinClients, joinedBundles } from './build-clients.mjs';

/** Runs a client.js as dsh's module loader would and answers its registration. */
function load(source, required = {}) {
	const loaded = [];
	const window = { __ModuleLoader__: { load: (registration) => loaded.push(registration) } };
	new Function('window', source)(window);
	assert.equal(loaded.length, 1, 'one module per bundle');
	return { id: loaded[0].id, exports: loaded[0].factory((name) => required[name] ?? {}) };
}

test('one module named like the bundle, applying every part in order and undoing them in reverse', () => {
	const part = (name, inject) => `// ${name}\nwindow.__ModuleLoader__.load({\n  id: '@local/${name}',\n  factory: (require) => {\n    const marks = require('marks');\n    return { inject: ${JSON.stringify(inject)}, helper_${name}: 1, apply(ctx) { marks.push('on ${name}'); return () => marks.push('off ${name}'); } };\n  },\n});\n`;
	const marks = [];
	const { id, exports } = load(joinClients('@local/group', [{ part: 'one', source: part('one', ['slots', 'layout']) }, { part: 'two', source: part('two', ['slots', 'locale']) }]), { marks });
	assert.equal(id, '@local/group');
	assert.deepEqual(exports.inject, ['slots', 'layout', 'locale']);
	assert.equal(exports.helper_one, 1);
	assert.equal(exports.helper_two, 1);
	const undo = exports.apply({});
	undo();
	assert.deepEqual(marks, ['on one', 'on two', 'off two', 'off one']);
});

test('a part that does not register exactly once is refused', () => {
	assert.throws(() => joinClients('@local/x', [{ part: 'p', source: 'export default 1' }]), /p\/client\.js: expected one line/);
});

test('every joined client.js is what its parts make, and registers every part', () => {
	const bundles = joinedBundles();
	assert.ok(bundles.length >= 3);
	for (const bundle of bundles) {
		assert.equal(readFileSync(join(bundle.dir, 'client.js'), 'utf8'), expected(bundle), `${bundle.dir}/client.js: run node scripts/build-clients.mjs`);
		const pkg = JSON.parse(readFileSync(join(bundle.dir, 'package.json'), 'utf8'));
		assert.equal(pkg.exports['./client'], './client.js');
		assert.ok(pkg.files.includes('client.js'));
	}
});
