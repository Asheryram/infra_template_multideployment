#!/usr/bin/env bash
# Postgres helpers. Talks to the shared infra-postgres container via `docker exec`
# (local socket, superuser) so no admin password ever leaves the server.
# Source after common.sh.

pg_running() { [[ $(docker inspect -f '{{.State.Running}}' "$PG_CONTAINER" 2>/dev/null) == true ]]; }

pg_wait() {
  for _ in $(seq 1 30); do
    if docker exec "$PG_CONTAINER" pg_isready -U postgres -q 2>/dev/null; then return 0; fi
    sleep 2
  done
  die "postgres ($PG_CONTAINER) is not ready — is the platform up? (infra platform up)"
}

psql_admin() {
  docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -X -q -U postgres -d "${PGDB:-postgres}" "$@"
}

sql_scalar()  { psql_admin -tAc "$1"; }
db_exists()   { [[ $(sql_scalar "SELECT 1 FROM pg_database WHERE datname = '$1'") == 1 ]]; }
role_exists() { [[ $(sql_scalar "SELECT 1 FROM pg_roles WHERE rolname = '$1'") == 1 ]]; }

# pg_client <program> [args…]: run a Postgres client program against an EXTERNAL database (e.g. Neon) in a one-off,
# labelled container. The URL is passed as $PGURL in the environment, never on a command line. PG_CLIENT_IMAGE must be at
# least the server's major version for pg_dump (Neon projects default to recent versions; postgres:18 covers 18).
pg_client() {
  docker run --rm -i --label "$MANAGED_LABEL" --name "infra-pgclient-$$-$RANDOM" --network bridge \
    -e PGURL -e PGCONNECT_TIMEOUT=15 "${PG_CLIENT_IMAGE:-postgres:18-alpine}" "$@"
}

# Untrusted SQL (dumps uploaded or linked from the dashboard, external databases, scrub/check files) never runs as the
# superuser: a dump can hold any statement, and as postgres it could read every app's data or run programs. It runs as
# the template's owner role instead, which may log in over the container's local socket only while a build runs, owns
# nothing but the scratch database, and can't connect to other apps' databases (REVOKE ALL … FROM PUBLIC).
owner_login_on()  { psql_admin -c "ALTER ROLE \"$1\" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS" >/dev/null; }
owner_login_off() { psql_admin -c "ALTER ROLE \"$1\" NOLOGIN" >/dev/null 2>&1 || true; }
psql_as() { # <role> [psql args…], reads SQL from stdin
  local role=$1; shift
  docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -X -q -U "$role" -d "${PGDB:-postgres}" "$@"
}

# restore_any_dump <db> <owner> <file>: a pg_dump archive (custom format) or a plain .sql file, either one optionally
# gzipped, into <db>, as <owner> (see above). Plain SQL loses the ownership/grant lines that name roles from elsewhere
# and any \connect or CREATE DATABASE, so it can only ever write into <db>.
restore_any_dump() {
  local db=$1 owner=$2 file=$3 magic
  local -a unpack=(cat)
  [[ $(head -c2 "$file" | od -An -tx1 | tr -d ' \n') == 1f8b ]] && unpack=(gzip -dc)
  magic=$("${unpack[@]}" "$file" 2>/dev/null | head -c5 || true)
  if [[ $magic == PGDMP ]]; then
    "${unpack[@]}" "$file" | docker exec -i "$PG_CONTAINER" pg_restore -U "$owner" -d "$db" --no-owner --no-privileges --exit-on-error
  else
    "${unpack[@]}" "$file" | plain_sql_filter | PGDB=$db psql_as "$owner" --single-transaction >/dev/null
  fi
}
plain_sql_filter() { sed -E '/^[[:space:]]*\\(connect|c)[[:space:]]/d; /^[[:space:]]*(CREATE|DROP) DATABASE /Id; /^ALTER .* OWNER TO /d; /^(GRANT|REVOKE) /d; /^SET (SESSION )?ROLE /Id; /^SET SESSION AUTHORIZATION /Id'; }

