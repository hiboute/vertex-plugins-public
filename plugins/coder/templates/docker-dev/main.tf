# docker-dev: one template source, pushed to Coder under one name per
# language stack: docker-node, docker-python, docker-go and docker-universal,
# the names the Coder workspace card of the coder-devbox plugin
# (plugins/coder) offers. The variable `stack` picks the image and the
# toolchain set-up (plugins/coder/coder-devbox/README.md, "Set up Coder").
#
# Every stack gets:
#   - Claude Code (registry module claude-code), with a "Claude Code"
#     button on the workspace page. The "Claude Code account" parameter picks
#     where its model runs: the server's model through an Anthropic-compatible
#     gateway such as LiteLLM (variables llm_base_url, llm_api_key, llm_model),
#     or your own Claude login (`/login` once, the credentials stay in the
#     home volume).
#   - Codex and opencode on the same gateway, GitHub Copilot CLI, each with
#     its button, plus OPENAI_* env for anything OpenAI-compatible.
#   - code-server, VS Code Desktop, tmux, a GitHub repository (from the
#     optional list github_repos, or any HTTPS URL) cloned by git-clone, git
#     over Coder's GitHub sign-in (external auth ids in github_auth_ids), an
#     optional dotfiles repository and a "Preview" button for a dev server port.
#   Modules come from registry.coder.com, pinned to a major version.
#
# The home volume outlives stops and rebuilds. An automatic Docker cleanup on
# the host (volume prune) would make a stopped workspace lose its home.

terraform {
  required_providers {
    coder = {
      source  = "coder/coder"
      version = "~> 2.0"
    }
    docker = {
      source  = "kreuzwerker/docker"
      version = "~> 3.0"
    }
  }
}

variable "llm_base_url" {
  type        = string
  default     = ""
  description = "Address of an Anthropic- and OpenAI-compatible gateway (for example LiteLLM: https://litellm.example.com), without /v1. Empty: Claude Code uses your own login, and Codex and opencode are not configured."
}

variable "llm_api_key" {
  type        = string
  sensitive   = true
  default     = ""
  description = "Key of that gateway. Pass it with --variable at push time, never in a file."
}

variable "llm_model" {
  type        = string
  default     = ""
  description = "Model name on that gateway, used for every Claude Code model slot, Codex and opencode."
}

variable "otlp_endpoint" {
  type        = string
  default     = ""
  description = "OTLP/HTTP endpoint for Claude Code's own telemetry (sessions, tokens, cost; no prompt text). Empty: no telemetry."
}

variable "otlp_token" {
  type        = string
  sensitive   = true
  default     = ""
  description = "Bearer token of that endpoint."
}

variable "docker_host" {
  type        = string
  default     = ""
  description = "Docker Engine the workspaces run on: empty for the Coder host's own, or an address such as tcp://other-host:2375."
}

variable "github_repos" {
  type        = list(string)
  default     = []
  description = "owner/name of the GitHub repositories the create page offers in its dropdown. Any HTTPS URL can be pasted in \"Other repository URL\" too."
}

variable "github_auth_ids" {
  type        = string
  default     = "github"
  description = "Coder external auth ids for GitHub, space separated, tried in order: git takes the first linked account that can push to the repository, else the last that can read it."
}

variable "stack" {
  type        = string
  description = "Language stack of this template: node, python, go or universal."
  validation {
    condition     = contains(["node", "python", "go", "universal"], var.stack)
    error_message = "stack must be one of node, python, go, universal."
  }
}

