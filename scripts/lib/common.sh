#!/usr/bin/env bash
# Shared helpers for every infra script. Source it; don't execute it.
# shellcheck disable=SC1090,SC1091,SC2034

set -Eeuo pipefail
shopt -s nullglob

INFRA_ROOT="${INFRA_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
INFRA_ENV_FILE="${INFRA_ENV_FILE:-/etc/infra/infra.env}"
INFRA_SECRETS_FILE="${INFRA_SECRETS_FILE:-/etc/infra/platform.secrets.env}"
# shellcheck disable=SC2034  # read by lib/common.sh
SCRIPT_NAME="${SCRIPT_NAME:-$(basename "${0%.sh}")}"

# --------------------------------------------------------------------------- logging

log()  { printf '%s [%s] %s\n' "$(date -u +%FT%TZ)" "$SCRIPT_NAME" "$*" >&2; }
warn() { log "WARN: $*"; }
die()  { log "ERROR: $*"; exit 1; }
# shellcheck disable=SC2154  # rc is assigned inside the trap string
trap 'rc=$?; log "ERROR: command failed (exit $rc) at line $LINENO: $BASH_COMMAND"' ERR

# Print the comment block at the top of the calling script as help text.
usage() { awk 'NR==1{next} /^#/{sub(/^# ?/,""); print; next} {exit}' "$0"; exit "${1:-0}"; }

# Mirror stdout/stderr into /var/log/infra/<script>.log (rotated by logrotate).
enable_file_log() {
  [[ -z ${INFRA_NO_FILE_LOG:-} ]] || return 0
  if mkdir -p "$LOG_DIR" 2>/dev/null && [[ -w $LOG_DIR ]]; then
    exec > >(tee -a "$LOG_DIR/$SCRIPT_NAME.log") 2>&1
  fi
}

# --------------------------------------------------------------------------- env files

source_env() {
  [[ -f $1 ]] || die "env file not found: $1"
  set -a; . "$1"; set +a
}

load_infra_env() {
  source_env "$INFRA_ENV_FILE"
  if [[ -r $INFRA_SECRETS_FILE ]]; then source_env "$INFRA_SECRETS_FILE"; fi
  set -a
  : "${DOMAIN:?DOMAIN must be set in $INFRA_ENV_FILE}"
  : "${SERVER_NAME:=$(hostname)}"
  : "${TLS_MODE:=selfsigned}"
  : "${DEPLOY_USER:=deploy}"
  : "${DEPLOY_ROOT:=/srv/deployments}"
  : "${SECRETS_ROOT:=/etc/infra/secrets}"
  : "${BACKUP_DIR:=/srv/backups}"
  : "${BACKUP_RETENTION_DAYS:=7}"
  : "${STATE_DIR:=/var/lib/infra}"
  : "${LOG_DIR:=/var/log/infra}"
  : "${LOCK_DIR:=/run/lock/infra}"
  : "${MAX_PREVIEWS:=8}"
  : "${PREVIEW_TTL_DAYS:=7}"
  : "${RESOURCE_DEFAULT_MEM_LIMIT:=512m}"
  : "${RESOURCE_DEFAULT_CPUS:=1.0}"
  : "${RESOURCE_PREVIEW_MEM_LIMIT:=256m}"
  : "${RESOURCE_PREVIEW_CPUS:=0.5}"
  : "${RESOURCE_MAX_CONTAINER_MEM_LIMIT:=1g}"
  : "${RESOURCE_MAX_CONTAINER_CPUS:=2.0}"
  : "${RESOURCE_MAX_STACK_MEM_LIMIT:=2g}"
  : "${RESOURCE_MAX_STACK_CPUS:=3.0}"
  : "${PREVIEW_AUTH_ENABLED:=true}"
  : "${PG_CONTAINER:=infra-postgres}"
  : "${DISK_ALERT_PCT:=80}"
  : "${PREVIEW_DB_MAX_MB:=2048}"        # a preview database past this turns read-only; past 1.25x, no connections
  : "${PREVIEW_TEMP_FILE_LIMIT:=1GB}"   # a preview's sorts and hashes may spill at most this much to disk
  : "${DISK_MIN_FREE_PCT:=10}"          # below this much free on Postgres' disk, previews freeze and none are created
  : "${HOST_MODE:=shared}"
  : "${STACK_PREFIX:=infra}"
  : "${TRAEFIK_BIND:=0.0.0.0}"
  : "${TRAEFIK_HTTP_PORT:=80}"
  : "${TRAEFIK_HTTPS_PORT:=443}"
  # TLS_MODE=external: the host's existing proxy terminates TLS and forwards plain HTTP to Traefik.
  if [[ $TLS_MODE == external ]]; then ROUTER_TLS=false; else ROUTER_TLS=true; fi
  # Public URLs need the port when Traefik can't have 443 (e.g. https://shop.example.com:8443).
  URL_PORT_SUFFIX=""
  if [[ $TLS_MODE != external && $TRAEFIK_HTTPS_PORT != 443 ]]; then URL_PORT_SUFFIX=":$TRAEFIK_HTTPS_PORT"; fi
  set +a
}

