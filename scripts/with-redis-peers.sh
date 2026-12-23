#!/usr/bin/env bash
# Runs a command beside servers of Redis and Valkey: with-redis-peers.sh <command> [<argument>...]
#
# REDIS_PEER_CONTAINERS names their docker containers, with a space between two. Each runs an image of Redis or Valkey and
# publishes the ports 6379 and 6380. The script gives each the certificate SERVER of
# tests/src/redis_async/certificates.rt and switches TLS on at its port 6380. The command finds the servers in
# REDIS_PEERS, each by a URL without TLS and one with it, with a space between two. The containers stand as before when
# it ends, but for TLS, and the exit status is the one of the command.
#
# Without REDIS_PEER_CONTAINERS the command runs alone and REDIS_PEERS is not set. A container that is named and does not
# answer is a failure.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
certificates="$root/tests/src/redis_async/certificates.rt"

fail() {
  echo "with-redis-peers.sh: $1" >&2
  exit 1
}

[ "$#" -gt 0 ] || fail "usage: scripts/with-redis-peers.sh <command> [<argument>...]"

if [ -z "${REDIS_PEER_CONTAINERS:-}" ]; then
  echo "with-redis-peers.sh: REDIS_PEER_CONTAINERS names no container, so the command runs without those servers" >&2
  unset REDIS_PEERS
  exec "$@"
fi

# The user of the server in the container is another one, so all may read. The key is public anyway.
folder=$(mktemp -d)
trap 'rm -r "$folder"' EXIT
chmod 755 "$folder"
for name in SERVER KEY; do
  sed -n "/^pub const $name:/,/^\";/p" "$certificates" | sed -n '/^-----BEGIN/,/^-----END/p' >"$folder/$name.pem"
done
chmod 644 "$folder"/*.pem

# The port of this machine that the port $2 of the container $1 is published at.
published() {
  docker port "$1" "$2/tcp" | sed -n '1s/.*://p'
}

peers=
for container in $REDIS_PEER_CONTAINERS; do
  docker cp --quiet "$folder/." "$container:/tls-of-the-tests"
  # Both images have the client under this name. It ends with 0 after an error of the server too, hence the look at what
  # it says.
  answer=$(docker exec "$container" redis-cli CONFIG SET \
    tls-cert-file /tls-of-the-tests/SERVER.pem tls-key-file /tls-of-the-tests/KEY.pem \
    tls-auth-clients no tls-port 6380)
  [ "$answer" = OK ] || fail "the server in $container did not switch TLS on: $answer"
  plain=$(published "$container" 6379)
  secure=$(published "$container" 6380)
  [ -n "$plain" ] && [ -n "$secure" ] || fail "$container does not publish the ports 6379 and 6380"
  peers="$peers redis://localhost:$plain rediss://localhost:$secure"
done

status=0
REDIS_PEERS="${peers# }" "$@" || status=$?
exit "$status"
