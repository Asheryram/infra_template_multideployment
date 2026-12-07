import { test } from "node:test";
import assert from "node:assert/strict";
import { bytes, clean, risk } from "../lib/metrics.ts";

test("an agent's readings are rebuilt field by field: unknown fields dropped, types forced, values clamped", () => {
  const m = clean({
    agent: "0.4.8<script>", extra: "dropped", host: { cpu_pct: 250, cpus: 4, load: [0.5, "x", 2, 9], mem_total: 8e9, mem_used: -5,
      disk_total: 1e11, disk_used: 5e10, password: "nope" },
    containers: Array.from({ length: 50 }, (_, i) => ({ name: `c${i}\u0000‮`, cpu_pct: "9", mem: i })),
    databases: { disk: { used_pct: 93, free_bytes: 1e9, low: "yes" }, preview_max_bytes: 2 ** 31, other_bytes: 5,
      databases: [{ app: "shop", env: "pr-3", name: "shop_pr_3", bytes: 123, frozen: "readonly over 2048 MB", url: "postgres://u:p@h/d" },
                  { name: "bad name; DROP", bytes: 1 }] },
  });
  assert.equal(m.agent, "0.4.8<script>");                  // text only: rendered escaped by React, never as HTML
  assert.equal(m.host!.cpu_pct, 100);
  assert.equal(m.host!.mem_used, 0);
  assert.deepEqual(m.host!.load, [0.5, 0, 2]);
  assert.equal((m.host as Record<string, unknown>).password, undefined);
  assert.equal(m.containers.length, 12);
  assert.equal(m.containers[0].name, "c0");               // control and direction characters stripped
  assert.equal(m.containers[0].cpu_pct, 0);
  assert.equal(m.databases!.disk.low, false);              // only a real true counts
  assert.equal(m.databases!.databases.length, 1);          // a name that isn't a database name is dropped
  assert.equal((m.databases!.databases[0] as Record<string, unknown>).url, undefined);
  assert.equal(JSON.stringify(m).includes("postgres://"), false);
  assert.deepEqual(clean("garbage"), { agent: "", host: null, containers: [], docker_disk: [], databases: null });
});

test("the fullest server comes first; a silent one counts as worst", () => {
  const now = new Date();
  const s = (cpu: number, mem: number, disk: number, at: Date | null = now) => ({ metrics_at: at,
    metrics: clean({ host: { cpu_pct: cpu, cpus: 2, load: [], mem_total: 100, mem_used: mem, disk_total: 100, disk_used: disk } }) });
  assert.equal(risk(s(10, 20, 91)), 91);
  assert.equal(risk(s(97, 20, 30)), 97);
  assert.equal(risk(s(1, 1, 1, new Date(Date.now() - 11 * 60_000))), 200);
  assert.equal(risk({ metrics: null, metrics_at: null }), 200);
});

test("sizes read like people write them", () => {
  assert.equal(bytes(0), "0 B");
  assert.equal(bytes(1536), "2 KB");
  assert.equal(bytes(5 * 1024 ** 3), "5.0 GB");
});
