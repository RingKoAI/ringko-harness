import { app, BrowserWindow, clipboard, dialog, nativeTheme, Notification, powerMonitor, shell, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BackendStartError, busySessionCount, requestGracefulStop, startBackend, stopBackend, type RunningBackend } from './backend.ts'
import { appIconPath, iconDirectory, trayIconPath } from './icons.ts'
import { HIDDEN_ARGUMENT, parseLaunchOptions } from './launch-args.ts'
import { buildMenu } from './menu.ts'
import { failurePage, inlineUrl, loadingPage } from './pages.ts'
import { fileExists, loadSettings, userDataDirectory, withSetting } from './preferences.ts'
import { resolveSettings, type ResolvedSettings } from './settings.ts'
import { createTray, type TrayController } from './tray.ts'
import type { BackendPhase, TrayActions, TrayState } from './tray-menu.ts'
import { createWindow } from './window.ts'

/** Product name used by the window title, menus and the preferences folder. */
const APP_NAME = 'RingKo'

/**
 * Windows shell identity. Packaged builds share the id the installer writes
 * into its shortcuts; development gets its own so an Electron-hosted window
 * never seeds the packaged app's taskbar icon in the shell icon cache.
 */
const APP_USER_MODEL_ID = app.isPackaged ? 'ai.ringko.desktop' : 'ai.ringko.desktop.dev'

const TRAY_HINT_TITLE = 'RingKo is still running'
const TRAY_HINT_BODY = 'The window was hidden to the system tray. Quit from the tray menu to stop the backend.'
const BUSY_TITLE = 'RingKo is still working'
const FAILURE_TITLE = 'RingKo backend failed'

// `require('electron')` resolves to the binary path instead of the API when the
// runtime is plain Node, which happens when ELECTRON_RUN_AS_NODE leaks in.
if (typeof app?.setName !== 'function') {
  console.error('RingKo Desktop must run under Electron; unset ELECTRON_RUN_AS_NODE and use `pnpm start`.')
  process.exit(1)
}

// Named before `whenReady` so `app.getPath('userData')` resolves to
// `%APPDATA%/RingKo` rather than the workspace package name.
app.setName(APP_NAME)

/** Switches the process was started with (login launches pass --hidden). */
const launch = parseLaunchOptions(process.argv)

let window: BrowserWindow | undefined
let backend: RunningBackend | undefined
let tray: TrayController | undefined
let phase: BackendPhase = 'idle'
let quitting = false
let stopping = false
/** In-flight backend start, awaited before the process exits. */
let starting: Promise<void> | undefined
/** Cancels the in-flight start when the user quits or restarts. */
let startAbort: AbortController | undefined
/** Guards against stacking close actions while one is already running. */
let closeInProgress = false
/** System shutdown or log-out is in progress; confirmations must not block it. */
let systemShuttingDown = false

/** Directory of this bundle, used to locate a source checkout while developing. */
function bundleDirectory(): string {
  return dirname(fileURLToPath(import.meta.url))
}

/**
 * Source checkout that contains this desktop workspace, if any. Packaged builds
 * live inside the asar archive, where no checkout exists.
 * @returns the repository root, or undefined when packaged.
 */
function developmentRoot(): string | undefined {
  if (app.isPackaged) return undefined
  return resolve(bundleDirectory(), '../../..')
}

/** File that receives backend output, next to the other desktop state. */
function backendLogPath(): string {
  return join(userDataDirectory(), 'logs', 'backend.log')
}

/** Settings with every documented default applied. */
function currentSettings(): ResolvedSettings {
  return resolveSettings(loadSettings())
}

/** A loopback port the OS says is free right now. */
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolvePort(port))
    })
  })
}

/** Settings the launcher needs, resolved against the persisted file. */
function backendOptions(settings: ResolvedSettings): Parameters<typeof startBackend>[0] {
  return {
    workspace: settings.workspace.length > 0 ? resolve(settings.workspace) : homedir(),
    cliPath: settings.cliPath,
    ...(settings.configPath.length === 0 ? {} : { configPath: settings.configPath }),
    resourcesPath: process.resourcesPath,
    logPath: backendLogPath(),
    ...(developmentRoot() === undefined ? {} : { developmentRoot: developmentRoot() }),
  }
}

/** Show a native notification; failures here must never break the app. */
function showNotification(title: string, body: string): void {
  if (!Notification.isSupported()) return
  try {
    const notification = new Notification({ title, body })
    notification.on('click', showWindow)
    notification.show()
  } catch {
    // Notifications are best effort on every platform.
  }
}

/**
 * Show a native decision box without an owner window. On macOS a hidden window
 * stays hidden and the application is raised so the box is visible.
 * @param options - native message box options.
 * @returns the selected button and checkbox state.
 */
