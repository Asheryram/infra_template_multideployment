#!/usr/bin/env bash
# Nightly backup (cron). Dumps every non-preview database, /etc/infra, the audit logs and the console's access
# database (organizations, groups, policies) plus the project registry,
# prunes old local copies, and pushes off-server with restic if configured.
#
#   infra backup              BACKUP_PREVIEWS=true to include pr-* databases
#
# Off-server copies: set RESTIC_REPOSITORY + RESTIC_PASSWORD (and e.g.
# AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY) in /etc/infra/platform.secrets.env.
# A backup that only lives on the same disk is not a backup.
# shellcheck disable=SC2034  # read by lib/common.sh
SCRIPT_NAME=backup
# shellcheck source=lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
# shellcheck source=lib/db.sh
source "$INFRA_ROOT/scripts/lib/db.sh"

if [[ ${1:-} == -h || ${1:-} == --help ]]; then usage; fi
load_infra_env
enable_file_log
trap 'alert "backup FAILED (line $LINENO)"' ERR

pg_wait
day="$BACKUP_DIR/$(date +%F)"
mkdir -p "$day"
chmod 700 "$BACKUP_DIR" "$day"

log "dumping roles"
docker exec "$PG_CONTAINER" pg_dumpall -U postgres --globals-only > "$day/globals.sql"

count=0
while IFS= read -r db; do
  [[ -n $db ]] || continue
  if [[ $db == *_pr_* && ${BACKUP_PREVIEWS:-false} != true ]]; then continue; fi
  log "dumping $db"
  docker exec "$PG_CONTAINER" pg_dump -U postgres -Fc "$db" > "$day/$db.dump.tmp"
  if [[ ! -s $day/$db.dump.tmp ]]; then alert "backup FAILED: empty dump for $db"; die "empty dump for $db"; fi
  mv "$day/$db.dump.tmp" "$day/$db.dump"
  count=$((count + 1))
done < <(sql_scalar "SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate AND datname <> 'postgres' ORDER BY 1")

# Prod databases moved to an external Postgres (Neon & co.): their provider keeps its own history, but a copy you
# control goes off-server with the rest. A failure alerts; it never stops the other backups.
while read -r app key url; do
  [[ -n $app ]] || continue
  out="$day/${app}_prod_external_$(tr '[:upper:]' '[:lower:]' <<<"$key").dump"
  log "dumping external prod database $app/$key"
  if PGURL=$url pg_client sh -c 'pg_dump -Fc --no-owner --no-privileges "$PGURL"' > "$out.tmp" && [[ -s $out.tmp ]]; then
    mv "$out.tmp" "$out"; count=$((count + 1))
  else
    rm -f "$out.tmp"; alert "backup FAILED for external prod database $app/$key (PG_CLIENT_IMAGE older than the server?)"
  fi
done < <(external_prod_urls)

log "archiving /etc/infra (contains secrets — backup dir is 0700)"
tar -czf "$day/etc-infra.tgz" -C /etc infra 2>/dev/null || warn "could not read all of /etc/infra"

# Audit trail and platform state: without these a rebuilt server has its apps back but not who may do what
# (organizations, groups, policies), which repos may deploy (project registry, webhook secrets), resource overrides,
# or the record of who deployed, seeded, restored or changed access. Pushed off-server with the rest (PLAN C3).
log "archiving the audit logs ($LOG_DIR)"
tar -czf "$day/audit-logs.tgz" -C "$LOG_DIR" --exclude='*.gz' . 2>/dev/null || warn "could not read all of $LOG_DIR"
if [[ -f $STATE_DIR/console-access.sqlite3 ]]; then
  log "snapshotting the console's access database"
  python3 -c 'import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close()' \
    "$STATE_DIR/console-access.sqlite3" "$day/console-access.sqlite3" || alert "backup: could not snapshot the access database"
fi
tar -czf "$day/state.tgz" -C "$STATE_DIR" projects overrides resources 2>/dev/null || true

log "pruning local backups older than $BACKUP_RETENTION_DAYS days"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$BACKUP_RETENTION_DAYS" -exec rm -rf {} +

if [[ -n ${RESTIC_REPOSITORY:-} ]]; then
  export RESTIC_REPOSITORY RESTIC_PASSWORD
  if ! restic cat config >/dev/null 2>&1; then log "initialising restic repository"; restic init; fi
  restic backup --quiet --tag "$SERVER_NAME" "$day"
  restic forget --quiet --tag "$SERVER_NAME" --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
  log "pushed to $RESTIC_REPOSITORY"
else
  # C2: a server holding prod data whose only backup is on its own disk has no backup.
  if [[ $HOST_MODE == dedicated && -n $(find "$DEPLOY_ROOT" -mindepth 2 -maxdepth 2 -name prod -type d -print -quit 2>/dev/null) ]]; then
    alert "backup is LOCAL ONLY on a server running prod — set RESTIC_REPOSITORY (off-server, encrypted)"
  fi
  warn "RESTIC_REPOSITORY not set — backups exist only on this server"
fi

log "OK  $count database(s) backed up to $day ($(du -sh "$day" | cut -f1))"
