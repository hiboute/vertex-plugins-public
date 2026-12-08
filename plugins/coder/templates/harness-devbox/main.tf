# harness-devbox: a Coder workspace with its own Docker, which the coder-devbox
# plugin (plugins/coder) uses as an SSH environment of the new-session picker.
# Push it with `coder templates push harness-devbox` (plugins/coder/coder-devbox/README.md,
# "Set up Coder").
#
# Three containers per workspace, on a network of their own:
#   workspace  codercom/enterprise-base (Ubuntu, sudo), the Coder agent, and an
#              sshd of the `coder` user on port 2222. When `harness_network`
#              is set it also joins that Docker network, as
#              coder-<owner>-<workspace>, which is the host the harness
#              connects to. Key login only, from the public key in the
#              "Harness SSH public key" parameter.
#   docker     docker:dind-rootless: a Docker daemon running as an unprivileged
#              user in a user namespace, with no host socket and no
#              --privileged. Only the workspace reaches it (tcp://docker:2375
#              on the private network). It mounts the same home volume at
#              /home/coder, so `docker run -v ~/repo:/app` sees the files the
#              agent sees.
#   volumes    home (/home/coder) and docker data (images, build cache), both
#              kept across stops and rebuilds. An automatic Docker cleanup on
#              the host (volume prune) would make a stopped workspace lose them.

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

locals {
  name      = "coder-${data.coder_workspace_owner.me.name}-${lower(data.coder_workspace.me.name)}"
  ssh_port  = 2222
  ssh_key   = trimspace(data.coder_parameter.harness_ssh_key.value)
  workspace = "/home/coder/workspace"
  labels = {
    "coder.owner"        = data.coder_workspace_owner.me.name
    "coder.owner_id"     = data.coder_workspace_owner.me.id
    "coder.workspace_id" = data.coder_workspace.me.id
  }
}

variable "harness_network" {
  type        = string
  default     = ""
  description = "Docker network of the Vertex (or dsh) server's container, which the workspace joins so the server reaches its sshd by container name. Empty: the workspace joins no other network, and the server must reach it another way."
}

variable "github_auth_ids" {
  type        = string
  default     = "github"
  description = "Coder external auth ids for GitHub, space separated, tried in order: git takes the first linked account that can push to the repository, else the last that can read it."
}

variable "dind_apparmor_profile" {
  type        = string
  default     = "docker-dind-rootless"
  description = "AppArmor profile of the Docker sidecar. Hosts that restrict unprivileged user namespaces (Ubuntu 24.04 and later) need one that allows userns: docker-dind-rootless.apparmor beside this file. Empty: unconfined."
}

provider "docker" {}

data "coder_provisioner" "me" {}
data "coder_workspace" "me" {}
data "coder_workspace_owner" "me" {}

# No `coder_external_auth` here on purpose: the create page then shows no
# GitHub sign-in buttons, and the harness's Coder plugin, which makes and
# starts boxes through the API where nobody can click one, is not blocked
# either. Git resolves a token when the box starts with
# `coder external-auth access-token <provider>` (see the credential helper
# below), which reads the account's existing links.


data "coder_parameter" "harness_ssh_key" {
  name         = "harness_ssh_key"
  display_name = "Harness SSH public key"
  description  = "The ssh-ed25519 public key of your harness account (cat ~/.ssh/id_ed25519.pub in a harness terminal). Only this key can log in."
  type         = "string"
  default      = ""
  icon         = "/icon/terminal.svg"
  mutable      = true
  order        = 1
  validation {
    regex = "^$|^ssh-(ed25519|rsa) [A-Za-z0-9+/=]+( .*)?$"
    error = "One OpenSSH public key line (ssh-ed25519 AAAA... comment)."
  }
}

