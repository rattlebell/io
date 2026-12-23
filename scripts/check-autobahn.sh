#!/usr/bin/env bash
# Holds websocket_async against the Autobahn test suite, the server and the client: check-autobahn.sh
#
# It builds the test program and runs it beside the published container of the suite. First the client of the package
# goes through the cases of the fuzzing server, then the fuzzing client goes through the server of the package. Both
# reports have to hold every case, each with a verdict that RFC 6455 allows. The cases 12 and 13 are left out: they are
# of permessage-deflate, which the package does not speak.
#
# It needs Docker, node, and an x86-64 Linux, whose loopback interface the container shares. Exit 0 is a pass.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
bell="$root/node_modules/.bin/bell"
program="$root/tests/.rattlebell/build/io_tests"

# The digest the tag 25.10.1 of crossbario/autobahn-testsuite names.
suite_image="crossbario/autobahn-testsuite@sha256:519915fb568b04c9383f70a1c405ae3ff44ab9e35835b085239c258b6fac3074"

# How many cases the suite has beside those of 12 and 13. A report with fewer has missed some.
case_count=301

fail() {
  echo "check-autobahn.sh: $1" >&2
  exit 1
}

[ -x "$bell" ] || fail "no bell at node_modules/.bin/bell: run pnpm install --frozen-lockfile"
(cd "$root/tests" && "$bell" toolchain install && "$bell" install && "$bell" build)

folder=$(mktemp -d)
suite=
tests=
finish() {
  if [ -n "$tests" ]; then
    kill "$tests" 2>/dev/null || true
    wait "$tests" 2>/dev/null || true
  fi
  if [ -n "$suite" ]; then
    docker rm --force "$suite" >/dev/null 2>&1 || true
  fi
  rm -r "$folder"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Prints what follows $2 on the first line of the file $1 that has it, once it is there, for at most $3 seconds and as
# long as the process $4 runs.
await_line() {
  tries=0
  until found=$(grep -m 1 -o "$2.*" "$1"); do
    if [ "$tries" -eq "$(($3 * 10))" ] || ! kill -0 "$4" 2>/dev/null; then
      return 1
    fi
    tries=$((tries + 1))
    sleep 0.1
  done
  echo "${found#"$2"}"
}

# Judges the report of the suite in the folder $1 of its container.
judge() {
  docker cp --quiet "$suite:/reports/$1/index.json" "$folder/$1.json" || fail "the suite wrote no report on the $1"
  node -e '
    const [file, side, count] = process.argv.slice(1);
    const cases = Object.entries(require(file).rattlebell ?? {});
    const verdicts = new Map();
    const lenient = [];
    const refused = [];
    for (const [id, { behavior, behaviorClose }] of cases) {
      verdicts.set(behavior, (verdicts.get(behavior) ?? 0) + 1);
      if (behavior === "NON-STRICT") lenient.push(id);
      if (!["OK", "NON-STRICT", "INFORMATIONAL"].includes(behavior) || !["OK", "INFORMATIONAL"].includes(behaviorClose)) {
        refused.push(`${id}: ${behavior}, at the close ${behaviorClose}`);
      }
    }
    if (cases.length !== Number(count)) refused.push(`${cases.length} cases in place of ${count}`);
    const summary = [...verdicts].map(([verdict, number]) => `${number} ${verdict}`).join(", ");
    console.log(`check-autobahn.sh: the ${side}: ${summary} (not strict: ${lenient.join(" ") || "none"})`);
    if (refused.length > 0) {
      console.error(refused.join("\n"));
      process.exit(1);
    }
  ' "$folder/$1.json" "$1" "$case_count" || fail "the $1 did not pass"
}

mkdir "$folder/config"
cases='"cases": ["*"], "exclude-cases": ["12.*", "13.*"], "exclude-agent-cases": {}'
port=$(node -e 'const server = require("net").createServer().listen(0, "127.0.0.1", () => {
  console.log(server.address().port);
  server.close();
});')
echo "{ \"url\": \"ws://127.0.0.1:$port\", \"outdir\": \"/reports/client\", $cases }" >"$folder/config/server.json"

suite=$(docker create --network host "$suite_image" \
  wstest --mode fuzzingserver --webport 0 --spec /config/server.json)
docker cp --quiet "$folder/config" "$suite:/"
docker start "$suite" >/dev/null
tries=0
until node -e 'require("net").connect(process.argv[1], "127.0.0.1", () => process.exit(0)).on("error", () => process.exit(1))' "$port"; do
  [ "$tries" -lt 100 ] || fail "the suite did not start"
  tries=$((tries + 1))
  sleep 0.1
done

AUTOBAHN_PORT="$port" "$program" >"$folder/output" 2>&1 &
tests=$!
echo_port=$(await_line "$folder/output" "listens on port " 600 "$tests") || {
  cat "$folder/output" >&2
  fail "the test program did not come to its echo server"
}
judge client

echo "{ \"servers\": [{ \"agent\": \"rattlebell\", \"url\": \"ws://127.0.0.1:$echo_port\" }], \
  \"outdir\": \"/reports/server\", $cases }" >"$folder/config/client.json"
docker cp --quiet "$folder/config" "$suite:/"
docker exec "$suite" wstest --mode fuzzingclient --spec /config/client.json >"$folder/fuzzing" 2>&1 || {
  cat "$folder/fuzzing" >&2
  fail "the fuzzing client of the suite failed"
}
judge server

curl --silent --show-error --fail "http://127.0.0.1:$echo_port/stop" || fail "the echo server is gone"
wait "$tests" || fail "the test program failed"
tests=
echo "check-autobahn.sh: the server and the client passed"
