# @rattlebell/http_async

An HTTP/1.1 server on the async runtime [`beasync`][beasync], by RFC 9110 and RFC 9112. A handler is an async function
from a request to a response. Bodies stream both ways, no faster than the slower side; keep-alive, pipelined requests,
`Expect: 100-continue`, trailers, and upgrades work; limits and deadlines hold every peer; a stop lets the running
requests finish. The protocol itself is a machine over bytes without a socket, which is public too.

Before you put it on a network:

- **TLS is left to a proxy in front.** The server speaks plain HTTP. Put it behind a proxy that ends TLS, such as nginx,
  Caddy, or a load balancer, and let it listen on an address only that proxy reaches.
- **A panic in a handler ends the whole server.** In Rattle a panic ends the process, and nothing can catch it. Give
  back a response for what goes wrong, and have a supervisor start the server again.
- **No deadline holds a handler**, only its peer. Put `beasync::time::timeout` around work that may hang.

The functions that "What is proven" names are proven, and a `#[total]` caller can call them. The rest is built without
proofs so far, so such a caller cannot call it yet.

## Example

```rust
use std::net::SocketAddr;

use beasync::net::TcpListener;
use rattlebell__http_async::{serve, Body, Incoming, Request, Response, Settings, Status, Target};

rattlebell__http_async::beasync_sockets!(Listening, Stream);

async fn answer(mut request: Request<Incoming>) -> Response<Body> {
    match &request.target {
        Target::Path { path, .. } if path == "/" => Response::new(Status::OK, Body::from("Hello\n")),
        Target::Path { path, .. } if path == "/echo" => match request.body.bytes(64 * 1024).await {
            Ok(bytes) => Response::new(Status::OK, Body::from(bytes)),
            Err(fault) => Response::new(fault.status(), Body::empty()),
        },
        _ => Response::new(Status::NOT_FOUND, Body::empty()),
    }
}

fn main() -> std::io::Result<()> {
    let runtime = beasync::Runtime::new()?;
    let handle = runtime.handle();
    let listener = TcpListener::bind(handle, SocketAddr::from(([127, 0, 0, 1], 8080)))?;
    let never = std::future::pending::<()>();
    beasync::block_on(serve(handle, Settings::default(), Listening(listener), answer, never))
}
```

The program names `beasync` as a dependency of its own; the README of the [repository][repository] says under "Using a
version early" how a project takes a version younger than 72 hours. `examples/http_server` there serves a page and a
JSON answer and stops in order.

## Why the program declares the sockets

`beasync_sockets!(Listening, Stream)` writes two types into your program: `Listening` around a `TcpListener` of
`beasync`, which `serve` takes, and `Stream` around a `TcpStream`, which an upgrade hands over. The macro and the traits
it implements, `Listener` and `Socket`, are those of [`rattlebell__net_async`][net_async], whose README says why a
program declares its sockets, and this package gives them on under its own name.

## API

### The server

- `serve(handle: &Handle, settings: Settings, listener, handler, stop) -> io::Result<()>`: serves until the future
  `stop` is ready, such as the receiver of a `beasync::sync::oneshot`, or for ever with `std::future::pending::<()>()`.
  It returns once every handler has ended or is dropped, and with an `Err` where the listener broke for good.
- `Settings`: `limits: Limits`, `deadlines: Deadlines`, and `connections: usize`, the most at one time, 1024.
- `Listener`, `Socket`, and `beasync_sockets!`: the traits and the macro above, those of `rattlebell__net_async`.

A handler is a `Fn(Request<Incoming>)` that gives a future of a `Response<Body>`, or of an `Answer<S>` where it may
upgrade. The calls of one connection come one after another, those of several at the same time.

| `Limits`       | Default | What is over it gets                                            |
| -------------- | ------- | --------------------------------------------------------------- |
| `request_line` | 8 KiB   | 414                                                             |
| `headers`      | 32 KiB  | 431, for the headers with their line breaks, and for trailers   |
| `header_count` | 100     | 431, for the headers, and for trailers                          |
| `body`         | 16 MiB  | 413, at the head where that tells the length                    |

