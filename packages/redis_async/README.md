# @rattlebell/redis_async

A client for Redis and Valkey on the runtime [`beasync`][beasync]. Any number of tasks share one connection, and each
gets its own answer. Blocking commands and transactions get connections of their own from a pool, a subscriber connects
again by itself, and a lock ends on its own when its holder is gone.

- **A command is a value.** `commands::get(b"name")` is a `Request` that knows the type of its answer. The same value
  goes out alone, in a pipeline, or in a transaction, and a command this package does not know needs no new method.
- **An error says whether the command ran.** It did not, or it may have. What may have run is sent again only where you
  marked it as safe.
- **Every wait has an end.** Each call has a deadline, and a blocking command without one is refused.

Built without proofs so far: its functions are partial, so a `#[total]` caller cannot call them yet.

## Example

```rust
#![dialect(Rust)]

use std::fmt::Display;
use std::time::Duration;

use rattlebell__redis_async::commands::{self, Expiry, SetOptions, Wait};
use rattlebell__redis_async::{Client, Error, Executed, Settings, SubscriberEvent};

rattlebell__net_async::beasync_sockets!(Stream);
rattlebell__net_async::beasync_connector!(Connecting, Stream);

fn main() -> Result<(), String> {
    let runtime = beasync::Runtime::new().map_err(text)?;
    // `rediss://user:password@localhost:6380/2` is TLS, a login, and the database 2.
    let settings = Settings::from_url("redis://localhost:6379").map_err(text)?;
    let client = Client::new(runtime.handle(), Connecting, settings);
    beasync::block_on(async {
        store(&client).await.map_err(text)?;
        sell(&client).await.map_err(text)?;
        listen(&client).await.map_err(text)?;
        client.close().await;
        Ok(())
    })
}

async fn store(client: &Client) -> Result<(), Error> {
    // It does no harm twice and says so, so it goes out again when its connection breaks under it.
    let for_a_minute = SetOptions::default().expire(Expiry::Seconds(60));
    client.run(commands::set_with(b"name", b"Ada", &for_a_minute).repeatable()).await?;
    let name: Option<String> = client.run(commands::get(b"name").repeatable()).await?;
    println!("{:?}", name);

    // Several in one write, each with an answer of its own type.
    let (visits, is_new) = client.pipeline((commands::incr(b"visits"), commands::sadd(b"seen", &[b"Ada"]))).await?;
    println!("{:?} {:?}", visits, is_new);

    // It waits on a connection of its own, and holds up no one.
    let job = client.run(commands::blpop(&[b"jobs"], Wait::Milliseconds(100))).await?;
    println!("{:?}", job.map(|job| job.value));
    Ok(())
}

async fn sell(client: &Client) -> Result<(), Error> {
    // Until the lock is released or 30 seconds are over, no one else gets it.
    let Some(lock) = client.lock(b"till", Duration::from_secs(30)).await? else { return Ok(()) };

    // The transaction runs only if no one changed the key since the read.
    let mut watching = client.watch(&[b"stock"]).await?;
    let stock: i64 = watching.run(commands::get(b"stock")).await?.unwrap_or(5);
    let left = (stock - 1).to_string();
    match watching.execute((commands::set(b"stock", left.as_bytes()), commands::incr(b"sold"))).await? {
        Executed::Done((_, sold)) => println!("sold: {:?}", sold),
        Executed::Conflict => println!("someone was faster"),
    }
    lock.release().await?;
    Ok(())
}

async fn listen(client: &Client) -> Result<(), Error> {
    let subscriber = client.subscriber();
    subscriber.subscribe(&[b"news"]).await?;
    client.run(commands::publish(b"news", b"it works")).await?;
    while let Some(event) = subscriber.next().await {
        match event {
            SubscriberEvent::Message(message) => {
                println!("{}", String::from_utf8_lossy(&message.payload));
                break;
            }
            SubscriberEvent::Resumed | SubscriberEvent::Overflowed { .. } => println!("messages were lost"),
            other => println!("{:?}", other),
        }
    }
    Ok(())
}

