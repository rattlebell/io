# @rattlebell/websocket_async

WebSocket connections of RFC 6455 for servers and clients on the async runtime [`beasync`][beasync]. On a server,
`accept` checks the handshake of a request of [`rattlebell__http_async`][http_async] and takes its connection over. On a
client, `connect` goes from a `ws` or `wss` URL to an open connection. Either way it splits into a side that sends and a
side that receives, for two tasks to use at the same time, and a `Hub` sends one message to many connections without a
copy for each. The protocol itself is that of [`rattlebell__websocket`][websocket], which does no IO.

The connection answers pings, finds a dead peer by pings of its own, bounds what waits in either direction, and goes
through the closing handshake under a deadline, all without a call of yours.

Before you put a server on a network:

- **Name the pages that may connect.** A browser lets every page open a WebSocket to every server and sends the cookies
  of the user along, so a server that knows its users by a cookie has to look at `Origin`. The default lets no page
  connect; `Origins::Only` takes the list. A client that is no browser sends no `Origin` and passes, so this is no
  login: check who it is before you call `accept`.
- **TLS is left to a proxy in front**, as for `rattlebell__http_async`. A page served over `https` connects by `wss`
  alone, so the proxy has to pass the upgrade on.
- **A panic in a handler ends the whole server**, since a panic in Rattle ends the process.

Built without proofs so far: its functions are partial, so a `#[total]` caller cannot call them yet.

## A server

A chat room, whose members read what any of them writes:

```rust
use std::net::SocketAddr;
use std::sync::Arc;

use beasync::net::TcpListener;
use beasync::Handle;
use rattlebell__http_async::{serve, Answer, Body, Incoming, Request, Response, Settings, Status, Target};
use rattlebell__websocket_async::{accept, Connection, Hub, Origins, Overflow, Policy};

rattlebell__http_async::beasync_sockets!(Listening, Stream);

struct Site {
    handle: Handle,
    policy: Policy,
    room: Hub,
}

async fn answer(site: Arc<Site>, request: Request<Incoming>) -> Answer<Stream> {
    match &request.target {
        Target::Path { path, .. } if path == "/chat" => {
            let room = site.room.clone();
            accept(&site.handle, &request, &site.policy, move |connection| talk(room, connection))
                .unwrap_or_else(|refusal| refusal.response().into())
        }
        _ => Response::new(Status::NOT_FOUND, Body::empty()).into(),
    }
}

/// The connection closes when this ends, and leaves the room with its membership.
async fn talk(room: Hub, connection: Connection) {
    let (sender, mut receiver) = connection.split();
    let _membership = room.join(&sender);
    while let Ok(message) = receiver.receive().await {
        room.send_except(&sender, message, Overflow::Close);
    }
}

fn main() -> std::io::Result<()> {
    let runtime = beasync::Runtime::new()?;
    let handle = runtime.handle();
    let origins = Origins::Only(vec!["http://localhost:8080".to_string()]);
    let policy = Policy { origins, ..Policy::default() };
    let site = Arc::new(Site { handle: handle.clone(), policy, room: Hub::new() });
    let listener = TcpListener::bind(handle, SocketAddr::from(([127, 0, 0, 1], 8080)))?;
    let handler = move |request| answer(site.clone(), request);
    let never = std::future::pending::<()>();
    beasync::block_on(serve(handle, Settings::default(), Listening(listener), handler, never))
}
```

## A client

```rust
use std::fmt::Display;
use std::time::Duration;

use rattlebell__tls_async::{read_system_roots, ClientConfig};
use rattlebell__websocket_async::{connect, Message, Request, Settings};

rattlebell__net_async::beasync_sockets!(Stream);
rattlebell__net_async::beasync_connector!(Connecting, Stream);

fn main() -> Result<(), String> {
    let roots = read_system_roots().map_err(text)?;
    let config = ClientConfig::new(roots.anchors).map_err(text)?;
    let runtime = beasync::Runtime::new().map_err(text)?;
    beasync::block_on(listen(runtime.handle(), &config))
}

async fn listen(handle: &beasync::Handle, config: &ClientConfig) -> Result<(), String> {
    let request = Request::new("wss://example.com/feed").map_err(text)?;
    let request = request.with_subprotocols(&["feed.v2", "feed.v1"]).map_err(text)?;
    let most = Duration::from_secs(10);
    let connection =
        connect(handle, &Connecting, Some(config), &request, Settings::default(), most).await.map_err(text)?;
    let (sender, mut receiver) = connection.split();
    sender.send("subscribe").await.map_err(text)?;
    loop {
        match receiver.receive().await {
            Ok(Message::Text(line)) => println!("{}", line),
            Ok(Message::Binary(bytes)) => println!("{} bytes", bytes.len()),
            Err(ending) => return Err(text(ending)),
        }
    }
}

fn text(error: impl Display) -> String {
    error.to_string()
}
```

A program names `beasync`, and the package whose macro declares its sockets, as dependencies of its own; the README of
[`rattlebell__net_async`][net_async] says why it declares them, and that of the [repository][repository] under "Using a
version early" how a project takes a version younger than 72 hours.

## API

### The connection

