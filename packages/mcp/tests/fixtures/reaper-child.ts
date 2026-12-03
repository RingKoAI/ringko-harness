import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createStdioTransport } from "../../src/transport.ts";

const pidFile = process.env.MCP_TREE_PID_FILE;
const readyFile = process.env.MCP_READY_FILE;
if (!pidFile || !readyFile) throw new Error("MCP_TREE_PID_FILE and MCP_READY_FILE are required");
const pidFiles = [pidFile, pidFile.replace(/\.json$/, "-2.json")];

for (const file of pidFiles) {
  createStdioTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("./tree-server.ts", import.meta.url))],
    env: { MCP_TREE_PID_FILE: file },
    diagnosticName: "reaper",
  });
}

for (let attempt = 0; attempt < 100 && !pidFiles.every(file => existsSync(file)); attempt++) {
  await new Promise(resolve => setTimeout(resolve, 20));
}
writeFileSync(readyFile, "ready");
// Exit without closing the transport; the process-exit reaper must clean up.
process.exit(0);
