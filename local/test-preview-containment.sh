#!/usr/bin/env bash
# A preview runs code from a pull request. Prove what it can and cannot be handed:
#  - variables scoped to prod, staging or develop never reach a preview
#  - with PREVIEW_COMMON_SECRETS=false, nothing from the console's "common" scope reaches it either
#  - a variable pointing at any prod database on the shared Postgres blocks the preview deploy
# No Docker or Postgres needed: it exercises the same functions deploy.sh uses.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export INFRA_ROOT=$ROOT SECRETS_ROOT=$tmp/secrets DEPLOY_ROOT=$tmp/deploy PG_CONTAINER=infra-postgres
# shellcheck source=../scripts/lib/common.sh
source "$ROOT/scripts/lib/common.sh"
trap - ERR
fail=0; ok() { echo "PASS $1"; }; bad() { echo "FAIL $1" >&2; fail=1; }

mkdir -p "$SECRETS_ROOT/shop" "$DEPLOY_ROOT/shop/prod" "$DEPLOY_ROOT/blog/prod" "$tmp/repo/env"
for scope in common prod staging develop prod.api preview pr-7 pr-7.api; do
  echo "FROM_${scope//[.-]/_}=x" > "$SECRETS_ROOT/shop/$scope.env"
done
files() { runtime_var_files "$tmp/repo" shop "$1" api | while read -r f; do [[ -f $f ]] && cat "$f"; done; }

got=$(files pr-7)
for scope in prod staging develop prod_api; do
  grep -q "FROM_$scope=" <<<"$got" && bad "preview received the $scope scope" || ok "preview never gets the $scope scope"
done
for scope in preview pr_7 pr_7_api common; do
  grep -q "FROM_$scope=" <<<"$got" && ok "preview gets the $scope scope" || bad "preview is missing the $scope scope"
done
got=$(PREVIEW_COMMON_SECRETS=false files pr-7)
grep -q "FROM_common=" <<<"$got" && bad "PREVIEW_COMMON_SECRETS=false still passes common" || ok "PREVIEW_COMMON_SECRETS=false keeps common out of previews"
got=$(PREVIEW_COMMON_SECRETS=false files prod)
grep -q "FROM_common=" <<<"$got" && ok "PREVIEW_COMMON_SECRETS=false leaves prod's common alone" || bad "prod lost the common scope"

touch "$DEPLOY_ROOT/shop/prod/.db_password_shop_prod_api_database_url" "$DEPLOY_ROOT/blog/prod/.db_password_blog_prod_web_db"
printf 'A=1\nDATABASE_URL=postgres://shop_pr_7_api_database_url:pw@infra-postgres:5432/shop_pr_7_api_database_url\n' > "$tmp/clean.env"
printf 'OTHER_DB=postgres://shop_prod_api_database_url:pw@infra-postgres:5432/shop_prod_api_database_url?sslmode=disable\n' > "$tmp/own.env"
printf 'BLOG_DB=postgres://u:pw@infra-postgres/blog_prod_web_db\n' > "$tmp/cross.env"
printf 'X=postgres://u:pw@infra-postgres:5432/blog_prod_web_db_copy\n' > "$tmp/similar.env"
[[ -z $(preview_prod_db_refs "$tmp/clean.env") ]] && ok "a preview database passes" || bad "a preview database was flagged"
[[ $(preview_prod_db_refs "$tmp/own.env") == OTHER_DB ]] && ok "the app's own prod database is caught" || bad "own prod DB not caught"
[[ $(preview_prod_db_refs "$tmp/cross.env") == BLOG_DB ]] && ok "another app's prod database is caught" || bad "cross-app prod DB not caught"
[[ -z $(preview_prod_db_refs "$tmp/similar.env") ]] && ok "a database that only starts like a prod one is not flagged" || bad "false positive on a similar name"
echo 'DATABASE_URL=postgres://app:pw@ep-cool-1234.us-east-2.aws.neon.tech/neondb?sslmode=require' > "$SECRETS_ROOT/shop/prod.env"
printf 'X=postgres://other:pw@ep-cool-1234.us-east-2.aws.neon.tech:5432/neondb?sslmode=require\n' > "$tmp/neon.env"
printf 'X=postgres://other:pw@ep-cool-1234.us-east-2.aws.neon.tech/neondb_preview\n' > "$tmp/neonpreview.env"
[[ $(preview_prod_db_refs "$tmp/neon.env") == X ]] && ok "a prod database moved to Neon is caught (other user, port)" || bad "external prod DB not caught"
[[ -z $(preview_prod_db_refs "$tmp/neonpreview.env") ]] && ok "another database on the same Neon host is not flagged" || bad "false positive on Neon host"
[[ -z $(ALLOW_PREVIEW_PROD_DB=true preview_prod_db_refs "$tmp/own.env") ]] && ok "ALLOW_PREVIEW_PROD_DB=true turns the check off" || bad "override ignored"

(( fail == 0 )) && echo "preview containment: all checks passed"
exit "$fail"
