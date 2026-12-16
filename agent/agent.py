#!/usr/bin/env python3
"""infra agent: runs on the customer's server, pulls deploy jobs from the control plane, runs them with the local
infra CLI, reports back. Only outbound HTTPS: the server opens no port for us. Standard library only.

Environment:
  INFRA_CONTROL_PLANE   https://deploy.example.com
  INFRA_ENROLL_TOKEN    one-time token from the dashboard (first start only)
  INFRA_AGENT_KEY_FILE  where the permanent key is kept (default /etc/infra/agent.key, mode 600)
  INFRA_CLI             the infra CLI (default /opt/infra/bin/infra)
  INFRA_STATE_DIR       scratch space for job bundles (default /var/lib/infra)
  INFRA_AGENT_ENC_KEY_FILE  this server's private key for secrets (default /etc/infra/agent-enc.pem, mode 600)

Secrets: on first start the agent makes an RSA-3072 key pair and publishes the public half. The dashboard encrypts
each secret in the browser to that key, so only this server can read it; the control plane stores ciphertext.
"""
import base64, io, json, os, re, shutil, subprocess, sys, tarfile, tempfile, threading, time, urllib.error, urllib.request

VERSION = "0.6.1"
CP = os.environ.get("INFRA_CONTROL_PLANE", "").rstrip("/")
KEY_FILE = os.environ.get("INFRA_AGENT_KEY_FILE", "/etc/infra/agent.key")
CLI = os.environ.get("INFRA_CLI", "/opt/infra/bin/infra")
STATE = os.environ.get("INFRA_STATE_DIR", "/var/lib/infra")
DEPLOY_ROOT = os.environ.get("DEPLOY_ROOT", "/srv/deployments")
ENC_KEY_FILE = os.environ.get("INFRA_AGENT_ENC_KEY_FILE", "/etc/infra/agent-enc.pem")
INFRA_ENV = os.environ.get("INFRA_ENV_FILE", "/etc/infra/infra.env")
MANAGED = "# Managed by the control plane (dashboard → project → Variables). Edits here are overwritten.\n"
SCOPE = re.compile(r"^(common|preview|develop|staging|prod|pr-[1-9][0-9]{0,6})(\.[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?)?$")
VAR_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
ANSI = re.compile(r"\x1b\[[0-9;]*m")
# Deploy output leaves this server, so credentials are blanked BEFORE it is sent: connection-string passwords and the
# values of *SECRET / *TOKEN / *PASSWORD / *KEY variables. The control plane never stores them.
URL_CREDS = re.compile(r"((?:postgres(?:ql)?|redis|amqp|mysql|mongodb(?:\+srv)?)://)[^@/\s]+@")
KV_SECRET = re.compile(r"([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|KEY|CREDENTIALS?)[A-Za-z0-9_]*[=:]\s*)\S+", re.I)


def redact(text):
    return KV_SECRET.sub(r"\1***", URL_CREDS.sub(r"\1***@", text))

# The same shape checks the server's own webhook makes (platform/console/console.py). The control plane checked them
# too; the agent does not trust it blindly, because the agent is what actually runs commands on this server.
NAME = re.compile(r"^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$")
TAG = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
BRANCH = re.compile(r"^[A-Za-z0-9._/-]{0,200}$")
COMMIT = re.compile(r"^[0-9a-fA-F]{0,64}$")
BUNDLE_MAX = 256 * 1024


def log(msg):
    print(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), msg, flush=True)