| `Deadlines` | Default | What it holds                                                                                |
| ----------- | ------- | -------------------------------------------------------------------------------------------- |
| `head`      | 10 s    | from the first byte of a head to its last; for the first from the start of the connection    |
| `idle`      | 60 s    | between two requests; in a streamed body, while a client that ended its side takes no byte   |
| `body`      | 30 s    | how far a client may fall behind `slowest` in sending a body                                 |
| `write`     | 30 s    | how far a client may fall behind `slowest` in taking a response                              |
| `slowest`   | 1024    | the slowest rate of a body and a response in bytes per second; with 0, a byte starts it anew |
| `stop`      | 30 s    | from the stop until the handlers that still run are cancelled                                |

Over a socket that keeps bytes back, such as a TLS stream, the server learns what the client took only by whole portions
of a response, of at most 16 KiB. There a portion counts as a whole for `idle`, and with a `slowest` of 0 each portion
starts `write` anew. Beyond `write` the client gets the time one portion takes at `slowest`, or at 1024 bytes per second
with 0: at most half of `write`, or the time of 256 bytes where that is longer. A client that takes nothing is cut by
then.

### The message

- `Request<B>`: `method: Method`, `target: Target`, `authority: Option<Authority>`, `version: Version`,
  `headers: Headers`, `body: B`, and `with_body`.
- `Response<B>`: `status: Status`, `headers: Headers`, `body: B`; `Response::new(status, body)` and
  `with_header(name, value) -> Result<Response<B>, MessageError>`.
- `Method`: `Get`, `Head`, `Post`, `Put`, `Delete`, `Connect`, `Options`, `Trace`, `Patch`, and `Other(OtherMethod)`,
  with `Method::parse(name)` and `as_str`.
- `Target`: `Path { path, query }`, both as the client sent them, with their percent escapes and dot segments, or
  `Server` for the `*` of `OPTIONS`.
- `Authority`: `host`, in lower case, and `port: Option<u16>`, from the target or from `Host`.
- `Status`: a constant for each common one, such as `Status::OK`, `Status::new(code)` for 100 to 599, `code`, `reason`,
  and `is_informational`.
- `Headers`, in order, a name as often as it came: `new`, `append`, `set`, `remove`, `get` (the bytes of the first),
  `text` (the same as `&str`), `all`, `iter`, `len`, and `is_empty`. A name is found in any case and kept in lower
  case. `append` and `set` refuse a name that is no token and a value with a control byte, so no header splits a
  message.
- `MessageError`: `InvalidMethod { offset }`, `InvalidName { offset }`, `InvalidValue { offset }`, and
  `InvalidStatus { code }`.

### The bodies

- `Incoming`, the body of a request: `chunk() -> Result<Option<Vec<u8>>, BodyFault>`, the next bytes or `None` at the
  end; `bytes(limit) -> Result<Vec<u8>, BodyFault>`, the rest in one; `trailers() -> Option<&Headers>`, once it ended.
  After an `Err`, such as that of a body over `limit`, `chunk` and `bytes` give the same one for good. A call of either
  that is dropped before it is ready, such as by a timeout, loses no byte: the next one gives them.
- `Body`, the body of a response: `Body::empty()`; `Body::from` a `Vec<u8>`, `String`, or `&str`; `Body::stream(write)`
  of a length nobody knows; `Body::sized(length, write)`. Here `write` is a function from a `BodyWriter` to a future: of
  `Result<Headers, Aborted>`, the trailers, for `stream`, and of `Result<(), Aborted>` for `sized`, which has none.
