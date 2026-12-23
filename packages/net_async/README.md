# @rattlebell/net_async

The sockets of async libraries on the runtime [`beasync`][beasync]. A library reads, writes, and connects through the
traits `Socket`, `Listener`, and `Connector`; a program fills them in over TCP with one macro. Beside them stand what
every client needs: a connect to a host by its name, over all its addresses and under one deadline, a write of a whole
buffer, and a look at whether an idle connection is still fit for use.

You need this package to write a library that talks over a network, or to call one that does.

Built without proofs so far: its functions are partial, so a `#[total]` caller cannot call them yet.

## Example

```rust
use std::time::Duration;

use rattlebell__net_async::{connect, write_all, Socket};

rattlebell__net_async::beasync_sockets!(Stream);
rattlebell__net_async::beasync_connector!(Connecting, Stream);

fn main() -> std::io::Result<()> {
    let runtime = beasync::Runtime::new()?;
    let handle = runtime.handle();
    beasync::block_on(async {
        let most = Duration::from_secs(10);
        let stream = match connect(handle, &Connecting, "example.com", 80, most).await {
            Ok(stream) => stream,
            Err(error) => return Err(std::io::Error::new(std::io::ErrorKind::Other, error.to_string())),
        };
        write_all(&stream, b"GET / HTTP/1.0\r\nHost: example.com\r\n\r\n").await?;
        let mut buffer = [0; 1024];
        let count = stream.read(&mut buffer).await?;
        println!("{}", String::from_utf8_lossy(&buffer[..count]));
        Ok(())
    })
}
```

The program names `beasync` as a dependency of its own. While version 0.1.0 of it is younger than 72 hours, bell takes
it only for a project whose root manifest lists it:

```json
"minimumReleaseAgeExclude": ["rattlebell__*", "beasync"]
```

## Why the program declares the sockets

The verified build of bell takes no library that awaits a socket of `beasync`, though it takes a program that does. So a
library is written over the traits, and the macros implement them where the verified build accepts it. Anything else
that reads and writes bytes can implement them too, such as a TLS stream or a pair of buffers in a test.

## API

The traits, whose documentation says what a call that is dropped before it is ready leaves behind:

- `Socket`, one connection: `read(&self, buffer: &mut [u8]) -> io::Result<usize>`, where 0 is the end;
  `write(&self, bytes: &[u8]) -> io::Result<usize>`, which may take a part; `shutdown(&self) -> io::Result<()>`, which
  ends the own side alone; and `flush(&self) -> io::Result<()>`, which waits until all that was written is on its way.
  `flush` is ready at once unless the socket overrides it, as one has to that keeps bytes back.
- `Listener`, where the connections of a server come from: `accept(&self) -> io::Result<Self::Socket>`.
- `Connector`, where those of a client come from:
  `connect(&self, handle: &Handle, address: SocketAddr) -> io::Result<Self::Socket>`.

The macros, which declare types in your program:

- `beasync_sockets!(Listening, Stream)`: a `Listener` around a `TcpListener` of `beasync`, and the `Socket` around a
  `TcpStream` that it gives. Each holds what it wraps in its field `0`.
- `beasync_sockets!(Stream)`: that `Socket` alone.
- `beasync_connector!(Connecting, Stream)`: a `Connector` that gives connections of the type `Stream`, which one of the
  two above declared.

The functions, which are async and `#[unconfined]` but for the last three:

- `connect(handle, connector, host: &str, port: u16, most: Duration) -> Result<Socket, ConnectError>`: looks `host` up,
  unless it is an address already, and connects to the first of its addresses that answers. `most` holds the lookup and
  every attempt.
- `connect_any(handle, connector, addresses: Vec<SocketAddr>) -> Result<Socket, Vec<(SocketAddr, io::Error)>>`: the same
  for addresses you have, without a deadline.
- `write_all(socket, bytes: &[u8]) -> io::Result<()>`: writes the whole buffer and flushes it.
- `is_quiet(socket) -> bool`: whether an idle connection has neither ended nor brought bytes that nobody asked for. It
  waits for nothing and is `#[unconfined]`. Ask it before you use a connection again that lay in a pool, and close the
  connection after a `false`.
- `order::alternate_families(addresses: Vec<SocketAddr>) -> Vec<SocketAddr>`: the order `connect` and
  `connect_any` try them in. It does no IO.
- `order::decide_head_start(left: Duration, addresses: usize) -> Duration`: how long `connect` lets an attempt run alone
  before the next address joins it, with `left` until the deadline. It does no IO.

The error, with `Debug` and `Display`:

- `ConnectError`: `Lookup(io::Error)`; `Refused(Vec<(SocketAddr, io::Error)>)`, every address with its error; and
  `TimedOut`. It holds errors of the kernel, which have no comparison and no hash, so it has no `Eq`, `Ord`, or `Hash`.
  The traits and the declared types stand for sockets, so they have none either.

## How a host is reached

- The lookup is that of `std`, which reads `/etc/hosts` and then asks DNS, on a blocking thread of `beasync`. Nothing
  can end a lookup that runs, so one that outlasts the deadline keeps its thread until it ends by itself. `beasync` runs
  512 blocking calls at once, and the lookup of a name waits for a thread while that many run, such as lookups during an
  outage of DNS. A lookup that still waits for a thread is dropped with its `connect`, so it holds up no other. A host
  given as an address needs no lookup, and so no thread.
- The addresses are tried by RFC 8305, "Happy Eyeballs": IPv6 and IPv4 in turns, the next one as soon as an attempt
  failed, or after a head start beside those that still run. The first connection wins, and the others are given up.
- The head start is 250 milliseconds. Where the time that `connect` has left after the lookup is too short to give every
  address that much, it is an even share of that time, but at least 10 milliseconds. So an address that never answers
  costs a quarter of a second at most and not the deadline.

## Limits

- TCP alone. A Unix socket needs a `Socket` of your own.
- No result of a lookup is kept: each `connect` asks again.
- `is_quiet` sees what has reached this machine. A peer that is gone without a word, such as after a power cut, looks
  quiet until a write to it fails or a deadline passes.
- TLS is not part of it.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