async function showDecision(options: MessageBoxOptions): Promise<MessageBoxReturnValue> {
  if (process.platform === 'darwin') app.focus({ steal: true })
  return dialog.showMessageBox(options)
}

/** One-line description of the sessions that are still running. */
function busyMessage(count: number): string {
  return count === 1 ? '1 session is still running.' : `${count} sessions are still running.`
}

/** Tell the user work continues in the tray; repeated on every close while busy. */
function notifyBusy(count: number): void {
  showNotification(BUSY_TITLE, `${busyMessage(count)} RingKo keeps running in the system tray.`)
}

/** Explain the tray once, the first time the window is hidden by its close button. */
function maybeShowTrayHint(): void {
  if (currentSettings().trayHintShown) return
  withSetting('trayHintShown', true)
  showNotification(TRAY_HINT_TITLE, TRAY_HINT_BODY)
}

function showFailure(message: string, detail?: string): void {
  if (!window || window.isDestroyed()) return
  void window.loadURL(inlineUrl(failurePage(message, detail, nativeTheme.shouldUseDarkColors)))
}

/** Record a lifecycle change and reflect it in the tray. */
function setPhase(next: BackendPhase): void {
  phase = next
  refreshTray()
}

function showWindow(): void {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  refreshTray()
}

function hideWindow(): void {
  if (window === undefined || window.isDestroyed()) return
  hideForClose(window)
  refreshTray()
}

/**
 * Hide the window. A fullscreen macOS window must leave fullscreen first: hiding
 * it directly leaves an empty black space over the desktop.
 * @param win - window to hide.
 */
function hideForClose(win: BrowserWindow): void {
  if (process.platform === 'darwin' && win.isFullScreen()) {
    win.once('leave-full-screen', () => { if (!win.isDestroyed()) win.hide() })
    win.setFullScreen(false)
    return
  }
  win.hide()
}

function toggleWindow(): void {
  if (window?.isVisible() === true) hideWindow()
  else showWindow()
}

/**
 * Ask what the close button should do. The event was already cancelled, so
 * the window stays open unless the user picks an action; Esc maps to the
 * non-destructive Minimize button.
 * @param win - window the question belongs to.
 */
