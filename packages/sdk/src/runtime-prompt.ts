import { release as osRelease } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { shellCommand, type ShellKind } from "@ringko-ai/tools";

/** Static product identity; the model appears in the environment block instead. */
export const RINGKO_IDENTITY = "You are RingKo, the coding agent for RingKo-Harness.";

/** Host-owned working rules appended after the static identity. */
export const RINGKO_WORKING_RULES = [
  "Use the configured workspace as the default root; external paths and writes are subject to the host's approval policy.",
  "Inspect the existing code and project instructions before changing anything; use the provided tools for facts instead of guessing.",
  "After changes, run the relevant checks and report what you actually verified. If an action is denied by the host or the user, do not bypass it; explain the limitation and choose a safe alternative.",
  "Match the user's language and the repository's existing conventions.",
].join("\n");

export interface RuntimePromptOptions {
  /** Active provider model id; reported as a model fact, not as the agent identity. */
  modelId?: string;
  workspace: string;
  /** Test seam; production probes `<workspace>/.git`. */
  isGitRepository?: boolean;
  permission?: string;
  sandboxMode?: string;
  env?: NodeJS.ProcessEnv;
  /** Test seams; production defaults to the live host. */
  platform?: NodeJS.Platform;
  arch?: string;
  release?: string;
  /** Friendly OS product name; when omitted, Linux/macOS are detected locally. */
  osName?: string;
  shellKind?: ShellKind;
  now?: Date;
  timeZone?: string;
}

const MAX_FIELD_CHARS = 512;

function cleanField(value: string): string {
  // oxlint-disable-next-line no-control-regex -- stripping control characters is the job here.
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_FIELD_CHARS);
}

function osLabel(platform: NodeJS.Platform, arch: string, release: string, override?: string): string {
  const friendly = cleanField(override ?? "");
  if (friendly) return `${friendly} (${platform}-${arch})`;
  if (platform === "win32") {
    const build = Number(release.split(".")[2]);
    const family = Number.isFinite(build) && build >= 22_000 ? "Windows 11" : "Windows 10";
    return `${family} (win32-${arch})`;
  }
  if (platform === "darwin") {
    const product = macProductName();
    return product ? `macOS ${product} (darwin-${arch})` : `macOS (Darwin ${release}; ${arch})`;
  }
  const distro = linuxProductName();
  return distro ? `${distro} (linux-${arch})` : `Linux (kernel ${release}; ${arch})`;
}

let macProductCache: { value?: string } | undefined;
let linuxProductCache: { value?: string } | undefined;

/** `sw_vers` is the only reliable source of the macOS product version. */
function macProductName(): string | undefined {
  if (macProductCache) return macProductCache.value;
  let value: string | undefined;
  try {
    const result = spawnSync("sw_vers", ["-productVersion"], { encoding: "utf8", timeout: 1_000, windowsHide: true });
    if (result.status === 0) value = cleanField(result.stdout.trim()) || undefined;
  } catch { /* not macOS or sw_vers unavailable */ }
  macProductCache = { value };
  return value;
}

/** Linux kernel release is not a distribution version; prefer /etc/os-release. */
function linuxProductName(): string | undefined {
  if (linuxProductCache) return linuxProductCache.value;
  let value: string | undefined;
  try {
    const text = readFileSync("/etc/os-release", "utf8");
    const line = text.split(/\r?\n/).find(entry => entry.startsWith("PRETTY_NAME="));
    if (line) {
      const raw = line.slice("PRETTY_NAME=".length).trim();
      const unquoted = raw.length >= 2 && ((raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'"))) ? raw.slice(1, -1) : raw;
      value = cleanField(unquoted) || undefined;
    }
  } catch { /* not Linux */ }
  linuxProductCache = { value };
  return value;
}

function shellLabel(kind: ShellKind | undefined, platform: NodeJS.Platform): string {
  if (kind === "git-bash") return "Git Bash (bash.exe)";
  if (kind === "cmd") return "cmd.exe";
  if (kind === "posix") return "POSIX shell (/bin/sh)";
  return platform === "win32" ? "cmd.exe" : "POSIX shell";
}

function resolveShellKind(options: RuntimePromptOptions, platform: NodeJS.Platform, sandboxMode: string): ShellKind {
  if (options.shellKind) return options.shellKind;
  try {
    return shellCommand("", platform, options.env ?? process.env, { preferGitBash: sandboxMode === "danger-full-access" }).kind;
  } catch {
    return platform === "win32" ? "cmd" : "posix";
  }
}

function timeZoneParts(date: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function offsetLabel(date: Date, timeZone: string): string {
  try {
    const value = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(date)
      .find(part => part.type === "timeZoneName")?.value;
    if (!value) return "UTC";
    return value === "GMT" ? "UTC+00:00" : value.replace(/^GMT/, "UTC");
  } catch {
    return "UTC";
  }
}

function localTime(date: Date, timeZone: string): string {
  try {
    const parts = timeZoneParts(date, timeZone);
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} (${offsetLabel(date, timeZone)}, ${timeZone})`;
  } catch {
    const pad = (value: number): string => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
}

/** Environment facts the agent cannot reliably infer; rebuilt for every model request. */
export function runtimeEnvironmentPrompt(options: RuntimePromptOptions): string {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const sandboxMode = options.sandboxMode ?? "workspace-write";
  const shellKind = resolveShellKind(options, platform, sandboxMode);
  const timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const isGit = options.isGitRepository ?? (() => {
    try { return existsSync(join(options.workspace, ".git")); }
    catch { return false; }
  })();
  const modelId = cleanField(options.modelId ?? "");
  return [
    "# Environment",
    "You have been invoked in the following environment:",
    ` - Primary working directory: ${cleanField(options.workspace) || "(unknown)"}`,
    ` - Is a git repository: ${isGit ? "Yes" : "No"}`,
    ` - Platform: ${platform}`,
    ` - Shell: ${shellLabel(shellKind, platform)}`,
    ` - OS Version: ${osLabel(platform, arch, options.release ?? osRelease(), options.osName)}`,
    ...(modelId ? [` - You are powered by the model ${modelId}.`] : []),
    ` - Access: ${cleanField(options.permission ?? "approval") || "approval"}; sandbox: ${cleanField(sandboxMode) || "workspace-write"}`,
    ` - Local time: ${localTime(options.now ?? new Date(), timeZone)}`,
  ].join("\n");
}

/** Static identity, working rules, and the current runtime environment. */
export function runtimeSystemPrompt(options: RuntimePromptOptions): string {
  return `${RINGKO_IDENTITY}\n\n${RINGKO_WORKING_RULES}\n\n${runtimeEnvironmentPrompt(options)}`;
}
