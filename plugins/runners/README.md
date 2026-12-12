# Runners & environments

Where a session works, in one plugin. The Coder dev box (plugins/coder) is a plugin of its own and needs this one.

When a session starts its own Coder workspace, it keeps that workspace even if creation finishes immediately. Only the new-session picker registers a new sidebar workspace.

| Part | What it adds |
| --- | --- |
| [Environments for new sessions](environments/README.md) | Pick where a new session works: a server folder, a GitHub repository or an SSH machine, with its variables and a setup script. |
| [Runners & previews](runtime-tools/README.md) | Runs a session's commands and files on your Macs or dev boxes over SSH, and previews the apps a session builds. |

## How the bundle is built

One dsh bundle, `@local/runners`, made of the parts above. Each part is a folder with its own
Host half (`index.js`), rows (`cordis.patch.yml`) and README; `package.json` lists every
part's patch in `dsh.bundle.patch` and names each Host half as an export
(`@local/runners/<part>`). dsh loads one client module per bundle, so `client.js` is joined from
the parts' `client.js` by `scripts/build-clients.mjs` (run it after changing a part's
client; a test checks it). The routes (`/api/<part>/...`), row ids and data folders are
those of the parts, so settings and data are kept from when each part was a bundle of its
own (`@local/environments, @local/runtime-tools`); a Vertex server replaces those bundles by this one on its own.