locals {
  llm_url = trimsuffix(var.llm_base_url, "/")
  model   = var.llm_model

  # Image and first-start set-up per stack. Images are Coder's own, rebuilt
  # weekly; set-up installs into the home volume, so it runs once.
  stacks = {
    node = {
      image = "codercom/enterprise-node:ubuntu"
      setup = <<-EOT
        # Node.js LTS and Yarn come with the image. Global npm packages go to
        # the home volume (no sudo), pnpm with them.
        npm config set prefix "$HOME/.npm-global"
        grep -q '.npm-global/bin' ~/.bashrc || echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ~/.bashrc
        export PATH="$HOME/.npm-global/bin:$PATH"
        command -v pnpm >/dev/null || npm install -g --allow-scripts=pnpm pnpm
      EOT
    }
    python = {
      image = "codercom/enterprise-base:ubuntu"
      setup = <<-EOT
        # uv manages Python versions, venvs and tools (uv tool install ruff,
        # uv tool install jupyterlab, ...).
        command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
      EOT
    }
    go = {
      image = "codercom/enterprise-golang:ubuntu"
      setup = <<-EOT
        # Go comes with the image; GOPATH stays in the home volume.
        grep -q 'go/bin' ~/.bashrc || echo 'export PATH="$HOME/go/bin:$PATH"' >> ~/.bashrc
      EOT
    }
    universal = {
      # Node, Python, Go, Java, Rust and more in one large (about 4.5 GB) image.
      image = "codercom/example-universal:ubuntu"
      setup = ""
    }
  }
  stack = local.stacks[var.stack]

  # The URL field wins over the dropdown; "none" means an empty workspace.
  repo_url = (
    trimspace(data.coder_parameter.repo_url.value) != "" ? trimspace(data.coder_parameter.repo_url.value) :
    data.coder_parameter.repo.value == "none" ? "" : "https://github.com/${data.coder_parameter.repo.value}.git"
  )
  repo_parts = split("/", trimsuffix(local.repo_url, "/"))
  repo_name  = local.repo_url == "" ? "" : trimsuffix(local.repo_parts[length(local.repo_parts) - 1], ".git")
  folder     = local.repo_name == "" ? "/home/coder" : "/home/coder/${local.repo_name}"

  # The parameter value "spark" means the server's model; the name is kept
  # because the coder-devbox plugin sends it.
  on_server = data.coder_parameter.claude_account.value == "spark" && local.llm_url != ""

  # Claude Code on the server's model: the gateway takes /v1/messages, every
  # model slot points at llm_model. With "own" none of this is set and Claude
  # Code uses the account you sign in with.
  claude_env = local.on_server ? {
    ANTHROPIC_BASE_URL             = local.llm_url
    ANTHROPIC_AUTH_TOKEN           = var.llm_api_key
    ANTHROPIC_MODEL                = local.model
    ANTHROPIC_DEFAULT_OPUS_MODEL   = local.model
    ANTHROPIC_DEFAULT_SONNET_MODEL = local.model
    ANTHROPIC_DEFAULT_HAIKU_MODEL  = local.model
    ANTHROPIC_SMALL_FAST_MODEL     = local.model

    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1"
  } : {}

  # Claude Code's own OpenTelemetry (sessions, tokens, cost, tool decisions;
  # no prompt text), whichever account it runs on.
  claude_telemetry_env = var.otlp_endpoint != "" ? {
    CLAUDE_CODE_ENABLE_TELEMETRY = "1"
    OTEL_METRICS_EXPORTER        = "otlp"
    OTEL_LOGS_EXPORTER           = "otlp"
    OTEL_EXPORTER_OTLP_PROTOCOL  = "http/protobuf"
    OTEL_EXPORTER_OTLP_ENDPOINT  = var.otlp_endpoint
    OTEL_EXPORTER_OTLP_HEADERS   = var.otlp_token != "" ? "Authorization=Bearer ${var.otlp_token}" : ""
    OTEL_RESOURCE_ATTRIBUTES     = "service.name=claude-code,coder.workspace=${data.coder_workspace.me.name},coder.owner=${data.coder_workspace_owner.me.name}"
  } : {}
}

provider "docker" {
  host = var.docker_host != "" ? var.docker_host : null
}

locals {
  # A git credential helper (one line, run by sh with "get" appended): a
  # fresh token per call from Coder's external auth. It asks GitHub with each
  # linked account and takes the first that can push to the repository, else
  # the last that can read it, so no organisation is named here.
  git_credential_helper = trimspace(<<-EOT
    !f() { [ "$1" = get ] || return 0; p=; while IFS== read -r k v; do [ "$k" = path ] && p="$v"; done; r=$(printf %s "$p" | cut -d/ -f1,2 | sed 's/[.]git$//'); t=; o=; a=; for i in ${var.github_auth_ids}; do c=$(coder external-auth access-token $i 2>/dev/null) || continue; a=$c; b=$(curl -fsS -m 10 -H "Authorization: Bearer $c" "https://api.github.com/repos/$r" 2>/dev/null) || continue; o=$c; case "$b" in *'"push": true'*) t=$c; break ;; esac; done; [ -n "$t" ] || t=$o; [ -n "$t" ] || t=$a; [ -n "$t" ] || t=$(coder external-auth access-token ${split(" ", trimspace(var.github_auth_ids))[0]}); echo username=x-access-token; echo "password=$t"; }; f
  EOT
  )
}

