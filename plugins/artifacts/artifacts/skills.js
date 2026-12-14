/**
 * artifacts/skills: one skill per kind of artifact, as Claude's artifact types ship one each.
 * Every skills/<name>/SKILL.md of this package (YAML front matter `name` and `description`, then
 * the instructions) is registered with dsh's skill registry, so the model sees each one in its
 * skill list and loads the whole guide when it makes or changes that kind of artifact. A host
 * without the skill registry (no `skills` service) runs the plugin without them.
 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), 'skills');

/**
 * Parses a SKILL.md: front matter with `name:` and `description:` lines, then the body.
 * @param {string} text the file's text.
 * @returns {{name: string, description: string, content: string}} the skill.
 */
export function parseSkill(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) throw new Error('SKILL.md needs front matter between --- lines.');
  const field = (key) => {
    const line = m[1].split('\n').find((l) => l.startsWith(key + ':'));
    if (!line) throw new Error('SKILL.md front matter needs ' + key + '.');
    const value = line.slice(key.length + 1).trim();
    return /^".*"$/.test(value) ? JSON.parse(value) : value;
  };
  return {name: field('name'), description: field('description'), content: m[2].trim() + '\n'};
}

/**
 * Reads every skills/<dir>/SKILL.md of this package.
 * @param {string} [root] the skills folder (tests pass their own).
 * @returns {Promise<Array<{name: string, description: string, content: string, path: string}>>} the skills, by name.
 */
export async function loadSkills(root = ROOT) {
  const out = [];
  let dirs = [];
  try { dirs = await readdir(root, {withFileTypes: true}); } catch (error) { if (error?.code === 'ENOENT') return out; throw error; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const path = join(root, d.name, 'SKILL.md');
    const skill = parseSkill(await readFile(path, 'utf8'));
    if (skill.name !== d.name) throw new Error(path + ': name ' + JSON.stringify(skill.name) + ' must equal its folder.');
    out.push({...skill, path});
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Registers the skills with the host's skill registry when it has one.
 * @param {object} ctx the plugin's Cordis context.
 * @param {string} [root] the skills folder.
 */
export function registerSkills(ctx, root = ROOT) {
  const ready = loadSkills(root);
  ctx.inject?.(['skills'], async (child) => {
    for (const s of await ready) child.skills.register({name: s.name, description: s.description, content: s.content, path: s.path, source: 'runtime'});
  });
}