- `Connection`: open, its handshake done. `subprotocol() -> Option<&str>`, and `split(self) -> (Sender, Receiver)`.
- `Sender`, whose clones name the same connection:
  - `send(message) -> Result<(), Closed>`, async: queues a message, and waits for room behind the calls before it.
  - `offer(message, overflow) -> Result<Offered, Closed>`: queues it at once. Without room, `Overflow::Drop` leaves the
    message out and gives `Offered::Dropped`, and `Overflow::Close` closes the connection with the code 1008.
  - `close(reason: Option<CloseReason>) -> Result<(), ReasonTooLong>`: sends what is queued, then the Close. It returns
    at once.
- `Receiver`: `receive(&mut self) -> Result<Message, Ending>`, async, the next message of the peer or why the connection
  is over, then again at each call.
- `Message`: `Text(String)` and `Binary(Vec<u8>)`.
- `SharedMessage`, which both ways to send take: a message held once for any number of connections. A `Message`, a
  `String`, a `&str`, and a `Vec<u8>` turn into one.
- `Ending`: `Closed`, by this side; `ByPeer(Option<CloseReason>)`; `Fault(ReceiveError)`, a peer that broke the protocol
  or a limit; `Silent`, one that answered no ping; `TooSlow`, one that took no bytes; `Lost`; and
  `NoRandom(SourceError)`.

### The server

- `accept(handle, request: &Request<B>, policy: &Policy, take) -> Result<Answer<S>, Refusal>`: checks the handshake, and
  gives the answer of `rattlebell__http_async` that upgrades the connection and then calls `take(connection)`.
- `Policy`, with `Default`: `origins: Origins`, `subprotocols: Vec<String>`, those the server speaks, of which the first
  of the client is picked, and `settings: Settings`.
- `Origins`: `Only(Vec<String>)`, empty by default, or `Any`.
- `Refusal`: `NotGet`, `OldVersion`, `HasBody`, or `Handshake(ServerHandshakeError)`; `response()` is what to answer
  with, by its status a 405, 400, 403 for the origin, or 426 for the version of the protocol.

### The client

- `connect(handle, connector, tls: Option<&ClientConfig>, request: &Request, settings, most) -> Result<Connection,
  ConnectError>`, async: reaches the host, shakes hands by TLS for `wss`, and then by HTTP, all within `most`.
- `connect_over(handle, socket, request, settings, most)`, async: the same over a socket that is connected already, such
  as one through a proxy.
- `Request`: `Request::new(url)`, `with_header(name, value)`, `with_credential(name, value)` for a token, and
  `with_subprotocols(&[&str])`, the favourite first. Each gives a `Result` with a `RequestError`.
- `ConnectError`: `TimedOut`, `Reach`, `Tls`, `NoTlsConfig`, `Refused(HttpResponse)`, `Http`, `Handshake`, `Lost`, and
  `NoRandom`. `Refused` holds the head of what the server answered in place of the 101, such as a 401 or a redirect,
  which is not followed.

### The hub

- `Hub`, whose clones name the same group: `new`, `join(&Sender) -> Membership`, `send(message, overflow) -> Tally`,
  `send_except(&Sender, message, overflow) -> Tally`, `len`, and `is_empty`.
- `Membership`: the connection leaves the hub when this drops.
- `Tally { queued, dropped, closed }`: what became of the message, as counts of members.

### The settings

`Settings { limits, deadlines }`, each with `Default`. In each deadline, `Duration::MAX` means for ever.

| Field               | Default    | What it bounds                                                                      |
| ------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `limits.message`    | 1 MiB      | a message of the peer; a longer one ends the connection with the code 1009          |
| `limits.queue`      | 1 MiB      | what waits to be sent, each message with 64 bytes on top                            |
| `deadlines.ping`    | 30 seconds | from one ping to the next, at least 1 millisecond                                   |
| `deadlines.pong`    | 20 seconds | from a ping to the next byte of the peer, at least 1 millisecond                    |
| `deadlines.write`   | 30 seconds | for each 16 KiB that go out, until the peer took them                               |
| `deadlines.close`   | 10 seconds | from the close by either side, or a write that broke, to the end of the socket      |

### What the types derive

The values above and their errors have the lawful `Eq`, `Ord`, and `Hash`, with these left out: `SharedMessage`, which
holds a frame that is there or not yet, and `ConnectError`, which may hold an error of the kernel. `Connection`,
`Sender`, `Receiver`, `Hub`, and `Membership` stand for connections and have no `Debug` either.

**No `Debug` and no `Display` shows a content**: a `Message` shows its kind and length, an `Ending` the code of the peer
without its text, a `Request` the scheme, host, and port alone, and a `ConnectError` the status of a refusal without its
headers.

The errors of the packages below are given on, so that a program names one package: `ReceiveError`, `CloseCode`,
`CloseReason`, `HeaderError`, `SubprotocolError`, `ServerHandshakeError`, and `ClientHandshakeError` of
`rattlebell__websocket`, `HttpRequestError`, `HttpResponse`, and `HttpResponseError` of `rattlebell__http_client`, and
`SourceError` of `rattlebell__secure_random`.

