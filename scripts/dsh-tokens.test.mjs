// Every dsh theme custom property a plugin reads exists in dsh (scripts/dsh-tokens.txt). A name dsh
// does not define always takes its fallback, so the page ignores dark mode and themes (the L'Oréal
// theme left the Projects page white that way).
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const known = new Set(readFileSync(join(root, 'scripts/dsh-tokens.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')));
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(m?js|css)$/.test(name) && !/test\.mjs$/.test(name)) files.push(path);
  }
})(join(root, 'plugins'));

test('plugins read only theme tokens that dsh defines', () => {
  const unknown = [];
  for (const file of files) {
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:var\(\s*|['"])(--dsw-(?:alias|specific|font)-[a-zA-Z0-9-]+)/g)) {
      if (!known.has(name)) unknown.push(`${relative(root, file)}: ${name}`);
    }
  }
  assert.deepEqual([...new Set(unknown)], []);
});
