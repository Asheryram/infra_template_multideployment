#!/usr/bin/env bash
# Lightweight host watchdog (cron, every 10 min). Alerts via ALERT_WEBHOOK_URL and/or ntfy (NTFY_TOPIC),
# at most once per ALERT_REPEAT_MINUTES per problem.
#
#   infra host-check
# shellcheck disable=SC2034  # read by lib/common.sh
SCRIPT_NAME="host-check"
# shellcheck source=lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

if [[ ${1:-} == -h || ${1:-} == --help ]]; then usage; fi
load_infra_env
problems=0

check() { # key ok|bad|urgent message — urgent: users are affected now (rings through Do Not Disturb on ntfy)
  case $2 in
    ok)     alert_clear "$1" ;;
    urgent) alert_throttled "$1" --urgent "$3"; problems=$((problems + 1)) ;;
    *)      alert_throttled "$1" "$3"; problems=$((problems + 1)) ;;
  esac
}

for mount in / /var/lib/docker; do
  [[ -d $mount ]] || continue
  pct=$(df --output=pcent "$mount" | tail -1 | tr -dc 0-9)
  key="disk${mount//\//_}"
  if (( pct < DISK_ALERT_PCT )); then check "$key" ok; else check "$key" bad "disk $mount at ${pct}% (threshold ${DISK_ALERT_PCT}%) — try 'infra cleanup'"; fi
done

avail=$(awk '/MemTotal/{t=$2} /MemAvailable/{a=$2} END{printf "%d", a*100/t}' /proc/meminfo)
if (( avail > ${MEM_ALERT_AVAIL_PCT:-10} )); then check mem ok; else check mem bad "only ${avail}% memory available"; fi

for c in infra-traefik infra-postgres; do
  if [[ $(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null) == true ]]; then check "$c" ok
  else check "$c" urgent "platform container $c is NOT running — run 'infra platform up'"; fi
done

# Only our containers — other people's apps on this host are not ours to alert on.
unhealthy=$(docker ps --filter "label=$MANAGED_LABEL" --filter health=unhealthy --format '{{.Names}}' | paste -sd, -)
if [[ -z $unhealthy ]]; then check unhealthy ok; else check unhealthy bad "unhealthy containers: $unhealthy"; fi

restarting=$(docker ps --filter "label=$MANAGED_LABEL" --filter status=restarting --format '{{.Names}}' | paste -sd, -)
if [[ -z $restarting ]]; then check restarting ok; else check restarting bad "crash-looping containers: $restarting"; fi

# Every prod URL answers through Traefik on this host (5xx or no answer = down). This only sees what this server sees:
# for "the whole server is gone", also point an outside monitor at prod (docs/runbook.md → Alerts).
for meta in "$DEPLOY_ROOT"/*/prod/meta.env; do
  app=$(meta_get "$meta" APP)
  for pair in $(meta_get "$meta" URLS); do
    url=${pair#*=}; host=${url#https://}; host=${host%%/*}; host=${host%%:*}
    code=$(curl -sk -o /dev/null -m 10 -w '%{http_code}' --resolve "$host:${TRAEFIK_HTTPS_PORT:-443}:127.0.0.1" \
           "https://$host:${TRAEFIK_HTTPS_PORT:-443}/" 2>/dev/null || true)
    if [[ $code =~ ^[1-4][0-9][0-9]$ ]]; then check "prod-$app-$host" ok
    else check "prod-$app-$host" urgent "PROD DOWN: $url answers ${code:-nothing} — infra logs $app prod"; fi
  done
done

# The monthly restore drill (infra db restore-drill) must have run, and passed, in the last 40 days.
drill=$STATE_DIR/restore-drill.env
if [[ ! -f $drill ]]; then check drill bad "no restore drill has ever run — run 'infra db restore-drill'"
elif [[ $(meta_get "$drill" DRILL_FAILED) != 0 ]]; then check drill bad "the last restore drill FAILED ($(meta_get "$drill" DRILL_AT)) — backups may not restore"
elif (( $(date +%s) - $(date -d "$(meta_get "$drill" DRILL_AT)" +%s) > 40 * 86400 )); then check drill bad "last restore drill was $(meta_get "$drill" DRILL_AT), over 40 days ago"
else check drill ok; fi

if [[ -f /var/run/reboot-required ]]; then check reboot bad "reboot required after security updates"; else check reboot ok; fi

log "checks done, $problems problem(s)"

# Dead man's switch: an outside service (healthchecks.io, Uptime Kuma push monitor, Better Stack heartbeat…) expects this
# ping every 10 minutes and alerts you — e.g. through its own ntfy integration — when it stops: server down, cron
# broken, disk full. The only alert that still works when this server cannot send any.
if [[ -n ${HEARTBEAT_URL:-} ]]; then
  curl -fsS -m 10 --retry 2 "$HEARTBEAT_URL$([[ $problems == 0 ]] || echo /fail)" >/dev/null 2>&1 || warn "heartbeat ping failed"
fi
