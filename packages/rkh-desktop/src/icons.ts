import { join } from 'node:path'

/** Inputs needed to locate the icon directory without importing Electron. */
export interface IconLocation {
  packaged: boolean
  /** `process.resourcesPath`. */
  resourcesPath: string
  /** Directory of the bundled main process file. */
  bundleDirectory: string
}

/**
 * Directory that holds the packaged or development icons.
 *
 * Packaged builds get the icons through electron-builder extraResources, right
 * beside app.asar; the development app reads them from the desktop package.
 * @param location platform-independent location facts.
 * @returns an absolute directory path.
 */
export function iconDirectory(location: IconLocation): string {
  return location.packaged
    ? join(location.resourcesPath, 'icons')
    : join(location.bundleDirectory, '..', 'resources', 'icons')
}

/** Large icon used by the window, dock, and installers. */
export function windowIconPath(directory: string): string {
  return join(directory, 'icon.png')
}

/**
 * Window and shell icon for this platform.
 *
 * Windows takes the multi-resolution ICO so the taskbar, alt-tab and Explorer
 * all pick the right frame; macOS and Linux take the large PNG.
 * @param directory icon directory.
 * @param platform host platform.
 * @returns the icon path to hand Electron.
 */
export function appIconPath(directory: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? join(directory, 'ringko.ico') : windowIconPath(directory)
}

/** Small icon used by the system tray. */
export function trayIconPath(directory: string): string {
  return join(directory, 'tray.png')
}