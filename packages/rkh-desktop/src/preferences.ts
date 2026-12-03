import { app, BrowserWindow, dialog, screen, shell } from 'electron'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_WINDOW, MIN_WINDOW, parseSettingsFile, type DesktopSettings, type WindowState } from './settings.ts'

/** File that keeps desktop preferences between launches. */
const SETTINGS_FILE = 'desktop.json'

let cached: DesktopSettings | undefined

function settingsPath(): string {
  return join(app.getPath('userData'), SETTINGS_FILE)
}

/**
 * Read the persisted preferences. A missing or unreadable file is not an error:
 * the desktop falls back to defaults and rewrites the file on the next save.
 * @returns the stored settings, or an empty object.
 */
export function loadSettings(): DesktopSettings {
  if (cached !== undefined) return cached
  try {
    cached = parseSettingsFile(readFileSync(settingsPath(), 'utf8'))
  } catch {
    cached = {}
  }
  return cached
}

/**
 * Persist preferences atomically so a crash cannot truncate the file.
 * @param next - settings to store.
 */
export function saveSettings(next: DesktopSettings): void {
  cached = next
  const target = settingsPath()
  const staging = `${target}.${process.pid}.tmp`
  try {
    writeFileSync(staging, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    renameSync(staging, target)
  } catch (error) {
    rmSync(staging, { force: true })
    // Preferences are recoverable; report the failure without failing the app.
    void dialog.showMessageBox({ type: 'warning', message: 'Could not save desktop preferences.', detail: String(error) })
  }
}

/** Settings merged with the value of one key. */
export function withSetting<K extends keyof DesktopSettings>(key: K, value: DesktopSettings[K]): DesktopSettings {
  const next = { ...loadSettings(), [key]: value }
  saveSettings(next)
  return next
}

/** Restore the saved window geometry, clamped to a visible display. */
export function windowState(): WindowState {
  const saved = loadSettings().window
  const width = Math.max(MIN_WINDOW.width, Math.round(saved?.width ?? DEFAULT_WINDOW.width))
  const height = Math.max(MIN_WINDOW.height, Math.round(saved?.height ?? DEFAULT_WINDOW.height))
  return {
    width,
    height,
    ...(typeof saved?.x === 'number' ? { x: saved.x } : {}),
    ...(typeof saved?.y === 'number' ? { y: saved.y } : {}),
    ...(saved?.maximized === true ? { maximized: true } : {}),
  }
}

/**
 * Remember the current geometry. Off-screen positions from a disconnected
 * display are dropped rather than restored, so the window cannot open where the
 * user cannot reach it.
 * @param window - the window whose state is captured.
 */
export function rememberWindowState(window: BrowserWindow): void {
  const maximized = window.isMaximized()
  const bounds = maximized ? window.getNormalBounds() : window.getBounds()
  const visible = isOnSomeDisplay(bounds)
  saveSettings({
    ...loadSettings(),
    window: {
      width: bounds.width,
      height: bounds.height,
      ...(visible ? { x: bounds.x, y: bounds.y } : {}),
      ...(maximized ? { maximized: true } : {}),
    },
  })
}

function isOnSomeDisplay(bounds: { x: number; y: number; width: number; height: number }): boolean {
  const area = screen.getDisplayMatching(bounds).workArea
  const overlapsX = bounds.x < area.x + area.width && bounds.x + bounds.width > area.x
  const overlapsY = bounds.y < area.y + area.height && bounds.y + bounds.height > area.y
  return overlapsX && overlapsY
}

/**
 * Open an http(s) URL outside the app.
 * @returns whether the URL was handed to the system browser.
 */
export async function openExternal(url: string): Promise<boolean> {
  if (!/^https?:\/\//i.test(url)) return false
  await shell.openExternal(url)
  return true
}

/** Folder holding this app's preferences, shown by the menu. */
export function userDataDirectory(): string {
  return app.getPath('userData')
}

/** Whether a file exists, for menu entries that only apply when it does. */
export function fileExists(path: string): boolean {
  return existsSync(path)
}