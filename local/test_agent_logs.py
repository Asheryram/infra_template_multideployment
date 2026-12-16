#!/usr/bin/env python3
"""The agent's Logs job, without a server: a fake `docker` on PATH stands in for the real one.

  * only the asked environment's own containers are read (its compose project, labelled infra.managed=true), and a
    service filter narrows them;
  * every value of the app's variables and the environment's database passwords is blanked before output leaves, in
    whatever shape the app printed it, as well as the usual KEY=value and connection-string patterns;
  * bad names and line counts are refused without running anything.

Run: python3 local/test_agent_logs.py
"""
import os, stat, sys, tempfile, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix="agent-logs-")
os.makedirs(os.path.join(TMP, "etc"))
os.makedirs(os.path.join(TMP, "state", "incoming"))
SECRETS = os.path.join(TMP, "secrets")
DEPLOY = os.path.join(TMP, "deploy")
with open(os.path.join(TMP, "etc", "infra.env"), "w") as f:
    f.write(f"SECRETS_ROOT={SECRETS}\nSTACK_PREFIX=infra\n")
os.environ.update(INFRA_ENV_FILE=os.path.join(TMP, "etc", "infra.env"), INFRA_STATE_DIR=os.path.join(TMP, "state"), DEPLOY_ROOT=DEPLOY)
os.makedirs(os.path.join(SECRETS, "shop"))
os.makedirs(os.path.join(DEPLOY, "shop", "pr-7"))
with open(os.path.join(SECRETS, "shop", "preview.env"), "w") as f:
    f.write("# Managed\nJWT_SECRET='s3cr3t-jwt-value'\nMODE=true\n")
with open(os.path.join(DEPLOY, "shop", "pr-7", ".db_password_shop_pr_7"), "w") as f:
    f.write("dbpass12345\n")

# a fake docker: `ps` lists two containers of this environment and one of another app's; `logs` prints secrets
BIN = os.path.join(TMP, "bin")
os.makedirs(BIN)
with open(os.path.join(BIN, "docker"), "w") as f:
    f.write("""#!/bin/sh
echo "$@" >> "%s/calls"
case $1 in
  ps) printf 'infra-shop-pr-7-api-1\\tapi\\tUp 5 minutes\\ninfra-shop-pr-7-web-1\\tweb\\tUp 5 minutes\\n' ;;
  logs) echo "token is s3cr3t-jwt-value"; echo "connect postgres://shop:dbpass12345@infra-postgres/shop_pr_7"; echo "API_KEY=abc123xyz"; echo "hello from $5" ;;
esac
""" % TMP)
os.chmod(os.path.join(BIN, "docker"), stat.S_IRWXU)
os.environ["PATH"] = BIN + os.pathsep + os.environ["PATH"]
sys.path.insert(0, os.path.join(ROOT, "agent"))
import agent  # noqa: E402


def calls():
    try:
        return open(os.path.join(TMP, "calls")).read().splitlines()
    finally:
        open(os.path.join(TMP, "calls"), "w").close()


class Logs(unittest.TestCase):
    def job(self, **params):
        return {"app": "shop", "env": "pr-7", "params": {"lines": 300, **params}}

    def test_reads_only_this_environment_and_blanks_secrets(self):
        r = agent.run_logs(self.job())
        self.assertEqual(r["status"], "succeeded")
        out = r["output"]
        self.assertIn("── api (Up 5 minutes)", out)
        self.assertIn("hello from infra-shop-pr-7-web-1", out)
        for leaked in ("s3cr3t-jwt-value", "dbpass12345", "abc123xyz"):
            self.assertNotIn(leaked, out)
        c = calls()
        self.assertIn("label=com.docker.compose.project=infra-shop-pr-7", c[0])
        self.assertIn("label=infra.managed=true", c[0])
        self.assertEqual(sorted(x.split()[-1] for x in c[1:]), ["infra-shop-pr-7-api-1", "infra-shop-pr-7-web-1"])

    def test_service_filter(self):
        r = agent.run_logs(self.job(service="web"))
        self.assertNotIn("── api", r["output"])
        self.assertEqual([x.split()[-1] for x in calls()[1:]], ["infra-shop-pr-7-web-1"])

    def test_refuses_bad_requests(self):
        for job in (self.job(lines=5000), self.job(service="../x"), {"app": "Shop!", "env": "pr-7", "params": {"lines": 300}}):
            self.assertEqual(agent.run_logs(job)["status"], "failed")
        self.assertEqual(calls(), [])


class FailedDeploy(unittest.TestCase):
    """A failed deploy carries the app's output (secrets blanked); a successful one doesn't."""
    def run_job(self, exit_code):
        cli = os.path.join(TMP, "fake-infra")
        with open(cli, "w") as f:
            f.write(f"#!/bin/sh\necho deploying\nexit {exit_code}\n")
        os.chmod(cli, stat.S_IRWXU)
        sent, saved = [], (agent.CLI, agent.call, agent.command_for, agent.read_meta, agent.db_status)
        agent.CLI, agent.call = cli, lambda method, path, body, key: sent.append(body)
        agent.command_for = lambda job: (["deploy"], None)
        agent.read_meta, agent.db_status = (lambda app, env: {}), (lambda app, env: None)
        try:
            agent.run({"id": "j1", "action": "deploy", "app": "shop", "env": "pr-7"}, key=None)
        finally:
            agent.CLI, agent.call, agent.command_for, agent.read_meta, agent.db_status = saved
        calls()
        return sent[-1]

    def test_failed_deploy_keeps_app_output(self):
        r = self.run_job(1)
        self.assertEqual(r["status"], "failed")
        self.assertIn("hello from infra-shop-pr-7-api-1", r["app_logs"])
        self.assertNotIn("s3cr3t-jwt-value", r["app_logs"])

    def test_successful_deploy_sends_none(self):
        r = self.run_job(0)
        self.assertEqual(r["status"], "succeeded")
        self.assertNotIn("app_logs", r)


if __name__ == "__main__":
    unittest.main()
