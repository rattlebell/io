# @rattlebell/secure_random

Random bytes of the Linux kernel, from `getrandom`, for secrets: keys, tokens, nonces, and passwords. It fills a slice,
makes an array, draws an integer from a range without bias, and makes a token in base64url or hex whose strength the
caller names. A failure of the kernel is an `Err`, never a panic: there is no weaker source to fall back to and no seed.

**Take this package for anything an attacker may not guess.** Take [`@rattlebell/rand`][rand] for work that needs no
secrecy, such as a simulation, a test, or a game: it gives the same numbers again for the same seed, needs no system
call, and is predictable by design, so it is never fit for a secret. This one gives no number twice on purpose, so a run
with it cannot be repeated.

## Example

```rust
use rattlebell__secure_random::{array, base64url_token, draw, TokenError, Uniform};

fn session() -> Result<(String, [u8; 32], u64), TokenError> {
    let token = base64url_token(128)?;
    let key: [u8; 32] = array()?;
    let six_digits = Uniform::new(0, 1_000_000).unwrap();
    let code = draw(&six_digits)?;
    Ok((token, key, code))
}
```

## API

These ask the kernel, so they are `#[unconfined]`:

- `fill(bytes: &mut [u8]) -> Result<(), SourceError>`: fills the slice. An interrupted call and one that wrote a part go
  on until all is filled. After an `Err`, do not use the bytes.
- `array<const N: usize>() -> Result<[u8; N], SourceError>`: `N` bytes, such as a key.
- `draw(range: &Uniform) -> Result<u64, SourceError>`: a value of the range, each as likely.
- `base64url_token(bits: u16) -> Result<String, TokenError>`: a token of at least `bits` random bits, rounded up to
  whole bytes, in base64url without padding.
- `hex_token(bits: u16) -> Result<String, TokenError>`: the same in lower-case hexadecimal digits.

These do no IO:

- `Uniform`, a range of `u64` with at least one value, with the lawful `Eq`, `Ord`, and `Hash`:
  - `Uniform::new(start: u64, end: u64) -> Result<Uniform, RangeError>`: the half-open `start..end`.
  - `Uniform::new_inclusive(low: u64, high: u64) -> Result<Uniform, RangeError>`: the closed `low..=high`.
  - `pick(&self, word: u64) -> Option<u64>`: the value a random word stands for; `None` for a word that would favour
    some values, in whose place `draw` takes another.
- `bytes_written(answer: isize) -> Result<usize, SourceError>`: what an answer of `getrandom` means, which `fill` rests
  on.

The errors, with `Display` and the lawful `Eq`, `Ord`, and `Hash`:

- `SourceError`: `Failed { code }`, the error number of Linux, and `NothingWritten`, an answer Linux never gives.
- `RangeError`: `Empty { start, end }` and `Reversed { low, high }`. It is the type of `@rattlebell/rand`, the one thing
  this package takes from there: no number comes from its generator.
- `TokenError`: `NoStrength`, for 0 bits, and `Source(SourceError)`.

## What is proven

`bell check` proves these claims, which the contracts in `src/` state in the words of `specs/`:

- `bytes_written` is total: it never panics and always ends. A positive answer gives `Ok` of that count, and -4
  (`EINTR`) gives `Ok(0)`. An answer of 0 gives `NothingWritten`. Any other negative answer gives `Failed` with the
  number behind its sign, or with the largest `i32` where that number is larger, which no error number of Linux is.
  Every other function is partial, so a `#[total]` caller cannot call it.
- After an `Ok` of `fill` or `array`, the kernel wrote every byte: calls of `getrandom`, each for all that was left,
  gave them one behind the other.
- `fill` and `array` never panic. Where one gives an `Err`, it is `NothingWritten`, or `Failed` with an error number
  from 1 to 4095 other than 4 (`EINTR`).

What is said of `fill` and `array` rests on what `std` states of the system call: Linux answers with an error number
from 1 to 4095, or with a count no larger than the slice, and has then written that many bytes at its start.

Not proven:

- That `fill` and `array` end. They ask again for as long as each call is interrupted.
- What `fill` leaves in the slice after an `Err`, which holds no secret.
- That the bytes are random. No contract can state that, so it stays the word of the kernel.
- Anything of `draw`, `base64url_token`, `hex_token`, and `Uniform`, which state no contract yet.

## How strong a token has to be

128 bits is enough for a token an attacker guesses at over the network, such as a session or the link of a password
reset. A token that is stored where an attacker may take it away and search in peace, such as a key, deserves 256.
Whatever the strength, compare a received secret in a way that takes the same time for every wrong one, such as by the
`verify` of [`@rattlebell/hmac`][hmac].

## Limits

- Linux alone, by its system call `getrandom`. A sandbox that forbids the call gives `SourceError::Failed` with the
  number it answers, such as 38 (`ENOSYS`) or 1 (`EPERM`).
- Early in the boot of a machine a call waits until the kernel has seeded its source. After that none waits.
- Each call of a function is at least one system call: fill one slice in place of many small ones where speed counts.
- A `draw` takes another word for a rejected one. It rejects less than half of them for any range, and next to none for
  a small one.
- No secret is erased from memory: not the bytes of a token before they become text, and not what a function gives back.

## License

Apache License 2.0, see [LICENSE](LICENSE).

[rand]: https://rattlebell.com/packages/rattlebell__rand
[hmac]: https://rattlebell.com/packages/rattlebell__hmac
