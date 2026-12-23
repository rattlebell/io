#!/usr/bin/env bash
# Runs a command beside real servers of MySQL and MariaDB: with-mysql-servers.sh <command> [<argument>...]
#
# It starts the official image of each version below in a container of its own, waits until each takes a login over TCP,
# and hands them to the command in MYSQL_SERVERS, with a space between two: the name, the port, and the accounts with a
# password, such as "mysql-9.7:32768:sha2 mariadb-11.4:32769:sha2,native". The containers end with the command, whose
# exit status is the one of this script, and at a signal.
#
# Each server listens on a port of the loopback interface that the system picks, takes logins with TLS and without, and
# has the certificate LOCAL of tests/src/certificates.rt. Its data stands in memory. The accounts `sha2` and `native`,
# named by their method, have the password `open sesame` and may do everything in the database `test`. `open` has no
# password, may do everything in `test` and `other`, may have the server forget the logins before, and may take the role
# `reader`.
#
# It needs Docker and fails without it, so it is a step of its own in CI and no part of scripts/check.sh.
set -eu

# Without the CDPATH of the caller, under which cd may find another folder and print it.
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
tests="$root/tests/src/mysql_async/servers.rt"
. "$root/scripts/peer.sh"

# The supported LTS versions and the accounts of each with a password: MySQL has mysql_native_password up to 8.4, and
# MariaDB caching_sha2_password from 11.4 on. Each image stands at the digest its tag named when it was written here.
# `docker pull mysql:8.4` prints the one the tag names now: renew all of them together, and add a new LTS version here
# and to the list of servers.rt.
images="mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea sha2,native
mysql:9.7@sha256:5f4a2cb7e07ec00c119d129fea05b4f6013017ff1967eec9754c33dbb076be96 sha2
mariadb:10.11@sha256:c337adf7a93246ddfda55015e45c8c7a0c7cb04674e4fcde7f8c471dd4f1cf71 native
mariadb:11.4@sha256:a106fece95d9c406df814614fb6c7922df0687a04b38810c794223e12758eca0 sha2,native
mariadb:11.8@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8 sha2,native
mariadb:12.3@sha256:b34e1f2b9d369e43e98f3345357ad009bbbe05ccba97c83f1ee616b6f614d021 sha2,native"

# How many seconds all servers together may take until each takes a login. They need about 20 on 4 cores.
patience=180

[ "$#" -gt 0 ] || fail "usage: scripts/with-mysql-servers.sh <command> [<argument>...]"
docker version >/dev/null 2>&1 || fail "no Docker answers on this machine"
# Under another name the tests would leave the servers out and pass.
grep -Fqx 'const SERVERS: &str = "MYSQL_SERVERS";' "$tests" || fail "$tests does not read MYSQL_SERVERS"

# The processes that pull an image, those that start a container, and the names of the containers.
pulls=
starts=
containers=
remove_servers() {
  trap '' HUP INT TERM
  # shellcheck disable=SC2086 # One word for each process or container, here and below.
  [ -z "$pulls" ] || kill $pulls 2>/dev/null || true
  # A start that is cut off could leave its container behind the removal.
  # shellcheck disable=SC2086
  [ -z "$starts" ] || wait $starts || true
  # shellcheck disable=SC2086
  [ -z "$containers" ] || docker rm --force --volumes $containers >/dev/null 2>&1 || true
}
set_up remove_servers

while read -r image _; do
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    docker pull --quiet "$image" >/dev/null &
    pulls="$pulls $!"
  fi
done <<<"$images"
for pull in $pulls; do
  wait "$pull" || fail "an image was not pulled"
done
pulls=

# The server in the container is another user, so it reads the key by the rights of everyone. On this machine nobody
# else gets past the folder, which is open to its owner alone.
mkdir "$folder/server"
for name in LOCAL KEY; do
  # openssl skips the two lines of Rattle around each text.
  sed -n "/^pub const $name:/,/^\";/p" "$root/tests/src/certificates.rt" >"$folder/server/$name.pem"
done
chmod 755 "$folder/server"
chmod 644 "$folder"/server/*.pem

# What the server $1 runs at its first start, for the accounts $2.
write_accounts() {
  echo "CREATE DATABASE test; CREATE DATABASE other; CREATE ROLE reader; CREATE USER open@'%';"
  echo "GRANT RELOAD ON *.* TO open@'%'; GRANT ALL ON test.* TO open@'%'; GRANT ALL ON other.* TO open@'%';"
  echo "GRANT reader TO open@'%';"
  for account in ${2//,/ }; do
    case "$account" in
      sha2) method=caching_sha2_password ;;
      native) method=mysql_native_password ;;
    esac
    case "$1" in
      mysql-*) echo "CREATE USER $account@'%' IDENTIFIED WITH $method BY 'open sesame';" ;;
      *) echo "CREATE USER $account@'%' IDENTIFIED VIA $method USING PASSWORD('open sesame');" ;;
    esac
    echo "GRANT ALL ON test.* TO $account@'%';"
  done
}

# Besides the certificate and the methods, each server is set to what the client has to change or refuse: a time zone
# and a character set other than those of a session, files of a client, and no statement above 1 MiB. The other options
# and the variables of the images leave out what costs time at the start, and the native AIO of the kernel, of which a
# machine has too little for the servers of several runs.
started=
while read -r image accounts; do
  name=${image%@*}
  name=${name/:/-}
  write_accounts "$name" "$accounts" >"$folder/$name.sql"
  chmod 644 "$folder/$name.sql"
  # The method that is not there or not on by itself.
  option=
  case "$name $accounts" in
    mysql-*native*) option=--mysql-native-password=ON ;;
    mariadb-*sha2*) option=--plugin-load-add=auth_mysql_sha2 ;;
  esac
  container="${folder##*/}-$name"
  containers="$containers $container"
  # shellcheck disable=SC2086 # No option or one.
  docker run --detach --name "$container" --publish 127.0.0.1::3306 --tmpfs /var/lib/mysql \
    --volume "$folder/server:/server:ro" \
    --volume "$folder/$name.sql:/docker-entrypoint-initdb.d/accounts.sql:ro" \
    --env MYSQL_ALLOW_EMPTY_PASSWORD=yes --env MYSQL_INITDB_SKIP_TZINFO=yes \
    "$image" \
    --ssl-cert=/server/LOCAL.pem --ssl-key=/server/KEY.pem \
    --default-time-zone=+05:00 --character-set-server=latin1 --collation-server=latin1_swedish_ci \
    --local-infile=1 --max-allowed-packet=1M --skip-log-bin --skip-name-resolve \
    --performance-schema=OFF --innodb-use-native-aio=OFF $option >/dev/null &
  starts="$starts $!"
  started="$started $name:$accounts"
done <<<"$images"
for start in $starts; do
  wait "$start" || fail "a container did not start"
done
starts=

# A login at the server $1 over TCP, from inside its container $2. The images run their scripts on a server without TCP,
# so it comes through only once the last one is up.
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
for server in $started; do
  name=${server%%:*}
  container="${folder##*/}-$name"
  until takes_login "$name" "$container"; do
    if [ "$SECONDS" -ge "$patience" ] ||
      [ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]; then
      docker logs "$container" >&2
      fail "$name did not start"
    fi
    sleep 0.2
  done
  address=$(docker port "$container" 3306/tcp)
  servers="$servers $name:${address##*:}:${server#*:}"
done

# Beside the shell and not in front of it, so that a signal ends the script at once and not only after the command.
MYSQL_SERVERS="${servers# }" "$@" <&0 &
child=$!
status=0
wait "$child" || status=$?
child=
exit "$status"
