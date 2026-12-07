#!/usr/bin/env bash
# Move this server's apps to a real domain with a wildcard Let's Encrypt certificate (DNS challenge through Cloudflare).
#
#   sudo bash /opt/infra/bootstrap/set-domain.sh apps.example.com you@example.com [inventory]
#
# Asks for the Cloudflare API token without echoing it (template "Edit zone DNS", limited to that zone) and keeps it
# only in /etc/infra/traefik.env (root:deploy, 640). DNS must already have A records for <domain> and *.<domain>
# pointing at this server. Then redeploy each environment (dashboard → Redeploy) so it moves to the new addresses.
set -Eeuo pipefail

[[ $EUID -eq 0 ]] || exec sudo bash "$(readlink -f "$0")" "$@"
DOMAIN=${1:?usage: set-domain.sh <apps domain> <email for Let\'s Encrypt> [inventory file]}
EMAIL=${2:?usage: set-domain.sh <apps domain> <email for Let\'s Encrypt> [inventory file]}
ROOT=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
INV=${3:-}
if [[ -z $INV ]]; then for f in "$ROOT"/inventory/*.env; do [[ -f $f ]] && { INV=$f; break; }; done; fi   # *.env.example don't match
die() { printf '\033[31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }
say() { printf '\033[1m==> %s\033[0m\n' "$*"; }

[[ $DOMAIN =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "not a domain name: $DOMAIN"
[[ $EMAIL =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "not an email address: $EMAIL"
[[ -f $INV ]] || die "inventory not found (give it as the third argument)"

say "checking DNS for $DOMAIN and *.$DOMAIN"
me=$(curl -fsS4 https://api.ipify.org || true)
for h in "$DOMAIN" "check-$RANDOM.$DOMAIN"; do
  got=$(getent ahostsv4 "$h" | awk 'NR==1{print $1}')
  [[ $got == "$me" ]] || die "$h resolves to '${got:-nothing}', not this server ($me): add the A records first (DNS only)"
done
echo "    both point at $me"

read -rsp "Cloudflare API token (Edit zone DNS, input hidden): " token; echo
[[ $token =~ ^[A-Za-z0-9_-]{30,}$ ]] || die "that doesn't look like a Cloudflare API token"
# Works for personal and account tokens alike: the token must be able to see the zone it will edit.
zone=$(awk -F. '{print $(NF-1)"."$NF}' <<< "$DOMAIN")
found=$(curl -s -H "Authorization: Bearer $token" "https://api.cloudflare.com/client/v4/zones?name=$zone" | grep -o '"name":"'"$zone"'"' | head -n1 || true)
[[ -n $found ]] || die "Cloudflare doesn't let this token see $zone: give it Zone · DNS · Edit and Zone · Zone · Read on $zone (and, if you set an IP filter, this server's IP $me)"
echo "    token can manage $zone"

say "updating $INV"
set_var() {   # key value: replace or append, keeping everything else
  if grep -q "^$1=" "$INV"; then sed -i "s|^$1=.*|$1=$2|" "$INV"; else printf '%s=%s\n' "$1" "$2" >> "$INV"; fi
}
set_var DOMAIN "$DOMAIN"
set_var TLS_MODE letsencrypt
set_var DNS_PROVIDER cloudflare
set_var ACME_EMAIL "$EMAIL"

G=$(stat -c %G /etc/infra/platform.secrets.env 2>/dev/null || echo root)
umask 027
printf 'CF_DNS_API_TOKEN=%s\n' "$token" > /etc/infra/traefik.env
chown root:"$G" /etc/infra/traefik.env; chmod 640 /etc/infra/traefik.env
unset token

say "applying"
bash "$ROOT/bootstrap/install.sh" "$INV" 50 >/dev/null
cd /
DEPLOY_USER=$(sed -n 's/^DEPLOY_USER=//p' "$INV" | tr -d "\"'"); DEPLOY_USER=${DEPLOY_USER:-deploy}
sudo -u "$DEPLOY_USER" -H infra platform up

cat <<EOF

────────────────────────────────────────────────────────────
 Done. Traefik is requesting the wildcard certificate for
 *.$DOMAIN now (about a minute; it retries on its own).

 Next: in the dashboard, Redeploy each environment so it moves
 to $DOMAIN. New pull requests use it automatically.
────────────────────────────────────────────────────────────
EOF
