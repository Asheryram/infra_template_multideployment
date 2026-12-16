#!/usr/bin/env bash
# Release Shiplet's reusable workflows as a version app repos can pin:   scripts/release-shiplet.sh 1.2.0 [--push]
#
# App repos call `.github/workflows/shiplet.yml@shiplet-v1`. That tag moves to each compatible release; every release also
# gets its own tag that never moves (shiplet-v1.2.0). The `saas` branch is where work happens and is never what customers
# run, so a push there changes nobody's deploys until a release.
#
# A release is one commit beside `saas` (not on it) in which the workflows call each other at the exact version, so a
# pinned run never picks up a newer nested workflow:  plan-saas.yml@saas → plan-saas.yml@shiplet-v1.2.0.
#
# Same major version = compatible: existing repos keep working without edits (new inputs optional, no removed inputs,
# outputs, permissions or infra.yml keys). Anything else is a new major (shiplet-v2), announced in the docs.
set -euo pipefail

usage() { echo "usage: $0 <major.minor.patch> [--push]" >&2; exit 2; }
[[ $# -ge 1 ]] || usage
version=$1; push=false
[[ ${2:-} == --push ]] && push=true
[[ $version =~ ^([1-9][0-9]*)\.([0-9]+)\.([0-9]+)$ ]] || usage
major="shiplet-v${BASH_REMATCH[1]}"
tag="shiplet-v$version"
files=(.github/workflows/shiplet.yml .github/workflows/plan-saas.yml .github/workflows/deploy-saas.yml)

cd "$(git rev-parse --show-toplevel)"
[[ $(git branch --show-current) == saas ]] || { echo "release from the saas branch" >&2; exit 1; }
[[ -z $(git status --porcelain) ]] || { echo "commit or stash your changes first" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && { echo "$tag already exists: releases never move" >&2; exit 1; }
# a major tag only moves forward along releases of that major
if prev=$(git describe --tags --abbrev=0 --match "$major.*" saas 2>/dev/null || git tag -l "$major.*" --sort=-v:refname | head -1); [[ -n $prev ]]; then
  [[ $(printf '%s\n%s\n' "$prev" "$tag" | sort -V | tail -1) == "$tag" ]] || { echo "$tag is older than $prev" >&2; exit 1; }
fi

src=$(git rev-parse HEAD)
git checkout -q --detach
trap 'git checkout -q -f saas' EXIT          # also drops the rewritten files if anything below fails
sed -i -E "s#(infra_template_multideployment/\.github/workflows/[a-z-]+\.yml)@saas#\1@$tag#g; s#^(          RELEASE: )saas( .*)?\$#\1$tag#" "${files[@]}"
if grep -n '\.yml@saas' "${files[@]}" | grep -v '^[^:]*:[0-9]*: *#'; then echo "a workflow still calls @saas (above)" >&2; exit 1; fi
grep -q "RELEASE: $tag" .github/workflows/plan-saas.yml || { echo "plan-saas.yml has no RELEASE marker" >&2; exit 1; }
git commit -q -m "Release $tag

Shiplet's reusable workflows at ${src:0:12}, calling each other at $tag." -- "${files[@]}"
git tag -a "$tag" -m "Shiplet workflows $version"
git tag -f -a "$major" -m "Shiplet workflows $version (latest $major)" >/dev/null
echo "tagged $tag and moved $major to $(git rev-parse --short HEAD)"
if $push; then
  git push -q origin "refs/tags/$tag"
  git push -q -f origin "refs/tags/$major"
  echo "pushed: repos on @$major run $version from their next run"
else
  echo "push with:  git push origin $tag && git push -f origin $major"
fi
