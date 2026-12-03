// MCP transports: stdio, legacy HTTP+SSE, and Streamable HTTP.
import { spawnSync } from "node:child_process";
import { writeDiagnostic } from "@ringko-ai/config";
const MAX_RPC_RESPONSE_BYTES = 1024 * 1024;
const HTTP_TIMEOUT_MS = 30_000;
/** Time a stdio server gets to exit on its own after stdin closes. */
const STDIO_STDIN_GRACE_MS = 300;
/** Time a POSIX stdio server gets to exit after SIGTERM. */
const STDIO_TERM_GRACE_MS = 1_000;
/** Time to wait after forcing a stdio process tree down. */
const STDIO_KILL_WAIT_MS = 1_000;
const WINDOWS_TREE_KILL_TIMEOUT_MS = 5_000;
const IS_WINDOWS = process.platform === "win32";

async function boundedResponse(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  let complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) { complete = true; break; }
      size += value.byteLength;
      if (size > MAX_RPC_RESPONSE_BYTES) throw new Error("MCP response exceeds 1 MiB.");
      chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks, size));
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: string | number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface Transport {
  send(message: JsonRpcMessage): Promise<void>;
  onMessage(handler: (message: JsonRpcMessage) => void): void;
  onClose?(handler: (error: Error) => void): void;
  close(): Promise<void>;
}

/** A minimal SSE reader: parses `event:`/`data:` frames from a byte stream. */
async function readSse(
  body: ReadableStream<Uint8Array>,
  onFrame: (event: string, data: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data = "";
  let complete = false;
  const flush = (): void => {
    if (data.length > 0 || event.length > 0) onFrame(event, data);
    event = "";
    data = "";
  };
  try {
    for (;;) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) { complete = true; break; }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_RPC_RESPONSE_BYTES) throw new Error("MCP event exceeds 1 MiB.");
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        if (line.length === 0) flush();
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += (data.length > 0 ? "\n" : "") + line.slice(5).trim();
        if (data.length > MAX_RPC_RESPONSE_BYTES) throw new Error("MCP event exceeds 1 MiB.");
        index = buffer.indexOf("\n");
      }
    }
    flush();
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** stdio transport: newline-delimited JSON-RPC over a child process. */
export type ProcessWrapper = (executable: string, args: readonly string[], cwd: string, environment?: Record<string, string>) => { executable: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv };

/** Live stdio roots that an abrupt process exit must take down with it. */
const activeStdioPids = new Set<number>();
let stdioReaperInstalled = false;

function sleep(ms: number): Promise<void> {
  // Bun.sleep avoids the node timer path; the test/host event loop keeps it
  // reliable even while a stdio child holds its pipes open.
  return Bun.sleep(ms);
}

/** Whether a process is still addressable. */
function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Signal a stdio process group, falling back to the child itself. */
function signalStdio(pid: number, signal: NodeJS.Signals): void {
  if (!IS_WINDOWS) {
    try { process.kill(-pid, signal); return; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") writeDiagnostic("mcp.stop", `Could not signal MCP process group: ${String(error)}`);
    }
  }
  try { process.kill(pid, signal); } catch { /* already gone */ }
}

/**
 * Forcefully terminate one or more Windows process trees.
 *
 * `taskkill /T` can stall for ~10 s in a Bun host after an earlier child has
 * exited, so enumerate the descendants with CIM and stop them directly.
 * @returns whether the PowerShell pass finished.
 */
