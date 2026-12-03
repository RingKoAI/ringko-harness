import { app, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { userDataDirectory } from './preferences.ts'

/** Actions the menu delegates to the application shell. */
export interface MenuActions {
  /** Reload the chat surface. */
  reload: () => void
  /** Stop and start the backend again. */
  restartBackend: () => void
  /** Open the workspace in the system browser. */
  openInBrowser: () => void
  /** Reveal the file that stores desktop preferences. */
  openPreferences: () => void
  /** Ask for a project folder and restart the backend against it. */
  chooseWorkspace: () => void
  /** Hide the window and keep the backend running in the tray. */
  hideToTray: () => void
}

/**
 * Build the application menu.
 * @param window - window the menu commands act on.
 * @param actions - shell callbacks.
 * @returns the menu to install.
 */
export function buildMenu(window: BrowserWindow, actions: MenuActions): Menu {
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' as const },
            { type: 'separator' as const },
            { role: 'hide' as const },
            { role: 'hideOthers' as const },
            { role: 'unhide' as const },
            { type: 'separator' as const },
            { role: 'quit' as const },
          ],
        }]
      : []),
    {
      label: 'RingKo',
      submenu: [
        { label: 'Reload chat', accelerator: 'CmdOrCtrl+R', click: actions.reload },
        { label: 'Restart backend', accelerator: 'CmdOrCtrl+Shift+R', click: actions.restartBackend },
        { label: 'Hide to Tray', click: actions.hideToTray },
        { type: 'separator' },
        { label: 'Open in browser', click: actions.openInBrowser },
        { label: 'Open preferences file', click: actions.openPreferences },
        { label: 'Open preferences folder', click: () => { void shell.openPath(userDataDirectory()) } },
        { label: 'Set workspace…', click: actions.chooseWorkspace },
        ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: 'RingKo repository',
          click: () => { void shell.openExternal('https://github.com/RingKoAI/ringko-harness') },
        },
        { label: `Version ${app.getVersion()}`, enabled: false },
      ],
    },
  ]
  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
  // Reassigning keeps `window` referenced for role-based items that target it.
  void window
  return menu
}