// Argument parsing and command dispatch. `run()` returns an exit code
// and takes injectable dependencies so it can be tested without touching
// real processes.
//
// Exit codes: 0 found / done · 1 port not in use (or nothing killed) ·
//             2 usage or runtime error

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { COMMON_PORTS } from "./ports.js";
import { findListeners, killProcess } from "./platform.js";
import { killEntries } from "./kill.js";
import { shouldColor, createPalette, formatLookup, formatList, formatKillPreview } from "./format.js";

export const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;

export const HELP = `portwho — who is using that port?

Usage:
  portwho <port>            Show the process listening on <port>
  portwho list              Scan common dev ports (also: --list)
  portwho kill <port>       Kill the process on <port> (asks first)
  portwho kill <port> --yes Kill without the confirmation prompt

Options:
  --json        Machine-readable output
  --yes, -y     Skip the kill confirmation prompt
  --help, -h    Show this help
  --version     Show the version

Examples:
  portwho 3000
  portwho 5173 --json
  portwho list
  portwho kill 8080

Exit codes: 0 found/done, 1 port not in use, 2 usage/error.
Colors respect NO_COLOR and non-TTY output.`;

export class UsageError extends Error {}

function parsePort(value) {
  if (!/^\d+$/.test(value ?? "")) {
    throw new UsageError(`"${value}" is not a valid port number`);
  }
  const port = Number(value);
  if (port < 1 || port > 65535) {
    throw new UsageError(`port ${port} is out of range (1-65535)`);
  }
  return port;
}

