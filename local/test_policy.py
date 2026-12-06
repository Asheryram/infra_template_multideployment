#!/usr/bin/env python3
"""The console's policy engine (platform/console/policy.py): what a statement allows, what it must never leak to,
and what a policy document may contain. Pure functions, no server needed."""
import datetime
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "platform", "console"))
import policy  # noqa: E402

TODAY = datetime.date(2026, 6, 1)


def ev(statements, action, resource, ctx=None):
    return policy.evaluate([("t", i, st) for i, st in enumerate(statements)], action, resource, ctx or {}, TODAY)[0]


def allow(actions, resources, cond=None):
    st = {"Effect": "Allow", "Action": actions, "Resource": resources}
    if cond:
        st["Condition"] = cond
    return st


def deny(actions, resources, cond=None):
    st = allow(actions, resources, cond)
    st["Effect"] = "Deny"
    return st


class Evaluate(unittest.TestCase):
    def test_nothing_is_allowed_without_a_statement(self):
        self.assertEqual(ev([], "environment:View", "acme/shop/prod"), "deny")

    def test_explicit_deny_beats_any_allow(self):
        sts = [allow(["*"], ["acme/*"]), deny(["database:Dump"], ["acme/shop/prod"])]
        self.assertEqual(ev(sts, "database:Dump", "acme/shop/prod"), "deny")
        self.assertEqual(ev(sts, "database:Dump", "acme/shop/develop"), "allow")
        self.assertEqual(ev(list(reversed(sts)), "database:Dump", "acme/shop/prod"), "deny")   # order does not matter

    def test_project_wildcard_covers_the_project_and_below_only(self):
        sts = [allow(["environment:View"], ["acme/shop/*"])]
        self.assertEqual(ev(sts, "environment:View", "acme/shop"), "allow")
        self.assertEqual(ev(sts, "environment:View", "acme/shop/pr-4"), "allow")
        self.assertEqual(ev(sts, "environment:View", "acme/shop-admin/prod"), "deny")
        self.assertEqual(ev(sts, "environment:View", "other/shop/prod"), "deny")

    def test_action_wildcards(self):
        sts = [allow(["database:*"], ["acme/*"])]
        self.assertEqual(ev(sts, "database:Restore", "acme/shop/prod"), "allow")
        self.assertEqual(ev(sts, "secrets:Reveal", "acme/shop/prod"), "deny")

    def test_class_condition(self):
        sts = [allow(["environment:Redeploy"], ["acme/shop/*"], {"class": ["preview"]})]
        self.assertEqual(ev(sts, "environment:Redeploy", "acme/shop/pr-3", {"class": "preview"}), "allow")
        self.assertEqual(ev(sts, "environment:Redeploy", "acme/shop/prod", {"class": "prod"}), "deny")

    def test_a_condition_never_leaks_to_a_resource_it_cannot_evaluate(self):
        sts = [allow(["variables:Write"], ["acme/shop/*"], {"branch": ["feature/*"]})]
        self.assertEqual(ev(sts, "variables:Write", "acme/shop/pr-3", {"branch": "feature/login"}), "allow")
        self.assertEqual(ev(sts, "variables:Write", "acme/shop/pr-3", {"branch": "main"}), "deny")
        self.assertEqual(ev(sts, "variables:Write", "acme/shop", {}), "deny")       # project-wide: no branch known

    def test_expiry(self):
        self.assertEqual(ev([allow(["logs:Read"], ["acme/*"], {"expires": "2026-06-01"})], "logs:Read", "acme/x/prod"), "allow")
        self.assertEqual(ev([allow(["logs:Read"], ["acme/*"], {"expires": "2026-05-31"})], "logs:Read", "acme/x/prod"), "deny")

    def test_a_deny_with_a_condition_only_denies_where_it_holds(self):
        sts = [allow(["*"], ["acme/*"]), deny(["*"], ["acme/*"], {"class": ["prod"]})]
        self.assertEqual(ev(sts, "environment:Destroy", "acme/shop/prod", {"class": "prod"}), "deny")
        self.assertEqual(ev(sts, "environment:Destroy", "acme/shop/pr-1", {"class": "preview"}), "allow")


class Presets(unittest.TestCase):
    def test_presets_nest_and_hold_no_privileged_action(self):
        v, o, m = (set(policy.PRESETS[r]["actions"]) for r in ("viewer", "operator", "maintainer"))
        self.assertTrue(v < o < m)
        privileged = {a for a, (lvl, _, _) in policy.ACTIONS.items() if lvl == "Privileged"}
        self.assertFalse(m & privileged, "a preset role must never include a Privileged action")

    def test_class_grant_compiles_to_a_class_condition(self):
        [(_, _, st)] = policy.compile_grants([], [], [("acme", "shop", "class:preview", "operator")])
        self.assertEqual(st["Condition"], {"class": ["preview"]})
        self.assertEqual(ev([st], "environment:Redeploy", "acme/shop/prod", {"class": "prod"}), "deny")

    def test_role_of(self):
        self.assertEqual(policy.role_of(policy.PRESETS["operator"]["actions"]), "operator")
        self.assertEqual(policy.role_of(["environment:View"]), "")


class Validate(unittest.TestCase):
    def bad(self, doc, msg):
        with self.assertRaisesRegex(ValueError, msg):
            policy.validate_document(doc, "acme")

    def test_resources_must_stay_inside_the_organization(self):
        self.bad({"Statement": [allow(["logs:Read"], ["other/*"])]}, "inside the organization")
        self.bad({"Statement": [allow(["logs:Read"], ["acme-evil/*"])]}, "inside the organization")
        self.bad({"Statement": [allow(["logs:Read"], ["*"])]}, "inside the organization")

    def test_shape_errors_are_precise(self):
        self.bad({}, "at least one statement")
        self.bad({"Statement": [dict(allow(["logs:Read"], ["acme/*"]), Principal="x")]}, "unknown field")
        self.bad({"Statement": [dict(allow(["logs:Read"], ["acme/*"]), Effect="Maybe")]}, "Effect")
        self.bad({"Statement": [allow(["nothing:Here"], ["acme/*"])]}, "matches nothing")
        self.bad({"Statement": [allow(["logs:Read"], ["acme/*"], {"expires": "2026-02-30"})]}, "not a real date")
        self.bad({"Statement": [allow(["logs:Read"], ["acme/*"], {"owner": "me"})]}, "conditions are")

    def test_a_valid_document_is_normalized(self):
        doc = policy.validate_document({"Statement": [allow("logs:Read", "acme/shop/*", {"class": "preview"})]}, "acme")
        self.assertEqual(doc["Statement"][0]["Action"], ["logs:Read"])
        self.assertEqual(doc["Statement"][0]["Condition"], {"class": ["preview"]})


if __name__ == "__main__":
    unittest.main(verbosity=1)
