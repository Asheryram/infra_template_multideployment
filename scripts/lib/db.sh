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

db_is_created() { [[ -s $1/.db_password_$2 && ! -e $1/.db_wiped_$2 ]]; }   # stack_dir dbname

db_url_for() { echo "postgres://$2:$(<"$1/.db_password_$2")@$PG_CONTAINER:5432/$2"; }   # stack_dir dbname

# db_provision <stack_dir> <dbname> <fixed_pw|""> <env class> [template db]: create role + database (idempotent).
# The template is only used when the database does not exist yet.
db_provision() {
  local sd=$1 db=$2 fixed=$3 cls=$4 tpl=${5:-} pwfile="$1/.db_password_$2"
  if [[ -n $fixed ]]; then ( umask 077; printf '%s\n' "$fixed" > "$pwfile" )
  elif [[ ! -s $pwfile ]]; then ( umask 077; openssl rand -hex 24 > "$pwfile" ); fi
  rm -f "$sd/.db_wiped_$db"
  db_ensure "$db" "$db" "$(<"$pwfile")" "$tpl" "$cls"
}

# db_provision_declared <stack_dir> <app> <env> <id> <dbname> <fixed_pw|""> <number of declared databases>
# Creates one declared database; previews are cloned from the app's sanitised seed template when one is set.
db_provision_declared() {
  local sd=$1 app=$2 env=$3 id=$4 db=$5 fixed=$6 n=$7 cls tpl=""
  cls=$(env_class "$env")
  if [[ $cls == preview ]]; then tpl=$(db_template_for "$app" "$id" "$n"); fi
  db_provision "$sd" "$db" "$fixed" "$cls" "$tpl"
}
