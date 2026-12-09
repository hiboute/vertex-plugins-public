# Coder dev box

> On a dsh of your own: you need a [Coder](https://coder.com) deployment with
> the templates of this plugin (`../templates`, see "Set up Coder" below), a
> token of your own Coder account, and the Runners & environments plugin for
> the new-session picker.

A Coder workspace of the `harness-devbox` template
(`plugins/coder/templates/harness-devbox`: Docker in a rootless sidecar, sshd on
2222) as an environment of the new-session picker.

Everything runs in the person's own dsh, with a token of their own Coder
account: nothing of it runs in the Vertex server, and it only ever sees that
person's workspaces. Each person who installs the plugin opens its page
(Plugins, Installed, Coder dev box) and sets:

| Setting | What | Default |
| --- | --- | --- |
| Coder address | `http(s)://host[:port]` of Coder | `CODER_URL` |
| Token (secret) | a token of their own Coder account (Coder, Account, Tokens) | `CODER_TOKEN` |
| Max sandboxes | sandbox workspaces at a time | `CODER_MAX_SANDBOXES`, else 4 |

Without an address and a token the plugin does nothing. In Vertex, admins'
dsh get `CODER_URL` (plugin.json); nobody is handed a `CODER_TOKEN`.

## Set up Coder

The plugin needs two kinds of templates on your Coder deployment, both in
`plugins/coder/templates` of this repository:

| Template name | Source | Used by |
| --- | --- | --- |
| `harness-devbox` | `templates/harness-devbox` | the Coder dev box of the picker, and sandboxed sessions |
| `docker-node`, `docker-python`, `docker-go`, `docker-universal` | `templates/docker-dev`, pushed once per stack | the Coder workspace card of a project |

1. Push them with the Coder CLI, signed in as a template admin
   (`coder login https://coder.example.com`):

   ```sh
   cd plugins/coder/templates
   # The dev box. harness_network: the Docker network of the Vertex (or dsh)
   # container, so the server reaches the box's sshd by name.
   coder templates push harness-devbox -d harness-devbox --yes \
     --variable harness_network=vertex_default
   # One template per stack. llm_*: an optional Anthropic- and
   # OpenAI-compatible gateway (LiteLLM) for Claude Code, Codex and opencode;
   # leave them out and Claude Code uses each person's own Claude login.
   for stack in node python go universal; do
     coder templates push "docker-$stack" -d docker-dev --yes \
       --variable stack="$stack" \
       --variable llm_base_url=https://litellm.example.com \
       --variable llm_model=my-model \
       --variable llm_api_key="$LITELLM_KEY"
   done
   ```

   Each template's variables, with their defaults, are at the top of its
   `main.tf` (GitHub sign-in ids, the repositories its dropdown offers, the
   Docker host, telemetry). Hosts that restrict unprivileged user namespaces
   (Ubuntu 24.04 and later) need the AppArmor profile
   `templates/harness-devbox/docker-dind-rootless.apparmor` loaded first:

   ```sh
   sudo install -m 0644 docker-dind-rootless.apparmor /etc/apparmor.d/docker-dind-rootless
   sudo apparmor_parser -r /etc/apparmor.d/docker-dind-rootless
   ```

2. Each person creates a token of their own Coder account: in Coder, Account,
   Tokens, or `coder tokens create --name vertex --lifetime 720h`.
3. They paste the Coder address and that token in Vertex's onboarding, or on
   the plugin's page (Plugins, Installed, Coder dev box). On a dsh of your own,
   `CODER_URL` and `CODER_TOKEN` in its environment do the same.

- The picker shows **Coder dev box** once the plugin is set up. Starting a
  session there makes the person's workspace (`devbox`) if they have none,
  starts it if it is stopped, or restarts it with this account's key if it
  holds another, and waits until its
  agent is ready (up to about 75 s per try; a box still building says so, and the
  next start picks up where it is).
- The key pair is the Vertex account's own, `~/.ssh/id_vertex_coder`, made on
  first use. Only the public half goes to Coder, as the template's
  `harness_ssh_key` parameter.
- The box's host key comes from Coder itself (the agent's `1_known_hosts`
  metadata, over the authenticated API) and is written in `~/.ssh/known_hosts`:
  nothing is trusted on first sight.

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
no repository; another id when the name is taken) of a `docker-*` template,
with:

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
