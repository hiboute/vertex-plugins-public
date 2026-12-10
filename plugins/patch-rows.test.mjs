// Every dsh package a bundle's patch names (`name: '@deepseek-ai/...'`, subpaths included) must
// resolve in the core's dsh: a row that does not resolve makes its preset fail to load
// ("never started") while the rest of the profile boots.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const modules = process.env.VERTEX_TEST_MODULES || path.join(here, '..', 'node_modules')
const require = createRequire(path.join(modules, 'resolve-from-here.js'))

// A bundle whose engines.dsh leaves out the core's dsh is skipped there at start, rows unread.
const coreDsh = (() => { try { return require('@deepseek-ai/dsh/package.json').version } catch { return null } })()
const semver = (() => { try { return require('semver') } catch { return null } })()
// A part of a plugin made of parts in one bundle has no package.json of its own: the plugin folder's counts.
const runsOnCore = (bundleDir) => {
  const own = path.join(bundleDir, 'package.json')
  const range = JSON.parse(fs.readFileSync(fs.existsSync(own) ? own : path.join(path.dirname(bundleDir), 'package.json'), 'utf8')).engines?.dsh
  return !range || !coreDsh || !semver || semver.satisfies(coreDsh, range, { includePrerelease: true })
}

for (const plugin of fs.readdirSync(here, { withFileTypes: true }).filter((e) => e.isDirectory())) {
  for (const bundle of fs.readdirSync(path.join(here, plugin.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const patch = path.join(here, plugin.name, bundle.name, 'cordis.patch.yml')
    if (!fs.existsSync(patch)) continue
    const skip = !runsOnCore(path.join(here, plugin.name, bundle.name)) && `engines.dsh leaves out the core's dsh ${coreDsh}`
    test(`${plugin.name}/${bundle.name}: every dsh row of the patch resolves`, { skip }, () => {
      const missing = [...fs.readFileSync(patch, 'utf8').matchAll(/name:\s*['"]?(@deepseek-ai\/[^'"\s]+)/g)]
        .map((m) => m[1])
        .filter((name) => { try { require.resolve(name); return false } catch { return true } })
      assert.deepEqual(missing, [])
    })
  }
}
