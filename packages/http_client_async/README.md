# @rattlebell/http_client_async

An HTTP/1.1 client on the async runtime [`beasync`][beasync], by RFC 9110 and RFC 9112. A program builds one `Client`
and shares it. It speaks `http` and `https`, keeps connections alive in a pool per origin, streams bodies both ways, and
follows redirects. Cookies, retries, a proxy, and a guard for URLs that come from users are there to switch on. Every
wait has a deadline, and a test puts a `Fake` in the place of the network.

Before you use it:

- **A response of any status is an `Ok`.** An `Err` means that there is no response. Ask `is_success`.
- **A body has no bound of its own.** `bytes`, `text`, and `json` take the most bytes you want to hold in memory.
- **A URL from a user needs `Reach::Public`.** Without it such a URL reaches your own machine and your private network.

## Example

```rust
use rattlebell__http_client_async::{Client, Settings, Value};

rattlebell__http_client_async::beasync_sockets!(Stream);
rattlebell__http_client_async::beasync_connector!(Connecting, Stream);

fn main() -> Result<(), String> {
    let runtime = beasync::Runtime::new().map_err(|error| error.to_string())?;
    let handle = runtime.handle();
    // Made once. A clone is the same client.
    let client = Client::new(handle, Connecting, Settings::default()).map_err(|error| error.to_string())?;
    let name = beasync::block_on(name_of(&client, "https://api.example.com", 7))?;
    println!("{}", name);
    Ok(())
}

async fn name_of(client: &Client, api: &str, id: u32) -> Result<String, String> {
    let request = client.get(&format!("{}/users", api)).with_query("id", &id.to_string()).with_bearer("my-token");
    let mut response = request.send().await.map_err(|error| error.to_string())?;
    if !response.is_success() {
        return Err(format!("the server answered {}", response.status()));
    }
    let user = response.json(64 * 1024).await.map_err(|error| error.to_string())?;
    match user.get("name") {
        Some(Value::String(name)) => Ok(name.clone()),
        _ => Err(String::from("the user has no name")),
    }
}
```

The program names `beasync` as a dependency of its own; the README of the [repository][repository] says under "Using a
version early" how a project takes a version younger than 72 hours.

## In a test

`name_of` above takes a `Client`, so a test calls it with one that has a `Fake` in the place of the network:

```rust
let fake = Fake::new(|_| Reply::new(200).with_body("{\"name\":\"Ada\"}"));
let client = Client::fake(handle, Settings::default(), &fake).unwrap();
assert_eq!(beasync::block_on(name_of(&client, "https://api.example.com", 7)), Ok(String::from("Ada")));
assert_eq!(fake.sent()[0].url.to_string(), "https://api.example.com/users?id=7");
assert_eq!(fake.sent()[0].headers.get_str("authorization"), Some("Bearer my-token"));
```

The fake stands below the client. So redirects, retries, cookies, deadlines, and the limits work as they do over a
network, and the fake sees each request on its way out. It opens no connection, so nothing of a pool, a proxy, or TLS
shows, and `Reach::Public` judges the host as the URL writes it, without a lookup.

## Why the program declares the sockets

`beasync_sockets!(Stream)` and `beasync_connector!(Connecting, Stream)` write two types into your program, which connect
over TCP. The macros and the trait `Connector` they implement are those of [`rattlebell__net_async`][net_async], whose
README says why a program declares its sockets. Only `Client::new` sees the type: a `Client` has no type parameter, so a
library or a framework keeps one in a plain field.

## API

### The client

- `Client::new(handle: &Handle, connector, settings: Settings) -> Result<Client, SettingsError>`. It reads the roots of
  the system, which blocks the thread, so build the client once, before the program serves anyone. `Clone` gives the
  same client.
- `Client::fake(handle, settings, &fake) -> Result<Client, SettingsError>`: the same over a `Fake`.
- `get`, `head`, `post`, `put`, `patch`, and `delete`, each from a URL to a `RequestBuilder`, and
  `request(method: Method, url: &str)` for any other method.
