import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { appendBackendLog } from './backend-log.ts'

/** Longest time to wait for the backend to print its URL before giving up. */
export const BACKEND_START_TIMEOUT_MS = 60_000

/** Deadline for the close-time session probe; a dead backend must not block quitting. */
export const SESSION_PROBE_TIMEOUT_MS = 2_000

/** Deadline for the graceful-stop request; the caller falls back to killing the child. */
export const GRACEFUL_STOP_TIMEOUT_MS = 2_000

/** What one launch attempt needs. */
export interface BackendOptions {
  workspace: string
  /** CLI path or command name; empty falls back to `ringko` on PATH. */
  cliPath: string
  configPath?: string
  /** Packaged resources directory, when the CLI ships beside the app. */
  resourcesPath?: string
  /** Source checkout, used only when no CLI is available (development). */
  developmentRoot?: string
  /** File that receives the backend's output for post-mortem diagnostics. */
  logPath?: string
  /** Cancels a pending start; the spawned child is killed when it fires. */
  signal?: AbortSignal
}

/** A running backend child and the URL it announced. */
export interface RunningBackend {
  url: string
  child: ChildProcess
}

/** The backend could not be started, with the reason shown in the window. */
export class BackendStartError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message)
  }
}

/** First absolute loopback URL in a chunk of backend output. */
export function backendUrlFromOutput(text: string): string | undefined {
  const match = /(http:\/\/(?:127\.0\.0\.1|localhost):\d+)/.exec(text)
  return match?.[1]
}

/** A launch attempt: an executable plus the arguments before the CLI flags. */
export interface BackendCandidate {
  command: string
  prefix: string[]
  /**
   * The command is a Windows batch shim, which only the command interpreter can
   * start. The full command line is then assembled and quoted by this module.
   */
  shim?: boolean
}

/** Executable name of the bundled CLI on this platform. */
function cliBinaryName(): string {
  return process.platform === 'win32' ? 'ringko.exe' : 'ringko'
}

/**
 * Locate the CLI shipped by an npm global install on Windows, whose `ringko` on
 * PATH is a `.cmd` shim rather than an executable.
 * @returns the shim path when one exists.
 */
function windowsShim(): string | undefined {
  if (process.platform !== 'win32') return undefined
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (directory.length === 0) continue
    const candidate = join(directory, 'ringko.cmd')
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // Directory entry is not readable; keep looking.
    }
  }
  return undefined
}

/**
 * Candidate commands in preference order: an explicitly configured CLI, a CLI
 * shipped beside the app, `ringko` on PATH, then a source checkout under Bun.
 * @param options - resolved desktop settings.
 * @returns each attempt in the order it should be tried.
 */
export function backendCandidates(options: BackendOptions): BackendCandidate[] {
  const candidates: BackendCandidate[] = []
  const configured = options.cliPath.trim()
  if (configured.length > 0 && configured !== 'ringko') candidates.push({ command: configured, prefix: [] })
  if (options.resourcesPath !== undefined) {
    // The standalone CLI is only relocatable together with its webui sidecar;
    // a binary without assets would answer 404 and is skipped here so an
    // installed CLI can still serve the window.
    const bundled = resolve(options.resourcesPath, cliBinaryName())
    const assets = resolve(options.resourcesPath, 'webui', 'index.html')
    if (existsSync(bundled) && existsSync(assets)) candidates.push({ command: bundled, prefix: [] })
  }
  const shim = windowsShim()
  candidates.push(shim === undefined
    ? { command: cliBinaryName(), prefix: [] }
    : { command: shim, prefix: [], shim: true })
  if (options.developmentRoot !== undefined) {
    const server = resolve(options.developmentRoot, 'packages/app/src/main.ts')
    if (existsSync(server)) candidates.push({ command: 'bun', prefix: [server] })
  }
  return candidates
}

