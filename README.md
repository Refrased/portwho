<div align="center">

# portwho

**Who is using that port? Find out in one command — and kill it safely.**

[![CI](https://img.shields.io/github/actions/workflow/status/Refrased/portwho/ci.yml?style=flat-square&color=ff4655&label=CI)](https://github.com/Refrased/portwho/actions)
[![Node](https://img.shields.io/badge/node-%3E%3D18-ff4655?style=flat-square)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-ff4655?style=flat-square)](LICENSE)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-ff4655?style=flat-square)](package.json)

Windows · macOS · Linux — zero dependencies, just Node ≥ 18.

</div>

---

```text
Error: listen EADDRINUSE: address already in use :::3000
```

You know this error. Something is squatting on your port — a zombie dev
server from yesterday, a Docker container you forgot, that one terminal
tab. The fix is always the same ritual: `lsof -i :3000`, squint at the
output, copy a PID, `kill -9` it, hope it was the right process. On
Windows it's `netstat -ano | findstr :3000` and then Task Manager archaeology.

`portwho` is that whole ritual, minus the archaeology:

```console
$ portwho 3000
● Port 3000 is in use by 1 process:

  node (PID 7567)
    listening  TCP *:3000 (LISTEN)
    command    node server.js 3000

$ portwho kill 3000
About to kill whatever is listening on port 3000:

  node (PID 7567)
    listening  TCP *:3000 (LISTEN)
    command    node server.js 3000

Kill node (PID 7567)? [y/N] y
✓ Sent SIGTERM to node (PID 7567) on port 3000.
```

It shows you **exactly** what it's about to kill — name, PID, and full
command line — and asks before it does anything. No blind `kill -9`.

## Install

> **Status:** not on npm yet. Install from GitHub for now; `npx portwho`
> will work once it's published.

```bash
# Once the repo is public:
npm install -g github:Refrased/portwho

# Or clone and link it yourself:
git clone https://github.com/Refrased/portwho.git
cd portwho
npm link
```

Requires Node ≥ 18. No dependencies to install, ever.

## Usage

```console
$ portwho list
portwho — common dev ports

  ● 3000   React / Next.js / Node  node (PID 7567)
  ○ 3001   Node (alt)              free
  ○ 3306   MySQL                   free
  ○ 4000   Phoenix / dev server    free
  ○ 4200   Angular                 free
  ○ 4321   Astro                   free
  ○ 5000   Flask / .NET            free
  ● 5173   Vite                    node (PID 7568)
  ○ 5432   PostgreSQL              free
  ○ 6006   Storybook               free
  ○ 6379   Redis                   free
  ○ 8000   Django / Python         free
  ○ 8080   HTTP (alt) / Tomcat     free
  ○ 8888   Jupyter                 free
  ○ 9000   PHP-FPM / SonarQube     free
  ○ 11434  Ollama                  free
  ○ 27017  MongoDB                 free

2 of 17 ports in use
```

| Command | What it does |
| --- | --- |
| `portwho <port>` | Show the process listening on a port: name, PID, command line, address |
| `portwho list` / `portwho --list` | Scan 17 common dev ports and show which are taken |
| `portwho kill <port>` | Show the owner, ask for confirmation, then terminate it gracefully |
| `portwho kill <port> --yes` | Same, without the prompt (for scripts) |
| `portwho <port> --json` | Machine-readable output for any command |
| `portwho --help` / `--version` | The usual |

**Exit codes** (script-friendly): `0` found/done · `1` port not in use ·
`2` usage or runtime error. So `portwho 3000 || npm run dev` just works.

```bash
$ portwho 3000 --json
{
  "port": 3000,
  "inUse": false,
  "processes": []
}
```

## Why it's safe to kill with

- **Shows before it kills.** Name, PID, and full command line, then a
  `[y/N]` prompt. Default answer is No.
- **Graceful only.** `SIGTERM` on macOS/Linux, `taskkill` *without* `/F`
  on Windows. Your dev server gets to shut down cleanly. There is no
  force-kill path.
- **Refuses stupid targets.** PID 0/1 and portwho itself are never killed.
- **No silent script kills.** In a non-interactive terminal, `kill`
  refuses to run unless you pass `--yes` explicitly.

## How it works

No native modules, no dependencies — it runs the tools your OS already
ships and parses their output:

| Platform | Lookup | Command line | Kill |
| --- | --- | --- | --- |
| Windows | `netstat -ano` | `tasklist` + PowerShell `Get-CimInstance` (falls back to `tasklist` name) | `taskkill /PID` |
| macOS | `lsof -nP -iTCP:<port> -sTCP:LISTEN` | `ps` | `SIGTERM` |
| Linux | `lsof` (falls back to `ss -tlnp`) | `ps` | `SIGTERM` |

Colors are on in a real terminal (accent `#ff4655`, obviously) and off
when piped, when `NO_COLOR` is set, or with `--json`.

### Platform notes

- **Other users' processes:** on macOS/Linux you may see a port as in use
  with the owner hidden — re-run with `sudo` to see/kill it. On Windows,
  killing another user's (or a service's) process needs an Administrator
  terminal; portwho reports the failure instead of pretending.
- **Windows graceful kill:** `taskkill` without `/F` asks the process to
  close. Console apps sometimes ignore it — portwho tells you when that
  happens rather than escalating to a force kill behind your back.
- **TCP listeners only** for now (that's the `EADDRINUSE` case). UDP is on
  the roadmap.

## Roadmap

- [ ] Publish to npm (`npx portwho 3000`)
- [ ] `--force` escalation after a grace period, still behind confirmation
- [ ] UDP listeners (`portwho --udp 5353`)
- [ ] `portwho watch 3000` — notify when a port frees up
- [ ] Custom port list for `portwho list` via config file

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). The
parsers are pure functions with fixture tests for all three platforms,
so adding a platform quirk is usually just a new fixture.

## License

[MIT](LICENSE) © Refrased

---

<div align="center">

Built by [Refrased](https://refrased.dev) · contact@refrased.dev

**If portwho saved you from one `EADDRINUSE` spiral, a ⭐ helps other
devs find it.**

</div>
