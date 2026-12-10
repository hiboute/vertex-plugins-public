import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMarket, canonicalRepo, DEFAULT_REPO, pluginKeyword } from './build-market.mjs';

const files = {
	'plugins/today/plugin.json': { id: 'today', name: 'Today', description: 'The day at a glance.', bundles: ['today'] },
	'plugins/today/today/package.json': { name: '@local/today', version: '1.0.1', dsh: { bundle: true }, engines: { dsh: '>=0.2.1-rc.5' }, keywords: ['x', 3] },
	'plugins/today/today/icon.svg': '<svg/>',
	'plugins/today/today/README.md': '# Today',
	'plugins/voice/plugin.json': { id: 'voice', name: 'Voice', bundles: ['page', 'built'], gate: 'gate.mjs', env: { admins: ['VOICEBOX_URL'] } },
	'plugins/voice/page/package.json': { name: '@local/voice-page', version: '2.0.0', description: 'Voices.', dsh: { bundle: true } },
	'plugins/kit/plugin.json': {
		id: 'kit', name: 'Kit', description: 'Two bundles on the kit.', bundles: ['a', 'b'],
		market: { a: { title: 'Kit: first', description: 'The first one, on its own.' } },
	},
	'plugins/kit/a/package.json': { name: '@local/a', version: '1.0.0', dsh: { bundle: true }, peerDependencies: { '@local/vertex-kit': '^1.0.0' }, keywords: ['vertex-plugin:kit'] },
	'plugins/kit/b/package.json': { name: '@local/b', version: '1.0.0', description: 'B itself.', dsh: { bundle: true } },
	'plugins/group/plugin.json': { id: 'group', name: 'Group', description: 'Three parts in one bundle.', bundles: ['.'], parts: ['one', 'two'] },
	'plugins/group/package.json': { name: '@local/group', version: '2.0.0', description: 'Not this one.', dsh: { bundle: { patch: ['./cordis.patch.yml', './one/cordis.patch.yml'] } } },
	'plugins/group/icon.svg': '<svg/>',
	'plugins/group/README.md': '# Group',
};
const read = (p) => (p in files ? Buffer.from(typeof files[p] === 'string' ? files[p] : JSON.stringify(files[p])) : null);
const commit = 'a'.repeat(40);

test('one entry per bundle, pinned to the commit, with what Discover shows', () => {
	const index = buildMarket({ repo: 'git+https://github.com/o/r.git', commit, time: 1700000000, list: () => ['voice', 'today', 'empty'], read });
	assert.equal(index.format, 1);
	assert.deepEqual(index.title, { en: 'Vertex plugins', fr: 'Plugins Vertex' });
	assert.deepEqual(index.plugins.map((p) => p.name), ['@local/today', '@local/voice-page']);
	const [today, voice] = index.plugins;
	assert.equal(today.title, 'Today');
	assert.equal(today.description, 'The day at a glance.');
	assert.equal(today.author, 'Vertex');
	assert.equal(today.icon, `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`);
	assert.deepEqual(today.metadata, { labels: [], keywords: ['x', 'vertex-plugin:today'] });
	assert.equal(today.homepage, `https://github.com/o/r/tree/${commit}/plugins/today/today#readme`);
	assert.deepEqual(today.versions, [{ version: '1.0.1', publishTimestamp: 1700000000, source: { type: 'git', url: 'https://github.com/o/r', commit, path: 'plugins/today/today' }, engines: { dsh: '>=0.2.1-rc.5' } }]);
	// A plugin with a server part is labelled; a bundle not in the repository (a built part) is left out.
	assert.equal(voice.title, 'Voice: page');
	assert.equal(voice.description, 'Voices.');
	assert.deepEqual(voice.metadata, { labels: ['needs-vertex'], keywords: ['vertex-plugin:voice'] });
	assert.equal(voice.versions[0].engines, undefined);
});

test('a plugin of several bundles: each entry reads on its own and names its plugin', () => {
	const [a, b] = buildMarket({ repo: DEFAULT_REPO, commit, time: 1, list: () => ['kit'], read }).plugins;
	assert.equal(a.title, 'Kit: first');
	assert.equal(a.description, 'The first one, on its own.');
	// The kit is Vertex's: a bundle that peer-depends on it needs a Vertex server. The keyword is not repeated.
	assert.deepEqual(a.metadata, { labels: ['needs-vertex'], keywords: [pluginKeyword('kit')] });
	assert.equal(a.repository.url, 'https://github.com/hiboute/vertex-plugins-public');
	// No `market` row: the bundle's own description, never the plugin's, which speaks of every bundle.
	assert.equal(b.title, 'Kit: b');
	assert.equal(b.description, 'B itself.');
	assert.deepEqual(b.metadata, { labels: [], keywords: ['vertex-plugin:kit'] });
});

test('a plugin made of parts in one bundle (the plugin folder): one entry that reads like the plugin', () => {
	const [group] = buildMarket({ repo: 'https://github.com/o/r', commit, time: 1, list: () => ['group'], read }).plugins;
	assert.equal(group.name, '@local/group');
	assert.equal(group.title, 'Group');
	assert.equal(group.description, 'Three parts in one bundle.');
	assert.equal(group.homepage, `https://github.com/o/r/tree/${commit}/plugins/group#readme`);
	assert.deepEqual(group.repository, { url: 'https://github.com/o/r', directory: 'plugins/group' });
	assert.deepEqual(group.versions[0].source, { type: 'git', url: 'https://github.com/o/r', commit, path: 'plugins/group' });
	assert.deepEqual(group.metadata.keywords, ['vertex-plugin:group']);
});

test('refuses what Discover could not install', () => {
	assert.throws(() => buildMarket({ repo: 'https://github.com/o/r', commit: 'HEAD', time: 1, list: () => [], read }), /full lowercase SHA/);
	assert.throws(() => canonicalRepo('http://github.com/o/r'), /https/);
	const bad = { ...files, 'plugins/today/today/package.json': { name: '@local/today', version: '1' } };
	assert.throws(() => buildMarket({ repo: 'https://github.com/o/r', commit, time: 1, list: () => ['today'], read: (p) => (p in bad ? Buffer.from(typeof bad[p] === 'string' ? bad[p] : JSON.stringify(bad[p])) : null) }), /not a dsh bundle/);
});
