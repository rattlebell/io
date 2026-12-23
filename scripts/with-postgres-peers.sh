#!/usr/bin/env bash
# Runs a command beside servers of PostgreSQL: with-postgres-peers.sh <command> [<argument>...]
#
# POSTGRES_PEER_CONTAINERS names the docker containers of those without TLS, and POSTGRES_TLS_PEER_CONTAINERS those that
# the script gives the certificate SERVER of tests/src/certificates.rt and switches TLS on in, with a space between two.
# Each runs an image of PostgreSQL with the password `secret` and publishes the port 5432. The command finds the servers
# in POSTGRES_PEERS, each by its port on the loopback interface, with /tls behind the one of a server with TLS, and a
# space between two. The containers stand as before when it ends, but for TLS, and the exit status is the one of the
# command.
#
# Without both variables the command runs alone and POSTGRES_PEERS is not set. A container that is named and does not
# answer is a failure.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
. "$root/scripts/peer.sh"

[ "$#" -gt 0 ] || fail "usage: scripts/with-postgres-peers.sh <command> [<argument>...]"

if [ -z "${POSTGRES_PEER_CONTAINERS:-}${POSTGRES_TLS_PEER_CONTAINERS:-}" ]; then
  echo "with-postgres-peers.sh: no variable names a container, so the command runs without those servers" >&2
  unset POSTGRES_PEERS
  exec "$@"
fi

peers=
# Adds the server in the container $1 to `peers`, with $2 behind its port.
add_peer() {
  port=$(published "$1" 5432)
  [ -n "$port" ] || fail "$1 does not publish the port 5432"
  peers="$peers $port$2"
}

for container in ${POSTGRES_PEER_CONTAINERS:-}; do
  add_peer "$container" ""
done

for container in ${POSTGRES_TLS_PEER_CONTAINERS:-}; do
  # The server names these files by itself, in the folder of its data, and refuses a key that others can read.
  for file in SERVER:server.crt KEY:server.key; do
    print_pem "$root/tests/src/certificates.rt" "${file%%:*}" |
      docker exec --interactive --user postgres "$container" sh -euc 'umask 077; cat >"$PGDATA/$1"' sh "${file#*:}"
  done
  docker exec --user postgres "$container" psql --quiet --output /dev/null --set ON_ERROR_STOP=1 \
    --command "ALTER SYSTEM SET ssl = on" --command "SELECT pg_reload_conf()"

  # The server reads its settings again a moment after the call. A certificate it can not use it only names in its log,
  # and goes on without TLS, so a connection that insists on TLS is what counts.
  wait_until docker exec --user postgres "$container" pg_isready --quiet --dbname "host=127.0.0.1 sslmode=require" || {
    docker logs --tail 20 "$container" >&2
    fail "the server in $container did not switch TLS on"
  }
  add_peer "$container" /tls
done

POSTGRES_PEERS="${peers# }" exec "$@"
