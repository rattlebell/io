#!/usr/bin/env bash
# The check of the repository that builds and tests, the same on a machine and in CI, with no
# argument: the tests of the release scripts in scripts/release pass; every package has a test program of
# its own or is wired into the one of tests, depends on nothing but packages of the scope rattlebell and
# beasync at its one version, carries the root LICENSE and proofs/Lib.antt, and passes the local rules of
# a publish; then each example and each test program pins the toolchain of tests and builds, and each test
# program runs, on x86-64 Linux beside the servers of scripts/with-tls-peer.sh, scripts/with-redis-peers.sh,
# and scripts/with-postgres-peers.sh, as far as there are any. Exit 0 is a pass.
# scripts/check-verified-build.sh is the other check.
set -eu
. "$(dirname "$0")/common.sh"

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

step="test the release scripts"
node --test "$root"/scripts/release/*.test.mjs

step="find bell"
[ -x "$bell" ] || fail "no bell at node_modules/.bin/bell: run pnpm install --frozen-lockfile"

for dir in "$root"/packages/*/; do
  name=$(basename "$dir")

  step="find the tests of packages/$name"
  if [ -d "$root/tests/$name" ]; then
    program=tests/$name
    path=../../packages/$name
  else
    program=tests
    path=../packages/$name
    # The whole line as main writes it, so a call in a comment or of a longer name does not count. The build
    # refuses the call without its mod line.
    grep -Fqx "    $name::run();" "$root/tests/src/main.rt" ||
      fail "packages/$name has no tests: no tests/$name, and no line $name::run(); in tests/src/main.rt"
  fi
  node -e '
    const [manifest, name, path] = process.argv.slice(1);
    const dependency = (require(manifest).dependencies ?? {})["rattlebell__" + name];
    process.exit(dependency?.path === path ? 0 : 1);
  ' "$root/$program/rattlebell.json" "$name" "$path" ||
    fail "packages/$name: $program/rattlebell.json has no dependency rattlebell__$name with the path $path"

  step="hold packages/$name to the dependencies CONTRIBUTING.md allows"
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
    fail "packages/$name may depend on rattlebell__* and on beasync at \"0.1.0\" alone, not on $refused"

  step="compare the files packages/$name carries with those of the root"
  for file in LICENSE proofs/Lib.antt; do
    cmp -s "$root/$file" "$dir/$file" || fail "packages/$name/$file is missing or differs from the root $file"
  done

  # Packs the package in memory and checks it by the rules of a publish, with no login, no request, and no file.
  step="check packages/$name as a publish would"
  (cd "$dir" && "$bell" publish --dry-run)
done

for dir in "$root"/examples/*/ "$root"/tests/ "$root"/tests/*/; do
  dir=${dir%/}
  # Without a main it is no program, such as tests/kit, which is built with those that use it.
  [ -f "$dir/src/main.rt" ] || continue
  program=${dir#"$root/"}
  step="hold $program to the toolchain of tests"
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

  case "$program" in examples/*) continue ;; esac
  # The tests reach no host but the loopback interface, which stands without a network too. In the container it holds
  # no other server, so there a test program says that it leaves them out.
  step="run $program"
  build="$dir/.rattlebell/build"
  executable=$(node -p 'require(process.argv[1]).name' "$dir/rattlebell.json")
  if [ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ]; then
    "$root/scripts/with-tls-peer.sh" "$root/scripts/with-redis-peers.sh" "$root/scripts/with-postgres-peers.sh" \
      "$build/$executable"
  else
    docker run --rm --platform linux/amd64 --network none \
      --volume "$build:/build:ro" "$runner_image" "/build/$executable"
  fi
done
echo "check.sh: every package passed"