fn text(error: impl Display) -> String {
    error.to_string()
}
```

The program names `beasync` and [`rattlebell__net_async`][net_async] as dependencies of its own, since the sockets are
declared in it; the README of the [repository][repository] says under "Using a version early" how a project takes a
version younger than 72 hours.

## API

`Client`, whose clones name the same client. All of it is `#[unconfined]` but the clone:

- `Client::new(handle, connector, settings) -> Client`: opens nothing yet, so a server that is not there is no error
  before the first call. `connector` is what `beasync_connector!` writes, or any other `Connector`.
- `run(request) -> Result<T, Error>`, async: sends one request.
- `pipeline(batch) -> Result<B::Answers, Error>`, async: sends several in one write.
- `transaction(batch) -> Result<B::Answers, Error>`, async: runs several between `MULTI` and `EXEC`.
- `watch(keys) -> Result<Watching, Error>`, async: a connection of its own that watches the keys.
- `subscriber() -> Subscriber`: a connection of its own for messages, opened once it listens to something.
- `lock(key, life) -> Result<Option<Lock>, Error>`, async: takes a lock, or gives `None` while someone else has it.
- `close()`, async: the orderly end.

What is sent:

- `commands`: a function for each common command, with the name and the parameters of its builder in
  [`rattlebell__redis`][redis], whose README lists them: strings, counters, keys, hashes, lists, sets, sorted sets,
  streams with their groups, `SCAN` and its family, `EVAL`, `PUBLISH`. Beside them stand `set_and_get`, which is `SET`
  that answers the old value, and `script`, which makes a `Script` from its source. The types of their parameters and
  answers, such as `SetOptions` or `StreamEntry`, are there too.
- `Request<T>`: `new(Command)` for any other command, `of_script(script, keys, arguments)`, and `read_by(command, read)`
  with a reader of your own. `repeatable()` marks it as safe to run twice.
- `FromReply`, what `T` can be: `()` for `OK`, `Vec<u8>`, `String`, `i64`, `u64`, `f64`, `bool`, `StreamId`, `Reply` for
  the answer as it came, and `Option<T>`, `Vec<T>`, and `Vec<(K, V)>` of them. Implement it for a type of your own.
- `Batch`: a tuple of one to eight requests, or a `Vec` of requests of one type. Its answers have the same form, each a
  `Result<T, AnswerError>`.

What a call gives:

- `Watching`: `run` and `pipeline` on the watching connection, `execute(batch) -> Result<Executed<B::Answers>, Error>`,
  and `unwatch()`. `Executed` is `Done(answers)` or `Conflict`.
- `Subscriber`: `subscribe`, `psubscribe`, `unsubscribe`, and `punsubscribe`, which return once the server confirmed,
  and `next() -> Option<SubscriberEvent>`.
- `SubscriberEvent`: `Message(Message { channel, pattern, payload })`, `Interrupted(Cause)`,
  `Unreachable(Arc<OpenError>)`, `Resumed`, `Refused { topic, fault }` with a `Topic`, and `Overflowed { count }`.
- `Lock`: `extend(life)` and `release()`, which say `false` where the lock was no longer held, and `left()`.

The settings:

- `Settings::from_url(url) -> Result<Settings, UrlError>` reads
  `redis://[[user]:password@]host[:port][/database][?protocol=2|3][&client_name=name]`, and `rediss://` for TLS.
  `Settings::new(host, port)` starts from the defaults.
- `with_user`, `with_password`, `with_database`, `with_client_name`, and `with_protocol`. `with_tls` trusts the roots of
  the machine, and `with_tls_config` those of a `ClientConfig` of [`rattlebell__tls_async`][tls_async], such as a CA of
  your own.
- `with_deadlines`, `with_pool`, `with_replies`, and `with_backlog` set the limits:

  | Type          | Default                                         | What it bounds                      |
  | ------------- | ----------------------------------------------- | ----------------------------------- |
  | `Deadlines`   | `connect` 5 seconds, `answer` 10 seconds        | a connection to be ready, an answer |
  | `PoolLimits`  | those of [`rattlebell__pool_async`][pool_async] | the connections of the pool         |
  | `ReplyLimits` | those of [`rattlebell__redis`][redis]           | the bytes and the depth of a reply  |
  | `Backlog`     | 1024 `messages`, 16 MiB in `bytes`              | what waits for a slow subscriber    |

