#!/usr/bin/env bash
# Runs a command beside real servers of MySQL and MariaDB: with-mysql-servers.sh <command> [<argument>...]
#
# It starts the official image of each version below in a container of its own, waits until each takes a login over TCP,
# and hands the command their names and ports in MYSQL_SERVERS, such as "mysql-8.4=32768 mariadb-10.11=32769". The
# containers end with the command, whose exit status is the one of this script, and at a signal.
#
# Each server listens on a port of the loopback interface that the system picks, takes logins with TLS and without, and
# has the certificate LOCAL of tests/src/tls_async/certificates.rt. Its data stands in memory. The accounts `sha2` and
# `native`, named by their method, have the password `open sesame`, and `open` has none. All of them may do everything
# in the database `test`, and `open` may have the server forget the logins before.
#
# It needs Docker and fails without it, so it is a check of its own and no part of scripts/check.sh.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
certificates="$root/tests/src/tls_async/certificates.rt"
tests="$root/tests/src/mysql_async/servers.rt"

# How long all servers together may take until each takes a login. They need about 20 seconds on 4 cores.
patience=180

fail() {
  echo "with-mysql-servers.sh: $1" >&2
  exit 1
}

[ "$#" -gt 0 ] || fail "usage: scripts/with-mysql-servers.sh <command> [<argument>...]"
docker version >/dev/null 2>&1 || fail "no Docker answers on this machine"
# Under another name the tests would leave the servers out and pass.
grep -Fqx 'const SERVERS: &str = "MYSQL_SERVERS";' "$tests" || fail "$tests does not read MYSQL_SERVERS"

folder=$(mktemp -d)
# By it the containers of this run are found, also those whose start was cut off.
label="with-mysql-servers=$(basename "$folder")"
# The processes a signal ends, and those it has to wait for, since each of them leaves a container behind.
running=
starting=
finish() {
  trap '' HUP INT TERM
  # shellcheck disable=SC2086 # One word for each process.
  [ -z "$running" ] || kill $running 2>/dev/null || true
  # shellcheck disable=SC2086
  [ -z "$starting" ] || wait $starting || true
  containers=$(docker ps --all --quiet --filter "label=$label") || true
  # shellcheck disable=SC2086
  [ -z "$containers" ] || docker rm --force --volumes $containers >/dev/null || true
  rm -r "$folder"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# The supported LTS versions, each at the digest its tag named when it was written here. `docker pull mysql:8.4` prints
# the one the tag names now: renew all of them together, and add a new LTS version here and to the list of servers.rt.
image_of() {
  case "$1" in
    mysql-8.4) echo "mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea" ;;
    mysql-9.7) echo "mysql:9.7@sha256:5f4a2cb7e07ec00c119d129fea05b4f6013017ff1967eec9754c33dbb076be96" ;;
    mariadb-10.11) echo "mariadb:10.11@sha256:c337adf7a93246ddfda55015e45c8c7a0c7cb04674e4fcde7f8c471dd4f1cf71" ;;
    mariadb-11.4) echo "mariadb:11.4@sha256:a106fece95d9c406df814614fb6c7922df0687a04b38810c794223e12758eca0" ;;
    mariadb-11.8) echo "mariadb:11.8@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8" ;;
    mariadb-12.3) echo "mariadb:12.3@sha256:b34e1f2b9d369e43e98f3345357ad009bbbe05ccba97c83f1ee616b6f614d021" ;;
  esac
}
names="mysql-8.4 mysql-9.7 mariadb-10.11 mariadb-11.4 mariadb-11.8 mariadb-12.3"

# The options only this server takes: MySQL 8.4 has mysql_native_password switched off and 9 has it no more, and
# caching_sha2_password is a plugin of MariaDB from 11.4 on.
options_of() {
  case "$1" in
    mysql-8.4) echo "--mysql-native-password=ON" ;;
    mariadb-11.4 | mariadb-11.8 | mariadb-12.3) echo "--plugin-load-add=auth_mysql_sha2" ;;
  esac
}

