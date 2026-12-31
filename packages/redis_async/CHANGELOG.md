# Changelog

What changed for a user of `rattlebell__redis_async` in each release, the newest first.

## 0.2.0

### Breaking changes

- take the types of rattlebell__tls_async 0.2.0

Calls stay as they are, but a project that names `rattlebell__tls_async` too, such as for the `ClientConfig` of
`Settings::with_tls_config`, or a package of `fundamentals` that went to 0.2.0, such as `rattlebell__sha1` or
`rattlebell__sha2`, raises it to `^0.2.0` along with this package. A project that pins the compiler
`rattle-foundation@0.1.0-preview.3` pins `rattle-foundation@0.1.0-preview.4` in its place, since bell installs this
version with the newer one alone.

## 0.1.1

### Fixes

- let a library await a pipeline, a transaction, and a subscription (#15)

## 0.1.0

### Features

- add the package rattlebell__redis_async (#10)
