#!/usr/bin/env bash
# Deploy or update one environment of one app.
#
#   infra deploy --manifest <repo>/.infradeploy --env <env> --tag <tag> [--branch <b>] [--commit <sha>] [--no-pull]
#   infra redeploy <app> <env> [--tag <tag>]
#   infra rollback <app> <env> [--to <tag>]      previous version, or any of the last 5 (see TAG_HISTORY in meta.env)
#
# <env> is prod | staging | develop | pr-<number> | any short name.
# Each service in infra.yml gets its own host:
#   service 'web' or 'app' -> <app>[-<env>].<DOMAIN>
#   any other name         -> <svcname>-<app>[-<env>].<DOMAIN>
# shellcheck disable=SC2034  # read by lib/common.sh
SCRIPT_NAME=deploy
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
source "$INFRA_ROOT/scripts/lib/db.sh"

APP="" ENV_NAME="" TAG="" MANIFEST_DIR="" BRANCH="" COMMIT="" PULL=1 REDEPLOY=0 ROLLBACK=0 TO_TAG=""
while (( $# )); do
  case $1 in
    --app)      APP=${2:?}; shift 2 ;;
    --env)      ENV_NAME=${2:?}; shift 2 ;;
    --tag)      TAG=${2:?}; shift 2 ;;
    --manifest) MANIFEST_DIR=${2:?}; shift 2 ;;
    --branch)   BRANCH=${2-}; shift 2 ;;
    --commit)   COMMIT=${2-}; shift 2 ;;
    --no-pull)  PULL=0; shift ;;
    --redeploy) REDEPLOY=1; shift ;;
    --rollback) REDEPLOY=1; ROLLBACK=1; shift ;;
    --to)       TO_TAG=${2:?--to needs a tag}; shift 2 ;;
    -h|--help)  usage ;;
    *) die "unknown argument: $1" ;;
  esac
done

load_infra_env
enable_file_log
[[ -n $ENV_NAME ]] || die "--env is required"
validate_name env "$ENV_NAME"

# ----------------------------------------------------------------------------- inputs

if (( REDEPLOY )); then
  [[ -n $APP ]] || die "redeploy/rollback need --app"
  validate_name app "$APP"
  META="$(stack_dir "$APP" "$ENV_NAME")/meta.env"
  if [[ -f $(stack_dir "$APP" "$ENV_NAME")/status.env && $ROLLBACK -eq 0 ]]; then
    META="$(stack_dir "$APP" "$ENV_NAME")/status.env"
  fi
  [[ -f $META ]] || die "no existing deployment $APP/$ENV_NAME"
  if (( ROLLBACK )); then
    TAG=$(meta_get "$META" PREV_TAG)
    if [[ -n $TO_TAG ]]; then
      [[ " $TAG $(meta_get "$META" TAG_HISTORY) " == *" $TO_TAG "* ]] \
        || die "$TO_TAG is not one of the recent versions of $APP/$ENV_NAME ($TAG $(meta_get "$META" TAG_HISTORY))"
      TAG=$TO_TAG
    fi
    [[ -n $TAG ]] || die "no previous tag recorded for $APP/$ENV_NAME"
    log "rolling back $APP/$ENV_NAME to $TAG"
  fi
  TAG=${TAG:-$(meta_get "$META" TAG)}
  BRANCH=${BRANCH:-$(meta_get "$META" BRANCH)}
  COMMIT=${COMMIT:-$(meta_get "$META" COMMIT)}
  MANIFEST_DIR="$(stack_dir "$APP" "$ENV_NAME")/deploy"
fi

[[ -n $TAG ]]          || die "--tag is required"
[[ -n $MANIFEST_DIR ]] || die "--manifest is required"
[[ -f $MANIFEST_DIR/infra.yml ]] || die "infra.yml not found: $MANIFEST_DIR/infra.yml"
MANIFEST_DIR=$(cd "$MANIFEST_DIR" && pwd)
BRANCH=${BRANCH//\'/_}

# Parse infra.yml via Python (untrusted repo input — never sourced directly)
PARSED=$(python3 "$INFRA_ROOT/scripts/parse-manifest.py" "$MANIFEST_DIR/infra.yml") \
  || die "infra.yml is invalid (see errors above)"
eval "$PARSED"

: "${APP_NAME:?APP_NAME missing from infra.yml}"
validate_name app "$APP_NAME"
[[ -z $APP || $APP == "$APP_NAME" ]] \
  || die "--app '$APP' does not match name '$APP_NAME' in infra.yml"
APP=$APP_NAME
case $APP in console|traefik|logs|status|hooks|grafana|www|api|auth|sso)
  die "name '$APP' is reserved by the platform" ;; esac

