import { BrowserWindow, nativeTheme, shell } from 'electron'
import { MIN_WINDOW, WINDOW_BACKGROUND } from './settings.ts'
import { rememberWindowState, windowState } from './preferences.ts'

/** Delay before geometry changes are written, so dragging does not hit the disk. */
const SAVE_DELAY_MS = 400

/**
 * Longest time to wait for the first paint before showing the window anyway.
 *
 * The ready-to-show event is the normal path, but a stalled compositor
 * (software rendering, remote sessions) would otherwise leave the app invisible
 * forever, so the window is revealed after this delay regardless.
 */
const REVEAL_FALLBACK_MS = 1_500

/** Options the shell controls. */
export interface WindowOptions {
  /** Show the window once it can paint; false starts in the tray. Default true. */
  reveal?: boolean
  /** Window and taskbar icon; omitted to inherit the executable icon. */
  iconPath?: string
}

/**
 * Create the single application window. It opens on the startup page and is
 * navigated to the backend URL once that backend answers.
 * @param title - window title used before the page supplies its own.
 * @returns the window.
 */
export function createWindow(title: string, options: WindowOptions = {}): BrowserWindow {
  const state = windowState()
  const window = new BrowserWindow({
    width: state.width,
    height: state.height,
    ...(state.x === undefined || state.y === undefined ? {} : { x: state.x, y: state.y }),
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    show: false,
    title,
    ...(options.iconPath === undefined ? {} : { icon: options.iconPath }),
    backgroundColor: windowBackground(),
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      // The window only ever renders the local web client; it needs no Node.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
    },
  })

  // Keep the native window below the page in step with the system theme.
  const onThemeUpdated = (): void => {
    if (!window.isDestroyed()) window.setBackgroundColor(windowBackground())
  }
  nativeTheme.on('updated', onThemeUpdated)
  window.once('closed', () => { nativeTheme.off('updated', onThemeUpdated) })

  if (state.maximized === true) window.maximize()
  if (options.reveal !== false) {
    const revealTimer = setTimeout(() => {
      if (!window.isDestroyed() && !window.isVisible()) window.show()
    }, REVEAL_FALLBACK_MS)
    window.once('ready-to-show', () => {
      clearTimeout(revealTimer)
      window.show()
    })
    window.once('closed', () => { clearTimeout(revealTimer) })
  }

  let saveTimer: NodeJS.Timeout | undefined
  const scheduleSave = (): void => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { rememberWindowState(window) }, SAVE_DELAY_MS)
  }
  window.on('resize', scheduleSave)
  window.on('move', scheduleSave)
  window.on('maximize', scheduleSave)
  window.on('unmaximize', scheduleSave)
  window.on('close', () => { clearTimeout(saveTimer); rememberWindowState(window) })

  // Anything the page tries to open belongs to the system browser, never to a
  // second application window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    const current = window.webContents.getURL()
    // Startup pages are data URLs, which have no meaningful origin.
    if (current.startsWith('data:')) return
    let target: URL
    let origin: string
    try {
      target = new URL(url)
      origin = new URL(current).origin
    } catch {
      // An unparsable destination is never navigated to.
      event.preventDefault()
      return
    }
    if (target.origin === origin) return
    event.preventDefault()
    if (/^https?:$/.test(target.protocol)) void shell.openExternal(url)
  })

  // The page renders the trusted local web client and needs exactly one
  // capability: writing sanitized text to the clipboard. Everything else stays
  // denied so a compromised renderer cannot reach devices or the desktop.
  const session = window.webContents.session
  session.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write')
  })
  session.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write')

  return window
}
/** Window background for the current system theme. */
function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light
}
