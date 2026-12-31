# @rattlebell/mysql_async

A client for MySQL and MariaDB on the runtime [`beasync`][beasync]. It logs in over TLS that is always checked, prepares
statements and sends their values apart from them, reads rows typed or as a stream, and has transactions that roll back
when they drop, named locks, scripts for migrations, and a pool that resets each session before the next caller has it.

- **MySQL cannot be reached over TLS yet.** MySQL 8.4 and 9.7 agree on a key by P-256, P-384, or P-521 alone, and
  [`rattlebell__tls`][tls] offers X25519 alone so far. So such a server refuses each handshake, which is
  `ConnectError::Tls`, also with `ssl-mode=PREFERRED`. MariaDB takes X25519. "MySQL without TLS" below says how to
  reach MySQL until then, and where that is safe.
- **Every session starts in the same state**, whatever the server is set to. "The state of a session" below has it.

Built without proofs so far: its functions are partial, so a `#[total]` caller cannot call them yet.

## Example

```rust
use std::fmt::Display;

use beasync::Handle;
use rattlebell__mysql_async::{Client, Pool, PoolLimits, Settings, Value};

rattlebell__mysql_async::beasync_sockets!(Stream);
rattlebell__mysql_async::beasync_connector!(Connecting, Stream);

fn main() -> Result<(), String> {
    let runtime = beasync::Runtime::new().map_err(text)?;
    let handle = runtime.handle();
    let settings = Settings::from_url("mariadb://app:secret@db.example/shop?ssl-ca=/etc/db/ca.pem").map_err(text)?;
    // Reads the CA, and connects to nothing yet.
    let client = Client::new(handle, Connecting, settings).map_err(text)?;
    let pool = Pool::new(PoolLimits::default(), client);
    beasync::block_on(async {
        let result = sell(&pool, "Emma", 2).await;
        pool.close().await;
        result
    })
}

async fn sell(pool: &Pool<Stream>, title: &str, count: i64) -> Result<(), String> {
    let mut connection = pool.take().await.map_err(text)?;

    // Whatever returns before the commit rolls back.
    let mut transaction = connection.begin().await.map_err(text)?;
    let update = "UPDATE books SET stock = stock - ? WHERE title = ?";
    transaction.execute(update, &[Value::from(count), Value::from(title)]).await.map_err(text)?;
    transaction.commit().await.map_err(text)?;

    for row in connection.fetch_all("SELECT title, stock FROM books", &[]).await.map_err(text)? {
        let title: String = row.get(0).map_err(text)?;
        let stock: Option<i64> = row.get_named("stock").map_err(text)?;
        println!("{}: {:?}", title, stock);
    }
    Ok(())
}

fn text(error: impl Display) -> String {
    error.to_string()
}
```

The program names `beasync` as a dependency of its own; the README of the [repository][repository] says under "Using a
version early" how a project takes a version younger than 72 hours. The two macros write the sockets into your program;
they and the traits `Socket` and `Connector` are those of [`rattlebell__net_async`][net_async], whose README says why a
program declares its sockets.

## API

Each async function is `#[unconfined]`, and so are `Client::new`, `Pool::new`, and the clone of a `Pool`.

### Settings

- `Settings::from_url(url) -> Result<Settings, SettingsError>`, or `Settings::new(host, user)`, whose public fields a
  program then sets. It reads no file.
- `Client::new(&handle, connector, settings) -> Result<Client<C>, SetupError>`: reads the roots and the key of the
  server once. It blocks the thread, so call it in a task by `Handle::spawn_blocking`.
- `client.connect() -> Result<Connection<C::Socket>, ConnectError>`, async: one connection, without a pool.

The URL has the scheme `mysql` or `mariadb`, which mean the same, then the user, the password, the host, the port, and
the database, each percent-decoded: an `@` of a password is `%40`. Its parameters, each at most once:

| Parameter                | Its value                                | The field of `Settings`   | Default    |
| ------------------------ | ---------------------------------------- | ------------------------- | ---------- |
| `ssl-mode`               | one of the five names below, in any case | `ssl_mode`                | `Verified` |
| `ssl-ca`                 | the path of a PEM file                   | `trust`, as `Trust::File` | `System`   |
| `get-server-public-key`  | `true` or `false`                        | `server_key`, as `Asked`  | `Unused`   |
| `server-public-key-path` | the path of a PEM file                   | `server_key`, as `File`   | `Unused`   |
| `connect-timeout`        | whole seconds, at least 1                | `connect_timeout`         | 10 seconds |
| `answer-timeout`         | whole seconds, at least 1                | `answer_timeout`          | 60 seconds |
| `statement-cache`        | a whole number                           | `statement_cache`         | 100        |

