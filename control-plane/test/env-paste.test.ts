import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePaste, looksSecret } from "../lib/env-paste";

test("pasted lines: comments, export, quotes, inline comments, last value wins", () => {
  const r = parsePaste(`# app\nexport JWT_SECRET="a b#c"\nSUPERADMIN_EMAIL=me@x.com  # mine\n\nTZ='UTC'\r\nTZ=Africa/Accra\nEMPTY=\n`);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.vars.map((v) => [v.name, v.value, v.secret]), [
    ["JWT_SECRET", "a b#c", true], ["SUPERADMIN_EMAIL", "me@x.com", false], ["TZ", "Africa/Accra", false], ["EMPTY", "", false]]);
});

test("pasted lines: problems are named by line, nothing guessed", () => {
  const r = parsePaste("GOOD=1\n1BAD=x\nno equals here\nOPEN=\"unclosed\nMIX='$a'b'\n");
  assert.equal(r.vars.length, 1);
  assert.equal(r.problems.length, 4);
  assert.match(r.problems[0], /^line 2:/);
  assert.match(r.problems[1], /^line 3: expected NAME=value/);
});

test("which values look secret", () => {
  assert.equal(looksSecret("PAYSTACK_SECRET_KEY", "sk_test_1"), true);
  assert.equal(looksSecret("DATABASE_URL", "postgres://u:p@h/db"), true);
  assert.equal(looksSecret("PUBLIC_APP_URL", "https://x.com"), false);
  assert.equal(looksSecret("DATAHUB_LIVE", "false"), false);
});
