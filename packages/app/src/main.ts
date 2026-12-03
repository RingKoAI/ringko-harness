import { applyProxyEnv, defaultProjectWorkspace } from "@ringko-ai/config";
import { RuntimeSupervisor } from "@ringko-ai/sdk/runtime";
import { startServer } from "./server.ts";
import { canonicalWorkspace, sharedPort } from "@ringko-ai/client/local";

applyProxyEnv();

const args = process.argv.slice(2);
const option = (name: string): string | undefined => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const portArg = args.find((arg) => /^\d+$/.test(arg));
const dev = args.includes("--dev") || process.env.RINGKO_DEV === "1";
const devServerUrl = process.env.RINGKO_DEV_SERVER ?? "http://localhost:5173";

const authToken = process.env.RINGKO_WEB_TOKEN?.trim();
const explicitWorkspace = option("--workspace");
const workspace = canonicalWorkspace(explicitWorkspace ?? defaultProjectWorkspace(process.cwd(), process.env).path);
const configPath = option("--config");
const shared = args.includes("--shared");

const runtimeHost = new RuntimeSupervisor(configPath ? { configPath } : {});
const server = startServer({
  workspace,
  shared,
  runtimeHost,
  ...(configPath ? { configPath } : {}),
  ...(portArg ? { port: Number(portArg) } : process.env.RINGKO_PORT ? {} : { port: sharedPort(workspace, configPath) }),
  ...(dev ? { devServerUrl } : {}),
  ...(authToken ? { authToken } : {}),
});

process.stdout.write(`RingKo WebUI (${dev ? `dev -> ${devServerUrl}` : "static"}): ${server.url}\n`);

/** Exit code for a user interrupt, matching the shell's 128 + SIGINT convention. */
const SIGINT_EXIT_CODE = 130;

let shuttingDown = false;
const shutdown = (signalCode: number): void => {
  // A second signal escalates: `server.stop()` is bounded per stage, but the
  // user asked twice and should not have to wait out those timeouts.
  if (shuttingDown) {
    process.stderr.write("Forced exit; shutdown is still in progress.\n");
    process.exit(signalCode);
  }
  shuttingDown = true;
  void server.stop().then(result => {
    if (result.timedOut) process.stderr.write(`Shutdown timed out; still settling: ${result.pendingRuns.join(", ") || "(runtime resources)"}\n`);
    if (result.errors.length > 0) process.stderr.write(`Shutdown completed with ${result.errors.length} error(s).\n`);
    // An unclean shutdown is an error regardless of the triggering signal.
    process.exit(result.timedOut || result.errors.length > 0 ? 1 : signalCode);
  }).catch(error => {
    process.stderr.write(`Shutdown failed: ${String(error)}\n`);
    process.exit(1);
  });
};
process.on("SIGINT", () => shutdown(SIGINT_EXIT_CODE));
process.on("SIGTERM", () => shutdown(0));
