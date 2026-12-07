#!/usr/bin/env bash
# Update this server's agent in one go: pull the repo, rebuild the image, restart the container with the same control
# plane, and wait until it is polling again. The agent's keys (/etc/infra/agent.key, agent-enc.pem) stay where they are.
#
#   sudo infra-agent-update                  (installed by the first run)
#   sudo bash /opt/infra/agent/update.sh     (first time)
#   sudo infra-agent-update https://…        (switch to another control plane)
set -Eeuo pipefail

[[ $EUID -eq 0 ]] || exec sudo bash "$(readlink -f "$0")" "$@"
ROOT=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
IMAGE=${INFRA_AGENT_IMAGE:-ghcr.io/asheryram/infra-agent:1}
NAME=infra-agent
say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf '\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

# The control plane: the argument, else the running container's setting.
cp=${1:-}
if [[ -z $cp ]]; then
  cp=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$NAME" 2>/dev/null | sed -n 's/^INFRA_CONTROL_PLANE=//p' | head -n1)
fi
[[ $cp =~ ^https://[A-Za-z0-9.-]+(/.*)?$ ]] || die "don't know the control plane URL: run  sudo infra-agent-update https://<your-control-plane>"
[[ -f /etc/infra/agent.key ]] || die "this server isn't enrolled yet: use the install command from the dashboard (Servers → Add server)"

say "pulling $(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
before=$(git -C "$ROOT" rev-parse --short HEAD)
git -C "$ROOT" pull -q --ff-only || die "git pull failed (local changes in $ROOT?): see git -C $ROOT status"
after=$(git -C "$ROOT" rev-parse --short HEAD)
[[ $before == "$after" ]] && echo "    already up to date ($after)" || echo "    $before → $after"

say "building the agent image"
docker build -q -f "$ROOT/agent/Dockerfile" -t "$IMAGE" "$ROOT" >/dev/null

say "restarting the agent"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --restart unless-stopped --label infra.managed=true \
  -e INFRA_CONTROL_PLANE="$cp" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /etc/infra:/etc/infra -v /srv/deployments:/srv/deployments \
  -v /var/lib/infra:/var/lib/infra -v /var/log/infra:/var/log/infra \
  "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  if docker logs "$NAME" 2>&1 | grep -q "polling"; then
    docker logs --tail 5 "$NAME" 2>&1 | sed 's/^/    /'
    say "done: agent $(docker logs "$NAME" 2>&1 | grep -o 'agent [0-9.]*' | tail -n1 | cut -d' ' -f2) is connected to $cp"
    ln -sf "$ROOT/agent/update.sh" /usr/local/bin/infra-agent-update
    echo "    next time just run:  sudo infra-agent-update"
    exit 0
  fi
  if [[ $(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null) != true ]]; then break; fi
  sleep 1
done
docker logs --tail 20 "$NAME" 2>&1 | sed 's/^/    /'
die "the agent didn't come up: see the log above"
