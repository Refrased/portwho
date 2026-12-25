import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, run, UsageError, VERSION } from "../lib/cli.js";
import { shouldColor, createPalette } from "../lib/format.js";

const entry = {
  protocol: "TCP", address: "*", port: 3000, state: "LISTEN",
  pid: 12345, processName: "node", command: "node server.js",
};

function harness(deps = {}) {
  let out = "";
  let err = "";
  const stdout = { isTTY: false, write: (s) => (out += s) };
  const stderr = { write: (s) => (err += s) };
  return {
    deps: { stdout, stderr, stdin: { isTTY: false }, isTTY: false, env: {}, ...deps },
    out: () => out,
    err: () => err,
  };
}

test("parseArgs: lookup, list, kill, flags", () => {
  assert.deepEqual(parseArgs(["3000"]), { command: "lookup", port: 3000, json: false, yes: false });
  assert.equal(parseArgs(["--list"]).command, "list");
  assert.equal(parseArgs(["list", "--json"]).json, true);
  assert.deepEqual(parseArgs(["kill", "8080", "--yes"]), {
    command: "kill", port: 8080, json: false, yes: true,
  });
  assert.equal(parseArgs(["--help"]).command, "help");
  assert.equal(parseArgs(["--version"]).command, "version");
});

test("parseArgs: rejects bad ports and unknown options", () => {
  for (const argv of [["0"], ["65536"], ["abc"], ["--nope"], ["kill"], ["kill", "x"], ["3000", "extra"], [], ["--yes", "3000"]]) {
    assert.throws(() => parseArgs(argv), UsageError, JSON.stringify(argv));
  }
});

test("run lookup: found exits 0 and names the process", async () => {
  const h = harness({ find: async () => [entry] });
  assert.equal(await run(["3000"], h.deps), 0);
  assert.match(h.out(), /node/);
  assert.match(h.out(), /PID 12345/);
  assert.match(h.out(), /node server\.js/);
});

test("run lookup: free port exits 1", async () => {
  const h = harness({ find: async () => [] });
  assert.equal(await run(["3000"], h.deps), 1);
  assert.match(h.out(), /free/);
});

test("run lookup --json: machine-readable, no color codes", async () => {
  const h = harness({ find: async () => [entry] });
  assert.equal(await run(["3000", "--json"], h.deps), 0);
  const parsed = JSON.parse(h.out());
  assert.equal(parsed.inUse, true);
  assert.equal(parsed.processes[0].pid, 12345);
  assert.ok(!h.out().includes("\x1b["));
});

test("run list: shows in-use and free dev ports, exits 0", async () => {
  const h = harness({ find: async () => [entry] });
  assert.equal(await run(["list"], h.deps), 0);
  assert.match(h.out(), /3000/);
  assert.match(h.out(), /5173/);
  assert.match(h.out(), /1 of \d+ ports in use/);
});

test("run kill: non-TTY without --yes refuses with exit 2", async () => {
  let killed = false;
  const h = harness({
    find: async () => [entry],
    killer: async () => (killed = true),
  });
  assert.equal(await run(["kill", "3000"], h.deps), 2);
  assert.equal(killed, false);
  assert.match(h.err(), /--yes/);
});

test("run kill --yes: kills and reports, exit 0", async () => {
  const calls = [];
  const h = harness({
    find: async () => [entry],
    killer: async (pid) => calls.push(pid),
    platform: "linux",
  });
  assert.equal(await run(["kill", "3000", "--yes"], h.deps), 0);
  assert.deepEqual(calls, [12345]);
  assert.match(h.out(), /SIGTERM/);
});

test("run kill: free port exits 1, usage error exits 2", async () => {
  const h = harness({ find: async () => [] });
  assert.equal(await run(["kill", "3000", "--yes"], h.deps), 1);
  const h2 = harness();
  assert.equal(await run(["banana"], h2.deps), 2);
});

test("run --version and --help exit 0", async () => {
  const h = harness();
  assert.equal(await run(["--version"], h.deps), 0);
  assert.match(h.out(), new RegExp(VERSION.replaceAll(".", "\\.")));
  const h2 = harness();
  assert.equal(await run(["--help"], h2.deps), 0);
  assert.match(h2.out(), /portwho kill/);
});

test("colors: NO_COLOR and non-TTY disable, accent is #ff4655", () => {
  assert.equal(shouldColor({ isTTY: true, env: {} }), true);
  assert.equal(shouldColor({ isTTY: true, env: { NO_COLOR: "1" } }), false);
  assert.equal(shouldColor({ isTTY: false, env: {} }), false);
  assert.equal(createPalette(false).accent("x"), "x");
  assert.match(createPalette(true).accent("x"), /38;2;255;70;85/);
});
