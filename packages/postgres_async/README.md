# @rattlebell/postgres_async

A PostgreSQL client on the runtime [`beasync`][beasync]: queries with bound parameters, rows as a whole or as a stream,
transactions with savepoints, COPY, LISTEN and NOTIFY, advisory locks, cancel, and a pool. The protocol itself comes
from `rattlebell__postgres`, the sockets from the program through [`rattlebell__net_async`][net_async].

A call may be dropped at any point, such as by a timeout: its answer reaches no later call, and the transaction or the
lock it was about is ended before the connection does anything else.

With `TlsMode::Require` no login ever goes over a connection without TLS, which `bell check` proves. "What is proven"
below says what else is, which functions are total, and what is not proven.

## Example

```rust
use std::error::Error as _;

use rattlebell__postgres_async::{
    Config, Connection, Database, Error, PoolSettings, TransactionOptions, UrlError, Value,
};

rattlebell__net_async::beasync_sockets!(Stream);
rattlebell__net_async::beasync_connector!(Connecting, Stream);

/// Moves `amount` from one account to another, or changes nothing.
async fn transfer(connection: &mut Connection, from: i64, to: i64, amount: i64) -> Result<(), Error> {
    let mut transaction = connection.begin(TransactionOptions::default()).await?;
    let update = "UPDATE account SET balance = balance + $2 WHERE id = $1";
    transaction.execute(update, &[Value::from(from), Value::from(-amount)]).await?;
    // Where this fails, the transaction is dropped before its commit, and the server rolls it back.
    transaction.execute(update, &[Value::from(to), Value::from(amount)]).await?;
    transaction.commit().await
}

async fn run(database: &Database) -> Result<(), Error> {
    let pool = database.pool(PoolSettings::default());
    let mut connection = match pool.take().await {
        Ok(connection) => connection,
        Err(error) => {
            println!("{}", error);
            return Ok(());
        }
    };
    transfer(&mut connection, 1, 2, 30).await?;
    let sql = "SELECT id, balance FROM account WHERE balance > $1";
    for row in connection.query(sql, &[Value::from(50i64)]).await? {
        println!("{} has {}", row.get::<i64>("id")?, row.get::<i64>("balance")?);
    }
    Ok(())
}

fn main() -> Result<(), UrlError> {
    let config = Config::from_url("postgresql://app:secret@db.example/shop?sslmode=require")?;
    let runtime = beasync::Runtime::new().unwrap();
    let database = Database::new(runtime.handle(), Connecting, config);
    if let Err(error) = beasync::block_on(run(&database)) {
        println!("{}", error);
    }
    Ok(())
}
```

The program names `beasync` and `rattlebell__net_async` as dependencies of its own; the README of the
[repository][repository] says under "Using a version early" how a project takes a version younger than 72 hours.

## Before you use it

- **Set `sslmode=require` for a server beyond your own network.** The default is `prefer`, as in libpq: TLS where the
  server has it and its certificate holds, and else plain, also where the server refuses the login that came over TLS.
  Whoever is on the way decides that, so it protects against nobody there. Where TLS stands, the certificate is
  always checked, the name of the host too, also with `require`, which in libpq checks nothing.
- **TLS needs PostgreSQL 18 or newer.** `rattlebell__tls` has TLS 1.3 with the key exchange X25519 alone, and
  PostgreSQL offers that from version 18 on. An older server refuses the handshake with the alert `HANDSHAKE_FAILURE`,
  so `require` ends in `OpenError::Tls`, and `prefer` goes on plain. A pooler or a proxy that speaks X25519 in front
  of an older server works.
- **Never write a value into the text of a statement.** `query`, `execute`, `run`, and `stream` take the values beside
  it. `run_script`, `copy_in`, and `copy_out` take none, as the protocol has no place for them there.

## API

Every call that waits is async and `#[unconfined]`, and so is each function that takes a `Handle`.

- `Config`, one server and one login: `Config::new(host, user)` with a public field for each setting, or
  `Config::from_url(url) -> Result<Config, UrlError>`. "The URL" below lists what it reads.
- `Database`, whose clones name the same:
  - `Database::new(handle: &Handle, connector: impl Connector, config: Config) -> Database`: connects to nothing yet.
  - `connect() -> Result<Connection, OpenError>`.
  - `pool(settings: PoolSettings) -> Pool`, and `subscribe(channels: Vec<Channel>) -> Subscription`.
  - `cancel(request: &CancelRequest) -> Result<(), OpenError>`: asks the server to cancel what the connection of
    `request` runs, within TLS where that connection has it or `TlsMode::Require` asks for it.
