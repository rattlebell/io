# @rattlebell/tls_async

TLS 1.3 for async clients on the runtime [`beasync`][beasync], over any `Socket` of [`net_async`][net_async]. `connect`
shakes hands under one deadline and gives a stream that is a `Socket` again, so a client for HTTP, a database, or
anything else reads and writes it as it does a plain connection. Beside it stand the roots of the system or of a file,
and a type for a connection that is plain or protected, as the settings of a client say.

- **The server is always checked.** Its certificate has to be for the name you ask for, valid now, and issued below a
  root you trust, and there is no switch that turns this off. To reach a server with a certificate of your own, trust
  its CA: `read_roots("ca.pem")`.
- **There is no server side.** The protocol comes from [`rattlebell__tls`][tls], whose version 0.1.0 has the client
  alone. So `http_async` serves no HTTPS yet and still stands behind a proxy that ends TLS.

Built without proofs so far: its functions are partial, so a `#[total]` caller cannot call them yet.

## Example

```rust
use std::fmt::Display;
use std::time::Duration;

use rattlebell__net_async::{write_all, Socket};
use rattlebell__tls_async::{read_system_roots, ClientConfig, ServerName};

rattlebell__net_async::beasync_sockets!(Stream);
rattlebell__net_async::beasync_connector!(Connecting, Stream);

fn main() -> Result<(), String> {
    // Both are made once and serve every connection.
    let roots = read_system_roots().map_err(text)?;
    let config = ClientConfig::new(roots.anchors).map_err(text)?;

    let runtime = beasync::Runtime::new().map_err(text)?;
    beasync::block_on(fetch(runtime.handle(), &config, "example.com"))
}

async fn fetch(handle: &beasync::Handle, config: &ClientConfig, host: &str) -> Result<(), String> {
    let most = Duration::from_secs(10);
    let name = ServerName::parse(host).map_err(text)?;
    let socket = rattlebell__net_async::connect(handle, &Connecting, host, 443, most).await.map_err(text)?;
    let stream = rattlebell__tls_async::connect(handle, config, name, socket, most).await.map_err(text)?;

    let request = format!("GET / HTTP/1.0\r\nHost: {host}\r\n\r\n");
    write_all(&stream, request.as_bytes()).await.map_err(text)?;
    let mut buffer = [0; 1024];
    // Without the close_notify of the server the end is an error, so a cut answer is never taken for a whole one.
    loop {
        match stream.read(&mut buffer).await.map_err(text)? {
            0 => break,
            count => print!("{}", String::from_utf8_lossy(&buffer[..count])),
        }
    }
    stream.shutdown().await.map_err(text)
}

fn text(error: impl Display) -> String {
    error.to_string()
}
```

The program names `beasync` and `rattlebell__net_async` as dependencies of its own, since the sockets are declared in
it; the README of the [repository][repository] says under "Using a version early" how a project takes a version younger
than 72 hours.

## API

The connection, whose functions are `#[unconfined]` but for `alpn_protocol`:

- `connect(handle, config: &ClientConfig, name: ServerName, socket, most: Duration)
  -> Result<TlsStream<S>, HandshakeError>`: shakes hands over the socket. `most` holds the whole handshake. A call that
  is dropped gives the connection up. The next bytes of the socket have to be those of the handshake, in both
  directions: a protocol that asks for TLS in plain text first, as those of PostgreSQL and MySQL do, does so before the
  call. A client that has then already read bytes beyond the answer of the server gives the connection up, since anyone
  on the way may have sent them.
- `TlsStream<S>`: the connection, a `Socket` with `read`, `write`, `flush`, and `shutdown`.
  - `alpn_protocol(&self) -> Option<&[u8]>`: the protocol the server selected by ALPN. A server may select none although
    the config offered some, so check it.
- `MaybeTls<S>`: `Plain(S)` or `Tls(TlsStream<S>)`, a `Socket` either way.

The roots:

- `read_system_roots() -> Result<Roots, RootsError>`: those the machine trusts, from the first store of a Linux
  distribution it finds. Its doc comment lists the files. It reads no environment variable.
- `read_roots(path) -> Result<Roots, RootsError>`: those of a PEM file of at most 16 MiB.
- `pem::parse_roots(text: &[u8]) -> Roots`: those of a PEM text. It does no IO.
- `pem::Roots { anchors, left_out }`: the certificates that could be read, and how many could not. It has the lawful
  `Eq`, `Ord`, and `Hash`.

Of [`rattlebell__tls`][tls] and [`rattlebell__x509`][x509], so that a client names one package: `ClientConfig`, which
takes the anchors, the ALPN protocols, and the limits; `Limits` and `ChainLimits`; `ServerName`, `TrustAnchor`, and
`Certificate`; and the errors `TlsError`, `ConfigError`, and `ServerNameError`.

