#!/usr/bin/env bash
# End-to-end test of the SaaS loop on one machine: control plane (next dev) + Postgres + the real agent + a fake infra
# CLI, with a local OIDC issuer standing in for GitHub. Needs: a Postgres you can create databases on, psql, jq, python3.
#   E2E_PG=postgres://postgres@localhost:5432 bash test/e2e/run.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); CPDIR=$(cd "$HERE/../.." && pwd); AGENT=$(cd "$CPDIR/../agent" && pwd)/agent.py
E2E_DIR=$(mktemp -d); export E2E_DIR; trap 'pkill -f "next dev -p 3100"; pkill -f "$AGENT"; rm -rf "$E2E_DIR"' EXIT
PG=${E2E_PG:?set E2E_PG to a Postgres URL without a database, e.g. postgres://postgres@localhost:5432}
psql "$PG/postgres" -qc "DROP DATABASE IF EXISTS cp_e2e" -qc "CREATE DATABASE cp_e2e" >/dev/null
export DATABASE_URL="$PG/cp_e2e"; P="psql $DATABASE_URL -tAq"
(cd "$CPDIR" && node scripts/migrate.mjs >/dev/null)
(cd "$CPDIR" && node "$HERE/keys.mjs" init > "$E2E_DIR/jwks.json")
sign() { (cd "$CPDIR" && node "$HERE/keys.mjs" sign "$1" "$2"); }
(cd "$CPDIR" && OIDC_AUDIENCE=http://localhost:3100 OIDC_TEST_JWKS="$(cat "$E2E_DIR/jwks.json")" AUTH_SECRET=test \
  AGENT_POLL_SECONDS=2 NEXT_TELEMETRY_DISABLED=1 nohup npx next dev -p 3100 > "$E2E_DIR/next.log" 2>&1 &)
for _ in $(seq 1 90); do curl -s -o /dev/null http://localhost:3100/ && break; sleep 1; done
CP=http://localhost:3100; pass=0; fail=0; ok(){ echo "PASS $1"; pass=$((pass+1)); }; bad(){ echo "FAIL $1"; fail=$((fail+1)); }
TOKEN="ie_$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"; TH=$(printf %s "$TOKEN" | sha256sum | cut -d' ' -f1)
$P -c "INSERT INTO users (github_id, login) VALUES (1,'ash')"
OID=$($P -c "INSERT INTO organizations (slug, name) VALUES ('acme-1','Acme') RETURNING id" | head -1)
$P -c "INSERT INTO memberships (org_id, user_id, role) VALUES ('$OID', (SELECT id FROM users WHERE login='ash'), 'owner')"
SID=$($P -c "INSERT INTO servers (org_id, name) VALUES ('$OID','vps-1') RETURNING id" | head -1)
$P -c "INSERT INTO enroll_tokens VALUES ('$TH', '$SID', now() + interval '1 hour')"
PID=$($P -c "INSERT INTO projects (org_id, server_id, app, repo) VALUES ('$OID','$SID','shop','acme/shop') RETURNING id" | head -1)
cd "$E2E_DIR" || exit 1; mkdir -p state srv
INFRA_CONTROL_PLANE=$CP INFRA_ALLOW_HTTP=1 INFRA_ENROLL_TOKEN=$TOKEN INFRA_AGENT_KEY_FILE=$E2E_DIR/agent.key INFRA_CLI=$HERE/fake-infra INFRA_STATE_DIR=$E2E_DIR/state DEPLOY_ROOT=$E2E_DIR/srv nohup python3 "$AGENT" > agent.log 2>&1 &
sleep 3; [[ -s agent.key && $(stat -c %a agent.key) == 600 ]] && ok "agent enrolled, key stored mode 600" || bad "enrollment"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/agent/enroll -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\"}"); [[ $code == 401 ]] && ok "enrollment token works only once" || bad "token reuse ($code)"
mkdir -p repo/.infradeploy && printf 'name: shop\nservices:\n  web:\n    image: x/y\n' > repo/.infradeploy/infra.yml
B=$(tar -C repo/.infradeploy -czf - . | base64 -w0)
req() { jq -n --arg project "$1" --arg action "$2" --arg env "$3" --arg bundle "$B" '{project:$project, action:$action, env:$env, tag:"sha-abc", branch:"feat/x", commit:"abc123", bundle:$bundle}'; }
T=$(sign acme/shop refs/pull/7/merge)
r=$(curl -s -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d "$(req $PID deploy pr-7)"); JOB=$(jq -r .job <<<"$r")
jq -e '.logs | test("/projects/.+/logs\\?env=pr-7$")' <<<"$r" >/dev/null && ok "deploy answer links the preview's logs" || bad "logs link ($r)"
[[ $JOB =~ ^[0-9a-f-]{36}$ ]] && ok "deploy accepted from the registered repo" || bad "deploy: $r"
for _ in $(seq 1 30); do st=$(curl -s $CP/api/v1/jobs/$JOB -H "Authorization: Bearer $T" | jq -r .status); [[ $st == succeeded || $st == failed ]] && break; sleep 1; done
[[ $st == succeeded ]] && ok "agent ran the job: succeeded" || bad "job status $st"
[[ $(curl -s $CP/api/v1/jobs/$JOB -H "Authorization: Bearer $T" | jq -r .url) == https://shop-pr-7.example.test ]] && ok "preview URL reported back" || bad "url"
grep -q "deploy --manifest $E2E_DIR/state/incoming/cp-$JOB --env pr-7 --tag sha-abc --branch feat/x --commit abc123" cli-calls && ok "CLI called with the exact argv" || bad "argv"
[[ ! -d state/incoming/cp-$JOB ]] && ok "bundle removed after the job" || bad "bundle left behind"
[[ -z $($P -c "SELECT bundle FROM jobs WHERE id='$JOB'") ]] && ok "bundle not kept after hand-off" || bad "bundle kept"
[[ $($P -c "SELECT output FROM jobs WHERE id='$JOB'") == *"JWT_SECRET=***"* ]] && ok "secrets redacted before leaving the server" || bad "redaction"
r=$(curl -s -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d "$(req $PID deploy pr-7 | jq 'del(.project) + {app:"shop"}')")
[[ $(jq -r .project <<<"$r") == "$PID" ]] && ok "found by repository + app name, no project id needed" || bad "app lookup: $r"
r=$(curl -s -X POST $CP/api/v1/plan -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"app":"shop"}')
[[ $(jq -r .env <<<"$r") == pr-7 ]] && ok "plan by app name: pr-7" || bad "plan: $r"
T2=$(sign evil/fork refs/pull/7/merge)
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T2" -H 'Content-Type: application/json' -d "$(req $PID deploy pr-7)"); [[ $code == 403 ]] && ok "another repo can't use this project id" || bad "other repo ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' $CP/api/v1/jobs/$JOB -H "Authorization: Bearer $T2"); [[ $code == 404 ]] && ok "another repo can't read the job" || bad "job read ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T2" -H 'Content-Type: application/json' -d "$(req $PID deploy pr-7 | jq 'del(.project) + {app:"shop"}')"); [[ $code == 403 ]] && ok "another repo can't use the app name either" || bad "app name from fork ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d "$(req $PID deploy prod)"); [[ $code == 403 ]] && ok "prod refused from a PR ref" || bad "prod from PR ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/deploy -H "Authorization: Bearer forged" -H 'Content-Type: application/json' -d "$(req $PID deploy pr-7)"); [[ $code == 401 ]] && ok "forged token refused" || bad "forged ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/agent/jobs/next -H "Authorization: Bearer ia_wrongwrongwrongwrongwrong"); [[ $code == 401 ]] && ok "wrong agent key refused" || bad "agent key ($code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/agent/jobs/$JOB -H "Authorization: Bearer $(cat agent.key)" -H 'Content-Type: application/json' -d '{"status":"failed","output":"x"}'); [[ $code == 409 ]] && ok "finished job can't be rewritten" || bad "rewrite ($code)"
JB=$($P -c "INSERT INTO jobs (project_id, server_id, action, env, tag, bundle) VALUES ('$PID','$SID','deploy','pr-8','bad tag;rm','x') RETURNING id" | head -1)
for _ in $(seq 1 30); do st=$($P -c "SELECT status FROM jobs WHERE id='$JB'"); [[ $st == failed || $st == succeeded ]] && break; sleep 1; done
[[ $st == failed && $($P -c "SELECT output FROM jobs WHERE id='$JB'") == *"refused to run"* ]] && ok "agent refuses a malformed job itself" || bad "agent validation ($st)"
T3=$(sign acme/shop refs/heads/main)
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T3" -H 'Content-Type: application/json' -d "$(req $PID destroy prod)"); [[ $code == 403 ]] && ok "prod can't be destroyed by a workflow" || bad "destroy prod ($code)"
curl -s -o /dev/null -X POST $CP/api/v1/deploy -H "Authorization: Bearer $T3" -H 'Content-Type: application/json' -d "$(req $PID destroy pr-7)"; sleep 4
grep -q "destroy --app shop --env pr-7" cli-calls && ok "preview destroyed via the agent" || bad "destroy"
SQLB='{"app":"shop","files":[{"db":"web:DATABASE_URL","scrub_file":".infradeploy/seed/scrub.sql","scrub":"UPDATE users SET email = id"}]}'
[[ $(curl -s -X POST $CP/api/v1/plan -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"app":"shop"}' | jq -r .send_sql) == false ]] \
  && [[ $(curl -s -X POST $CP/api/v1/plan -H "Authorization: Bearer $T3" -H 'Content-Type: application/json' -d '{"app":"shop"}' | jq -r .send_sql) == true ]] \
  && ok "plan asks for cleaning SQL on the production branch only" || bad "plan send_sql"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $CP/api/v1/cleaning-sql -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d "$SQLB"); [[ $code == 403 ]] && ok "a pull request can't send cleaning SQL" || bad "cleaning SQL from a PR ($code)"
r=$(curl -s -X POST $CP/api/v1/cleaning-sql -H "Authorization: Bearer $T3" -H 'Content-Type: application/json' -d "$SQLB")
[[ $(jq -r '.waiting[0]' <<<"$r") == web:DATABASE_URL && $($P -c "SELECT approved_hash IS NULL AND pending_hash IS NOT NULL FROM repo_sql WHERE project_id='$PID'") == t ]] \
  && ok "cleaning SQL from main waits for approval" || bad "cleaning SQL from main: $r"
JF=$($P -c "INSERT INTO jobs (project_id, server_id, action, env, tag, status, claimed_at) VALUES ('$PID','$SID','deploy','pr-9','sha-x','running',now()) RETURNING id" | head -1)
curl -s -o /dev/null -X POST $CP/api/v1/agent/jobs/$JF -H "Authorization: Bearer $(cat agent.key)" -H 'Content-Type: application/json' -d '{"status":"failed","output":"unhealthy","app_logs":"── web (Exited 1)\nboom"}'
[[ $($P -c "SELECT app_logs IS NOT NULL AND app_logs_until > now() FROM jobs WHERE id='$JF'") == t ]] && ok "a failed deploy keeps the app's output" || bad "failure logs"
echo "passed=$pass failed=$fail"; exit $fail