- `BodyWriter::write(bytes: Vec<u8>) -> Result<(), Aborted>`: waits while the client has not taken what came before.
- `Aborted`: the body broke off. A `write` that gives it cuts the connection, so the body does not look whole.
- `BodyFault`: `Refused(Fault)`, `TooSlow`, and `Gone`; `status()` is that of a response for it.

```rust
Body::stream(|mut writer| async move {
    for number in 0..1000 {
        writer.write(format!("{}\n", number).into_bytes()).await?;
    }
    Ok(Headers::new())
})
```

### The upgrade

- `Answer::upgrade(protocol: &str, headers: Headers, take) -> Result<Answer<S>, MessageError>`: answers with a 101 and
  calls `take(upgraded)`. The client gets a 500 where it did not offer the protocol.
- `Upgraded<S>`: `socket: S`, and `unread: Vec<u8>`, the bytes the client sent behind its request, which come first.
- `Answer<S>`: `Reply(Response<Body>)`, into which a `Response<Body>` turns by `into`, or `Upgrade(Upgrade<S>)`.
- `Upgrade<S>`: the switch and its `take`, which only `Answer::upgrade` makes.

The connection keeps its place under `Settings::connections` until `take` ends. No deadline of the server holds it but
`Deadlines::stop`.

### Without a socket

The module `protocol` is the server side of HTTP/1.1 as values, for another runtime or for a test:

- `Decoder`: `new(limits)`, `feed(&[u8])`, `next() -> Result<Event, Fault>`, `is_untouched`, `has_unread`, and
  `into_unread`.
- `Event`: `NeedMore`, `Head(Head)`, `Data(Vec<u8>)`, and `End(Headers)`. Each request gives a head, its data, an end.
- `Head`: `request: Request<()>`, `body: BodyLength`, `keeps_alive`, `expects_continue`, and `upgrades`, the protocols
  the client offers. `BodyLength`: `Sized(u64)`, which is `Sized(0)` for a request without a body, and `Chunked`.
- `Fault`: why a request is refused, with `status()`.
- `Encoder`: `Encoder::begin(&Opening) -> (Encoder, Vec<u8>)`, `has_body`, `stays`, `data`, and `end`. `Opening` holds
  what the head follows from. `LengthError`: `TooLong` and `TooShort { missing }`.
- `Switch::new(protocol, headers) -> Result<Switch, MessageError>`, with `protocol()`; `encode_switch(&switch, now)`,
  the head of its 101; and `CONTINUE`, the bytes of a 100.
- `decide_next(keeps_alive, body, is_stopping) -> Next`: what follows an exchange, by what became of the `RequestBody`.
- `is_offered(protocol, upgrades) -> bool`: whether the client offers the protocol.
- `format_http_date(time) -> Option<String>`: the form of `Date` and `Last-Modified`.
- `Limits`, as above.

Beside it stand `pace::Pace`, the count behind `body`, `write`, and `slowest`; `pace::HeadWait`, the one behind `head`
and `idle`; `pace::decide_half_closed_wait`, how long a client that ended its side keeps a streamed body;
`pace::decide_write_portion`, how many bytes the server writes before it waits until they are on their way;
`pace::decide_write_slice`, how long one call waits for the client to take bytes before a new one goes on; and
`accepting::judge_accept_error`, which says by a `Retry` whether the server goes on after a failed accept.

Every type of the message, of `protocol`, of `pace`, and of the settings, and every error has the lawful `Eq`, `Ord`,
and `Hash`. `Body`, `BodyWriter`, `Incoming`, `Answer`, `Upgrade`, and `Upgraded` hold a task, a closure, or a socket,
so they have none.

## What the server does on its own

- It writes `Date`, unless the response has one, and `Content-Length`, `Transfer-Encoding`, and `Connection`. What a
  handler sets of these last three is dropped.
- An answer to `HEAD`, a 204, a 205, and a 304 go out without their body, and the function of a streamed one is not
  called. A body of unknown length is chunked, or for HTTP/1.0 ends with the connection.