The errors, with `Debug` and `Display`. They may hold an error of the kernel, which has no comparison and no hash, so
they have no `Eq`, `Ord`, or `Hash`:

- `HandshakeError`: `TimedOut`; `Tls(TlsError)`, why the server was refused or refused the client; `Socket(io::Error)`;
  `Config(ConfigError)`; `Random(SourceError)`, when the kernel gave no random bytes; and `Clock(RangeError)`.
- `RootsError`: `Read(io::Error)`; `TooLong`; `NoRoot { left_out }`, for a file without one certificate that could be
  read; and `NoStore`, for a machine without any of the known files, such as a small container image.

The types inside them are given on too, so a client tells one fault from another without their texts and without another
dependency. An expired certificate, for example, is `HandshakeError::Tls(TlsError::InvalidChain(error))` where
`error.kind` is `ChainErrorKind::Expired`:

- of `rattlebell__x509`: `ChainError`, `ChainErrorKind`, `CertificateError`, and `KnownExtension`;
- of `rattlebell__tls`: `MessageKind`, `ExtensionFault`, and `AlertDescription`, which `TlsError::alert` gives;
- `SourceError` of [`secure_random`][secure_random], and `RangeError` of [`rattlebell__datetime`][datetime].

`TlsStream` and `MaybeTls` hold a socket and secrets, so they have none of these traits and no `Debug` either. No error
holds a secret.

## How it behaves

- **Flush what waits for an answer.** `write` protects at most 16 KiB and gives their count at once; the record goes
  out with the next `write`, `flush`, or `shutdown`. `write_all` of `net_async` flushes behind the whole buffer.
- **A call that is dropped loses nothing.** A `read` puts what the socket brings into the session in the same poll. A
  `write` that was not ready has written nothing. `flush` and `shutdown` go on at the byte where the last call stopped,
  also within a record.
- **Reading and writing run side by side,** from one task or two. A `read` that waits for the server holds up no
  `write`.
- **The end is told from a cut.** After the close_notify of the server `read` gives 0, and `write` still works. An end
  without it is an error of the kind `UnexpectedEof`, and any other fault of the protocol one of `InvalidData`. The data
  before a fault comes first, and each later `read` gives the fault again. The server learns of it by an alert, as far
  as the socket takes it at once.
- **`shutdown` ends the own side:** all that was written goes out, then close_notify, and then the side of the socket
  ends. After it `read` goes on and `write` is a `BrokenPipe`. An error of it is the one that kept the data back,
  else the one of the end of the socket, and a server that has already closed its socket behind its own close_notify
  makes none. It waits for a server that takes no bytes, so put a deadline around it. A stream that is dropped without
  it closes the socket without a close_notify.
- **A server cannot use up memory or hold the worker.** `rattlebell__tls` ends a connection after 32 messages or empty
  records without data between them. Where a caller raises that, other tasks still have their turns, and a server that
  asks for new keys and takes no answer is not read further once 64 KiB wait for it.
- Each connection has new random bytes of the kernel by [`secure_random`][secure_random], and its time from the clock of
  the system.
- **Reading the roots blocks the thread.** `read_system_roots` and `read_roots` are plain functions, because a program
  calls them once, before its first connection and often before it has a runtime. In a task, give them a thread that may
  block: `handle.spawn_blocking(read_system_roots).await`.
- **Certificates that cannot be read are counted, not hidden.** `Roots::left_out` counts one with broken base64, one
  without its beginning or its end, one that is no strict DER by `rattlebell__x509`, and one in the form
  `TRUSTED CERTIFICATE` of OpenSSL. Other blocks, such as private keys, are skipped. Look at the count when every root
  of a file matters.

## Limits

- The client alone, and TLS 1.3 alone. A server that knows TLS 1.2 at most is refused.
- What `rattlebell__tls` leaves out is left out here: client certificates, resumption, early data, and the check of
  revocation. "Limits" of its README has the suites, the groups, and the signatures.
- `is_quiet` of `net_async` works on a `TlsStream`, and looks past the tickets that a server sends unasked.
- Past those 64 KiB of answers a `read` sends them itself and keeps the turn to send until the socket has taken and
  flushed them. So poll such a `read` or drop it: a `write`, `flush`, or `shutdown` beside one that is kept and not
  polled waits with it.
- The deadline of `connect` runs between two steps of the handshake. The check of a certificate chain is one step.
- No secret is erased from memory when a connection ends, and nobody has audited the code.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[datetime]: https://rattlebell.com/packages/rattlebell__datetime
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[repository]: https://github.com/rattlebell/io
[secure_random]: https://rattlebell.com/packages/rattlebell__secure_random
[tls]: https://rattlebell.com/packages/rattlebell__tls
[x509]: https://rattlebell.com/packages/rattlebell__x509