# external_prod_urls: "<app> <KEY> <url>" for every prod variable that is a postgres URL NOT on the shared Postgres.
external_prod_urls() {
  local f app key val
  for f in "$SECRETS_ROOT"/*/prod.env "$SECRETS_ROOT"/*/prod.*.env; do
    [[ -f $f ]] || continue
    app=$(basename "$(dirname "$f")")
    while IFS='=' read -r key val; do
      [[ $key =~ ^[A-Za-z_][A-Za-z0-9_]*$ && $val =~ ^postgres(ql)?:// && $val != *"@$PG_CONTAINER"[:/]* ]] || continue
      printf '%s %s %s\n' "$app" "$key" "$val"
    done < "$f"
  done
}

# The seed template previews are cloned from, and the role that owns its objects.
# db_template_name <app> [<service>:<inject_as>]: without an id, the app-wide template (only used when the
# app declares exactly one database); with an id, the template for that one database. The id is hashed so
# the name stays well under Postgres' 63-character limit (app names are at most 30 characters).
db_template_base() {
  if [[ -n ${2:-} ]]; then echo "$(db_ident "$1")__$(printf '%s' "$2" | sha1sum | cut -c1-8)"
  else db_ident "$1"; fi
}
db_template_name()  { echo "$(db_template_base "$@")__template"; }
db_template_owner() { echo "$(db_template_base "$@")__tpl"; }

# db_template_for <app> <id> <number of declared databases>: the template a new preview database of <id>
# is cloned from, or nothing. Per-database template first; the app-wide one only for single-database apps,
# so a second database is never silently cloned from the first one's data.
db_template_for() {
  local t
  t=$(db_template_name "$1" "$2"); if db_exists "$t"; then echo "$t"; return 0; fi
  if [[ ${3:-0} == 1 ]]; then t=$(db_template_name "$1"); if db_exists "$t"; then echo "$t"; return 0; fi; fi
  return 0
}

# db_ensure <db> <role> <password> [template-db] [env-class]
# Creates role + database if missing (cloning from template when given and present).
# Applies per-class connection limits and statement timeouts to the role:
#   preview  → 5 connections, 10 s statement timeout
#   develop  → 10 connections, 30 s statement timeout
#   staging  → 20 connections, no timeout
#   prod     → no limit, no timeout
# The pool size an app should use so it stays under its role's connection cap, leaving 2 for migrations and psql.
# Injected next to each database URL as <NAME>_POOL_SIZE (DATABASE_URL → DATABASE_POOL_SIZE). Production has no cap:
# 20 is a default the app may ignore or override with a variable.
db_pool_size() {
  case $1 in
    preview) echo 3 ;;
    develop) echo 8 ;;
    staging) echo 18 ;;
    *)       echo 20 ;;
  esac
}

db_ensure() {
  local db=$1 role=$2 pw=$3 tpl=${4:-} cls=${5:-}
  pg_wait

  # Per-class resource limits on the role.
  local conn_limit=-1 stmt_timeout=0
  case $cls in
    preview) conn_limit=5;  stmt_timeout=10000 ;;
    develop) conn_limit=10; stmt_timeout=30000 ;;
    staging) conn_limit=20; stmt_timeout=0     ;;
  esac

  if role_exists "$role"; then
    psql_admin -c "ALTER ROLE \"$role\" WITH LOGIN PASSWORD '$pw' CONNECTION LIMIT $conn_limit"
  else
    psql_admin -c "CREATE ROLE \"$role\" WITH LOGIN PASSWORD '$pw' CONNECTION LIMIT $conn_limit"
  fi
  # Statement timeout is a role-level default — overrides postgresql.conf for this role only.
  psql_admin -c "ALTER ROLE \"$role\" SET statement_timeout = $stmt_timeout"
  # A preview's temporary files (big sorts, hashes) are capped: temp_file_limit is superuser-only, so the app can't lift it.
  if [[ $cls == preview ]]; then psql_admin -c "ALTER ROLE \"$role\" SET temp_file_limit = '${PREVIEW_TEMP_FILE_LIMIT:-1GB}'"; fi

  db_exists "$db" && return 0

  if [[ -n $tpl ]] && db_exists "$tpl"; then
    log "creating database $db from template $tpl"
    psql_admin -c "CREATE DATABASE \"$db\" OWNER \"$role\" TEMPLATE \"$tpl\""
    local owner=${tpl%__template}__tpl
    if role_exists "$owner"; then
      PGDB=$db psql_admin -c "REASSIGN OWNED BY \"$owner\" TO \"$role\""
    fi
  else
    log "creating empty database $db"
    psql_admin -c "CREATE DATABASE \"$db\" OWNER \"$role\""
  fi
  psql_admin -c "REVOKE ALL ON DATABASE \"$db\" FROM PUBLIC"
}