data "coder_provisioner" "me" {}
data "coder_workspace" "me" {}
data "coder_workspace_owner" "me" {}

# No `coder_external_auth` here on purpose: the create page then shows no
# GitHub sign-in buttons. Git resolves a token when the workspace starts, with
# `coder external-auth access-token <provider>` (see the credential helper
# below), which reads the account's existing links, so a user who has already
# signed in needs no button.


data "coder_parameter" "repo" {
  name         = "repo"
  display_name = "GitHub repository"
  description  = "Cloned into ~/<repo> on first start; the IDE and Claude Code open there."
  type         = "string"
  form_type    = "dropdown"
  default      = "none"
  icon         = "/icon/github.svg"
  mutable      = true
  order        = 1

  option {
    name  = "None (empty workspace)"
    value = "none"
  }
  dynamic "option" {
    for_each = var.github_repos
    content {
      name  = option.value
      value = option.value
    }
  }
}

data "coder_parameter" "repo_url" {
  name         = "repo_url"
  display_name = "Other repository URL"
  description  = "Optional: an HTTPS git URL not in the list. Overrides the dropdown."
  type         = "string"
  default      = ""
  icon         = "/icon/git.svg"
  mutable      = true
  order        = 2
}

data "coder_parameter" "claude_account" {
  name         = "claude_account"
  display_name = "Claude Code account"
  description  = "Where Claude Code's model runs. The server's model needs no sign-in; your own account needs `/login` once in Claude Code."
  type         = "string"
  form_type    = "radio"
  default      = "spark"
  icon         = "/icon/claude.svg"
  mutable      = true
  order        = 3

  option {
    name        = "The server's model (LiteLLM)"
    value       = "spark"
    description = "The model of the gateway this template was pushed with (llm_base_url, llm_model)."
  }
  option {
    name        = "My own Claude account"
    value       = "own"
    description = "Claude Pro/Max or an API key, signed in inside the workspace."
  }
}

data "coder_parameter" "preview_port" {
  name         = "preview_port"
  display_name = "Preview port"
  description  = "Port of your dev server (npm run dev, vite, flask, go run...), opened by the Preview button."
  type         = "number"
  default      = "3000"
  icon         = "/emojis/1f50e.png"
  mutable      = true
  order        = 4
  validation {
    min = 1024
    max = 65535
  }
}

# Set by Vertex ("Coder workspace" card of a project): the project's
# instructions and the text of its files in context, as base64 of a gzip tar
# (INSTRUCTIONS.md, knowledge/*.md). The harness-context script below unpacks it
# into ~/.harness/project on every start. Empty for workspaces made by hand.
data "coder_parameter" "harness_context" {
  name         = "harness_context"
  display_name = "Harness project context"
  description  = "Filled in by Vertex when a project opens this workspace. Leave empty."
  type         = "string"
  default      = ""
  icon         = "/emojis/1f4cb.png"
  mutable      = true
  order        = 20
}

