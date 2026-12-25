import { test } from "node:test";
import assert from "node:assert/strict";
import { findListeners, killProcess } from "../lib/platform.js";

test("findListeners windows: netstat + tasklist + PowerShell command line", async () => {
  const exec = async (file, args) => {
    if (file === "netstat") {
      return { stdout: "  TCP    0.0.0.0:3000  0.0.0.0:0  LISTENING  12345\r\n  TCP    0.0.0.0:9999  0.0.0.0:0  LISTENING  777\r\n" };
    }
    if (file === "tasklist") return { stdout: '"node.exe","12345","Console","1","45,000 K"\r\n' };
    if (file === "powershell") return { stdout: '"C:\\Program Files\\nodejs\\node.exe" server.js\r\n' };
    throw new Error(`unexpected ${file} ${args}`);
  };
  const entries = await findListeners({ port: 3000, platform: "win32", exec });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].processName, "node.exe");
  assert.match(entries[0].command, /server\.js/);
});

test("findListeners windows: PowerShell failure falls back to tasklist name", async () => {
  const exec = async (file) => {
    if (file === "netstat") return { stdout: "  TCP    [::]:8080  [::]:0  LISTENING  555\r\n" };
    if (file === "tasklist") return { stdout: '"python.exe","555","Console","1","10,000 K"\r\n' };
    const err = new Error("powershell missing");
    err.code = "ENOENT";
    throw err;
  };
  const entries = await findListeners({ port: 8080, platform: "win32", exec });
  assert.equal(entries[0].processName, "python.exe");
  assert.equal(entries[0].command, null);
});

test("findListeners linux: lsof exit 1 with no output means free", async () => {
  const exec = async () => {
    const err = new Error("no matches");
    err.code = 1;
    err.stdout = "";
    throw err;
  };
  assert.deepEqual(await findListeners({ port: 3000, platform: "linux", exec }), []);
});

test("findListeners linux: ss fallback when lsof is missing", async () => {
  const exec = async (file) => {
    if (file === "lsof") {
      const err = new Error("not found");
      err.code = "ENOENT";
      throw err;
    }
    if (file === "ss") {
      return {
        stdout:
          "State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n" +
          'LISTEN 0 511 0.0.0.0:5173 0.0.0.0:* users:(("node",pid=4242,fd=20))\n',
      };
    }
    if (file === "ps") return { stdout: "node /srv/app/node_modules/.bin/vite\n" };
    throw new Error(`unexpected ${file}`);
  };
  const entries = await findListeners({ port: 5173, platform: "linux", exec });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].pid, 4242);
  assert.match(entries[0].command, /vite/);
});

test("killProcess windows: graceful taskkill without /F", async () => {
  const calls = [];
  const exec = async (file, args) => {
    calls.push([file, args]);
    return { stdout: "SUCCESS" };
  };
  await killProcess(12345, { platform: "win32", exec });
  assert.deepEqual(calls, [["taskkill", ["/PID", "12345"]]]);
});
