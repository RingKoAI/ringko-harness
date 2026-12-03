import type { MenuItemConstructorOptions } from 'electron'
import type { CloseAction } from './settings.ts'

/** Lifecycle of the local backend, as shown in the tray menu. */
export type BackendPhase = 'idle' | 'starting' | 'running' | 'failed'

/** Everything the tray menu renders. */
export interface TrayState {
  phase: BackendPhase
  /** Loopback origin of the backend, when one is known. */
  url?: string
  windowVisible: boolean
  closeAction: CloseAction
  openAtLogin: boolean
  /** Login items exist on packaged Windows and macOS builds only. */
  autoStartAvailable: boolean
  /** Platform wording for the login item toggle. */
  autoStartLabel: string
}

/** Callbacks the tray menu delegates to the application shell. */
export interface TrayActions {
  toggleWindow: () => void
  openInBrowser: () => void
  copyUrl: () => void
  restartBackend: () => void
  openLogs: () => void
  openPreferences: () => void
  setCloseAction: (value: CloseAction) => void
  setOpenAtLogin: (value: boolean) => void
  quit: () => void
}

/**
 * One-line backend state for the menu and the tooltip.
 * @param state tray state.
 * @returns a human readable status.
 */
export function statusLabel(state: TrayState): string {
  switch (state.phase) {
    case 'starting':
      return 'Starting backend…'
    case 'running':
      return state.url === undefined ? 'Backend: running' : 'Backend: ' + state.url
    case 'failed':
      return 'Backend: failed'
    case 'idle':
      return 'Backend: stopped'
  }
}

/**
 * Tooltip text for the notification-area icon.
 * @param state tray state.
 * @returns a one-line status.
 */
export function trayTooltip(state: TrayState): string {
  return 'RingKo — ' + statusLabel(state)
}

/**
 * Build the tray menu template.
 *
 * Kept free of Electron calls so the menu contract can be unit tested; the tray
 * controller turns the result into a real `Menu`.
 * @param state current state.
 * @param actions callbacks.
 * @returns menu items in display order.
 */
export function trayMenuTemplate(state: TrayState, actions: TrayActions): MenuItemConstructorOptions[] {
  const running = state.phase === 'running' && state.url !== undefined
  const template: MenuItemConstructorOptions[] = [
    { label: statusLabel(state), enabled: false },
    { type: 'separator' },
    { label: state.windowVisible ? 'Hide RingKo' : 'Show RingKo', click: () => actions.toggleWindow() },
    { label: 'Open in Browser', enabled: running, click: () => actions.openInBrowser() },
    { label: 'Copy Backend URL', enabled: running, click: () => actions.copyUrl() },
    { label: 'Restart Backend', enabled: state.phase !== 'starting', click: () => actions.restartBackend() },
    { type: 'separator' },
    {
      label: 'On Close',
      submenu: [
        {
          label: 'Ask Each Time',
          type: 'radio',
          checked: state.closeAction === 'ask',
          click: () => actions.setCloseAction('ask'),
        },
        {
          label: 'Minimize to Tray',
          type: 'radio',
          checked: state.closeAction === 'minimize',
          click: () => actions.setCloseAction('minimize'),
        },
        {
          label: 'Quit',
          type: 'radio',
          checked: state.closeAction === 'quit',
          click: () => actions.setCloseAction('quit'),
        },
      ],
    },
  ]
  if (state.autoStartAvailable) {
    template.push({
      label: state.autoStartLabel,
      type: 'checkbox',
      checked: state.openAtLogin,
      click: item => actions.setOpenAtLogin(item.checked),
    })
  }
  template.push(
    { type: 'separator' },
    { label: 'Open Logs', click: () => actions.openLogs() },
    { label: 'Open Preferences', click: () => actions.openPreferences() },
    { type: 'separator' },
    { label: 'Quit RingKo', click: () => actions.quit() },
  )
  return template
}