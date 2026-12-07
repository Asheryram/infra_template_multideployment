#!/usr/bin/env bash
# Database operations on the shared Postgres.
#
# Databases are DECLARED in the repo's .infradeploy/infra.yml (per service) and CREATED on demand —
# deploying never creates one. Each declared database has an id "<service>:<inject_as>".
#
#   infra db info   <app> <env> [--json]          every declared database and whether it exists
#   infra db create <app> <env> [--db <id>]       create declared databases (all not-yet-created, or one)
#   infra db wipe   <app> <env> [--db <id>]       drop the data; stays gone until created again
#   infra db url    <app> <env> [--db <id>]       print a created database's connection URL
#   infra db use    <app> <env> --key <VAR> [--from <app>/<env>] [--db <id>] [--scope <scope>] [--allow-prod]
#                                                  set <VAR> to point at another environment's database
#   infra db list
#   infra db psql     <app> <env> [--db <id>]
#   infra db dump     <app> <env> [out-file] [--db <id>]
#   infra db restore  <app> <env> <dump-file> [--db <id>] [--i-really-mean-prod]   OVERWRITES that database's data
#   infra db seed     <app> <target-env> --from <source-env> [--db <id>] [--allow-prod] [--yes]
#                                                  copy one environment's data into another (streamed, no file)
#   infra db move <app> <env> --to-url-file <file> [--db <id>] [--key <VAR>] [--yes] [--force]
#                                                  move a database to an external Postgres (e.g. Neon): stops the
#                                                  environment, copies the data, checks it, points <VAR> at the new
#                                                  URL and redeploys. The old database is kept for rollback.
#   infra db restore-drill [--all]                  restore the newest backup of every prod database into a scratch
#                                                  database, compare it with the live one, drop it; alerts on failure.
#                                                  Uses the newest restic snapshot when RESTIC_REPOSITORY is set
#                                                  (that is the copy you would really restore from). --all: staging too.
#   infra db template <app> <dump-file> [--db <id>]  set the seed new previews are cloned from
#   infra db template <app> --from <env> --scrub <file.sql> [--check <file.sql>] [--db <id>] [--allow-prod]
#                                                  build it from a live environment, sanitised and checked first
#   infra db drop-template <app> [--db <id>]
#   infra db guard [--json]                        size limits for previews (run every 2 minutes by the agent):
#                                                  a preview database over PREVIEW_DB_MAX_MB turns read-only; past
#                                                  1.25x it stops taking connections; with the Postgres disk under
#                                                  DISK_MIN_FREE_PCT free, every preview freezes. Lifted once it fits.
#                                                  Prints every database's size (and frozen state) with --json.
#
# A template without --db applies only to apps that declare exactly one database; with several, give
# each one its own (--db <service>:<inject_as>) so a database is never cloned from another one's data.
#
# After create/wipe, apply with `infra redeploy <app> <env>` (the console does this for you).
# The template must come from a SANITISED dump (no real user data).
# shellcheck disable=SC2034  # read by lib/common.sh
SCRIPT_NAME=db
# shellcheck source=lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
# shellcheck source=lib/db.sh
source "$INFRA_ROOT/scripts/lib/db.sh"

action=${1:-}
if [[ -z $action || $action == -h || $action == --help ]]; then usage; fi
shift
load_infra_env
pg_wait

# --db <id> may appear anywhere; strip it into DBID
DBID=""; _args=()
while (( $# )); do
  case $1 in
    --db) DBID=${2:?--db needs <service>:<inject_as>}; shift 2 ;;
    *) _args+=("$1"); shift ;;
  esac
done
set -- ${_args[@]+"${_args[@]}"}
[[ -z $DBID || $DBID =~ ^[a-z0-9-]+:[A-Za-z_][A-Za-z0-9_]*$ ]] || die "bad --db id: $DBID"

