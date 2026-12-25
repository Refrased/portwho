import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseNetstat,
  parseTasklist,
  parseLsof,
  parseSs,
  splitAddress,
  dedupeEntries,
  isListener,
} from "../lib/parsers.js";

const NETSTAT = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       12345
  TCP    [::]:3000              [::]:0                 LISTENING       12345
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       2222
  TCP    192.168.1.5:49152      93.184.216.34:443      ESTABLISHED     3333
  UDP    0.0.0.0:5353           *:*                                    4444
`;

test("parseNetstat: Windows IPv4, IPv6, established and UDP rows", () => {
  const entries = parseNetstat(NETSTAT);
  assert.equal(entries.length, 5);
  assert.deepEqual(entries[0], {
    protocol: "TCP", address: "0.0.0.0", port: 3000,
    state: "LISTENING", pid: 12345, processName: null, command: null,
  });
  assert.equal(entries[1].address, "::");
  assert.equal(entries[1].port, 3000);
  assert.equal(entries[3].state, "ESTABLISHED");
  assert.equal(entries[4].protocol, "UDP");
  assert.equal(entries[4].state, null);
  assert.equal(entries[4].pid, 4444);
});

test("parseNetstat + isListener keeps only TCP listeners", () => {
  const listeners = parseNetstat(NETSTAT).filter(isListener);
  assert.deepEqual(listeners.map((e) => e.port), [3000, 3000, 5173]);
});

test("parseTasklist: CSV rows", () => {
  const rows = parseTasklist('"node.exe","12345","Console","1","45,000 K"\r\nINFO: No tasks\r\n');
  assert.deepEqual(rows, [{ processName: "node.exe", pid: 12345 }]);
});

const LSOF = `COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME
node    12345 dev    20u  IPv4 0x1234      0t0  TCP *:3000 (LISTEN)
node    12345 dev    21u  IPv6 0x5678      0t0  TCP [::1]:5173 (LISTEN)
python3  9999 dev    3u   IPv4 0x9abc      0t0  TCP 127.0.0.1:8000 (LISTEN)
`;

test("parseLsof: macOS/Linux rows with wildcard and IPv6 addresses", () => {
  const entries = parseLsof(LSOF);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].processName, "node");
  assert.equal(entries[0].pid, 12345);
  assert.equal(entries[0].address, "*");
  assert.equal(entries[0].port, 3000);
  assert.equal(entries[0].state, "LISTEN");
  assert.equal(entries[1].address, "::1");
  assert.equal(entries[1].port, 5173);
  assert.equal(entries[2].processName, "python3");
});

test("parseLsof: empty and header-only output", () => {
  assert.deepEqual(parseLsof(""), []);
  assert.deepEqual(parseLsof("COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\n"), []);
});

const SS = `State  Recv-Q Send-Q Local Address:Port  Peer Address:Port Process
LISTEN 0      511    0.0.0.0:3000        0.0.0.0:*         users:(("node",pid=12345,fd=20))
LISTEN 0      4096   [::]:8080           [::]:*            users:(("python3",pid=999,fd=3),("python3",pid=1000,fd=3))
LISTEN 0      511    *:5432              *:*${"               "}
`;

test("parseSs: Linux rows, multi-process sockets, hidden owner", () => {
  const entries = parseSs(SS);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].processName, "node");
  assert.equal(entries[0].pid, 12345);
  assert.equal(entries[0].port, 3000);
  assert.equal(entries[1].address, "::");
  assert.deepEqual(entries.slice(1, 3).map((e) => e.pid), [999, 1000]);
  assert.equal(entries[3].port, 5432);
  assert.equal(entries[3].pid, null);
  assert.equal(entries[3].processName, null);
});

test("splitAddress handles IPv6, wildcards and non-numeric ports", () => {
  assert.deepEqual(splitAddress("[::1]:8080"), { address: "::1", port: 8080 });
  assert.deepEqual(splitAddress("*:3000"), { address: "*", port: 3000 });
  assert.deepEqual(splitAddress("*:*"), { address: "*", port: null });
});

test("dedupeEntries removes exact duplicates but keeps IPv4+IPv6", () => {
  const base = { protocol: "TCP", port: 3000, state: "LISTEN", pid: 1, processName: "node", command: null };
  const entries = [
    { ...base, address: "0.0.0.0" },
    { ...base, address: "0.0.0.0" },
    { ...base, address: "::" },
  ];
  assert.equal(dedupeEntries(entries).length, 2);
});
