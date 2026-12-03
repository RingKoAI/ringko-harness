/** Options the process was started with. */
export interface LaunchOptions {
  /** Start without showing the window; the tray is the entry point. */
  hidden: boolean
}

/** Argument that keeps a login-launched app out of the way. */
export const HIDDEN_ARGUMENT = '--hidden'

/**
 * Read the desktop's own switches from argv.
 *
 * Electron passes the executable and the app path as the first arguments, so
 * the whole vector is scanned and unknown flags are ignored.
 * @param argv process argument vector.
 * @returns the recognized options.
 */
export function parseLaunchOptions(argv: readonly string[]): LaunchOptions {
  return { hidden: argv.includes(HIDDEN_ARGUMENT) }
}