resource "coder_agent" "main" {
  arch = data.coder_provisioner.me.arch
  os   = "linux"
  dir  = local.workspace

  startup_script = <<-EOT
    set -e
    if [ ! -f ~/.init_done ]; then
      cp -rT /etc/skel ~
      touch ~/.init_done
    fi
    mkdir -p ${local.workspace} ~/.local/bin

    # What the harness needs on an SSH host (python3 for its worker, bash) and
    # what agents expect: sshd, the Docker CLI, Node.
    missing=""
    command -v sshd >/dev/null || [ -x /usr/sbin/sshd ] || missing="$missing openssh-server"
    command -v python3 >/dev/null || missing="$missing python3"
    command -v docker >/dev/null || missing="$missing docker.io"
    command -v node >/dev/null || missing="$missing nodejs npm"
    if [ -n "$missing" ]; then
      sudo apt-get update -qq
      sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $missing
    fi

    # Git over HTTPS with Coder's GitHub sign-in, for github.com only. The identity
    # is the one that can reach the repository: the helper asks GitHub with
    # each linked account (variable github_auth_ids) and takes the first that
    # can push, else the last that can read, whatever the organisation.
    cat > ~/.git-credential-github <<'SH'
#!/bin/sh
[ "$1" = get ] || exit 0
path=""
while IFS='=' read -r key value; do
  [ "$key" = "path" ] && path="$value"
done
repo=$(printf %s "$path" | cut -d/ -f1,2 | sed 's/[.]git$//')
write="" read="" any=""
for id in ${var.github_auth_ids}; do
  token=$(coder external-auth access-token "$id" 2>/dev/null) || continue
  any=$token
  body=$(curl -fsS -m 10 -H "Authorization: Bearer $token" "https://api.github.com/repos/$repo" 2>/dev/null) || continue
  read=$token
  case "$body" in *'"push": true'*) write=$token; break ;; esac
done
token=$write
[ -n "$token" ] || token=$read
[ -n "$token" ] || token=$any
[ -n "$token" ] || token=$(coder external-auth access-token ${split(" ", trimspace(var.github_auth_ids))[0]})
echo username=x-access-token
echo "password=$token"
SH
    chmod 0755 ~/.git-credential-github
    git config --global --unset-all credential.helper 2>/dev/null || true
    git config --global credential.useHttpPath true
    git config --global --replace-all credential.https://github.com.helper '!~/.git-credential-github'

    # sshd as the coder user, on 2222, key login only. Its host key lives in the
    # home volume, so the known_hosts line given to the harness stays valid
    # across rebuilds.
    mkdir -p ~/.sshd ~/.ssh && chmod 700 ~/.sshd ~/.ssh
    sudo mkdir -p /run/sshd
    [ -f ~/.sshd/ssh_host_ed25519_key ] || ssh-keygen -q -t ed25519 -N "" -f ~/.sshd/ssh_host_ed25519_key
    cat > ~/.sshd/sshd_config <<CONF
    Port ${local.ssh_port}
    HostKey $HOME/.sshd/ssh_host_ed25519_key
    PidFile $HOME/.sshd/sshd.pid
    AuthorizedKeysFile $HOME/.sshd/authorized_keys
    AllowUsers coder
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PubkeyAuthentication yes
    UsePAM no
    PermitUserEnvironment no
    AllowAgentForwarding no
    X11Forwarding no
    PrintMotd no
    # A login through sshd has none of the container's environment: give it
    # the Docker daemon and the per-user bin folder.
    SetEnv DOCKER_HOST=tcp://docker:2375 PATH=$HOME/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
CONF
    # Only the key from the template parameter, rewritten on every start.
    if [ -n "$VERTEX_SSH_KEY" ]; then
      printf '%s\n' "$VERTEX_SSH_KEY" > ~/.sshd/authorized_keys
    else
      : > ~/.sshd/authorized_keys
    fi
    chmod 600 ~/.sshd/authorized_keys
    [ -f ~/.sshd/sshd.pid ] && kill "$(cat ~/.sshd/sshd.pid)" 2>/dev/null || true
    /usr/sbin/sshd -f ~/.sshd/sshd_config -E ~/.sshd/sshd.log

    # The Docker daemon of the sidecar takes a few seconds on a cold start.
    for i in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 2; done
    docker info --format 'docker {{.ServerVersion}} ready ({{.SecurityOptions}})' || echo "Docker sidecar not answering yet: docker logs ${local.name}-docker on the Docker host"
  EOT

  env = {
    GIT_AUTHOR_NAME     = coalesce(data.coder_workspace_owner.me.full_name, data.coder_workspace_owner.me.name)
    GIT_AUTHOR_EMAIL    = data.coder_workspace_owner.me.email
    GIT_COMMITTER_NAME  = coalesce(data.coder_workspace_owner.me.full_name, data.coder_workspace_owner.me.name)
    GIT_COMMITTER_EMAIL = data.coder_workspace_owner.me.email
    DOCKER_HOST         = "tcp://docker:2375"
    VERTEX_SSH_KEY      = local.ssh_key
  }

  # What to paste into the harness: the SSH environment's fields and the host
  # key line for ~/.ssh/known_hosts of the harness account.
  metadata {
    display_name = "Harness SSH environment"
    key          = "0_harness_ssh"
    script       = "echo 'host ${local.name}, user coder, port ${local.ssh_port}, folder ${local.workspace}'"
    interval     = 3600
    timeout      = 1
  }

  metadata {
    display_name = "Harness known_hosts line"
    key          = "1_known_hosts"
    script       = "printf '[${local.name}]:${local.ssh_port} %s\\n' \"$(cut -d' ' -f1,2 ~/.sshd/ssh_host_ed25519_key.pub 2>/dev/null)\""
    interval     = 60
    timeout      = 1
  }

  metadata {
    display_name = "Docker"
    key          = "2_docker"
    script       = "docker info --format '{{.ServerVersion}}, {{.Images}} images, {{.ContainersRunning}} running' 2>/dev/null || echo 'not answering'"
    interval     = 30
    timeout      = 3
  }

  metadata {
    display_name = "RAM Usage"
    key          = "3_ram_usage"
    script       = "coder stat mem"
    interval     = 10
    timeout      = 1
  }

  metadata {
    display_name = "Home Disk"
    key          = "4_home_disk"
    script       = "coder stat disk --path $${HOME}"
    interval     = 60
    timeout      = 1
  }
}

