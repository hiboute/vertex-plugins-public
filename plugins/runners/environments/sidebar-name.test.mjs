// The sidebar name of a remote environment's control folder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sidebarName } from './index.js';

test('an SSH machine shows its folder and address, a Mac its folder and name', () => {
	assert.equal(sidebarName({ kind: 'ssh', name: 'Box', ssh: { user: 'deploy', host: 'build.test', root: '/srv/app' } }), 'app · deploy@build.test');
	assert.equal(sidebarName({ kind: 'device', name: 'x', device: { name: 'Mac mini', root: '/Users/me/rea' } }), 'rea · Mac mini');
});

test('a plugin machine (the Coder dev box) shows the name its plugin gives it, never its stand-in address', () => {
	const env = { kind: 'ssh', name: 'Coder dev box · nuc-python', managed: { by: 'coder', key: 'devbox' }, ssh: { user: 'coder', host: 'coder-devbox', root: '/home/coder/workspace' } };
	assert.equal(sidebarName(env), 'Coder dev box · nuc-python');
});