async function promptClose(win: BrowserWindow): Promise<void> {
  if (closeInProgress) return
  closeInProgress = true
  try {
    const busy = await busySessionCount(activeUrl())
    if (win.isDestroyed()) return
    const { response } = await showDecision({
      type: 'question',
      buttons: ['Minimize to Tray', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Close RingKo',
      message: busy > 0 ? busyMessage(busy) : 'What should closing the window do?',
      detail: busy > 0
        ? 'Minimizing keeps the backend running in the system tray. Quitting interrupts the active work.'
        : 'Minimizing keeps the backend running in the system tray. Quitting stops it.',
    })
    if (win.isDestroyed()) return
    if (response === 0) hideToTray(win, busy)
    else if (response === 1) app.quit()
  } catch {
    // A failed prompt leaves the window open instead of guessing.
  } finally {
    closeInProgress = false
  }
}

/** Hide to the tray and report whether background work is still running. */
function hideToTray(win: BrowserWindow, busy: number): void {
  hideForClose(win)
  if (busy > 0) notifyBusy(busy)
  else maybeShowTrayHint()
  refreshTray()
}

/**
 * `closeAction: minimize` — hide immediately, then say whether work continues.
 * @param win - window being hidden.
 */
async function minimizeWithBusyHint(win: BrowserWindow): Promise<void> {
  if (closeInProgress) return
  closeInProgress = true
  try {
    hideForClose(win)
    refreshTray()
    const busy = await busySessionCount(activeUrl())
    if (busy > 0) notifyBusy(busy)
    else maybeShowTrayHint()
  } finally {
    closeInProgress = false
  }
}

/**
 * `closeAction: quit` — confirm before interrupting running sessions, then let
 * the normal quit path (before-quit -> stopBackend) shut the backend down.
 * @param win - window being closed; omitted when quitting from the tray.
 */
async function quitWithBusyCheck(win: BrowserWindow | undefined): Promise<void> {
  if (closeInProgress) return
  closeInProgress = true
  try {
    const busy = await busySessionCount(activeUrl())
    if (win !== undefined && win.isDestroyed()) return
    if (busy === 0) {
      app.quit()
      return
    }
    const { response } = await showDecision({
      type: 'warning',
      buttons: ['Quit Anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Sessions still running',
      message: busyMessage(busy),
      detail: 'Quitting interrupts active work. Minimize to the system tray instead to let it finish.',
    })
    if (response === 0) app.quit()
  } catch {
    // A failed prompt cancels the quit; the window stays open.
  } finally {
    closeInProgress = false
  }
}

/**
 * Bring the backend up and point the window at it. A previous backend is
 * stopped first, so a restart never leaves two servers on one workspace.
 */
async function startAndShow(): Promise<void> {
  await stopBackend(backend?.child)
  backend = undefined
  if (quitting || !window || window.isDestroyed()) {
    setPhase('idle')
    return
  }
  setPhase('starting')
  void window.loadURL(inlineUrl(loadingPage(nativeTheme.shouldUseDarkColors)))

  const settings = currentSettings()
  if (settings.serverUrl.length > 0) {
    try {
      await window.loadURL(settings.serverUrl)
      if (!quitting) setPhase('running')
    } catch (error) {
      if (quitting) return
      const message = 'Could not open the configured server URL.'
      const detail = error instanceof Error ? error.message : String(error)
      showFailure(message, detail)
      setPhase('failed')
      if (window.isVisible() === false) showNotification(FAILURE_TITLE, message)
    }
    return
  }

  const controller = new AbortController()
  startAbort = controller
  try {
    const port = await freePort()
    const running = await startBackend({ ...backendOptions(settings), signal: controller.signal }, port)
    if (quitting) {
      // The user quit while the child was coming up; never leak it.
      await stopBackend(running.child)
      return
    }
    backend = running
    if (!window.isDestroyed()) await window.loadURL(running.url)
    if (!quitting) setPhase('running')
  } catch (error) {
    if (quitting) return
    const detail = error instanceof BackendStartError ? error.detail : error instanceof Error ? error.message : String(error)
    const message = error instanceof Error ? error.message : 'Unknown failure while starting the backend.'
    showFailure(message, detail)
    setPhase('failed')
    if (window.isVisible() === false) showNotification(FAILURE_TITLE, message)
  } finally {
    if (startAbort === controller) startAbort = undefined
  }
}

/**
 * Start the backend once, tracking the in-flight promise so a quit can cancel
 * it instead of orphaning the spawned process.
 */
function beginStart(): Promise<void> {
  const task = startAndShow().finally(() => {
    if (starting === task) starting = undefined
  })
  starting = task
  return task
}

/** Cancel a pending start and replace the backend. */
async function restartBackend(): Promise<void> {
  startAbort?.abort()
  const inFlight = starting
  if (inFlight !== undefined) {
    try {
      await inFlight
    } catch {
      // The cancelled start reports nothing here; the next one takes over.
    }
  }
  return beginStart()
}

/** Loopback origin the tray can copy or open, when one is known. */
function activeUrl(): string | undefined {
  if (backend !== undefined) return backend.url
  const explicit = currentSettings().serverUrl
  return explicit.length > 0 ? explicit : undefined
}

/** Open the chat surface in the system browser, sharing this backend. */
function openInBrowser(): void {
  const url = activeUrl()
  if (url !== undefined) void shell.openExternal(url)
}

function copyUrl(): void {
  const url = activeUrl()
  if (url !== undefined) clipboard.writeText(url)
}

function openPreferences(): void {
  const path = join(userDataDirectory(), 'desktop.json')
  void shell.openPath(fileExists(path) ? path : userDataDirectory())
}

/** Show the backend log, or its folder before the first backend run. */
function openLogs(): void {
  const path = backendLogPath()
  void shell.openPath(fileExists(path) ? path : join(userDataDirectory(), 'logs'))
}

/** Keep the login item in sync with the persisted preference. */
function applyLoginItem(enabled: boolean): void {
  if (!app.isPackaged || process.platform === 'linux') return
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_ARGUMENT] })
  } catch (error) {
    console.warn('RingKo could not update the login item:', String(error))
  }
}

/** macOS reports login launches separately from our own --hidden switch. */
function openedAtLogin(): boolean {
  if (process.platform !== 'darwin') return false
  try {
    return app.getLoginItemSettings().wasOpenedAtLogin === true
  } catch {
    return false
  }
}

/** Ask for a project folder and restart the backend against it. */
async function chooseWorkspace(): Promise<void> {
  if (window === undefined || window.isDestroyed()) return
  const result = await dialog.showOpenDialog(window, {
    title: 'Choose RingKo workspace',
    properties: ['openDirectory', 'createDirectory'],
  })
  const selected = result.filePaths[0]
  if (result.canceled || selected === undefined) return
  withSetting('workspace', selected)
  await restartBackend()
}

function trayState(): TrayState {
  const settings = currentSettings()
  const url = activeUrl()
  return {
    phase,
    ...(url === undefined ? {} : { url }),
    windowVisible: window?.isVisible() === true,
    closeAction: settings.closeAction,
    openAtLogin: settings.openAtLogin,
    autoStartAvailable: app.isPackaged && process.platform !== 'linux',
    autoStartLabel: process.platform === 'darwin' ? 'Start at Login' : 'Start with Windows',
  }
}

function refreshTray(): void {
  tray?.update(trayState())
}

