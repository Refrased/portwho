# Contributing to portwho

Thanks for helping. portwho is deliberately small: zero dependencies,
Node ≥ 18, plain ES modules. Please keep it that way — a PR that adds a
dependency needs a very good reason.

## Getting started

```bash
git clone https://github.com/Refrased/portwho.git
cd portwho
npm test          # node:test, no install step needed
node bin/portwho.js 3000
```

## How the code is laid out

| File | What lives there |
| --- | --- |
| `bin/portwho.js` | Entry point only |
| `lib/cli.js` | Argument parsing, dispatch, exit codes |
| `lib/platform.js` | Shelling out to `netstat` / `lsof` / `ss` / `ps` / `taskkill` |
| `lib/parsers.js` | Pure parsers for that command output — no I/O |
| `lib/kill.js` | Kill safety rules (confirmation, refused PIDs) |
| `lib/format.js` | Terminal output and colors |
| `lib/ports.js` | The common-dev-ports list |

## Ground rules

- **Parsers stay pure.** New platform output format? Add a fixture to
  `test/parsers.test.js` first, then make it parse.
- **Kill safety is not negotiable.** Confirmation by default, graceful
  termination only, never PID ≤ 1 or portwho itself. Tests in
  `test/kill.test.js` use an injected killer — never kill real processes
  in tests.
- **Every change gets a test.** `npm test` must pass on Windows, macOS,
  and Linux (CI runs all three).
- **Exit codes are API:** `0` found/done, `1` not in use, `2` error.
  Don't change them casually.

## Reporting bugs

Use the issue templates. For parser bugs, paste the raw output of the
underlying command (`netstat -ano`, `lsof -nP -iTCP:<port> -sTCP:LISTEN`,
or `ss -tlnp`) plus your OS and Node version — that makes it fixable in
one round-trip.