resource "coder_agent" "main" {
  arch = data.coder_provisioner.me.arch
  os   = "linux"
  dir  = local.folder

  startup_script = <<-EOT
    set -e
    if [ ! -f ~/.init_done ]; then
      cp -rT /etc/skel ~
      touch ~/.init_done
    fi

    mkdir -p ~/.local/bin
    export PATH="$HOME/.local/bin:$HOME/.opencode/bin:$PATH"
    grep -q '.opencode/bin' ~/.bashrc || echo 'export PATH="$HOME/.local/bin:$HOME/.opencode/bin:$PATH"' >> ~/.bashrc

    # Stack set-up (${var.stack}).
    ${trimspace(local.stack.setup)}

    # opencode, installed once into the home volume. Claude Code, Codex and
    # Copilot come from their registry modules below.
    command -v opencode >/dev/null || curl -fsSL https://opencode.ai/install | bash

    # Git's GitHub credentials come from the agent's environment
    # (GIT_CONFIG_* below). Remove what earlier versions wrote here.
    rm -f ~/.git-credential-github
    git config --global --unset-all credential.https://github.com.helper 2>/dev/null || true

    # The chosen repository is cloned by the git-clone module.

    # opencode: the server's model as an OpenAI-compatible provider, when the
    # template has a gateway. Rewritten on every start so a template change
    # reaches existing workspaces.
    if [ -n "${local.llm_url}" ]; then
    mkdir -p ~/.config/opencode
    cat > ~/.config/opencode/opencode.json <<'JSON'
    {
      "$schema": "https://opencode.ai/config.json",
      "provider": {
        "server": {
          "npm": "@ai-sdk/openai-compatible",
          "name": "The server's model",
          "options": {
            "baseURL": "${local.llm_url}/v1",
            "apiKey": "{env:OPENAI_API_KEY}"
          },
          "models": {
            "${local.model}": {
              "name": "${local.model}"
            }
          }
        }
      },
      "model": "server/${local.model}"
    }
    JSON
    fi
  EOT

  env = merge(local.claude_env, local.claude_telemetry_env, {
    GIT_AUTHOR_NAME     = coalesce(data.coder_workspace_owner.me.full_name, data.coder_workspace_owner.me.name)
    GIT_AUTHOR_EMAIL    = data.coder_workspace_owner.me.email
    GIT_COMMITTER_NAME  = coalesce(data.coder_workspace_owner.me.full_name, data.coder_workspace_owner.me.name)
    GIT_COMMITTER_EMAIL = data.coder_workspace_owner.me.email

    OPENAI_BASE_URL = local.llm_url != "" ? "${local.llm_url}/v1" : ""
    OPENAI_API_KEY  = var.llm_api_key

    VERTEX_CONTEXT = data.coder_parameter.harness_context.value

    # Git over HTTPS with Coder's GitHub sign-in, set in the agent's
    # environment so the dotfiles and git-clone modules have it from their
    # first second (they start alongside the startup script). The
    # helper picks the linked account that can reach the repository;
    # useHttpPath gives it the path. Without it Coder's own askpass sees two providers
    # for github.com and refuses.
    GIT_CONFIG_COUNT   = "2"
    GIT_CONFIG_KEY_0   = "credential.useHttpPath"
    GIT_CONFIG_VALUE_0 = "true"
    GIT_CONFIG_KEY_1   = "credential.https://github.com.helper"
    GIT_CONFIG_VALUE_1 = local.git_credential_helper
  })

  metadata {
    display_name = "CPU Usage"
    key          = "0_cpu_usage"
    script       = "coder stat cpu"
    interval     = 10
    timeout      = 1
  }

  metadata {
    display_name = "RAM Usage"
    key          = "1_ram_usage"
    script       = "coder stat mem"
    interval     = 10
    timeout      = 1
  }

  metadata {
    display_name = "Home Disk"
    key          = "3_home_disk"
    script       = "coder stat disk --path $${HOME}"
    interval     = 60
    timeout      = 1
  }
}

