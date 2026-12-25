// Pure parsers for platform command output. No I/O here, so every
// parser is unit-tested against captured fixture output.
//
// Entry shape: { protocol, address, port, state, pid, processName, command }
// `pid`, `processName` and `command` are null when the source cannot
// provide them (e.g. `ss` without permission to see other processes).

export function splitAddress(value) {
  const idx = value.lastIndexOf(":");
  if (idx === -1) return { address: value, port: null };
  const rawPort = value.slice(idx + 1);
  const port = /^\d+$/.test(rawPort) ? Number(rawPort) : null;
  let address = value.slice(0, idx);
  if (address.startsWith("[") && address.endsWith("]")) {
    address = address.slice(1, -1);
  }
  return { address, port };
}

function entry(fields) {
  return {
    protocol: "TCP",
    address: null,
    port: null,
    state: null,
    pid: null,
    processName: null,
    command: null,
    ...fields,
  };
}

// Windows: `netstat -ano`
//   TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       12345
//   TCP    [::]:5173              [::]:0                 LISTENING       12345
//   UDP    0.0.0.0:5353           *:*                                    6789
export function parseNetstat(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(
      /^\s*(TCP|UDP)\s+(\S+)\s+(\S+)\s+(?:([A-Z_]+)\s+)?(\d+)\s*$/
    );
    if (!m) continue;
    const { address, port } = splitAddress(m[2]);
    if (port === null) continue;
    entries.push(
      entry({
        protocol: m[1],
        address,
        port,
        state: m[4] ?? null,
        pid: Number(m[5]),
      })
    );
  }
  return entries;
}

// Windows: `tasklist /FI "PID eq 12345" /FO CSV /NH`
//   "node.exe","12345","Console","1","45,000 K"
export function parseTasklist(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)","(\d+)"/);
    if (m) rows.push({ processName: m[1], pid: Number(m[2]) });
  }
  return rows;
}

// macOS / Linux: `lsof -nP -iTCP:3000 -sTCP:LISTEN`
//   COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME
//   node    12345 dev    20u  IPv4 0x1234      0t0  TCP *:3000 (LISTEN)
//   node    12345 dev    21u  IPv6 0x5678      0t0  TCP [::1]:5173 (LISTEN)
export function parseLsof(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("COMMAND")) continue;
    const m = line.match(
      /^(\S+)\s+(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(TCP|UDP)\s+(\S+)(?:\s+\(([^)]+)\))?/
    );
    if (!m) continue;
    const { address, port } = splitAddress(m[4]);
    if (port === null) continue;
    entries.push(
      entry({
        protocol: m[3],
        address,
        port,
        state: m[5] ?? null,
        pid: Number(m[2]),
        processName: m[1],
      })
    );
  }
  return entries;
}

// Linux fallback: `ss -tlnp`
//   State  Recv-Q Send-Q Local Address:Port  Peer Address:Port Process
//   LISTEN 0      511    0.0.0.0:3000        0.0.0.0:*         users:(("node",pid=12345,fd=20))
//   LISTEN 0      4096   [::]:8080           [::]:*            users:(("python3",pid=999,fd=3))
// Without permission the Process column is empty and pid stays null.
export function parseSs(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("State")) continue;
    const m = line.match(/^(\S+)\s+\d+\s+\d+\s+(\S+)\s+(\S+)(?:\s+(.*))?$/);
    if (!m) continue;
    const { address, port } = splitAddress(m[2]);
    if (port === null) continue;
    const processes = [...(m[4] ?? "").matchAll(/"([^"]+)",pid=(\d+)/g)];
    if (processes.length === 0) {
      entries.push(entry({ address, port, state: m[1] }));
    } else {
      for (const p of processes) {
        entries.push(
          entry({
            address,
            port,
            state: m[1],
            pid: Number(p[2]),
            processName: p[1],
          })
        );
      }
    }
  }
  return entries;
}

export function dedupeEntries(entries) {
  const seen = new Set();
  return entries.filter((e) => {
    const key = [e.protocol, e.address, e.port, e.pid].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function isListener(e) {
  if (e.protocol !== "TCP") return false;
  return e.state === "LISTEN" || e.state === "LISTENING" || e.state === null;
}