# Write KEY='value' — readable by both `source` and `docker compose --env-file`.
write_kv() {
  local file=$1 key=$2 val=${3-}
  [[ $val != *"'"* && $val != *$'\n'* ]] || die "value for $key contains a quote or newline"
  printf "%s='%s'\n" "$key" "$val" >> "$file"
}

# Resource overrides are plain data, never sourced. Exact env overrides win over the
# environment class (e.g. all previews), which wins over the app-wide common scope.
resource_file_value() {
  local file=$1 wanted=$2 line result=""
  [[ -r $file ]] || { printf ''; return; }
  while IFS= read -r line || [[ -n $line ]]; do
    [[ $line == "$wanted="* ]] && result=${line#*=}
  done < "$file"
  printf '%s' "$result"
}

resource_resolve() {
  local app=$1 env=$2 comp=$3 scope file key value
  RESOURCE_MEM=""
  RESOURCE_CPUS=""
  for scope in common "$(env_class "$env")" "$env"; do
    [[ -n $scope ]] || continue
    file="$STATE_DIR/resources/$app/$scope.$comp.env"
    key=MEM_LIMIT
    value=$(resource_file_value "$file" "$key")
    if [[ -n $value ]]; then RESOURCE_MEM=$value; fi
    key=CPUS
    value=$(resource_file_value "$file" "$key")
    if [[ -n $value ]]; then RESOURCE_CPUS=$value; fi
  done
  if [[ -z $RESOURCE_MEM ]]; then
    RESOURCE_MEM=$RESOURCE_DEFAULT_MEM_LIMIT
    if [[ $(env_class "$env") == preview ]]; then RESOURCE_MEM=$RESOURCE_PREVIEW_MEM_LIMIT; fi
  fi
  if [[ -z $RESOURCE_CPUS ]]; then
    RESOURCE_CPUS=$RESOURCE_DEFAULT_CPUS
    if [[ $(env_class "$env") == preview ]]; then RESOURCE_CPUS=$RESOURCE_PREVIEW_CPUS; fi
  fi
}

resource_mem_kib() {
  local value=$1 number unit
  [[ $value =~ ^([1-9][0-9]{0,8})([kKmMgG])$ ]] || return 1
  number=${BASH_REMATCH[1]}; unit=${BASH_REMATCH[2],,}
  case $unit in
    k) printf '%s' "$number" ;;
    m) printf '%s' "$((number * 1024))" ;;
    g) printf '%s' "$((number * 1024 * 1024))" ;;
  esac
}

