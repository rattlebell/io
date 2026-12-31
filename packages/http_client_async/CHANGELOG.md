# Changelog

What changed for a user of `rattlebell__http_client_async` in each release, the newest first.

## 0.2.0

### Breaking changes

- take the types of rattlebell__tls_async 0.2.0

Calls stay as they are, but a project that names `rattlebell__tls_async` too, such as for the roots of `Trust::Only`, or
a package of `fundamentals` that went to 0.2.0, such as `rattlebell__cookie`, `rattlebell__hmac`, or `rattlebell__sha2`,
raises it to `^0.2.0` along with this package. A project that pins the compiler `rattle-foundation@0.1.0-preview.3` pins
`rattle-foundation@0.1.0-preview.4` in its place, since bell installs this version with the newer one alone.

### Features

- prove what the cookie jar keeps and sends (#32)
- prove which cookies a host may set (#28)
- prove the guard on addresses, the retries, and the redirects (#24)

## 0.1.0

### Features

- add the package rattlebell__http_client_async (#9)
