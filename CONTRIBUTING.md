# Contributing

This repository takes its rules from [`rattlebell/fundamentals`](https://github.com/rattlebell/fundamentals), whose
packages do no IO. A package here may, and what differs for that reason is marked **Differs**, with the reason. The
rules exist so that every package can take its proofs, one after another, without a change of shape. `docs/GUIDE.md` of
the Rattle repository and the README of its Rust dialect (`tests/dialect/README.md`) explain the terms.

## The rules of a package

1. **A plain Rattle root, the code in dialect modules.** `src/lib.rt` is plain Rattle and holds only the crate doc,
   `mod` lines, `pub use` lines, and `#![total]` where the package has come that far. Every other module starts with
   `#![dialect(Rust)]`, also one whose functions state contracts. The dialect keeps overflow, index, and cast checked at
   run time, which leaves no proof goal in a function that is not total. A function is partial until it is proven total,
   and then says `#[total]`, an `async` one without IO too. The package README says in one line which are total.

   **Differs:** a function that does IO cannot be proven total today, as the list in "Contracts and proofs" below says.
   So `#![total]` comes into the root once every function without `#[unconfined]` is proven total. The `#[total]` marks
   go then, and each `#[unconfined]` function says `#[partial]`. With or without `#![total]` in the root, an
   `#[unconfined]` function says `#[never_panics]` where that is proven.

   **Differs:** a function that does IO, or calls one that does, is marked `#[unconfined]`, and no other is. The plain
   root keeps the rest of the crate confined, so the compiler itself holds a module without the mark to no IO. Every
   function of `beasync` counts as IO, a clone of a `Handle` too. The verified build also counts a function that rests on
   an impl of `Socket` whose methods do IO, though it calls none of them, such as `check_link` of `Session` in
   `mysql_async`, which only asks its `Link<MaybeTls<S>>` for a flag. Where it asks for the mark, such a function has it.

   **Differs:** a trait here has methods that wait. Rattle makes a provided method final that is `async` or gives an
   `impl` type, so one that an implementer may have to override gives a boxed future, as `Socket::flush` of `net_async`
   does.
2. **What needs no IO stands in modules of its own.** **Differs:** `fundamentals` has nothing else. The rules of a
   protocol, a limit, or a deadline take values and give values, and touch no socket, no clock, and no kernel, so a
   test reaches them without one. The part that does IO reads, asks them, and writes. They are public where a test needs
   them, since the tests are another crate.
3. **Lawful traits on every public type that is a value.** In the dialect, the names `PartialEq`, `Eq`, `PartialOrd`,
   `Ord`, and `Hash` stand for the loose traits, which meet no lawful bound. `std::lang::rust::native` holds the lawful
   traits of the same names: import them from there, so that a derive gives the lawful ones, and write no impl of them
   by hand, since a handwritten lawful impl owes a proof. No loose collection (the dialect's `HashMap`, `BTreeMap`,
   sets, heap) is part of a public type. A type derives fewer of them only where the compiler takes no lawful derive, or
   where the derived impl would be wrong for the type, such as the comparison and the hash of a type that holds a
   secret, which has no `Debug` either; the package README names which and why.

   **Differs:** a type that holds a socket, a task, or a closure is no value, so it derives none of them.
4. **Bad input is an `Err`** of an error type of the package, never a panic: an enum, or a struct where every fault has
   the same fields, with a kind once it has more than one fault. Whatever comes from outside, a peer or a file, is
   bounded in work, nesting, and memory.
5. **Dependencies.** **Differs:** `fundamentals` takes siblings alone. A package here may depend on published packages
   of the scope `rattlebell` and on [`beasync`](https://github.com/beantwist777/rattle-beasync), the async runtime,
   since IO that waits needs one, and on nothing else. A package of `fundamentals` is taken from the registry by its
   version, such as `"rattlebell__hex": "^0.1.0"`; a sibling of this repository by path and by version, such as
   `{ "path": "../secure_random", "version": "^0.1.0" }`, since a publish needs the version. `beasync` belongs to
   another owner, so it is pinned to the exact version `0.1.0`: read what a newer one changes before you raise it, here
   and in `scripts/check.sh`, which holds this rule.
6. **No `unsafe` where `std` has a safe way.** **Differs:** `fundamentals` has none at all. Where `std` leaves no other
   way to the operating system, one small block may stand, with a comment that gives its reason. No package needs one so
   far.
7. **Tests live in `tests/<name>/`**, a program outside the package folder, since a pack takes every allowed file below
   it. It checks known answers from the RFC or the standard of the format, and calls `holds_laws` of
   `tests/kit/src/lawful.rt` with each public type that derives every lawful trait, so the build refuses a type that is
   only loose. A type that derives fewer of them under rule 3, or has only one value, takes the helper of each trait it
   derives instead.

   **Differs:** a new package has a test program of its own, since the verified build bounds the size of a program, as
   "The verified build" below says. The older ones share `tests`, the program `io_tests`, with a module
   `tests/src/<name>.rt` each. The one whose new tests would take the program past that bound moves out of it, in the
   pull request that adds them.

   **Differs:** the verified build can take a call that waits in the package and in a program, and take no library that
   awaits it. So the library in `tests/callers/library` awaits every such call, with a module `src/<name>.rt` for
   each package, and the program `tests/callers` takes it through the verified build. A package whose calls another
   package here awaits, such as `net_async`, needs no module, since that package is such a library.

   **Differs:** a test may open sockets, on the loopback interface alone, on a port the system picks. It waits for what
   it expects and not for a time, and where a deadline is the thing tested, it sets a short one. `tests/kit`, a library,
   holds what the programs share: `runtime.rt` the runtime, the port, and the patience of such a test, `memory.rt` two
   sockets in memory for one that needs no kernel, and `tls_server.rt` a server. `tests/src/peer.rt`, the raw end of a
   connection, and `tests/src/http_server.rt` serve `io_tests` alone so far.

   **Differs:** a test may talk to a foreign program as its peer. Rattle starts no process, so a script in `scripts/`
   does, on the functions of `scripts/peer.sh`: it runs the test program beside the peer and names the port in the
   environment. Its header says which peer it takes and where CI runs it, and the table of scripts in the README has a
   row for it. Without the peer the test program says that it left it out, and passes. So a peer only confirms: each
   behaviour is also held against a server or a client inside the test program.
8. **`proofs/Lib.antt` in every package, and no `proof` key in a manifest.** **Differs:** safe code that calls the
   kernel or awaits a future leaves goals, also in a package without contracts. So each package carries this file, which
   has the default tactic of Rattle try them. Without it `bell check` refuses the package and names a goal left open.

   The key is only the word of the publisher, which the registry does not verify, while the platform checks each version
   itself, as "Using a version early" in the README says.
9. **No `minimumReleaseAgeExclude` in the manifest of a package.** bell reads it only in the root project of an install,
   so in a package it does nothing. The README shows the line a project of a user adds.

   **Differs:** the packages here depend on published versions, so the private programs of this repository, those of the
   tests and those under `examples`, name `rattlebell__*` there, and `beasync` alone beside it while the pinned version
   is younger than 72 hours.

Every public item has a doc comment.

## Contracts and proofs

A package may state contracts, and `bell check` then proves them. `packages/secure_random` is the smallest example.
`bytes_written` in `src/answer.rt` is a pure function, proven total and exact. `fill` in `src/source.rt` does IO in a
loop, and its contract says which bytes an `Ok` leaves and which errors come. Each part has its place:

- `src/`: the contract of a function stands between its signature and its body, as `requires` and `ensures`, also in a
  module of the Rust dialect. The contract of a public function is part of the public surface of the package, and so are
  the specs it names.
- `specs/`: the words the contracts are written in. A spec stands apart from the code: it follows the RFC, the standard
  of the format, or the manual page of the system call, and names no function and no constant of the package, since it
  would change along with a fault there. A contract writes `specs.answer.meaning` for the word `meaning` of
  `specs/Answer.antt`. A file whose words only the contracts of private functions write says so in the comment at its
  head, since it may change with those functions.
- `lemmas/`: what follows from the specs. `specs/Lib.antt` lists `pub mod Lemmas` once the folder exists, and
  `specs/Lemmas.antt` lists every file in it. Each law is proven in the file of its module. `Laws.antt` exports the laws
  that other packages may import, so these stay. What it does not export serves the proofs of the package alone and may
  change with them. State a public law where a caller cannot get it from the contract in one step, as `packages/hex` of
  `fundamentals` does: `decode` gives back what `encode` wrote.
- `proofs/`: an answer to each goal the default tactic leaves open, the rule sets, and the loop invariants. No other
  package names these files, so they may change freely.

No proof takes an axiom. Before a contract is merged, plant a fault in the code or in the contract and see that
`bell check` answers `refused`, be it for a goal left open or for a written proof that the fault breaks. The README of
the package says what is proven, in words a caller reads without the specs, and names what is not.

While you write a proof, run `bell prove` in a small program outside the checkout, with an empty `main`, that depends on
the package by its path. It answers in about a minute, while `io_tests` takes a quarter of an hour.

**Differs:** several pull requests may add contracts to one package at the same time. So `specs/`, `lemmas/`, `proofs/`,
and `proofs/Invariants/` hold one file for each module of `src/` that needs one, of the same name.
`proofs/<Module>.antt` holds the answers and the rule set of its module. What several modules share stands in a file of
its own, named after what it is about.

The files that `.gitattributes` names only list these. Where two branches each add lines to one of them, git keeps both.
So each statement there stands on a line of its own, and the lines of one module stand together, such as
`pub mod Answer` and `pub use Rattle.rattlebell__secure_random.specs.Answer as answer`. They come behind every line that
belongs to no module, such as the one of the default tactic in `proofs/Lib.antt`. None of these files has a comment: two
branches that each create one have to begin it alike, or the merged file holds its head twice. What a comment would say
stands in the file of the module. Where GitHub reports a conflict in one of them, rebase onto `main` on your machine,
where git reads `.gitattributes`, and push.

**Differs:** `fundamentals` has no function that does IO. This is what a contract can say of one, probed with the bell
and the compiler this repository pins. Whoever raises one of the two probes it again:

- `requires` and `ensures` are proven of an `#[unconfined]` and of an `async` function as of any other: what the result
  is, which error comes, and what a `&mut` holds afterwards. A caller can build on it, from another package and across
  an `await` too. Each call in `std::os::linux` states what it asked the kernel and what came back, so a contract can
  say that a byte came from there, as the one of `fill` does.
- A function that is not `async` can also say in `always io` and `ensures io` which system calls it made and what they
  answered. It keeps its `#[unconfined]`: without the mark only a function with `io` clauses of its own may call it, and
  an `async` function can have none.
- `#[never_panics]` is proven where each function it calls promises that. `getrandom` of `std` does. `Instant::now`,
  `println!`, and the functions of `beasync` do not.
- That it ends cannot be proven, nor what the kernel answers beyond the contract that `std` states of the call.
- What an `async` block gives is unknown to the function that awaits it. So state the contract on a named `async fn`.
- What a method of an `async` trait gives is unknown too, since it can state no clause, as "The verified build" below
  says. So a function over a `Socket` first checks the answer itself, such as a count against the length of its buffer,
  and then states what it makes of any answer.

So begin with the pure part. Where a function that does IO takes a decision, move that decision into a function of its
own first, as rule 2 says, and prove it total and exact. Then state on the function that does IO what its caller gets.

## The verified build

CI holds every package, each test program, and each example to `bell check`, the verified build of bell. "Checking it on
your machine" in the README says how to run it.

It proves a program as one, in a number of steps that nothing raises and in memory that grows with the program. The
tests of the eight packages in `io_tests` take 12.1 GB of the 13 that CI gives a proof. Those of nine do not fit into
the steps: the log says "in `Program`" and "stopped at the step limit". So a new package has a test program of its own.
The contracts of a package are proven in a step of that package, before the program: those of `secure_random` added
nothing to `io_tests` that could be measured.

With the bell and the compiler this repository pins, the verified build fails at forms that `bell build` takes. It calls
the crate refused where Rattle names a place in it, undecided where Rattle names none or calls the fault a compiler bug,
and uncheckable where the proofs do not support a part of the language yet. The packages below that crate stay undecided
then, which says nothing about them. Whoever raises one of the two pins probes the forms again. Where an entry says that
a small case passes, the form failed in the package it names, and what else it takes to fail is not known:

- **An `async` block or a closure of a package that a generic `async fn` takes**, be it `timeout` or `race` of `beasync`
  or one of the package, where the future of a public call holds it. The package passes, and so does a program that
  awaits the call, but no library that does: the log says "the MIR of" that library "fails its type check". So hand over
  the future of a named `async fn` in place of a block, as `ask` in `shared` of `redis_async` does with `ask_task`. Give
  a closure to a function that is not `async`, behind the wait, as `start_query` of `mysql_async` does. A block in a
  `Box<dyn Future>` or in a task that the package spawns passes, since the future of the call does not hold it. The
  library of rule 7 fails at a new case.
- **A library that names a socket future of `beasync`**, the one of `TcpStream::read`, `write`, and what calls them, and
  of `TcpListener::accept`. It is the form above in a package that is not ours: these futures hold a closure that a
  private generic `async fn` of `beasync` takes. So a package that needs sockets is generic over the traits of
  `net_async`, whose macros implement them in the program of the caller.
- **A closure that has to be `'static` in a function with a type parameter that need not be**, also where the closure
  holds no value of that type, seen in `websocket_async`, while a small case passes. The log says "no proof can be
  generated yet for a closure or a future that outlives a borrow in its type". Make the closure in a function of its
  own without that parameter, as `upgrade` beside `accept` there does.
- **A function with an `impl Future` in what it returns and type parameters behind two traits**, seen in
  `websocket_async` with `Socket` as one of them, while a small case passes. The log says "expected type" and a
  generated name that ends in `ByLifetimes`. Return a struct with an `async` method in its place, as the `Driver` there.
  A test helper generic over a `Socket` that returned a handler as `impl Fn` beside a channel failed the same way;
  return the part that names no socket, as `handing_out` in the tests of `websocket_async`.
- **A type of a program that rests on an impl whose methods give futures**, such as a struct with a field
  `Pool<Lifecycle>` or `Client<Stream>` where the parameter has the bound of an `async` trait. The program is
  uncheckable for a `language-feature`, and the log names no place. A value in a function passes. So a package whose
  types a program keeps in its own structs hides the sockets once behind a `dyn`, as `dialing` of `postgres_async`
  does, and gives types without a parameter. Or it keeps the parameter without the bound on the type and on its `Drop`,
  as `Transaction` of `mysql_async` does.
- **A `dyn` whose boxed future is the future of a trait method itself**, such as `Box::pin(Socket::read(self, buffer))`.
  The log says "no proof can be generated yet for a `dyn` that hides a generic associated type with a lifetime". Box an
  `async` block that awaits it.
- **A `join` of `beasync` around a call whose output borrows**, such as one that gives a `Transaction<'_>`. The log says
  that "the proof generated for" the function "doesn't check". `timeout` and `race` around the same call pass, and so
  does a `join` within a function of your own whose output is a type parameter: `T` with `F: Future<Output = T>`.
- **A task whose future holds a struct with public and with private fields** of another crate. The log says "no proof
  can be generated yet for sending this future", at the `spawn` of the program and not at the package, whose own check
  passes. So give a struct that a program holds across an `await`, such as an error, public fields alone or private
  fields alone.
- **An `async` method of a trait that has no body and states a clause**, seen in a small case. The crate is uncheckable
  for a `language-feature`. A method that is not `async` may state one. The method of an impl states none in either
  case, since it takes the clauses of its trait.

Where the verified build takes a part in no form, leave the part out and say so in the README of the package. No rule is
loosened for it.

## The title of a pull request

The changelog of each package is written from the titles of the pull requests merged to `main` whose scope names the
package, so every title is a Conventional Commit with exactly one scope, which
`.github/workflows/pull-request-title.yml` checks: `<type>(<scope>): <summary>`, all in lower case but the summary,
with a `!` before the colon for a breaking change, such as `fix(http_async): refuse a bare line feed`. A pull request is
merged with a merge commit, since the changelog reads the title from the merge commit `Merge pull request #<n>`: one
merged by squash or by rebase gives no entry.

- `scripts/release/pull-request-title.mjs` names the types, and `scripts/release/changelog.mjs` the types the changelog
  takes and the group of each.
- The summary holds none of the marks `summaryMarkupMarks` in `scripts/release/pull-request-title.mjs` lists, also not
  inside backticks, since the changelog shows it as Markdown.
- The scope is the name of the package, its folder under `packages/`, when a user of that package notices the change,
  wherever its code lies. Else it is the part the change works on, such as `ci`, `release`, or `tests`.
- A change that the users of several packages notice gets a pull request of its own per package, since a title has one
  scope.

## Adding a package

A package is the parts below. `scripts/check.sh` holds those its header names; the review of its pull request holds the
rest. Beside them, the verified build has to accept the package: see "The verified build" above.

- `packages/<name>/`, where `rattlebell__<name>` is a package name bell takes, which `scripts/check.sh` checks, with
  `rattlebell.json` (name `rattlebell__<name>`, version `0.1.0`, license `Apache-2.0`, the repository, keywords),
  `README.md`, `src/lib.rt`, `LICENSE` with the bytes of the root `LICENSE`, and `proofs/Lib.antt` with the lines that
  file has in `packages/secure_random`, down to the one of the `default_tactic`. The `pub mod` lines below it name the
  proofs of that package.
- `tests/<name>/`, its test program, such as `tests/postgres_async`: a manifest with the toolchain of
  `tests/rattlebell.json` and the dependency `"rattlebell__<name>": { "path": "../../packages/<name>" }`, the lock that
  `bell install` writes, and `src/main.rt`, which takes what it needs from `tests/kit`.
- `tests/callers/library/src/<name>.rt`, which awaits each public call that waits, as rule 7 says, with its `mod` line in
  `lib.rt` and the package as a dependency of that library.
- **Differs:** the section `0.1.0` of `CHANGELOG.md` comes with the pull request that adds the package, once its number
  is known, so that the package stands on `main` ready for its release tag.
- An example is a private program in `examples/<name>/`, with its own manifest and lock and the toolchain of
  `tests/rattlebell.json`. `scripts/check.sh` builds it, and the verified build checks it.