function killWindowsTrees(pids: readonly number[]): boolean {
  const roots = [...new Set(pids.filter(pid => Number.isInteger(pid) && pid > 0))];
  if (!IS_WINDOWS || roots.length === 0) return false;
  const script = [
    `$roots=@(${roots.join(",")});`,
    "$all=Get-CimInstance Win32_Process;",
    "$ids=@($roots); $more=$true;",
    "while($more){$more=$false; foreach($p in $all){",
    "if(($ids -contains [int]$p.ParentProcessId) -and -not ($ids -contains [int]$p.ProcessId)){",
    "$ids += [int]$p.ProcessId; $more=$true }}};",
    "Stop-Process -Id $ids -Force -ErrorAction SilentlyContinue",
  ].join(" ");
  try {
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      stdio: "pipe",
      windowsHide: true,
      timeout: WINDOWS_TREE_KILL_TIMEOUT_MS,
    });
    if (result.status === 0) return true;
    writeDiagnostic("mcp.stop", `PowerShell tree kill exited ${String(result.status)}; falling back to taskkill.`);
  } catch (error) {
    writeDiagnostic("mcp.stop", `PowerShell tree kill failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  for (const pid of roots) {
    try {
      // Last resort: slower, but still covers the tree when PowerShell is absent.
      spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
        timeout: WINDOWS_TREE_KILL_TIMEOUT_MS,
      });
    } catch { /* best effort */ }
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
  return false;
}

function killWindowsTree(pid: number): boolean {
  return killWindowsTrees([pid]);
}

function reapStdioProcesses(): void {
  const pids = [...activeStdioPids];
  activeStdioPids.clear();
  if (IS_WINDOWS) killWindowsTrees(pids);
  else for (const pid of pids) signalStdio(pid, "SIGKILL");
}

function trackStdioProcess(pid: number): void {
  activeStdioPids.add(pid);
  if (stdioReaperInstalled) return;
  stdioReaperInstalled = true;
  // `exit` only allows synchronous work; the tree kill prevents npx/node
  // grandchildren from surviving a normal backend exit or timeout.
  process.once("exit", reapStdioProcesses);
}

function untrackStdioProcess(pid: number): void {
  activeStdioPids.delete(pid);
}

/** Wait for a child to exit, returning false when the grace period elapses. */
async function waitForExit(exited: Promise<number>, ms: number): Promise<boolean> {
  return Promise.race([
    exited.then(() => true, () => true),
    sleep(ms).then(() => false),
  ]);
}

export function createStdioTransport(options: {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  diagnosticName?: string;
  wrap?: ProcessWrapper;
}): Transport {
  const invocation = options.wrap?.(options.command, options.args ?? [], options.cwd ?? process.cwd(), options.env) ?? { executable: options.command, args: options.args ?? [], cwd: options.cwd ?? process.cwd(), env: { ...process.env, ...options.env } };
  const proc = Bun.spawn([invocation.executable, ...invocation.args], {
    cwd: invocation.cwd,
    env: invocation.env ?? { ...process.env, ...options.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
  });
  const pid = proc.pid;
  trackStdioProcess(pid);
  const stderrReader = proc.stderr.getReader();
  const stderrTask = (async () => {
    const reader = stderrReader;
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        writeDiagnostic(`mcp.${options.diagnosticName ?? "stdio"}`, decoder.decode(value, { stream: true }));
      }
      const tail = decoder.decode();
      if (tail) writeDiagnostic(`mcp.${options.diagnosticName ?? "stdio"}`, tail);
    } catch (error) {
      writeDiagnostic("mcp.stderr", error instanceof Error ? error.message : String(error));
    } finally { reader.releaseLock(); }
  })();
  let handler: ((message: JsonRpcMessage) => void) | undefined;
  let closeHandler: ((error: Error) => void) | undefined;
  let exitError: Error | undefined;
  let closing = false;
  let closePromise: Promise<void> | undefined;
  void proc.exited.then(async code => {
    untrackStdioProcess(pid);
    await stdoutTask;
    exitError = new Error(`MCP stdio process exited (${code}).`);
    closeHandler?.(exitError);
  });
  const stdoutReader = proc.stdout.getReader();
  const stdoutTask = (async () => {
    const reader = stdoutReader;
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > MAX_RPC_RESPONSE_BYTES) throw new Error("MCP stdout exceeds 1 MiB without a complete frame.");
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line.length > 0 && handler) {
            try { handler(JSON.parse(line) as JsonRpcMessage); }
            catch { /* Ignore malformed stdout frames. */ }
          }
          index = buffer.indexOf("\n");
        }
      }
    } catch (error) {
      writeDiagnostic("mcp.stdout", error instanceof Error ? error.message : String(error));
      if (IS_WINDOWS) killWindowsTree(pid);
      else signalStdio(pid, "SIGKILL");
    } finally { reader.releaseLock(); }
  })();

  return {
    async send(message) {
      if (closing) throw new Error("MCP stdio transport is closed.");
      if (exitError) throw exitError;
      proc.stdin.write(`${JSON.stringify(message)}\n`);
      await proc.stdin.flush();
    },
    onMessage(next) {
      handler = next;
    },
    onClose(next) {
      closeHandler = next;
      if (exitError) next(exitError);
    },
    async close() {
      closePromise ??= (async () => {
        closing = true;
        try {
          // Graceful first: many servers exit on stdin EOF and skip signals.
          try { proc.stdin.end(); } catch { /* already closed */ }
          // Stop reading before waiting: pending pipe readers can keep Bun's
          // timer/exit bookkeeping busy while the child ignores EOF.
          await stderrReader.cancel().catch(() => {});
          await stdoutReader.cancel().catch(() => {});
          await Promise.allSettled([stderrTask, stdoutTask]);
          const first = await waitForExit(proc.exited, STDIO_STDIN_GRACE_MS);
          if (!first) {
            if (IS_WINDOWS) {
              // Node has no process-group kill on Windows; enumerate the
              // descendants so npx's cmd/node grandchildren die with it.
              const killed = killWindowsTree(pid);
              if (!killed && isAlive(pid)) { try { proc.kill("SIGKILL"); } catch { /* already gone */ } }
              await waitForExit(proc.exited, STDIO_KILL_WAIT_MS);
            } else {
              signalStdio(pid, "SIGTERM");
              if (!(await waitForExit(proc.exited, STDIO_TERM_GRACE_MS))) {
                signalStdio(pid, "SIGKILL");
                await waitForExit(proc.exited, STDIO_KILL_WAIT_MS);
              }
            }
          }
        } finally {
          // The leader may already be gone while a detached descendant holds
          // the group open; the group kill is what prevents that orphan.
          if (!IS_WINDOWS) signalStdio(pid, "SIGKILL");
          untrackStdioProcess(pid);
          await stderrReader.cancel().catch(() => {});
          await stdoutReader.cancel().catch(() => {});
          await Promise.allSettled([stderrTask, stdoutTask]);
        }
      })();
      return closePromise;
    },
  };
}

/** Legacy HTTP+SSE transport: GET the SSE stream, POST to the advertised endpoint. */
export function createSseTransport(url: string, headers: Record<string, string> = {}): Transport {
  let handler: ((message: JsonRpcMessage) => void) | undefined;
  const controller = new AbortController();
  let postUrl = url;
  let connectionError: Error | undefined;
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });

  void (async () => {
    try {
      const response = await fetch(url, {
        headers: { accept: "text/event-stream", ...headers },
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.body) return;
      await readSse(
        response.body,
        (event, data) => {
          if (event === "endpoint") {
            const endpoint = new URL(data.trim(), url);
            if (endpoint.origin !== new URL(url).origin || endpoint.username || endpoint.password || endpoint.hash) {
              throw new Error("MCP SSE endpoint must remain on the authorized origin.");
            }
            postUrl = endpoint.toString();
            markReady();
            return;
          }
          if (data.length > 0 && handler) {
            try {
              handler(JSON.parse(data) as JsonRpcMessage);
            } catch {
              // ignore malformed frames
            }
          }
        },
        controller.signal,
      );
    } catch (error) {
      connectionError = error instanceof Error ? error : new Error("MCP SSE connection failed.");
    } finally {
      markReady();
    }
  })();

  return {
    async send(message) {
      await ready;
      if (connectionError) throw connectionError;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(HTTP_TIMEOUT_MS)]);
      const response = await fetch(postUrl, {
        method: "POST",
        redirect: "error",
        signal,
        headers: { "content-type": "application/json", accept: "application/json", ...headers },
        body: JSON.stringify(message),
      });
      if (!response.ok) throw new Error(`MCP SSE POST failed: ${response.status}`);
    },
    onMessage(next) {
      handler = next;
    },
    async close() {
      controller.abort();
    },
  };
}

/** Streamable HTTP transport: POST JSON-RPC; JSON or SSE responses. */
export function createHttpTransport(url: string, headers: Record<string, string> = {}): Transport {
  let handler: ((message: JsonRpcMessage) => void) | undefined;
  let sessionId: string | undefined;

  const dispatch = (raw: string): void => {
    if (!handler) return;
    try {
      handler(JSON.parse(raw) as JsonRpcMessage);
    } catch {
      // ignore malformed payloads
    }
  };

  return {
    async send(message) {
      const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(sessionId ? { "mcp-session-id": sessionId } : {}),
          ...headers,
        },
        body: JSON.stringify(message),
      });
      const sid = response.headers.get("mcp-session-id");
      if (sid) sessionId = sid;
      if (response.status === 202 || response.status === 204) return;
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error(`MCP HTTP ${response.status}`);
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream") && response.body) {
        await readSse(response.body, (_event, data) => {
          if (data.length > 0) dispatch(data);
        }, signal);
        return;
      }
      dispatch(await boundedResponse(response));
    },
    onMessage(next) {
      handler = next;
    },
    async close() {
      // stateless
    },
  };
}

