import { describe, expect, it } from "bun:test";
import { fileURLToPath } from "node:url";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStdioTransport } from "../src/transport.ts";

const treeFixture = fileURLToPath(new URL("./fixtures/tree-server.ts", import.meta.url));
const reaperFixture = fileURLToPath(new URL("./fixtures/reaper-child.ts", import.meta.url));

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitDead(pid: number, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return !alive(pid);
}

describe("mcp stdio shutdown", () => {
  it("terminates the whole stdio process tree on close", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ringko-mcp-tree-"));
    const pidFile = join(directory, "pids.json");
    const transport = createStdioTransport({
      command: process.execPath,
      args: [treeFixture],
      env: { MCP_TREE_PID_FILE: pidFile },
      diagnosticName: "tree",
    });
    let pids: { server: number; child: number } | undefined;
    try {
      for (let attempt = 0; attempt < 100 && pids === undefined; attempt++) {
        try { pids = JSON.parse(readFileSync(pidFile, "utf8")) as { server: number; child: number }; }
        catch { await new Promise(resolve => setTimeout(resolve, 20)); }
      }
      expect(pids).toBeDefined();
      expect(alive(pids!.server)).toBe(true);
      expect(alive(pids!.child)).toBe(true);

      await transport.close();

      expect(await waitDead(pids!.server)).toBe(true);
      expect(await waitDead(pids!.child)).toBe(true);
    } finally {
      await transport.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reaps the stdio process tree when the host exits without closing", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ringko-mcp-reaper-"));
    const pidFile = join(directory, "pids.json");
    const readyFile = join(directory, "ready");
    const child = Bun.spawn([process.execPath, reaperFixture], {
      env: { ...process.env, MCP_TREE_PID_FILE: pidFile, MCP_READY_FILE: readyFile },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      for (let attempt = 0; attempt < 200 && !existsSync(readyFile); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(existsSync(readyFile)).toBe(true);
      expect(await child.exited).toBe(0);
      const pidFiles = [pidFile, pidFile.replace(/\.json$/, "-2.json")];
      for (const file of pidFiles) {
        const pids = JSON.parse(readFileSync(file, "utf8")) as { server: number; child: number };
        expect(await waitDead(pids.server)).toBe(true);
        expect(await waitDead(pids.child)).toBe(true);
      }
    } finally {
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