- `Connection`, one session:
  - `query(sql, parameters: &[Value]) -> Result<Vec<Row>, Error>`, and `execute` alike, which gives the number of rows.
  - `run(statements: &[Statement]) -> Result<Vec<Answer>, Error>`: several statements in one go, in one transaction.
  - `run_script(sql) -> Result<(), Error>`: statements with a semicolon between them, such as a migration.
  - `stream(sql, parameters, portion: u32) -> Result<RowStream, Error>`: `RowStream::next` gives the rows one by one,
    and the server sends `portion` of them at a time.
  - `begin(options: TransactionOptions) -> Result<Transaction, Error>`: with an isolation level, or read only.
  - `copy_in(sql) -> Result<CopyIn, Error>` with `send` and `finish`, and `copy_out(sql) -> Result<CopyOut, Error>` with
    `next`.
  - `advisory_lock(key: i64) -> Result<AdvisoryLock, Error>`, and `try_advisory_lock`, which does not wait.
  - `notify(channel: &Channel, payload: &str)`, `ping()`, `close()`, `is_encrypted()`, `set_call_deadline(most)`, and
    `cancel_request() -> Option<CancelRequest>`.
- `Transaction` and `AdvisoryLock` dereference to the `Connection`. `Transaction` has `commit`, `rollback`, `savepoint`,
  which gives a `Transaction` within this one, `advisory_xact_lock`, and `try_advisory_xact_lock`; `AdvisoryLock` has
  `release`.
- `Row`: `get::<T>(name)`, `get_at::<T>(number)`, and `columns()`. `FromValue` says which `T` a type fits: the integers,
  the floats, `bool`, `String`, `Vec<u8>`, `[u8; 16]` for a `uuid`, `Date`, `DateTime` and `Timestamptz`, `Numeric`,
  `Array`, a `Vec` of these, an `Option` for a column that may be NULL, and `Value`. A type without a form of its own,
  such as an enum or an `inet`, comes as the `String` the server writes for it.
- `Subscription`: `next() -> Result<Heard, Error>`, where `Heard` is `Listening` or `Notification`.
- `Pool`, whose clones name the same: `take() -> Result<PooledConnection, TakeError<OpenError>>`, and `close()`. A
  `PooledConnection` dereferences to the `Connection`, and its drop gives it back. `PoolSettings` holds the `PoolLimits`
  of `rattlebell__pool_async` and `check_after`.
- `Error`, for a call on a connection, and `OpenError`, for the way to one, from the lookup of the host to the login.
  `ServerError::diagnostic` holds what the server said, field by field: `code` with the SQLSTATE, `constraint`, `table`,
  `column`, and `message`.
- `config`, `session`, `statements`, `copy_protocol`, and `listening`, the rules of the client as decisions over values
  and bytes, without IO. You need them only to write a client of another kind.

The types of other packages in these signatures are given on, so a program needs no further dependency. Only
`session` takes some of `rattlebell__postgres` that are not.

The values among the types have the lawful `Eq`, `Ord`, and `Hash`, and `Debug`. These have fewer:

- `Config`, `Database`, `Connection`, `CancelRequest`, and `session::Session` hold a password or another secret, so they
  have no `Debug` and no comparison.
- `Pool`, `PooledConnection`, `Transaction`, `AdvisoryLock`, `RowStream`, `CopyIn`, `CopyOut`, and `Subscription` stand
  for connections, so they have neither.
- `Error` and `OpenError` may hold an error of the kernel, which has no comparison, so they have `Debug` alone.
- `copy_protocol::CopyProtocol` holds data of an answer that waits for its reader, so it has neither.
- `Statement`, `session::Sequence`, and `session::SessionEvent` only pass values on, and have neither.

### The URL

`postgresql://user:password@host:port/database?name=value&…`, or `postgres://`, as libpq reads it. A sign with a meaning
of its own there, such as `@` or `/` in a password, is written as a percent escape. The parameters:

| Parameter                                    | What it sets                                                      |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `host`, `port`, `user`, `password`, `dbname` | the same as the part of the URL, in whose place it stands         |
| `hostaddr`                                   | the address to connect to; `host` still names the server for TLS  |
| `sslmode`                                    | `disable`, `allow`, `prefer`, or `require`                        |
| `sslmode=verify-ca`, `sslmode=verify-full`   | the same as `require`, which checks the certificate and the name  |
| `ssl=true`                                   | the same as `sslmode=require`                                     |
| `sslrootcert`                                | a PEM file with the roots, or `system`, which is the default      |
| `sslrootcert=system`                         | also `sslmode=require` where the URL names no mode                |
| `connect_timeout`                            | `Deadlines::connect` in seconds, with 0 for ever                  |
| `application_name`, `options`                | settings of the session                                           |
| `channel_binding`                            | `disable` or `prefer`, which change nothing                       |