resource_validate_value() {
  local mem=$1 cpus=$2 mem_kib max_mem_kib
  mem_kib=$(resource_mem_kib "$mem") || die "invalid infra memory limit: $mem"
  max_mem_kib=$(resource_mem_kib "$RESOURCE_MAX_CONTAINER_MEM_LIMIT") \
    || die "invalid RESOURCE_MAX_CONTAINER_MEM_LIMIT: $RESOURCE_MAX_CONTAINER_MEM_LIMIT"
  [[ $cpus =~ ^[0-9]+(\.[0-9]{1,3})?$ ]] \
    && awk -v n="$cpus" 'BEGIN { exit !(n > 0) }' \
    || die "invalid infra CPU limit: $cpus"
  [[ $RESOURCE_MAX_CONTAINER_CPUS =~ ^[0-9]+(\.[0-9]{1,3})?$ ]] \
    && awk -v n="$RESOURCE_MAX_CONTAINER_CPUS" 'BEGIN { exit !(n > 0) }' \
    || die "invalid RESOURCE_MAX_CONTAINER_CPUS: $RESOURCE_MAX_CONTAINER_CPUS"
  (( mem_kib <= max_mem_kib )) \
    || die "memory limit $mem exceeds per-container ceiling $RESOURCE_MAX_CONTAINER_MEM_LIMIT"
  awk -v n="$cpus" -v max="$RESOURCE_MAX_CONTAINER_CPUS" 'BEGIN { exit !(n <= max) }' \
    || die "CPU limit $cpus exceeds per-container ceiling $RESOURCE_MAX_CONTAINER_CPUS"
}

resource_validate_stack() {
  local mem_kib=$1 cpus=$2 max_mem_kib
  max_mem_kib=$(resource_mem_kib "$RESOURCE_MAX_STACK_MEM_LIMIT") \
    || die "invalid RESOURCE_MAX_STACK_MEM_LIMIT: $RESOURCE_MAX_STACK_MEM_LIMIT"
  [[ $RESOURCE_MAX_STACK_CPUS =~ ^[0-9]+(\.[0-9]{1,3})?$ ]] \
    && awk -v n="$RESOURCE_MAX_STACK_CPUS" 'BEGIN { exit !(n > 0) }' \
    || die "invalid RESOURCE_MAX_STACK_CPUS: $RESOURCE_MAX_STACK_CPUS"
  (( mem_kib <= max_mem_kib )) \
    || die "combined memory limits exceed stack ceiling $RESOURCE_MAX_STACK_MEM_LIMIT"
  awk -v n="$cpus" -v max="$RESOURCE_MAX_STACK_CPUS" 'BEGIN { exit !(n <= max) }' \
    || die "combined CPU limits exceed stack ceiling $RESOURCE_MAX_STACK_CPUS"
}

# Read one key from an env file without leaking anything into the caller.
meta_get() { ( set +u; . "$1"; printf '%s' "${!2-}" ); }

# runtime_var_files <deploy_dir> <app> <env> <service>: the variable files an environment's service reads, lowest
# precedence first. Repo files (non-secret), then console scopes: common, class, class.service, env, env.service.
# A preview skips the console's `common` scope when PREVIEW_COMMON_SECRETS=false: then nothing set "for every
# environment" (where prod secrets tend to end up) reaches code from a pull request; give previews their own values
# in the `preview` scope instead.
runtime_var_files() {
  local dir=$1 app=$2 env=$3 svc=$4 cls
  cls=$(env_class "$env")
  printf '%s\n' "$dir/env/common.env" "$dir/env/$cls.env" "$dir/env/$cls.$svc.env"
  if [[ $cls != preview || ${PREVIEW_COMMON_SECRETS:-true} != false ]]; then printf '%s\n' "$SECRETS_ROOT/$app/common.env"; fi
  printf '%s\n' "$SECRETS_ROOT/$app/$cls.env" "$SECRETS_ROOT/$app/$cls.$svc.env"
  if [[ $env != "$cls" ]]; then printf '%s\n' "$SECRETS_ROOT/$app/$env.env" "$SECRETS_ROOT/$app/$env.$svc.env"; fi
}