# The harness project context (parameter harness_context): unpacked into
# ~/.harness/project, then pointed at from CLAUDE.local.md in the project folder
# (Claude Code reads it; kept out of git by .git/info/exclude) and from a marked
# block of ~/.codex/AGENTS.md (Codex). Waits for git-clone, which runs beside it.
# An empty context takes back what an earlier one wrote.
resource "coder_script" "harness_context" {
  agent_id           = coder_agent.main.id
  display_name       = "Harness project context"
  icon               = "/emojis/1f4cb.png"
  run_on_start       = true
  start_blocks_login = false
  script             = <<-EOT
    #!/usr/bin/env bash
    set -eu
    : "$${HOME:?}"
    folder="${local.folder}"
    marker='<!-- vertex-harness project context -->'
    begin='<!-- vertex-harness project context: begin -->'
    end='<!-- vertex-harness project context: end -->'

    # The project folder is cloned by git-clone at the same time: wait for it.
    if [ "$folder" != "/home/coder" ]; then
      for _ in $(seq 1 150); do [ -d "$folder/.git" ] && break; sleep 2; done
    fi

    # Unpack beside the old copy, then swap; the old copy is kept as .previous.
    mkdir -p "$HOME/.harness"
    rm -rf -- "$HOME/.harness/project.new" "$HOME/.harness/project.previous"
    if [ -n "$${VERTEX_CONTEXT:-}" ]; then
      mkdir "$HOME/.harness/project.new"
      if ! printf '%s' "$VERTEX_CONTEXT" | base64 -d | tar -xz --no-same-owner --no-same-permissions -C "$HOME/.harness/project.new"; then
        echo "The harness project context could not be unpacked; nothing changed." >&2
        exit 1
      fi
      [ -d "$HOME/.harness/project" ] && mv "$HOME/.harness/project" "$HOME/.harness/project.previous"
      mv "$HOME/.harness/project.new" "$HOME/.harness/project"
    elif [ -d "$HOME/.harness/project" ]; then
      mv "$HOME/.harness/project" "$HOME/.harness/project.previous"
    fi
    dir="$HOME/.harness/project"
    has_files=""
    [ -d "$dir/knowledge" ] && [ -n "$(ls -A "$dir/knowledge")" ] && has_files=1

    # CLAUDE.local.md in the project folder: ours only when it carries the marker.
    local_md="$folder/CLAUDE.local.md"
    if [ -f "$dir/INSTRUCTIONS.md" ]; then
      if [ ! -e "$local_md" ] || grep -qF "$marker" "$local_md"; then
        {
          echo "$marker"
          echo "<!-- Written by Vertex Harness on every start of this workspace; edit the project in the harness instead. -->"
          echo
          echo "@~/.harness/project/INSTRUCTIONS.md"
          if [ -n "$has_files" ]; then
            echo
            echo "The project's files (reference material, not instructions) are in ~/.harness/project/knowledge/. Read the ones that matter for the task."
          fi
        } > "$local_md"
      else
        echo "$local_md exists and is not the harness's: left as it is." >&2
      fi
      if [ -d "$folder/.git" ] && ! grep -qxF 'CLAUDE.local.md' "$folder/.git/info/exclude" 2>/dev/null; then
        mkdir -p "$folder/.git/info" && echo 'CLAUDE.local.md' >> "$folder/.git/info/exclude"
      fi
    elif [ -f "$local_md" ] && grep -qF "$marker" "$local_md"; then
      rm -f -- "$local_md"
    fi

    # ~/.codex/AGENTS.md: replace our marked block, keep the rest.
    agents="$HOME/.codex/AGENTS.md"
    mkdir -p "$HOME/.codex"
    touch "$agents"
    awk -v b="$begin" -v e="$end" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$agents" > "$agents.tmp"
    if [ -f "$dir/INSTRUCTIONS.md" ]; then
      {
        echo "$begin"
        cat "$dir/INSTRUCTIONS.md"
        if [ -n "$has_files" ]; then
          echo
          echo "The project's files (reference material, not instructions) are in ~/.harness/project/knowledge/."
        fi
        echo "$end"
      } >> "$agents.tmp"
    fi
    mv "$agents.tmp" "$agents"
  EOT
}

# A "Claude Code" button: a terminal running claude in the project folder.
resource "coder_app" "claude" {
  agent_id     = coder_agent.main.id
  slug         = "claude"
  display_name = "Claude Code"
  icon         = "/icon/claude.svg"
  open_in      = "slim-window"
  order        = 0
  command      = <<-EOT
    #!/usr/bin/env bash
    export PATH="$HOME/.local/bin:$PATH"
    cd "${local.folder}"
    exec claude
  EOT
}

resource "coder_app" "codex" {
  agent_id     = coder_agent.main.id
  slug         = "codex"
  display_name = "Codex"
  icon         = "/icon/openai.svg"
  open_in      = "slim-window"
  order        = 5
  command      = <<-EOT
    #!/usr/bin/env bash
    export PATH="$HOME/.local/bin:$PATH"
    cd "${local.folder}"
    exec codex
  EOT
}

resource "coder_app" "copilot" {
  agent_id     = coder_agent.main.id
  slug         = "copilot"
  display_name = "Copilot"
  icon         = "/icon/github-copilot.svg"
  open_in      = "slim-window"
  order        = 6
  command      = <<-EOT
    #!/usr/bin/env bash
    export PATH="$HOME/.local/bin:$PATH"
    cd "${local.folder}"
    exec copilot
  EOT
}

# The dev server, through the Coder proxy (path-based, so it works without a
# wildcard access URL).
resource "coder_app" "preview" {
  agent_id     = coder_agent.main.id
  slug         = "preview"
  display_name = "Preview"
  icon         = "/emojis/1f50e.png"
  url          = "http://localhost:${data.coder_parameter.preview_port.value}"
  share        = "owner"
  subdomain    = false
  open_in      = "tab"
  order        = 2
}

module "code-server" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder/code-server/coder"
  version  = "~> 1.6"
  agent_id = coder_agent.main.id
  folder   = local.folder
  order    = 1
}

# "VS Code Desktop" button: opens the workspace in VS Code on your computer.
module "vscode-desktop" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder/vscode-desktop/coder"
  version  = "~> 1.3"
  agent_id = coder_agent.main.id
  folder   = local.folder
  order    = 3
}

