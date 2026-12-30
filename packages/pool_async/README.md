# @rattlebell/pool_async

A pool of connections of any kind on the runtime [`beasync`][beasync]. A program says how a connection to its server is
opened, judged, and closed; the pool lends connections out, one caller at a time and in the order they came, never has
more of them than its limit, and retires those that are too old or idle for too long.

You need this package to write a client that keeps its connections, such as one for HTTP or for a database.

## Example

```rust
use std::io;
use std::time::Duration;

use beasync::Handle;
use rattlebell__net_async::{connect, is_quiet, write_all, ConnectError, Socket};
use rattlebell__pool_async::{ConnectionLifecycle, Limits, Pool, TakeError};

rattlebell__net_async::beasync_sockets!(Stream);
rattlebell__net_async::beasync_connector!(Connecting, Stream);

/// A connection to a server that answers each line with a line.
struct Line {
    stream: Stream,
    is_between_requests: bool,
}

impl Line {
    async fn ask(&mut self, question: &str) -> io::Result<String> {
        self.is_between_requests = false;
        write_all(&self.stream, format!("{}\n", question).as_bytes()).await?;
        let mut answer = Vec::new();
        let mut buffer = [0; 1024];
        while !answer.ends_with(b"\n") {
            match self.stream.read(&mut buffer).await? {
                0 => return Err(io::Error::from(io::ErrorKind::UnexpectedEof)),
                count => answer.extend_from_slice(&buffer[..count]),
            }
        }
        self.is_between_requests = true;
        Ok(String::from_utf8_lossy(&answer).trim_end().to_string())
    }
}

/// How the pool reaches the server and leaves it.
struct Lines {
    handle: Handle,
    host: String,
    port: u16,
}

impl ConnectionLifecycle for Lines {
    type Connection = Line;
    type Error = ConnectError;

    async fn open(&self) -> Result<Line, ConnectError> {
        let most = Duration::from_secs(10);
        let stream = connect(&self.handle, &Connecting, &self.host, self.port, most).await?;
        Ok(Line { stream, is_between_requests: true })
    }

    fn is_good(&self, line: &mut Line) -> bool {
        line.is_between_requests && is_quiet(&line.stream)
    }

    async fn close(&self, line: Line) {
        let _ = line.stream.shutdown().await;
    }
}

fn main() -> io::Result<()> {
    let runtime = beasync::Runtime::new()?;
    let handle = runtime.handle();
    let lines = Lines { handle: handle.clone(), host: "localhost".to_string(), port: 7 };
    let pool = Pool::new(handle, Limits::default(), lines);
    beasync::block_on(async {
        match pool.take().await {
            Ok(mut line) => println!("{}", line.ask("hello").await?),
            Err(TakeError::Open(error)) => println!("the server is not there: {}", error),
            Err(TakeError::TimedOut | TakeError::Closed) => println!("no connection was free"),
        }
        pool.close().await;
        Ok(())
    })
}
```

It reaches its server through [`rattlebell__net_async`][net_async], which the pool itself does not need. The program
names `beasync` as a dependency of its own; the README of the [repository][repository] says under "Using a version
early" how a project takes a version younger than 72 hours.

## API

- `ConnectionLifecycle`, the trait a client implements for one server and one login:
  - `open(&self) -> Result<Connection, Error>`, async: opens a connection that is ready for use. A call may be dropped
    before it is ready, and then has to leave no connection behind.
  - `is_good(&self, connection: &mut Connection) -> bool`: whether the next caller can use the connection.
  - `close(&self, connection: Connection)`, async: ends the connection in the way the server expects.
- `Pool<L>`, whose clones name the same pool. All of it is `#[unconfined]` but the clone:
  - `Pool::new(handle: &Handle, limits: Limits, lifecycle: L) -> Pool<L>`: opens nothing yet.
  - `take(&self) -> Result<Pooled<L>, TakeError<L::Error>>`, async: lends out a connection.
  - `close(&self)`, async: closes the pool, and returns once every connection is gone.
- `Pooled<L>`, a connection that is lent out. It dereferences to the connection, and its drop gives it back.
- `Limits`, with `Default`. In each time, `Duration::MAX` means for ever:

  | Field         | Default    | What it bounds                                                                |
  | ------------- | ---------- | ----------------------------------------------------------------------------- |
  | `connections` | 10         | the connections at one time; with 0, `take` never gets one                    |
  | `idle`        | 10         | those that lie idle; with 0, one goes on to a caller who waits or is closed   |
  | `wait`        | 30 seconds | a call of `take`, line and open together; with 0, it gets what is there       |
  | `life`        | 30 minutes | the age of a connection that is lent out; with 0, each is lent once           |
  | `idle_time`   | 10 minutes | how long a connection lies idle; with 0, each is lent once                    |

