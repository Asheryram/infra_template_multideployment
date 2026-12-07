import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRequest, checkTracking, envClass, plan } from "../lib/rules.ts";

const p = { app: "shop", repo: "acme/shop", prod_branch: "main", staging_branch: "staging", develop_branch: "", previews: true };
const bundle = Buffer.from("x").toString("base64");
const deploy = (env: string, extra = {}) => ({ action: "deploy", env, tag: "sha-abc", branch: "feat/x", commit: "abc123", bundle, ...extra });

test("env classes", () => {
  assert.equal(envClass("pr-12"), "preview");
  assert.equal(envClass("prod"), "prod");
});

test("the plan follows the project's branches, from the signed ref", () => {
  assert.deepEqual(plan(p, "refs/heads/main"), { deploy: true, env: "prod" });
  assert.deepEqual(plan(p, "refs/heads/staging"), { deploy: true, env: "staging" });
  assert.deepEqual(plan(p, "refs/pull/42/merge"), { deploy: true, env: "pr-42" });
  assert.equal(plan(p, "refs/heads/feature/x").deploy, false);                 // untracked branch: nothing
  assert.equal(plan(p, "refs/heads/develop").deploy, false);                   // develop is off for this project
  assert.equal(plan(p, "refs/tags/v1").deploy, false);
  assert.equal(plan({ ...p, previews: false }, "refs/pull/42/merge").deploy, false);
  assert.equal(plan({ ...p, prod_branch: "" }, "refs/heads/main").deploy, false);   // production off
});

test("a preview deploy from a PR is allowed, only as its own number", () => {
  assert.equal(checkRequest(p, deploy("pr-3"), "refs/pull/3/merge"), null);
  assert.equal(checkRequest(p, deploy("pr-4"), "refs/pull/3/merge")?.[0], 403);  // can't impersonate another PR
  assert.equal(checkRequest(p, deploy("pr-3"), "refs/heads/feature")?.[0], 403);
  assert.equal(checkRequest({ ...p, previews: false }, deploy("pr-3"), "refs/pull/3/merge")?.[0], 403);
});

test("each environment only from its own branch, judged by the signed ref, not the body", () => {
  assert.deepEqual(checkRequest(p, deploy("prod", { branch: "main" }), "refs/pull/3/merge")?.[0], 403);
  assert.equal(checkRequest(p, deploy("prod"), "refs/heads/feature")?.[0], 403);
  assert.equal(checkRequest(p, deploy("prod"), "refs/heads/main"), null);
  assert.equal(checkRequest(p, deploy("staging"), "refs/heads/staging"), null);
  assert.equal(checkRequest(p, deploy("staging"), "refs/heads/main")?.[0], 403);  // main is prod's, not staging's
  assert.equal(checkRequest(p, deploy("develop"), "refs/heads/develop")?.[0], 403);
});

test("only previews can be destroyed, and a PR only its own", () => {
  assert.equal(checkRequest(p, { action: "destroy", env: "pr-4" }, "refs/pull/4/merge"), null);
  assert.equal(checkRequest(p, { action: "destroy", env: "pr-5" }, "refs/pull/4/merge")?.[0], 403);
  assert.equal(checkRequest({ ...p, previews: false }, { action: "destroy", env: "pr-4" }, "refs/pull/4/merge"), null);  // cleanup still works
  assert.equal(checkRequest(p, { action: "destroy", env: "prod" }, "refs/heads/main")?.[0], 403);
});

test("tracking settings", () => {
  assert.equal(checkTracking({ prod_branch: "main", staging_branch: "", develop_branch: "dev" }), null);
  assert.ok(checkTracking({ prod_branch: "main", staging_branch: "main", develop_branch: "" }));
  assert.ok(checkTracking({ prod_branch: "a..b", staging_branch: "", develop_branch: "" }));
  assert.ok(checkTracking({ prod_branch: "x;rm", staging_branch: "", develop_branch: "" }));
});

test("shape checks", () => {
  assert.equal(checkRequest(p, deploy("Bad Env"), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { tag: "a b" }), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { branch: "x;rm -rf /" }), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { bundle: "" }), "")?.[0], 400);
  assert.equal(checkRequest(p, deploy("pr-1", { bundle: "x".repeat(300 * 1024) }), "")?.[0], 400);
  assert.equal(checkRequest(p, { action: "rm", env: "pr-1" }, "")?.[0], 400);
});
