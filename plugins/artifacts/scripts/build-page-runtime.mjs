// Builds artifacts/vendor/react-runtime.js: React and ReactDOM as one minified script that sets
// window.React, window.ReactDOM (createRoot, flushSync, createPortal) and window.ReactJSX (the
// automatic JSX runtime). render.js inlines it into every React artifact, so a component page
// runs without the network. Run after updating react: node plugins/artifacts/scripts/build-page-runtime.mjs
// (--check exits 1 when the file is out of date). Needs esbuild and react in node_modules.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'artifacts', 'vendor', 'react-runtime.js');
const require = createRequire(join(root, '..', '..', 'package.json'));
const esbuild = await import(require.resolve('esbuild'));
const version = JSON.parse(readFileSync(require.resolve('react/package.json'), 'utf8')).version;
const entry = "import * as React from 'react'; import * as Client from 'react-dom/client'; import * as Dom from 'react-dom'; import * as JSX from 'react/jsx-runtime';\n"
  + 'window.React = React; window.ReactDOM = Object.assign({}, Dom, Client); window.ReactJSX = JSX;\n';
const built = await esbuild.build({stdin: {contents: entry, resolveDir: dirname(require.resolve('react/package.json')), loader: 'js'}, bundle: true, minify: true, format: 'iife', write: false,
  define: {'process.env.NODE_ENV': '"production"'}, legalComments: 'none', target: 'es2020', nodePaths: [join(root, '..', '..', 'node_modules')]});
const text = '/* React ' + version + ' and ReactDOM ' + version + ' (MIT License, Copyright (c) Meta Platforms, Inc. and affiliates). Built by scripts/build-page-runtime.mjs. */\n'
  + built.outputFiles[0].text;
if (/[^\x00-\x7f]/.test(text)) throw new Error('The runtime is not ASCII.');
if (process.argv.includes('--check')) {
  let now = '';
  try { now = readFileSync(out, 'utf8'); } catch { /* missing */ }
  if (now !== text) { console.error('artifacts/vendor/react-runtime.js is out of date: run node plugins/artifacts/scripts/build-page-runtime.mjs'); process.exit(1); }
} else {
  writeFileSync(out, text);
  console.log('wrote', out, text.length, 'bytes');
}