/**
 * Start the backend for one workspace and wait for it to announce its URL.
 *
 * A CLI start runs `ringko web`, which attaches a frontend lease so the backend
 * also stops once this window goes away; a source checkout runs the server
 * module directly.
 * @param options - resolved desktop settings.
 * @param port - loopback port to request.
 * @returns the running child and its URL.
 * @throws BackendStartError when every candidate fails or times out.
 */
/** Read `aborted` through a call so control-flow narrowing cannot hide later checks. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

export async function startBackend(options: BackendOptions, port: number): Promise<RunningBackend> {
  if (isAborted(options.signal)) throw new BackendStartError('Backend start was cancelled.')
  const failures: string[] = []
  for (const candidate of backendCandidates(options)) {
    if (isAborted(options.signal)) break
    try {
      return await startOne(candidate, options, port)
    } catch (error) {
      if (isAborted(options.signal)) throw error
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  throw new BackendStartError(
    isAborted(options.signal) ? 'Backend start was cancelled.' : 'Could not start the RingKo backend.',
    failures.join('\n'),
  )
}

function startOne(
  candidate: BackendCandidate,
  options: BackendOptions,
  port: number,
): Promise<RunningBackend> {
  return new Promise((resolvePromise, reject) => {
    // The bundled server module takes the port positionally and speaks the same
    // flags as the CLI; `web` keeps a frontend lease tied to this process.
    const sourceMode = candidate.prefix.some(argument => argument.endsWith('main.ts'))
    const args = [
      ...candidate.prefix,
      ...(sourceMode ? [] : ['web']),
      ...(sourceMode ? [String(port)] : ['--port', String(port)]),
      '--workspace', options.workspace,
      ...(options.configPath === undefined ? [] : ['--config', options.configPath]),
    ]
    const [command, commandArgs] = candidate.shim === true
      ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', windowsShimCommandLine(candidate.command, args)]]
      : [candidate.command, args]
    makeExecutable(candidate.command)
    const child = spawn(command, commandArgs, {
      cwd: options.workspace,
      env: { ...process.env, RINGKO_DESKTOP: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...(candidate.shim === true ? { windowsVerbatimArguments: true } : {}),
    })
    let settled = false
    let output = ''
    const timer = setTimeout(() => finish(new Error(`${candidate.command} did not report a URL within ${BACKEND_START_TIMEOUT_MS / 1000}s`)), BACKEND_START_TIMEOUT_MS)
    const onAbort = (): void => finish(new Error('Backend start was cancelled.'))
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const finish = (error: Error | undefined, url?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      if (error) {
        child.kill()
        reject(error)
        return
      }
      resolvePromise({ url: url as string, child })
    }

    const scan = (chunk: Buffer): void => {
      const text = chunk.toString()
      output = `${output}${text}`.slice(-8_192)
      if (options.logPath !== undefined) appendBackendLog(options.logPath, text)
      const url = backendUrlFromOutput(output)
      if (url !== undefined) finish(undefined, url)
    }
    child.stdout?.on('data', scan)
    child.stderr?.on('data', scan)
    child.once('error', error => finish(new Error(`${candidate.command}: ${error.message}`)))
    child.once('exit', code => finish(new Error(`${candidate.command} exited with code ${String(code)} before reporting a URL`)))
  })
}

/**
 * Quote one argument for the Windows command interpreter.
 * @param value - argument as it should reach the CLI.
 * @returns the argument wrapped so spaces and quotes survive `cmd /c`.
 */