In a parameter a `+` is a blank, as in every query of a URL, and `%2B` is a `+`. An unknown parameter is an error, since
a typo in `ssl-mode` must not weaken a connection. No `SettingsError` repeats a part of the URL. Three fields have no
parameter: `max_packet_bytes`, 64 MiB; `max_result_bytes`, 256 MiB; and `ping_after`, 30 seconds, how long a connection
may lie idle in a pool before the server is asked for a sign of life.

### Statements

`Connection`, `PooledConnection`, `Transaction`, and `NamedLock` dereference to `Session<S>`, so code that only runs
statements takes a `&mut Session<S>` and works in each. All of these are async but `set_answer_timeout`:

- `execute(sql, &[Value]) -> Result<Completion, Error>`: the changed rows, the last id, and the count of the warnings.
- `fetch_all(sql, &[Value]) -> Result<Vec<Row>, Error>`, `fetch_first`, which gives an `Option<Row>`, and
  `fetch_results`, which gives a `Vec<ResultSet>` for a `CALL` with several results.
- `stream(sql, &[Value]) -> Result<Results<'_, S>, Error>`: one row at a time by `next_row`, however many there are;
  `next_result`, `columns`, and `completion` beside it.
- `run_text(statement) -> Result<Vec<ResultSet>, Error>`: one statement that cannot be prepared, such as `LOCK TABLES`.
- `run_script(script) -> Result<(), ScriptError>`: many, such as a migration. It is cut at `;` outside of quotes and
  comments, and by `DELIMITER`, as the client `mysql` does it, and stops at the first one that fails, whose number the
  error has. Unlike there, `DELIMITER` counts only at the start of a line and takes its word as it stands, without
  quotes, and no other command of the client is known, such as `source`. The doc of `script::cut_statements` has every
  difference.
- `warnings() -> Result<Vec<Warning>, Error>`: those of the last statement.
- `set_answer_timeout(most)`: for one slow statement.

**No value ever stands in a statement.** The functions that take values prepare the statement and send the values apart
from it, so none can change what it does. The two that begin with `run_` take no values, and are for a text you wrote
yourself: never format a value into it.

A `Row` gives a value by `get::<T>(index)` and `get_named::<T>(name)`, for each `T` that is a `FromValue`:

| `T`                           | The columns it reads                                                          |
| ----------------------------- | ----------------------------------------------------------------------------- |
| every integer, such as `i64`  | the integers and `YEAR`, as far as the type holds the number                  |
| `bool`                        | the same, where the number is 0 or 1                                          |
| `f64`                         | `DOUBLE` and `FLOAT`; for a `DECIMAL` or an integer write `CAST(… AS DOUBLE)` |
| `Decimal`                     | `DECIMAL`, which a `SUM` of integers gives too                                |
| `String`                      | the texts, `ENUM`, `SET`, and `JSON`                                          |
| `Vec<u8>`                     | the bytes, `BIT`, and the texts, but not the `JSON` of MySQL                  |
| `Date`, `Time`, `DateTime`    | `DATE`; `TIME`; `DATETIME` and `TIMESTAMP`                                    |
| `Option<T>`                   | what `T` reads, and `NULL`                                                    |
| `Value`                       | every column                                                                  |

None of them loses a part of a value: what a type cannot hold as a whole is a `ReadError`. `row.values()` and
`row.into_values()` give the `Value`s themselves. `Value`, `Decimal`, `Date`, `Time`, `DateTime`, `Column`, and
`Completion` are those of [`rattlebell__mysql`][mysql].

### Transactions and locks

- `connection.begin()`, and `begin_with(TransactionOptions)` for an `Isolation` or a read-only one, give a
  `Transaction`, which ends by `commit()` or `rollback()`. `savepoint()` gives a `Transaction` inside of it, which can
  be taken back alone.
- `connection.lock(name, wait) -> Result<Option<NamedLock>, Error>`: a lock by `GET_LOCK`, or `None` where another
  session kept it for all of `wait`. It ends by `release()`, and has `begin`, `begin_with`, and `lock` as a connection
  does, for a migration under a lock.

### Connections and the pool

- `Connection` has `ping`, `reset`, `close`, `server_version`, and `connection_id`, which `KILL` takes.
- `Pool::new(PoolLimits, client) -> Pool<S>`, whose clones are the same pool; `take() -> Result<PooledConnection<S>,
  TakeError<ConnectError>>`; and `close()`. `PoolLimits` and `TakeError` are those of
  [`rattlebell__pool_async`][pool_async], whose README has the defaults, such as 10 connections and 30 seconds of
  waiting. `S` is the socket and not the connector: `Pool<Stream>` in the example. Generic code over it asks for
  `S: Socket`.

### Errors

