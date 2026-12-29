# Vertex plugins

The public plugins of [Vertex](https://github.com/hiboute/vertex), the
multi-user server that runs DeepSeek Harness (dsh) for each person. Each
plugin is a folder of native dsh bundles that a person installs from
Discover, on dsh's own Plugins page. A blank Vertex server ships none of them:
each person picks the ones they want.

## The plugins

| Plugin | What it adds | Needs | Folder |
| --- | --- | --- | --- |
| Projects | Projects like in the Claude app: knowledge, the project chat and its threads, settings, tool profiles, and a Lean mode | a Vertex server | `plugins/projects` |
| Artifacts | Pages, documents, slides, sheets, diagrams and files the assistant publishes, with versions and a viewer | a Vertex server, Projects | `plugins/artifacts` |
| Automation tasks addons | Adds to dsh's own Automation tasks: GitHub and API triggers, a model and permission mode per task, checks after each run, a result webhook | a Vertex server | `plugins/automations` |
| Chat mode | A Chat / Code switcher for plain conversations with web search, and an answer that goes on when the model's stream drops halfway | a Vertex server | `plugins/chat` |
| Pull request status | A branch per session and its pull request above the message box | a GitHub sign-in | `plugins/git-pr-status` |
| Short sidebar | The pages you pick stay in the sidebar, the others go under More | nothing | `plugins/sidebar-more` |
| Sidebar tools in the header | One icon per side panel tool in the session header | nothing | `plugins/sidebar-tools` |
| Sub-agents on another model | Helper agents of a chat on another model you pick | a Vertex server | `plugins/subagent-models` |
| Runners & environments | Commands on your Macs and dev boxes, app previews, and where a new session works (folder, repository, SSH) | a Vertex server | `plugins/runners` |
| Coder dev box | A Coder workspace with its own Docker for sessions, and a Coder card on each project | a Coder server with [its templates](plugins/coder/templates), a Coder token, Runners & environments | `plugins/coder` |
| MCP connectors | A Connectors tab in Plugins: MCP servers from a marketplace or by address, their sign-in and tool permissions, and a built-in GitHub connector | a Vertex server; GitHub: a GitHub sign-in | `plugins/mcp-connectors` |
| Skills | A Skills tab in Plugins: create, upload and edit your skills with earlier versions, and install skills from marketplaces (the built-in Vertex list or any GitHub repository) | nothing; private marketplace repositories: a GitHub sign-in | `plugins/skills` |
| Writing help | Fix, improve, rewrite, tone, fluent English, translate and ask, with your own models: what the Vertex keyboard on iPhone and iPad uses in every app | nothing | `plugins/writing` |

"A Vertex server" means the bundle uses Vertex's kit (`@local/vertex-kit`),
which the server links into every profile: on a plain `dsh web` it does not
load. Discover shows those entries with the label "Needs a Vertex server".

## Install from Discover

The index is published on the `market` branch of this repository by the
`market` workflow, at every push to main. Add it in dsh:

1. Open **Plugins** and turn on **Custom plugin indexes** (it adds the
   **Discover** tab).
2. In **Discover**, add the index:

   ```
   git+https://github.com/hiboute/vertex-plugins-public.git?ref=market
   ```

   Write it exactly like this: dsh accepts only the canonical form of a git
   index address, and `path=index.json` is the default, so it is left out.
3. **Install** the plugins you want. dsh clones each one at the commit the
   index pins, and Discover offers an update when a new version is published.

A Vertex server lists this index in Discover by default, and its first-run
onboarding offers these plugins to each person with the title and description
of their index entries. Every entry carries the keyword `vertex-plugin:<plugin
id>`, so the onboarding groups a plugin's entries. Projects, Runners &
environments and Chat mode are each one bundle made of several parts, so each
is one entry; a Vertex server moves people who installed their former separate
bundles to the one bundle on its own.

## The Vertex marketplace

`marketplace/` holds the curated lists of the built-in "Vertex" marketplace:
`connectors.json` (the MCP servers the MCP connectors plugin offers, grouped)
and `skills.json` (skills the Skills plugin offers, each a folder of a GitHub
repository). The `market` workflow publishes them with the index, on the
`market` branch, where the plugins read them. A person adds more marketplaces
(a GitHub repository with the same files, or a URL serving the connectors
list) in the plugin; they are kept in `$DSH_HOME/vertex-marketplaces.json`
(`{"version": 1, "marketplaces": [{url, ref, name, addedAt}]}`), one file
for connectors and skills alike.

## Tests

The tests run against a Vertex checkout beside this one (`../vertex`, a clone
of hiboute/vertex, or `VERTEX_CORE`), whose `node_modules` holds `vertex-core`
(Vertex itself) and every dependency the plugins use. Node 24:

```sh
(cd ../vertex && npm ci --ignore-scripts)
npm run link-core
npm test            # unit; node scripts/test.mjs all for browser and runtime too
```

To build the index by hand, from the commit at HEAD:

```sh
node scripts/build-market.mjs --repo https://github.com/hiboute/vertex-plugins-public --out index.json
```

## Contribute a plugin

Add a folder `plugins/<id>/` with a `plugin.json` and its bundles, and open a
pull request ([CONTRIBUTING.md](CONTRIBUTING.md)). In short:

- `plugin.json` names the plugin, its bundles, and a `description` of one or
  two plain sentences: what it adds and what it needs. Prefer one bundle per
  plugin: a plugin of several parts keeps them in one bundle, the plugin
  folder itself (`"bundles": ["."]` and `parts`, see plugins/README.md).
- Each bundle is a dsh bundle (`package.json` with `dsh.bundle`, a
  `cordis.patch.yml`, a README), MIT, with tests beside the code.
- No address, key or personal data in the code: everything a plugin needs
  from a deployment comes from its settings or environment variables.

The whole contract, and how the index is built from it, is in
[plugins/README.md](plugins/README.md).

## Layout

```
plugins/<id>/                 one folder per plugin (contract in plugins/README.md)
plugins/coder/templates/      the Coder templates the Coder dev box plugin needs
marketplace/                  the built-in marketplace: connectors.json, skills.json
scripts/build-market.mjs      the plugin index (format 1) of a commit
scripts/marketplace.test.mjs  checks the marketplace lists
scripts/test.mjs              runs the tests (unit, browser, runtime)
.github/workflows/            market (index and marketplace/ on the market branch) and tests
```

## License

[MIT](LICENSE), Vertex contributors.