read -r -a SERVICES <<< "$SERVICES"
(( ${#SERVICES[@]} > 0 )) || die "infra.yml has no services"

STACK=$(stack_name "$APP" "$ENV_NAME")
STACK_DIR=$(stack_dir "$APP" "$ENV_NAME")
STACK_NETWORK=$(stack_network "$APP" "$ENV_NAME")
CLASS=$(env_class "$ENV_NAME")
CLASS_VAR=${CLASS^^}; CLASS_VAR=${CLASS_VAR//-/_}
PREVIEW=false
if is_preview "$ENV_NAME"; then PREVIEW=true; fi

# How a new version replaces the running one (environments.<class>.strategy, default: rolling for prod and staging):
#   rolling   new containers start NEXT TO the old ones; Traefik routes to them once healthy; they are watched for a short
#             canary window; only then are the old ones retired. Any failure removes the new ones: the old never stopped.
#   recreate  stop and replace in place (previews, develop). Cheaper, with a short gap.
STRATEGY=recreate
case $CLASS in prod|staging) STRATEGY=rolling ;; esac
strategy_var="ENV_${CLASS_VAR}_STRATEGY"; STRATEGY=${!strategy_var:-$STRATEGY}
[[ $STRATEGY == rolling || $STRATEGY == recreate ]] || die "environments.$CLASS.strategy must be 'rolling' or 'recreate' (got '$STRATEGY')"
canary_var="ENV_${CLASS_VAR}_CANARY_SECONDS"; CANARY_SECONDS=${!canary_var:-60}
[[ $CANARY_SECONDS =~ ^[0-9]{1,4}$ ]] || die "environments.$CLASS.canary_seconds must be a number of seconds (got '$CANARY_SECONDS')"
errpct_var="ENV_${CLASS_VAR}_ROLLBACK_ERROR_PERCENT"; ROLLBACK_ERROR_PERCENT=${!errpct_var:-5}
[[ $ROLLBACK_ERROR_PERCENT =~ ^[0-9]{1,2}$ ]] || die "environments.$CLASS.rollback_error_percent must be 0-99 (got '$ROLLBACK_ERROR_PERCENT')"

acquire_lock "$STACK"

if [[ ! -f $STACK_DIR/meta.env ]]; then
  foreign=$(foreign_in_project "$STACK")
  [[ -z $foreign ]] || die "compose project '$STACK' already has containers we did not create ($foreign)"
fi

if [[ $PREVIEW == true && ! -f $STACK_DIR/meta.env ]]; then
  n=$(count_previews)
  (( n < MAX_PREVIEWS )) || die "preview limit reached ($n/$MAX_PREVIEWS)"
  if [[ -n ${MAX_PREVIEWS_PER_APP:-} ]]; then
    app_n=0   # an app's first preview: its folder doesn't exist yet (find would fail the pipeline)
    if [[ -d $DEPLOY_ROOT/$APP ]]; then
      app_n=$(find "$DEPLOY_ROOT/$APP" -mindepth 1 -maxdepth 1 -type d -name 'pr-*' | wc -l)
    fi
    (( app_n < MAX_PREVIEWS_PER_APP )) \
      || die "per-app preview limit reached ($app_n/$MAX_PREVIEWS_PER_APP)"
  fi
fi

PREV_TAG=""
if [[ -f $STACK_DIR/meta.env ]]; then
  old_tag=$(meta_get "$STACK_DIR/meta.env" TAG)
  if [[ $old_tag == "$TAG" ]]; then PREV_TAG=$(meta_get "$STACK_DIR/meta.env" PREV_TAG)
  else PREV_TAG=$old_tag; fi
fi
# The last few versions this environment ran (newest first, without the current one): what `rollback --to` accepts.
TAG_HISTORY=""
if [[ -f $STACK_DIR/meta.env ]]; then
  TAG_HISTORY=$(meta_get "$STACK_DIR/meta.env" TAG_HISTORY)
  [[ $(meta_get "$STACK_DIR/meta.env" TAG) == "$TAG" ]] || TAG_HISTORY="$(meta_get "$STACK_DIR/meta.env" TAG) $TAG_HISTORY"
fi
TAG_HISTORY=$(tr ' ' '\n' <<<"$TAG_HISTORY" | awk -v cur="$TAG" 'NF && $0 != cur && !seen[$0]++' | head -5 | tr '\n' ' ')
TAG_HISTORY=${TAG_HISTORY% }

log "deploying $STACK  services=${SERVICES[*]}  tag=$TAG  branch=${BRANCH:-n/a}"

mkdir -p "$STACK_DIR/runtime"
if (( ! REDEPLOY )); then
  rm -rf "$STACK_DIR/deploy.new"
  cp -R "$MANIFEST_DIR" "$STACK_DIR/deploy.new"
  rm -rf "$STACK_DIR/deploy"
  mv "$STACK_DIR/deploy.new" "$STACK_DIR/deploy"
fi
DEPLOY_DIR="$STACK_DIR/deploy"

# ----------------------------------------------------------------------------- per service

# Project links (console → Access → Project links) that involve this project, as set by an administrator
LINKS=$(python3 "$INFRA_ROOT/scripts/project-links.py" "$STATE_DIR/console-access.sqlite3" "$APP" 2>/dev/null || true)

declare -A SVC_HOST SVC_IMAGE SVC_PORT SVC_MEM SVC_CPUS SVC_MW SVC_SSO SVC_PUBLIC SVC_REPLICAS
stack_mem_kib=0
stack_cpus=0

# who may open this app's previews, as chosen in the dashboard (empty: the server's PREVIEW_AUTH_MODE)
PREVIEW_ACCESS=$(app_preview_access "$APP")
PREVIEW_LOCKED=$(app_preview_locked "$APP")
for svc in "${SERVICES[@]}"; do
  S=${svc^^}; S=${S//-/_}

  # host
  host_var="${S}_HOST_${CLASS_VAR}"
  if [[ -n ${!host_var:-} ]]; then
    host=${!host_var}
  else
    base=$APP
    [[ $ENV_NAME == prod ]] || base="$APP-$ENV_NAME"
    if [[ $svc == web || $svc == app ]]; then
      host="$base.$DOMAIN"
    else
      host="$svc-$base.$DOMAIN"
    fi
  fi
  SVC_HOST[$svc]=$host

  # image: <image>:<tag> (replace {tag} placeholder if present)
  img_var="${S}_IMAGE"
  raw_image=${!img_var:-}
  [[ -n $raw_image ]] || die "service '$svc': image is required"
  SVC_IMAGE[$svc]=${raw_image//\{tag\}/$TAG}
  # append tag if no tag/digest already present
  if [[ ${SVC_IMAGE[$svc]} != *:* && ${SVC_IMAGE[$svc]} != *@* ]]; then
    SVC_IMAGE[$svc]="${SVC_IMAGE[$svc]}:$TAG"
  fi

  # port
  port_var="${S}_PORT"
  SVC_PORT[$svc]=${!port_var:-80}

  # replicas: environments.<class>.replicas, or environments.<class>.<service>.replicas. Several copies behind Traefik keep
  # the service up while one restarts or is being replaced.
  rep_var="ENV_${CLASS_VAR}_${S}_REPLICAS"; rep=${!rep_var:-}
  if [[ -z $rep ]]; then rep_var="ENV_${CLASS_VAR}_REPLICAS"; rep=${!rep_var:-1}; fi
  [[ $rep =~ ^[1-4]$ ]] || die "service '$svc': replicas must be 1 to 4 (got '$rep')"
  SVC_REPLICAS[$svc]=$rep

  # resources
  resource_resolve "$APP" "$ENV_NAME" "$svc"
  SVC_MEM[$svc]=$RESOURCE_MEM
  SVC_CPUS[$svc]=$RESOURCE_CPUS
  resource_validate_value "${SVC_MEM[$svc]}" "${SVC_CPUS[$svc]}"
  svc_mem_kib=$(resource_mem_kib "${SVC_MEM[$svc]}")
  stack_mem_kib=$((stack_mem_kib + svc_mem_kib * SVC_REPLICAS[$svc]))
  stack_cpus=$(awk -v t="$stack_cpus" -v a="${SVC_CPUS[$svc]}" -v r="${SVC_REPLICAS[$svc]}" 'BEGIN{printf "%.3f",t+a*r}')

  # middlewares
  mw="secure-headers@file,compress@file"
  # rolling deploys: a request that lands on a container in the second it is being replaced is retried on another one
  [[ $STRATEGY == rolling ]] && mw+=",rollout-retry@file"
  # Access gate: previews default to ON, every other class to OFF. `environments.<class>.auth` and
  # `environments.<class>.<service>.auth` in infra.yml override it (so develop/staging/prod can opt in too).
  auth=false
  if [[ $PREVIEW == true ]]; then mw+=",preview-noindex@file"; auth=true; fi
  auth_var="ENV_${CLASS_VAR}_AUTH"
  if [[ -n ${!auth_var:-} ]]; then auth=${!auth_var}; fi
  svc_auth_var="ENV_${CLASS_VAR}_${S}_AUTH"
  if [[ -n ${!svc_auth_var:-} ]]; then auth=${!svc_auth_var}; fi
  if [[ $PREVIEW == true && $PREVIEW_LOCKED == true && $auth != true ]]; then
    log "service '$svc': infra.yml turns sign-in off for previews, but the project requires it (dashboard → Access): kept on"
    auth=true
  fi
  if [[ $PREVIEW_AUTH_ENABLED == true && $auth == true ]]; then
    if [[ $PREVIEW_ACCESS == members ]]; then
      mw+=",preview-gate@file,preview-gate-strip@file"        # members, guests, agent tokens (through the control plane)
    elif [[ ${PREVIEW_AUTH_MODE:-basic} == keycloak ]]; then
      mw+=",${STACK}-${svc}-sso@docker"; SVC_SSO[$svc]=1      # Keycloak login + role check (console /auth/preview)
    else
      mw+=",preview-auth@file"                                 # shared basic-auth password
    fi
  fi
  extra_var="${S}_EXTRA_MIDDLEWARES"
  if [[ -n ${!extra_var:-} ]]; then mw+=",${!extra_var}"; fi
  SVC_MW[$svc]=$mw
  # public: false → no reachable address of its own (served only through other services' `upstreams`)
  if grep -qx "HIDE|$svc" <<<"$LINKS"; then SVC_PUBLIC[$svc]=false; SVC_MW[$svc]="deny-all@file"; unset "SVC_SSO[$svc]"; fi
done
resource_validate_stack "$stack_mem_kib" "$stack_cpus"

# hostname ownership check
for svc in "${SERVICES[@]}"; do
  h=${SVC_HOST[$svc]}
  if [[ $h == *".$DOMAIN" ]]; then
    sub=${h%".$DOMAIN"}
    valid=false
    [[ $sub == "$APP" || $sub == "$APP-"* ]] && valid=true
    [[ $sub == "$svc-$APP" || $sub == "$svc-$APP-"* ]] && valid=true
    $valid || die "host $h is outside $APP's namespace"
  fi
  for f in "$DEPLOY_ROOT"/*/*/stack.env; do
    [[ $f == "$STACK_DIR/stack.env" ]] && continue
    grep -qF "_HOST='$h'" "$f" \
      && die "host $h already served by $(dirname "${f#"$DEPLOY_ROOT/"}")"
  done
done

URL="https://${SVC_HOST[${SERVICES[0]}]}$URL_PORT_SUFFIX"

# ----------------------------------------------------------------------------- project links
# An administrator can link a service of this project to a service of another project (console → Access → Project
# links): requests to <path> on THIS service's host are forwarded to that service over the platform network. The browser
# only ever talks to one host, so the access gate on this host covers the whole call (whoever may open the frontend can use
# its API — no access to the API project is needed) and the target can drop its own public address. Links live in the
# console's database, not in infra.yml, so a pull request cannot create one.
declare -A UP_LABELS
UP_META=""
up_i=0
while IFS='|' read -r usvc upath uproj utsvc uenv ustrip umode uexcl; do
  [[ -n $usvc ]] || continue
  [[ " ${SERVICES[*]} " == *" $usvc "* ]] || { warn "link for service '$usvc' ignored: this project has no such service"; continue; }
  # The target is the SAME environment name unless `env:` says otherwise, and never a different environment class:
  # a preview must not reach another project's develop/prod, nor develop reach prod. (It attaches by name, so the
  # other project may be deployed before or after this one.)
  tenv=${uenv:-$ENV_NAME}
  [[ $(env_class "$tenv") == "$CLASS" ]] \
    || die "service '$usvc' routes to $uproj/$tenv, but this is a $CLASS environment: upstreams stay inside the same environment class"
  if [[ -f $DEPLOY_ROOT/$uproj/$tenv/meta.env ]] \
     && ! grep -qw -- "$utsvc" <<<"$(meta_get "$DEPLOY_ROOT/$uproj/$tenv/meta.env" SERVICES)"; then
    die "upstream $uproj/$tenv has no service '$utsvc'"
  fi
  tstack=$(stack_name "$uproj" "$tenv")
  up_i=$((up_i + 1)); rname="${STACK}-${usvc}-up${up_i}"
  mw=${SVC_MW[$usvc]}
  if [[ $umode == fetch ]]; then
    # everything the page itself requests with fetch/XHR (browsers label those `Sec-Fetch-Dest: empty`; documents, scripts,
    # styles and images carry other values), except the prefixes the frontend serves itself. No knowledge of the app's
    # API paths is needed. Where the header is missing (very old browsers) nothing is rerouted: fails closed.
    rule="Host(\`${SVC_HOST[$usvc]}\`) && Header(\`Sec-Fetch-Dest\`, \`empty\`)"
    IFS=, read -ra exl <<<"$uexcl"
    for e in "${exl[@]}"; do [[ -n $e ]] && rule+=" && !PathPrefix(\`$e\`)"; done
    prio=500; ustrip=false
  else
    # exact path boundary: /api matches /api and /api/..., never /apix
    alt=""
    IFS=, read -ra pl <<<"$upath"
    for p in "${pl[@]}"; do b=${p%/}; alt+=" || Path(\`$b\`) || PathPrefix(\`$b/\`)"; done
    rule="Host(\`${SVC_HOST[$usvc]}\`) && (${alt# || })"
    prio=$((1000 + ${#upath}))
  fi
  labels="      - traefik.http.routers.${rname}.rule=${rule}
      - traefik.http.routers.${rname}.priority=${prio}
      - traefik.http.routers.${rname}.entrypoints=websecure
      - traefik.http.routers.${rname}.tls=${ROUTER_TLS:-true}
      - traefik.http.routers.${rname}.service=${tstack}-${utsvc}@docker"
  if [[ $ustrip == true ]]; then
    labels+=$'\n'"      - traefik.http.middlewares.${rname}-strip.stripprefix.prefixes=${upath}"
    mw+=",${rname}-strip@docker"
  fi
  labels+=$'\n'"      - traefik.http.routers.${rname}.middlewares=${mw}"
  UP_LABELS[$usvc]+="$labels"$'\n'
  UP_META+="${usvc}:${upath}=${uproj}/${tenv}/${utsvc} "
  [[ $umode == fetch ]] && log "upstream: every fetch/XHR of https://${SVC_HOST[$usvc]} (except ${uexcl:-nothing}) → ${uproj}/${tenv} ${utsvc}" \
    || log "upstream: https://${SVC_HOST[$usvc]} ${upath} → ${uproj}/${tenv} ${utsvc}"
done < <(grep -v '^HIDE|' <<<"$LINKS" || true)


# ----------------------------------------------------------------------------- databases
# Databases declared in infra.yml are normally NOT created here. They are created on demand
# (console button / `infra db create`). A database that has been created gets its role and
# password re-synced and its URL injected into the declaring service; the rest are reported.
# Exception: a database whose `auto_create:` lists this environment's class (never prod) is created
# on its first deploy — previews from the app's sanitised seed template — unless it was wiped on purpose.

USES_PG=false
ALL_DBS=()
PENDING_DBS=()
declare -A DB_NAMES  # svc -> space-separated "inject_as=url" and "<name>_POOL_SIZE=n" pairs

declared=$(declared_dbs "$DEPLOY_DIR" "$APP" "$ENV_NAME") || die "failed to read databases from infra.yml"
n_declared=$(grep -c . <<< "$declared" || true)
server_auto=$(app_auto_classes "$APP")
# Rows are read from fd 3, never from stdin: psql_admin runs `docker exec -i`, which reads stdin and would swallow the
# remaining rows (an app with two declared databases only ever got its first one).
while IFS='|' read -r -u 3 id svc inject_as db_name fixed_pw auto_classes; do
  [[ -n $id ]] || continue
  if ! db_is_created "$STACK_DIR" "$db_name" && db_auto_wanted "$auto_classes,$server_auto" "$CLASS" \
     && [[ ! -e $STACK_DIR/.db_wiped_$db_name ]]; then
    if pg_running; then
      log "auto_create: creating $id for $CLASS"
      db_provision_declared "$STACK_DIR" "$APP" "$ENV_NAME" "$id" "$db_name" "$fixed_pw" "$n_declared"
    else
      warn "auto_create: postgres is not running, $id stays pending"
    fi
  fi
  if ! db_is_created "$STACK_DIR" "$db_name"; then
    PENDING_DBS+=("$id")
    continue
  fi
  if pg_running; then
    db_ensure "$db_name" "$db_name" "$(<"$STACK_DIR/.db_password_$db_name")" "" "$CLASS"
    USES_PG=true
  fi
  DB_NAMES[$svc]+="${inject_as}=$(db_url_for "$STACK_DIR" "$db_name") ${inject_as%_URL}_POOL_SIZE=$(db_pool_size "$CLASS") "
  ALL_DBS+=("$db_name")
done 3<<< "$declared"
if (( ${#PENDING_DBS[@]} )); then
  log "databases declared but not created yet: ${PENDING_DBS[*]} (create them in the console → Database)"
fi

# ----------------------------------------------------------------------------- runtime env files

for svc in "${SERVICES[@]}"; do
  S=${svc^^}; S=${S//-/_}
  out="$STACK_DIR/runtime/$svc.env"
  (
    umask 077
    {
      echo "# Generated by 'infra deploy' — do not edit."
      echo "APP_NAME=$APP"
      echo "APP_ENV=$ENV_NAME"
      echo "ENV_CLASS=$CLASS"
      echo "IS_PREVIEW=$PREVIEW"
      echo "PORT=${SVC_PORT[$svc]}"
      echo "PUBLIC_URL=https://${SVC_HOST[$svc]}$URL_PORT_SUFFIX"
      echo "INFRA_DOMAIN=$DOMAIN"
      echo "IMAGE_TAG=$TAG"
      echo "GIT_BRANCH=$BRANCH"
      echo "GIT_COMMIT=$COMMIT"

      mapfile -t var_files < <(runtime_var_files "$DEPLOY_DIR" "$APP" "$ENV_NAME" "$svc")

      # inject DB URLs declared in infra.yml — unless a variable sets the same key (e.g. after `infra db move`
      # to Neon), which then wins outright instead of relying on duplicate-key order in the env file
      if [[ -n ${DB_NAMES[$svc]:-} ]]; then
        echo "# --- injected databases"
        for pair in ${DB_NAMES[$svc]}; do
          if grep -qs "^${pair%%=*}=" "${var_files[@]}"; then echo "# ${pair%%=*}: set by a variable, not injected"; continue; fi
          echo "$pair"
        done
      fi

      # inject per-env-class static vars from infra.yml environments block
      cls_prefix="ENV_${CLASS_VAR}_${S}_"
      for var in $(compgen -v "$cls_prefix" || true); do
        key=${var#"$cls_prefix"}
        [[ $key == AUTH ]] && continue   # platform setting, not an app variable
        echo "$key=${!var}"
      done

      cat_existing "${var_files[@]}"
    } > "$out.tmp"
  )
  mv "$out.tmp" "$out"
done

# A preview runs code from a pull request. It must never be handed a connection to a prod database.
if [[ $CLASS == preview ]]; then
  leak=$(preview_prod_db_refs "$STACK_DIR"/runtime/*.env) || true
  [[ -z $leak ]] || die "refusing to deploy a preview with a variable that points at a prod database ($leak). Previews \
get preview databases (auto_create) or a seed copy (infra db seed / infra db template). Set ALLOW_PREVIEW_PROD_DB=true in \
the inventory only if you really mean it."
fi

# ----------------------------------------------------------------------------- required variables

missing_all=()
for svc in "${SERVICES[@]}"; do
  S=${svc^^}; S=${S//-/_}
  req_var="${S}_REQUIRED_ENV"
  for key in ${!req_var:-}; do
    if ! grep -qE "^${key}=.+" "$STACK_DIR/runtime/$svc.env"; then
      missing_all+=("$svc:$key")
    fi
  done
done
if (( ${#missing_all[@]} )); then
  tmp="$STACK_DIR/status.env.tmp"; : > "$tmp"
  write_kv "$tmp" STATUS blocked
  write_kv "$tmp" MISSING "${missing_all[*]}"
  write_kv "$tmp" APP "$APP"
  write_kv "$tmp" ENV_NAME "$ENV_NAME"
  write_kv "$tmp" TAG "$TAG"
  write_kv "$tmp" BRANCH "$BRANCH"
  write_kv "$tmp" COMMIT "$COMMIT"
  write_kv "$tmp" BLOCKED_AT "$(date +%s)"
  mv "$tmp" "$STACK_DIR/status.env"
  alert "deploy BLOCKED for $STACK: missing ${missing_all[*]}"
  scopes="'$ENV_NAME'"
  [[ $ENV_NAME != "$CLASS" ]] && scopes+=" or '$CLASS' (all previews)"
  for m in "${missing_all[@]}"; do
    for p in "${PENDING_DBS[@]}"; do
      [[ $m == "$p" ]] && warn "$m is a database that has not been created — create it in the console → Database, then redeploy"
    done
  done
  die "missing required variables: ${missing_all[*]}
       Add them in the console → Variables → $APP, scope $scopes"
fi
rm -f "$STACK_DIR/status.env"

# ----------------------------------------------------------------------------- generate compose

# Generate one compose file per service from the generic template
mkdir -p "$STACK_DIR/generated"
: > "$STACK_DIR/compose-files"

for svc in "${SERVICES[@]}"; do
  S=${svc^^}; S=${S//-/_}
  out="$STACK_DIR/generated/$svc.yml"
  sso_labels=""
  if [[ -n ${SVC_SSO[$svc]:-} ]]; then
    sso_labels="      - traefik.http.middlewares.${STACK}-${svc}-sso.forwardauth.address=http://console:8000/auth/preview?app=${APP}&env=${ENV_NAME}
      - traefik.http.middlewares.${STACK}-${svc}-sso.forwardauth.trustForwardHeader=true"
  fi
  cat > "$out" << COMPOSEYML
services:
  ${svc}:
    image: ${SVC_IMAGE[$svc]}
    restart: unless-stopped
    init: true
    deploy:
      replicas: ${SVC_REPLICAS[$svc]}
    env_file: [runtime/${svc}.env]
    extra_hosts: ["host.docker.internal:host-gateway"]
    networks: [default]
    mem_limit: ${SVC_MEM[$svc]}
    cpus: ${SVC_CPUS[$svc]}
    pids_limit: 512
    security_opt: ["no-new-privileges:true"]
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    labels:
      - infra.managed=true
      - infra.app=${APP}
      - infra.env=${ENV_NAME}
      - traefik.enable=true
      - traefik.docker.network=${STACK_NETWORK}
      - traefik.http.routers.${STACK}-${svc}.rule=Host(\`${SVC_HOST[$svc]}\`)
      - traefik.http.routers.${STACK}-${svc}.entrypoints=websecure
      - traefik.http.routers.${STACK}-${svc}.tls=${ROUTER_TLS:-true}
      - traefik.http.routers.${STACK}-${svc}.middlewares=${SVC_MW[$svc]}
      - traefik.http.routers.${STACK}-${svc}.service=${STACK}-${svc}
      - traefik.http.services.${STACK}-${svc}.loadbalancer.server.port=${SVC_PORT[$svc]}
${sso_labels}
${UP_LABELS[$svc]:-}
networks:
  default:
    name: ${STACK_NETWORK}
    external: true
COMPOSEYML
  echo "stack:generated/$svc.yml" >> "$STACK_DIR/compose-files"
done

# ----------------------------------------------------------------------------- stack.env

tmp="$STACK_DIR/stack.env.tmp"; : > "$tmp"
write_kv "$tmp" STACK "$STACK"
write_kv "$tmp" APP "$APP"
write_kv "$tmp" ENV_NAME "$ENV_NAME"
write_kv "$tmp" TAG "$TAG"
write_kv "$tmp" DOMAIN "$DOMAIN"
write_kv "$tmp" ROUTER_TLS "$ROUTER_TLS"
write_kv "$tmp" STACK_NETWORK "$STACK_NETWORK"
mv "$tmp" "$STACK_DIR/stack.env"

load_stack "$APP" "$ENV_NAME"
"${COMPOSE[@]}" config --quiet || die "invalid compose configuration"

# stamp managed label
{
  echo "services:"
  "${COMPOSE[@]}" config --services | while read -r s; do
    printf '  %s:\n    labels:\n      infra.managed: "true"\n' "$s"
  done
} > "$STACK_DIR/managed.yml"
echo "stack:managed.yml" >> "$STACK_DIR/compose-files"
load_stack "$APP" "$ENV_NAME"

# ----------------------------------------------------------------------------- network + pull

if [[ $USES_PG == true ]] || grep -qs "@${PG_CONTAINER}[:/]" "$STACK_DIR"/runtime/*.env; then
  USES_PG=true
fi
ensure_stack_network "$STACK_NETWORK" "$APP" "$ENV_NAME" "$USES_PG"

registry_login
load_stack "$APP" "$ENV_NAME"
if (( PULL )); then
  mapfile -t stack_images < <("${COMPOSE[@]}" config --images)
  record_owned_images "${stack_images[@]}"
  if ! "${COMPOSE[@]}" pull --quiet 2>/dev/null; then
    warn "pull failed — continuing with images already on this host"
  fi
fi

# ----------------------------------------------------------------------------- migrations

if [[ -n ${MIGRATE_CMD:-} ]]; then
  msvc=${MIGRATE_SERVICE:-${SERVICES[-1]}}
  murl=$(awk -F= -v pg="$PG_CONTAINER" '
    $1~/^[A-Za-z_][A-Za-z0-9_]*$/ && $2~/^postgres(ql)?:\/\// && index($0,"@"pg) {
      sub(/^[^=]*=/,""); print; exit
    }' "$STACK_DIR/runtime/$msvc.env")
  if [[ -z $murl ]]; then
    log "migrations skipped: no postgres URL in '$msvc' yet"
    MIGRATE_CMD=""
  fi
fi
if [[ -n ${MIGRATE_CMD:-} ]]; then
  svc=${MIGRATE_SERVICE:-${SERVICES[-1]}}
  if [[ $ENV_NAME != prod && -n ${BACKUP_DIR:-} ]]; then
    snap_dir="$BACKUP_DIR/pre-migrate"; mkdir -p "$snap_dir"; chmod 700 "$snap_dir"
    # One snapshot per database this environment created (names are <app>_<env>_<service>_<var>).
    for db_name in "${ALL_DBS[@]}"; do
      snap="$snap_dir/$STACK-$TAG-$db_name.dump"
      if docker exec "$PG_CONTAINER" pg_dump -U postgres -Fc "$db_name" > "$snap" 2>/dev/null; then
        log "pre-migration snapshot: $snap"
      else
        warn "pre-migration snapshot of $db_name failed — continuing"
        rm -f "$snap"
      fi
    done
    find "$snap_dir" -name "$STACK-*.dump" -mtime +3 -delete 2>/dev/null || true
  fi
  log "running migrations: $MIGRATE_CMD"
  if ! "${COMPOSE[@]}" run --rm --no-deps -T --label traefik.enable=false \
       "$svc" sh -c "$MIGRATE_CMD"; then
    alert "migrations FAILED for $STACK ($TAG)"
    die "migrations failed"
  fi
fi

# ----------------------------------------------------------------------------- roll out

plain_up() {
  if ! "${COMPOSE[@]}" up -d --remove-orphans --wait \
       --wait-timeout "${DEPLOY_WAIT_TIMEOUT:-180}"; then
    "${COMPOSE[@]}" ps -a || true
    "${COMPOSE[@]}" logs --no-color --tail 100 || true
    alert "deploy FAILED for $STACK ($TAG)"   # the old version keeps serving, so not urgent
    die "containers did not become healthy within ${DEPLOY_WAIT_TIMEOUT:-180}s"
  fi
}

project_ids() { docker ps -aq --filter "label=com.docker.compose.project=$STACK" --filter "label=com.docker.compose.service=$1"; }

# "<requests> <5xx>" Traefik has counted for a service since it started; fails when the metrics endpoint is unavailable.
traefik_counts() {
  local out
  out=$(docker exec infra-traefik wget -qO- http://127.0.0.1:8082/metrics 2>/dev/null) || return 1
  awk -v s="service=\"$STACK-$1@docker\"" '
    /^traefik_service_requests_total\{/ && index($0, s) { t += $NF; if ($0 ~ /code="5[0-9][0-9]"/) e += $NF }
    END { printf "%d %d\n", t, e }' <<<"$out"
}

# One request through Traefik, so the canary has traffic to judge even when nobody is using the site yet.
probe() {
  local scheme=https
  [[ $ROUTER_TLS == true ]] || scheme=http
  docker exec infra-traefik wget -q -O /dev/null -T 5 --no-check-certificate \
    --header "Host: $1" "$scheme://127.0.0.1:443$2" >/dev/null 2>&1 || true
}

# Stop and remove containers ONE AT A TIME with a pause between them. Traefik needs about 2 s to notice a container is gone and
# keeps sending it requests until then; staggering means at most one server is stale at any moment, so the retry middleware
# finds a live one. (All at once, half the servers are stale and a few requests are lost.)
retire_containers() { # <grace seconds> <id>...
  local grace=$1 id; shift
  local -a pids=()
  for id in "$@"; do
    ( docker stop -t "$grace" "$id" >/dev/null 2>&1; docker rm -f "$id" >/dev/null 2>&1 ) &
    pids+=($!)
    sleep "${RETIRE_GAP_SECONDS:-3}"
  done
  (( ${#pids[@]} == 0 )) || wait "${pids[@]}" || true
}

CHANGED=()
declare -A OLD_IDS
# Remove only what this deploy added; the previous version has been serving the whole time.
abort_rollout() { # reason
  local svc id
  local -a added=()
  for svc in "${CHANGED[@]}"; do
    for id in $(project_ids "$svc"); do
      [[ " ${OLD_IDS[$svc]} " == *" $id "* ]] || added+=("$id")
    done
  done
  (( ${#added[@]} == 0 )) || retire_containers 5 "${added[@]}"
  "${COMPOSE[@]}" ps -a || true
  alert "deploy of $STACK ($TAG) was ROLLED BACK automatically: $1. The previous version never stopped serving."
  die "rolled back: $1 (the previous version is still running)"
}

roll_out() {
  local svc id new_hash stale old_n counts t e end hp_var S have_metrics=true
  local -a scale=()
  local -A base_t base_e
  for svc in "${SERVICES[@]}"; do
    # a stopped container of an older version must not be started again by the scale-out below
    for id in $(project_ids "$svc"); do
      [[ $(docker inspect -f '{{.State.Running}}' "$id" 2>/dev/null) == true ]] || docker rm -f "$id" >/dev/null 2>&1 || true
    done
    OLD_IDS[$svc]=$(project_ids "$svc" | tr '\n' ' ')
    [[ -n ${OLD_IDS[$svc]// } ]] || continue
    new_hash=$("${COMPOSE[@]}" config --hash "$svc" 2>/dev/null | awk '{print $2}')
    stale=false
    for id in ${OLD_IDS[$svc]}; do
      [[ -n $new_hash && $(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$id" 2>/dev/null) == "$new_hash" ]] || stale=true
    done
    if [[ $stale == true ]]; then
      old_n=$(wc -w <<<"${OLD_IDS[$svc]}")
      CHANGED+=("$svc")
      scale+=(--scale "$svc=$((old_n + SVC_REPLICAS[$svc]))")
    fi
  done
  if (( ${#CHANGED[@]} == 0 )); then plain_up; return; fi

  log "rolling out ${CHANGED[*]}: the new version starts next to the running one"
  local started=$SECONDS
  if ! "${COMPOSE[@]}" up -d --no-recreate --remove-orphans --wait \
       --wait-timeout "${DEPLOY_WAIT_TIMEOUT:-180}" "${scale[@]}"; then
    for svc in "${CHANGED[@]}"; do
      for id in $(project_ids "$svc"); do
        [[ " ${OLD_IDS[$svc]} " == *" $id "* ]] || docker logs --tail 40 "$id" 2>&1 | sed "s/^/  [new $svc] /"
      done
    done
    abort_rollout "the new version did not become healthy (gave up after $((SECONDS - started))s; limit ${DEPLOY_WAIT_TIMEOUT:-180}s)"
  fi

  if (( CANARY_SECONDS > 0 )); then
    for svc in "${CHANGED[@]}"; do
      if counts=$(traefik_counts "$svc"); then read -r "base_t[$svc]" "base_e[$svc]" <<<"$counts"; else have_metrics=false; fi
    done
    [[ $have_metrics == true ]] || warn "Traefik metrics are unavailable: the canary watches health only"
    log "canary: watching the new version for ${CANARY_SECONDS}s (rolls back at ${ROLLBACK_ERROR_PERCENT}% server errors)"
    end=$((SECONDS + CANARY_SECONDS))
    while (( SECONDS < end )); do
      for svc in "${CHANGED[@]}"; do
        S=${svc^^}; S=${S//-/_}; hp_var="${S}_HEALTH_PATH"
        [[ ${SVC_PUBLIC[$svc]:-true} == false ]] || probe "${SVC_HOST[$svc]}" "${!hp_var:-/}"
      done
      sleep 3
      [[ $have_metrics == true ]] || continue
      for svc in "${CHANGED[@]}"; do
        counts=$(traefik_counts "$svc") || continue
        read -r t e <<<"$counts"
        t=$((t - base_t[$svc])); e=$((e - base_e[$svc]))
        if (( e >= 3 && e * 100 >= t * ROLLBACK_ERROR_PERCENT )); then
          abort_rollout "$e of $t requests to $svc failed with a server error"
        fi
      done
    done
  fi

  log "canary passed: retiring the previous version"
  local -a retiring=()
  for svc in "${CHANGED[@]}"; do for id in ${OLD_IDS[$svc]}; do retiring+=("$id"); done; done
  retire_containers 30 "${retiring[@]}"
  plain_up        # settle the replica count and check everything is healthy
}

if [[ $STRATEGY == rolling ]]; then roll_out; else plain_up; fi

# Waits until Traefik routes the host (anything but a 404 counts). Readiness itself is gated by the
# image's own HEALTHCHECK through `up --wait`; the platform never injects one (images may lack wget/curl).
wait_routed() {
  local host=$1 path=${2:-/} scheme=https i out
  [[ $ROUTER_TLS == true ]] || scheme=http
  for _ in $(seq 1 30); do
    if out=$(docker exec infra-traefik wget -q -O /dev/null --no-check-certificate \
               --header "Host: $host" "$scheme://127.0.0.1:443$path" 2>&1); then return 0; fi
    [[ $out == *" 404"* ]] || return 0
    sleep 1
  done
  warn "Traefik still 404 for $host after 30s"
}
for svc in "${SERVICES[@]}"; do
  S=${svc^^}; S=${S//-/_}; hp_var="${S}_HEALTH_PATH"
  [[ ${SVC_PUBLIC[$svc]:-true} == false ]] || wait_routed "${SVC_HOST[$svc]}" "${!hp_var:-/}"
done

# ----------------------------------------------------------------------------- record

tmp="$STACK_DIR/meta.env.tmp"; : > "$tmp"
write_kv "$tmp" APP "$APP"
write_kv "$tmp" ENV_NAME "$ENV_NAME"
write_kv "$tmp" CLASS "$CLASS"
write_kv "$tmp" TAG "$TAG"
write_kv "$tmp" PREV_TAG "$PREV_TAG"
write_kv "$tmp" TAG_HISTORY "$TAG_HISTORY"
write_kv "$tmp" STRATEGY "$STRATEGY"
write_kv "$tmp" BRANCH "$BRANCH"
write_kv "$tmp" COMMIT "$COMMIT"
write_kv "$tmp" URL "$URL"
urls=""; for svc in "${SERVICES[@]}"; do [[ ${SVC_PUBLIC[$svc]:-true} == false ]] || urls+="$svc=https://${SVC_HOST[$svc]}$URL_PORT_SUFFIX "; done
write_kv "$tmp" URLS "${urls% }"
write_kv "$tmp" UPSTREAMS "${UP_META% }"
write_kv "$tmp" SERVICES "${SERVICES[*]}"
write_kv "$tmp" STACK_NETWORK "$STACK_NETWORK"
write_kv "$tmp" USES_PG "$USES_PG"
write_kv "$tmp" DB_LIST "${ALL_DBS[*]:-}"
write_kv "$tmp" DB_PENDING "${PENDING_DBS[*]:-}"
write_kv "$tmp" REPO "${GITHUB_REPOSITORY:-$(meta_get "$STACK_DIR/meta.env" REPO 2>/dev/null || true)}"
write_kv "$tmp" DEPLOYED_AT "$(date +%s)"
write_kv "$tmp" DEPLOYED_BY "${GITHUB_ACTOR:-${SUDO_USER:-${USER:-unknown}}}"
mv "$tmp" "$STACK_DIR/meta.env"

log "OK  $STACK is live at $URL"
[[ -z ${GITHUB_OUTPUT:-} ]] || echo "url=$URL" >> "$GITHUB_OUTPUT"

# ----------------------------------------------------------------------------- post-deploy check
# `check:` in infra.yml: a one-off container of one service, on this environment's private network, runs a command
# against the live services (e.g. an end-to-end suite). It reaches them directly (INFRA_CHECK_URL_<SERVICE>), not
# through the login gate. The result is reported, never rolled back: the deploy itself already succeeded.
if [[ -n ${CHECK_CMD:-} && ,${CHECK_ON:-preview}, == *,"$CLASS",* ]]; then
  csvc=${CHECK_SERVICE:-${SERVICES[0]}}
  cenv=(-e "INFRA_CHECK=1" -e "INFRA_PUBLIC_URL=$URL")
  for svc in "${SERVICES[@]}"; do
    S=${svc^^}; S=${S//-/_}
    cenv+=(-e "INFRA_CHECK_URL_${S}=http://${svc}:${SVC_PORT[$svc]}")
  done
  log "post-deploy check: running '$CHECK_CMD' in $csvc (timeout ${CHECK_TIMEOUT:-300}s)"
  if timeout "${CHECK_TIMEOUT:-300}" "${COMPOSE[@]}" run --rm --no-deps -T --label traefik.enable=false "${cenv[@]}" \
       "$csvc" sh -c "$CHECK_CMD"; then
    CHECK_STATUS=passed
  else
    CHECK_STATUS=failed
    alert_throttled "check-$STACK" "post-deploy check FAILED for $STACK ($TAG)"
  fi
  log "post-deploy check $CHECK_STATUS"
  write_kv "$STACK_DIR/meta.env" CHECK_STATUS "$CHECK_STATUS"
  [[ -z ${GITHUB_OUTPUT:-} ]] || echo "check=$CHECK_STATUS" >> "$GITHUB_OUTPUT"
fi
echo "$URL"
