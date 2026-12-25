// Platform layer: shells out to the OS tools that already know who owns
// a socket, then parses their output with the pure parsers in parsers.js.
//
//   Windows       netstat -ano  +  tasklist / PowerShell Get-CimInstance
//   macOS/Linux   lsof -nP -iTCP:<port> -sTCP:LISTEN  +  ps for command
//   Linux         ss -tlnp as fallback when lsof is unavailable
//
// Zero dependencies: only node:child_process.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  parseNetstat,
  parseTasklist,
  parseLsof,
  parseSs,
  dedupeEntries,
  isListener,
} from "./parsers.js";

const execFileAsync = promisify(execFile);

async function defaultExec(file, args) {
  const { stdout } = await execFileAsync(file, args, {
    timeout: 8000,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return { stdout };
}

// Normalize injected/real exec results: resolves to { stdout, code, error }
// instead of throwing, because tools like lsof exit 1 for "no matches".
async function run(exec, file, args) {
  try {
    const { stdout } = await exec(file, args);
    return { stdout: stdout ?? "", code: 0, error: null };
  } catch (err) {
    return { stdout: err?.stdout ?? "", code: err?.code ?? 1, error: err };
  }
}

function deriveName(command) {
  if (!command) return null;
  const first = command.trim().match(/^"([^"]+)"|^(\S+)/);
  const token = first?.[1] ?? first?.[2];
  if (!token) return null;
  // Strip login-shell "-" prefix and "postgres:"-style trailing colon.
  return token.split(/[\\/]/).pop().replace(/^-/, "").replace(/:$/, "") || null;
}

function wanted(entry, port, ports) {
  if (!isListener(entry)) return false;
  if (port !== null && port !== undefined) return entry.port === port;
  if (ports) return ports.includes(entry.port);
  return true;
}

async function enrichWindows(entries, exec) {
  const pids = [...new Set(entries.map((e) => e.pid).filter((p) => p !== null))];
  const info = new Map();
  await Promise.all(
    pids.map(async (pid) => {
      const [tasklist, ps] = await Promise.all([
        run(exec, "tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]),
        run(exec, "powershell", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object -ExpandProperty CommandLine`,
        ]),
      ]);
      const command = ps.code === 0 && ps.stdout.trim() ? ps.stdout.trim() : null;
      const processName =
        parseTasklist(tasklist.stdout)[0]?.processName ?? deriveName(command);
      info.set(pid, { processName, command });
    })
  );
  for (const e of entries) {
    const found = info.get(e.pid);
    if (found) {
      e.processName = found.processName;
      e.command = found.command;
    }
  }
  return entries;
}

async function enrichUnix(entries, exec) {
  const pids = [...new Set(entries.map((e) => e.pid).filter((p) => p !== null))];
  const commands = new Map();
  await Promise.all(
    pids.map(async (pid) => {
      const res = await run(exec, "ps", ["-p", String(pid), "-o", "command="]);
      commands.set(pid, res.code === 0 && res.stdout.trim() ? res.stdout.trim() : null);
    })
  );
  for (const e of entries) {
    e.command = commands.get(e.pid) ?? null;
    // Prefer the executable basename from the command line: lsof/ss
    // truncate names ("MainThrea") and report thread names, while the
    // command line reliably starts with the real binary ("node").
    e.processName = deriveName(e.command) ?? e.processName;
  }
  return entries;
}

// Find TCP listeners. Pass `port` for one port, `ports` for a set, or
// neither for every listener. `exec` and `platform` are injectable for tests.
export async function findListeners({
  port = null,
  ports = null,
  platform = process.platform,
  exec = defaultExec,
} = {}) {
  if (platform === "win32") {
    const res = await run(exec, "netstat", ["-ano", "-p", "TCP"]);
    if (res.code !== 0 && !res.stdout) {
      throw new Error("netstat failed — is it available on this system?");
    }
    const entries = dedupeEntries(
      parseNetstat(res.stdout).filter((e) => wanted(e, port, ports))
    );
    return enrichWindows(entries, exec);
  }

  // macOS / Linux: lsof first.
  const lsofArgs =
    port !== null
      ? ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"]
      : ["-nP", "-iTCP", "-sTCP:LISTEN"];
  const lsof = await run(exec, "lsof", lsofArgs);
  // lsof exits 1 with no output when nothing matches: that is "free",
  // not an error. A missing binary reports code "ENOENT" instead.
  if (lsof.code === 0 || (lsof.code === 1 && lsof.stdout.trim() !== "")) {
    const entries = dedupeEntries(
      parseLsof(lsof.stdout).filter((e) => wanted(e, port, ports))
    );
    return enrichUnix(entries, exec);
  }
  if (lsof.code === 1) return [];

  // Linux fallback: ss.
  if (platform === "linux") {
    const ss = await run(exec, "ss", ["-tlnp"]);
    if (ss.code === 0) {
      const entries = dedupeEntries(
        parseSs(ss.stdout).filter((e) => wanted(e, port, ports))
      );
      return enrichUnix(entries, exec);
    }
  }
  throw new Error(
    platform === "darwin"
      ? "lsof failed — it ships with macOS, so something is unusual; check your PATH."
      : "neither lsof nor ss is available — install one (e.g. `sudo apt install lsof iproute2`)."
  );
}

// Graceful termination only: SIGTERM on macOS/Linux, `taskkill` without
// /F on Windows. No force-kill path exists in this tool (yet).
export async function killProcess(pid, { platform = process.platform, exec = defaultExec } = {}) {
  if (platform === "win32") {
    const res = await run(exec, "taskkill", ["/PID", String(pid)]);
    if (res.code !== 0) {
      const detail = (res.error?.stderr || res.stdout || "").trim();
      throw new Error(
        `taskkill failed for PID ${pid}${detail ? `: ${detail}` : ""} ` +
          "(the process may need Administrator rights, or may ignore graceful close)"
      );
    }
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch (err) {
    if (err.code === "ESRCH") throw new Error(`PID ${pid} is already gone`);
    if (err.code === "EPERM") {
      throw new Error(`no permission to kill PID ${pid} — try sudo`);
    }
    throw err;
  }
}