- `cookies(&self) -> Option<CookieJar>`: a copy of the cookies it holds now, such as to keep them for the next start.
- `close(&self)`: ends the idle connections in order, and waits for those in use, so read or drop your responses first.
  Without it the idle ones close with the last clone.

`Settings` has a `Default`; name the fields you change and take the others from it:

| `Settings`  | Default                          | What it says                                                            |
| ----------- | -------------------------------- | ----------------------------------------------------------------------- |
| `deadlines` | the table below                  | how long a request waits; a request may bring its own                   |
| `limits`    | the table below                  | how many connections stay, and how large a response may be              |
| `redirects` | 10, none from `https` to `http`  | a `RedirectPolicy`; with `None` a redirect is the response              |
| `retries`   | none                             | a `RetryPolicy`: `max_retries`, `first_pause`, and `max_pause`          |
| `proxy`     | `None`                           | a `Proxy`, which every request goes through                             |
| `trust`     | `Trust::System`                  | whose certificates count: the roots of the system, or `Only` your own   |
| `cookies`   | `None`                           | the `CookieJar` to begin with; `None` keeps no cookies                  |
| `reach`     | `Reach::Anywhere`                | `Reach::Public` switches the guard on                                   |

| `Deadlines` | Default | What it holds                                                                                   |
| ----------- | ------- | ----------------------------------------------------------------------------------------------- |
| `connect`   | 10 s    | until a connection stands: a free place in the pool, the lookup, TCP, the tunnel, and TLS       |
| `head`      | 30 s    | from the last byte of the request to the end of the head of the response                        |
| `pause`     | 30 s    | while you wait: for the next piece of a body, and until the server took 16 KiB of a request     |
| `whole`     | 5 min   | from `send` to the end of the body, with every redirect and every retry                         |

| `Limits`      | Default                          | What it holds                                                         |
| ------------- | -------------------------------- | --------------------------------------------------------------------- |
| `connections` | 100                              | connections to one origin; a further request waits for one            |
| `idle`        | 10                               | idle connections to one origin                                        |
| `origins`     | 64                               | origins with connections; the one asked longest ago leaves            |
| `life`        | 5 min                            | how old a connection may be to take another request                   |
| `idle_time`   | 50 s                             | how long a connection may lie idle                                    |
| `message`     | 64 KiB and 128 fields of a head  | the `MessageLimits` of a response, whose `max_body_bytes` is open     |

- `Proxy::new(url) -> Result<Proxy, SettingsError>` takes `http://host:port` alone, and
  `with_authorization(Authorization)` adds what the proxy asks for.
- `Trust::Only(Vec<TrustAnchor>)` takes the anchors of [`rattlebell__tls_async`][tls_async]`::read_roots`. With an empty
  list the client speaks `http` alone.
- `CookieJar`: `new()`, `store(&url, set_cookie, now)`, `header_for(&url, now)`, `len`, `is_empty`, and `clear`. A
  program without a `Client` can use it too, since it does no IO.
- `RetryPolicy::pauses(retried, asked)` gives the least and the longest pause before the next retry.
- `address::is_public(address: IpAddr) -> bool`: the rule of the guard for one address.

### The request

`RequestBuilder` collects, and `send` gives the first fault: that of the URL, then that of the first call that does not
hold. Where two calls set the same, the last one counts.

- `with_query(name, value)` adds a pair to the query, escaped.
- `with_header(name, value)`, and `with_credential(name, value)` for one that holds a secret, such as an API key.
- `with_basic(user, password)` and `with_bearer(token)`.
- `with_body(Body)`, `with_json(&Value)`, `with_form(&[(name, value)])`, and `with_multipart(Form)`. The last three set
  the `content-type` too.
- `with_deadlines(Deadlines)`.
- `send(self) -> Result<Response, Error>`.

