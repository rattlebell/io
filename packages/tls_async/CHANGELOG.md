# Changelog

What changed for a user of `rattlebell__tls_async` in each release, the newest first.

## 0.2.0

### Breaking changes

- take the types of rattlebell__tls 0.2.0 and rattlebell__x509 0.2.0

Calls stay as they are, but a project that names `rattlebell__tls`, `rattlebell__x509`, or another package of
`fundamentals` that went to 0.2.0, such as `rattlebell__sha2`, raises it to `^0.2.0` along with this package. A project
that pins the compiler `rattle-foundation@0.1.0-preview.3` pins `rattle-foundation@0.1.0-preview.4` in its place, since
bell installs this version with the newer one alone.

## 0.1.0

### Features

- add the package rattlebell__tls_async (#8)
