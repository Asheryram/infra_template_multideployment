#!/usr/bin/env python3
"""Agent variables & secrets, end to end without a server:

  * a secret sealed by the dashboard's real browser code (control-plane/lib/client/seal.ts, run in Node's WebCrypto)
    is opened by the agent and written to the right env file;
  * a sealed value copied to another variable, project or key is refused;
  * hand-made files on the server are never touched; managed files of emptied scopes are removed;
  * values are written so Docker Compose reads them literally.

Needs node + npx tsx (control-plane/node_modules) and python3-cryptography. Run: python3 local/test_agent_vars.py
"""
import json, os, subprocess, sys, tempfile, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CP = os.path.join(ROOT, "control-plane")
TMP = tempfile.mkdtemp(prefix="agent-vars-")
os.environ["INFRA_ENV_FILE"] = os.path.join(TMP, "etc", "infra.env")
os.environ["INFRA_AGENT_ENC_KEY_FILE"] = os.path.join(TMP, "etc", "agent-enc.pem")
os.makedirs(os.path.join(TMP, "etc"))
SECRETS = os.path.join(TMP, "secrets")
with open(os.environ["INFRA_ENV_FILE"], "w") as f:
    f.write(f"SECRETS_ROOT='{SECRETS}'\n")
sys.path.insert(0, os.path.join(ROOT, "agent"))
import agent  # noqa: E402

PROJECT = "11111111-2222-3333-4444-555555555555"


def browser_seal(pem, value, aad):
    """Seal exactly as the dashboard does: the TypeScript module, in Node's WebCrypto."""
    code = ("import { seal } from './lib/client/seal.ts';"
            "const [pem, value, aad] = JSON.parse(process.argv[1]);"
            "seal(pem, value, aad).then((s) => process.stdout.write(s));")
    return subprocess.check_output(["npx", "--no-install", "tsx", "-e", code, json.dumps([pem, value, aad])], cwd=CP, text=True)


class AgentVars(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv = agent.enc_key()
        cls.pem = agent.public_pem(cls.priv)
        cls.key_id = "k1"

    def job(self, vars_, app="shop"):
        return {"id": "j", "app": app, "project_id": PROJECT, "vars": {"version": 3, "vars": vars_}}

    def secret(self, scope, name, value, aad=None):
        return {"scope": scope, "name": name, "secret": True, "key_id": self.key_id,
                "sealed": browser_seal(self.pem, value, aad or f"{PROJECT}/{scope}/{name}")}

    def read(self, scope, app="shop"):
        with open(os.path.join(SECRETS, app, f"{scope}.env")) as f:
            return f.read()

    def test_1_key_is_private_and_stable(self):
        self.assertEqual(os.stat(os.environ["INFRA_AGENT_ENC_KEY_FILE"]).st_mode & 0o777, 0o600)
        self.assertEqual(agent.public_pem(agent.enc_key()), self.pem)        # loaded, not regenerated

    def test_2_browser_sealed_secret_reaches_the_env_file(self):
        ok, report = agent.write_vars(self.job([
            self.secret("prod", "STRIPE_KEY", "sk_live_$abc"),
            {"scope": "prod", "name": "LOG_LEVEL", "secret": False, "value": "info"},
            {"scope": "preview", "name": "GREETING", "secret": False, "value": "it's $HOME"},   # ' and $ → refused
            {"scope": "preview", "name": "NOTE", "secret": False, "value": "it's fine"},
            {"scope": "pr-12", "name": "VERSION", "secret": False, "value": "2-beta"},           # one pull request only
            self.secret("pr-12.api", "FEATURE_KEY", "k"),
            {"scope": "pr-0", "name": "X", "secret": False, "value": "1"},                       # not a PR number → skipped
        ]), self.priv, self.key_id)
        self.assertIn("VERSION='2-beta'", self.read("pr-12"))
        self.assertIn("FEATURE_KEY='k'", self.read("pr-12.api"))
        self.assertFalse(os.path.exists(os.path.join(SECRETS, "shop", "pr-0.env")))
        prod = self.read("prod")
        self.assertTrue(prod.startswith(agent.MANAGED))
        self.assertIn("STRIPE_KEY='sk_live_$abc'", prod)                    # literal: $ not expanded by compose
        self.assertIn("LOG_LEVEL='info'", prod)
        self.assertIn('NOTE="it\'s fine"', self.read("preview"))
        self.assertFalse(ok)
        self.assertIn("GREETING", report)
        self.assertNotIn("sk_live", report)                                  # values never in the job output
        mode = os.stat(os.path.join(SECRETS, "shop", "prod.env")).st_mode & 0o777
        self.assertEqual(mode, 0o660)

    def test_3_sealed_value_cannot_be_moved(self):
        moved = self.secret("prod", "STRIPE_KEY", "sk_live_x")
        moved["name"] = "OTHER"                                              # same ciphertext, different variable
        other_project = self.secret("prod", "TOKEN", "t", aad="99999999-2222-3333-4444-555555555555/prod/TOKEN")
        old_key = dict(self.secret("staging", "A", "a"), key_id="k0")
        ok, report = agent.write_vars(self.job([moved, other_project, old_key]), self.priv, self.key_id)
        self.assertFalse(ok)
        for n in ("OTHER", "TOKEN", "A"):
            self.assertIn(n, report)
        self.assertIn("earlier key", report)

    def test_4_hand_made_files_are_left_alone_and_empty_scopes_removed(self):
        d = os.path.join(SECRETS, "blog")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "staging.env"), "w") as f:
            f.write("MANUAL=1\n")
        agent.write_vars(self.job([{"scope": "develop", "name": "X", "secret": False, "value": "1"}], app="blog"), self.priv, self.key_id)
        ok, report = agent.write_vars(self.job([{"scope": "staging", "name": "Y", "secret": False, "value": "2"}], app="blog"), self.priv, self.key_id)
        self.assertFalse(ok)
        self.assertEqual(self.read("staging", "blog"), "MANUAL=1\n")          # untouched
        self.assertFalse(os.path.exists(os.path.join(d, "develop.env")))   # managed + no longer used → removed
        self.assertIn("made by hand", report)

    def test_5_bad_names_are_skipped(self):
        ok, report = agent.write_vars(self.job([{"scope": "../etc", "name": "X", "secret": False, "value": "1"},
                                                {"scope": "prod", "name": "BAD NAME", "secret": False, "value": "1"}],
                                               app="evil"), self.priv, self.key_id)
        self.assertFalse(ok)
        self.assertEqual(os.listdir(os.path.join(SECRETS, "evil")), [])
        with self.assertRaises(ValueError):
            agent.write_vars(self.job([], app="../x"), self.priv, self.key_id)



