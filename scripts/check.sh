#!/usr/bin/env bash
# The check of the repository that builds and tests, the same on a machine and in CI, with no
# argument: the tests of the release scripts in scripts/release pass; every package is wired into the
# test program, carries the root LICENSE and proofs/Lib.antt, and passes the local rules of a publish;
# every example pins the toolchain of the test program; then each example builds, and the test program
# builds and runs. Exit 0 is a pass. scripts/check-verified-build.sh is the other check.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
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

# Builds the program of a folder: the test program, or an example.
build_program() {
  cd "$root/$1"
  step="bell toolchain install in $1"
  "$bell" toolchain install
  step="bell install in $1"
  "$bell" install
  step="bell build in $1"
  "$bell" build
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

step="hold each example to the toolchain of the test program"
for dir in "$root"/examples/*/; do
  [ -d "$dir" ] || continue
  node -e '
    const [example, tests] = process.argv.slice(1);
    process.exit(require(example).rattle === require(tests).rattle ? 0 : 1);
  ' "$dir/rattlebell.json" "$root/tests/rattlebell.json" ||
    fail "examples/$(basename "$dir")/rattlebell.json pins another toolchain than tests/rattlebell.json"
done

for dir in "$root"/examples/*/; do
  [ -d "$dir" ] || continue
  build_program "examples/$(basename "$dir")"
done
build_program tests

# The tests reach no host but the loopback interface, which stands without a network too.
step="run the test program"
build="$root/tests/.rattlebell/build"
if [ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ]; then
  "$build/io_tests"
else
  docker run --rm --platform linux/amd64 --network none \
    --volume "$build:/build:ro" "$runner_image" /build/io_tests
fi
echo "check.sh: every package passed"
