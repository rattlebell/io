#!/usr/bin/env bash
# The check of the repository that builds and tests, the same on a machine and in CI, with no
# argument: the tests of the release scripts in scripts/release pass; every package is wired into the
# test program, depends on nothing but packages of the scope rattlebell and beasync at its one version,
# carries the root LICENSE and proofs/Lib.antt, and passes the local rules of a publish; then each example
# pins the toolchain of the test program and builds, and the test program builds and runs, on x86-64 Linux
# beside the servers of scripts/with-tls-peer.sh, scripts/with-redis-peers.sh, and
# scripts/with-postgres-peers.sh, as far as there are any. Exit 0 is a pass. scripts/check-verified-build.sh
# is the other check.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
bell="$root/node_modules/.bin/bell"

# The distroless image bell builds in. A copy of COMPILER_CONTAINER_IMAGE in
# apps/cli/src/toolchain/container.ts of rattlebell/rattlebell at the bell version package.json pins;
# no command of bell prints it, so renew it with that version.
runner_image="gcr.io/distroless/static-debian13@sha256:7f8dc7b7524fd10b4b855490a1837aacb4fb0be153f80e181c56902210f6a94f"

finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "check.sh: step \"$step\" failed" >&2
  fi
  exit "$status"
}
trap finish EXIT

fail() {
  echo "check.sh: $1" >&2
  exit 1
}

step="test the release scripts"
node --test "$root"/scripts/release/*.test.mjs

step="find bell"
[ -x "$bell" ] || fail "no bell at node_modules/.bin/bell: run pnpm install --frozen-lockfile"

step="wire every package into the test program"
for dir in "$root"/packages/*/; do
  [ -d "$dir" ] || continue
  name=$(basename "$dir")
  node -e '
    const [manifest, name] = process.argv.slice(1);
    const dependency = (require(manifest).dependencies ?? {})["rattlebell__" + name];
    process.exit(dependency?.path === "../packages/" + name ? 0 : 1);
  ' "$root/tests/rattlebell.json" "$name" ||
    fail "packages/$name: tests/rattlebell.json has no dependency rattlebell__$name with the path ../packages/$name"
  # The whole line as main writes it, so a call in a comment or of a longer name does not count. The build
  # refuses the call without its mod line.
  grep -Fqx "    $name::run();" "$root/tests/src/main.rt" ||
    fail "packages/$name: tests/src/main.rt does not call $name::run(); on a line of its own"
done

step="hold each package to the dependencies CONTRIBUTING.md allows"
for dir in "$root"/packages/*/; do
  [ -d "$dir" ] || continue
  refused=$(node -e '
    // bell publishes the entries of both keys as the dependencies of the package.
    const { dependencies = {}, unsafeDependencies = {} } = require(process.argv[1]);
    const isAllowed = ([name, wanted]) =>
      name.startsWith("rattlebell__") || (name === "beasync" && wanted === "0.1.0");
    const refused = [...Object.entries(dependencies), ...Object.entries(unsafeDependencies)].filter(
      (dependency) => !isAllowed(dependency),
    );
    console.log(refused.map(([name, wanted]) => `${name} at ${JSON.stringify(wanted)}`).join(", "));
  ' "$dir/rattlebell.json")
  [ -z "$refused" ] ||
    fail "packages/$(basename "$dir") may depend on rattlebell__* and on beasync at \"0.1.0\" alone, not on $refused"
done

step="compare the files every package carries with those of the root"
for dir in "$root"/packages/*/; do
  [ -d "$dir" ] || continue
  for file in LICENSE proofs/Lib.antt; do
    cmp -s "$root/$file" "$dir/$file" ||
      fail "packages/$(basename "$dir")/$file is missing or differs from the root $file"
  done
done

# Packs each package in memory and checks it by the rules of a publish, with no login, no request, and no file.
step="check each package as a publish would"
for dir in "$root"/packages/*/; do
  [ -d "$dir" ] || continue
  (cd "$dir" && "$bell" publish --dry-run)
done

for dir in "$root"/examples/*/ "$root"/tests/; do
  [ -d "$dir" ] || continue
  program=${dir#"$root/"}
  program=${program%/}
  step="hold $program to the toolchain of the test program"
  node -e '
    const [manifest, tests] = process.argv.slice(1);
    process.exit(require(manifest).rattle === require(tests).rattle ? 0 : 1);
  ' "$dir/rattlebell.json" "$root/tests/rattlebell.json" ||
    fail "$program/rattlebell.json pins another toolchain than tests/rattlebell.json"
  cd "$dir"
  step="bell toolchain install in $program"
  "$bell" toolchain install
  step="bell install in $program"
  "$bell" install
  step="bell build in $program"
  "$bell" build
done

# The tests reach no host but the loopback interface, which stands without a network too. In the container it holds no
# other server, so there the test program says that it leaves them out.
step="run the test program"
build="$root/tests/.rattlebell/build"
if [ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ]; then
  "$root/scripts/with-tls-peer.sh" "$root/scripts/with-redis-peers.sh" "$root/scripts/with-postgres-peers.sh" \
    "$build/io_tests"
else
  docker run --rm --platform linux/amd64 --network none \
    --volume "$build:/build:ro" "$runner_image" /build/io_tests
fi
echo "check.sh: every package passed"