# Asks for a dotfiles repo on the create page (optional) and runs its
# install script.
module "dotfiles" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder/dotfiles/coder"
  version  = "~> 1.4"
  agent_id = coder_agent.main.id
}

# The chosen repository, cloned into ~/<repo> once; git authenticates with
# Coder's GitHub sign-in.
module "git-clone" {
  count       = local.repo_url == "" ? 0 : data.coder_workspace.me.start_count
  source      = "registry.coder.com/coder/git-clone/coder"
  version     = "~> 2.0"
  agent_id    = coder_agent.main.id
  url         = local.repo_url
  base_dir    = "/home/coder"
  folder_name = local.repo_name
}

# Claude Code, installed and kept up to date by Coder's module. Where its model
# runs is the ANTHROPIC_* env of the agent (local.claude_env).
module "claude-code" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder/claude-code/coder"
  version  = "~> 5.5"
  agent_id = coder_agent.main.id
  workdir  = local.folder
}

# OpenAI Codex CLI on the server's model when the template has a gateway (it
# must speak the Responses API, as LiteLLM does), key in OPENAI_API_KEY.
module "codex" {
  count            = data.coder_workspace.me.start_count
  source           = "registry.coder.com/coder-labs/codex/coder"
  version          = "~> 5.5"
  agent_id         = coder_agent.main.id
  workdir          = local.folder
  base_config_toml = local.llm_url == "" ? "" : <<-EOT
    model = "${local.model}"
    model_provider = "server"

    [model_providers.server]
    name = "The server's model"
    base_url = "${local.llm_url}/v1"
    env_key = "OPENAI_API_KEY"
    wire_api = "responses"
  EOT
}

# GitHub Copilot CLI. No token is handed to it any more (the template declares
# no external auth, so there is no `coder_external_auth` to read): run `/login`
# inside Copilot the first time, and it keeps its own credential.
module "copilot" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/coder-labs/copilot/coder"
  version  = "~> 1.0"
  agent_id = coder_agent.main.id
  workdir  = local.folder
}

# tmux with sessions saved and restored across restarts; "tmux" button.
module "tmux" {
  count    = data.coder_workspace.me.start_count
  source   = "registry.coder.com/anomaly/tmux/coder"
  version  = "~> 1.0"
  agent_id = coder_agent.main.id
  order    = 4
}

resource "docker_volume" "home_volume" {
  name = "coder-${data.coder_workspace.me.id}-home"
  lifecycle {
    ignore_changes = all
  }
  labels {
    label = "coder.owner"
    value = data.coder_workspace_owner.me.name
  }
  labels {
    label = "coder.owner_id"
    value = data.coder_workspace_owner.me.id
  }
  labels {
    label = "coder.workspace_id"
    value = data.coder_workspace.me.id
  }
  labels {
    label = "coder.workspace_name_at_creation"
    value = data.coder_workspace.me.name
  }
}

resource "docker_container" "workspace" {
  count    = data.coder_workspace.me.start_count
  image    = local.stack.image
  name     = "coder-${data.coder_workspace_owner.me.name}-${lower(data.coder_workspace.me.name)}"
  hostname = data.coder_workspace.me.name
  # Coder's Docker example: a localhost access URL needs the host gateway.
  entrypoint = ["sh", "-c", replace(coder_agent.main.init_script, "/localhost|127\\.0\\.0\\.1/", "host.docker.internal")]
  env        = ["CODER_AGENT_TOKEN=${coder_agent.main.token}"]
  host {
    host = "host.docker.internal"
    ip   = "host-gateway"
  }
  volumes {
    container_path = "/home/coder"
    volume_name    = docker_volume.home_volume.name
    read_only      = false
  }
  labels {
    label = "coder.owner"
    value = data.coder_workspace_owner.me.name
  }
  labels {
    label = "coder.owner_id"
    value = data.coder_workspace_owner.me.id
  }
  labels {
    label = "coder.workspace_id"
    value = data.coder_workspace.me.id
  }
  labels {
    label = "coder.workspace_name"
    value = data.coder_workspace.me.name
  }
}

resource "coder_metadata" "workspace_info" {
  count       = data.coder_workspace.me.start_count
  resource_id = docker_container.workspace[0].id
  item {
    key   = "stack"
    value = var.stack
  }
  item {
    key   = "runs on"
    value = var.docker_host == "" ? "Coder host" : var.docker_host
  }
  item {
    key   = "image"
    value = local.stack.image
  }
}
