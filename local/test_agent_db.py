#!/usr/bin/env python3
"""Agent database jobs, without a server:

  * a dump encrypted by the dashboard's real browser code (control-plane/lib/client/seal.ts sealFile, run in Node's
    WebCrypto) is decrypted by the agent byte for byte, across several chunks;
  * a tampered, truncated, reordered or re-targeted upload is refused;
  * db_command refuses everything the dashboard must never be able to ask for (wiping or seeding prod, bad names,
    uploads from anywhere but the control plane's storage, http links).

Needs node + control-plane/node_modules and python3-cryptography. Run: python3 local/test_agent_db.py
"""
import hashlib, io, json, os, subprocess, sys, tempfile, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CP = os.path.join(ROOT, "control-plane")
TMP = tempfile.mkdtemp(prefix="agent-db-")
os.environ["INFRA_ENV_FILE"] = os.path.join(TMP, "etc", "infra.env")
os.environ["INFRA_AGENT_ENC_KEY_FILE"] = os.path.join(TMP, "etc", "agent-enc.pem")
os.environ["INFRA_STATE_DIR"] = os.path.join(TMP, "state")
os.makedirs(os.path.join(TMP, "etc"))
os.makedirs(os.path.join(TMP, "state", "incoming"))
sys.path.insert(0, os.path.join(ROOT, "agent"))
import agent  # noqa: E402

PROJECT = "11111111-2222-3333-4444-555555555555"


def browser_seal_file(pem, path, aad):
    code = ("import { sealFile } from './lib/client/seal.ts'; import fs from 'node:fs';"
            "const [pem, path, aad, out] = JSON.parse(process.argv[1]);"
            "sealFile(pem, new Blob([fs.readFileSync(path)]), aad).then(async (b) => fs.writeFileSync(out, Buffer.from(await b.arrayBuffer())));")
    out = path + ".enc"
    subprocess.check_call(["npx", "--no-install", "tsx", "-e", code, json.dumps([pem, path, aad, out])], cwd=CP)
    with open(out, "rb") as f:
        return f.read()


def decrypt(priv, data, aad):
    out = io.BytesIO()
    agent.decrypt_upload(priv, aad)(io.BytesIO(data), out)
    return out.getvalue()


