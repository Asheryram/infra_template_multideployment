#!/usr/bin/env bash
# The preview size watchdog's decisions (scripts/lib/db.sh db_guard), with Postgres stubbed out: which databases freeze,
# how far, when they thaw, that production/staging are never touched, and that --json carries no secrets.
# Run: bash local/test-db-guard.sh
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; fail=0; ok(){ echo "PASS $1"; pass=$((pass+1)); }; bad(){ echo "FAIL $1"; fail=$((fail+1)); }
# shellcheck disable=SC2034  # read by the sourced db_guard
DEPLOY_ROOT=$T/srv PREVIEW_DB_MAX_MB=100 DISK_MIN_FREE_PCT=10 PG_CONTAINER=pg
log() { echo "log: $*" >> "$T/log"; }; die() { echo "die: $*"; exit 1; }
# shellcheck disable=SC1090,SC2034
source <(sed -n '/^# ── preview size limits/,$p' "$ROOT/scripts/lib/db.sh")
MB=$((1024*1024)); DISK="50 999"
pg_running() { true; }; pg_disk() { echo "$DISK"; }
psql_admin() { echo "$*" >> "$T/sql"; }
sql_scalar() { case $1 in *pg_database_size*) cat "$T/sizes" ;; *) echo 0 ;; esac; }
mk() { mkdir -p "$DEPLOY_ROOT/$1/$2"; echo pw > "$DEPLOY_ROOT/$1/$2/.db_password_$3"; }
mk shop prod shop_prod; mk shop staging shop_staging; mk shop pr-1 shop_pr_1; mk shop pr-2 shop_pr_2; mk shop pr-3 shop_pr_3
sizes() { printf '%s\n' "shop_prod|$((900*MB))" "shop_staging|$((500*MB))" "shop_pr_1|$1" "shop_pr_2|$2" "shop_pr_3|$3" "other_db|$((7*MB))" > "$T/sizes"; }
frozen() { cut -d' ' -f1 "$DEPLOY_ROOT/shop/$1/.db_frozen_$2" 2>/dev/null || echo none; }

sizes $((10*MB)) $((110*MB)) $((130*MB)); : > "$T/sql"
out=$(db_guard --json)
[[ $(frozen pr-1 shop_pr_1) == none ]] && ok "small preview untouched" || bad "pr-1 $(frozen pr-1 shop_pr_1)"
[[ $(frozen pr-2 shop_pr_2) == readonly ]] && ok "over the limit: read-only" || bad "pr-2 $(frozen pr-2 shop_pr_2)"
[[ $(frozen pr-3 shop_pr_3) == closed ]] && ok "past 1.25x: no connections" || bad "pr-3 $(frozen pr-3 shop_pr_3)"
grep -q 'shop_pr_3" WITH ALLOW_CONNECTIONS false' "$T/sql" && ok "closed means ALLOW_CONNECTIONS false" || bad "sql: $(cat "$T/sql")"
grep -q 'shop_pr_2" SET default_transaction_read_only = on' "$T/sql" && ok "read-only default set" || bad "readonly sql"
! grep -q 'shop_prod\|shop_staging' "$T/sql" && ok "production and staging never touched, even when big" || bad "touched prod/staging"
[[ $(jq -r '.databases[0].name' <<< "$out") == shop_prod ]] && ok "json: largest first" || bad "order $out"
[[ $(jq -r '.other_bytes' <<< "$out") == $((7*MB)) ]] && ok "json: databases outside deployments counted" || bad "other $out"
[[ $(jq -r '.databases[] | select(.name=="shop_pr_2") | .frozen' <<< "$out") == "readonly over 100 MB" ]] && ok "json: frozen reason" || bad "reason"
grep -qi 'pw\|password' <<< "$out" && bad "json leaks" || ok "json has no passwords"

: > "$T/sql"; db_guard >/dev/null
[[ ! -s $T/sql ]] && ok "already frozen: nothing re-run" || bad "repeat sql: $(cat "$T/sql")"

sizes $((10*MB)) $((95*MB)) $((80*MB)); db_guard >/dev/null
[[ $(frozen pr-2 shop_pr_2) == readonly ]] && ok "between 90% and the limit: stays frozen (no flapping)" || bad "pr-2 thawed early"
[[ $(frozen pr-3 shop_pr_3) == none ]] && ok "back under 90%: thawed" || bad "pr-3 still $(frozen pr-3 shop_pr_3)"
grep -q 'shop_pr_3" WITH ALLOW_CONNECTIONS true' "$T/sql" && grep -q 'shop_pr_3" RESET default_transaction_read_only' "$T/sql" && ok "thaw restores connections and writes" || bad "thaw sql"

DISK="93 999"; sizes $((10*MB)) $((10*MB)) $((10*MB)); db_guard >/dev/null
[[ $(frozen pr-1 shop_pr_1) == readonly ]] && ok "disk low: every preview freezes" || bad "disk low pr-1"
pg_disk_low && ok "disk low: new preview databases are refused" || bad "pg_disk_low"
DISK="40 999"; db_guard >/dev/null
[[ $(frozen pr-1 shop_pr_1) == none ]] && ok "disk fine again: thawed" || bad "still frozen after disk recovered"
echo "passed=$pass failed=$fail"; exit $fail