- `Error`, of a statement. After `Server`, which has the error of the server, and after `ParameterCount`,
  `CommandTooLarge`, `ResultTooLarge`, `TransactionLost`, and `LockRefused` the connection goes on. After
  `EndedByServer`, `Protocol`, `Socket`, `TimedOut`, `Closed`, and `SessionChanged` it has ended, and a statement
  without its answer may have run or not.
- `ServerError` has `code`, such as 1062 for a duplicate key, and `sql_state`, such as `23000`. Its text can hold a
  value of the statement, so no `Debug` or `Display` shows it: take it from `message`, and mind where it goes. A
  `Warning` does the same.
- `ConnectError`, of a login; `SetupError`, of `Client::new`; `SettingsError`; `ScriptError`; and `ReadError`, of a
  value that is none of the type asked for.

## The state of a session

Each session is put into it after the login and after each reset, by this one statement:

```sql
SET NAMES utf8mb4, time_zone = '+00:00', autocommit = 1, sql_mode =
'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'
```

- **No setting changes it**, since code that writes statements rests on it: under this SQL mode a backslash escapes in a
  text and `"` quotes a text and no name, a `TIMESTAMP` is in UTC, and every text of Unicode comes through.
  `session_state::KNOWN_STATE` is the statement.
- **Your own `SET` lasts until the next reset**, which the pool does before the next caller. Leave `SET NAMES` alone,
  since the client reads and writes utf8mb4.
- **No reset takes back a `USE`, a `SET ROLE`, or a `SET SESSION AUTHORIZATION`.** So the client asks for the database,
  the role, and the account after the login and after each reset, and ends a session where one of them has changed.
- The collation is the default of the server for utf8mb4, and those differ between the servers.

## TLS and the password

- **TLS always checks the chain of the certificate and its name.** There is no mode without the check. To reach a server
  with a certificate of your own, trust its CA by `ssl-ca`. The five names of `ssl-mode` mean:

  | `ssl-mode`                                 | `SslMode`   | What it does here                                 |
  | ------------------------------------------ | ----------- | ------------------------------------------------- |
  | `DISABLED`                                 | `Disabled`  | no TLS                                            |
  | `PREFERRED`                                | `Preferred` | checked TLS where the server offers it, else none |
  | `REQUIRED`, `VERIFY_CA`, `VERIFY_IDENTITY` | `Verified`  | checked TLS, or no connection                     |

- **`PREFERRED` protects from nobody who can change bytes**, since such a one hides the offer of the server. It does not
  fall back after a check that failed.
- **`caching_sha2_password` and `mysql_native_password` are the methods it knows.** The first may ask for the password
  itself. Over TLS that is how it goes. Without TLS it is `ConnectError::PasswordNeedsTls`, unless `ServerKey` names
  the RSA key to encrypt it under. MySQL asks once for each account and then remembers it until it starts again;
  MariaDB asks at every login.
- **`ServerKey::Asked` trusts whoever answers.** Without TLS someone on the way can give a key of their own and read the
  password. So a program has to say it by name, and `ServerKey::File` or `ServerKey::Pem` with a copy of
  `public_key.pem` of the server is the better way.
- **`LOAD DATA LOCAL INFILE` is always refused**, also where the server allows it: the client never offers it, and a
  server that asks for a file of your machine all the same ends the connection. There is no switch.

### MySQL without TLS

Such a connection keeps the password secret and nothing else: whoever is on the way reads and changes every statement
and every row. So use it only where nobody can be, such as on the same machine or inside a tunnel. The URL is

```text
mysql://app:secret@localhost/shop?ssl-mode=DISABLED&server-public-key-path=/etc/db/public_key.pem
```

- The file is a copy of `public_key.pem` in the data directory of the server. `SHOW STATUS LIKE
  'Caching_sha2_password_rsa_public_key'` gives its text too.
- Without a key a login works only while the server remembers the account. A restart or a `FLUSH PRIVILEGES` ends that,
  and every login is `ConnectError::PasswordNeedsTls` from then on. So always name the key.
- The key has 2048 to 8192 bits, and an odd exponent above 1 of at most 32 bits. The password has at most as many bytes
  as the key less 43, which is 213 for a key of 2048 bits.

## How it behaves

- **A dropped call leaves nothing behind.** A timeout may drop any call. Its statement is still sent whole, and may have
  run or not; the next call first reads the answer nobody waits for, so no statement gets the answer of another. That
  costs the next call the rest of the answer, at most for the answer timeout, after which the connection has ended. So
  it is with a `Results` that drops early: end a statement with `LIMIT` in place of leaving many rows. A statement that
  runs at the server is not stopped.
- **A transaction that drops owes a rollback, and a lock its release.** A drop cannot wait, so the rollback goes out at
  once where the socket takes it, and the session pays what is left before its next statement. The rollback comes before
  the release, so nobody gets a lock while the work under it is still being undone.
