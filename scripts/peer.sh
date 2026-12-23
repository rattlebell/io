# What the scripts share that run the test program beside a foreign peer: with-tls-peer.sh, with-redis-peers.sh, and
# check-autobahn.sh. They source it under `set -eu`, and it does nothing by itself. It keeps to the bash 3.2 of macOS.

# The process in the background that `set_up` ends with the script, or nothing.
child=

fail() {
  echo "${0##*/}: $1" >&2
  exit 1
}

# Makes the temporary folder `folder`. However the script ends from here on, also by a signal, `child` is killed and
# awaited, then the command $1 runs, where one is given, and the folder goes. The exit status stays.
set_up() {
  at_end=${1:-:}
  folder=$(mktemp -d)
  trap finish EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

finish() {
  if [ -n "$child" ]; then
    kill "$child" 2>/dev/null || true
    wait "$child" 2>/dev/null || true
  fi
  "$at_end"
  rm -r "$folder"
}

# Waits until `child` has written a line to the file $1 that is $2, a basic regular expression, and a port behind it,
# which it puts into `found`. It fails after $3 seconds, or once `child` has ended. It prints nothing, since a script
# that waits for the output of a function takes no signal until then.
await_port() {
  found=
  tries=0
  while [ -z "$found" ]; do
    if [ "$tries" -eq "$(($3 * 10))" ] || ! kill -0 "$child" 2>/dev/null; then
      return 1
    fi
    tries=$((tries + 1))
    sleep 0.1
    found=$(sed -n "s/^$2\([0-9][0-9]*\)\$/\1/p" "$1")
  done
}
