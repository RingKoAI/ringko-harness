// Launch the desktop app with the real Electron runtime.
//
// Editors and test harnesses export ELECTRON_RUN_AS_NODE, which makes the
// Electron binary behave like plain Node; inheriting it would load the main
// process without an `app` object. This launcher drops it, then starts the
// binary with the same arguments.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const require = createRequire(import.meta.url);
const electronBinary = require("electron");
if (typeof electronBinary !== "string") {
  console.error("The Electron package did not expose a binary path; run `pnpm install` first.");
  process.exit(1);
}

const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
delete environment.ELECTRON_NO_ATTACH_CONSOLE;

const packageRoot = resolve(import.meta.dirname, "..");
const child = spawn(electronBinary, [packageRoot, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: environment,
  windowsHide: false,
});
child.on("exit", (code, signal) => {
  process.exit(signal === null ? (code ?? 0) : 1);
});
child.on("error", (error) => {
  console.error(`${dirname(electronBinary)}: ${error.message}`);
  process.exit(1);
});