def call(method, path, body=None, key=None, timeout=60, extra_headers=None, want_headers=False):
    req = urllib.request.Request(CP + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Agent-Version": VERSION,
                                          **({"Authorization": f"Bearer {key}"} if key else {}), **(extra_headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        out = (r.status, (json.loads(raw) if raw else None))
        return (*out, r.headers) if want_headers else out


def poll_wait(headers):
    """Seconds to wait after an empty poll. A control plane that answers short polls says so with Retry-After; one that
    still holds the request (older control planes) sends none, and the agent asks again at once as before."""
    try:
        return min(max(int(headers.get("Retry-After", "0")), 0), 60)
    except (TypeError, ValueError):
        return 0


def agent_key():
    if os.path.isfile(KEY_FILE):
        return open(KEY_FILE).read().strip()
    token = os.environ.get("INFRA_ENROLL_TOKEN", "")
    if not token:
        sys.exit("no agent key yet: start the agent with INFRA_ENROLL_TOKEN from the dashboard")
    try:
        _, r = call("POST", "/api/v1/agent/enroll", {"token": token})
    except urllib.error.HTTPError as e:
        sys.exit(f"enrollment refused ({e.code}): the token is wrong, used or older than an hour; get a new one in the dashboard")
    os.makedirs(os.path.dirname(KEY_FILE), exist_ok=True)
    fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(r["key"] + "\n")
    log(f"enrolled as server {r['name']}; key saved to {KEY_FILE} (remove INFRA_ENROLL_TOKEN now)")
    return r["key"]


def extract_bundle(b64, job_id):
    raw = base64.b64decode(b64 or "", validate=True)
    if not raw or len(raw) > BUNDLE_MAX:
        raise ValueError("bundle missing or too large")
    d = os.path.join(STATE, "incoming", f"cp-{job_id}")
    os.makedirs(d, mode=0o700)
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as t:
        members = t.getmembers()
        if len(members) > 200 or sum(m.size for m in members) > 2 * 1024 * 1024:
            raise ValueError("bundle has too many or too large files")
        # Checked by hand rather than with extractall(filter="data"), which older Python 3.11 builds (Debian 12) lack.
        # Only plain files and directories, all inside d: no links, devices, absolute paths or '..'.
        root = os.path.realpath(d)
        for m in members:
            target = os.path.realpath(os.path.join(root, m.name))
            if not (m.isfile() or m.isdir()) or os.path.isabs(m.name) or ".." in m.name.split("/") \
                    or (target != root and not target.startswith(root + os.sep)):
                raise ValueError(f"bundle entry not allowed: {m.name!r}")
        for m in members:
            target = os.path.realpath(os.path.join(root, m.name))
            if m.isdir():
                os.makedirs(target, mode=0o700, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
            src = t.extractfile(m)
            with open(target, "wb") as out:
                shutil.copyfileobj(src, out)
            os.chmod(target, 0o600)
    if not os.path.isfile(os.path.join(d, "infra.yml")):
        raise ValueError("bundle has no infra.yml at its root")
    return d


def enc_key():
    """This server's private key for secrets: loaded, or made once and kept root-only."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    if os.path.isfile(ENC_KEY_FILE):
        with open(ENC_KEY_FILE, "rb") as f:
            return serialization.load_pem_private_key(f.read(), None)
    k = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    pem = k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    os.makedirs(os.path.dirname(ENC_KEY_FILE), exist_ok=True)
    tmp = ENC_KEY_FILE + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(pem)
    os.replace(tmp, ENC_KEY_FILE)
    log(f"made this server's encryption key ({ENC_KEY_FILE})")
    return k


def public_pem(priv):
    from cryptography.hazmat.primitives import serialization
    return priv.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()


def open_sealed(priv, sealed, aad):
    """v1.<RSA-OAEP-SHA256 wrapped AES key>.<12-byte IV>.<AES-256-GCM ciphertext+tag>, all base64. The AAD binds the
    value to one project, scope and name: a sealed value moved to another variable fails to open."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    v, wk, iv, ct = sealed.split(".")
    if v != "v1":
        raise ValueError("unknown format")
    aes = priv.decrypt(base64.b64decode(wk, validate=True),
                       padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    return AESGCM(aes).decrypt(base64.b64decode(iv, validate=True), base64.b64decode(ct, validate=True), aad.encode()).decode("utf-8")


def infra_setting(name, default):
    try:
        with open(INFRA_ENV) as f:
            for line in f:
                k, _, v = line.strip().partition("=")
                if k == name:
                    return v.strip().strip("'\"") or default
    except OSError:
        pass
    return default


def env_line(name, value):
    """One line for a Docker Compose env file. Single quotes keep the value literal ($ is not expanded)."""
    if any(c in value for c in "\n\r\0"):
        raise ValueError("line breaks are not allowed")
    if "'" not in value:
        return f"{name}='{value}'"
    if "$" in value:
        raise ValueError("a value can't contain both ' and $")
    return name + '="' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


REGISTRY_HOST = re.compile(r"^[a-z0-9.-]+(:[0-9]{1,5})?$")
REGISTRY_USER = re.compile(r"^[A-Za-z0-9._@+-]{1,128}$")


def write_registry(job, reg, priv, key_id, gid):
    """The project's private registry login, where `infra deploy` reads it ($STATE_DIR/registry/<app>.env, used by
    registry_login with a Docker config of its own). None removes it."""
    d = os.path.join(STATE_DIR, "registry")
    path = os.path.join(d, f"{job['app']}.env")
    if not reg:
        if os.path.exists(path):
            os.remove(path)
            return "registry login: removed"
        return "registry login: none"
    host, user = str(reg.get("host") or ""), str(reg.get("user") or "")
    if not (REGISTRY_HOST.match(host) and REGISTRY_USER.match(user)):
        raise ValueError("bad registry host or username")
    if reg.get("key_id") != key_id:
        raise ValueError("it was encrypted for an earlier key of this server: enter it again in the dashboard")
    token = open_sealed(priv, reg.get("sealed") or "", f"{job['project_id']}/registry/token")
    if not token or any(c in token for c in "'\n\r\0"):
        raise ValueError("the token has characters that can't be stored")
    os.makedirs(d, exist_ok=True)
    os.chown(d, 0, gid); os.chmod(d, 0o2750)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o640)
    with os.fdopen(fd, "w") as f:
        f.write(f"# Managed by the control plane: the private registry login for {job['app']}.\n"
                f"REGISTRY='{host}'\nREGISTRY_USER='{user}'\nREGISTRY_TOKEN='{token}'\n")
    os.chown(tmp, 0, gid); os.chmod(tmp, 0o640)
    os.replace(tmp, path)
    return f"registry login: {host} as {user}"


def write_vars(job, priv, key_id):
    """Make the server's variable files match the dashboard: one managed file per scope, the same files
    `infra secrets edit` uses. Hand-made files are never overwritten or removed. Returns (ok, report)."""
    app, payload = job["app"], job.get("vars") or {}
    if not NAME.match(app):
        raise ValueError("bad app")
    root = infra_setting("SECRETS_ROOT", "/etc/infra/secrets")
    etc = os.path.dirname(INFRA_ENV)
    gid = os.stat(etc).st_gid
    try:
        gid = os.stat(os.path.join(etc, "platform.secrets.env")).st_gid    # the deploy user's group
    except OSError:
        pass
    by_scope, problems, secrets = {}, [], {}
    for v in payload.get("vars", []):
        scope, name = v.get("scope", ""), v.get("name", "")
        if not (SCOPE.match(scope) and VAR_NAME.match(name)):
            problems.append(f"skipped a variable with a bad scope or name ({scope!r} {name!r})")
            continue
        try:
            if v.get("secret"):
                if v.get("key_id") != key_id:
                    raise ValueError("it was encrypted for an earlier key of this server: enter it again in the dashboard")
                value = open_sealed(priv, v.get("sealed") or "", f"{job['project_id']}/{scope}/{name}")
                secrets[scope] = secrets.get(scope, 0) + 1
            else:
                value = v.get("value") or ""
            by_scope.setdefault(scope, []).append(env_line(name, value))
        except Exception as e:
            problems.append(f"{scope} {name}: not written ({e.__class__.__name__ if not str(e) else e})")
    d = os.path.join(root, app)
    for path in (root, d):
        os.makedirs(path, exist_ok=True)
        os.chown(path, 0, gid)
        os.chmod(path, 0o2770)
    report = []
    for scope, lines in sorted(by_scope.items()):
        path = os.path.join(d, f"{scope}.env")
        if os.path.exists(path):
            with open(path) as f:
                if f.read(len(MANAGED)) != MANAGED:
                    problems.append(f"{scope}.env was made by hand on the server; not touched (move its variables to the dashboard, then delete it)")
                    continue
        tmp = path + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o660)
        with os.fdopen(fd, "w") as f:
            f.write(MANAGED + "\n".join(lines) + "\n")
        os.chown(tmp, 0, gid)
        os.chmod(tmp, 0o660)
        os.replace(tmp, path)
        n = secrets.get(scope, 0)
        report.append(f"{scope}.env: {len(lines)} variable(s){f', {n} secret' if n else ''}")
    for f in sorted(os.listdir(d)):
        scope = f[:-4]
        if f.endswith(".env") and scope not in by_scope:
            path = os.path.join(d, f)
            with open(path) as fh:
                if fh.read(len(MANAGED)) == MANAGED:
                    os.remove(path)
                    report.append(f"{f}: removed (no variables left)")
    if "registry" in payload:                                    # agents before 0.5.0 never see this key: nothing changes
        try:
            report.append(write_registry(job, payload["registry"], priv, key_id, gid))
        except Exception as e:
            problems.append(f"registry login: not written ({e.__class__.__name__ if not str(e) else e})")
    report.append(f"variables version {payload.get('version')} written to {d}. Redeploy an environment to apply them.")
    return not problems, "\n".join(report + [f"PROBLEM: {p}" for p in problems])


# ── databases ─────────────────────────────────────────────────────────────────────────────────────────────────────
DBID = re.compile(r"^[a-z0-9-]+:[A-Za-z_][A-Za-z0-9_]*$")
STATE_DIR = os.environ.get("INFRA_STATE_DIR", "/var/lib/infra")
MAX_DUMP = int(os.environ.get("INFRA_MAX_DUMP_BYTES", str(20 * 1024**3)))
UPLOAD_HOST = re.compile(r"^[a-z0-9]+\.public\.blob\.vercel-storage\.com$")
CHUNK_MAX = 16 * 1024 * 1024 + 64


def _download(url, dest, decrypt=None):
    """Stream an https URL to dest (mode 600), at most MAX_DUMP bytes. decrypt: a function over the response."""
    from urllib.parse import urlparse
    if urlparse(url).scheme != "https":
        raise ValueError("only https links are accepted")
    st = os.statvfs(os.path.dirname(dest))
    req = urllib.request.Request(url, headers={"User-Agent": f"infra-agent/{VERSION}"})
    with urllib.request.urlopen(req, timeout=60) as r:
        size = int(r.headers.get("Content-Length") or 0)
        if size > MAX_DUMP:
            raise ValueError(f"the file is {size} bytes, over the {MAX_DUMP}-byte limit")
        if size and size * 3 > st.f_bavail * st.f_frsize:
            raise ValueError("not enough free disk space on the server for this dump")
        fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as out:
            if decrypt:
                decrypt(r, out)
            else:
                total = 0
                while True:
                    b = r.read(1024 * 1024)
                    if not b:
                        break
                    total += len(b)
                    if total > MAX_DUMP:
                        raise ValueError("the file is over the size limit")
                    out.write(b)


def _read_exact(r, n):
    buf = b""
    while len(buf) < n:
        b = r.read(n - len(buf))
        if not b:
            raise ValueError("the upload is truncated")
        buf += b
    return buf


def decrypt_upload(priv, aad):
    """Format written by the dashboard (lib/client/seal.ts sealFile): a header line IFE1.<wrapped key>.<8-byte nonce>,
    then chunks [u32 length][u8 last][AES-GCM ciphertext]; chunk i uses IV nonce||u32(i) and AAD "<aad>/<i>/<last>",
    so chunks can't be reordered, dropped or cut off without failing."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    def run(r, out):
        header = b""
        while not header.endswith(b"\n"):
            header += _read_exact(r, 1)
            if len(header) > 1024:
                raise ValueError("not an encrypted upload")
        v, wk, nonce = header.decode().strip().split(".")
        if v != "IFE1":
            raise ValueError("not an encrypted upload")
        key = priv.decrypt(base64.b64decode(wk), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        gcm, nonce, i, total = AESGCM(key), base64.b64decode(nonce), 0, 0
        while True:
            head = _read_exact(r, 5)
            n, last = int.from_bytes(head[:4], "big"), head[4]
            if n > CHUNK_MAX or last not in (0, 1):
                raise ValueError("the upload is damaged")
            plain = gcm.decrypt(nonce + i.to_bytes(4, "big"), _read_exact(r, n), f"{aad}/{i}/{last}".encode())
            total += len(plain)
            if total > MAX_DUMP:
                raise ValueError("the file is over the size limit")
            out.write(plain)
            i += 1
            if last:
                if r.read(1):
                    raise ValueError("unexpected data after the last chunk")
                return
    return run


def _template(job, p, enc, app, dbid, dbarg, work):
    args = ["db", "template", app]
    for kind in ("scrub", "check"):
        if p.get(kind):
            f = os.path.join(work, f"{kind}.sql")
            with open(f, "w") as fh:
                fh.write(p[kind])
            args += [f"--{kind}", f]
    source = p.get("source")
    if source == "env":
        src = p.get("from") or ""
        if not NAME.match(src):
            raise ValueError("bad source environment")
        args += ["--from", src] + (["--allow-prod"] if src == "prod" else [])
    elif source in ("url", "link", "upload"):
        if not enc:
            raise ValueError("this server has no encryption key (see the agent log)")
        aad = f"{job['project_id']}/template/{dbid or '-'}"
        if source in ("url", "link"):
            if p.get("key_id") != enc[1]:
                raise ValueError("the link was encrypted for an earlier key of this server: enter it again")
            secret_value = open_sealed(enc[0], p.get("sealed") or "", aad)
        if source == "url":
            if not re.match(r"^postgres(ql)?://\S+$", secret_value):
                raise ValueError("that isn't a postgres:// connection string")
            f = os.path.join(work, "source.url")
            fd = os.open(f, os.O_WRONLY | os.O_CREAT, 0o600)
            with os.fdopen(fd, "w") as fh:
                fh.write(secret_value + "\n")
            args += ["--from-url-file", f]
        elif source == "link":
            f = os.path.join(work, "dump")
            log(f"job {job['id']}: downloading the dump")
            _download(secret_value, f)
            args.append(f)
        else:
            from urllib.parse import urlparse
            url = p.get("upload_url") or ""
            if not UPLOAD_HOST.match(urlparse(url).hostname or ""):
                raise ValueError("uploads only come from the control plane's storage")
            if p.get("key_id") != enc[1]:
                raise ValueError("the upload was encrypted for an earlier key of this server: upload it again")
            f = os.path.join(work, "dump")
            log(f"job {job['id']}: downloading and decrypting the upload")
            _download(url, f, decrypt_upload(enc[0], f"{job['project_id']}/upload/{p.get('upload_id', '')}"))
            args.append(f)
    else:
        raise ValueError("unknown template source")
    if p.get("no_scrub") and not p.get("scrub"):
        args.append("--no-scrub")
    return [(args + dbarg, "template")], [work]


def db_command(job, enc):
    """→ list of (argv, label) to run in order, plus files to remove afterwards. Raises ValueError when refused."""
    app, p = job["app"], job.get("params") or {}
    op, env, dbid = p.get("op"), p.get("env") or "", p.get("db") or ""
    if not NAME.match(app) or (env and not NAME.match(env)) or (dbid and not DBID.match(dbid)):
        raise ValueError("bad app, environment or database id")
    dbarg = ["--db", dbid] if dbid else []
    if op == "info":
        return [(["db", "info", app, env, "--json"], "info")], []
    if op in ("create", "wipe"):
        if env == "prod" and op == "wipe":
            raise ValueError("prod data is never wiped from the dashboard")
        return [(["db", op, app, env, *dbarg], op), (["redeploy", app, env], "redeploy")], []
    if op == "seed":
        src = p.get("from") or ""
        if not NAME.match(src) or env == "prod" or src == env:
            raise ValueError("bad seed: never into prod, and source and target must differ")
        if src == "prod" or env.startswith("pr-"):
            raise ValueError("production data only reaches other environments through the cleaned preview data, "
                             "and previews are refilled with reset")
        return [(["db", "seed", app, env, "--from", src, *dbarg, "--yes"], "seed"), (["redeploy", app, env], "redeploy")], []
    if op == "reset":
        # a preview's databases rebuilt from the preview data (create clones the cleaned template)
        if not env.startswith("pr-"):
            raise ValueError("only a preview can be reset to the preview data")
        return [(["db", "wipe", app, env, *dbarg], "wipe"), (["db", "create", app, env, *dbarg], "create"),
                (["redeploy", app, env], "redeploy")], []
    if op == "drop-template":
        return [(["db", "drop-template", app, *dbarg], "drop-template")], []
    if op == "template":
        work = os.path.join(STATE, "incoming", f"db-{job['id']}")
        os.makedirs(work, mode=0o700)
        try:
            return _template(job, p, enc, app, dbid, dbarg, work)
        except BaseException:
            shutil.rmtree(work, ignore_errors=True)        # a refused request leaves nothing behind
            raise
    if op == "settings":
        apply_settings(app, p.get("auto_create") or [], p.get("preview_access"), p.get("auth_locked"), p.get("public"))
        return [], []
    raise ValueError("unknown database operation")


def apply_settings(app, auto_create, access, auth_locked=False, public=None):
    """The project's server-side settings (auto-created databases, who may open previews, whether previews must always
    sign in, which previews are open to everyone until when), written where deploy.sh and the gate read them."""
    classes = [c for c in auto_create if c in ("preview", "develop", "staging")]
    d = os.path.join(STATE_DIR, "db-settings")
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, f"{app}.env.tmp")
    with open(tmp, "w") as fh:
        fh.write(f"# Managed by the control plane.\nAUTO_CREATE={','.join(classes)}\n")
    os.replace(tmp, os.path.join(d, f"{app}.env"))
    if access == "members":                       # the only mode: a stale or forged "password" never downgrades the gate
        d = os.path.join(STATE_DIR, "access")
        os.makedirs(d, exist_ok=True)
        tmp = os.path.join(d, f"{app}.env.tmp")
        with open(tmp, "w") as fh:
            fh.write(f"# Managed by the control plane: who may open previews.\nPREVIEW_ACCESS={access}\n"
                     f"PREVIEW_AUTH_LOCKED={'true' if auth_locked is True else 'false'}\n")
        os.replace(tmp, os.path.join(d, f"{app}.env"))
    write_public(app, public if isinstance(public, dict) else {})


PUBLIC_FILE = ".public_until"


def write_public(app, public):
    """One marker per running preview that is open to everyone, holding the end time (seconds); the gate reads it on
    every request, so the preview closes by itself. Only pr-<n> environments, only ones already deployed (their
    folder exists); every other preview's marker is removed."""
    from datetime import datetime
    root = os.path.join(DEPLOY_ROOT, app)
    try:
        envs = [e for e in os.listdir(root) if re.fullmatch(r"pr-[1-9][0-9]{0,6}", e)]
    except OSError:
        return
    for env in envs:
        f = os.path.join(root, env, PUBLIC_FILE)
        until = None
        try:
            until = datetime.fromisoformat(str(public.get(env, "")).replace("Z", "+00:00")).timestamp()
        except ValueError:
            pass
        if until and until > time.time():
            with open(f + ".tmp", "w") as fh:
                fh.write(f"{int(until)}\n")
            os.replace(f + ".tmp", f)
        elif os.path.exists(f):
            os.remove(f)


def db_status(app, env):
    """The environment's databases as `infra db info --json` reports them, without connection URLs (they hold the
    password and never leave the server), or None when it can't be read. Sent with every deploy and database job so
    the dashboard never has to ask."""
    try:
        p = subprocess.run([CLI, "db", "info", app, env, "--json"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           text=True, timeout=60)
        if p.returncode != 0:
            return None
        data = json.loads(ANSI.sub("", p.stdout).strip().splitlines()[-1])
        for d in data.get("databases", []):
            d.pop("url", None)
        return data if isinstance(data.get("databases"), list) else None
    except Exception:
        return None


def run_db(job, enc):
    out, result, ok, cleanup = [], None, True, []
    try:
        steps, cleanup = db_command(job, enc)
        if not steps:
            out.append("settings saved on the server")
        for argv, label in steps:
            p = subprocess.run([CLI, *argv], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=3600,
                               env=dict(os.environ, INFRA_ACTOR=f"control-plane:{job.get('requested_by', '')}"))
            text = ANSI.sub("", p.stdout)
            if label == "info" and p.returncode == 0:
                data = json.loads(text.strip().splitlines()[-1])
                for d in data.get("databases", []):
                    d.pop("url", None)          # holds the password: never leaves the server
                result = data
                out.append(f"{len(data.get('databases', []))} database(s) declared")
                continue
            else:
                out.append(f"── {label}\n{text.strip()}")
            if p.returncode != 0:
                ok = False
                out.append(f"── {label} failed (exit {p.returncode})")
                break
    except (ValueError, OSError, urllib.error.URLError) as e:
        ok = False
        out.append(f"[agent] refused: {e}")
    except Exception as e:
        ok = False
        out.append(f"[agent] failed: {e.__class__.__name__}")      # never str(e): it could quote a secret
    finally:
        for d in cleanup:
            shutil.rmtree(d, ignore_errors=True)
    p = job.get("params") or {}
    if result is None and p.get("op") in ("create", "wipe", "seed", "reset") and NAME.match(p.get("env") or ""):
        result = db_status(job["app"], p["env"])          # the state after the change, success or not
    r = {"status": "succeeded" if ok else "failed", "output": redact("\n".join(out))[-20000:]}
    if result is not None:
        r["result"] = result
    return r


# ── app output ─────────────────────────────────────────────────────────────────────────────────────────────────────
# The dashboard's Logs page: the last lines each container of one environment wrote. Only containers labelled
# infra.managed=true in that environment's own compose project are read (never anyone else's on a shared host), and
# before anything leaves the server every value of this app's variables and database passwords is blanked, on top of
# the usual credential patterns, because an app can print a secret in any shape.
LOG_LINES = (100, 300, 1000)
LOG_MAX = 20000


def secret_values(app, env):
    """Values that must never leave the server in app output: this app's variable values (secret or not, they're
    cheap to blank and a "plain" one may still be private) and the environment's database passwords."""
    vals = set()
    root = infra_setting("SECRETS_ROOT", "/etc/infra/secrets")
    for d in (os.path.join(root, app), os.path.join(DEPLOY_ROOT, app, env)):
        try:
            names = os.listdir(d)
        except OSError:
            continue
        for n in names:
            f = os.path.join(d, n)
            if not os.path.isfile(f):
                continue
            try:
                text = open(f, encoding="utf-8", errors="replace").read()
            except OSError:
                continue
            if n.startswith(".db_password_"):
                vals.add(text.strip())
            elif n.endswith(".env"):
                for line in text.splitlines():
                    k, sep, v = line.partition("=")
                    if sep and VAR_NAME.match(k.strip()):
                        vals.add(v.strip().strip("'\""))
    return sorted((v for v in vals if len(v) >= 6 and v.lower() not in ("true", "false", "production")), key=len, reverse=True)


def blank(text, values):
    for v in values:
        text = text.replace(v, "***")
    return redact(text)


def run_logs(job):
    app, env = job["app"], job["env"]
    p = job.get("params") or {}
    service, lines = str(p.get("service") or ""), p.get("lines") or 300
    if not (NAME.match(app) and NAME.match(env)) or (service and not NAME.match(service)) or lines not in LOG_LINES:
        return {"status": "failed", "output": "[agent] refused: bad environment, service or line count"}
    stack = f"{infra_setting('STACK_PREFIX', 'infra')}-{app}-{env}"
    q = subprocess.run(["docker", "ps", "-a", "--filter", f"label=com.docker.compose.project={stack}", "--filter", "label=infra.managed=true",
                        "--format", '{{.Names}}\t{{.Label "com.docker.compose.service"}}\t{{.Status}}'],
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=30)
    rows = [r.split("\t") for r in q.stdout.splitlines() if r.count("\t") == 2] if q.returncode == 0 else []
    rows = [r for r in rows if r[0].startswith(stack + "-") and (not service or r[1] == service)]
    if not rows:
        return {"status": "failed", "output": f"no containers found for {app}/{env}{' service ' + service if service else ''}"}
    values = secret_values(app, env)
    share = LOG_MAX // len(rows)
    parts = []
    for name, svc, status in sorted(rows, key=lambda r: r[1]):
        r = subprocess.run(["docker", "logs", "--tail", str(lines), "--timestamps", name],
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace", timeout=60)
        text = blank(ANSI.sub("", r.stdout), values).rstrip()
        if len(text) > share:
            text = "…" + text[-share:]
        parts.append(f"── {svc} ({status})\n{text or '(no output)'}")
    return {"status": "succeeded", "output": "\n\n".join(parts)}


# ── preview gate ──────────────────────────────────────────────────────────────────────────────────────────────────
# A small HTTP service Traefik asks before serving a preview (forwardAuth, platform/traefik/dynamic/preview-gate.yml.tmpl).
# It runs in its own container (infra-preview-gate) without the Docker socket, read-only, as an unprivileged user. A request
# passes only with a pass the control plane signed (ES256, public key from its JWKS) for this server, this exact host and
# this app/env, not expired. Without one, the browser goes to the control plane to sign in; a pass comes back to
# /_infra/auth on the preview host and is kept in a host-only, HttpOnly, Secure cookie.
SERVER_FILE = os.environ.get("INFRA_AGENT_SERVER_FILE", "/etc/infra/agent-server.json")
GATE_NAME = "infra-preview-gate"
COOKIE = "__Host-infra-pass"


def remember_server(server_id, name):
    tmp = SERVER_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"server": server_id, "name": name, "control_plane": CP}, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, SERVER_FILE)


def b64u(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def verify_pass(token, keys, now=None):
    """→ claims of a valid ES256 JWT signed by one of keys ({kid: public key}), else raises ValueError."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
    try:
        h, p, sig = token.split(".")
        header, claims, raw = json.loads(b64u(h)), json.loads(b64u(p)), b64u(sig)
    except Exception:
        raise ValueError("malformed pass")
    if header.get("alg") != "ES256" or header.get("kid") not in keys or len(raw) != 64:
        raise ValueError("unknown key or algorithm")
    try:
        keys[header["kid"]].verify(encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")),
                                   f"{h}.{p}".encode(), ec.ECDSA(hashes.SHA256()))
    except InvalidSignature:
        raise ValueError("bad signature")
    now = now or time.time()
    if not (isinstance(claims.get("exp"), (int, float)) and claims["exp"] > now and claims.get("iat", now) <= now + 60):
        raise ValueError("expired")
    return claims


def jwk_to_key(k):
    from cryptography.hazmat.primitives.asymmetric import ec
    if k.get("kty") != "EC" or k.get("crv") != "P-256":
        raise ValueError("not a P-256 key")
    return ec.EllipticCurvePublicNumbers(int.from_bytes(b64u(k["x"]), "big"), int.from_bytes(b64u(k["y"]), "big"), ec.SECP256R1()).public_key()


class Gate:
    def __init__(self, server_id, control_plane, deploy_root=DEPLOY_ROOT):
        self.server, self.cp, self.root = server_id, control_plane.rstrip("/"), deploy_root
        self.keys, self.keys_at, self.hosts, self.hosts_at = {}, 0.0, {}, 0.0
        self.revoked, self.revoked_at = None, 0.0                 # None until the first list arrives: tokens refused

    def load_revoked(self):
        """Agent tokens to refuse, refreshed every minute. Until a list has been fetched, no token is accepted."""
        if self.revoked is not None and time.time() - self.revoked_at < 60:
            return
        try:
            with urllib.request.urlopen(f"{self.cp}/api/v1/preview-auth/revoked?server={self.server}", timeout=10) as r:
                self.revoked, self.revoked_at = set(json.loads(r.read())["jtis"]), time.time()
        except Exception as e:
            log(f"gate: couldn't refresh revoked tokens ({e.__class__.__name__})")
            if self.revoked is not None and time.time() - self.revoked_at > 900:
                self.revoked = None                             # 15 minutes without a list: stop trusting tokens

    def load_keys(self, force=False):
        if not force and self.keys and time.time() - self.keys_at < 600:
            return
        try:
            with urllib.request.urlopen(self.cp + "/api/v1/preview-auth/jwks", timeout=10) as r:
                ks = {k["kid"]: jwk_to_key(k) for k in json.loads(r.read())["keys"] if k.get("kid")}
            if ks:
                self.keys, self.keys_at = ks, time.time()
        except Exception as e:
            log(f"gate: couldn't fetch the control plane's keys ({e.__class__.__name__}); keeping {len(self.keys)} cached")

    def host_map(self):
        """host → (app, env), from each environment's meta.env (URL and URLS), refreshed every 15 s."""
        if time.time() - self.hosts_at < 15:
            return self.hosts
        m = {}
        try:
            apps = os.listdir(self.root)
        except OSError:
            apps = []
        for app in apps:
            for env in (os.listdir(os.path.join(self.root, app)) if os.path.isdir(os.path.join(self.root, app)) else []):
                try:
                    with open(os.path.join(self.root, app, env, "meta.env")) as f:
                        text = f.read()
                except OSError:
                    continue
                for u in re.findall(r"https?://([A-Za-z0-9.-]+(?::[0-9]+)?)", text):
                    m[u.lower()] = (app, env)
        self.hosts, self.hosts_at = m, time.time()
        return m

    def decide(self, headers, cookies):
        """→ (status, response headers). 200 lets the request through; anything else is sent to the browser as is."""
        from urllib.parse import parse_qs, urlencode, urlsplit
        host = (headers.get("X-Forwarded-Host") or "").lower()
        uri = headers.get("X-Forwarded-Uri") or "/"
        if (headers.get("X-Forwarded-Proto") or "https") != "https":
            return 403, {}
        target = self.host_map().get(host)
        if not target:
            return 403, {}
        app, env = target
        if env.startswith("pr-"):                             # opened to everyone by an admin, until a time
            try:
                with open(os.path.join(self.root, app, env, PUBLIC_FILE)) as f:
                    if int(f.read().strip()) > time.time():
                        return 200, {"X-Forwarded-User": "public"}
            except (OSError, ValueError):
                pass

        def valid(token):
            for attempt in (False, True):            # one forced key refresh, in case the control plane rotated
                self.load_keys(force=attempt)
                try:
                    c = verify_pass(token, self.keys)
                except ValueError as e:
                    if attempt or str(e) != "unknown key or algorithm":
                        return None
                    continue
                ok = (c.get("typ") != "agent" and c.get("aud") == f"server:{self.server}" and c.get("host") == host
                      and c.get("app") == app and c.get("env") == env)
                return c if ok else None
            return None

        token = headers.get("X-Preview-Token")
        if token:                                              # an agent: a header, never a redirect
            self.load_revoked()
            if self.revoked is None:
                return 503, {}
            for attempt in (False, True):
                self.load_keys(force=attempt)
                try:
                    c = verify_pass(token, self.keys)
                    break
                except ValueError as e:
                    c = None
                    if attempt or str(e) != "unknown key or algorithm":
                        break
            ok = (c and c.get("typ") == "agent" and c.get("aud") == f"server:{self.server}" and c.get("app") == app
                  and (c.get("env") == "" or env in str(c.get("env")).split(",")) and c.get("jti") not in self.revoked)
            return (200, {"X-Forwarded-User": str(c.get("sub", ""))[:64]}) if ok else (401, {})

        parts = urlsplit(uri)
        if parts.path == "/_infra/auth":
            q = parse_qs(parts.query)
            token, rd = (q.get("pass") or [""])[0], (q.get("rd") or ["/"])[0]
            if not rd.startswith("/") or rd.startswith("//") or "\\" in rd:
                rd = "/"
            c = valid(token)
            if not c:
                return 403, {}
            age = max(60, int(c["exp"] - time.time()))
            # absolute: Traefik's forwardAuth resolves a relative Location against the gate's own address
            # (http://infra-preview-gate:8080/...), not the preview the browser is on
            return 302, {"Location": f"https://{host}{rd}", "Cache-Control": "no-store",
                         "Set-Cookie": f"{COOKIE}={token}; Path=/; Max-Age={age}; Secure; HttpOnly; SameSite=Lax"}
        c = valid(cookies.get(COOKIE, "")) if cookies.get(COOKIE) else None
        if c:
            return 200, {"X-Forwarded-User": str(c.get("sub", ""))[:64]}
        back = urlencode({"server": self.server, "app": app, "env": env, "host": host, "rd": uri if uri.startswith("/") else "/"})
        return 302, {"Location": f"{self.cp}/preview-auth?{back}", "Cache-Control": "no-store"}


def run_gate():
    from http.cookies import SimpleCookie
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    with open(SERVER_FILE) as f:
        me = json.load(f)
    gate = Gate(me["server"], me["control_plane"])
    gate.load_keys(force=True)

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/health":
                self.send_response(200); self.end_headers(); self.wfile.write(b"ok"); return
            if not self.path.startswith("/check"):
                self.send_response(404); self.end_headers(); return
            jar = SimpleCookie()
            try:
                jar.load(self.headers.get("Cookie") or "")
            except Exception:
                pass
            status, hdrs = gate.decide(self.headers, {k: v.value for k, v in jar.items()})
            body = {200: b"", 302: b"", 401: b"Invalid, expired or revoked preview token.\n",
                    503: b"The preview gate can't check tokens right now.\n"}.get(status, b"No access to this preview.\n")
            self.send_response(status)
            for k, v in hdrs.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        do_HEAD = do_GET
        do_POST = do_GET

        def log_message(self, *a):
            pass

    log(f"preview gate for server {me.get('name') or me['server']} listening on :8080")
    ThreadingHTTPServer(("0.0.0.0", 8080), H).serve_forever()


def ensure_gate():
    """(Re)start the gate container from this agent's own image, and make sure Traefik knows the middleware."""
    if not os.path.isfile(SERVER_FILE):
        return
    try:
        image = subprocess.run(["docker", "inspect", "-f", "{{.Config.Image}}", os.uname().nodename], capture_output=True,
                               text=True, timeout=30).stdout.strip() or os.environ.get("INFRA_AGENT_IMAGE", "ghcr.io/asheryram/infra-agent:1")
        gid = os.stat(DEPLOY_ROOT).st_gid
        subprocess.run(["docker", "rm", "-f", GATE_NAME], capture_output=True, timeout=60)
        r = subprocess.run(["docker", "run", "-d", "--name", GATE_NAME, "--restart", "unless-stopped", "--label", "infra.managed=true",
                            "--network", "infra_proxy", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
                            "--user", f"65534:{gid}", "--memory", "64m",
                            "-v", f"{DEPLOY_ROOT}:{DEPLOY_ROOT}:ro", "-v", f"{SERVER_FILE}:{SERVER_FILE}:ro",
                            "--entrypoint", "python3", image, "/opt/infra/agent/agent.py", "gate"],
                           capture_output=True, text=True, timeout=120)
        log("preview gate started" if r.returncode == 0 else f"preview gate failed to start: {r.stderr.strip()[-300:]}")
        dyn = os.path.join(STATE_DIR, "traefik", "dynamic")
        src = os.path.join(os.environ.get("INFRA_ROOT", "/opt/infra"), "platform", "traefik", "dynamic", "preview-gate.yml.tmpl")
        if os.path.isdir(dyn) and os.path.isfile(src):
            shutil.copyfile(src, os.path.join(dyn, "preview-gate.yml"))
    except Exception as e:
        log(f"preview gate not started ({e.__class__.__name__}: {e})")


def command_for(job):
    """→ (argv, workdir) or raises ValueError. Never builds a shell string."""
    app, env, action = job["app"], job["env"], job["action"]
    if not (NAME.match(app) and NAME.match(env)):
        raise ValueError("bad app or env")
    if not (BRANCH.match(job.get("branch") or "") and COMMIT.match(job.get("commit_sha") or "")):
        raise ValueError("bad branch or commit")
    if action == "deploy":
        if not TAG.match(job.get("tag") or ""):
            raise ValueError("bad tag")
        d = extract_bundle(job.get("bundle"), job["id"])
        return ["deploy", "--manifest", d, "--env", env, "--tag", job["tag"],
                "--branch", job.get("branch") or "", "--commit", job.get("commit_sha") or ""], d
    if action == "destroy":
        if not env.startswith("pr-"):
            raise ValueError("only previews are destroyed this way")
        return ["destroy", "--app", app, "--env", env], None
    if action == "redeploy":                     # same image, current variables and config
        return ["redeploy", app, env], None
    raise ValueError("unknown action")


def read_meta(app, env):
    meta = {}
    try:
        for line in open(f"{DEPLOY_ROOT}/{app}/{env}/meta.env"):
            k, _, v = line.strip().partition("=")
            meta[k] = v.strip("'\"")
    except OSError:
        pass
    return meta


class _Done(Exception):
    def __init__(self, result):
        self.result = result


def setup_encryption(key):
    """→ (private key, key id) once the control plane has the public half, else None (secrets then can't be delivered)."""
    try:
        priv = enc_key()
        _, r = call("POST", "/api/v1/agent/key", {"pem": public_pem(priv)}, key)
        log(f"encryption key {r['key_id']} published")
        if r.get("server"):
            remember_server(r["server"], r.get("name", ""))
        return priv, r["key_id"]
    except ImportError:
        log("python3-cryptography is missing from this image: secrets can't be delivered (rebuild the agent image)")
    except Exception as e:
        log(f"could not publish the encryption key ({e}); will retry")
    return None


PULL_TOKEN = re.compile(r"^(ghs|ghp|github_pat)_[A-Za-z0-9_]{16,250}$")


def pull_login(token):
    """A throwaway Docker config logged in to ghcr.io with the workflow's own short-lived token, so this one deploy can
    pull a private image. Returns its directory (remove it afterwards), or None. Never fatal: a public image needs none,
    and a failed pull falls back to the image already on the server."""
    if not token or not PULL_TOKEN.match(token):
        return None
    d = tempfile.mkdtemp(prefix="pull-", dir=os.path.join(STATE, "incoming"))
    os.chmod(d, 0o700)
    p = subprocess.run(["docker", "login", "ghcr.io", "-u", "x-access-token", "--password-stdin"], input=token, text=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=dict(os.environ, DOCKER_CONFIG=d), timeout=60)
    if p.returncode != 0:
        log("could not log in to ghcr.io with the workflow's token; pulling without it")
        shutil.rmtree(d, ignore_errors=True)
        return None
    return d


def run(job, key, enc=None):
    jid = job["id"]
    log(f"job {jid}: {job['action']} {job['app']}/{job['env']}")
    workdir = pulldir = None
    try:
        if job["action"] == "db":
            raise _Done(run_db(job, enc))
        if job["action"] == "logs":
            raise _Done(run_logs(job))
        if job["action"] == "sync-vars":
            if not enc:
                raise ValueError("this server has no encryption key (see the agent log)")
            ok, report = write_vars(job, enc[0], enc[1])
            result = {"status": "succeeded" if ok else "failed", "output": redact(report)}
            raise _Done(result)
        if job["action"] in ("deploy", "redeploy") and "settings" in job:
            # every deploy carries the project's current settings, so a missed settings job can never leave a stale gate
            st = job["settings"]
            apply_settings(job["app"], st.get("auto_create") or [], st.get("preview_access"), st.get("auth_locked"), st.get("public"))
        argv, workdir = command_for(job)
        out, last = [], 0.0
        env = dict(os.environ, INFRA_ACTOR=f"control-plane:{job.get('repo', '')}")
        pulldir = pull_login(job.get("pull_token")) if job["action"] == "deploy" else None
        if pulldir:
            env["DOCKER_CONFIG"] = pulldir
        p = subprocess.Popen([CLI, *argv], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
        for line in p.stdout:
            out.append(redact(ANSI.sub("", line)))
            if time.time() - last > 5:            # stream progress so the PR can show it and the job isn't "stale"
                last = time.time()
                try:
                    call("POST", f"/api/v1/agent/jobs/{jid}", {"output": "".join(out)[-20000:]}, key)
                except Exception:
                    pass
        ok = p.wait(timeout=1800) == 0
        if ok and job["action"] in ("deploy", "redeploy") and isinstance(job.get("settings"), dict):
            write_public(job["app"], job["settings"].get("public") or {})       # a new preview's folder exists only now
        meta = read_meta(job["app"], job["env"]) if ok and job["action"] in ("deploy", "redeploy") else {}
        result = {"status": "succeeded" if ok else "failed", "output": "".join(out)[-20000:],
                  "url": meta.get("URL", ""), "urls": meta.get("URLS", "")}
        if not ok and job["action"] in ("deploy", "redeploy"):
            # what the app printed as it failed: kept with this deploy for a few days, so a failed preview can be
            # debugged after its containers are gone. Secrets are blanked as for the Logs page.
            try:
                logs = run_logs({"app": job["app"], "env": job["env"], "params": {"lines": 300}})
                if logs["status"] == "succeeded":
                    result["app_logs"] = logs["output"]
            except Exception as e:
                log(f"job {jid}: could not read the app's output ({e})")
        if ok and job["action"] in ("deploy", "redeploy"):
            dbs = db_status(job["app"], job["env"])
            if dbs is not None:
                result["result"] = dbs
    except _Done as d:
        result = d.result
    except Exception as e:                        # a refused or broken job is a failed job, never a crashed agent
        result = {"status": "failed", "output": f"[agent] refused to run this job: {e}"}
    finally:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)
        if pulldir:
            shutil.rmtree(pulldir, ignore_errors=True)       # the login goes with the deploy
    for attempt in range(5):
        try:
            call("POST", f"/api/v1/agent/jobs/{jid}", result, key)
            break
        except Exception as e:
            log(f"report failed ({e}); retrying"); time.sleep(2 * (attempt + 1))
    log(f"job {jid}: {result['status']}")


# ── server readings ────────────────────────────────────────────────────────────────────────────────────────────────
# Every METRICS_EVERY seconds: CPU, memory and disk of the host, the containers using the most, Docker's disk use, and
# every database's size, after `infra db guard` has enforced the preview size limits. /proc/stat, /proc/meminfo and
# /proc/loadavg are the host's own inside a container; /var/lib/infra is a host mount, so statvfs sees the host disk.
METRICS_EVERY = int(os.environ.get("INFRA_METRICS_EVERY", "120"))


def _cpu_times():
    with open("/proc/stat") as f:
        v = [int(x) for x in f.readline().split()[1:]]
    return sum(v), v[3] + (v[4] if len(v) > 4 else 0)       # total, idle + iowait


def host_metrics():
    t1, i1 = _cpu_times(); time.sleep(1); t2, i2 = _cpu_times()
    mem = {}
    with open("/proc/meminfo") as f:
        for line in f:
            k, v = line.split(":", 1)
            mem[k] = int(v.split()[0]) * 1024
    with open("/proc/loadavg") as f:
        load = [float(x) for x in f.read().split()[:3]]
    st = os.statvfs(STATE_DIR if os.path.isdir(STATE_DIR) else "/")
    total, free = st.f_blocks * st.f_frsize, st.f_bavail * st.f_frsize
    return {"cpu_pct": round(100 * (1 - (i2 - i1) / max(1, t2 - t1)), 1), "cpus": os.cpu_count(), "load": load,
            "mem_total": mem.get("MemTotal", 0), "mem_used": mem.get("MemTotal", 0) - mem.get("MemAvailable", 0),
            "disk_total": total, "disk_used": total - free}


def _size(s):
    """'1.2GiB' / '512MB' / '0B' → bytes."""
    m = re.match(r"^\s*([\d.]+)\s*([KMGT]?i?B)", s or "")
    if not m:
        return 0
    mult = {"B": 1, "KB": 1e3, "MB": 1e6, "GB": 1e9, "TB": 1e12, "KiB": 1024, "MiB": 1024**2, "GiB": 1024**3, "TiB": 1024**4}
    return int(float(m.group(1)) * mult.get(m.group(2), 1))


def _docker_json(args, timeout=30):
    p = subprocess.run(["docker", *args, "--format", "{{json .}}"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                       text=True, timeout=timeout)
    return [json.loads(l) for l in p.stdout.splitlines() if l.strip().startswith("{")] if p.returncode == 0 else []


def collect_metrics():
    m = {"agent": VERSION, "host": None, "containers": [], "docker_disk": [], "databases": None}
    try:
        m["host"] = host_metrics()
    except Exception as e:
        log(f"metrics: host readings failed ({e.__class__.__name__})")
    try:
        rows = _docker_json(["stats", "--no-stream"])
        cs = [{"name": r.get("Name", "")[:80], "cpu_pct": float(str(r.get("CPUPerc", "0")).rstrip("%") or 0),
               "mem": _size(str(r.get("MemUsage", "")).split("/")[0])} for r in rows]
        m["containers"] = sorted(cs, key=lambda c: -c["mem"])[:12]
        m["docker_disk"] = [{"type": r.get("Type", ""), "size": _size(r.get("Size", "")), "reclaimable": _size(r.get("Reclaimable", ""))}
                            for r in _docker_json(["system", "df"])]
    except Exception as e:
        log(f"metrics: docker readings failed ({e.__class__.__name__})")
    try:
        p = subprocess.run([CLI, "db", "guard", "--json"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
        last = ANSI.sub("", p.stdout).strip().splitlines()[-1] if p.stdout.strip() else ""
        if p.returncode == 0 and last.startswith("{"):
            m["databases"] = json.loads(last)
    except Exception as e:
        log(f"metrics: database readings failed ({e.__class__.__name__})")
    return m


def metrics_loop(key):
    while True:
        try:
            call("POST", "/api/v1/agent/metrics", collect_metrics(), key, timeout=30)
        except urllib.error.HTTPError as e:
            if e.code != 404:                       # an older control plane: readings simply aren't kept
                log(f"metrics: control plane answered {e.code}")
        except Exception as e:
            log(f"metrics: not sent ({e.__class__.__name__})")
        time.sleep(METRICS_EVERY)


def main():
    if sys.argv[1:] == ["gate"]:
        return run_gate()
    if not CP.startswith("https://") and not os.environ.get("INFRA_ALLOW_HTTP"):
        sys.exit("INFRA_CONTROL_PLANE must be an https:// URL")
    key = agent_key()
    enc = setup_encryption(key)
    ensure_gate()
    if METRICS_EVERY > 0:
        threading.Thread(target=metrics_loop, args=(key,), daemon=True, name="metrics").start()
    log(f"agent {VERSION} polling {CP}")
    backoff = 1
    while True:
        try:
            if enc is None:
                enc = setup_encryption(key)
            # Short poll: the control plane answers at once and says how long to wait when there is nothing to do.
            # A held request is billed for its whole length on serverless hosts, so the agent waits here instead.
            status, r, h = call("POST", "/api/v1/agent/jobs/next", {}, key, timeout=70,
                                extra_headers={"X-Agent-Poll": "short"}, want_headers=True)
            backoff = 1
            if status == 200 and r and r.get("job"):
                run(r["job"], key, enc)                 # then ask again at once: more jobs may be queued
            else:
                time.sleep(poll_wait(h))
        except urllib.error.HTTPError as e:
            if e.code == 401:
                sys.exit("the control plane no longer accepts this agent's key (server removed or re-enrolled)")
            log(f"control plane answered {e.code}; retrying in {backoff}s"); time.sleep(backoff); backoff = min(backoff * 2, 60)
        except Exception as e:
            log(f"cannot reach the control plane ({e}); retrying in {backoff}s"); time.sleep(backoff); backoff = min(backoff * 2, 60)


if __name__ == "__main__":
    main()
