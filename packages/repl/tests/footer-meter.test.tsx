import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { render } from "./render.ts";
import { BackendClient, type SessionSnapshot } from "@ringko-ai/client";
import { Repl } from "../src/app.tsx";
import { cleanTerminalText } from "../src/editor.ts";

describe("footer meter", () => {
  it("shows context usage and the latest output rate from the backend", async () => {
    const root = mkdtempSync(join(tmpdir(), "rkh-footer-meter-"));
    const input = new PassThrough(), output = new PassThrough();
    Object.assign(input, { isTTY: true, setRawMode: () => input, ref: () => input, unref: () => input });
    Object.assign(output, { columns: 100, rows: 30, isTTY: true });
    let text = "";
    output.on("data", data => { text += data.toString(); });
    const snapshot: SessionSnapshot = {
      id: "active", instance: "fixture", revision: 1, title: "Meter", summary: null, archived: false,
      messages: [], events: [], busy: false, approvals: [], questions: [], tasks: [], todos: [], jobs: [],
      partial: null, loop: null, error: null,
      usage: { calls: 1, inputTokens: 1000, outputTokens: 120, totalTokens: 1120, cacheReadTokens: 0, cacheWriteTokens: 0, cacheHitRate: 0, cacheReportedCalls: 1, partial: false, outputTokensPerSecond: 12.4 },
    };
    const backend = new BackendClient({ fetch: async url => {
      const path = String(url);
      if (path === "/api/sessions/active/snapshot") return Response.json(snapshot);
      if (path === "/api/sessions/active/context") return Response.json({ used: 123_456, limit: 1_000_000, ratio: 0.123456 });
      return Response.json({ error: `Unexpected request ${path}` }, { status: 400 });
    } });
    backend.watch = () => ({ close: () => {} });
    const app = render(<Repl backend={backend} workspace={root} resumeSessionId="active" model={async () => ({ content: "", toolCalls: [] })} modelLabel="Remote" config={{}} />, {
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
      stderr: output as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
    });
    try {
      const deadline = Date.now() + 3_000;
      while (!cleanTerminalText(text).includes("~123K/1M 12.3% ↑ 12 t/s") && Date.now() < deadline) await Bun.sleep(50);
      expect(cleanTerminalText(text)).toContain("~123K/1M 12.3% ↑ 12 t/s");
    } finally {
      app.unmount();
      input.destroy();
      output.destroy();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
