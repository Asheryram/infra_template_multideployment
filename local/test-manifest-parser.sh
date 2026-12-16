#!/usr/bin/env bash
# Validates every shipped infra.yml with the platform parser and checks that bad input is rejected.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PARSE="$ROOT/scripts/parse-manifest.py"

for f in "$ROOT/app-kit/.infradeploy/infra.yml" "$ROOT"/app-kit/examples/*.infra.yml \
         "$ROOT"/local/examples/*/infra.yml "$ROOT"/local/e2e/apps/*/.infradeploy/infra.yml; do
  python3 "$PARSE" "$f" >/dev/null || { echo "rejected shipped manifest: $f" >&2; exit 1; }
done

tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
reject() { # description, yaml
  printf '%s\n' "$2" > "$tmp"
  if python3 "$PARSE" "$tmp" >/dev/null 2>&1; then echo "expected rejection: $1" >&2; exit 1; fi
}
reject "reserved app name"       $'name: console\nservices:\n  web:\n    image: x/y'
reject "build secret, bad name"  $'name: shop\nservices:\n  web:\n    image: x/y\n    build_secrets: [contract-token]'
reject "build secrets, not list" $'name: shop\nservices:\n  web:\n    image: x/y\n    build_secrets: CONTRACT_TOKEN'
reject "missing image"           $'name: t\nservices:\n  web:\n    port: 80'
reject "no services"             $'name: t'
reject "bad env key"             $'name: t\nservices:\n  web:\n    image: x/y\n    required_env: ["BAD KEY"]'
reject "auto_create prod"        $'name: t\nservices:\n  web:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        auto_create: [prod]'
reject "auto_create unknown"     $'name: t\nservices:\n  web:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        auto_create: [qa]'
reject "check without cmd"       $'name: t\nservices:\n  web:\n    image: x/y\ncheck:\n  service: web'
reject "check unknown service"   $'name: t\nservices:\n  web:\n    image: x/y\ncheck:\n  service: nope\n  cmd: x'
reject "check bad class"         $'name: t\nservices:\n  web:\n    image: x/y\ncheck:\n  cmd: x\n  on: [qa]'
reject "build not a boolean"     $'name: t\nservices:\n  web:\n    image: x/y\n    build: "no"'
reject "build false with secrets" $'name: t\nservices:\n  web:\n    image: x/y\n    build: false\n    build_secrets: [A_TOKEN]'
reject "scrub file outside"      $'name: t\nservices:\n  web:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        scrub_file: ../secrets.sql'
reject "scrub file escapes"      $'name: t\nservices:\n  web:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        scrub_file: .infradeploy/../x.sql'
reject "check file not sql"      $'name: t\nservices:\n  web:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        check_file: .infradeploy/check.sh'
reject "migrate unknown service" $'name: t\nservices:\n  web:\n    image: x/y\nmigrate:\n  service: nope\n  cmd: x'

accept() { # description, yaml, expected line in the parsed output
  printf '%s\n' "$2" > "$tmp"
  python3 "$PARSE" "$tmp" 2>&1 | grep -qF -- "$3" || { echo "expected '$3' for: $1" >&2; exit 1; }
}
accept "a colon inside a trailing comment on a list item" \
  $'name: t\nservices:\n  api:\n    image: x/y\n    required_env:\n      - A_KEY    # note: this is a comment\n      - B_KEY' "API_REQUIRED_ENV='A_KEY B_KEY'"
accept "a colon inside a trailing comment on a mapping line" \
  $'name: t\nservices:\n  api:\n    image: x/y   # which image: this one\n    port: 80  # the port: fixed' "API_PORT='80'"
accept "a hash inside quotes is not a comment" \
  $'name: t\nservices:\n  api:\n    image: x/y\n    required_env: ["A_KEY"]\n    health_path: "/h#x"' "API_HEALTH_PATH='/h#x'"

accept "build false and repo cleaning SQL" \
  $'name: t\nservices:\n  web:\n    image: x/y\n    build: false\n    databases:\n      - inject_as: DATABASE_URL\n        scrub_file: .infradeploy/seed/scrub.sql\n        check_file: .infradeploy/seed/check.sql' "WEB_IMAGE='x/y'"
accept "check defaults to previews" \
  $'name: t\nservices:\n  web:\n    image: x/y\ncheck:\n  cmd: npm test' "CHECK_ON='preview'"
accept "check with service and classes" \
  $'name: t\nservices:\n  web:\n    image: x/y\ncheck:\n  service: web\n  cmd: npm run e2e\n  on: [preview, staging]' "CHECK_ON='preview,staging'"

accept_dbs() { # description, yaml, expected line in --databases output
  printf '%s\n' "$2" > "$tmp"
  python3 "$PARSE" "$tmp" --databases 2>&1 | grep -qxF -- "$3" || { echo "expected '$3' for: $1" >&2; exit 1; }
}
accept_dbs "auto_create list" \
  $'name: t\nservices:\n  api:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        auto_create: [preview, develop]' "api|DATABASE_URL||preview,develop"
accept_dbs "auto_create single string" \
  $'name: t\nservices:\n  api:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        auto_create: preview' "api|DATABASE_URL||preview"
accept_dbs "no auto_create" \
  $'name: t\nservices:\n  api:\n    image: x/y\n    databases:\n      - inject_as: DATABASE_URL\n        password: fixedpass1' "api|DATABASE_URL|fixedpass1|"

echo "infra.yml parser: shipped manifests accepted; invalid manifests rejected"