write_accounts() {
  echo "CREATE DATABASE test;"
  echo "CREATE USER open@'%';"
  case "$1" in
    mysql-*) echo "CREATE USER sha2@'%' IDENTIFIED WITH caching_sha2_password BY 'open sesame';" ;;
    mariadb-10.11) ;;
    *) echo "CREATE USER sha2@'%' IDENTIFIED VIA caching_sha2_password USING PASSWORD('open sesame');" ;;
  esac
  case "$1" in
    mysql-8.4) echo "CREATE USER native@'%' IDENTIFIED WITH mysql_native_password BY 'open sesame';" ;;
    mysql-*) ;;
    *) echo "CREATE USER native@'%' IDENTIFIED VIA mysql_native_password USING PASSWORD('open sesame');" ;;
  esac
  echo "GRANT RELOAD ON *.* TO open@'%';"
  echo "GRANT ALL ON test.* TO open@'%';"
  for account in sha2 native; do
    case "$1 $account" in
      "mariadb-10.11 sha2" | "mysql-9.7 native") ;;
      *) echo "GRANT ALL ON test.* TO $account@'%';" ;;
    esac
  done
}

# The server in the container is another user, so it reads the key by the rights of everyone. On this machine nobody
# else gets past the folder, which is open to its owner alone.
mkdir "$folder/server"
for name in LOCAL KEY; do
  # openssl skips the two lines of Rattle around each text.
  sed -n "/^pub const $name:/,/^\";/p" "$certificates" >"$folder/server/$name.pem"
done
for name in $names; do
  write_accounts "$name" >"$folder/$name.sql"
done
chmod 755 "$folder/server"
chmod 644 "$folder"/server/*.pem "$folder"/*.sql

for name in $names; do
  image=$(image_of "$name")
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    docker pull --quiet "$image" >/dev/null &
    running="$running $!"
  fi
done
for pull in $running; do
  wait "$pull" || fail "an image was not pulled"
done
running=

# Besides the certificate and the methods, each server is set to what the client has to change or refuse: a time zone
# and a character set other than those of a session, files of a client, and no statement above 1 MiB. The other options
# and the variables of the images leave out what costs time at the start, and the native AIO of the kernel, of which a
# machine has too little for the servers of several runs.
for name in $names; do
  # shellcheck disable=SC2046 # No option or one.
  docker run --detach --label "$label" --publish 127.0.0.1::3306 --tmpfs /var/lib/mysql \
    --volume "$folder/server:/server:ro" \
    --volume "$folder/$name.sql:/docker-entrypoint-initdb.d/accounts.sql:ro" \
    --env MYSQL_ALLOW_EMPTY_PASSWORD=yes --env MYSQL_INITDB_SKIP_TZINFO=yes \
    "$(image_of "$name")" \
    --ssl-cert=/server/LOCAL.pem --ssl-key=/server/KEY.pem \
    --default-time-zone=+05:00 --character-set-server=latin1 --collation-server=latin1_swedish_ci \
    --local-infile=1 --max-allowed-packet=1M --skip-log-bin --skip-name-resolve \
    --performance-schema=OFF --innodb-use-native-aio=OFF $(options_of "$name") >"$folder/$name.id" &
  starting="$starting $!"
done
for start in $starting; do
  wait "$start" || fail "a container did not start"
done
starting=

# A login over TCP from inside the container. The images run their scripts on a server without TCP, so it comes through
# only once the last one is up.
takes_login() {
  case "$1" in
    mysql-*) client="mysql --ssl-mode=DISABLED" ;;
    *) client="mariadb --skip-ssl" ;;
  esac
  # shellcheck disable=SC2086 # The client and its option.
  docker exec "$2" $client --protocol=tcp --host=127.0.0.1 --user=open --execute="DO 1" >/dev/null 2>&1
}

servers=
SECONDS=0
for name in $names; do
  container=$(cat "$folder/$name.id")
  until takes_login "$name" "$container"; do
    if [ "$SECONDS" -ge "$patience" ] ||
      [ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]; then
      docker logs "$container" >&2
      fail "$name did not start"
    fi
    sleep 0.2
  done
  address=$(docker port "$container" 3306/tcp)
  servers="$servers $name=${address##*:}"
done

# Beside the shell and not in front of it, so that a signal ends the script at once and not only after the command.
MYSQL_SERVERS="${servers# }" "$@" <&0 &
running=$!
status=0
wait "$running" || status=$?
running=
exit "$status"