`Body::empty()`, `Body::from` a `Vec<u8>`, `String`, or `&str`, `Body::stream(write)`, and `Body::sized(length, write)`
are those of [`rattlebell__http_async`][http_async], but that `write` ends with `Ok(())`: a request has no trailers.

```rust
Body::stream(|mut writer| async move {
    for number in 0..1000 {
        writer.write(format!("{}\n", number).into_bytes()).await?;
    }
    Ok(())
})
```

`Form` collects parts by `with_text(name, value)` and `with_part(Part, data)`.

### The response

- `status`, `is_success`, `headers`, and `url`, which is the one after the redirects.
- `chunk() -> Result<Option<Vec<u8>>, BodyError>`: the next bytes, or `None` at the end.
- `bytes(limit)`, `text(limit)`, and `json(limit)`: the rest of the body in one, of at most `limit` bytes.
- `trailers() -> Option<&Headers>`, once the body has ended.

A call of `chunk` or `bytes` that is dropped before it is ready, such as by a timeout, loses no byte: the next one gives
them. After an `Err` each of them gives the same one for good.

### The fake

- `Fake::new(answer)` with a `Fn(Sent) -> Reply`, and `sent() -> Vec<Sent>`, all requests so far.
- `Sent { method, url, headers, body }`, without the headers that follow from the URL and the body.
- `Reply::new(status)` with `with_header`, `with_body`, and `with_json`; `Reply::lost()` for a server that closes the
  connection; `Reply::silent()` for one that says nothing.

### The errors

- `Error`, for a request without a response. `Url { part, offset }`, `Request`, `Authorization`, `Form`, `Random`,
  `NotPublic`, `NoRoots`, `ServerName`, `Connect`, `ProxyRefused { status }`, `Proxy`, `Tls`, `TimedOut(Phase)`,
  `Response`, `BodyAborted`, `BodyLength`, `BodyGone`, `Redirect`, and `Closed`.
- `BodyError`, for the body of a response: `TimedOut(Phase)`, `Lost`, `Response`, `TooLarge`, `Aborted`, `Length`,
  `NotText`, and `NotJson`.
- `SettingsError`: `Roots`, `Tls`, `Proxy`, and `GuardWithProxy`.
- `Phase`, the deadline that passed: `Connect`, `Head`, `Pause`, or `Whole`.

The types inside them are given on, so a caller needs no other dependency to tell them apart. One is missing: the
`DerError` of `CertificateError::Encoding`, which `rattlebell__x509` does not give on either.

`Deadlines`, `Limits`, `RetryPolicy`, `Trust`, `Reach`, `Phase`, `BodyError`, `Aborted`, `Sent`, and `Reply` have the
lawful `Eq`, `Ord`, and `Hash`. `Error` and `SettingsError` may hold an error of the kernel, which has neither, so they
have `Debug` and `Display` alone. `Client`, `RequestBuilder`, `Response`, `Body`, `BodyWriter`, and `Fake` hold a
connection or a function, and `Settings`, `Proxy`, `Form`, and `CookieJar` may hold a secret, so they have none of these
traits and no `Debug` either.

**No text shows a secret.** No error, no `Debug`, and no `Display` of this package holds a header, a body, or a part of
a URL. `Sent` alone shows the scheme, the host, and the path of its URL, and its headers with each credential as `***`.
Your own `with_header("x-api-key", ..)` is no credential to the client: take `with_credential`.

## How it behaves

- **A dropped future closes its connection.** So does a dropped `Response` whose body has not come to its end. A
  connection goes back to the pool at the orderly end of an exchange alone, so nobody gets the answer to the request of
  another.
- **A connection the server closed meanwhile is tried once more.** A server may end an idle connection just as a request
  goes out. The client then sends it a second time over a connection that has served nobody, but only one of a method
  that is safe to repeat, and with a body it still has. It needs no `RetryPolicy`.