# db_drop <db> <role>
db_drop() {
  pg_running || { warn "postgres not running; skipping drop of $1"; return 0; }
  if db_exists "$1"; then
    log "dropping database $1"
    psql_admin -c "DROP DATABASE \"$1\" WITH (FORCE)"
  fi
  if role_exists "$2"; then psql_admin -c "DROP ROLE \"$2\""; fi
}

# --- databases declared in infra.yml -----------------------------------------------------------
# Declaring a database never creates it. It is created on demand (`infra db create`, console button);
# only then does deploy inject its URL. State lives in the stack dir:
#   .db_password_<db>   exists  -> created (generated or fixed password, 0600)
#   .db_wiped_<db>      exists  -> wiped; stays gone until created again

# declared_dbs <deploy_dir> <app> <env>
#   ->  lines: <svc>:<inject_as>|<svc>|<inject_as>|<dbname>|<fixed pw>|<auto_create classes, comma-separated>
declared_dbs() {
  local dir=$1 app=$2 env=$3 svc inject pw auto
  [[ -f $dir/infra.yml ]] || return 0
  python3 "$INFRA_ROOT/scripts/parse-manifest.py" "$dir/infra.yml" --databases | while IFS='|' read -r svc inject pw auto; do
    [[ -n $svc ]] || continue
    echo "$svc:$inject|$svc|$inject|$(db_ident "${app}_${env}_${svc}_${inject}")|$pw|$auto"
  done
}

# db_auto_wanted <comma-separated classes> <class>: does infra.yml ask for this class to be created on deploy?
db_auto_wanted() { [[ $2 != prod && ,$1, == *,"$2",* ]]; }

# app_preview_access <app>: "members" when the dashboard chose sign-in through the control plane for this app's previews
# ($STATE_DIR/access/<app>.env, PREVIEW_ACCESS=members), else empty (the server's own PREVIEW_AUTH_MODE applies).
# app_preview_locked <app>: "true" when the dashboard says previews always need sign-in, whatever infra.yml says
# (a pull request deploys its own infra.yml before review, so it could otherwise open its own preview).
app_preview_locked() {
  local f="${STATE_DIR:-/var/lib/infra}/access/$1.env" v=""
  [[ -f $f ]] && v=$(sed -n 's/^PREVIEW_AUTH_LOCKED=//p' "$f" | tail -n1 | tr -d "\"' ")
  [[ $v == true ]] && echo true || echo false
}

app_preview_access() {
  local f="${STATE_DIR:-/var/lib/infra}/access/$1.env" v=""
  [[ -f $f ]] && v=$(sed -n 's/^PREVIEW_ACCESS=//p' "$f" | tail -n1 | tr -d "\"' ")
  [[ $v == members ]] && echo members || true
}

# app_auto_classes <app>: classes the operator (or the dashboard) wants databases created for on deploy, on top of
# infra.yml's auto_create: $STATE_DIR/db-settings/<app>.env, AUTO_CREATE=preview,develop. Never prod.
app_auto_classes() {
  local f="${STATE_DIR:-/var/lib/infra}/db-settings/$1.env" v=""
  [[ -f $f ]] && v=$(sed -n 's/^AUTO_CREATE=//p' "$f" | tail -n1 | tr -d "\"' ")
  [[ $v =~ ^[a-z,]*$ ]] || v=""
  echo "${v//prod/}"
}

