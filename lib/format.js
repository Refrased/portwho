// Terminal formatting. Colors are truecolor ANSI; the accent is the
// Refrased red (#ff4655). Disabled entirely when not a TTY, when
// NO_COLOR is set, or when TERM=dumb.

export function shouldColor({ isTTY = false, env = {} } = {}) {
  if (!isTTY) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.TERM === "dumb") return false;
  return true;
}

export function createPalette(enabled) {
  const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return {
    accent: wrap("38;2;255;70;85"), // #ff4655
    bold: wrap("1"),
    dim: wrap("2"),
    green: wrap("32"),
    yellow: wrap("33"),
    red: wrap("31"),
  };
}

function describe(entry, palette) {
  const name = entry.processName ?? "unknown process";
  const pid = entry.pid === null ? "PID unknown" : `PID ${entry.pid}`;
  const lines = [`  ${palette.bold(name)} ${palette.dim(`(${pid})`)}`];
  const addr = entry.address?.includes(":")
    ? `[${entry.address}]:${entry.port}`
    : `${entry.address}:${entry.port}`;
  lines.push(
    `    ${palette.dim("listening")}  ${entry.protocol} ${addr}` +
      (entry.state ? ` ${palette.dim(`(${entry.state})`)}` : "")
  );
  if (entry.command) {
    lines.push(`    ${palette.dim("command  ")}  ${entry.command}`);
  }
  if (entry.pid === null) {
    lines.push(
      `    ${palette.yellow("owner hidden — re-run with sudo (macOS/Linux) or as Administrator (Windows)")}`
    );
  }
  return lines.join("\n");
}

export function formatLookup(entries, port, palette) {
  if (entries.length === 0) {
    return `${palette.green("●")} Port ${palette.bold(port)} is free — nothing is listening.`;
  }
  const noun = entries.length === 1 ? "process" : "processes";
  const head = `${palette.accent("●")} Port ${palette.bold(port)} is in use by ${entries.length} ${noun}:`;
  return [head, "", ...entries.map((e) => describe(e, palette))].join("\n");
}

export function formatList(rows, palette) {
  const labelWidth = Math.max(...rows.map((r) => r.label.length));
  const lines = [
    `${palette.accent("portwho")} ${palette.dim("— common dev ports")}`,
    "",
  ];
  for (const row of rows) {
    const port = String(row.port).padEnd(6);
    const label = row.label.padEnd(labelWidth);
    if (!row.inUse) {
      lines.push(`  ${palette.dim("○")} ${palette.dim(port)} ${palette.dim(label)}  ${palette.dim("free")}`);
    } else {
      const owners = row.processes
        .map((p) => `${p.processName ?? "unknown"}${p.pid === null ? "" : ` (PID ${p.pid})`}`)
        .join(", ");
      lines.push(
        `  ${palette.accent("●")} ${palette.bold(port)} ${label}  ${palette.yellow(owners)}`
      );
    }
  }
  const used = rows.filter((r) => r.inUse).length;
  lines.push("", palette.dim(`${used} of ${rows.length} ports in use`));
  return lines.join("\n");
}

export function formatKillPreview(entries, port, palette) {
  const head = `${palette.yellow("About to kill")} whatever is listening on port ${palette.bold(port)}:`;
  return [head, "", ...entries.map((e) => describe(e, palette))].join("\n");
}