export function parseArgs(argv) {
  const args = { command: null, port: null, json: false, yes: false };
  const positional = [];
  for (const arg of argv) {
    switch (arg) {
      case "--json":
        args.json = true;
        break;
      case "--yes":
      case "-y":
        args.yes = true;
        break;
      case "--list":
        if (args.command) throw new UsageError("--list cannot be combined with another command");
        args.command = "list";
        break;
      case "--help":
      case "-h":
        args.command = "help";
        break;
      case "--version":
      case "-v":
        args.command = "version";
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`);
        positional.push(arg);
    }
  }

  if (args.command === "help" || args.command === "version") {
    if (positional.length > 0) throw new UsageError(`unexpected argument: ${positional[0]}`);
    return args;
  }
  if (args.command === "list") {
    if (positional.length > 0) throw new UsageError("list takes no port argument");
    if (args.yes) throw new UsageError("--yes only applies to kill");
    return args;
  }
  if (positional[0] === "list") {
    if (positional.length > 1) throw new UsageError("list takes no port argument");
    if (args.yes) throw new UsageError("--yes only applies to kill");
    args.command = "list";
    return args;
  }
  if (positional[0] === "kill") {
    if (positional.length !== 2) throw new UsageError("kill needs exactly one port: portwho kill <port>");
    args.command = "kill";
    args.port = parsePort(positional[1]);
    return args;
  }
  if (positional.length === 1) {
    if (args.yes) throw new UsageError("--yes only applies to kill");
    args.command = "lookup";
    args.port = parsePort(positional[0]);
    return args;
  }
  if (positional.length === 0) throw new UsageError("give me a port, e.g. portwho 3000");
  throw new UsageError(`unexpected arguments: ${positional.join(" ")}`);
}

function publicEntry(e) {
  return {
    processName: e.processName,
    pid: e.pid,
    command: e.command,
    protocol: e.protocol,
    address: e.address,
    port: e.port,
    state: e.state,
  };
}

function defaultConfirm(stdin, stdout) {
  return async (targets) => {
    const names = targets
      .map((t) => `${t.processName ?? "unknown"} (PID ${t.pid})`)
      .join(", ");
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      const answer = await new Promise((resolve) =>
        rl.question(`Kill ${names}? [y/N] `, resolve)
      );
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  };
}

export async function run(argv, deps = {}) {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const stdin = deps.stdin ?? process.stdin;
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const isTTY = deps.isTTY ?? Boolean(stdout.isTTY && stdin.isTTY);
  const find = deps.find ?? ((opts) => findListeners({ ...opts, platform }));
  const killer = deps.killer ?? ((pid) => killProcess(pid, { platform }));
  const palette = createPalette(shouldColor({ isTTY: Boolean(stdout.isTTY ?? isTTY), env }));
  const print = (s = "") => stdout.write(`${s}\n`);
  const printJson = (obj) => print(JSON.stringify(obj, null, 2));

  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    stderr.write(`Error: ${err.message}\n\n${HELP}\n`);
    return 2;
  }

  try {
    if (args.command === "help") {
      print(HELP);
      return 0;
    }
    if (args.command === "version") {
      print(args.json ? JSON.stringify({ name: "portwho", version: VERSION }) : `portwho ${VERSION}`);
      return 0;
    }

    if (args.command === "lookup") {
      const entries = await find({ port: args.port });
      if (args.json) {
        printJson({ port: args.port, inUse: entries.length > 0, processes: entries.map(publicEntry) });
      } else {
        print(formatLookup(entries, args.port, palette));
      }
      return entries.length > 0 ? 0 : 1;
    }

    if (args.command === "list") {
      const entries = await find({ ports: COMMON_PORTS.map((p) => p.port) });
      const rows = COMMON_PORTS.map(({ port, label }) => {
        const processes = entries.filter((e) => e.port === port);
        // One row entry per PID for display; keep PID-less owners visible.
        const seen = new Set();
        const unique = processes.filter((p) => {
          const key = p.pid ?? "unknown";
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        return { port, label, inUse: processes.length > 0, processes: unique };
      });
      if (args.json) {
        printJson({
          ports: rows.map((r) => ({
            port: r.port,
            label: r.label,
            inUse: r.inUse,
            processes: r.processes.map(publicEntry),
          })),
        });
      } else {
        print(formatList(rows, palette));
      }
      return 0;
    }

    if (args.command === "kill") {
      const entries = await find({ port: args.port });
      if (entries.length === 0) {
        if (args.json) {
          printJson({ port: args.port, status: "not-found", killed: [], refused: [], errors: [] });
        } else {
          print(formatLookup(entries, args.port, palette));
        }
        return 1;
      }
      if (!args.json) {
        print(formatKillPreview(entries, args.port, palette));
        print();
      }

      let confirm = deps.confirm ?? null;
      if (!args.yes && !confirm) {
        if (!isTTY) {
          const message =
            "refusing to kill without confirmation in a non-interactive terminal — re-run with --yes if you mean it";
          if (args.json) printJson({ port: args.port, status: "confirmation-required", error: message });
          else stderr.write(`Error: ${message}\n`);
          return 2;
        }
        confirm = defaultConfirm(stdin, stdout);
      }

      const result = await killEntries(entries, { yes: args.yes, confirm, killer });
      if (args.json) {
        printJson({
          port: args.port,
          status: result.status,
          killed: result.killed,
          refused: result.refused,
          errors: result.errors,
        });
      } else {
        const signal = platform === "win32" ? "taskkill" : "SIGTERM";
        for (const pid of result.killed) {
          const target = result.targets.find((t) => t.pid === pid);
          print(`${palette.green("✓")} Sent ${signal} to ${target?.processName ?? "process"} (PID ${pid}) on port ${args.port}.`);
        }
        for (const r of result.refused) {
          print(`${palette.yellow("!")} Skipped${r.pid ? ` PID ${r.pid}` : ""}: ${r.reason}.`);
        }
        for (const e of result.errors) {
          stderr.write(`Error: ${e.message}\n`);
        }
        if (result.status === "cancelled") print("Cancelled — nothing killed.");
      }
      if (result.status === "killed") return 0;
      if (result.status === "cancelled" || result.status === "refused") return 1;
      return 2;
    }

    stderr.write(`Error: unhandled command\n\n${HELP}\n`);
    return 2;
  } catch (err) {
    if (args?.json) printJson({ error: err.message });
    else stderr.write(`Error: ${err.message}\n`);
    return 2;
  }
}
