# Contributing

Issues and pull requests are welcome.

- **A change to a plugin.** Keep it inside `plugins/<id>/`, bump the bundle's
  `version` in its `package.json`, update its README, and add or change the
  tests beside the code.
- **A new plugin.** Add `plugins/<id>/` with a `plugin.json` and one or more
  bundles, as described in [plugins/README.md](plugins/README.md). Its
  `description` is one or two plain sentences that someone who does not write
  code understands: what it adds and what it needs. A plugin of several
  parts keeps them in one bundle (`"bundles": ["."]` and `parts`); after
  changing a part's `client.js`, run `node scripts/build-clients.mjs`.
- **Nothing of a deployment.** No host names, IP addresses, keys or personal
  repositories in code, tests or docs: addresses and keys come from settings
  or environment variables with no default that points at a real host. Use
  `example.com`, `acme/app` and `ada` in examples.
- **Tests.** Run them against a Vertex checkout beside this one (README.md,
  "Tests") before you open the pull request: `npm test`, and
  `node --test scripts/build-market.test.mjs` when you touch the index builder.
- Contributions are under the [MIT License](LICENSE).
