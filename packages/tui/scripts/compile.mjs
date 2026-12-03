// Compile the ringko CLI into a standalone binary.
//
//   bun packages/tui/scripts/compile.mjs <outfile> [target]
//
// Bun does not create the output directory (notably on Windows), so this
// wrapper also embeds the matching prebuilt Node-API file module.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { buildNative, nativeTarget } from "../../tools/scripts/build-native.mjs";

const packageRoot = resolve(import.meta.dir, "..");
const [outfileArg, target] = process.argv.slice(2);

if (!outfileArg) {
  console.error("usage: compile.mjs <outfile> [target]");
  process.exit(2);
}

const outfile = resolve(process.cwd(), outfileArg);
mkdirSync(dirname(outfile), { recursive: true });
const webui = resolve(packageRoot, "../webui/dist");
if (!existsSync(resolve(webui, "index.html"))) {
  console.error("Build @ringko-ai/webui before compiling the shared backend/TUI.");
  process.exit(2);
}
// A relocatable sidecar keeps standalone TUI and browser clients on the same service.
// Clear the destination first: every WebUI build emits new hashed asset names, and
// copying over the previous tree would accumulate dead chunks (and stale JS) in
// every standalone binary package that is staged from this directory.
const webuiTarget = resolve(dirname(outfile), "webui");
rmSync(webuiTarget, { recursive: true, force: true });
cpSync(webui, webuiTarget, { recursive: true });

const native = buildNative(nativeTarget(target));
const nativeTargetDirectory = resolve(dirname(outfile), "native", native.target);
rmSync(nativeTargetDirectory, { recursive: true, force: true });
mkdirSync(nativeTargetDirectory, { recursive: true });
// Stage only the module the manifest points at: the build cache also keeps
// modules from earlier fingerprints, and packaging must not ship those.
cpSync(resolve(native.directory, "binding.json"), resolve(nativeTargetDirectory, "binding.json"));
cpSync(native.path, resolve(nativeTargetDirectory, basename(native.path)));
const result = await Bun.build({
  entrypoints: [resolve(packageRoot, "src/main.ts")], target: "bun",
  compile: { outfile, ...(target ? { target } : {}) },
  loader: { ".node": "file" },
  plugins: [{ name: "secure-file-binding", setup(build) {
    build.onResolve({ filter: /^#ringko-file-binding$/ }, () => ({ path: native.path }));
  } }],
});
if (!result.success) { for (const log of result.logs) console.error(log); process.exit(1); }
console.log(`Compiled ${outfile} with embedded ${native.target} secure file module.`);