db_is_created() { [[ -s $1/.db_password_$2 && ! -e $1/.db_wiped_$2 ]]; }   # stack_dir dbname

db_url_for() { echo "postgres://$2:$(<"$1/.db_password_$2")@$PG_CONTAINER:5432/$2"; }   # stack_dir dbname

# db_provision <stack_dir> <dbname> <fixed_pw|""> <env class> [template db]: create role + database (idempotent).
# The template is only used when the database does not exist yet.
db_provision() {
  local sd=$1 db=$2 fixed=$3 cls=$4 tpl=${5:-} pwfile="$1/.db_password_$2" existed=false
  if [[ -n $fixed ]]; then ( umask 077; printf '%s\n' "$fixed" > "$pwfile" )
  elif [[ ! -s $pwfile ]]; then ( umask 077; openssl rand -hex 24 > "$pwfile" ); fi
  rm -f "$sd/.db_wiped_$db"
  db_exists "$db" && existed=true
  db_ensure "$db" "$db" "$(<"$pwfile")" "$tpl" "$cls"
  # where a newly created database's data came from (shown by `infra db info`, and in the dashboard)
  if [[ $existed == false ]]; then
    if [[ -n $tpl ]] && db_exists "$tpl"; then db_origin_set "$sd" "$db" preview-data; else db_origin_set "$sd" "$db" empty; fi
  fi
}