Each parameter replaces what stands before it, so of two with one name the last one counts, but for `application_name`
and `options`, which are all sent in their order. A port is 1 to 65535, here and behind the host, and a number is digits
alone, without a sign. Any other parameter is an error, and so is `channel_binding=require`, which some providers put
into their URLs: take it out. `sslrootcert=system` beside `disable`, `allow`, or `prefer` is an error as in libpq, since
these go on without a check of the certificate. A URL that names no user is one too, since this package reads neither
the user of the system, nor the variables of libpq, nor its password file.

## What is proven

`bell check` proves these claims, which the contracts in `src/` state in the words of `specs/`:

- **With `TlsMode::Require` no login and no request to cancel goes over a connection without TLS.** Each of the two is
  written by one function that asks for a connection within TLS then, and every caller of it is proven to have one.
- **The ways to a server are those of the table of `sslmode` in the manual of libpq.** `TlsMode::first_way` and
  `TlsMode::second_way` never name a way twice, `disable` and `require` have no second one, and a wrong password, the
  SQLSTATE `28P01`, leads to none. `config::choose_failure` gives the second failure, or the first one where the server
  refused the second way as such or has no TLS.
- **`Config::from_url` gives the settings of the section "The URL", or the first thing that is wrong and its place**, for
  every text. An unknown parameter, a value of the wrong kind, the port 0, and a URL without a user are refused, and
  `sslrootcert=system` gives `TlsMode::Require` or an error, never a weaker mode. A URL with neither that nor a mode has
  `TlsMode::Prefer`. The grammar of a URL is the one that `rattlebell__url` states and proves.
- `Config::new` holds the host and the user it is given, and the default of every other field. The `default` of
  `Deadlines`, `ResponseLimits`, `RootsSource`, and `TlsMode` is the one their documentation names.
- **The login says what the `Config` says**: the user, the database, the password, and the parameters in their order,
  with `ResponseLimits::message` as the longest message. The password may go in clear text only within TLS, and only
  with `Config::is_clear_text_password_allowed`.
- **The name of a channel cannot leave its quotes.** `Channel::new` takes each text of 1 to 63 bytes without a zero
  byte, and gives `Empty`, `TooLong`, or `ZeroByte` for any other. `Channel::as_str` gives such a name back.
  `Channel::listen_statement` is `LISTEN` and the name in quotes, each quote of its own doubled. By the law
  `name_read_back` the server reads that back as the name, up to the last quote, so nothing of a name is taken as SQL.
- **The pause of a subscription doubles up to 30 seconds.** The longest one is 100 milliseconds after the first failure
  in a row and doubles with each further one, up to 30 seconds. Each pause lies between half of its longest and its
  longest. A connection that stood for 30 seconds starts the count anew. The other methods of `listening::Listening` are
  exact too, such as that a silent server is asked once and then given up.
- `TransactionOptions::begin_statement` names the isolation level and `READ ONLY` where the options ask for them, and
  nothing else.
- `Session::mark_sent` takes as many bytes from the front of `Session::unsent` as the socket took, or all of them where
  it counts more, and changes nothing else.

The functions named here are total: they never panic and always end. Every other one is partial, so a `#[total]` caller
cannot call it.

Not proven:

- What `Database::connect` and `Database::cancel` give back. Their deadline is `timeout` of `beasync`, which does not
  say that it passes on what it waited for. The claims above hold for all that is written on the way.
- That a connection within TLS protects what it carries. That is the word of `rattlebell__tls_async`.
- Anything of the answers and the data of COPY that a `Session` reads, of `Row`, and of `Pool`. The tests hold these.

## How it behaves

- **A dropped call leaves the connection in order.** What it sent may still run at the server. The next call first reads
  that answer to its end and drops it, so it waits behind a statement that takes long; `Database::cancel` cuts that
  short. `Error::TimedOut` is the same case, by `Deadlines::call`, which is 30 seconds and holds the work of the server:
  give a migration its own with `set_call_deadline`.
- **Nobody knows what became of a commit without an answer.** After `Error::TimedOut`, `Error::Socket`, or a drop in
  `commit`, `CopyIn::finish`, or a statement outside of a transaction, it may have been done or not.
