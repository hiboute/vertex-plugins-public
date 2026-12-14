import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadSkills, parseSkill, registerSkills } from './skills.js';

test('parseSkill reads front matter and body', () => {
  const s = parseSkill('---\nname: artifact-doc\ndescription: "Docs: a, b"\n---\n# Docs\n\nBody\n');
  assert.deepEqual(s, {name: 'artifact-doc', description: 'Docs: a, b', content: '# Docs\n\nBody\n'});
  assert.throws(() => parseSkill('# no front matter'), /front matter/);
  assert.throws(() => parseSkill('---\nname: x\n---\nbody'), /description/);
});

test('every shipped skill parses, is named after its folder, and is substantial', async () => {
  for (const s of await loadSkills()) {
    assert.match(s.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(s.description.length > 40 && s.description.length <= 1024, s.name + ' description');
    assert.ok(s.content.length > 1500, s.name + ' body is too thin');
  }
});

test('registerSkills registers each skill once the skills service is there', async () => {
  const root = await mkdtemp(join(tmpdir(), 'skills-'));
  await mkdir(join(root, 'artifact-x'));
  await writeFile(join(root, 'artifact-x/SKILL.md'), '---\nname: artifact-x\ndescription: Make an x artifact.\n---\nHow.\n');
  const got = [];
  let run;
  registerSkills({inject: (deps, fn) => { assert.deepEqual(deps, ['skills']); run = fn; }}, root);
  await run({skills: {register: (s) => { got.push(s); return () => {}; }}});
  assert.equal(got.length, 1);
  assert.equal(got[0].name, 'artifact-x');
  assert.equal(got[0].source, 'runtime');
  assert.equal(got[0].content, 'How.\n');
});
