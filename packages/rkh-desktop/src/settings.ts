/** Persisted desktop preferences; every field is optional so defaults apply. */
export interface DesktopSettings {
  /** Project workspace the backend runs for. Defaults to the user's home. */
  workspace?: string
  /** `ringko` CLI path or command name. Defaults to PATH lookup. */
  cliPath?: string
  /** Explicit backend URL; skips spawning when set. */
  serverUrl?: string
  /** Extra config file passed to the backend. */
  configPath?: string
  /** Last window geometry, restored on the next launch. */
  window?: WindowState
  /** What the window's close button does. Defaults to asking each time. */
  closeAction?: CloseAction
  /** Legacy boolean kept for migration: true hid to tray, false quit. */
  closeToTray?: boolean
  /** Start RingKo with the operating system and stay in the tray. */
  openAtLogin?: boolean
  /** Internal: the "still running in the tray" hint was shown once. */
  trayHintShown?: boolean
}

/** Window geometry persisted across launches. */
export interface WindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

/** What the window's close button does. */
export type CloseAction = 'ask' | 'minimize' | 'quit'

/** Settings after defaults are applied; every field is present. */
export interface ResolvedSettings {
  workspace: string
  cliPath: string
  serverUrl: string
  configPath: string
  window?: WindowState
  closeAction: CloseAction
  openAtLogin: boolean
  trayHintShown: boolean
}

/** Bounds used when nothing has been saved yet. */
export const DEFAULT_WINDOW: WindowState = { width: 1280, height: 820 }

/** Smallest window that still shows the composer and sidebar together. */
export const MIN_WINDOW = { width: 720, height: 520 } as const

/** Native window background per system theme, so startup never flashes. */
export const WINDOW_BACKGROUND = { dark: '#101014', light: '#ffffff' } as const

/** Behavior defaults documented in the README. */
export const DEFAULT_SETTINGS = {
  closeAction: 'ask' as CloseAction,
  openAtLogin: false,
  trayHintShown: false,
} as const

/**
 * Parse the settings file.
 *
 * A leading UTF-8 BOM is tolerated because editors on Windows still add one,
 * and any malformed content degrades to an empty object instead of failing the
 * launch.
 * @param raw file contents.
 * @returns the parsed settings, or an empty object.
 */
export function parseSettingsFile(raw: string): DesktopSettings {
  const text = raw.replace(/^\uFEFF/, '')
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as DesktopSettings
      : {}
  } catch {
    return {}
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/**
 * Resolve the close action, migrating the legacy `closeToTray` boolean.
 * @param value stored `closeAction`, when it is a known string.
 * @param legacy stored `closeToTray`: true hid to tray, false quit.
 * @returns a valid close action.
 */
function closeAction(value: unknown, legacy: unknown): CloseAction {
  if (value === 'ask' || value === 'minimize' || value === 'quit') return value
  if (legacy === true) return 'minimize'
  if (legacy === false) return 'quit'
  return DEFAULT_SETTINGS.closeAction
}

/**
 * Apply documented defaults and drop values of the wrong type.
 *
 * The settings file is user-editable, so a malformed field must degrade to its
 * default instead of breaking startup.
 * @param raw parsed settings file.
 * @returns a fully populated settings object.
 */
export function resolveSettings(raw: DesktopSettings): ResolvedSettings {
  return {
    workspace: text(raw.workspace).trim(),
    cliPath: text(raw.cliPath).trim(),
    serverUrl: text(raw.serverUrl).trim(),
    configPath: text(raw.configPath).trim(),
    ...(raw.window === undefined ? {} : { window: raw.window }),
    closeAction: closeAction(raw.closeAction, raw.closeToTray),
    openAtLogin: flag(raw.openAtLogin, DEFAULT_SETTINGS.openAtLogin),
    trayHintShown: flag(raw.trayHintShown, DEFAULT_SETTINGS.trayHintShown),
  }
}