#!/usr/bin/env bash
# The verified build of every package, each test program, and each example: bell check in the image rattlebell.com
# checks a published version in, with the bell and the Bazel of that image and the toolchain each program pins. The
# checkout is mounted read-only: the build runs on a copy inside the container, with each rattlebell.lock as it stands.
# The arguments go to each bell check. Once the installs are through, the exit status is the one of the first bell check
# that fails, which https://rattlebell.com/docs/checking explains under "Exit status", or 0.
set -eu
. "$(dirname "$0")/common.sh"

# The digest the tag 0.1.2 of ghcr.io/rattlebell/checker names, as docker pull ghcr.io/rattlebell/checker:0.1.2 prints
# it. No page names the digest the registry pins, so this copy can lag the image of the platform: renew it with each
# newer tag of the image, and read "The verified build" in CONTRIBUTING.md again with the bell that tag brings.
checker_image="ghcr.io/rattlebell/checker@sha256:9f3c6e2e066d06b8dfd6108c7b5e5af178d397ad81385ded93b2f3f54484b47c"

# TINI_KILL_PROCESS_GROUP makes the init of --init pass Ctrl-C on to bell below the shell, so it still reports what it
# decided.
docker run --rm --init --platform linux/amd64 --user checker --env HOME=/home/checker --env TINI_KILL_PROCESS_GROUP=1 \
  --volume "$root:/io:ro" --workdir /home/checker --entrypoint sh "$checker_image" -euc '
    mkdir project
    # With no condition, so a checkout the container cannot read fails here in place of passing with nothing checked.
    cp -R /io/tests project/
    for folder in packages examples; do
      [ ! -d "/io/$folder" ] || cp -R "/io/$folder" project/
    done
    # Without what an earlier build on the machine left behind, the copy starts as a fresh checkout does.
    find project -name .rattlebell -prune -exec rm -rf {} +
    for program in project/tests project/tests/* project/examples/*; do
      # Without a main it is no program, such as tests/kit, which is checked with those that use it.
      [ -f "$program/src/main.rt" ] || continue
      cd "/home/checker/$program"
      bell toolchain install --proof-kit --frozen-lockfile
      bell install --frozen-lockfile
      bell check "$@"
      cd /home/checker
    done
  ' sh "$@"
