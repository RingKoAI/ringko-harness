import { afterAll, expect, it } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * POSIX signals only. Windows has no SIGINT/SIGTERM delivery to a spawned
 * process: `child.kill` terminates it instead of running the handler.
 */
const posix = it.skipIf(process.platform === "win32");
const entry = resolve(import.meta.dir, "../src/main.ts");
const temporary: string[] = [];

afterAll(() => {
  for (const path of temporary) rmSync(path, { recursive: true, force: true });
});

/** Start the real entry point on an ephemeral port and wait for its URL line. */
function launch(): { child: ChildProcess; ready: Promise<void> } {
  const home = mkdtempSync(join(tmpdir(), "ringko-signal-home-"));
  const workspace = mkdtempSync(join(tmpdir(), "ringko-signal-workspace-"));
  temporary.push(home, workspace);
  const child = spawn(process.execPath, [entry, "--workspace", workspace, "0"], {
    // A private RINGKO_HOME keeps the test out of the user's real configuration.
    env: { ...process.env, RINGKO_HOME: home, RINGKO_WEB_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ready = new Promise<void>((resolveReady, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Backend did not report its URL: ${output}`)), 20_000);
    child.stdout?.on("data", chunk => {
      output += String(chunk);
      if (output.includes("RingKo WebUI")) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    child.stderr?.on("data", chunk => { output += String(chunk); });
    child.once("error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return { child, ready };
}

/** Resolve when the child has fully exited. */
function exited(child: ChildProcess): Promise<number | null> {
  return new Promise(resolveExit => child.once("exit", code => resolveExit(code)));
}

posix("exits 130 on SIGINT after a clean shutdown", async () => {
  const { child, ready } = launch();
  try {
    await ready;
    child.kill("SIGINT");
    expect(await exited(child)).toBe(130);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}, 25_000);

posix("exits 0 on SIGTERM after a clean shutdown", async () => {
  const { child, ready } = launch();
  try {
    await ready;
    // Signal the pid directly: Bun's ChildProcess.kill has been observed to
    // terminate the child without running its SIGTERM handler, while a signal
    // from the system (systemd, Docker, a supervisor) reaches the handler.
    process.kill(child.pid!, "SIGTERM");
    expect(await exited(child)).toBe(0);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}, 25_000);
