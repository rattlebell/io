# Contributing

This repository takes its rules from [`rattlebell/fundamentals`](https://github.com/rattlebell/fundamentals), whose
packages do no IO. A package here may, and what differs for that reason is marked **Differs**, with the reason. The
rules exist so that every package can later take its proofs without a change of shape. `docs/GUIDE.md` of the Rattle
repository and the README of its Rust dialect (`tests/dialect/README.md`) explain the terms.

## The rules of a package

1. **A plain Rattle root, the code in dialect modules.** `src/lib.rt` is plain Rattle and holds only the crate doc,
   `mod` lines, and `pub use` lines. Every other module starts with `#![dialect(Rust)]`. The dialect keeps overflow,
   index, and cast checked at run time, which leaves no proof goal. Every function is therefore partial, and the package
   README says so in one line.

   **Differs:** a function that does IO, or calls one that does, is marked `#[unconfined]`, and no other is. The plain
   root keeps the rest of the crate confined, so the compiler itself holds a module without the mark to no IO. Every
   function of `beasync` counts as IO, a clone of a `Handle` too. The verified build also counts a function that names a
   type which holds a TLS stream or a `Handle`, though it does no IO, such as a method of `Session` in `mysql_async`
   that takes `&mut self` and only sets a field. Where it asks for the mark, such a function has it.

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
   `tests/src/<name>.rt` each. One moves out of it once the program comes near that bound again.

   **Differs:** the verified build can take a call that waits in the package and in a program, and refuse each library
   that awaits it. So the library in `tests/callers/library` awaits every such call, with a module `src/<name>.rt` for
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
8. **`proofs/Lib.antt` and nothing else of proofs.** **Differs:** safe code that calls the kernel or awaits a future
   leaves goals, so each package carries this one file, a copy of `proofs/Lib.antt` at the root, which has the default
   tactic of Rattle try them. No function states a contract yet, as "State" in the README says, so no manifest has a
   `proof` key.
9. **No `minimumReleaseAgeExclude` in the manifest of a package.** bell reads it only in the root project of an install,
   so in a package it does nothing. The README shows the line a project of a user adds.

   **Differs:** the packages here depend on published versions, so the private programs of this repository, those of the
   tests and those under `examples`, name `rattlebell__*` there, and `beasync` alone beside it while the pinned version
   is younger than 72 hours. Version 0.1.0 of `beasync` is older than that from 2026-12-26 on: take its name out then.

Every public item has a doc comment.

## The verified build

CI holds every package, each test program, and each example to `bell check`, the verified build of bell. "Checking it on
your machine" in the README says how to run it.

It proves a program as one, in a number of steps that nothing raises. A program past it fails, and the log says "in
`Program`" and "stopped at the step limit". The tests of eight packages fit into one program, those of nine did not. So
a new package has a test program of its own.

With the bell and the toolchain this repository pins, the verified build fails at forms that `bell build` takes. It
calls the crate refused where Rattle names a place in it, and undecided where Rattle names none or calls the fault a
compiler bug. Whoever raises one of the two pins probes the forms again. Where an entry says that a small case passes,
the form failed in the package it names, and what else it takes to fail is not known:

- **A constant in three forms**: a `const` table that a `const fn` computes, a `const` reference to a table whose rows
  hold a reference and name another `const`, such as `&[ROW]` with a `&str` in `ROW`, and a `const` array to which an
  `async fn` takes a reference, seen in the tests of `redis_async`, while a small case passes. The log shows the fault
  as "the codegen interfaces don't describe" a generated name. Write the first table out and hold it by a test, and
  declare the second without the reference, as "The verified build" of `fundamentals` describes. Make the array a
  slice, such as `const ROWS: &[Row] = &[…]`.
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
  holds no value of that type, seen in `websocket_async`, while a small case passes. The log says "a generic type may
  not live long enough". Make the closure in a function of its own without that parameter, as `upgrade` beside `accept`
  there does.
- **A function with an `impl Future` in what it returns and type parameters behind two traits**, seen in
  `websocket_async` with `Socket` as one of them, while a small case passes. The log says "expected type" and a
  generated name that ends in `ByLifetimes`. Return a struct with an `async` method in its place, as the `Driver` there.
  A test helper generic over a `Socket` that returned a handler as `impl Fn` beside a channel failed the same way;
  return the part that names no socket, as `handing_out` in the tests of `websocket_async`.
- **A type of a program that rests on an impl whose methods give futures**, such as a struct with a field
  `Pool<Lifecycle>` or `Client<Stream>` where the parameter has the bound of an `async` trait. The log says "proofs
  don't support a type" that "depends on an impl whose method gives a future yet". A value in a function passes. So a
  package whose types a program keeps in its own structs hides the sockets once behind a `dyn`, as `dialing` of
  `postgres_async` does, and gives types without a parameter. Or it keeps the parameter without the bound on the type
  and on its `Drop`, as `Transaction` of `mysql_async` does.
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
  `README.md`, `src/lib.rt`, and `LICENSE` and `proofs/Lib.antt` with the bytes of those at the root.
- `tests/<name>/`, its test program, such as `tests/postgres_async`: a manifest with the toolchain of
  `tests/rattlebell.json` and the dependency `"rattlebell__<name>": { "path": "../../packages/<name>" }`, the lock that
  `bell install` writes, and `src/main.rt`, which takes what it needs from `tests/kit`. With each new test program,
  `timeout-minutes` of the job `verified-build` in `.github/workflows/ci.yml` grows by 60.
- `tests/callers/library/src/<name>.rt`, which awaits each public call that waits, as rule 7 says, with its `mod` line in
  `lib.rt` and the package as a dependency of that library.
- **Differs:** the section `0.1.0` of `CHANGELOG.md` comes with the pull request that adds the package, once its number
  is known, so that the package stands on `main` ready for its release tag.
- An example is a private program in `examples/<name>/`, with its own manifest and lock and the toolchain of
  `tests/rattlebell.json`. `scripts/check.sh` builds it, and the verified build checks it.
