import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

/** Rotate the backend log once it grows past this many bytes. */
export const BACKEND_LOG_MAX_BYTES = 1_000_000

/**
 * Append backend output to the desktop log.
 *
 * The log is a diagnostic aid, never a source of truth: filesystem failures are
 * swallowed so logging cannot break startup. One previous file is kept, so a
 * restart loop cannot grow the log without bound.
 * @param logPath absolute path of the log file.
 * @param chunk text captured from the backend process.
 */
export function appendBackendLog(logPath: string, chunk: string): void {
  if (chunk.length === 0) return
  try {
    mkdirSync(dirname(logPath), { recursive: true })
    if (sizeOf(logPath) + Buffer.byteLength(chunk, 'utf8') > BACKEND_LOG_MAX_BYTES) {
      rmSync(`${logPath}.1`, { force: true })
      renameSync(logPath, `${logPath}.1`)
    }
    appendFileSync(logPath, chunk, { encoding: 'utf8', mode: 0o600 })
  } catch {
    // Diagnostics are best effort; the failure page still shows live output.
  }
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}
