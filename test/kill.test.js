import { test } from "node:test";
import assert from "node:assert/strict";
import { killEntries, validateKillTarget } from "../lib/kill.js";

const entry = (pid, processName = "node") => ({
  protocol: "TCP", address: "0.0.0.0", port: 3000, state: "LISTEN",
  pid, processName, command: "node server.js",
});

function spyKiller(impl) {
  const calls = [];
  const killer = async (pid) => {
    calls.push(pid);
    if (impl) return impl(pid);
  };
  return { killer, calls };
}

test("validateKillTarget refuses PID 0, PID 1, self and unknown PID", () => {
  assert.equal(validateKillTarget(entry(0), { selfPid: 999 }).ok, false);
  assert.equal(validateKillTarget(entry(1), { selfPid: 999 }).ok, false);
  assert.equal(validateKillTarget(entry(999), { selfPid: 999 }).ok, false);
  assert.equal(validateKillTarget(entry(null), { selfPid: 999 }).ok, false);
  assert.equal(validateKillTarget(entry(12345), { selfPid: 999 }).ok, true);
});

test("killEntries: no entries is not-found and kills nothing", async () => {
  const { killer, calls } = spyKiller();
  const result = await killEntries([], { yes: true, killer });
  assert.equal(result.status, "not-found");
  assert.deepEqual(calls, []);
});

test("killEntries: --yes kills each PID once despite IPv4+IPv6 duplicates", async () => {
  const { killer, calls } = spyKiller();
  const entries = [entry(12345), { ...entry(12345), address: "::" }, entry(2222, "python3")];
  const result = await killEntries(entries, { yes: true, killer, selfPid: 999 });
  assert.equal(result.status, "killed");
  assert.deepEqual(calls, [12345, 2222]);
  assert.deepEqual(result.killed, [12345, 2222]);
});

test("killEntries: declined confirmation kills nothing", async () => {
  const { killer, calls } = spyKiller();
  const result = await killEntries([entry(12345)], {
    confirm: async () => false,
    killer,
    selfPid: 999,
  });
  assert.equal(result.status, "cancelled");
  assert.deepEqual(calls, []);
});

test("killEntries: accepted confirmation receives targets then kills", async () => {
  const { killer, calls } = spyKiller();
  let seen = null;
  const result = await killEntries([entry(12345)], {
    confirm: async (targets) => {
      seen = targets;
      return true;
    },
    killer,
    selfPid: 999,
  });
  assert.equal(result.status, "killed");
  assert.equal(seen[0].pid, 12345);
  assert.deepEqual(calls, [12345]);
});

test("killEntries: without --yes or confirm it refuses to guess", async () => {
  const { killer, calls } = spyKiller();
  const result = await killEntries([entry(12345)], { killer, selfPid: 999 });
  assert.equal(result.status, "confirmation-required");
  assert.deepEqual(calls, []);
});

test("killEntries: system/self targets are refused, others still killed", async () => {
  const { killer, calls } = spyKiller();
  const result = await killEntries([entry(1, "init"), entry(999), entry(12345)], {
    yes: true,
    killer,
    selfPid: 999,
  });
  assert.equal(result.status, "killed");
  assert.deepEqual(calls, [12345]);
  assert.equal(result.refused.length, 2);
});

test("killEntries: all targets refused means refused status", async () => {
  const { killer, calls } = spyKiller();
  const result = await killEntries([entry(1, "init")], { yes: true, killer, selfPid: 999 });
  assert.equal(result.status, "refused");
  assert.deepEqual(calls, []);
});

test("killEntries: killer failure is reported, partial success kept", async () => {
  const { killer } = spyKiller((pid) => {
    if (pid === 2222) throw new Error("no permission");
  });
  const result = await killEntries([entry(12345), entry(2222)], {
    yes: true,
    killer,
    selfPid: 999,
  });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.killed, [12345]);
  assert.deepEqual(result.errors, [{ pid: 2222, message: "no permission" }]);
});