class Registry(unittest.TestCase):
    """The private registry login reaches the server sealed, is written for registry_login, and can be taken back."""

    @classmethod
    def setUpClass(cls):
        cls.priv = agent.enc_key()
        cls.pem = agent.public_pem(cls.priv)
        agent.STATE_DIR = os.path.join(TMP, "state")

    def job(self, registry):
        return {"id": "j", "app": "shop", "project_id": PROJECT, "vars": {"version": 4, "vars": [], "registry": registry}}

    def reg(self, token, aad=None, **kw):
        return {"host": "docker.io", "user": "kofi", "key_id": "k1",
                "sealed": browser_seal(self.pem, token, aad or f"{PROJECT}/registry/token"), **kw}

    def test_written_used_and_removed(self):
        path = os.path.join(TMP, "state", "registry", "shop.env")
        ok, report = agent.write_vars(self.job(self.reg("dckr_pat_abc123")), self.priv, "k1")
        self.assertTrue(ok, report)
        with open(path) as f:
            text = f.read()
        self.assertIn("REGISTRY='docker.io'", text)
        self.assertIn("REGISTRY_USER='kofi'", text)
        self.assertIn("REGISTRY_TOKEN='dckr_pat_abc123'", text)
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o640)
        self.assertNotIn("dckr_pat", report)                               # never in the job output
        # what registry_login reads back, through bash, as deploy does
        got = subprocess.check_output(["bash", "-c", '( set +u; . "$1"; printf "%s|%s|%s" "$REGISTRY" "$REGISTRY_USER" "$REGISTRY_TOKEN" )', "_", path], text=True)
        self.assertEqual(got, "docker.io|kofi|dckr_pat_abc123")
        ok, report = agent.write_vars(self.job(None), self.priv, "k1")
        self.assertTrue(ok)
        self.assertFalse(os.path.exists(path))
        self.assertIn("removed", report)

    def test_refused(self):
        for bad in (self.reg("x", aad="99999999-2222-3333-4444-555555555555/registry/token"),   # sealed for another project
                    self.reg("it's"),                                                          # can't be stored literally
                    self.reg("t", host="evil host;rm"), self.reg("t", user="a b"), self.reg("t", key_id="old")):
            ok, report = agent.write_vars(self.job(bad), self.priv, "k1")
            self.assertFalse(ok, bad)
            self.assertIn("registry login: not written", report)

if __name__ == "__main__":
    unittest.main(verbosity=2)
