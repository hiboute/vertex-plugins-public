import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocs} from './doc-routes.js';

test('simultaneous editor requests share one chat and a failed start can be retried', async () => {
  const sessions = new Map();
  const created = [];
  const services = {
    workspaceRegistry: {list: () => [], create: async () => ({id: 'workspace'})},
    sessionController: {
      prompt() {},
      create: async ({sessionId}) => {
        created.push(sessionId);
        if (created.length === 1) throw new Error('temporarily unavailable');
      },
      list: async () => ({items: created.map((sessionId) => ({sessionId}))}),
    },
  };
  const docs = createDocs({
    optional: (name) => services[name],
    service: () => ({state: async () => ({project: {root: '/example'}})}),
  });
  docs.comments.sessionOf = async (id) => sessions.get(id);
  docs.comments.setSession = async (id, chat) => sessions.set(id, chat);
  const view = {id: 'doc', projectId: 'project', title: 'Example'};
  await assert.rejects(docs.chatOf(view), /temporarily unavailable/);
  const [first, second, other] = await Promise.all([docs.chatOf(view), docs.chatOf(view), docs.chatOf({...view, id: 'other'})]);
  assert.equal(created.length, 3);
  assert.equal(first.sessionId, second.sessionId);
  assert.deepEqual([first.made, second.made], [true, false]);
  assert.notEqual(first.sessionId, other.sessionId);
  assert.equal((await docs.chatOf(view)).sessionId, first.sessionId);
});
