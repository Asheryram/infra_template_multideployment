import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENTS_MD, INFRA_YML, WORKFLOW_YML, fill, initScript } from "../lib/starter.ts";

test("the starter files are filled in and name the hosted pipeline", () => {
  const y = fill(INFRA_YML, { app: "my-shop", owner: "Kofi-Dev" });
  assert.match(y, /^name: my-shop\b/m);
  assert.match(y, /image: ghcr\.io\/kofi-dev\/my-shop\b/);       // registries want lowercase
  assert.doesNotMatch(y + fill(WORKFLOW_YML, { app: "a", owner: "b" }) + fill(AGENTS_MD, { app: "a", owner: "b" }), /__[A-Z]+__/);
  assert.match(fill(WORKFLOW_YML, { app: "a", owner: "b" }), /uses: Asheryram\/infra_template_multideployment\/\.github\/workflows\/shiplet\.yml@shiplet-v1/);
  assert.match(WORKFLOW_YML, /id-token: write/);
});

test("init.sh writes the files from the git remote, keeps existing ones, and is valid bash", () => {
  const dir = mkdtempSync(join(tmpdir(), "init-")), script = join(dir, "init.sh");
  writeFileSync(script, initScript());
  execFileSync("bash", ["-n", script]);
  const repo = join(dir, "repo");
  execFileSync("bash", ["-c", `mkdir -p "${repo}" && cd "${repo}" && git init -q && git remote add origin https://github.com/Ama/Cool_App.git`]);
  const out = execFileSync("bash", [script], { cwd: repo, encoding: "utf8" });
  assert.match(out, /Shiplet app "cool-app"/);
  assert.match(readFileSync(join(repo, ".infradeploy/infra.yml"), "utf8"), /image: ghcr\.io\/ama\/cool-app/);
  assert.ok(existsSync(join(repo, ".github/workflows/shiplet.yml")));
  writeFileSync(join(repo, ".infradeploy/infra.yml"), "name: mine\n");
  assert.match(execFileSync("bash", [script, "--app", "other"], { cwd: repo, encoding: "utf8" }), /kept {5}\.infradeploy\/infra\.yml/);
  assert.equal(readFileSync(join(repo, ".infradeploy/infra.yml"), "utf8"), "name: mine\n");
  assert.equal((readFileSync(join(repo, "AGENTS.md"), "utf8").match(/Deploying \(Shiplet\)/g) ?? []).length, 1);
  assert.throws(() => execFileSync("bash", [script, "--app", "Bad_Name"], { cwd: repo, stdio: "pipe" }));
});