- **A transaction dropped before its commit is rolled back**, a savepoint alike, before the connection runs anything
  else. Should the server refuse that, the connection ends. An `AdvisoryLock` that is dropped is given up in the same
  way; within a transaction that failed the server refuses that, so there the connection ends.
- **A wait for an advisory lock that the server ends may have got it.** After a cancel, a `statement_timeout`, or a
  `lock_timeout`, the SQLSTATEs `57014` and `55P03`, the server may have granted the lock just before, and says nothing
  of it. So the connection gives it up before it runs anything else. Where an `AdvisoryLock` of the same key stands
  around the call, that would give up its hold, so the connection ends in its place.
- **Prepared statements are kept**, 100 per connection, the least used one closed first. Where the server forgot one, or
  a migration changed its columns or the type behind a parameter, the statement is prepared again and runs once more,
  unless a transaction is open: that has failed then, and the caller runs it again as a whole. The server refuses a
  wrong value in the same way as one of a changed type, so at a kept statement such a value costs a second round trip
  before the caller gets the error. Several statements in one `run` go once more only where the first of them was
  refused; behind one that had started, the caller gets the error and runs the call again. The first use of a statement
  reads text, each later one the binary form. A `FETCH`, an `EXECUTE`, and whatever else may answer other columns each
  time is described at each use, and reads text.
- **Behind a pooler in its transaction mode**, such as PgBouncer, set `Config::cached_statements` to 0, since two
  statements may meet two sessions there. Advisory locks of the session and `subscribe` do not work through one.
- **A subscription loses messages, and says when.** `Heard::Listening` comes first, and again after each break; what was
  sent before it may be lost. So keep the work in a table, use NOTIFY as the bell, and read the table at each
  `Heard::Listening`:

  ```rust
  async fn work(database: &Database, orders: Channel) -> Error {
      let mut subscription = database.subscribe(vec![orders]);
      loop {
          match subscription.next().await {
              Ok(Heard::Listening) => println!("read all that waits in the table"),
              Ok(Heard::Notification(heard)) => println!("read the order {}", heard.payload),
              // Such as a wrong password, which no further attempt changes.
              Err(Error::Open(OpenError::Refused(error))) => return Error::Server(error),
              // The next call connects again, after a pause that grows from 100 milliseconds to 30 seconds.
              Err(error) => println!("{}", error),
          }
      }
  }
  ```

- **A pooled connection is as new.** On its way back, a statement that still runs is cancelled after 100 milliseconds,
  an open transaction is rolled back, and the settings, the locks, the temporary tables, and the cursors are given up.
  One that is not through with that within 5 seconds is closed. A `PREPARE` made by hand stays. Do not send a
  `CancelRequest` of a connection that went back: it would meet the next caller.
- **An idle connection is checked before it is lent**: by its socket, and by a `ping` where it lay idle for longer than
  `PoolSettings::check_after`, 30 seconds by default. `PoolLimits` bounds the age, the idle time, and the wait.
- **The server is held to limits.** A message has at most 16 MiB, and the rows of one call have 64 MiB together, or the
  connection ends; `ResponseLimits` sets both, and `stream` and `copy_out` read an answer of any size.
- **No error shows a value.** `Display` and `Debug` of `Error`, `ServerError`, and `Row` leave out the values, and the
  text of the server, which repeats values. `ServerError::diagnostic` has that text for the program that wants it.
- **The types have no parameter**, so a program keeps a `Pool` or a `Transaction` in a struct of its own.
  `Database::new` is generic over the `Connector` and hides it, and its sockets, behind a `dyn`. That costs one
  allocation per call of the socket, and it is a decision to rest on: the verified build takes no type of a program
  whose parameter brings methods that give futures. The library names no socket of `beasync`, so any other `Connector`
  serves as well, such as one that goes through a tunnel or stays in memory.

## Limits

- No channel binding: SCRAM-SHA-256 runs without it, also within TLS, since `rattlebell__tls` gives no certificate of
  the server out.
- No Unix socket, since `beasync` has none.
- No client certificate, no `sslnegotiation=direct`, no GSSAPI, and no MD5 password.
- One host: no list of several, and no `target_session_attrs`.
- A password in clear text is refused, as LDAP and PAM ask for it, unless `Config::is_clear_text_password_allowed`
  allows it, and then it goes through TLS alone.
- What the server says beside the answers is dropped on a `Connection`: notices, notifications, and changed settings.
- A statement that starts a COPY by another call than `copy_in` or `copy_out` ends the connection.
- No shared advisory locks and none with two keys, no `DEFERRABLE` transaction, no replication, and no large objects.
  All but the replication work as statements of your own.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[repository]: https://github.com/rattlebell/io