class Uploads(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv = agent.enc_key()
        cls.pem = agent.public_pem(cls.priv)
        cls.plain = os.urandom(8 * 1024 * 1024 * 2 + 12345)          # three chunks, the last one short
        cls.path = os.path.join(TMP, "dump.bin")
        with open(cls.path, "wb") as f:
            f.write(cls.plain)
        cls.aad = f"{PROJECT}/upload/u1"
        cls.sealed = browser_seal_file(cls.pem, cls.path, cls.aad)

    def test_round_trip(self):
        self.assertEqual(hashlib.sha256(decrypt(self.priv, self.sealed, self.aad)).hexdigest(), hashlib.sha256(self.plain).hexdigest())

    def test_wrong_target_is_refused(self):
        with self.assertRaises(Exception):
            decrypt(self.priv, self.sealed, f"{PROJECT}/upload/u2")

    def chunks(self):
        header, rest = self.sealed.split(b"\n", 1)
        out = []
        while rest:
            n = int.from_bytes(rest[:4], "big")
            out.append(rest[:5 + n]); rest = rest[5 + n:]
        return header + b"\n", out

    def test_truncation_is_refused(self):
        header, cs = self.chunks()
        self.assertEqual(len(cs), 3)
        with self.assertRaises(ValueError):                         # last chunk dropped: never saw last=1
            decrypt(self.priv, header + b"".join(cs[:2]), self.aad)
        with self.assertRaises(ValueError):
            decrypt(self.priv, self.sealed[:-10], self.aad)

    def test_reordering_and_tampering_are_refused(self):
        header, cs = self.chunks()
        with self.assertRaises(Exception):
            decrypt(self.priv, header + cs[1] + cs[0] + cs[2], self.aad)
        bad = bytearray(self.sealed); bad[len(header) + 100] ^= 1
        with self.assertRaises(Exception):
            decrypt(self.priv, bytes(bad), self.aad)
        with self.assertRaises(ValueError):                         # junk after the end
            decrypt(self.priv, self.sealed + b"x", self.aad)


class Commands(unittest.TestCase):
    n = 0

    def cmd(self, **params):
        Commands.n += 1
        return agent.db_command({"id": f"j{Commands.n}", "app": "shop", "project_id": PROJECT, "params": params}, None)

    def test_refused_requests_leave_no_files(self):
        with self.assertRaises(ValueError):
            self.cmd(op="template", source="nowhere", scrub="SELECT 1")
        self.assertEqual([d for d in os.listdir(os.path.join(TMP, "state", "incoming")) if d == f"db-j{Commands.n}"], [])

    def test_allowed(self):
        steps, _ = self.cmd(op="create", env="pr-3")
        self.assertEqual([s[0] for s in steps], [["db", "create", "shop", "pr-3"], ["redeploy", "shop", "pr-3"]])
        steps, _ = self.cmd(op="seed", env="staging", **{"from": "develop"}, db="api:DATABASE_URL")
        self.assertNotIn("--allow-prod", steps[0][0])
        self.assertIn("api:DATABASE_URL", steps[0][0])
        steps, _ = self.cmd(op="reset", env="pr-3")                         # preview rebuilt from the cleaned template
        self.assertEqual([s[0] for s in steps], [["db", "wipe", "shop", "pr-3"], ["db", "create", "shop", "pr-3"], ["redeploy", "shop", "pr-3"]])
        steps, work = self.cmd(op="template", source="env", **{"from": "staging"}, scrub="UPDATE users SET email = 'x';")
        self.assertIn("--scrub", steps[0][0])
        self.assertTrue(os.path.isfile(steps[0][0][steps[0][0].index("--scrub") + 1]))

    def test_refused(self):
        for p in [dict(op="wipe", env="prod"), dict(op="seed", env="prod", **{"from": "staging"}),
                  dict(op="seed", env="pr-1", **{"from": "pr-1"}), dict(op="create", env="../x"),
                  dict(op="seed", env="staging", **{"from": "prod"}),           # raw production data: never
                  dict(op="seed", env="pr-2", **{"from": "staging"}),            # into a preview: use reset
                  dict(op="reset", env="staging"), dict(op="reset", env="prod"),
                  dict(op="create", env="pr-1", db="bad id"), dict(op="drop-tables", env="pr-1"),
                  dict(op="template", source="upload", upload_url="https://evil.example.com/x"),
                  dict(op="template", source="nowhere")]:
            with self.assertRaises(ValueError, msg=p):
                self.cmd(**p)

    def test_upload_host_and_https_only(self):
        enc = (agent.enc_key(), "k1")
        job = {"id": "j9", "app": "shop", "project_id": PROJECT,
               "params": {"op": "template", "source": "upload", "upload_url": "https://abc.public.blob.vercel-storage.com.evil.io/x", "key_id": "k1"}}
        with self.assertRaises(ValueError):
            agent.db_command(job, enc)
        with self.assertRaises(ValueError):
            agent._download("http://example.com/dump", os.path.join(TMP, "x"))

    def test_settings_never_include_prod(self):
        self.cmd(op="settings", auto_create=["preview", "prod", "staging"])
        with open(os.path.join(TMP, "state", "db-settings", "shop.env")) as f:
            self.assertIn("AUTO_CREATE=preview,staging\n", f.read())



class Status(unittest.TestCase):
    """Database status travels with every database job (and deploy), without the connection URL."""

    def setUp(self):
        self.cli = os.path.join(TMP, "fake-infra")
        with open(self.cli, "w") as f:
            f.write("""#!/bin/sh
echo "$@" >> "$0.calls"
[ "$4" = "nope-env" ] && exit 3
case "$1 $2" in
  "db info") echo 'log line'; echo '{"databases":[{"id":"web:DATABASE_URL","name":"shop_pr_3","created":true,"exists":true,"wiped":false,"size":"8 MB","url":"postgres://shop_pr_3:SECRET@pg/shop_pr_3","origin":"preview-data","origin_at":"2026-12-07T15:00:00Z"}]}' ;;
  "db wipe") echo wiped ;;
  "db create") echo created ;;
  "redeploy shop") echo redeployed ;;
  *) exit 3 ;;
esac
""")
        os.chmod(self.cli, 0o755)
        self.old, agent.CLI = agent.CLI, self.cli

    def tearDown(self):
        agent.CLI = self.old

    def test_reset_reports_the_new_state_without_secrets(self):
        r = agent.run_db({"id": "j-status", "app": "shop", "project_id": PROJECT, "requested_by": "user:a",
                          "params": {"op": "reset", "env": "pr-3"}}, None)
        self.assertEqual(r["status"], "succeeded")
        d = r["result"]["databases"][0]
        self.assertEqual((d["origin"], d["origin_at"], d["size"]), ("preview-data", "2026-12-07T15:00:00Z", "8 MB"))
        self.assertNotIn("url", d)
        self.assertNotIn("SECRET", json.dumps(r))
        with open(self.cli + ".calls") as f:
            self.assertEqual(f.read().splitlines()[-1], "db info shop pr-3 --json")

    def test_unreadable_status_is_simply_left_out(self):
        self.assertIsNone(agent.db_status("shop", "nope-env"))       # the CLI fails: no status, no error


class PullToken(unittest.TestCase):
    """The workflow's token logs in a throwaway Docker config, through stdin, never the command line."""

    def setUp(self):
        self.bin = os.path.join(TMP, "bin"); os.makedirs(self.bin, exist_ok=True)
        with open(os.path.join(self.bin, "docker"), "w") as f:
            f.write('#!/bin/sh\necho "argv=$* config=$DOCKER_CONFIG stdin=$(cat)" >> "%s/docker.calls"\n[ "$4" = x-access-token ] || exit 1\n' % TMP)
        os.chmod(os.path.join(self.bin, "docker"), 0o755)
        self.path = os.environ["PATH"]; os.environ["PATH"] = self.bin + ":" + self.path

    def tearDown(self):
        os.environ["PATH"] = self.path

    def test_login_is_private_and_scoped(self):
        tok = "ghs_" + "a" * 36
        d = agent.pull_login(tok)
        self.assertTrue(d and os.path.isdir(d))
        self.assertEqual(os.stat(d).st_mode & 0o777, 0o700)
        with open(os.path.join(TMP, "docker.calls")) as f:
            call = f.read().splitlines()[-1]
        self.assertIn(f"config={d}", call)
        self.assertIn(f"stdin={tok}", call)
        self.assertNotIn(tok, call.split(" config=")[0])                # not in argv
        self.assertIsNone(agent.pull_login("not-a-github-token"))
        self.assertIsNone(agent.pull_login(None))

if __name__ == "__main__":
    unittest.main(verbosity=2)
