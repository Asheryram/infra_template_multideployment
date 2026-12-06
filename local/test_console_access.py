#!/usr/bin/env python3
"""Focused tests for console organization and project authorization."""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "platform", "console"))
os.environ.setdefault("INFRA_ROOT", ROOT)

from access import AccessStore  # noqa: E402
from console import Handler, may_change_org_member_role, require_action  # noqa: E402
from unittest.mock import patch  # noqa: E402


class AccessStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = AccessStore(os.path.join(self.temp.name, "access.sqlite3"))
        self.store.create_organization("sage-org", "SageOrg")
        self.store.create_organization("yram-org", "YramOrg")
        self.store.link_project("sage-org", "shop-web")
        self.store.link_project("sage-org", "shop-api")
        self.store.link_project("yram-org", "income-api")
        self.sage_user = self.store.observe_identity("authentik-1", "sage", "sage@example.test", "Sage")
        self.yram_user = self.store.observe_identity("authentik-2", "yram", "yram@example.test", "Yram")
        self.store.observe_identity("authentik-3", "staff", "staff@example.test", "Staff")
        self.store.set_member("sage-org", self.sage_user["uid"], "member")
        self.store.set_member("sage-org", "authentik-3", "member")
        self.store.set_member("yram-org", self.yram_user["uid"], "member")

    def tearDown(self):
        self.temp.cleanup()

    def test_project_grants_are_explicit_and_isolated(self):
        self.store.grant_project("shop-api", self.sage_user["uid"], "viewer")
        self.assertEqual(self.store.visible_apps(self.sage_user["uid"]), ["shop-api"])
        self.assertEqual(self.store.role_for_project(self.sage_user["uid"], "shop-api"), "viewer")
        self.assertIsNone(self.store.role_for_project(self.sage_user["uid"], "shop-web"))
        self.assertIsNone(self.store.role_for_project(self.yram_user["uid"], "shop-api"))

    def test_membership_is_required_before_project_grant(self):
        with self.assertRaisesRegex(ValueError, "requires membership"):
            self.store.grant_project("shop-web", self.yram_user["uid"], "operator")

    def test_org_admin_does_not_inherit_project_access(self):
        self.store.set_member("sage-org", self.sage_user["uid"], "org_admin")
        self.assertTrue(self.store.can_admin_organization(self.sage_user["uid"], "sage-org"))
        self.assertIsNone(self.store.role_for_project(self.sage_user["uid"], "shop-web"))
        self.assertFalse(self.store.can_admin_organization(self.sage_user["uid"], "yram-org"))

    def test_only_platform_admins_can_assign_or_change_org_admins(self):
        self.store.set_member("sage-org", self.sage_user["uid"], "org_admin")
        org_admin = {"uid": self.sage_user["uid"], "platform_admin": False}
        platform_admin = {"uid": "platform", "platform_admin": True}
        self.assertTrue(may_change_org_member_role(
            org_admin, self.store, "sage-org", "authentik-3", "member"))
        self.assertFalse(may_change_org_member_role(
            org_admin, self.store, "sage-org", "authentik-3", "org_admin"))
        self.assertFalse(may_change_org_member_role(
            org_admin, self.store, "sage-org", self.sage_user["uid"], "none"))
        self.assertTrue(may_change_org_member_role(
            platform_admin, self.store, "sage-org", self.sage_user["uid"], "none"))

    def test_removing_org_membership_revokes_all_project_grants(self):
        self.store.grant_project("shop-web", self.sage_user["uid"], "maintainer")
        self.store.set_member("sage-org", self.sage_user["uid"], "none")
        self.assertIsNone(self.store.role_for_project(self.sage_user["uid"], "shop-web"))
        self.assertEqual(self.store.visible_apps(self.sage_user["uid"]), [])

    def test_email_assignment_requires_a_known_unique_identity_provider_user(self):
        self.assertEqual(self.store.identity_uid("SAGE@example.test"), self.sage_user["uid"])
        with self.assertRaisesRegex(ValueError, "sign in through the console"):
            self.store.identity_uid("unknown@example.test")

    def test_role_hierarchy_is_enforced_by_shared_policy(self):
        # Project roles compile into the same policy engine every console endpoint checks with require_action.
        settings = {"deploy_root": self.temp.name}
        self.store.grant_project("shop-api", self.sage_user["uid"], "viewer")
        actor = {"uid": self.sage_user["uid"], "platform_admin": False}
        require_action(actor, self.store, settings, "shop-api", "develop", "environment:View")
        with self.assertRaises(PermissionError):
            require_action(actor, self.store, settings, "shop-api", "develop", "environment:Redeploy")
        with self.assertRaises(LookupError):          # not even listable: its existence is not revealed
            require_action(actor, self.store, settings, "shop-web", "develop", "environment:View")
        self.store.grant_project("shop-api", self.sage_user["uid"], "operator")
        require_action(actor, self.store, settings, "shop-api", "develop", "environment:Redeploy")
        with self.assertRaises(PermissionError):      # operator is not maintainer
            require_action(actor, self.store, settings, "shop-api", "develop", "variables:Write")
        admin = {"uid": "admin", "platform_admin": True}
        require_action(admin, self.store, settings, "income-api", "prod", "database:Restore")

    # ---- Privileged actions are a platform administrator's to grant (PLAN C6)
    def _can(self, uid, action, env="prod"):
        return self.store.authorize(uid, action, "shop-api", env)[0]

    def test_org_admin_does_not_hold_privileged_actions(self):
        self.store.set_member("sage-org", self.sage_user["uid"], "org_admin")
        self.assertTrue(self._can(self.sage_user["uid"], "variables:Write"))
        for action in ("database:Dump", "database:Restore", "secrets:Reveal", "environment:Destroy", "resources:Write"):
            self.assertFalse(self._can(self.sage_user["uid"], action), action)

    def test_an_org_admins_policy_cannot_grant_privileged_actions(self):
        import policy as policy_mod
        with self.assertRaisesRegex(ValueError, "only a platform administrator may grant"):
            policy_mod.validate_document({"Statement": [{"Effect": "Allow", "Action": ["database:Dump"],
                                                         "Resource": ["sage-org/*"]}]}, "sage-org", platform_admin=False)
        # a wildcard is refused too, so nothing slips through as "*"
        with self.assertRaisesRegex(ValueError, "only a platform administrator may grant"):
            policy_mod.validate_document({"Statement": [{"Effect": "Allow", "Action": ["*"],
                                                         "Resource": ["sage-org/*"]}]}, "sage-org", platform_admin=False)

    def test_policies_stored_before_the_rule_lose_privileged_actions(self):
        # e.g. saved by an org admin when every action was delegable: platform flag 0
        pid = self.store.save_policy("sage-org", "old", "", {"Statement": [
            {"Effect": "Allow", "Action": ["*"], "Resource": ["sage-org/*"]}]}, "x")
        self.store.attach_policy(pid, self.sage_user["uid"])
        self.assertTrue(self._can(self.sage_user["uid"], "environment:Redeploy"))
        self.assertFalse(self._can(self.sage_user["uid"], "database:Dump"))

    def test_a_platform_admins_policy_grants_them(self):
        pid = self.store.save_policy("sage-org", "dba", "", {"Statement": [
            {"Effect": "Allow", "Action": ["database:Dump"], "Resource": ["sage-org/shop-api/*"]}]}, "x", platform=True)
        self.assertTrue(self.store.policy_grants_privileged(pid))
        self.store.attach_policy(pid, self.sage_user["uid"])
        self.assertTrue(self._can(self.sage_user["uid"], "database:Dump"))

    def test_invitations_never_join_a_privileged_group(self):
        pid = self.store.save_policy("sage-org", "dba", "", {"Statement": [
            {"Effect": "Allow", "Action": ["database:Dump"], "Resource": ["sage-org/*"]}]}, "x", platform=True)
        gid = self.store.create_group("sage-org", "dbas", "")
        self.store.attach_group_policy(gid, pid)
        self.assertTrue(self.store.group_grants_privileged(gid))
        self.store.observe_identity("authentik-9", "new", "new@example.test", "New")
        inv = self.store.create_invitation("sage-org", "new@example.test", self.sage_user["uid"], [{"group": "dbas"}])
        self.store.accept_invitation("authentik-9", "new@example.test", inv)
        self.assertFalse(self._can("authentik-9", "database:Dump"))

    def test_keycloak_identity_uses_stable_provider_scoped_uid_and_admin_group(self):
        handler = type("FakeHandler", (), {})()
        handler.headers = {
            "X-Forwarded-User": "keycloak-subject-1",
            "X-Forwarded-Email": "admin@example.test",
            "X-Forwarded-Preferred-Username": "admin",
            "X-Forwarded-Groups": "/infra-platform-admins,/developers",
        }
        settings = {
            "console_auth_mode": "keycloak",
            "state_dir": self.temp.name,
            "keycloak_platform_admin_group": "infra-platform-admins",
        }
        with patch("console.access_store", return_value=self.store):
            actor = Handler.actor(handler, settings)
        self.assertEqual(actor["uid"], "keycloak:keycloak-subject-1")
        self.assertEqual(actor["email"], "admin@example.test")
        self.assertTrue(actor["platform_admin"])


if __name__ == "__main__":
    unittest.main()
