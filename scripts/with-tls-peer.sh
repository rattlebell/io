#!/usr/bin/env bash
# Runs a command beside a TLS 1.3 server of openssl: with-tls-peer.sh <command> [<argument>...]
#
# The server listens on a port of the loopback interface that the system picks, and the command finds the port in
# TLS_PEER_PORT. It answers each request with its status page, has the certificate EXPIRED of
# tests/src/tls_async/certificates.rt for expired.example, and SERVER for every other name. It ends with the command,
# whose exit status is the one of this script.
#
# Without OpenSSL 1.1.1 or newer the command runs alone and TLS_PEER_PORT is not set. LibreSSL, the openssl of macOS,
# counts as that: its s_server takes no address to listen on, so it would stand open to the network. A server that does
# not start although OpenSSL is there is a failure.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
certificates="$root/tests/src/tls_async/certificates.rt"

fail() {
  echo "with-tls-peer.sh: $1" >&2
  exit 1
}

[ "$#" -gt 0 ] || fail "usage: scripts/with-tls-peer.sh <command> [<argument>...]"

knows_tls_1_3() {
  case "$(openssl version 2>/dev/null)" in
    "OpenSSL "*) ;;
    *) return 1 ;;
  esac
  case "$(openssl s_server -help 2>&1 </dev/null)" in
    *-tls1_3*) ;;
    *) return 1 ;;
  esac
}

if ! knows_tls_1_3; then
  echo "with-tls-peer.sh: this machine has no OpenSSL with TLS 1.3, so the command runs without that server" >&2
  unset TLS_PEER_PORT
  exec "$@"
fi

server=
folder=$(mktemp -d)
finish() {
  if [ -n "$server" ]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -r "$folder"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# openssl skips the two lines of Rattle around each text.
for name in SERVER EXPIRED KEY; do
  sed -n "/^pub const $name:/,/^\";/p" "$certificates" >"$folder/$name.pem"
done

openssl s_server -accept 127.0.0.1:0 -tls1_3 -www -cert "$folder/SERVER.pem" -key "$folder/KEY.pem" \
  -servername expired.example -cert2 "$folder/EXPIRED.pem" -key2 "$folder/KEY.pem" \
  </dev/null >"$folder/output" 2>&1 &
server=$!

# It names its port once it listens. Ten seconds are far more than it takes.
port=
tries=0
while [ -z "$port" ]; do
  if [ "$tries" -eq 100 ] || ! kill -0 "$server" 2>/dev/null; then
    cat "$folder/output" >&2
    fail "the server of $(openssl version) did not start"
  fi
  tries=$((tries + 1))
  sleep 0.1
  port=$(sed -n 's/^ACCEPT 127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p' "$folder/output")
done

status=0
TLS_PEER_PORT="$port" "$@" || status=$?
exit "$status"
