# lean-preset: the Lean mode

A second everyday mode in the new-session picker, beside Standard. It is the
Standard preset of the installed dsh without six rows:

| Row | Tools it brought |
| --- | --- |
| `tool-schedule` | `schedule_create`, `schedule_list`, `schedule_view`, `schedule_edit` |
| `command-goal`, `tool-goal` | `/goal`, `create_goal`, `update_goal`, `get_goal` |
| `tool-subagent-fork` | `subagent_fork` |
| `workflow-ptc`, `tool-workflow` | `workflow` |

Why: every model request carries the schema of every tool, and a self-hosted
model reads all of it before the first word of an answer. These rows are about 15,000 of
the 38,000 characters of tool schemas a Standard chat sends. `subagent`, the
shell, files, search, the web, plans, questions and every Vertex tool stay.

A chat keeps the mode it was started in. Use Standard when a chat needs a
schedule, a goal, a workflow or a fork.

Standard is not the same in every dsh release (0.2.3 renamed
`dsh-tool-office` to `dsh-tool-document`, added `tool-cordis` and turned
`apply_patch` on), so Lean is generated per release: `versions/<dsh
version>.patch.yml`, one committed file for each supported dsh (today
0.2.2-rc.5 and 0.2.3-alpha.4). `build.mjs` reads the Standard preset through
dsh-web-app's exported `presets/*.patch.yml` and never writes into dsh.

- `node build.mjs --write` adds or refreshes the file for the installed dsh
  (the repository's `node_modules`, else the `dsh` on PATH; `--dsh <package
  folder>` names another). Run it after a dsh upgrade.
- `node build.mjs --check` exits 1 when that file is missing or is not what
  the installed dsh makes; the unit test does the same.
- A person's dsh installs the bundle from git with no build step, so
  `cordis.patch.yml`, the patch the bundle declares, is committed: a copy of
  `versions/0.2.3-alpha.4.patch.yml`, the dsh the Vertex image runs, and
  `engines.dsh` starts there (a dsh outside the range skips the bundle at
  start, with a warning). Moving to another dsh: `--write` its file,
  copy it to `cordis.patch.yml` and move `engines.dsh` with it (the
  capability-profiles test checks the three agree). `node build.mjs --install`
  does the check and the copy.

`LEAN_PRESET=0` in the environment leaves the mode out of the picker.

Separately, `capability-profiles/lean.js` (the same plugin) leaves out of every chat, in any
mode, the tools it cannot use: the three `remote_*` tools without an SSH
environment, and `capabilities_discover` while no connector is installed
(`LEAN_TOOLS=0` turns that off).