# preview_prod_db_refs <runtime env files...>: prints the variables that point at a prod database on the shared Postgres,
# this app's or any other's (empty when none). Prod databases are the ones a prod stack has created
# ($DEPLOY_ROOT/<app>/prod/.db_password_<db>). ALLOW_PREVIEW_PROD_DB=true turns the check off.
preview_prod_db_refs() {
  [[ ${ALLOW_PREVIEW_PROD_DB:-false} != true ]] || return 0
  local f names=() hits=() line key val target
  for f in "$DEPLOY_ROOT"/*/prod/.db_password_*; do names+=("${f##*/.db_password_}"); done
  if (( ${#names[@]} )); then
    local alt; alt=$(IFS='|'; echo "${names[*]}")
    mapfile -t hits < <(grep -hoE "^[A-Za-z_][A-Za-z0-9_]*=.*@${PG_CONTAINER}(:5432)?/(${alt})([?/[:space:]]|$)" "$@" 2>/dev/null | cut -d= -f1 || true)
  fi
  # external prod databases (moved to Neon & co.): the same host and database name as any prod-scoped URL
  local ext=()
  for f in "$SECRETS_ROOT"/*/prod.env "$SECRETS_ROOT"/*/prod.*.env; do
    [[ -f $f ]] || continue
    while IFS= read -r line; do
      val=${line#*=}; [[ $val =~ ^postgres(ql)?://[^@]+@([^/?]+)/([^?[:space:]]+) ]] || continue
      ext+=("${BASH_REMATCH[2]%%:*}/${BASH_REMATCH[3]}")
    done < "$f"
  done
  if (( ${#ext[@]} )); then
    while IFS= read -r line; do
      key=${line%%=*}; val=${line#*=}
      [[ $val =~ ^postgres(ql)?://[^@]+@([^/?]+)/([^?[:space:]]+) ]] || continue
      for target in "${ext[@]}"; do [[ ${BASH_REMATCH[2]%%:*}/${BASH_REMATCH[3]} == "$target" ]] && hits+=("$key"); done
    done < <(cat "$@" 2>/dev/null)
  fi
  (( ${#hits[@]} )) || return 0
  printf '%s\n' "${hits[@]}" | sort -u | paste -sd, -
}

cat_existing() {
  local f line key
  local platform_keys=' APP_NAME APP_ENV ENV_CLASS IS_PREVIEW PORT PUBLIC_URL INFRA_DOMAIN IMAGE_TAG GIT_BRANCH GIT_COMMIT '
  for f in "$@"; do
    if [[ -f $f ]]; then
      printf '\n# --- from %s\n' "$f"
      while IFS= read -r line || [[ -n $line ]]; do
        key=${line%%=*}
        key=${key#export }
        if [[ $line == *=* && $platform_keys == *" $key "* ]]; then
          warn "ignoring platform-managed variable $key in $f"
          continue
        fi
        printf '%s\n' "$line"
      done < "$f"
      printf '\n'
    fi
  done
}

# --------------------------------------------------------------------------- naming

validate_name() {
  [[ $2 =~ ^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$ ]] \
    || die "invalid $1 '$2' (lowercase letters, digits and dashes, max 30 chars)"
}

is_preview() { [[ $1 == pr-* ]]; }
env_class()  { case $1 in pr-*) echo preview ;; *) echo "$1" ;; esac; }
# Compose project name. The prefix keeps us clear of other people's projects on a shared host.
stack_name() { echo "$STACK_PREFIX-$1-$2"; }
stack_dir()  { echo "$DEPLOY_ROOT/$1/$2"; }

# Every container we create carries this label; nothing without it is ever touched.
MANAGED_LABEL="infra.managed=true"

# IDs of containers in compose project $1 that we did NOT create.
foreign_in_project() {
  local id
  for id in $(docker ps -aq --filter "label=com.docker.compose.project=$1"); do
    if [[ $(docker inspect -f '{{index .Config.Labels "infra.managed"}}' "$id") != true ]]; then echo "$id"; fi
  done
}

# Postgres-safe identifier: shop-api + pr-42 → shop_api_pr_42
db_ident() {
  local s
  s=$(tr '[:upper:]-' '[:lower:]_' <<<"$1")
  s=${s//[^a-z0-9_]/_}
  echo "${s:0:63}"
}

# Load infra.yml via the Python parser into the current shell environment.
# Safe: parser validates and never executes repo content.
load_infra_manifest() {
  local yml=$1
  [[ -f $yml ]] || die "infra.yml not found: $yml"
  local parsed
  parsed=$(python3 "$INFRA_ROOT/scripts/parse-manifest.py" "$yml") \
    || die "infra.yml is invalid"
  eval "$parsed"
}

# --------------------------------------------------------------------------- stacks

# Sets STACK, STACK_DIR and the COMPOSE command array for an existing deployment.
# Compose runs with a clean environment so only stack.env drives interpolation.
load_stack() {
  STACK=$(stack_name "$1" "$2")
  STACK_DIR=$(stack_dir "$1" "$2")
  [[ -f $STACK_DIR/stack.env && -f $STACK_DIR/compose-files ]] \
    || die "no deployment found for $1/$2 (looked in $STACK_DIR)"
  COMPOSE=(env -i "PATH=$PATH" "HOME=${HOME:-/root}" "DOCKER_CONFIG=${DOCKER_CONFIG:-${HOME:-/root}/.docker}" docker compose
           -p "$STACK" --project-directory "$STACK_DIR" --env-file "$STACK_DIR/stack.env")
  local line
  while IFS= read -r line; do
    case $line in
      stack:*) COMPOSE+=(-f "$STACK_DIR/${line#stack:}") ;;
      '') ;;
      *) die "bad entry in $STACK_DIR/compose-files: $line" ;;
    esac
  done < "$STACK_DIR/compose-files"
}

count_previews() {
  local n=0 m
  for m in "$DEPLOY_ROOT"/*/pr-*/meta.env; do n=$((n + 1)); done
  echo "$n"
}

acquire_lock() {
  mkdir -p "$LOCK_DIR"
  exec 9>"$LOCK_DIR/$1.lock"
  flock -w "${2:-600}" 9 || die "timed out waiting for lock '$1' (another deploy running?)"
}

# Run another infra script with a clean environment (no leaked manifest variables).
run_clean() {
  env -i "PATH=$PATH" "HOME=${HOME:-/root}" "INFRA_ROOT=$INFRA_ROOT" \
    "INFRA_ENV_FILE=$INFRA_ENV_FILE" "INFRA_SECRETS_FILE=$INFRA_SECRETS_FILE" \
    bash "$@"
}

# ----------------------------------------------------------------------------- per-environment networks
# Every environment gets its own private bridge network "<stack>_net". Only that environment's
# containers, Traefik, and (if it uses the DB) Postgres are on it — so no app can reach another
# project's or another environment's containers directly, bypassing Traefik and preview auth.
# Traefik/Postgres connections are made at runtime; `infra networks reconnect` restores them
# after the platform containers are recreated.

TRAEFIK_CONTAINER=infra-traefik
stack_network() { echo "$(stack_name "$1" "$2")_net"; }

net_has()        { docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$1" 2>/dev/null | tr ' ' '\n' | grep -qx "$2"; }
net_connect()    { net_has "$1" "$2" || docker network connect "$1" "$2"; }
net_disconnect() { if net_has "$1" "$2"; then docker network disconnect "$1" "$2"; fi; }

# ensure_stack_network <net> <app> <env> <uses_pg:true|false>
ensure_stack_network() {
  local net=$1 app=$2 env=$3 uses_pg=$4
  if docker network inspect "$net" >/dev/null 2>&1; then
    [[ $(docker network inspect -f '{{index .Labels "infra.managed"}}' "$net") == true ]] \
      || die "network $net exists and was not created by infra — not touching it"
  else
    docker network create --driver bridge --label infra.managed=true \
      --label "infra.app=$app" --label "infra.env=$env" "$net" >/dev/null
  fi
  net_connect "$net" "$TRAEFIK_CONTAINER"
  if [[ $uses_pg == true ]]; then net_connect "$net" "$PG_CONTAINER"; else net_disconnect "$net" "$PG_CONTAINER"; fi
}

remove_stack_network() {
  local net=$1
  docker network inspect "$net" >/dev/null 2>&1 || return 0
  [[ $(docker network inspect -f '{{index .Labels "infra.managed"}}' "$net") == true ]] || return 0
  net_disconnect "$net" "$TRAEFIK_CONTAINER"
  net_disconnect "$net" "$PG_CONTAINER"
  docker network rm "$net" >/dev/null || warn "could not remove network $net (still in use?)"
}

# Remember images that weren't on the host before we pulled them — cleanup only ever
# removes images from this list, never anything another user pulled.
record_owned_images() {
  local img
  mkdir -p "$STATE_DIR"
  for img in "$@"; do
    if ! docker image inspect "$img" >/dev/null 2>&1; then
      echo "$(date +%s) $img" >> "$STATE_DIR/owned-images"
    fi
  done
}

registry_login() {
  # A project can bring its own pull login (private images): from the dashboard ($STATE_DIR/registry/<app>.env, written
  # by the agent, any registry) or registered on the server (`infra project set`, $STATE_DIR/projects/<app>.env).
  # It gets a separate Docker config so projects never share or overwrite credentials. A failed login only warns:
  # the pull then falls back to the image already on this host, and says so.
  local user=${REGISTRY_USER:-} token=${REGISTRY_TOKEN:-} host=${REGISTRY:-ghcr.io} f
  local rf="$STATE_DIR/registry/${APP:-none}.env" pf="$STATE_DIR/projects/${APP:-none}.env"
  for f in "$rf" "$pf"; do
    [[ -f $f && -n $(meta_get "$f" REGISTRY_TOKEN) ]] || continue
    user=$(meta_get "$f" REGISTRY_USER); token=$(meta_get "$f" REGISTRY_TOKEN)
    [[ $f == "$rf" ]] && host=$(meta_get "$f" REGISTRY)
    export DOCKER_CONFIG="$STATE_DIR/docker/$APP"
    mkdir -p "$DOCKER_CONFIG"; chmod 700 "$DOCKER_CONFIG"
    break
  done
  [[ -n $user && -n $token ]] || return 0
  if ! printf '%s' "$token" | docker login "$host" -u "$user" --password-stdin >/dev/null 2>&1; then
    warn "could not log in to $host as $user: check the registry login in the dashboard (project → Settings)"
  fi
}

# --------------------------------------------------------------------------- alerts

# Posts to ALERT_WEBHOOK_URL (Slack, Discord, Teams, Mattermost payload) and, with NTFY_TOPIC set, pushes to ntfy
# (phone notification). ALERT_PRIORITY=urgent (alert_urgent) makes ntfy ring through Do Not Disturb.
alert() {
  local msg="[$SERVER_NAME] $*"
  log "ALERT: $*"
  if [[ -n ${ALERT_WEBHOOK_URL:-} ]]; then
    curl -fsS -m 10 -H 'Content-Type: application/json' \
      -d "$(jq -cn --arg t "$msg" '{text: $t, content: $t}')" \
      "$ALERT_WEBHOOK_URL" >/dev/null || warn "alert webhook failed"
  fi
  if [[ -n ${NTFY_TOPIC:-} ]]; then
    local prio=${ALERT_PRIORITY:-high} auth=()
    [[ -z ${NTFY_TOKEN:-} ]] || auth=(-H "Authorization: Bearer $NTFY_TOKEN")
    curl -fsS -m 10 "${auth[@]}" -H "Title: infra $SERVER_NAME" -H "Priority: $prio" -H "Tags: warning" \
      --data-binary "$*" "${NTFY_URL:-https://ntfy.sh}/$NTFY_TOPIC" >/dev/null || warn "ntfy push failed"
  fi
}

# For "users are affected now": prod down, platform down. Rings through Do Not Disturb on ntfy.
alert_urgent() { ALERT_PRIORITY=urgent alert "$@"; }

# Same as alert, but at most once per ALERT_REPEAT_MINUTES for a given key.
alert_throttled() {
  local key=$1; shift
  local send=alert; if [[ $1 == --urgent ]]; then send=alert_urgent; shift; fi
  local f="$STATE_DIR/alerts/$key" now
  now=$(date +%s)
  mkdir -p "$STATE_DIR/alerts"
  if [[ -f $f ]] && (( now - $(<"$f") < ${ALERT_REPEAT_MINUTES:-60} * 60 )); then return 0; fi
  echo "$now" > "$f"
  "$send" "$@"
}

alert_clear() { rm -f "$STATE_DIR/alerts/$1"; }