- `TakeError<E>`, with `Debug`, and with `Display` where `E` has it: `TimedOut`, `Closed`, and `Open(E)` with the error
  of `ConnectionLifecycle::open`.
- `ledger`, the rules of the pool as decisions over values, without a clock and without IO: `Ledger`, `Ticket`, `Moves`,
  and `Aged`. `Pool` drives it; you need it only to write a pool of another kind.

`Limits`, `TakeError`, and the types of `ledger` have the lawful `Eq`, `Ord`, and `Hash`, the generic ones where the
types in them do. `Pool` and `Pooled` stand for connections, so they have none.

## How it behaves

- **One pool serves one server and one login.** It lends any connection to any caller and knows no keys. So an HTTP
  client holds one pool per origin, and a client of a database one per user and database.
- **Callers are served in the order they came.** An idle connection goes out before a new one is opened, the one that
  came back last first, so that those a quiet pool does not need reach their idle time. A caller that is dropped, at any
  point, loses nothing: what it was granted goes to the next in the line.
- **The limit holds at the server.** A connection counts from the start of its open until its close has ended, or until
  5 seconds of closing have passed, after which it is dropped.
- **A connection is judged twice**, when it comes back and before it goes out after lying idle. One that is not good is
  closed. Where an idle one broke, such as each one after a restart of the server, a new one is opened in its place for
  the same caller, within the same `wait`.
- **`is_good` answers at once**, since a connection comes back in the drop of a `Pooled`, and a drop cannot wait. So it
  judges by what this side knows: whether the connection has ended, has brought bytes nobody asked for, or was left in
  the middle of a request, as by a caller that was dropped there. `is_quiet` of `rattlebell__net_async` answers the
  first two for a socket, and the connection notes the third by itself, as the one of the example does. A `take` asks no
  server, so it costs no round trip.
- **Idle connections are retired without traffic**, by one task per pool that sleeps until the next one ends. One that
  is lent out is never taken from its holder: it is closed when it comes back too old.
- **`close` is the orderly end.** It refuses at once who waits and who comes, closes the idle connections, and waits for
  each that is lent out, so give back your own first. It has no deadline; `beasync::time::timeout` sets one, and the
  pool stays closed after it. Dropping the last `Pool` instead drops the idle connections without
  `ConnectionLifecycle::close`, since a drop cannot wait. A `Pooled` may outlive the pool, and its connection is closed
  when it drops.

## What is proven

`bell check` proves these claims, which the contracts in `src/` state in the words of `specs/`. The functions they name
are total, which means that they never panic and always end, and so is `Limits::default`. Every other function is
partial, so a `#[total]` caller cannot call it.

- `Ledger::new` gives an open ledger with no place taken and nobody waiting.
- `Ledger::is_closed` answers whether the ledger is closed, and `Ledger::is_over` whether it is closed and no place is
  taken.
- `Ledger::next_end` is the earliest end of an idle connection: the end of its life or of its idle time, whichever comes
  first. Where nothing lies idle, or every end lies past the longest `Duration`, it is `Duration::MAX`.

Not proven:

- Which connection a caller gets, and that the limit holds: the functions that change a ledger state no contract yet.
- Anything of `Pool` and `Pooled`, whose contracts could not speak of what they share behind a lock.

## Limits

- The pool opens a connection when a caller needs one, and keeps no least number of them ready.
- Whoever drives a `Ledger` gives back only what it was lent, once, and calls `free_place` once for each place it owes.
  A place counts as lent while it is taken and no idle connection holds it, so also while a connection is opened or
  closed for it. While none is lent, a call too many does no harm: the connection of such a `give_back` is closed, and
  such a `free_place` frees nothing. While one is lent, the ledger cannot tell: the connection of such a `give_back`
  passes for that of the lent place, and such a `free_place` frees that place. So there can be more connections than the
  limit.
- An `open` that fails is not tried again: its caller gets the error.
- A connection whose server is gone without a word looks good until a request on it fails. Repeat such a request on a
  new connection where that does no harm.
- The deadlines run on the runtime of the `Handle`, so keep it alive for as long as you use the pool.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[repository]: https://github.com/rattlebell/io
