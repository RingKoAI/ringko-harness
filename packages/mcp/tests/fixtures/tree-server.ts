export {};

// Minimal stdio MCP server that deliberately leaves a child process behind on
// stdin EOF, so transport shutdown has to terminate the whole process tree.
const decoder = new TextDecoder();
const pidFile = process.env.MCP_TREE_PID_FILE;
if (!pidFile) throw new Error("MCP_TREE_PID_FILE is required");

const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
  stdin: "ignore",
  stdout: "ignore",
  stderr: "ignore",
});
await Bun.write(pidFile, JSON.stringify({ server: process.pid, child: child.pid }));

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function main(): Promise<void> {
  let buffer = "";
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
      if (line.length === 0) continue;
      const message = JSON.parse(line) as { id?: string | number; method?: string };
      if (message.id === undefined) continue;
      if (message.method === "initialize") {
        send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tree", version: "1" } } });
      } else if (message.method === "tools/list") {
        send({ jsonrpc: "2.0", id: message.id, result: { tools: [] } });
      } else {
        send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "method not found" } });
      }
    }
  }
  // Ignore EOF: the transport must escalate after its stdin grace period.
  setInterval(() => {}, 1_000);
}

void main();