need_stack() { # app env → sets SD (stack dir); the environment must have been deployed
  validate_name app "$1"; validate_name env "$2"
  SD=$(stack_dir "$1" "$2")
  [[ -d $SD ]] || die "$1/$2 is not deployed — deploy it first"
}
declared_of() { declared_dbs "$(stack_dir "$1" "$2")/deploy" "$1" "$2"; }   # app env
pick_row() { # app env → first declared row matching $DBID (or the first created one when no --db)
  local row sd; sd=$(stack_dir "$1" "$2")
  while IFS= read -r -u 3 row; do
    [[ -n $row ]] || continue
    if [[ -n $DBID ]]; then [[ ${row%%|*} == "$DBID" ]] && { echo "$row"; return 0; }
    else IFS='|' read -r _ _ _ n _ <<< "$row"; db_is_created "$sd" "$n" && { echo "$row"; return 0; }; fi
  done 3< <(declared_of "$1" "$2")
  return 1
}
db_name_of() { local row; row=$(pick_row "$1" "$2") || die "$1/$2 has no ${DBID:-created} database (see: infra db info $1 $2)"; IFS='|' read -r _ _ _ n _ <<< "$row"; echo "$n"; }
db_url_of() { # app env → URL of a CREATED database
  local row n sd; sd=$(stack_dir "$1" "$2")
  row=$(pick_row "$1" "$2") || die "$1/$2 has no ${DBID:-created} database — create it first"
  IFS='|' read -r _ _ _ n _ <<< "$row"
  db_is_created "$sd" "$n" || die "database ${DBID:-$n} of $1/$2 is not created yet"
  db_url_for "$sd" "$n"
}
attach_pg() { # connect Postgres to the env's private network so its containers can reach it
  local net; net=$(stack_network "$1" "$2")
  if docker network inspect "$net" >/dev/null 2>&1; then net_connect "$net" "$PG_CONTAINER"; fi
}
set_var() { # app scope key value → console variable file
  local f="$SECRETS_ROOT/$1/$2.env"
  mkdir -p "$SECRETS_ROOT/$1"; chmod 2770 "$SECRETS_ROOT/$1" 2>/dev/null || true
  touch "$f"; chmod 660 "$f"
  sed -i "/^$3=/d" "$f"
  echo "$3=$4" >> "$f"
}

