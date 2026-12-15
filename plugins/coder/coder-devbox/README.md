# Coder dev box

A Coder workspace with Docker as an environment of the new-session picker, a
workspace of its own per sandboxed session, and a Coder workspace card on each
project.

## Settings

Set them in the **Settings** section of this page, under the description
(Plugins, Installed, `@local/coder-devbox`), whichever way the plugin was
installed. They are saved in your own dsh profile, for you only, and the plugin
starts again with them. The section says whether Coder takes your token.

| Setting | What | Default when left empty |
| --- | --- | --- |
| Coder address | `http(s)://host[:port]` of your Coder deployment | `CODER_URL` |
| Coder token (secret) | a token of your own Coder account (Coder, Account, Tokens) | `CODER_TOKEN` |
| Max sandboxes | sandbox workspaces of yours at a time | `CODER_MAX_SANDBOXES`, else 4 |

Without an address and a token the plugin does nothing. A dsh started with the
variables needs nothing entered; a value saved on the page wins over them. In
Vertex, admins' dsh get `CODER_URL` (plugin.json) and nobody is handed a
`CODER_TOKEN`: each person pastes their own.

Also needed: a [Coder](https://coder.com) deployment with the templates of this
plugin (see [Set up Coder](https://github.com/hiboute/vertex-plugins-public/blob/main/plugins/coder/templates/README.md)), and the Runners &
environments plugin for the new-session picker.

Everything runs in the person's own dsh, with a token of their own Coder
account: nothing of it runs in the Vertex server, and it only ever sees that
person's workspaces.

## Coder dev box in the picker

A Coder workspace reached over SSH as an environment of the new-session picker.
Its template is the person's choice, in the environment's **Edit environment**
dialog (and in the Settings section of this page): the list holds every
template of their Coder, by the name Coder shows. By default it is
`harness-devbox` (`plugins/coder/templates/harness-devbox`: Docker in a rootless
sidecar, sshd on 2222), the workspace `devbox`; any other template is its own
workspace `devbox-<template>` (`devbox-docker-python`). Switching keeps the other
dev box as it is in Coder; the next session started there uses the new one. The
choice is kept in `$DSH_HOME/coder-devbox/devbox.json` (`GET
/api/coder-devbox/templates`, `POST /api/coder-devbox/devbox-template`).

How a session reaches it depends on the template:

- **Directly**, for a template that takes this plugin's SSH key (parameter
  `harness_ssh_key`): harness-devbox, and the language templates of
  `plugins/coder/templates/docker-dev` pushed with `harness_network`. They run
  the plugin's sshd on the server's Docker network.
- **Through Coder**, for any other (a template on another Docker host, such as
  the NAS or the nuc): the plugin fetches the coder CLI from the person's Coder
  (same version, into `$DSH_HOME/coder-devbox/bin`, about 100 MB once) and opens
  a listener on 127.0.0.1 whose connections go to the workspace agent's own SSH
  server (`coder ssh --stdio`, tunnel.mjs). The listener serves only
  connections of the dsh's own account (Linux `/proc/net/tcp`), since the
  agent's server takes any key. The workspace gets no key and is never
  restarted for one.

The same list offers the person's existing Coder workspaces: picking one
(`{workspace}`) makes it the dev box as it is, in its project folder. One of a
template that takes the key gets it at its next start (a running one is
restarted once for it); any other is reached through Coder. Picking a template
again goes back to that template's own dev box.

Where the core gives each session a workspace of its own (sandboxes), that
workspace is made from the chosen template when it takes the key, else from
harness-devbox. With one of the person's workspaces, or a template reached
through Coder, chosen, sessions run in that one workspace instead. With one of
the person's workspaces, they open its project folder (`~/<repo>`), and the
picker offers Folder only: the workspace already has its repository.

## Sandboxed sessions

With the **Sandboxed** switch of the runners plugin (plugins/runners/environments/README.md),
a session started on Default or a Repositories environment gets a Coder
workspace of its own, named after the session's (first) repository:
`<repo>-<id>`, the id being the first 8 hex digits of the session's key
(`webshop-5c9ce5d0`; `sbx-<key>` for a session without a repository), of the
`harness-devbox` template, with this
account's key, made in the background (`/sandbox/act`
`{action: create}`) and followed by the bundle (`/sandbox/state`) until its
agent is ready and its host key is known. The environments bundle clones the picked
repositories there. Archiving the session deletes the workspace
(`{action: delete}`: its container and volumes). The dev box (`devbox`) is
never one of them. A person has at most `CODER_MAX_SANDBOXES` (default 4)
sandbox workspaces at a time.

## Coder workspace card on a project

The Projects page shows a **Coder workspace** card on each project (admins
only). It makes the workspace `<repo>-<id>` (`webshop-f64551`: the repository's
name, then 6 hex digits of the project's id; the project's name when it has
no repository; another id when the name is taken) of a template the person
picks among those of their Coder that take a project's context (parameter
`harness_context`: the templates of `plugins/coder/templates/docker-dev`, under
whatever names and Docker hosts they were pushed, such as a VPS and a NAS
one), listed by the name Coder shows. Or, instead, one of the person's existing
workspaces of such a template, not another project's (**Or use one of your
existing workspaces**, action `adopt`): Coder is not changed; the project's
context goes in at its next start or apply. **Unlink from this project**
(action `forget`) leaves any workspace as it is in Coder. A new one is made with:

- the project's GitHub remote as `repo_url` (over https, without credentials),
  or for a project that is a folder of its own, the repository linked to it
  (project-memory's `repo`, set from the project's settings on the web, iPhone,
  iPad or Mac);
- the dotfiles `https://github.com/<login>/dotfiles` when that repository exists;
- Claude Code on the server's model, or the person's own Claude login
  (`claude_account`);
- the project's instructions and knowledge files, packed as a gzip tar in the
  template's `harness_context` parameter (60 KB at most, largest files left out
  first). The template unpacks them in `~/.harness/project` and points
  `CLAUDE.local.md` and `~/.codex/AGENTS.md` at them.

**Change** opens the choices. The repository and dotfiles fields list the
person's own GitHub repositories as they type (from the core's git-workspace
bundle, `GET /api/git-workspace/repos`, answered by their own dsh with their own
GitHub token, up to 300); any https or git@ address can still be typed, and an
empty repository makes an empty workspace. A token from the server's GitHub
sign-in is a GitHub App token, which only sees repositories the app is installed
on, so the list says so and links to github.com/settings/installations. Without
the git-workspace bundle the fields are plain text inputs.

The card shows the start step by step, then VS Code, Claude Code and Terminal
links. Workspaces made before keep their names (`p-<project>`, `sbx-<key>`).
When the instructions or files change, it says so and offers **Apply
(restart)**, which restarts the workspace with the new context. Its menu has
Start, Stop, Open in Coder and Delete.

The dsh bundle reads the project through the core's `projectKnowledge` service
and calls Coder itself (backend.mjs, `/project/state` and `/project/act`); its
choices are kept in `$DSH_HOME/coder-devbox/projects.json`.

## Who is who in Coder

The token says it: the plugin acts as the Coder account the token belongs to
(`/api/v2/users/me`), and makes and finds only that account's workspaces.
