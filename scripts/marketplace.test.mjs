// The built-in "Vertex" marketplace: marketplace/connectors.json (read by the MCP connectors
// plugin) and marketplace/skills.json (read by a skills plugin), published with the plugin index
// on the `market` branch. Every entry must survive the reader and every group must name entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_MARKETPLACE, CONNECTORS_INDEX_PATH, normalizeIndex } from '../plugins/mcp-connectors/mcp-connectors/marketplace.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const unique = (list) => new Set(list).size === list.length;

test('the connectors list: every entry is kept by the reader, every group names entries', () => {
	const raw = load(CONNECTORS_INDEX_PATH);
	assert.equal(raw.format, 1);
	assert.ok(Array.isArray(raw.items) && raw.items.length > 0);
	assert.ok(unique(raw.items.map((item) => item.id)), 'ids are unique');
	const { items, groups } = normalizeIndex(raw, BUILTIN_MARKETPLACE.url);
	assert.equal(items.length, raw.items.length);
	for (const item of raw.items) assert.match(item.url, /^https:\/\//, item.id);
	const ids = new Set(items.map((item) => item.id));
	for (const group of raw.groups) for (const id of group.items) assert.ok(ids.has(id), `${group.id}: ${id}`);
	assert.equal(groups.length, raw.groups.length);
});

test('the skills list: every entry has a repository and a path, every group names entries', () => {
	const raw = load('marketplace/skills.json');
	assert.equal(raw.version, 1);
	assert.ok(Array.isArray(raw.items) && raw.items.length > 0);
	assert.ok(unique(raw.items.map((item) => item.id)), 'ids are unique');
	for (const item of raw.items) {
		assert.match(item.repo ?? BUILTIN_MARKETPLACE.url, /^https:\/\/github\.com\/[^/]+\/[^/]+$/, item.id);
		assert.ok(typeof item.path === 'string' && item.path !== '' && !item.path.startsWith('/') && !item.path.includes('..'), item.id);
	}
	const ids = new Set(raw.items.map((item) => item.id));
	for (const group of raw.groups) for (const id of group.items) assert.ok(ids.has(id), `${group.id}: ${id}`);
});

test('the built-in marketplace is this repository, at the branch the market workflow writes', () => {
	assert.deepEqual({ ...BUILTIN_MARKETPLACE }, { url: 'https://github.com/hiboute/vertex-plugins-public', ref: 'market', name: 'Vertex' });
});
