# Set up Coder

The plugin needs two kinds of templates on your Coder deployment, both in
`plugins/coder/templates` of this repository:

| Template name | Source | Used by |
| --- | --- | --- |
| `harness-devbox` | `harness-devbox` | the Coder dev box of the picker (by default), and sandboxed sessions |
| `docker-node`, `docker-python`, `docker-go`, `docker-universal` | `docker-dev`, pushed once per stack | the Coder workspace card of a project, and the dev box when pushed with `harness_network` |

The names are only defaults: the project card lists every template of your
Coder with the `harness_context` parameter (any push of `docker-dev`, such as
one per Docker host with `--variable docker_host=...`), and the dev box's
choice every template with the `harness_ssh_key` parameter, both by the name
Coder shows (`coder templates edit <name> --display-name ...`).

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
   # harness_network: as for harness-devbox, so each can be a dev box too.
   # Leave it out for a Docker host the server cannot reach.
   for stack in node python go universal; do
     coder templates push "docker-$stack" -d docker-dev --yes \
       --variable stack="$stack" \
       --variable harness_network=vertex_default \
       --variable llm_base_url=https://litellm.example.com \
       --variable llm_model=my-model \
       --variable llm_api_key="$LITELLM_KEY"
   done
   ```

   Each template's variables, with their defaults, are at the top of its
   `main.tf` (GitHub sign-in ids, the repositories its dropdown offers, the
   Docker host, telemetry). Hosts that restrict unprivileged user namespaces
   (Ubuntu 24.04 and later) need the AppArmor profile
   `harness-devbox/docker-dind-rootless.apparmor` loaded first:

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
