// Kill safety logic, separated from the CLI so it can be tested with an
// injected killer and confirmation prompt. This module never kills
// anything by itself: the caller supplies `killer(pid)`.

export function validateKillTarget(entry, { selfPid = process.pid } = {}) {
  if (entry.pid === null || entry.pid === undefined || Number.isNaN(entry.pid)) {
    return { ok: false, reason: "owner PID is unknown (insufficient permission?)" };
  }
  if (entry.pid <= 1) {
    return { ok: false, reason: `refusing to kill PID ${entry.pid} (system process)` };
  }
  if (entry.pid === selfPid) {
    return { ok: false, reason: "refusing to kill portwho itself" };
  }
  return { ok: true };
}

// entries: listener entries for one port (may repeat a PID across
// IPv4/IPv6). Options:
//   yes     — skip confirmation
//   confirm — async (targets) => boolean; required when `yes` is false
//   killer  — async (pid) => void; throws on failure
// Returns { status, targets, killed, refused, errors } where status is
// one of: not-found | refused | confirmation-required | cancelled |
// killed | partial | error.
export async function killEntries(entries, { yes = false, confirm = null, killer, selfPid = process.pid } = {}) {
  if (typeof killer !== "function") throw new TypeError("killer function is required");
  if (!entries || entries.length === 0) {
    return { status: "not-found", targets: [], killed: [], refused: [], errors: [] };
  }

  // One target per PID; PID-less entries are kept so they can be refused
  // with a reason instead of silently dropped.
  const byPid = new Map();
  const refused = [];
  for (const e of entries) {
    const verdict = validateKillTarget(e, { selfPid });
    if (!verdict.ok) {
      if (!refused.some((r) => r.pid === e.pid && r.reason === verdict.reason)) {
        refused.push({ pid: e.pid ?? null, processName: e.processName ?? null, reason: verdict.reason });
      }
      continue;
    }
    if (!byPid.has(e.pid)) byPid.set(e.pid, e);
  }
  const targets = [...byPid.values()];

  if (targets.length === 0) {
    return { status: "refused", targets, killed: [], refused, errors: [] };
  }
  if (!yes) {
    if (typeof confirm !== "function") {
      return { status: "confirmation-required", targets, killed: [], refused, errors: [] };
    }
    if (!(await confirm(targets))) {
      return { status: "cancelled", targets, killed: [], refused, errors: [] };
    }
  }

  const killed = [];
  const errors = [];
  for (const target of targets) {
    try {
      await killer(target.pid);
      killed.push(target.pid);
    } catch (err) {
      errors.push({ pid: target.pid, message: err?.message ?? String(err) });
    }
  }
  const status = errors.length === 0 ? "killed" : killed.length > 0 ? "partial" : "error";
  return { status, targets, killed, refused, errors };
}