export function quoteWindowsArgument(value: string): string {
  const escaped = value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')
  return /[\s"&|<>^]/.test(value) ? `"${escaped}"` : value
}

/**
 * Assemble the command line for a Windows batch shim.
 *
 * `cmd /d /s /c` strips the outermost quote pair from a command line that both
 * starts and ends with one. Quoting each argument (a shim path under Program
 * Files, a workspace with spaces) would therefore truncate the first and last
 * arguments, so the whole line gets one more pair around it.
 * @param command - batch shim path.
 * @param args - arguments for the CLI.
 * @returns a command line ready for `cmd.exe /d /s /c`.
 */
export function windowsShimCommandLine(command: string, args: readonly string[]): string {
  return `"${[command, ...args].map(quoteWindowsArgument).join(' ')}"`
}

/**
 * Make a bundled CLI executable on POSIX.
 *
 * Packagers do not always preserve the executable bit on resources, so the host
 * restores it before launching. Failures are ignored: the spawn error that
 * follows is reported with the real cause.
 * @param command absolute path of a bundled CLI.
 */
export function makeExecutable(command: string): void {
  if (process.platform === 'win32' || !isAbsolute(command)) return
  try {
    chmodSync(command, 0o755)
  } catch {
    // The subsequent spawn reports an actionable error.
  }
}

/** Stop a backend child without leaving it orphaned. */
export async function stopBackend(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>(resolveExit => child.once('exit', () => resolveExit()))
  child.kill()
  const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL') }, 5_000)
  try {
    await exited
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Count sessions that are still running a turn.
 *
 * Closing the app must never hang on an unreachable backend, so every failure
 * (missing URL, timeout, non-2xx, malformed body) resolves to zero and the
 * caller continues with its normal shutdown.
 * @param url - backend origin, when one is known.
 * @param timeoutMs - probe deadline.
 * @returns how many sessions reported `busy`.
 */
export async function busySessionCount(url: string | undefined, timeoutMs = SESSION_PROBE_TIMEOUT_MS): Promise<number> {
  if (url === undefined || url.length === 0) return 0
  try {
    const response = await fetch(new URL('/api/sessions', url), {
      headers: authHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return 0
    const body: unknown = await response.json()
    if (!Array.isArray(body)) return 0
    return body.filter(entry => entry !== null && typeof entry === 'object' && (entry as { busy?: unknown }).busy === true).length
  } catch {
    return 0
  }
}

/** Authorization header for the local backend, when a web token is configured. */
function authHeaders(): Record<string, string> {
  const token = process.env.RINGKO_WEB_TOKEN?.trim() ?? ''
  return token.length === 0 ? {} : { authorization: `Bearer ${token}` }
}

/** How the backend answered a graceful-stop request. */
export type GracefulStopResult = 'accepted' | 'busy' | 'shared' | 'unavailable'

/**
 * Ask the backend to shut itself down through its own path: it stops admitting
 * requests, drains, and closes its listener. The `ringko web` owner exits once
 * its frontend lease is lost, so the child usually terminates without a signal.
 *
 * The backend is only stopped when this desktop holds its sole frontend lease.
 * A shared backend keeps serving the other clients; the web child still drops
 * its lease on exit, and the backend closes itself when it goes idle.
 *
 * A busy backend refuses the request (409); the caller already confirmed with
 * the user and falls back to killing the child.
 * @param url - backend origin, when one is known.
 * @param timeoutMs - per-request deadline.
 * @returns whether the request was accepted, refused while busy, skipped
 *   because other clients are attached, or failed.
 */
export async function requestGracefulStop(url: string | undefined, timeoutMs = GRACEFUL_STOP_TIMEOUT_MS): Promise<GracefulStopResult> {
  if (url === undefined || url.length === 0) return 'unavailable'
  try {
    const status = await fetch(new URL('/api/backend', url), {
      headers: authHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!status.ok) return 'unavailable'
    const body: unknown = await status.json()
    const clients = (body as { lifecycle?: { clients?: unknown } } | null)?.lifecycle?.clients
    // Unknown or multiple leases mean some other frontend may still need it.
    if (typeof clients !== 'number' || clients > 1) return 'shared'

    const response = await fetch(new URL('/api/backend/stop', url), {
      method: 'POST',
      headers: authHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status === 409) return 'busy'
    return response.ok ? 'accepted' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** Directory that holds the owner-supplied manifests, for the "open config" action. */
export function configDirectory(workspace: string): string {
  return dirname(resolve(workspace, 'ringko.config.json'))
}