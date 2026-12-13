#!/usr/bin/env python3
"""The agent's job poll against a fake control plane, without a server or extra packages:

  * every poll says `X-Agent-Poll: short`, so a control plane that knows short polls answers at once;
  * after an empty answer the agent waits what Retry-After says (bounded to 0..60 s), and an older control plane that
    sends no Retry-After (it held the request itself) gets asked again at once, as before.

Run: python3 local/test_agent_poll.py
"""
import http.server, os, sys, threading, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "agent"))
import agent  # noqa: E402

SEEN = []


class FakeCP(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        SEEN.append(dict(self.headers))
        self.send_response(204)
        if self.headers.get("X-Agent-Poll") == "short":
            self.send_header("Retry-After", "7")
        self.end_headers()

    def log_message(self, *_):
        pass


class Poll(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.HTTPServer(("127.0.0.1", 0), FakeCP)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        agent.CP = f"http://127.0.0.1:{cls.srv.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_short_poll_header_and_wait(self):
        status, body, h = agent.call("POST", "/api/v1/agent/jobs/next", {}, "ia_" + "x" * 24,
                                     extra_headers={"X-Agent-Poll": "short"}, want_headers=True)
        self.assertEqual((status, body), (204, None))
        self.assertEqual(SEEN[-1].get("X-Agent-Poll"), "short")
        self.assertEqual(SEEN[-1].get("X-Agent-Version"), agent.VERSION)
        self.assertEqual(agent.poll_wait(h), 7)

    def test_plain_call_unchanged(self):
        self.assertEqual(agent.call("POST", "/api/v1/agent/jobs/next", {}, "ia_" + "x" * 24), (204, None))

    def test_wait_bounds(self):
        self.assertEqual(agent.poll_wait({}), 0)                      # older control plane: ask again at once
        self.assertEqual(agent.poll_wait({"Retry-After": "999"}), 60)
        self.assertEqual(agent.poll_wait({"Retry-After": "-5"}), 0)
        self.assertEqual(agent.poll_wait({"Retry-After": "soon"}), 0)


if __name__ == "__main__":
    unittest.main()
