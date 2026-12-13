# Projects

Projects like in the Claude app, in one plugin: everything below is installed and updated together.

| Part | What it adds |
| --- | --- |
| [Knowledge](project-memory/README.md) | A page for each project with its memories, files and briefs, which every chat of the project can use. |
| [Project chat and threads](project-threads/README.md) | A project chat where a coordinator splits requests into threads, follows them and reports back. |
| [Project settings](project-settings/README.md) | The settings dialog of a project chat: name, memory, environment, usage and advanced options. |
| [Tool profiles](capability-profiles/README.md) | Profiles that limit which tools a session may use, with connector tools loaded only when a task needs them. |
| [Lean mode](lean-preset/README.md) | A mode of the new-session picker with the usual coding tools but no scheduling, goals or workflows, so answers start sooner. Generated for one dsh release, which `engines.dsh` names. |

The project overview lists each folder once, even when a workspace or chat reaches it through a symbolic link. Separate worktrees keep their own entries.

## How the bundle is built

One dsh bundle, `@local/projects`, made of the parts above. Each part is a folder with its own
Host half (`index.js`), rows (`cordis.patch.yml`) and README; `package.json` lists every
part's patch in `dsh.bundle.patch` and names each Host half as an export
(`@local/projects/<part>`). dsh loads one client module per bundle, so `client.js` is joined from
the parts' `client.js` by `scripts/build-clients.mjs` (run it after changing a part's
client; a test checks it). The routes (`/api/<part>/...`), row ids and data folders are
those of the parts, so settings and data are kept from when each part was a bundle of its
own (`@local/project-memory, @local/project-threads, @local/project-settings, @local/capability-profiles, @local/lean-preset`); a Vertex server replaces those bundles by this one on its own.