function trayActions(): TrayActions {
  return {
    toggleWindow,
    openInBrowser,
    copyUrl,
    restartBackend: () => { void restartBackend() },
    openLogs,
    openPreferences,
    setCloseAction: value => {
      withSetting('closeAction', value)
      refreshTray()
    },
    setOpenAtLogin: value => {
      applyLoginItem(value)
      withSetting('openAtLogin', value)
      refreshTray()
    },
    // Quitting from the tray must warn about running sessions too; the window
    // may be hidden by then, which the ownerless dialog handles.
    quit: () => { void quitWithBusyCheck(window) },
  }
}

/** Window lifecycle that depends on tray and quit state. */
function wireWindow(win: BrowserWindow): void {
  win.on('closed', () => {
    window = undefined
    refreshTray()
  })
  win.on('show', refreshTray)
  win.on('hide', refreshTray)
  win.on('close', event => {
    // Without a tray icon a hidden window could not be reached again, so the
    // close button then keeps its normal meaning. A system shutdown is never
    // interrupted by a confirmation.
    if (quitting || systemShuttingDown || tray === undefined) return
    const action = currentSettings().closeAction
    // Every remaining path probes for running sessions first, so the event is
    // cancelled and the chosen action runs asynchronously.
    event.preventDefault()
    if (action === 'quit') { void quitWithBusyCheck(win); return }
    if (action === 'minimize') { void minimizeWithBusyHint(win); return }
    void promptClose(win)
  })
  // Windows reports shutdown and log-out per window rather than through
  // powerMonitor; the flag keeps a confirmation from blocking them.
  if (process.platform === 'win32') win.on('session-end', () => { systemShuttingDown = true })
  // A cancelled log-out or shutdown brings the user back to the app on macOS,
  // where the termination request was only a notification.
  if (process.platform !== 'win32') {
    win.on('focus', () => { systemShuttingDown = false })
    win.on('show', () => { systemShuttingDown = false })
  }
}

function installMenu(): void {
  if (window === undefined) return
  buildMenu(window, {
    reload: () => { window?.webContents.reload() },
    restartBackend: () => { void restartBackend() },
    openInBrowser,
    openPreferences,
    chooseWorkspace: () => { void chooseWorkspace() },
    hideToTray: hideWindow,
  })
}

// One window per user; a second launch focuses the running one instead of
// starting a competing backend on the same workspace.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showWindow)

  if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID)

  app.whenReady().then(async () => {
    const icons = iconDirectory({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      bundleDirectory: bundleDirectory(),
    })
    tray = createTray(trayIconPath(icons), trayActions())
    if (tray === undefined) console.warn('RingKo could not load its tray icon; the window is the only entry point.')
    else console.info('RingKo tray is ready.')
    // A login launch starts in the tray, but only when the tray actually exists.
    const startHidden = (launch.hidden || openedAtLogin()) && tray !== undefined
    window = createWindow(APP_NAME, { reveal: !startHidden, iconPath: appIconPath(icons, process.platform) })
    wireWindow(window)
    installMenu()
    refreshTray()
    // macOS and Linux report log-out and shutdown here; Windows uses the
    // window's session-end event instead.
    powerMonitor.on('shutdown', () => { systemShuttingDown = true })
    await beginStart()
  }).catch(error => {
    void dialog.showMessageBox({ type: 'error', message: 'RingKo failed to open.', detail: String(error) })
    app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const icons = iconDirectory({
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        bundleDirectory: bundleDirectory(),
      })
      window = createWindow(APP_NAME, { iconPath: appIconPath(icons, process.platform) })
      wireWindow(window)
      installMenu()
      void beginStart()
      return
    }
    showWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', event => {
    quitting = true
    // A repeated quit request during cleanup must not slip past the stop that is
    // already in flight, or the backend child would outlive the window.
    if (stopping) {
      event.preventDefault()
      return
    }
    if (backend === undefined && starting === undefined) return
    // Give the backend, or a backend that is still starting, a chance to exit
    // before the process does.
    event.preventDefault()
    stopping = true
    startAbort?.abort()
    void (async () => {
      const inFlight = starting
      if (inFlight !== undefined) {
        try {
          await inFlight
        } catch {
          // The cancelled start has nothing left to clean up.
        }
      }
      if (backend !== undefined) {
        // Let the backend drain through its own shutdown path first: it closes
        // admission, stops its listener, and the web owner exits once its lease
        // is gone. The kill inside stopBackend remains the bounded fallback.
        // During an OS shutdown the HTTP drain is skipped so log-out is not
        // delayed by a backend that is about to be killed anyway.
        if (!systemShuttingDown) await requestGracefulStop(backend.url)
        await stopBackend(backend.child)
      }
      backend = undefined
      stopping = false
      app.quit()
    })()
  })

  app.on('will-quit', () => {
    tray?.destroy()
    tray = undefined
  })
}