- **Retries** follow a connection that did not come about, one that was lost, and the statuses 408, 429, 502, 503, and
  504, and only for a request the server may get twice: never a `POST` or a `PATCH` that may have reached it, and never
  a streamed body. A certificate that does not hold, a proxy that refuses for good, and the guard end at once. The pause
  is drawn between half of the longest and the longest, which doubles each time. A server that asks for more by
  `retry-after` gets it, up to `max_pause`; one that asks for more than that gets no retry. When the retries end, the
  last outcome is yours, whether a response or an error. No retry follows where its longest pause would not end within
  `whole`.
- **Redirects** follow 301, 302, 303, 307, and 308 as a browser does: a `POST` turns into a `GET` but for 307 and 308,
  and a 303 turns every method into one but `HEAD`. To another origin `authorization`, `cookie`, and each
  `with_credential` header stay behind. A streamed body went out already, so a redirect that needs it again is
  `Error::BodyGone`.
- **Cookies** follow rfc6265bis. The jar takes them from every response, also one that redirects or is tried again, and
  each hop gets its own. A `cookie` header of yours goes out alone, without the jar.
- **The guard** of `Reach::Public` judges the address each connection goes to, after the lookup and for each redirect,
  so a name cannot lead elsewhere the second time. It refuses loopback, private and shared networks, links such as
  169.254.169.254, multicast, and every reserved block, of IPv4 and of IPv6, an IPv4 address inside an IPv6 one too, and
  every address of the own machine, a public one too. It cannot stand beside a proxy, which looks the name up itself. It
  looks at addresses and at no port.
- **Every request goes through the tunnel of a proxy**, one of `http` too, by `CONNECT`. Its password goes to the proxy
  alone, in plain text.
- **An early response counts.** The request goes out while the client reads, so a server that refuses a large upload is
  heard. When the head comes before the upload has ended, the rest goes out as you read the body.
- The client sends no `accept-encoding` and no `user-agent`, and takes a body as it comes. Some servers want a
  `user-agent`: set it by `with_header`.

## What is proven

`bell check` proves these claims, which the contracts in `src/` state in the words of `specs/`:

- `address::is_public` is total: it never panics and always ends. It judges `::ffff:a.b.c.d` and `64:ff9b::a.b.c.d` as
  `a.b.c.d`. Every other address is public, but for those in a block that the special-purpose registries of IANA do not
  mark as globally reachable, multicast, and all of IPv6 outside `2000::/3`. A block counts whole: `192.0.0.0/24` and
  `2001::/23` are refused, though the registries mark a few addresses in them as reachable, such as `192.0.0.9`,
  `2001:1::1`, and `2001:20::/28`. These serve protocols and no web server.
- What the guard says of a host before any lookup is total too. It refuses `localhost` and each name below it, in any
  case and also with a dot at the end, and a host that is itself an address which is not public.
- `RetryPolicy::pauses` is total. It gives `None` once `max_retries` are spent and where the server asks for more than
  `max_pause`. Else the longest pause is `first_pause`, doubled once for each retry before, up to `max_pause`. The least
  is half of it, and neither is shorter than what the server asks for.
- The client decides for another try only where the body is empty or whole, and where the request did not go out or its
  method is idempotent. It counts as one that did not go out only where no connection stood, no tunnel, or no handshake.
  One whose connection the server closed as idle counts as one that may have arrived.
- The next hop of a redirect is what `RedirectPolicy::next_request` gives, or its error. Once a streamed body is gone,
  only a 303 whose next request has no body leads on, and any other is `Error::BodyGone`.
- The client keeps the pools of at most `origins` origins, and of one where that is 0. A request to an origin whose pool
  it keeps lets none leave. One to a new origin, where there is no room, lets the pool asked for longest ago leave.
- What reads a `set-cookie` header is total, whatever bytes the header holds: it sets one cookie or none. None comes
  from a header with a control byte other than the tab, without a pair that `rattlebell__cookie` reads, with `Secure`
  over `http`, or with a `Domain` that the host may not name. It may name itself and each domain above it of more than
  one label, so `a.test` sets none for all of `test`, and nothing stands above an address. Nor does one come from a
  header that breaks a bound, of 4096 bytes for the name and the value together and of 1024 for the domain and for the
  path, or a rule of a name with `__Secure-` or `__Host-`. Every other header sets one.
