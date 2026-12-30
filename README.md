# io

The first-party packages of [rattlebell.com](https://rattlebell.com) for the language Rattle that talk to the operating
system or the network. [`fundamentals`](https://github.com/rattlebell/fundamentals) holds their siblings that do no IO.
Each folder of `packages/` is one package, published under the scope `rattlebell` as `@rattlebell/<folder>`; its crate
name is `rattlebell__<folder>`.

## State

- **Contracts and proofs come package by package.** A package that has them holds the folder `specs/`, and its README
  says what is proven and what is not. The functions of any other package state no contract, so no theorem covers what
  they return, also where `bell check`, the verified build of bell, accepts the package. Its README says what that means
  for a caller.
- **Versions start at 0.1.0.** Under 0.x a minor version may break the API.

## Using a version early

bell holds a new version back twice. Your project waives each hold in its root manifest, the `rattlebell.json` you
run `bell install` in.

**Until it is 72 hours old.** To take these packages at once, add this line:

```json
"minimumReleaseAgeExclude": ["rattlebell__*"]
```

A package that builds on `beasync` needs the name `beasync` in that list too while the version it pins is as young.

**Until the platform accepted it.** rattlebell.com proves each published version itself, with the compiler releases of
the Rattle Foundation. bell installs a version only once the platform accepted it with the release your project pins
under `rattle`, or with the newest one where it pins none. To take a version the platform has not answered for yet, add
the package with `--unsafe`, which lists it in `unsafeDependencies`:

```sh
bell add @rattlebell/<name> --unsafe
```

A package it requires that the platform has not accepted needs an entry of its own; the error of the install names the
command. [Platform checks](https://rattlebell.com/docs/platform-checks) says what the platform checks and what an
install takes.

Inside this repository every package reaches the build by path, which names no version of the registry, so neither
hold applies to it here. What a package takes from the registry is held, which rule 9 of
[CONTRIBUTING.md](CONTRIBUTING.md) answers.

## Layout

| Path                              | What it holds                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| `packages/<name>`                 | a package: manifest, `LICENSE`, `README.md`, `CHANGELOG.md`, `src/`, `proofs/`            |
| `packages/<name>/specs`           | what the contracts of the package say, in a package that states any                       |
| `packages/<name>/lemmas`          | laws of its specs, of which `Laws.antt` is for the proofs of other packages               |
| `packages/<name>/proofs`          | the default tactic of the verified build in `Lib.antt`, and the proofs of its contracts   |
| `tests/<name>`                    | the private test program of one package                                                   |
| `tests/src/<name>.rt`             | the checks of a package without one, in `io_tests`, the program they share                |
| `tests/kit`                       | what the test programs share                                                              |
| `tests/callers`                   | a library that awaits the calls of the packages, and its program for the verified build   |
| `examples/<name>`                 | a private program that shows a package at work                                            |
| `scripts/check.sh`                | the check that builds and tests, the same on a machine and in CI                          |
| `scripts/with-tls-peer.sh`        | runs the test program beside a TLS server of `openssl`, which `scripts/check.sh` does     |
| `scripts/with-redis-peers.sh`     | runs it beside servers of Redis and Valkey in containers, which `scripts/check.sh` does   |
| `scripts/with-postgres-peers.sh`  | runs it beside servers of PostgreSQL in containers, which `scripts/check.sh` does         |
| `scripts/with-mysql-servers.sh`   | runs it beside servers of MySQL and MariaDB, whose containers it starts, a step of CI     |
| `scripts/check-autobahn.sh`       | holds `websocket_async` against the Autobahn test suite, the same on a machine and in CI  |
| `scripts/check-verified-build.sh` | the verified build of every package and every program, the same on a machine and in CI    |
| `scripts/check-verdicts.mjs`      | the test that the verified build refuses what is not proven, a step of CI                 |
| `scripts/common.sh`, `peer.sh`    | what the scripts beside them share                                                        |
| `scripts/test-repository.mjs`     | what the tests of the scripts share                                                       |
| `scripts/release`                 | the changelog and the title check of a pull request, with their tests                     |
| `package.json`                    | pins the bell that builds, tests, proves, and publishes, on every machine and in CI       |
| `.tool-versions`                  | pins Node.js and pnpm                                                                     |

`tests/rattlebell.json` pins the compiler of the whole repository under `rattle`, a release of the Rattle Foundation
such as `rattle-foundation@0.1.0-preview.3`, and `tests/rattlebell.lock` its integrity. To renew the pin, run
`bell toolchain install <release>` and then `bell install` in `tests/`, and the same in each other test program and each
example. The install moves each package of the registry to a version that is proved with the new release.

## Checking it on your machine

You need Node.js and pnpm in the versions of `.tool-versions`. On x86-64 Linux, whose processor needs AVX2, the compiler
and the test programs run on the machine itself, the compiler in Docker where `python3` is missing or older than 3.11.
On another machine, such as a Mac, both run in Docker. bell fetches the compiler that the lock names with the first
build.

```sh
pnpm install --frozen-lockfile
pnpm run check
```

`pnpm-lock.yaml` holds the integrity of bell.

`pnpm run check` is `scripts/check.sh`, whose header says what it holds. bell runs no `#[test]` functions, so the tests
are programs: the first failed assertion ends one. They open sockets on the loopback interface alone.

On x86-64 Linux the tests also talk to the TLS server of the `openssl` on your machine, 1.1.1 or newer, which
`scripts/with-tls-peer.sh` starts and ends. Where there is none, and in the container, they say that they left that
server out.

They also talk to servers of Redis, Valkey, and PostgreSQL, which CI brings as containers and a machine only where you
start them and name them. The names are yours to pick. The check writes keys that begin with `redis_async`, and leaves
nothing in the databases of PostgreSQL:

```sh
docker run --detach --name io-redis --publish 127.0.0.1::6379 --publish 127.0.0.1::6380 redis:8
docker run --detach --name io-valkey --publish 127.0.0.1::6379 --publish 127.0.0.1::6380 valkey/valkey:9
docker run --detach --name io-postgres --publish 127.0.0.1::5432 --env POSTGRES_PASSWORD=secret postgres:19
docker run --detach --name io-postgres-tls --publish 127.0.0.1::5432 --env POSTGRES_PASSWORD=secret postgres:19
REDIS_PEER_CONTAINERS="io-redis io-valkey" POSTGRES_PEER_CONTAINERS=io-postgres \
  POSTGRES_TLS_PEER_CONTAINERS=io-postgres-tls pnpm run check
```

The tests of `mysql_async` talk to servers of MySQL and MariaDB in a step of its own, once the check has built them on
x86-64 Linux. The script starts the servers in containers and ends them:

```sh
scripts/with-mysql-servers.sh tests/mysql_async/.rattlebell/build/mysql_async_tests
```

Both sides of `websocket_async` are held against the Autobahn test suite, which plays the cases of RFC 6455. That needs
Docker on x86-64 Linux, and takes about a minute behind the pull of the image, about 390 MB:

```sh
scripts/check-autobahn.sh
```

Run it behind the check and not beside it, since both build `io_tests`: while one `bell build` of a program runs, a
second one ends with `project-busy`.

The verified build is another check:

```sh
scripts/check-verified-build.sh
```

The header of the script says what it runs. It needs what a build needs, and the proof kit of the compiler, which bell
fetches with the first proof: the two take 3.3 GB of disk, once for all programs. A machine with 16 GB of memory has
enough for each proof. Where GNU time is installed, the script prints the seconds and the memory each one took, as in
the log of CI.

That it refuses an open goal and an axiom has a test, which needs the proof kit too, and so is no part of
`pnpm run check`:

```sh
node --test scripts/check-verdicts.mjs
```

## Releasing a package

1. On a branch from a freshly fetched `origin/main`, set the version of the release in
   `packages/<name>/rattlebell.json` and run `node scripts/write-changelog.mjs <name>`. It writes the section of that
   version into `packages/<name>/CHANGELOG.md` (see "The title of a pull request" in CONTRIBUTING.md). A new package
   already holds both: its version `0.1.0`, and the section of it with the one line
   `- add the package rattlebell__<name>`, which came with the pull request that added it. Run the script all the same
   before its first release: where another pull request of the package merged since, it prints the line to put in the
   place of that one.
2. Merge the branch to `main` through a pull request titled `release(<name>): <version>`. A first release that changed
   nothing needs none.
3. Wait for the run of CI on `main` for that merge to pass. Then tag the merge with `<name>-v<version>`, such as
   `http_async-v0.1.0`, and push the tag.
4. `.github/workflows/publish.yml` takes the verdict of that run. For a tag on a commit whose run on `main` has not
   passed, or is still at work, it runs the whole check of CI itself. Then, in the environment `release`, it checks the
   tag with `scripts/check-tag.sh`, which refuses a version without its section in the changelog, and runs
   `bell publish` in the package folder. No token is stored: bell publishes through the trusted publisher of the
   package.

A package publishes after the packages it depends on, since a publish refuses a dependency with no published version in
its range. Push one release tag at a time and wait for its run to end: of the runs that wait behind a running publish,
GitHub keeps only the newest and cancels the others.

## What the owner sets up

None of this is set up yet, so a release tag would fail at the publish.

- On rattlebell.com, once per package: a trusted publisher of the package that names the repository `rattlebell/io`, the
  workflow `publish.yml`, and the environment `release`.
- On GitHub, once for the repository: the environment `release`, guarded by a required reviewer.

## License

Apache License 2.0, see [LICENSE](LICENSE). Each package carries its own copy.