- `100 Continue` goes out when the handler first asks for the body, or before the head of the answer where something
  still holds the `Incoming`, such as the function of a streamed body. A handler that drops it unread and answers gets
  no 100 sent, and the connection closes.
- A body that a handler leaves unread is read and dropped after the answer, up to 256 KiB. With more, the connection
  closes. The answer says so with `Connection: close` where the request tells the length and nothing holds the
  `Incoming` any more.
- Before it closes a connection that got an answer, the server ends its side and reads for at most 2 seconds, so that
  the client still gets that answer.
- A client that takes a response too slowly has the function that writes the body dropped, also while that function
  waits for something else. The connection then closes without a word, as do one that is idle for too long and one whose
  client never sent a byte.
- So it is with a client that leaves in the middle of a streamed body. A connection that breaks drops the function at
  once. A client that only ends its own side may still read, so the function goes on, and is dropped once the client has
  taken no byte for `Deadlines::idle`. The server sees neither while bytes the client sent lie unread, such as a next
  request; the next write that fails then ends the function. A handler that has not answered yet is never cancelled by
  its client.
- A handler that gives a 1xx has a 500 sent in its place.
- At the stop, a connection finishes the request that runs or of which a part has reached the server, says
  `Connection: close`, and answers none behind it. One that waits for a request closes at once. Once a client sees a
  connection refused, every later answer says `Connection: close`.

## What it refuses

Each of these gets the status named, and then the connection closes, since nothing tells where a next request starts.

| Status | For                                                                                          |
| ------ | -------------------------------------------------------------------------------------------- |
| 400    | a line that ends with a line feed alone                                                      |
| 400    | a request line that is not a method, a target, and a version with one space between each     |
| 400    | a space before the colon of a header, a folded line, a control byte in a value               |
| 400    | `Content-Length` twice, also with equal values, or one that is not digits alone              |
| 400    | `Content-Length` beside `Transfer-Encoding`, or `Transfer-Encoding` in HTTP/1.0              |
| 400    | a `Transfer-Encoding` that does not name `chunked` once and last, or has an empty item       |
| 400    | a chunk that breaks the coding, or a size of more than 16 digits                             |
| 400    | more than 16 KiB of chunk extensions in one body, or a control byte in one                   |
| 400    | a request of HTTP/1.1 without `Host`, one with several, or a `Host` that is no host and port |
| 408    | a head that came in part, and not whole in time                                              |
| 417    | an `Expect` other than `100-continue`                                                        |
| 501    | `CONNECT`, or a transfer coding before `chunked`                                             |
| 505    | a version that is not 1.x                                                                    |

## What is proven

`bell check` proves these claims, which the contracts in `src/` state in the words of `specs/`. The functions they name
are total: none panics and each ends.

- **A header cannot split a message.** `Headers::append` and `set`, and `Response::with_header`, take exactly the names
  and the values of RFC 9110, and answer for any other the error with the offset of its first wrong byte. `get`, `text`,
  `all`, `remove`, `iter`, `len`, and `is_empty` answer exactly what the headers hold. `Headers::new` holds none, and
  `Response::new` the status and the body it got and no header.
- `Method::parse` and `Status::new` take exactly the methods and the codes, and `as_str` and `code` give them back.
  `Status::is_informational` answers exactly whether the code is below 200.
- **A peer gets no longer than its settings.** Each method of `Pace` and of `HeadWait`, and each function of `pace`,
  gives exactly the time or the size that `specs/Pace.antt` states, for every `Duration` and with no overflow.
  `Pace::left` never gives more than the grace.
- **The decoder reads what the specs state.** Each method of `Decoder` answers and leaves behind exactly what
  `specs/Decoder.antt` gives for the bytes so far: the request line and its target, the headers, the length of the
  body, the chunks, and the trailers, by RFC 9110 and RFC 9112, and the `Fault` of whatever it refuses.
