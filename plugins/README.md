# Plugins

A plugin is what a deployment adds to Vertex without changing it: one folder
under `plugins/<id>/`, with a `plugin.json` and one or more dsh bundles. A
person installs a bundle from the plugin index (Plugins, Discover), which puts
it in their web profile's `node_modules/@local/` and lists it in
`dsh.profile.bundles`. A Vertex server can also load plugins from
`VERTEX_PLUGINS_DIR` (its image: `/opt/harness/plugins`), one folder each: its
gate loads their server parts (`gate/plugins.mjs` in hiboute/vertex) and links
their bundles into every person's web profile at each start.

## plugin.json

```json
{
  "id": "runners",
  "name": "Runners & environments",
  "description": "One or two plain sentences: what it adds and what it needs.",
  "bundles": ["runtime-tools", "environments"],
  "market": {
    "runtime-tools": { "title": "Runners & previews", "description": "What this bundle adds and needs, on its own." },
    "environments": { "title": "Environments for new sessions", "description": "..." }
  },
  "gate": "gate.mjs",
  "env": { "admins": ["CODER_URL"], "everyone": [] },
  "secrets": [],
  "switches": [{ "id": "chat", "name": "Chat mode", "routes": ["/api/chat-mode"], "rows": ["Chat mode"], "does": "...", "doesNot": "..." }]
}
```

| Field | What |
| --- | --- |
| `id` | lowercase letters, digits and dashes; unique; the folder's name |
| `name` | what people and admins read |
| `description` | one or two plain sentences a non-technical person understands: what it adds and what it needs. It is the index entry's description of a single-bundle plugin, and what an onboarding shows for the plugin |
| `bundles` | folders of dsh bundles inside the plugin (each with its `package.json` and `cordis.patch.yml`); `.` is the plugin folder itself |
| `parts` | for a bundle `.`: the part folders it is made of, in order (see "One bundle, several parts") |
| `market` | for a plugin with several bundles: each bundle's own `title` and `description` in the index, so every entry reads on its own |
| `gate` | optional: the plugin's part in a Vertex gate, a module inside the plugin |
| `env` | deployment variables a Vertex gate hands to each person's dsh: to admins only, or to everyone |
| `secrets` | variables whose values never show in a self-test sentence |
| `switches` | feature switches of a Vertex server: the routes they refuse and the sidebar rows they hide |

Values never go in a plugin: addresses and keys come from the person's
settings or the deployment's environment, with no default that points at a
real host.

## One bundle, several parts

A plugin whose features only make sense together ships them as one bundle, so
Discover shows it once and it installs and updates as a whole: Projects,
Runners & environments and Chat mode. Its `plugin.json` says
`"bundles": ["."]` and lists `parts`; the plugin folder is the package:

- `package.json` names the bundle, lists every part's `cordis.patch.yml` in
  `dsh.bundle.patch` (after its own), and exports each part's Host half as
  `<bundle>/<part>`, which the part's rows name;
- `cordis.patch.yml` holds the bundle's own row, named like the package, with
  a Host half that does nothing (`index.js`): dsh loads the client module of
  the package for it;
- `client.js` joins the parts' `client.js` into that one module
  (`scripts/build-clients.mjs`, checked by a test): each part's factory runs
  and `apply` applies them in `parts` order.

A part keeps its routes, row ids and data folders, so splitting or joining
parts never moves a person's settings or data.

## The index

`scripts/build-market.mjs` writes the plugin index (format 1,
`@deepseek-ai/dsh-plugin-market-index`) with one entry per bundle:

- the entry's `title` and `description` come from `plugin.json` (`market`
  for a plugin with several bundles), else from the bundle's `package.json`;
- its `metadata.keywords` hold the bundle's `keywords` and
  `vertex-plugin:<id>`, which names the plugin, so an onboarding can group the
  bundles of one plugin;
- the label `needs-vertex` marks a bundle that needs a Vertex server: a gate
  part, deployment variables, a declared `vertex` block, or a peer dependency
  on Vertex's kit (`@local/vertex-kit`);
- `icon` is the bundle's `icon.svg` as a data URL (under 32 KiB), when it has
  one;
- each version installs from the commit the index was built from:
  `source {type: "git", url, commit, path}`.

## A bundle

- `package.json` with `name` (`@local/<name>`, so installs from other indexes
  line up), `version`, `license: "MIT"`, `description`, `keywords` (with
  `dsh-plugin`), `author`, `homepage`, `repository` with `directory`,
  `engines.dsh` (the dsh versions it is tested with) and `dsh.bundle.patch`.
- `cordis.patch.yml`: the rows it adds to the profile.
- A README: Discover shows the README of the pinned commit as the plugin's page.
- Tests beside the code (`*.test.mjs`), run against a Vertex checkout (see the
  top-level README).

Bump a bundle's `version` when it changes, so Discover offers the update.

## The gate part

The `gate` module exports `createGatePlugin(ctx)`, which returns an object
with any of these, each optional:

| Hook | When the gate calls it |
| --- | --- |
| `cookies` | names of the plugin's own cookies, never passed to a dsh |
| `stripHeaders` | header name prefixes a browser may not send to a dsh |
| `publicRoute(req, res)` | before any sign-in (a webhook door); `true` when answered |
| `harnessRoute(req, res, {access, url, me})` | an address under `/__harness/`; `true` when answered |
| `route(req, res, {user, access, dsh, origin})` | a signed-in request, before it goes to the person's dsh; `true` when answered |
| `env(user)`, `revoke(user)` | more variables for a person's dsh, and their end |
| `attention(login)` | items for the Inbox and notifications |
| `checks` | self-test checks: `{id, name, run, failed?}` |
| `links(me)` | addresses an app may open (`/__harness/api/me` `links`) |
| `start()`, `stop()` | after the gate listens, and at its stop |

Every call is guarded: a plugin that throws is reported on the Status page and
never breaks the gate or another plugin. None of the plugins here has a gate
part today: everything runs in each person's own dsh.

## Importing the core

A bundle may peer-depend on Vertex's kit, `@local/vertex-kit` (hiboute/vertex
`kit/`), which a Vertex server links into every profile. Tests may import
Vertex itself as `vertex-core/...` (for example `vertex-core/gate/pack-list.mjs`);
runtime code never does (`native-install.test.mjs` checks it).
