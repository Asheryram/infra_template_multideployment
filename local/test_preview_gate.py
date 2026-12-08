#!/usr/bin/env python3
"""Preview gate (agent/agent.py Gate), without a server: passes are signed by the control plane's real code
(control-plane/lib/passes.ts, in Node) and checked by the gate's Python.

  * a valid pass on /_infra/auth sets a host-only cookie and returns to the page; the cookie then lets requests through;
  * no pass → sent to the control plane to sign in, with this server/app/env/host;
  * a pass for another host, server, app or environment, an expired, tampered or unsigned pass, an unknown host or plain
    http are all refused; open redirects through rd are neutralised.

Needs node + control-plane/node_modules and python3-cryptography. Run: python3 local/test_preview_gate.py
"""
import base64, json, os, subprocess, sys, tempfile, time, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CP = os.path.join(ROOT, "control-plane")
sys.path.insert(0, os.path.join(ROOT, "agent"))
import agent  # noqa: E402

SERVER = "5e1f0c2a-0000-4000-8000-000000000001"
HOST = "shop-pr-7.apps.example.com"


def node(js, *args):
    code = "const secret = 'k'.repeat(44); process.env.AUTH_SECRET = secret; process.env.PUBLIC_URL = 'https://cp.example';" \
           "const m = await import('./lib/passes.ts'); const a = JSON.parse(process.argv[1]);" + js
    return subprocess.check_output(["npx", "--no-install", "tsx", "--input-type=module", "-e", code, json.dumps(list(args))],
                                   cwd=CP, text=True).strip()


def sign(host=HOST, server=SERVER, app="shop", env="pr-7"):
    return node("process.stdout.write(await m.issuePass({serverId: a[0], host: a[1], app: a[2], env: a[3], login: 'kofi'}))",
                server, host, app, env)


def agent_token(env="", app="shop", server=SERVER, jti="11111111-1111-4111-8111-111111111111", days=30):
    return node("process.stdout.write(await m.issueAgentToken({serverId: a[0], app: a[1], env: a[2], name: 'e2e bot', jti: a[3],"
                " expires: new Date(Date.now() + a[4] * 86400000)}))", server, app, env, jti, days)


class GateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp(prefix="gate-")
        for app, env, url in (("shop", "pr-7", f"https://{HOST}"), ("shop", "prod", "https://shop.apps.example.com"),
                              ("blog", "pr-1", "https://blog-pr-1.apps.example.com")):
            os.makedirs(os.path.join(cls.root, app, env))
            with open(os.path.join(cls.root, app, env, "meta.env"), "w") as f:
                f.write(f"URL='{url}'\nURLS='app={url}'\n")
        jwks = json.loads(node("process.stdout.write(JSON.stringify(await m.jwks()))"))
        cls.gate = agent.Gate(SERVER, "https://cp.example", deploy_root=cls.root)
        cls.gate.keys = {k["kid"]: agent.jwk_to_key(k) for k in jwks["keys"]}
        cls.gate.keys_at = time.time()
        cls.gate.load_keys = lambda force=False: None          # no network in tests
        cls.good = sign()
        cls.gate.load_revoked = lambda: None
        cls.gate.revoked = set()

    def ask(self, uri="/", cookie=None, host=HOST, proto="https", token=None):
        h = {"X-Forwarded-Host": host, "X-Forwarded-Uri": uri, "X-Forwarded-Proto": proto}
        if token:
            h["X-Preview-Token"] = token
        return self.gate.decide(h, {agent.COOKIE: cookie} if cookie else {})

    def test_sign_in_round_trip(self):
        st, h = self.ask("/cart?x=1")
        self.assertEqual(st, 302)
        self.assertTrue(h["Location"].startswith("https://cp.example/preview-auth?"))
        self.assertIn(f"server={SERVER}", h["Location"]); self.assertIn("env=pr-7", h["Location"]); self.assertIn("rd=%2Fcart%3Fx%3D1", h["Location"])
        st, h = self.ask(f"/_infra/auth?pass={self.good}&rd=%2Fcart%3Fx%3D1")
        self.assertEqual((st, h["Location"]), (302, f"https://{HOST}/cart?x=1"))
        c = h["Set-Cookie"]
        for part in (f"{agent.COOKIE}={self.good}", "Secure", "HttpOnly", "SameSite=Lax", "Path=/"):
            self.assertIn(part, c)
        self.assertNotIn("Domain=", c)                          # host-only: never shared with other previews
        st, h = self.ask("/cart", cookie=self.good)
        self.assertEqual((st, h["X-Forwarded-User"]), (200, "kofi"))

    def test_passes_only_work_where_they_were_issued(self):
        for bad in (sign(host="blog-pr-1.apps.example.com"), sign(server="5e1f0c2a-0000-4000-8000-000000000002"),
                    sign(app="blog"), sign(env="prod")):
            self.assertEqual(self.ask("/", cookie=bad)[0], 302)            # treated as no pass: sign in again
            self.assertEqual(self.ask(f"/_infra/auth?pass={bad}")[0], 403)

    def test_forged_and_expired_passes(self):
        h, p, s = self.good.split(".")
        claims = json.loads(base64.urlsafe_b64decode(p + "=="))
        claims["sub"] = "mallory"
        forged = h + "." + base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=") + "." + s
        none_alg = base64.urlsafe_b64encode(b'{"alg":"none","kid":"x"}').decode().rstrip("=") + "." + p + "."
        for bad in (forged, none_alg, self.good[:-4] + "AAAA", "garbage"):
            self.assertEqual(self.ask("/", cookie=bad)[0], 302)
            self.assertEqual(self.ask(f"/_infra/auth?pass={bad}")[0], 403)
        with self.assertRaises(ValueError):
            agent.verify_pass(self.good, self.gate.keys, now=time.time() + 2 * 3600)

    def test_unknown_hosts_plain_http_and_open_redirects(self):
        self.assertEqual(self.ask("/", host="evil.example.com")[0], 403)
        self.assertEqual(self.ask("/", cookie=self.good, proto="http")[0], 403)
        for rd in ("//evil.example.com/x", "https://evil.example.com", "/\\\\evil.example.com"):
            st, h = self.ask(f"/_infra/auth?pass={self.good}&rd={rd}")
            self.assertEqual((st, h["Location"]), (302, f"https://{HOST}/"), rd)