resource "docker_network" "private" {
  name = "coder-${data.coder_workspace.me.id}"
  dynamic "labels" {
    for_each = local.labels
    content {
      label = labels.key
      value = labels.value
    }
  }
}

resource "docker_volume" "home_volume" {
  name = "coder-${data.coder_workspace.me.id}-home"
  lifecycle {
    ignore_changes = all
  }
  dynamic "labels" {
    for_each = local.labels
    content {
      label = labels.key
      value = labels.value
    }
  }
}

resource "docker_volume" "docker_data" {
  name = "coder-${data.coder_workspace.me.id}-docker"
  lifecycle {
    ignore_changes = all
  }
  dynamic "labels" {
    for_each = local.labels
    content {
      label = labels.key
      value = labels.value
    }
  }
}

# Rootless Docker-in-Docker. No --privileged and no host socket: the daemon
# runs as uid 1000 inside a user namespace (rootlesskit). It needs seccomp and
# /proc masking relaxed for that namespace, and /dev/net/tun for its network.
# Ubuntu blocks unprivileged user namespaces
# (kernel.apparmor_restrict_unprivileged_userns=1), so the container runs under
# the host AppArmor profile docker-dind-rootless, which allows only that
# (docker-dind-rootless.apparmor beside this file, variable
# dind_apparmor_profile). An empty DOCKER_TLS_CERTDIR makes it listen
# on tcp 2375 without TLS, which only the workspace can reach (private network).
resource "docker_container" "docker" {
  count    = data.coder_workspace.me.start_count
  image    = "docker:29-dind-rootless"
  name     = "${local.name}-docker"
  hostname = "docker"
  restart  = "unless-stopped"
  env      = ["DOCKER_TLS_CERTDIR="]
  memory   = 6144
  security_opts = [
    "seccomp=unconfined",
    var.dind_apparmor_profile != "" ? "apparmor=${var.dind_apparmor_profile}" : "apparmor=unconfined",
    "systempaths=unconfined",
  ]
  devices {
    host_path = "/dev/net/tun"
  }
  networks_advanced {
    name    = docker_network.private.name
    aliases = ["docker"]
  }
  volumes {
    container_path = "/home/rootless/.local/share/docker"
    volume_name    = docker_volume.docker_data.name
  }
  volumes {
    container_path = "/home/coder"
    volume_name    = docker_volume.home_volume.name
  }
  dynamic "labels" {
    for_each = local.labels
    content {
      label = labels.key
      value = labels.value
    }
  }
}

resource "docker_container" "workspace" {
  count    = data.coder_workspace.me.start_count
  image    = "codercom/enterprise-base:ubuntu"
  name     = local.name
  hostname = data.coder_workspace.me.name
  memory   = 4096
  # Coder's Docker example: a localhost access URL needs the host gateway.
  entrypoint = ["sh", "-c", replace(coder_agent.main.init_script, "/localhost|127\\.0\\.0\\.1/", "host.docker.internal")]
  env        = ["CODER_AGENT_TOKEN=${coder_agent.main.token}"]
  host {
    host = "host.docker.internal"
    ip   = "host-gateway"
  }
  networks_advanced {
    name = docker_network.private.name
  }
  # The harness reaches sshd here, by the container name.
  dynamic "networks_advanced" {
    for_each = var.harness_network != "" ? [var.harness_network] : []
    content {
      name = networks_advanced.value
    }
  }
  volumes {
    container_path = "/home/coder"
    volume_name    = docker_volume.home_volume.name
  }
  dynamic "labels" {
    for_each = merge(local.labels, { "coder.workspace_name" = data.coder_workspace.me.name })
    content {
      label = labels.key
      value = labels.value
    }
  }
  depends_on = [docker_container.docker]
}
