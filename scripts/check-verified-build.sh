#!/usr/bin/env bash
# The verified build of every package, each test program, and each example: bell check with the bell package.json pins,
# the image that bell names for a check, its Bazel, and the toolchain each program pins. rattlebell.com checks a
# published version in such an image too, but with the bell of the image, which may be older or newer: a pass here is no
# promise that the platform accepts. The checkout is mounted read-only: the build runs on a copy inside the container,
# with each rattlebell.lock as it stands. The arguments go to each bell check. Once the installs are through, the exit
# status is the one of the first bell check that fails, which https://rattlebell.com/docs/checking explains under "Exit
# status", or 0.
set -eu
. "$(dirname "$0")/common.sh"

find_bell
checker_image=$(read_image_of_bell BAZEL_CONTAINER_IMAGE)

# TINI_KILL_PROCESS_GROUP makes the init of --init pass Ctrl-C on to bell below the shell, so it still reports what it
# decided.
docker run --rm --init --platform linux/amd64 --user checker --env HOME=/home/checker --env TINI_KILL_PROCESS_GROUP=1 \
  --env BELL="/io/${bell#"$root/"}" --env PROGRAMS="$(list_programs)" \
  --volume "$root:/io:ro" --workdir /home/checker --entrypoint sh "$checker_image" -euc '
    mkdir project
    # With no condition, so a checkout the container cannot read fails here in place of passing with nothing checked.
    cp -R /io/tests project/
    for folder in packages examples; do
      [ ! -d "/io/$folder" ] || cp -R "/io/$folder" project/
    done
    # Without what an earlier build on the machine left behind, the copy starts as a fresh checkout does.
    find project -name .rattlebell -prune -exec rm -rf {} +
    for program in $PROGRAMS; do
      cd "/home/checker/project/$program"
      "$BELL" toolchain install --proof-kit --frozen-lockfile
      "$BELL" install --frozen-lockfile
      "$BELL" check "$@"
    done
  ' sh "$@"