case $action in
  guard)
    db_guard "${1:-}"
    ;;

  info)
    app=${1:?app}; env=${2:?env}; need_stack "$app" "$env"
    rows=$(declared_of "$app" "$env"); items=()
    while IFS='|' read -r -u 3 id svc inject name fixed _auto; do
      [[ -n $id ]] || continue
      created=false; exists=false wiped=false; size=""
      db_is_created "$SD" "$name" && created=true
      [[ -e $SD/.db_wiped_$name ]] && wiped=true
      if db_exists "$name"; then exists=true; size=$(sql_scalar "SELECT pg_size_pretty(pg_database_size('$name'))"); fi
      items+=("$(jq -cn --arg id "$id" --arg service "$svc" --arg inject_as "$inject" --arg name "$name" --arg size "$size" \
        --arg url "$([[ $created == true ]] && db_url_for "$SD" "$name" || true)" \
        --arg origin "$(db_origin_get "$SD" "$name" from)" --arg origin_at "$(db_origin_get "$SD" "$name" at)" \
        --arg frozen "$(cat "$SD/.db_frozen_$name" 2>/dev/null || true)" \
        --argjson created "$created" --argjson exists "$exists" --argjson wiped "$wiped" \
        '{id:$id, service:$service, inject_as:$inject_as, name:$name, created:$created, exists:$exists, wiped:$wiped, size:$size, url:$url,
          origin:$origin, origin_at:$origin_at, frozen:$frozen}')")
    done 3<<< "$rows"
    json=$(printf '%s\n' "${items[@]:-}" | jq -cs '[ .[] | select(. != null) ]')
    if [[ ${3:-} == --json ]]; then jq -cn --argjson databases "$json" '{databases:$databases}'
    else
      jq -r '.[] | "\(.id)  \(.name)  " + (if .created then "created" + (if .exists then ", " + .size else ", MISSING in postgres" end) elif .wiped then "wiped" else "not created" end)' <<< "$json"
      [[ $json != "[]" ]] || echo "no databases declared in infra.yml"
    fi
    ;;

  create)
    app=${1:?app}; env=${2:?env}; need_stack "$app" "$env"
    rows=$(declared_of "$app" "$env"); n=0
    [[ -n $rows ]] || die "infra.yml declares no databases for $app"
    ndecl=$(grep -c . <<< "$rows")
    while IFS='|' read -r -u 3 id svc inject name fixed _auto; do
      [[ -n $id ]] || continue
      [[ -z $DBID || $DBID == "$id" ]] || continue
      if [[ -z $DBID ]] && db_is_created "$SD" "$name"; then continue; fi    # all: only the missing ones
      log "creating $id → $name"
      db_provision_declared "$SD" "$app" "$env" "$id" "$name" "$fixed" "$ndecl"
      n=$((n + 1))
    done 3<<< "$rows"
    (( n )) || { [[ -z $DBID ]] && { log "all declared databases already exist"; exit 0; }; die "no declared database '$DBID'"; }
    attach_pg "$app" "$env"
    log "$n database(s) ready — apply with: infra redeploy $app $env"
    ;;

  wipe)
    app=${1:?app}; env=${2:?env}; need_stack "$app" "$env"
    if [[ $env == prod && ${3:-} != --i-really-mean-prod ]]; then die "refusing to wipe prod without --i-really-mean-prod"; fi
    acquire_lock "$(stack_name "$app" "$env")"
    rows=$(declared_of "$app" "$env"); n=0
    while IFS='|' read -r -u 3 id svc inject name fixed _auto; do
      [[ -n $id ]] || continue
      [[ -z $DBID || $DBID == "$id" ]] || continue
      db_is_created "$SD" "$name" || continue
      if db_exists "$name"; then psql_admin -c "DROP DATABASE \"$name\" WITH (FORCE)"; fi
      touch "$SD/.db_wiped_$name"        # later deploys must NOT bring it back — only `create` does
      rm -f "$SD/.db_origin_$name" "$SD/.db_frozen_$name"
      n=$((n + 1))
    done 3<<< "$rows"
    log "$n database(s) wiped — apply with: infra redeploy $app $env (the URL is no longer injected)"
    ;;

  url)
    app=${1:?app}; env=${2:?env}; need_stack "$app" "$env"; db_url_of "$app" "$env"
    ;;

  use)
    app=${1:?app}; env=${2:?env}; shift 2; need_stack "$app" "$env"
    from="$app/$env" key="" scope=$env allow_prod=false
    while (( $# )); do
      case $1 in
        --from)       from=${2:?}; shift 2 ;;
        --key)        key=${2:?}; shift 2 ;;
        --scope)      scope=${2:?}; shift 2 ;;
        --allow-prod) allow_prod=true; shift ;;
        *) die "unknown option $1" ;;
      esac
    done
    [[ -n $key ]] || die "--key is required: the variable name the app reads its DB URL from (e.g. --key DB_URL)"
    [[ $from =~ ^[a-z0-9-]+/[a-z0-9-]+$ ]] || die "--from must be <app>/<env>"
    [[ -d $(stack_dir "${from%%/*}" "${from#*/}") ]] || die "$from is not deployed"
    [[ $key =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "bad key"
    [[ $scope =~ ^[a-z0-9-]+(\.[a-z0-9-]+)?$ ]] || die "bad scope"
    if [[ ${from#*/} == prod && $from != "$app/$env" && $allow_prod != true ]]; then
      die "$from is a PROD database — add --allow-prod if you really mean to point $app/$env at it"
    fi
    url=$(db_url_of "${from%%/*}" "${from#*/}")
    set_var "$app" "$scope" "$key" "$url"
    attach_pg "$app" "$env"
    log "$app/$env: $key → database of $from (scope $scope). Apply with: infra redeploy $app $env"
    ;;

  list)
    psql_admin -c "SELECT datname AS database,
                          pg_size_pretty(pg_database_size(datname)) AS size,
                          (SELECT count(*) FROM pg_stat_activity a WHERE a.datname = d.datname) AS connections
                   FROM pg_database d WHERE NOT datistemplate ORDER BY 1"
    ;;

  psql)
    db=$(db_name_of "${1:?app}" "${2:?env}")
    exec docker exec -it "$PG_CONTAINER" psql -U postgres -d "$db"
    ;;

  dump)
    db=$(db_name_of "${1:?app}" "${2:?env}")
    out=${3:-$db-$(date +%Y%m%d-%H%M%S).dump}
    docker exec "$PG_CONTAINER" pg_dump -U postgres -Fc "$db" > "$out"
    log "wrote $out ($(du -h "$out" | cut -f1))"
    ;;

  restore)
    db=$(db_name_of "${1:?app}" "${2:?env}")
    file=${3:?dump file required}
    [[ -f $file ]] || die "no such file: $file"
    db_exists "$db" || die "database $db does not exist (deploy the environment first)"
    if [[ ${2} == prod && ${4:-} != --i-really-mean-prod ]]; then die "refusing to restore into prod without --i-really-mean-prod"; fi
    acquire_lock "$(stack_name "$1" "$2")"
    log "restoring $file into $db"
    docker exec -i "$PG_CONTAINER" pg_restore -U postgres -d "$db" --clean --if-exists \
      --no-owner --role="$db" < "$file"
    ;;

  seed)
    # Copy one environment's data into another of the same app, streamed: pg_dump | pg_restore, no file
    # ever touches the disk. Runs in one transaction, so a failure leaves the target as it was.
    app=${1:?app}; env=${2:?target env}; shift 2; need_stack "$app" "$env"
    from="" allow_prod=false yes=false
    while (( $# )); do
      case $1 in
        --from)       from=${2:?--from needs a source environment}; shift 2 ;;
        --allow-prod) allow_prod=true; shift ;;
        --yes)        yes=true; shift ;;
        *) die "unknown option $1" ;;
      esac
    done
    [[ -n $from ]] || die "--from <source-env> is required"
    validate_name env "$from"
    [[ $from != "$env" ]] || die "source and target are the same environment"
    [[ $env != prod ]] || die "refusing to seed INTO prod — use 'infra db restore' with --i-really-mean-prod if you really mean it"
    if [[ $from == prod && $allow_prod != true ]]; then
      die "the source is PROD (real user data) — add --allow-prod if you really mean it; prefer a sanitised template (infra db template)"
    fi
    [[ -d $(stack_dir "$app" "$from") ]] || die "$app/$from is not deployed"

    src=$(db_name_of "$app" "$from")
    [[ -n $DBID ]] || DBID=$(pick_row "$app" "$from" | cut -d'|' -f1)   # same database on both sides
    trow=$(pick_row "$app" "$env") || die "$app/$env does not declare $DBID"
    IFS='|' read -r _ _ _ dst _ <<< "$trow"
    db_is_created "$SD" "$dst" || die "database $DBID of $app/$env is not created — create it first (infra db create $app $env --db $DBID)"
    db_exists "$src" || die "source database $src is missing in postgres"
    db_exists "$dst" || die "target database $dst is missing in postgres — redeploy $app/$env"

    if [[ $yes != true ]]; then
      [[ -t 0 ]] || die "this replaces all data in $app/$env ($DBID) — pass --yes to confirm non-interactively"
      read -r -p "Replace ALL data in $app/$env ($DBID) with $app/$from? Type '$app/$env' to confirm: " answer
      [[ $answer == "$app/$env" ]] || die "not confirmed"
    fi

    acquire_lock "$(stack_name "$app" "$env")"
    log "AUDIT seed $app/$env ($DBID) from $app/$from by ${SUDO_USER:-${USER:-unknown}}"
    docker exec "$PG_CONTAINER" pg_dump -U postgres -Fc "$src" \
      | docker exec -i "$PG_CONTAINER" pg_restore -U postgres -d "$dst" --clean --if-exists \
          --no-owner --role="$dst" --single-transaction --exit-on-error \
      || die "seed failed — $app/$env was left unchanged"
    db_origin_set "$SD" "$dst" "env:$from"
    log "seeded $app/$env ($DBID) from $app/$from — restart the app if it caches data: infra redeploy $app $env"
    ;;

  move)
    app=${1:?app}; env=${2:?env}; shift 2; need_stack "$app" "$env"
    urlfile="" key="" yes=false force=false
    while (( $# )); do
      case $1 in
        --to-url-file) urlfile=${2:?--to-url-file needs a file}; shift 2 ;;
        --key)         key=${2:?--key needs a variable name}; shift 2 ;;
        --yes)         yes=true; shift ;;
        --force)       force=true; shift ;;
        *) die "unknown option $1" ;;
      esac
    done
    [[ -f $urlfile ]] || die "--to-url-file <file>: a file holding the new connection string (kept off the command line)"
    PGURL=$(tr -d '[:space:]' < "$urlfile"); export PGURL
    [[ $PGURL =~ ^postgres(ql)?://[^@/]+@[^/]+/[^?]+ ]] || die "the file must hold a postgres://user:password@host/dbname URL"
    [[ $PGURL != *"@$PG_CONTAINER"* ]] || die "that URL is the shared Postgres; move is for an external database"
    row=$(pick_row "$app" "$env") || die "$app/$env has no ${DBID:-created} database"
    IFS='|' read -r id _ inject src _ <<< "$row"
    key=${key:-$inject}; [[ $key =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "bad --key"
    db_is_created "$SD" "$src" && db_exists "$src" || die "$id of $app/$env is not created — nothing to move"
    host=${PGURL#*@}; host=${host%%/*}
    if [[ $yes != true ]]; then
      [[ -t 0 ]] || die "this stops $app/$env while its data is copied — pass --yes to confirm non-interactively"
      read -r -p "Stop $app/$env, copy $id to $host and switch $key to it? Type '$app/$env' to confirm: " answer
      [[ $answer == "$app/$env" ]] || die "not confirmed"
    fi
    log "checking the target ($host)"
    tables=$(pg_client sh -c 'psql "$PGURL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('"'pg_catalog','information_schema'"')"') \
      || die "cannot connect to $host — check the URL, sslmode=require, and that this server may reach it"
    [[ $tables == 0 || $force == true ]] || die "the target already has $tables table(s); --force to restore over it"

    acquire_lock "$(stack_name "$app" "$env")"
    log "AUDIT move $app/$env $id to $host by ${SUDO_USER:-${USER:-unknown}}"
    load_stack "$app" "$env"
    log "stopping $app/$env so no write is lost during the copy"
    "${COMPOSE[@]}" stop --timeout 30
    restart_old() { warn "$1 — starting $app/$env again on its old database"; "${COMPOSE[@]}" start || true; die "$1"; }
    docker exec "$PG_CONTAINER" pg_dump -U postgres -Fc "$src" \
      | pg_client sh -c 'pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d "$PGURL"' \
      || restart_old "copy to $host failed (the target is unchanged: one transaction)"
    count() { echo "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')"; }
    a=$(PGDB=$src sql_scalar "$(count)")
    b=$(pg_client sh -c "psql \"\$PGURL\" -tAc \"$(count)\"") || restart_old "could not read back from $host"
    [[ $a == "$b" ]] || restart_old "table count differs after the copy ($a here, $b there)"
    set_var "$app" "$env" "$key" "$PGURL"
    log "$key of $app/$env now points at $host ($b tables); redeploying"
    run_clean "$INFRA_ROOT/scripts/deploy.sh" --app "$app" --env "$env" --redeploy || die "redeploy failed — run: infra redeploy $app $env"
    log "moved. The old database $src is kept: to roll back, remove $key from the $env scope and redeploy;"
    log "once you are sure, drop it with: infra db wipe $app $env --db $id${env:+$([[ $env == prod ]] && echo ' --i-really-mean-prod')}"
    ;;

  restore-drill)
    classes='_prod_'; [[ ${1:-} == --all ]] && classes='_prod_|_staging_'
    enable_file_log
    work=$(mktemp -d); scratch="infra_drill_$$"
    cleanup_drill() { rm -rf "$work"; psql_admin -c "DROP DATABASE IF EXISTS \"$scratch\" WITH (FORCE)" >/dev/null 2>&1 || true; }
    trap cleanup_drill EXIT
    if [[ -n ${RESTIC_REPOSITORY:-} ]]; then
      export RESTIC_REPOSITORY RESTIC_PASSWORD
      log "restoring the newest restic snapshot (tag $SERVER_NAME) into a temporary folder"
      restic restore latest --tag "$SERVER_NAME" --target "$work" >/dev/null || { alert "restore drill FAILED: restic restore"; die "restic restore failed"; }
      src=$(find "$work" -name globals.sql -printf '%h\n' | sort | tail -1)
    else
      warn "RESTIC_REPOSITORY not set — drilling the local copy only (it dies with this server)"
      src=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | tail -1)
    fi
    [[ -n $src && -d $src ]] || { alert "restore drill FAILED: no backup found"; die "no backup found"; }
    log "drilling backup $(basename "$src")"
    ok=0 bad=0 n=0
    tables_of() { PGDB=$1 sql_scalar "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')"; }
    rows_of()   { PGDB=$1 sql_scalar "SELECT coalesce(sum(n_live_tup),0) FROM pg_stat_user_tables"; }
    for dump in "$src"/*.dump; do
      db=$(basename "$dump" .dump)
      [[ $db =~ $classes ]] || continue
      n=$((n + 1))
      psql_admin -c "DROP DATABASE IF EXISTS \"$scratch\" WITH (FORCE)" >/dev/null 2>&1
      psql_admin -c "CREATE DATABASE \"$scratch\"" >/dev/null
      if ! docker exec -i "$PG_CONTAINER" pg_restore -U postgres -d "$scratch" --no-owner --no-privileges --exit-on-error < "$dump" 2>"$work/err"; then
        bad=$((bad + 1)); warn "$db: restore FAILED: $(tail -1 "$work/err")"; continue
      fi
      PGDB=$scratch psql_admin -c "ANALYZE" >/dev/null
      t=$(tables_of "$scratch"); r=$(rows_of "$scratch")
      if (( t == 0 )); then bad=$((bad + 1)); warn "$db: restored, but it has no tables"; continue; fi
      if db_exists "$db"; then
        lt=$(tables_of "$db")
        [[ $lt == "$t" ]] || warn "$db: $t tables in the backup, $lt live (schema changed since the backup?)"
      fi
      ok=$((ok + 1)); log "$db: OK ($t tables, ~$r rows)"
    done
    mkdir -p "$STATE_DIR"
    printf 'DRILL_AT=%s\nDRILL_BACKUP=%s\nDRILL_OK=%s\nDRILL_FAILED=%s\n' "$(date -u +%FT%TZ)" "$(basename "$src")" "$ok" "$bad" > "$STATE_DIR/restore-drill.env"
    (( n )) || { warn "no prod databases in that backup — nothing to drill"; exit 0; }
    if (( bad )); then alert "restore drill FAILED for $bad of $n database(s) from backup $(basename "$src")"; die "restore drill FAILED ($bad of $n)"; fi
    log "restore drill OK: $ok database(s) from backup $(basename "$src")"
    ;;

  template)
    # The seed new previews are cloned from. Sources (exactly one):
    #   <dump-file>              a pg_dump file (custom format) or plain .sql, optionally gzipped
    #   --from <env>             a live environment of this app on this server
    #   --from-url-file <file>   an external Postgres (e.g. Neon); the file holds its URL, never the command line
    # It is restored into a scratch database, scrubbed with your SQL, checked, and only then promoted. The old template
    # stays in place until the new one is complete. Live sources (--from, --from-url-file) may hold real data, so they
    # need --scrub <file.sql> or an explicit --no-scrub.
    app=${1:?app}; shift; validate_name app "$app"
    file="" from="" url_file="" scrub="" check="" no_scrub=false allow_prod=false
    while (( $# )); do
      case $1 in
        --from)          from=${2:?--from needs an environment}; shift 2 ;;
        --from-url-file) url_file=${2:?--from-url-file needs a file holding the URL}; shift 2 ;;
        --scrub)         scrub=${2:?--scrub needs a .sql file}; shift 2 ;;
        --check)         check=${2:?--check needs a .sql file}; shift 2 ;;
        --no-scrub)      no_scrub=true; shift ;;
        --allow-prod)    allow_prod=true; shift ;;
        -*)              die "unknown option $1" ;;
        *)               [[ -z $file ]] || die "one dump file only"; file=$1; shift ;;
      esac
    done
    nsrc=0; for x in "$file" "$from" "$url_file"; do [[ -z $x ]] || nsrc=$((nsrc + 1)); done
    (( nsrc == 1 )) || die "give exactly one source: a dump file, --from <env> or --from-url-file <file>"
    [[ -z $scrub || -f $scrub ]] || die "no such file: $scrub"
    [[ -z $check || -f $check ]] || die "no such file: $check"
    if [[ -n $from || -n $url_file ]]; then
      [[ -n $scrub || $no_scrub == true ]] || die "a live source may hold real data: say how to sanitise it with --scrub <file.sql> (or --no-scrub if it holds none)"
    fi
    if [[ -n $DBID ]]; then
      [[ -d $DEPLOY_ROOT/$app ]] || warn "$app has no deployed environment yet; --db $DBID is not checked against infra.yml"
    fi
    tpl=$(db_template_name "$app" "$DBID"); owner=$(db_template_owner "$app" "$DBID"); new="${tpl}_new"
    if ! role_exists "$owner"; then psql_admin -c "CREATE ROLE \"$owner\" NOLOGIN"; fi
    psql_admin -c "DROP DATABASE IF EXISTS \"$new\" WITH (FORCE)" >/dev/null 2>&1
    trap 'psql_admin -c "DROP DATABASE IF EXISTS \"$new\" WITH (FORCE)" >/dev/null 2>&1 || true' EXIT
    psql_admin -c "CREATE DATABASE \"$new\" OWNER \"$owner\""
    owner_login_on "$owner"
    trap 'owner_login_off "$owner"; psql_admin -c "DROP DATABASE IF EXISTS \"$new\" WITH (FORCE)" >/dev/null 2>&1 || true' EXIT
    if [[ -n $file ]]; then
      [[ -f $file ]] || die "no such file: $file"
      log "AUDIT template $app${DBID:+ ($DBID)} from file $(basename "$file") by ${SUDO_USER:-${USER:-unknown}}"
      restore_any_dump "$new" "$owner" "$file" || die "restoring $(basename "$file") failed — the current template was left unchanged"
    elif [[ -n $url_file ]]; then
      [[ -f $url_file ]] || die "no such file: $url_file"
      PGURL=$(head -n1 "$url_file"); export PGURL
      [[ $PGURL =~ ^postgres(ql)?://[^[:space:]]+$ ]] || die "$url_file does not hold a postgres:// URL"
      log "AUDIT template $app${DBID:+ ($DBID)} from an external Postgres ($(sed -E 's#^[a-z]+://([^@/]*@)?([^/:?]+).*#\2#' <<< "$PGURL")) by ${SUDO_USER:-${USER:-unknown}}${scrub:+, scrubbed with $(basename "$scrub")}"
      pg_client sh -c 'pg_dump -Fc --no-owner --no-privileges -d "$PGURL"' \
        | docker exec -i "$PG_CONTAINER" pg_restore -U "$owner" -d "$new" --no-owner --no-privileges --exit-on-error \
        || die "copying from the external Postgres failed — the current template was left unchanged"
      unset PGURL
    else
      validate_name env "$from"
      [[ -d $(stack_dir "$app" "$from") ]] || die "$app/$from is not deployed"
      if [[ $from == prod ]]; then
        [[ $allow_prod == true ]] || die "the source is PROD (real user data) — add --allow-prod, and a --scrub file is required"
        [[ -n $scrub ]] || die "a template built from prod must be scrubbed: --scrub <file.sql>"
      fi
      src=$(db_name_of "$app" "$from")
      log "AUDIT template $app${DBID:+ ($DBID)} from $app/$from by ${SUDO_USER:-${USER:-unknown}}${scrub:+, scrubbed with $(basename "$scrub")}"
      docker exec "$PG_CONTAINER" pg_dump -U postgres -Fc "$src" \
        | docker exec -i "$PG_CONTAINER" pg_restore -U "$owner" -d "$new" --no-owner --no-privileges --exit-on-error \
        || die "copying $app/$from failed — the current template was left unchanged"
    fi
    if [[ -n $scrub ]]; then
      log "scrubbing with $(basename "$scrub")"
      # runs as the template's owner, so anything it creates belongs to the previews that clone it
      PGDB=$new psql_as "$owner" --single-transaction < "$scrub" >/dev/null || die "the scrub SQL failed — the current template was left unchanged"
    fi
    if [[ -n $check ]]; then
      # The check query returns rows that must NOT be in a template (e.g. real-looking emails). Any row fails it.
      leftovers=$(PGDB=$new psql_as "$owner" -tA < "$check" | grep -c . || true)
      (( leftovers == 0 )) || die "the check found $leftovers row(s) that should have been scrubbed — the current template was left unchanged"
      log "check passed: no rows from $(basename "$check")"
    fi
    owner_login_off "$owner"
    psql_admin -c "DROP DATABASE IF EXISTS \"$tpl\" WITH (FORCE)"
    psql_admin -c "ALTER DATABASE \"$new\" RENAME TO \"$tpl\""
    psql_admin -c "ALTER DATABASE \"$tpl\" WITH ALLOW_CONNECTIONS false"
    trap - EXIT
    log "template $tpl ready — new previews of $app${DBID:+ ($DBID)} will be cloned from it"
    ;;

  drop-template)
    app=${1:?app}; validate_name app "$app"
    tpl=$(db_template_name "$app" "$DBID")
    psql_admin -c "DROP DATABASE IF EXISTS \"$tpl\" WITH (FORCE)"
    owner=$(db_template_owner "$app" "$DBID")
    if role_exists "$owner"; then psql_admin -c "DROP ROLE \"$owner\""; fi
    ;;

  *) die "unknown action: $action (see --help)" ;;
esac
