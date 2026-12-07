#!/usr/bin/env python3
"""infra agent: runs on the customer's server, pulls deploy jobs from the control plane, runs them with the local
infra CLI, reports back. Only outbound HTTPS: the server opens no port for us. Standard library only.

Environment:
  INFRA_CONTROL_PLANE   https://deploy.example.com
  INFRA_ENROLL_TOKEN    one-time token from the dashboard (first start only)
  INFRA_AGENT_KEY_FILE  where the permanent key is kept (default /etc/infra/agent.key, mode 600)
  INFRA_CLI             the infra CLI (default /opt/infra/bin/infra)
  INFRA_STATE_DIR       scratch space for job bundles (default /var/lib/infra)
"""
import base64, io, json, os, re, shutil, subprocess, sys, tarfile, time, urllib.error, urllib.request

VERSION = "0.1.0"
CP = os.environ.get("INFRA_CONTROL_PLANE", "").rstrip("/")
KEY_FILE = os.environ.get("INFRA_AGENT_KEY_FILE", "/etc/infra/agent.key")
CLI = os.environ.get("INFRA_CLI", "/opt/infra/bin/infra")
STATE = os.environ.get("INFRA_STATE_DIR", "/var/lib/infra")
DEPLOY_ROOT = os.environ.get("DEPLOY_ROOT", "/srv/deployments")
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


def call(method, path, body=None, key=None, timeout=60):
    req = urllib.request.Request(CP + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Agent-Version": VERSION,
                                          **({"Authorization": f"Bearer {key}"} if key else {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        return r.status, (json.loads(raw) if raw else None)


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


def run(job, key):
    jid = job["id"]
    log(f"job {jid}: {job['action']} {job['app']}/{job['env']}")
    workdir = None
    try:
        argv, workdir = command_for(job)
        out, last = [], 0.0
        p = subprocess.Popen([CLI, *argv], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             env=dict(os.environ, INFRA_ACTOR=f"control-plane:{job.get('repo', '')}"))
        for line in p.stdout:
            out.append(redact(ANSI.sub("", line)))
            if time.time() - last > 5:            # stream progress so the PR can show it and the job isn't "stale"
                last = time.time()
                try:
                    call("POST", f"/api/v1/agent/jobs/{jid}", {"output": "".join(out)[-20000:]}, key)
                except Exception:
                    pass
        ok = p.wait(timeout=1800) == 0
        meta = read_meta(job["app"], job["env"]) if ok and job["action"] == "deploy" else {}
        result = {"status": "succeeded" if ok else "failed", "output": "".join(out)[-20000:],
                  "url": meta.get("URL", ""), "urls": meta.get("URLS", "")}
    except Exception as e:                        # a refused or broken job is a failed job, never a crashed agent
        result = {"status": "failed", "output": f"[agent] refused to run this job: {e}"}
    finally:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)
    for attempt in range(5):
        try:
            call("POST", f"/api/v1/agent/jobs/{jid}", result, key)
            break
        except Exception as e:
            log(f"report failed ({e}); retrying"); time.sleep(2 * (attempt + 1))
    log(f"job {jid}: {result['status']}")


def main():
    if not CP.startswith("https://") and not os.environ.get("INFRA_ALLOW_HTTP"):
        sys.exit("INFRA_CONTROL_PLANE must be an https:// URL")
    key = agent_key()
    log(f"agent {VERSION} polling {CP}")
    backoff = 1
    while True:
        try:
            status, r = call("POST", "/api/v1/agent/jobs/next", {}, key, timeout=70)
            backoff = 1
            if status == 200 and r and r.get("job"):
                run(r["job"], key)
        except urllib.error.HTTPError as e:
            if e.code == 401:
                sys.exit("the control plane no longer accepts this agent's key (server removed or re-enrolled)")
            log(f"control plane answered {e.code}; retrying in {backoff}s"); time.sleep(backoff); backoff = min(backoff * 2, 60)
        except Exception as e:
            log(f"cannot reach the control plane ({e}); retrying in {backoff}s"); time.sleep(backoff); backoff = min(backoff * 2, 60)


if __name__ == "__main__":
    main()
