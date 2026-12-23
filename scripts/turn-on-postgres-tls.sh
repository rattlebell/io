#!/usr/bin/env bash
# Turns TLS on in running containers of the image postgres: turn-on-postgres-tls.sh <container>...
#
# A service container of GitHub Actions starts before the checkout and takes no file of it, so the certificate comes
# after the start: SERVER of tests/src/tls_async/certificates.rt, which is for server.example. A server that got it
# still takes connections without TLS.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
certificates="$root/tests/src/tls_async/certificates.rt"

if [ "$#" -eq 0 ]; then
  echo "usage: scripts/turn-on-postgres-tls.sh <container>..." >&2
  exit 1
fi

# The server names these files by itself, in the folder of its data, and refuses a key that others can read.
for container in "$@"; do
  for file in SERVER:server.crt KEY:server.key; do
    # The server skips the two lines of Rattle around each text.
    sed -n "/^pub const ${file%%:*}:/,/^\";/p" "$certificates" |
      docker exec --interactive --user postgres "$container" sh -euc 'umask 077; cat >"$PGDATA/$1"' sh "${file#*:}"
  done
  query() {
    docker exec --user postgres "$container" psql --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command "$1"
  }
  query "ALTER SYSTEM SET ssl = on"
  query "SELECT pg_reload_conf()" >/dev/null

  # The server reads its settings again a moment after the call. A certificate it can not use it only names in its log,
  # and goes on without TLS, so the answer to a request for TLS counts: S for yes.
  tries=0
  until [ "$(docker exec "$container" bash -c '
    exec 3<>/dev/tcp/127.0.0.1/5432
    printf "\0\0\0\10\4\322\26\57" >&3
    head -c 1 <&3')" = S ]; do
    if [ "$tries" -eq 100 ]; then
      docker logs --tail 20 "$container" >&2
      echo "turn-on-postgres-tls.sh: the server in $container did not turn TLS on" >&2
      exit 1
    fi
    tries=$((tries + 1))
    sleep 0.1
  done
done