- **`Error::TransactionLost` means that the server has ended the transaction.** A deadlock rolls all of it back, and a
  statement such as `CREATE TABLE` commits it. The next statement, or the `commit`, is then refused and not sent, since
  it would run outside of any transaction. A `rollback()` gives it too, since it came too late to take anything back:
  after a deadlock the work is undone, and after a `CREATE TABLE` what ran before it stays. A migration that has DDL in
  a transaction meets this first: run DDL outside of one.
- **The pool resets a session when it comes back**, in a task of its own: an open transaction, locks, variables,
  temporary tables, prepared statements, and the answer timeout are gone, and the state above is set again. What fails
  or is cancelled there closes the connection. Until the reset ends the connection keeps its place under the limit. One
  that lay idle for `ping_after` or longer gets a ping before it goes out. The reset and the ping each have
  `connect_timeout`, since a new connection is there in that time.
- **A `USE` ends a pooled connection**, and so do a `SET ROLE` and a `SET SESSION AUTHORIZATION`. No reset takes them
  back, so a session with another database, role, or account than after its login is closed, and `Connection::reset`
  gives `Error::SessionChanged`. Name the database in the statement, or hold a pool for each, and for each role.
- **A `USE` or a `SET` has the statements behind it prepared anew**, which costs each of them one more round trip. The
  server runs a prepared statement in the database, and reads its quotes by the SQL mode, of the time it was prepared.
  So every kept statement is closed before a statement whose first word is one of the two, or that starts with a
  `/*! … */`. The client does not see such a change inside of another statement, such as an `EXECUTE IMMEDIATE` of
  MariaDB: send it on its own.
- **Everything is bounded:**

  | What                                                          | Bound                                              |
  | ------------------------------------------------------------- | -------------------------------------------------- |
  | the whole of `connect`: lookup, TLS, login, first statements  | `connect_timeout`, 10 seconds                      |
  | each wait for a packet, and the sending of a command          | `answer_timeout`, 60 seconds                       |
  | the wait for a named lock                                     | its `wait`, and the answer timeout on top          |
  | one packet, such as a row or a statement with its values      | `max_packet_bytes`, 64 MiB                         |
  | the rows of one call that are collected, by their memory      | `max_result_bytes`, 256 MiB; `stream` has none     |
  | the prepared statements of a connection                       | `statement_cache`, 100, the least recently used go |

  The answer timeout holds each packet and not a whole answer, so put `beasync::time::timeout` around a call that has to
  end by a time.

## Traits

`SslMode`, `Trust`, `ServerKey`, `TransactionOptions`, `Isolation`, `ServerError`, `Warning`, `WarningLevel`,
`ReadError`, `ValueError`, `SettingsError`, `ServerKeyError`, and `script::Unclosed` have the lawful `Eq`, `Ord`, and
`Hash`. These have fewer traits:

- `Settings`, `Password`, and `Client` hold the password, and `Session`, `Connection`, `Results`, `Transaction`,
  `NamedLock`, `Pool`, and `PooledConnection` stand for connections with their secrets. So they have no comparison, no
  `Hash`, and no `Debug`.
- `Value`, `Row`, and `ResultSet` may hold an `f64`, so they have the loose `PartialEq` alone. `Debug` of a `Row` and a
  `ResultSet` shows no value; that of a `Value` does.
- `Decimal` has no `Ord`, since it is held as its digits, whose order is not that of the numbers.
- `Error`, `ConnectError`, `SetupError`, and `ScriptError` may hold an error of the kernel, which has no comparison and
  no hash.

## The servers it is held against

`scripts/with-mysql-servers.sh` of the repository runs the tests beside MySQL 8.4 and 9.7 and MariaDB 10.11, 11.4, 11.8,
and 12.3, and CI does so for each change. The same behaviour is held against a server inside the test program.

## Limits

- No compression, no client certificates, no other method of authentication such as `client_ed25519`, no replication,
  and no several statements in one command. TLS is 1.3 alone, by [`rattlebell__tls_async`][tls_async].
- A statement above `max_allowed_packet` of the server, which can be far below `max_packet_bytes`, is
  `Error::EndedByServer` with 1153: the server ends the connection for it.
- The name of a lock has at most 64 characters on MySQL, and none that takes four bytes in UTF-8, such as an emoji.
- A statement that failed is never sent again by itself. After a deadlock, repeat the whole transaction.
- No secret is erased from memory when a connection ends, and nobody has audited the code.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[mysql]: https://rattlebell.com/packages/rattlebell__mysql
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[pool_async]: https://rattlebell.com/packages/rattlebell__pool_async
[repository]: https://github.com/rattlebell/io
[tls]: https://rattlebell.com/packages/rattlebell__tls
[tls_async]: https://rattlebell.com/packages/rattlebell__tls_async