The errors, with `Debug` and `Display`:

- `Error`: the table below. `OpenError`, why a connection could not be opened: `Connect`, `Roots`, `Name`, `Tls`,
  `Refused`, and `Broken`.
- `AnswerError`, why one answer is no `T`: `Server(ServerFault)` or `Unexpected { expected }`. `ServerFault` gives the
  `code()` and the `message()` of the server.
- `Cause`, why a call or a connection ended: `TimedOut`, `Ended`, `Socket`, `Protocol`, `TransactionOpen`, and
  `Abandoned`. `Unsendable`, why a command is refused: `BoundToConnection`, `WithoutEnd`, and `BlocksOthers`.

Of the packages below, so that a program names one: `Command`, `Script`, `Protocol`, `Reply`, `Double`, `ReplyError`,
`ServerError`, `ProtocolError`, `ProtocolErrorKind`, and `TokenError`.

`Settings` and `Lock` hold a secret, `Request` arguments that may be one, and `Client`, `Watching`, and `Subscriber`
stand for connections, so they have no `Debug`, no comparison, and no hash. `Error`, `OpenError`, and `SubscriberEvent`
may hold an error of the kernel, which has no comparison and no hash, so they have `Debug` alone. The other types that
are values have the lawful `Eq`, `Ord`, and `Hash`.

## How it behaves

**What an error says about the command**

| `Error`                 | Did it run?                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `Unreachable(why)`      | no: there is no connection                                                              |
| `NotSent(cause)`        | no: the call ended before the command was written                                       |
| `PoolExhausted`         | no: no connection of the pool became free in time                                       |
| `Closed`                | no: the client is closed                                                                |
| `Unsendable(reason)`    | no: the package does not send it this way                                               |
| `NoToken(error)`        | no: the kernel gave no random bytes for a lock                                          |
| `FateUnknown(cause)`    | **maybe**: it was written, and no answer came                                           |
| `Answer(error)`         | the server answered, with an error or in another form than `T`                          |
| `Refused { .. }`        | no: the server refused the transaction, and none of its commands ran                    |
| `Separated(fault)`      | yes, but not as one: the server refused `MULTI` alone, as for a user without that right |

- **Only what is marked `repeatable` goes out again**, once and within the same deadline, and only after a
  `FateUnknown`. A pipeline does so when each of its requests is marked. A transaction and what runs on a `Watching`
  never do.
- **A call that is dropped harms no one.** Its command may still run. Its answer goes to nobody else: the shared
  connection drops it, and a connection of the pool that was left in the middle is closed instead of lent again.

**The connections**

- **One connection serves every task**, and what many send at once leaves in one write. A connection that owes an answer
  for longer than `Deadlines::answer` is given up, and the next call opens a new one. So a command that keeps the server
  busy for longer takes the others with it: give it a client of its own with a longer deadline.
- **A blocking command is known by its name** and gets a connection of the pool: `BLPOP`, `BRPOP`, `BLMOVE`,
  `BRPOPLPUSH`, `BLMPOP`, `BZPOPMIN`, `BZPOPMAX`, `BZMPOP`, and `XREAD` and `XREADGROUP` with `BLOCK`, also through
  `Request::new`. Its deadline is its own wait, `Deadlines::answer`, and `PoolLimits::wait` together. A wait of 0, which
  is for ever, is `Unsendable::WithoutEnd`: wait for a while and ask again.
- **A command that changes its connection is refused** as `Unsendable::BoundToConnection`, such as `SELECT`, `AUTH`,
  `MONITOR`, or `CLIENT SETNAME`, since the connection belongs to everyone. The settings and the calls above are the
  ways to what they do.
- **A server that was not reached is left alone** for 100 milliseconds, and for up to 2 seconds after more failures in a
  row. A call in that time gets the last `OpenError` at once instead of waiting for its deadline.
- **RESP3, and RESP2 where the server knows no other.** The client then remembers that. Every answer reads the same
  under both.
