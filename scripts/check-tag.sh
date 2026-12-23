#!/usr/bin/env bash
# Checks a release tag <name>-v<version> and prints <name> alone on stdout when it holds: the tagged
# commit is on origin/main, and the folder packages/<name> has a manifest of that version and a
# CHANGELOG.md with the section of that version, neither of them a symlink. Every complaint goes to
# stderr.
set -eu

fail() {
  echo "check-tag.sh: $1" >&2
  exit 1
}

[ "$#" -eq 1 ] || fail "usage: scripts/check-tag.sh <name>-v<version>"
tag=$1
# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)

case "$tag" in
  *-v*) ;;
  *) fail "tag $tag is not of the form <name>-v<version>" ;;
esac
name=${tag%%-v*}
version=${tag#*-v}
case "$name" in
  "" | *[!a-z0-9_]*) fail "tag $tag names no package folder: <name> takes a-z, 0-9 and _ only" ;;
esac

commit=$(git -C "$root" rev-parse --verify --quiet "refs/tags/$tag^{commit}") ||
  fail "tag $tag does not exist in this clone"
git -C "$root" merge-base --is-ancestor "$commit" origin/main ||
  fail "tag $tag: its commit $commit is not on origin/main"

# The script reads git before it runs any module of the checkout, which catches the mistake of a releaser early. It
# guards against no hostile tag: the workflow and this script come from the tagged commit too, so the reviewer of
# the environment release does.
manifest="$root/packages/$name/rattlebell.json"
# A symlink would make the job that can publish read a file other than the one bell publish packs, even one outside
# the checkout. The same holds for the changelog.
[ -f "$manifest" ] && [ ! -L "$manifest" ] ||
  fail "tag $tag: packages/$name/rattlebell.json does not exist or is a symlink"

version_or_failure=$(node --input-type=module -e '
  import { pathToFileURL } from "node:url";
  const [module, name] = process.argv.slice(1);
  const { formatManifestFailure, loadManifest } = await import(pathToFileURL(module));
  const manifestLoad = await loadManifest(name);
  if (manifestLoad.isLoaded) {
    process.stdout.write(manifestLoad.manifest.version);
  } else {
    process.stdout.write(formatManifestFailure(name, manifestLoad.failure));
    process.exitCode = 1;
  }
' "$root/scripts/release/checkout.mjs" "$name") ||
  fail "tag $tag: $version_or_failure"
[ "$version_or_failure" = "$version" ] ||
  fail "tag $tag: packages/$name/rattlebell.json has the version $version_or_failure, not $version"

changelog="$root/packages/$name/CHANGELOG.md"
[ -f "$changelog" ] && [ ! -L "$changelog" ] ||
  fail "tag $tag: packages/$name/CHANGELOG.md does not exist or is a symlink: write it with node scripts/write-changelog.mjs $name"
# What a section heading is has its one home, hasChangelogSection.
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { pathToFileURL } from "node:url";
  const [module, changelog, version] = process.argv.slice(1);
  const { hasChangelogSection } = await import(pathToFileURL(module));
  process.exit(hasChangelogSection(readFileSync(changelog, "utf8"), version) ? 0 : 1);
' "$root/scripts/release/changelog.mjs" "$changelog" "$version" ||
  fail "tag $tag: packages/$name/CHANGELOG.md holds no section of the version $version: write it with node scripts/write-changelog.mjs $name"

echo "$name"
