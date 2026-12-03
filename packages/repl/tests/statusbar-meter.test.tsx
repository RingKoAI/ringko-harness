import { describe, expect, it } from "bun:test";
import { PassThrough } from "node:stream";
import { render } from "./render.ts";
import { StatusBar } from "../src/components/StatusBar.tsx";
import { cleanTerminalText } from "../src/editor.ts";

const STATS = "~123K/1M 12.3% ↑ 12 t/s";

function terminal(columns: number) {
  const input = new PassThrough();
  const output = new PassThrough();
  Object.assign(input, { isTTY: true, setRawMode: () => input, ref: () => input, unref: () => input });
  Object.assign(output, { columns, rows: 24, isTTY: true });
  let rendered = "";
  output.on("data", chunk => { rendered += chunk.toString(); });
  return { input, output, read: () => cleanTerminalText(rendered) };
}

describe("status bar usage meter", () => {
  it("renders context and output speed on the footer", async () => {
    const io = terminal(80);
    const app = render(<StatusBar modelLabel="model" workspace="C:\\work" stats={STATS} columns={80} />, {
      stdin: io.input as unknown as NodeJS.ReadStream,
      stdout: io.output as unknown as NodeJS.WriteStream,
      stderr: io.output as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
    });
    try {
      await Bun.sleep(50);
      expect(io.read()).toContain(STATS);
    } finally {
      app.unmount();
      io.input.destroy();
      io.output.destroy();
    }
  });

  it("keeps the stats visible on a compact single line", async () => {
    const io = terminal(90);
    const app = render(<StatusBar modelLabel="m" workspace="C:\\work" stats={STATS} columns={90} compact />, {
      stdin: io.input as unknown as NodeJS.ReadStream,
      stdout: io.output as unknown as NodeJS.WriteStream,
      stderr: io.output as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
    });
    try {
      await Bun.sleep(50);
      expect(io.read()).toContain(STATS);
    } finally {
      app.unmount();
      io.input.destroy();
      io.output.destroy();
    }
  });
});