- **`close` is the orderly end.** From its first poll on new calls get `Closed`; it returns once those under way are
  answered and every connection is closed. It waits for a `Watching` that is still in use, so give back your own first.
  A `Lock` can no longer be released after it, and a `Subscriber` goes on until it is dropped.

**Transactions**

- `Client::transaction` gives the answers of its commands. The server undoes nothing: where one command fails, its
  answer is the error, and the others took effect.
- A `Watching` ends in `execute`, which tells a `Conflict` from an error, or in `unwatch`. Both give the connection back
  to the pool; a drop closes it.

**Scripts**

- `Request::of_script` sends the digest of the script, and its source only to a server that does not hold it. In a
  pipeline of several and in a transaction it sends the source, so that the script runs in its place.

**Subscribers**

- **Messages can be lost, and `next` says where.** After `Interrupted` comes `Resumed` once every channel and pattern is
  heard again. What was published in between is gone, so read anew what the messages stood for. `Unreachable` says once
  that the server cannot be reached; the subscriber goes on trying.
- **A slow reader loses the newest messages.** Beyond the `Backlog` they are dropped, and `Overflowed` stands in their
  place with their count, so memory has a bound and what waits stays in order.
- What it listens to stays wanted until you take it back or the server refuses it, also after a `subscribe` that failed.
  A channel refused at the return, as after a change of rights, is a `Refused` event.
- A quiet connection is asked with `PING` after `Deadlines::answer`, so a server that is gone without a word is noticed.

**Locks**

- A lock is a key with a random token of 128 bits and an expiry. `extend` and `release` run a script that compares the
  token, so they never touch the lock of someone else.
- **It is no fence.** The expiry can pass while its holder still works, such as when the machine stands still. Ask
  `left()` before a step that must not run twice, and where that is not enough, have the place that is written to refuse
  the older of two writers.
- Dropping it releases nothing, since a drop cannot wait for the server. The lock then ends by its expiry.

**Secrets and hostile servers**

- The package logs nothing. No error and no `Debug` of it shows a password, a token, a value, or the content of a
  message. `ServerFault` shows its code alone, because a server repeats arguments in its texts; `message()` gives the
  text where you want it.
- Each answer is read within `ReplyLimits`. One beyond them, or one that is not the protocol, ends its connection, and
  the calls on it get `FateUnknown`.

## What packages above it can rest on

- **`Client`, `Watching`, `Subscriber`, and `Lock` have no type parameter.** Only `Client::new` is generic over the
  `Connector`, so a framework keeps a client in its own types without naming a socket, and a test gives it one in
  memory.
- **A command is a value** and names no connection, so a new command is a function that makes a `Request`, in any
  package.
- **The fate of a command is part of the error.** A wrapper hands `FateUnknown` on instead of trying again.
- **Clones are cheap**, so each task and each request of a server holds its own.

## Limits

- **No Cluster and no Sentinel** in this version. A client talks to one server, and a `MOVED` or `ASK` of a cluster
  arrives as the code of a `ServerFault`. Both fit in later without a break: a request is a value a router can look at
  before it is sent, and one place in the package decides where a connection goes. To find the keys of a request takes a
  table by the name of the command, as the package has one for the waits, since only a script names its keys.
- **No `WAIT` and `WAITAOF`.** They answer for the writes of their own connection, which here are those of everyone.
- No client certificates, which `rattlebell__tls_async` does not have yet, no client-side caching of RESP3, and no
  sharded publish and subscribe.
- A lock lives on one server. A failover to a replica that did not get it yet loses it.
- The roots of the machine for `rediss://` are read once, before the first connection, on a thread that may block.
- The tasks and the deadlines run on the runtime of the `Handle`, so keep it alive for as long as you use the client.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[beasync]: https://rattlebell.com/packages/beasync
[net_async]: https://rattlebell.com/packages/rattlebell__net_async
[pool_async]: https://rattlebell.com/packages/rattlebell__pool_async
[redis]: https://rattlebell.com/packages/rattlebell__redis
[repository]: https://github.com/rattlebell/io
[tls_async]: https://rattlebell.com/packages/rattlebell__tls_async
