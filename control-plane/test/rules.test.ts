import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRequest, envClass } from "../lib/rules.ts";

const p = { app: "shop", repo: "acme/shop", envs: "preview,develop,staging,prod", prod_branch: "main" };
const bundle = Buffer.from("x").toString("base64");
const deploy = (env: string, extra = {}) => ({ action: "deploy", env, tag: "sha-abc", branch: "feat/x", commit: "abc123", bundle, ...extra });

test("env classes", () => {
  assert.equal(envClass("pr-12"), "preview");
  assert.equal(envClass("prod"), "prod");
});

test("a preview deploy from a PR is allowed", () => {
  assert.equal(checkRequest(p, deploy("pr-3"), "refs/pull/3/merge"), null);
});

test("prod only from the production branch, judged by the signed ref, not the body", () => {
  assert.deepEqual(checkRequest(p, deploy("prod", { branch: "main" }), "refs/pull/3/merge")?.[0], 403);
  assert.deepEqual(checkRequest(p, deploy("prod"), "refs/heads/feature"), [403, "prod deploys only from branch main"]);
  assert.equal(checkRequest(p, deploy("prod"), "refs/heads/main"), null);
});

test("environments the project doesn't allow are refused", () => {
  assert.equal(checkRequest({ ...p, envs: "preview" }, deploy("staging"), "refs/heads/main")?.[0], 403);
});

test("only previews can be destroyed", () => {
  assert.equal(checkRequest(p, { action: "destroy", env: "pr-4" }, "refs/pull/4/merge"), null);
  assert.equal(checkRequest(p, { action: "destroy", env: "prod" }, "refs/heads/main")?.[0], 403);
});

test("shape checks", () => {
  assert.equal(checkRequest(p, deploy("Bad Env"), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { tag: "a b" }), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { branch: "x;rm -rf /" }), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { bundle: "" }), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { bundle: "x".repeat(300 * 1024) }), "")?.[0], 400);
  assert.equal(checkRequest(p, { action: "rm", env: "pr-1" }, "")?.[0], 400);
});
