#!/usr/bin/env bash
# One-command test server: fresh Ubuntu VPS → hardened host + platform + agent image.
# Run as root on the server (e.g. from a phone SSH app):
#
#   curl -fsSL https://raw.githubusercontent.com/Asheryram/infra_template_multideployment/saas/bootstrap/vps-quickstart.sh \
#     | bash -s -- 'ssh-ed25519 AAAA... you@phone'
#
# Private repo: export GITHUB_TOKEN (fine-grained, this repo only, Contents: read) first and add
# -H "Authorization: Bearer $GITHUB_TOKEN" to curl. The token is used for git over an HTTP header and is never
# written to disk.
#
# Uses <ip>.sslip.io with a self-signed certificate (browser warning, no domain needed). Idempotent: run it again
# after a failure. Afterwards root and password logins are OFF: log in as ADMIN_USER (default "ash") with that key.
set -Eeuo pipefail

PUBKEY=${1:?usage: vps-quickstart.sh '<ssh public key>'}
ADMIN_USER=${ADMIN_USER:-ash}
BRANCH=${BRANCH:-saas}
REPO=${REPO:-https://github.com/Asheryram/infra_template_multideployment.git}
ROOT=/opt/infra
INV=$ROOT/inventory/vps-1.env

[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }
[[ $PUBKEY =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+ ]] || { echo "that doesn't look like an SSH public key" >&2; exit 1; }

# Commands below run as the deploy user, who cannot read /root: start from a directory everyone can.
cd /

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

say "packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq git curl openssl >/dev/null

say "repo ($BRANCH) → $ROOT"
git_auth=()
if [[ -n ${GITHUB_TOKEN:-} ]]; then
  git_auth=(-c "http.https://github.com/.extraheader=Authorization: Basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w0)")
fi
if [[ -d $ROOT/.git ]]; then
  git "${git_auth[@]}" -C "$ROOT" fetch -q origin "$BRANCH"
  git -C "$ROOT" checkout -q "$BRANCH" && git -C "$ROOT" reset -q --hard "origin/$BRANCH"
else
  git "${git_auth[@]}" clone -q --branch "$BRANCH" "$REPO" "$ROOT"
fi

IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}')
DOMAIN="${IP//./-}.sslip.io"

if [[ ! -f $INV ]]; then
  say "inventory $INV (passwords generated once, kept root-only)"
  DASH_PW=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
  PREV_PW=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
  umask 077
  cat > "$INV" <<EOF
SERVER_NAME=vps-1
HOST_MODE=dedicated
STACK_PREFIX=infra
TRAEFIK_BIND=0.0.0.0
TRAEFIK_HTTP_PORT=80
TRAEFIK_HTTPS_PORT=443
DOMAIN=$DOMAIN
TLS_MODE=selfsigned
TIMEZONE=UTC
SWAP_SIZE=2G
AUTO_REBOOT=false
ADMIN_USER=$ADMIN_USER
ADMIN_SSH_PUBKEY='$PUBKEY'
DEPLOY_USER=infradeploy
DASHBOARD_AUTH_PLAIN='admin:$DASH_PW'
PREVIEW_AUTH_ENABLED=true
PREVIEW_AUTH_PLAIN='preview:$PREV_PW'
PLATFORM_PROFILES=
CONSOLE_AUTH_MODE=basic
PREVIEW_AUTH_MODE=basic
OPS_AUTH_MODE=basic
MAX_PREVIEWS=6
PREVIEW_TTL_DAYS=3
PREVIEW_COMMON_SECRETS=false
BACKUP_RETENTION_DAYS=3
DISK_ALERT_PCT=85
EOF
  umask 022
fi

say "bootstrap (hardening, Docker, firewall, platform files)"
bash "$ROOT/bootstrap/install.sh" "$INV"

say "platform up"
sudo -u infradeploy -H infra platform up

say "agent image"
docker build -q -f "$ROOT/agent/Dockerfile" -t ghcr.io/asheryram/infra-agent:1 "$ROOT" >/dev/null

say "checks"
sudo -u infradeploy -H infra platform ps || true
sudo -u infradeploy -H infra host-check || true

# shellcheck disable=SC1090  # the inventory is written above
. "$INV"
cat <<EOF

────────────────────────────────────────────────────────────
 Done. Save these now (they are also in $INV, root-only):
   Traefik / logs login   ${DASHBOARD_AUTH_PLAIN}
   Preview login          ${PREVIEW_AUTH_PLAIN}
   Console                https://console.$DOMAIN
 Self-signed certificate: accept the browser warning.

 IMPORTANT: root and password logins are now OFF.
 In your SSH app change the username to: $ADMIN_USER
 (same key). Test it in a NEW session before closing this one.

 Last step: in the dashboard add server "vps-1", copy its
 install command, and paste it here. The image is already
 built, so it starts straight away.
────────────────────────────────────────────────────────────
EOF