- Such a cookie has the first pair of the header. Of `Domain`, `Path`, and `Secure` each, the last one counts whose
  value has at most 1024 bytes. Without a `Domain`, or with an empty one, the cookie goes to its host alone, and so does
  each one of a host of a single label, such as `localhost`. It ends no later than 400 days from now, or it lives as
  long as the jar, as each one does whose header has neither a `Max-Age` nor an `Expires`.
- A host and a path match those of a cookie as sections 5.1.3 and 5.1.4 of rfc6265bis say.
- `new`, `store`, `header_for`, `len`, `is_empty`, and `clear` of `CookieJar` are total.
- `header_for` names a cookie exactly where it has not expired and the host, the path, and the scheme of the URL match:
  one that a header without a `Domain` set goes to its host alone, and one with `Secure` over `https` alone. One with a
  longer path stands first, and of two as long the one that was created earlier.
- `store` changes nothing but this: the expired cookies leave, and then the header may set a cookie. It takes the place
  of the one with the same name, domain, and path that also goes to its host alone or also does not, or removes that one
  where it is expired itself. Without such a one it comes in last. One over `http` that would stand over a cookie with
  `Secure` changes nothing.
- A `CookieJar` holds at most 180 cookies of one domain and 3000 in all. Where a new one passes the bound of its domain,
  one of that domain leaves, those without `Secure` before those with it and then the one used longest ago. Past 3000
  the one used longest ago leaves, of whatever domain. The others keep their order.

Every other public function is partial, so a `#[total]` caller cannot call it.

Not proven:

- That the client asks these functions at the right moment, such as the guard for each address it connects to. What
  does IO states no contract yet.
- Which pause is drawn between the least and the longest.
- When the connections of an origin close whose pool has left.
- Which instant a `Max-Age` or an `Expires` names, and which of the two counts, so neither that a `Max-Age=0` removes a
  cookie. Of a date it is proven only that it is read without a panic and names no year before 1601.
- Anything of the other public functions: only `address::is_public`, `RetryPolicy::pauses`, and those of `CookieJar`
  state a contract.

## Decisions later packages rest on

- **One client type for the network and for a test.** What sends through a `Client` takes `&Client`, and its tests build
  one by `Client::fake`. No trait of an HTTP client and no type parameter reaches the caller.
- **The network stands behind one private trait**, with the loop over redirects, cookies, and retries above it. A later
  transport, such as one of HTTP/2, goes below that line and changes no caller.
- **A body has the names and the contract of `rattlebell__http_async`** on both sides, so a handler hands the chunks of
  a response on as those of its own.
- **Settings are plain fields with a default**, so a new one breaks no caller that takes the others from `Default`.
- **An error names its cause as a type and shows no value**, so an application may log each one as it is.

## Left out

- **`gzip` and `deflate`**, since no published package decodes them. The client asks for neither, so a server that keeps
  to the protocol sends neither. A decoder that comes later has to bound what a few bytes unpack to.
- HTTP/2, pipelining, upgrades such as WebSocket, a wait for `100-continue`, trailers of a request, and a cache.
- A streamed part of a `Form`, which is held in memory whole.
- A proxy of `https` or SOCKS, a list of hosts that go around the proxy, and the environment variables for them.
- A public suffix list, so a server under `co.uk` could set a cookie for all of `co.uk`. Give each user of your program
  a client of their own where cookies matter.
- A charset other than UTF-8 in `text`.
- What `rattlebell__tls_async` leaves out: TLS 1.2, client certificates, and the check of revocation.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[http_async]: https://rattlebell.com/packages/rattlebell__http_async
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[repository]: https://github.com/rattlebell/io
[tls_async]: https://rattlebell.com/packages/rattlebell__tls_async