- `is_offered` answers exactly whether the protocol is among the offers. `Fault::status` gives the status that the
  tables above name for each `Fault`.

`lemmas/Laws.antt` holds what follows for the proofs of a caller, who imports it from
`Rattle.rattlebell__http_async.specs.Lemmas.Laws`. Of a `Decoder`, over any calls of `feed` and `next` in any order:

- **One message, one length.** The body of each request has the one length that RFC 9112, section 6.3, gives its head: a
  `Content-Length` alone, in digits and within the limit; a `Transfer-Encoding` alone, in HTTP/1.1, whose one coding is
  `chunked`; or neither, and no body (`each_has_one_length`). It is stricter than the RFC, which lets a server take
  equal lengths as one. A body of known length that is there whole is given whole, and the bytes behind it are the start
  of the next request (`sized_body_ends`).
- **No byte is lost and none is read twice.** The bytes fed are those that each `next` took, in order, and those unread
  (`no_byte_lost`).
- **Any cut.** Two decoders that began with the same `Limits` and were fed the same bytes gave the same events, the data
  of a body taken byte by byte, and hold the same, a `Fault` among it, once `next` changes neither any more. Where the
  bytes were cut, and when `next` ran between them, makes no difference (`cut_anywhere`).
- **Limits.** The headers of each request, its body, and its trailers stay within `Limits`, whatever a peer sends. So do
  the headers and the trailers read so far, also where the peer never ends them. Where `next` asks for more bytes, at
  most one line and its carriage return are unread. Such a line is no longer than the largest of `request_line`,
  `headers`, and 16400 bytes, the most of a chunk size with its extensions, which no setting holds (`stays_within`).
- **A loop on `next` ends.** After two calls for each unread byte and two more, another one changes nothing, so `next`
  asks for more bytes or gives its `Fault` (`comes_to_rest`).

Of the message and of the deadlines:

- No name and no value of any `Headers` holds a carriage return, a line feed, or a NUL (`no_line_break`).
- The text of a method is the one it was read from (`method_reads_back`).
- All waits that a `Pace` allows for one body or one response take together at most the grace and what the bytes of the
  waits earned at `slowest` (`waits_are_paid`).
- All waits that a `HeadWait` allows take together at most `head`, however many bytes come one by one. Behind another
  request they take at most `idle` until the first byte, and at most `head` from then on (`head_ends`,
  `next_head_ends`).

One more holds of an inner function, whose callers have no contract yet, so no caller of this package can use it: the
lines the encoder writes for `Headers` read back as the same `Headers`, but for `Content-Length`, `Transfer-Encoding`,
and `Connection`, which it leaves out to write its own (`lines_read_back` in `lemmas/Lines.antt`).

Not proven: that `specs/` says what the RFCs ask, which a reader has to compare; that the target of a request, which the
decoder keeps beside its headers, is no longer than the line of at most `request_line` bytes it came from; what
`Encoder` writes beside the lines of the headers; `Request::with_body`, `Status::reason`, `decide_next`, and
`format_http_date`; anything about `serve`, its tasks, and its sockets, such as that it asks `Pace` before each wait, or
that it feeds the decoder only once `next` asks for more; the text that `Display` and `Debug` write, so that `Debug`
hides a credential is tested; and how much memory it takes.

## Limits

- The server side alone, and HTTP/1.x alone. No compression, no routing, no cookies, no ranges: a handler sees every
  header and answers what it likes.
- A path and a query arrive as the client sent them, with their dot segments and percent escapes, and where the client
  broke the grammar of a URI, with a broken escape or a character no URI holds. Parse them before you look for a file.
- Chunk extensions are dropped unread. No setting holds them: beside `Limits` stands a fixed 16 KiB for one body.
- A `Request` does not name the address of its peer, which behind a proxy is that of the proxy.
- The server writes no log. A handler knows what it answered; a request refused before it reaches one leaves no trace.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[repository]: https://github.com/rattlebell/io