# db_origin_set <stack_dir> <db> <from>: records how a database got its data, and when (.db_origin_<db>: from=…, at=…).
# from: preview-data (cloned from the cleaned template), empty, or env:<name> (a copy of another environment).
db_origin_set() {
  ( umask 077; printf 'from=%s\nat=%s\n' "$3" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$1/.db_origin_$2" )
}
# db_origin_get <stack_dir> <db> <key>: one field of the record, or nothing.
db_origin_get() { [[ -f $1/.db_origin_$2 ]] && sed -n "s/^$3=//p" "$1/.db_origin_$2" | head -n1 || true; }

# db_provision_declared <stack_dir> <app> <env> <id> <dbname> <fixed_pw|""> <number of declared databases>
# Creates one declared database; previews are cloned from the app's sanitised seed template when one is set.
db_provision_declared() {
  local sd=$1 app=$2 env=$3 id=$4 db=$5 fixed=$6 n=$7 cls tpl=""
  cls=$(env_class "$env")
  if [[ $cls == preview ]] && ! db_exists "$db" && pg_disk_low; then
    die "Postgres' disk has less than ${DISK_MIN_FREE_PCT}% free: no new preview databases until space is freed (infra db guard)"
  fi
  if [[ $cls == preview ]]; then tpl=$(db_template_for "$app" "$id" "$n"); fi
  db_provision "$sd" "$db" "$fixed" "$cls" "$tpl"
}

# ── preview size limits ───────────────────────────────────────────────────────────────────────────────────────────
# Postgres has no per-database quota, so a watchdog enforces one (infra db guard, every 2 minutes from the agent):
#   over PREVIEW_DB_MAX_MB        → read-only by default (default_transaction_read_only): the app still reads its data
#   over 1.25 × PREVIEW_DB_MAX_MB → no connections at all (ALLOW_CONNECTIONS false): read-only is a default a
#                                   determined client can switch off, this is not
#   Postgres disk under DISK_MIN_FREE_PCT free → every preview database read-only, and none created (db_provision_declared)
# Lifted on the next run once the database is back under 90% of the limit and the disk has room (after a reset or wipe).
# Markers: $DEPLOY_ROOT/<app>/<env>/.db_frozen_<db> holds the reason. Production, staging and develop are never touched.

# pg_disk: "<used %> <free bytes>" of the filesystem holding Postgres' data
pg_disk() {
  docker exec "$PG_CONTAINER" sh -c 'df -Pk "${PGDATA:-/var/lib/postgresql/data}" | awk "NR==2 {gsub(\"%\",\"\",\$5); print \$5, \$4 * 1024}"'
}
pg_disk_low() { local used; read -r used _ < <(pg_disk 2>/dev/null || echo "0 0"); (( used > 100 - ${DISK_MIN_FREE_PCT:-10} )); }

db_freeze() { # stack_dir db level(readonly|closed) reason
  local sd=$1 db=$2 level=$3 reason=$4 prev
  prev=$(head -n1 "$sd/.db_frozen_$db" 2>/dev/null | cut -d' ' -f1 || true)
  [[ $prev == "$level" ]] && return 0
  if [[ $level == closed ]]; then
    psql_admin -c "ALTER DATABASE \"$db\" WITH ALLOW_CONNECTIONS false"
  else
    psql_admin -c "ALTER DATABASE \"$db\" WITH ALLOW_CONNECTIONS true" -c "ALTER DATABASE \"$db\" SET default_transaction_read_only = on"
  fi
  sql_scalar "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null
  printf '%s %s\n' "$level" "$reason" > "$sd/.db_frozen_$db"
  log "AUDIT guard: $db $level ($reason)"
}
db_thaw() { # stack_dir db
  local sd=$1 db=$2
  [[ -e $sd/.db_frozen_$db ]] || return 0
  psql_admin -c "ALTER DATABASE \"$db\" WITH ALLOW_CONNECTIONS true" -c "ALTER DATABASE \"$db\" RESET default_transaction_read_only"
  sql_scalar "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null
  rm -f "$sd/.db_frozen_$db"
  log "AUDIT guard: $db back to normal"
}

# db_guard [--json]: enforce the preview limits; with --json print the disk and every database's size.
db_guard() {
  pg_running || { [[ ${1:-} == --json ]] && echo '{"error":"postgres is not running"}'; return 0; }
  local max=$(( ${PREVIEW_DB_MAX_MB:-2048} * 1024 * 1024 )) used free low=false items=() f sd db app env size frozen
  read -r used free < <(pg_disk || echo "0 0")
  (( used > 100 - ${DISK_MIN_FREE_PCT:-10} )) && low=true
  # every database with its size, in one query
  declare -A sizes=()
  while IFS='|' read -r db size; do [[ -n $db ]] && sizes[$db]=$size; done \
    < <(sql_scalar "SELECT datname || '|' || pg_database_size(datname) FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'")
  for f in "$DEPLOY_ROOT"/*/*/.db_password_*; do
    [[ -e $f ]] || continue
    sd=${f%/.db_password_*}; db=${f##*/.db_password_}; env=${sd##*/}; app=${sd%/*}; app=${app##*/}
    size=${sizes[$db]:-}
    [[ -n $size ]] || continue
    if [[ $env == pr-* ]]; then
      if (( size > max * 5 / 4 )); then db_freeze "$sd" "$db" closed "over $(( max * 5 / 4 / 1048576 )) MB"
      elif (( size > max )); then db_freeze "$sd" "$db" readonly "over ${PREVIEW_DB_MAX_MB:-2048} MB"
      elif [[ $low == true ]]; then db_freeze "$sd" "$db" readonly "disk under ${DISK_MIN_FREE_PCT:-10}% free"
      elif (( size <= max * 9 / 10 )); then db_thaw "$sd" "$db"
      fi
    fi
    frozen=$(cat "$sd/.db_frozen_$db" 2>/dev/null || true)
    items+=("$(jq -cn --arg app "$app" --arg env "$env" --arg name "$db" --argjson bytes "$size" --arg frozen "$frozen" \
      '{app:$app, env:$env, name:$name, bytes:$bytes, frozen:$frozen}')")
    unset "sizes[$db]"
  done
  if [[ ${1:-} == --json ]]; then
    local other=0 k; for k in "${!sizes[@]}"; do other=$(( other + ${sizes[$k]} )); done
    printf '%s\n' "${items[@]:-}" | jq -cs --argjson used "$used" --argjson free "$free" --argjson low "$low" \
      --argjson max "$max" --argjson other "$other" \
      '{disk:{used_pct:$used, free_bytes:$free, low:$low}, preview_max_bytes:$max, other_bytes:$other,
        databases:([ .[] | select(. != null) ] | sort_by(-.bytes))}'
  fi
}