class PublicPreviews(GateTest):
    """An admin opened a preview to everyone until a time: no sign-in until then, and only for that preview."""
    def test_open_until_a_time(self):
        from datetime import datetime, timedelta, timezone
        soon = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
        past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
        agent.DEPLOY_ROOT = self.root
        try:
            agent.write_public("shop", {"pr-7": soon, "prod": soon})       # prod is never opened
            self.assertEqual(self.ask("/")[0], 200)
            self.assertEqual(self.ask("/", host="shop.apps.example.com")[0], 302)
            self.assertFalse(os.path.exists(os.path.join(self.root, "shop", "prod", agent.PUBLIC_FILE)))
            self.assertEqual(self.ask("/", host="blog-pr-1.apps.example.com")[0], 302)   # other previews stay closed
            agent.write_public("shop", {"pr-7": past})                     # expired: closed again
            self.assertEqual(self.ask("/")[0], 302)
            agent.write_public("shop", {"pr-7": soon})
            with open(os.path.join(self.root, "shop", "pr-7", agent.PUBLIC_FILE), "w") as f:
                f.write(str(int(time.time()) - 5))                         # the gate checks the time itself
            self.assertEqual(self.ask("/")[0], 302)
            agent.write_public("shop", {})                                 # closed now: marker gone
            self.assertFalse(os.path.exists(os.path.join(self.root, "shop", "pr-7", agent.PUBLIC_FILE)))
        finally:
            agent.write_public("shop", {})


class AgentTokens(GateTest):
    def test_tokens(self):
        any_preview, only_pr7 = agent_token(), agent_token(env="pr-7", jti="22222222-2222-4222-8222-222222222222")
        self.assertEqual(self.ask(token=any_preview), (200, {"X-Forwarded-User": "token:e2e bot"}))
        self.assertEqual(self.ask(token=only_pr7)[0], 200)
        self.assertEqual(self.ask(token=agent_token(env="pr-3,pr-7,pr-9"))[0], 200)   # several chosen previews
        for bad in (agent_token(env="pr-3,pr-9"), agent_token(env="pr-70"), agent_token(env="pr-7x,pr-1"), agent_token(app="blog"), agent_token(server="5e1f0c2a-0000-4000-8000-000000000002"),
                    agent_token(env="pr-8"), self.good, "garbage"):
            self.assertEqual(self.ask(token=bad)[0], 401)           # a person's pass isn't a token, nor the other way round
        self.assertEqual(self.ask(cookie=any_preview)[0], 302)
        self.gate.revoked = {"11111111-1111-4111-8111-111111111111"}
        self.assertEqual(self.ask(token=any_preview)[0], 401)
        self.assertEqual(self.ask(token=only_pr7)[0], 200)
        self.gate.revoked = None                                    # no revocation list yet: fail closed
        self.assertEqual(self.ask(token=only_pr7)[0], 503)
        self.gate.revoked = set()


if __name__ == "__main__":
    unittest.main(verbosity=2)
