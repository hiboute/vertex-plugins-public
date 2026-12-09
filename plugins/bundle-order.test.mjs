// The bundles of a plugin install in plugin.json order (the market index keeps it, and the
// "Choose your plugins" window and Discover follow the index). A bundle whose Host half injects a
// service that a sibling bundle provides stays pending until that sibling is installed, and dsh
// then reports the install as failed. So a bundle that provides a service comes before the
// sibling bundles that inject it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const injected = (source) => {
  const list = /export const inject = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
  return [...list.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
};
const provided = (source) => [...source.matchAll(/ctx\.provide\??\.?\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);

for (const plugin of readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())) {
  const manifest = join(root, plugin.name, 'plugin.json');
  if (!existsSync(manifest)) continue;
  const { bundles = [] } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (bundles.length < 2) continue;
  test(`${plugin.name}: a bundle that provides a service comes before the bundles that inject it`, () => {
    const sources = bundles.map((bundle) => read(join(root, plugin.name, bundle, 'index.js')));
    bundles.forEach((bundle, i) => {
      for (const service of injected(sources[i])) {
        const provider = sources.findIndex((source) => provided(source).includes(service));
        if (provider === -1) continue;
        assert.ok(provider < i, `${bundle} injects ${service}, provided by ${bundles[provider]}: list ${bundles[provider]} first in plugin.json bundles`);
      }
    });
  });
}
