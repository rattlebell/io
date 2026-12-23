# @rattlebell/mysql_async

A client for MySQL and MariaDB on the runtime [`beasync`][beasync]. It logs in over TLS that is always checked, prepares
statements and sends their values apart from them, reads rows typed or as a stream, and has transactions that roll back
when they drop, named locks, scripts for migrations, and a pool that resets each session before the next caller has it.

- **MySQL cannot be reached over TLS yet.** MySQL 8.4 and 9.7 agree on a key by P-256, P-384, or P-521 alone, and
  [`rattlebell__tls`][tls] 0.1.0 offers X25519 alone. So such a server refuses each handshake, which is
  `ConnectError::Tls`, also with `ssl-mode=PREFERRED`. MariaDB takes X25519. Reach MySQL by `ssl-mode=DISABLED`, and
  only where nobody can be on the way, such as on the same machine.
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

async fn sell(pool: &Pool<Connecting>, title: &str, count: i64) -> Result<(), String> {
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

### Settings

- `Settings::from_url(url) -> Result<Settings, SettingsError>`, or `Settings::new(host, user)`, whose public fields a
  program then sets. It reads no file.
- `Client::new(&handle, connector, settings) -> Result<Client<C>, SetupError>`: reads the roots and the key of the
  server once. It blocks the thread, so call it in a task by `Handle::spawn_blocking`.
- `client.connect() -> Result<Connection<C::Socket>, ConnectError>`, async: one connection, without a pool.

The URL has the scheme `mysql` or `mariadb`, which mean the same, then the user, the password, the host, the port, and
the database, each percent-decoded: an `@` of a password is `%40`. Its parameters, each at most once:

| Parameter                | Its value                                 | The field of `Settings`           | Default      |
| ------------------------ | ----------------------------------------- | --------------------------------- | ------------ |
| `ssl-mode`               | one of the five names below, in any case  | `ssl_mode`                        | `Verified`   |
| `ssl-ca`                 | the path of a PEM file                    | `trust`, as `Trust::File`         | `System`     |
| `get-server-public-key`  | `true` or `false`                         | `server_key`, as `Asked`          | `Unused`     |
| `server-public-key-path` | the path of a PEM file                    | `server_key`, as `File`           | `Unused`     |
| `connect-timeout`        | whole seconds, at least 1                 | `connect_timeout`                 | 10 seconds   |
| `answer-timeout`         | whole seconds, at least 1                 | `answer_timeout`                  | 60 seconds   |
| `statement-cache`        | a whole number                            | `statement_cache`                 | 100          |

An unknown parameter is an error, since a typo in `ssl-mode` must not weaken a connection. No `SettingsError` repeats a
part of the URL. Two fields have no parameter: `max_packet_bytes`, 64 MiB, and `max_result_bytes`, 256 MiB.

### Statements

`Connection`, `PooledConnection`, `Transaction`, and `NamedLock` dereference to `Session<S>`, so code that only runs
statements takes a `&mut Session<S>` and works in each. All of these are async but `set_answer_timeout`:

- `execute(sql, &[Value]) -> Result<Completion, Error>`: the changed rows, the last id, and the count of the warnings.
- `fetch_all(sql, &[Value]) -> Result<Vec<Row>, Error>`, `fetch_first`, which gives an `Option<Row>`, and
  `fetch_results`, which gives a `Vec<ResultSet>` for a `CALL` with several results.
- `stream(sql, &[Value]) -> Result<Results<'_, S>, Error>`: one row at a time by `next_row`, however many there are;
  `next_result`, `columns`, and `completion` beside it.
- `run_text(statement) -> Result<Vec<ResultSet>, Error>`: one statement that cannot be prepared, such as `LOCK TABLES`.
- `run_script(script) -> Result<(), ScriptError>`: many, such as a migration. It is cut at `;` and by `DELIMITER`, as
  the client `mysql` does it, and stops at the first one that fails, whose number the error has.
- `warnings() -> Result<Vec<Warning>, Error>`: those of the last statement.
- `set_answer_timeout(most)`: for one slow statement.

**No value ever stands in a statement.** The functions that take values prepare the statement and send the values apart
from it, so none can change what it does. The two that begin with `run_` take no values, and are for a text you wrote
yourself: never format a value into it.

A `Row` gives a value by `get::<T>(index)` and `get_named::<T>(name)`, for each `T` that is a `FromValue`, whose doc
says which columns each type reads. `row.values()` and `row.into_values()` give the `Value`s themselves. `Value`,
`Decimal`, `Date`, `Time`, `DateTime`, `Column`, and `Completion` are those of [`rattlebell__mysql`][mysql].

### Transactions and locks

- `connection.begin()`, and `begin_with(TransactionOptions)` for an `Isolation` or a read-only one, give a
  `Transaction`, which ends by `commit()` or `rollback()`. `savepoint()` gives a `Transaction` inside of it.
- `connection.lock(name, wait) -> Result<Option<NamedLock>, Error>`: a lock by `GET_LOCK`, or `None` where another
  session kept it for all of `wait`. It ends by `release()`, and has `begin`, `begin_with`, and `lock` as a connection
  does, for a migration under a lock.

### Connections and the pool

- `Connection` has `ping`, `reset`, `close`, `server_version`, and `connection_id`, which `KILL` takes.
- `Pool::new(PoolLimits, client)`, whose clones are the same pool; `take() -> Result<PooledConnection,
  TakeError<ConnectError>>`; and `close()`. `PoolLimits` and `TakeError` are those of
  [`rattlebell__pool_async`][pool_async], whose README has the defaults, such as 10 connections and 30 seconds of
  waiting.

### Errors

- `Error`, of a statement. After `Server`, which has the error of the server, and after `ParameterCount`,
  `CommandTooLarge`, `ResultTooLarge`, `TransactionLost`, and `LockRefused` the connection goes on. After
  `EndedByServer`, `Protocol`, `Socket`, `TimedOut`, `Closed`, and `DatabaseChanged` it has ended, and a statement
  without its answer may have run or not.
- `ServerError` has `code`, such as 1062 for a duplicate key, and `sql_state`, such as `23000`. Its text can hold a
  value of the statement, so no `Debug` or `Display` shows it: ask for it by `message()`, and mind where it goes. A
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
- The collation is the default of the server for utf8mb4, and those differ between the servers.

## TLS and the password

- **TLS always checks the chain of the certificate and its name.** There is no mode without the check. To reach a server
  with a certificate of your own, trust its CA by `ssl-ca`. The five names of `ssl-mode` mean:

  | `ssl-mode`                                 | `SslMode`   | What it does here                                         |
  | ------------------------------------------ | ----------- | --------------------------------------------------------- |
  | `DISABLED`                                 | `Disabled`  | no TLS                                                    |
  | `PREFERRED`                                | `Preferred` | checked TLS where the server offers it, else none         |
  | `REQUIRED`, `VERIFY_CA`, `VERIFY_IDENTITY` | `Verified`  | checked TLS, or no connection                             |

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
  it would run outside of any transaction. A migration that has DDL in a transaction meets this first: run DDL outside
  of one.
- **The pool resets a session when it comes back**, in a task of its own and within 5 seconds: an open transaction,
  locks, variables, temporary tables, prepared statements, and the answer timeout are gone, and the state above is set
  again. What fails or is cancelled there closes the connection. Until the reset ends the connection keeps its place
  under the limit. One that lay idle for 30 seconds or longer gets a ping before it goes out.
- **A `USE` ends a pooled connection.** No reset takes it back, so a session with another database than after its login
  is closed, and `Connection::reset` gives `Error::DatabaseChanged`. Name the database in the statement, or hold a pool
  for each.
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

`SslMode`, `Trust`, `ServerKey`, `ServerError`, `Warning`, `WarningLevel`, `ReadError`, `ValueError`, `SettingsError`,
and `ServerKeyError` have the lawful `Eq`, `Ord`, and `Hash`. These have fewer traits:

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
- A statement above `max_allowed_packet` of the server, which can be far below `max_packet_bytes`, is the error 1153.
  The server ends the connection with it, also where it comes as `Error::Server`, and the next call then says so.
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
