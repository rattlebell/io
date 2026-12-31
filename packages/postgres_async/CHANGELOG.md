# Changelog

What changed for a user of `rattlebell__postgres_async` in each release, the newest first.

## 0.2.0

### Breaking changes

- prove what a URL gives (#30)
- take the types of rattlebell__tls_async 0.2.0

In a URL for `Config::from_url`, write a port from 1 to 65535 and each number as digits alone, since the port 0 and a
number with a plus sign, such as `?port=+5432`, are refused now. A project that names `rattlebell__tls_async` too, such
as for the roots of `RootsSource::Anchors`, or a package of `fundamentals` that went to 0.2.0, such as
`rattlebell__pbkdf2` or `rattlebell__sha2`, raises it to `^0.2.0` along with this package, and one that pins the
compiler `rattle-foundation@0.1.0-preview.3` pins `rattle-foundation@0.1.0-preview.4` in its place, since bell installs
this version with the newer one alone.

### Features

- prove the ways to connect, the channel, and the pauses (#25)

## 0.1.0

### Features

- add the package rattlebell__postgres_async (#12)
