#!/usr/bin/env bash
# The verified build of every package, each test program, and each example: bell check with the bell package.json pins,
# the compiler each program pins, and each rattlebell.lock as it stands. rattlebell.com proves a published version with
# that compiler too, but below a program of its own and with the versions that are newest then: a pass here is no
# promise that the platform accepts. The arguments go to each bell check. Each program gets its verdict, also behind one
# that failed. The exit status is the one of the first program that failed, which https://rattlebell.com/docs/checking
# explains under "Exit status", or 0; Ctrl-C ends the script with 130.
set -eu
. "$(dirname "$0")/common.sh"

find_bell
programs=$(list_programs)

# bell takes Ctrl-C itself, reports what it decided, and exits as after a failure, so the next check would start.
trap 'exit 130' INT

# GNU time prints what a check took. macOS has another time, and some machines have none.
if env time --quiet --format= true 2>/dev/null; then
  run_measured() {
    env time --quiet --format "check-verified-build.sh: $program: %e s, at most %M KB in one process" "$@"
  }
else
  run_measured() { "$@"; }
fi

check_program() {
  cd "$root/$program" && "$bell" install --frozen-lockfile && run_measured "$bell" check "$@"
}

first_failure=0
for program in $programs; do
  # Before the check, so the log names a program whose check takes the machine down.
  echo "check-verified-build.sh: $program"
  check_program "$@" || {
    failure=$?
    [ "$first_failure" -ne 0 ] || first_failure=$failure
  }
done
exit "$first_failure"
