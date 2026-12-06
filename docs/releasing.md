# Releasing

App repos use this repo's reusable workflows. Pinned to `@main`, every merge here changes their CI the same minute, and a
mistake breaks every project at once. Pin them to a **major version tag** instead.

## Versions

- `v1`, `v2`, … are **moving** tags: `v1` always points at the newest release that is compatible with `v1`.
- `v1.3.0` and the like are fixed tags, one per release, never moved.
- A change is **breaking** when an existing app repo would need to edit its `infra.yml`, its workflow, or its secrets
  to keep deploying. Breaking changes go into the next major version.

## Cutting a release

1. Move the `Unreleased` items in `CHANGELOG.md` under a new heading `## v1.N.0 — YYYY-MM-DD`.
2. Merge to `main` with CI green.
3. Tag and move the major tag:
   ```bash
   git tag -a v1.N.0 -m "v1.N.0" && git push origin v1.N.0
   git tag -f v1 v1.N.0 && git push -f origin v1
   ```
4. The server itself is updated separately (`docs/runbook.md` → Update the platform). Do it before or with the tag when
   the workflows rely on new server behaviour.

## First release

`app-kit/.github/workflows/deploy.yml` still calls the workflows `@main`. When `v1` exists, change those two `uses:` lines
to `@v1` in app-kit and in each onboarded app repo. After that, nothing on `main` reaches them until you move the tag.