Three modules hold the rules of a connection as decisions over values, without a clock and without IO: `traffic`,
`queue`, and `heartbeat`. You need them only to drive a connection of another kind. `Traffic` and `Step` hold messages,
so they have no `Debug` and, as `SharedMessage`, no comparison. `traffic::Farewell` is the reason of a Close that is
known to fit into one.

## How it behaves

- **One task owns the socket of a connection**, and the handles reach it through a queue in each direction. So pings are
  answered while the application is busy, reading never waits for writing, and a `send` or a `receive` that is dropped
  in the middle, such as by a timeout, loses nothing and breaks no frame.
- **On a server that task is the one of the request.** `take` runs inside it, beside what reads and writes. So the
  connection keeps its seat under `Settings::connections` of `rattlebell__http_async` until it is at its end, and no
  connection outlives its server. It also means that a `take` that blocks its thread stops its own connection.
- **On a client it is a task on the runtime of the `Handle`**, so keep that runtime alive.
- **A connection closes with its application**: with the code 1000 when the future of `take` ends, or when the last
  `Sender` and the `Receiver` are dropped. Whoever wants another code calls `close` before.
- **The first close counts.** It goes out behind what is queued, and what the peer sends after it is dropped, as in a
  browser. From the first close by either side on, `Deadlines::close` holds all that is left: the queue, the handshake,
  and the end of TCP, which the server begins, as RFC 6455, section 7.1.1, asks.
- **Who sends decides at each call what a full queue does**, because only the call knows what the message is worth.
  `send` waits, for a reply that has to arrive. `offer` with `Overflow::Drop` fits what the next message replaces, such
  as a position, and with `Overflow::Close` what must have no gap: the peer connects again and asks for what it missed.
- **The queue counts bytes, not messages**, since a message has no fixed size. A message larger than the whole limit
  still enters an empty queue, so none is impossible to send.
- **`Ok` of `send` says that the message is queued**, not that the peer has it. What waits when a connection breaks is
  lost, so a protocol that has to know lets the peer answer.
- **A write that finds the socket broken ends the connection** within `Deadlines::close`, also where the application
  takes no messages. From then on `send` gives `Closed`, and what the peer sent before still comes, its Close among it.
- **A slow application holds its peer up.** Once 64 KiB of messages wait for `receive`, the connection stops reading,
  and TCP slows the peer down. That time counts for no `Deadlines::pong`, since nobody would hear an answer. Drop the
  `Receiver` where you want no messages; they are then read and dropped.
- **A ping goes out at each interval, whatever else does**, and any byte of the peer answers it. Pings only after a
  silence would leave one direction idle, which many a proxy cuts.
- **Each ping of the peer gets its pong.** Where the peer takes no bytes, the latest alone is answered, so that pings
  never pile up.
- **A hub never waits.** A slow member misses the message or is closed, as the `Overflow` of the call says, and never
  holds the others, so a hub has no `send` that waits for room. The message and its frame are made once for all members
  on the side of a server. A member that is a client costs a frame of its own, since a client masks each frame with a
  key of its own.
- **All members of a hub see its messages in one order**, also those that several tasks send at the same time.
- **A hub keeps no connection open**, and a connection that is over stays a member until its `Membership` drops. Keep
  the `Membership` where the handles are, and both end together.
- **At the stop of the server** a connection goes on until `Deadlines::stop` of `rattlebell__http_async`, and is then
  cut without a Close, since the server does not tell a handler that it stops. An application that wants more sends its
  own signal to its handlers, which close with the code 1001.
- **What a stranger sends stays bounded**: a message by `limits.message`, which is judged at the head of a frame, before
  its bytes come; the answers to its pings; and the time of a worker, since a connection lets others have a turn.

## Limits

- **No permessage-deflate.** No published package brings DEFLATE, and `rattlebell__websocket` speaks no extension. A
  client that offers it gets a connection without it, and one whose server insists on it gets an `Err`.
- WebSocket over HTTP/1.1 alone, not over HTTP/2 or HTTP/3. A `ClientConfig` with ALPN protocols has to name `http/1.1`
  and nothing else.
- The client reaches its server directly, follows no redirect, and does not connect again by itself. For a proxy, open
  the tunnel yourself and use `connect_over`.
- Messages come and go whole. There is no way to stream a long one, and none to send a ping or a pong of your own.
- A hub lives in one process. To reach the connections of another one, carry the message there and send it to its hub.
- The package writes no log and counts nothing. `Ending`, `Refusal`, `ConnectError`, and `Tally` say what happened.

The server and the client pass the cases of the [Autobahn test suite][autobahn], all but those of permessage-deflate,
in each run of CI. A few of them end as "non-strict", which the suite and RFC 6455 allow: a connection whose peer breaks
the protocol answers with the Close at once, and leaves out what still waited to be sent.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[autobahn]: https://github.com/crossbario/autobahn-testsuite
[beasync]: https://rattlebell.com/packages/beasync
[http_async]: https://rattlebell.com/packages/rattlebell__http_async
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[repository]: https://github.com/rattlebell/io
[websocket]: https://rattlebell.com/packages/rattlebell__websocket
