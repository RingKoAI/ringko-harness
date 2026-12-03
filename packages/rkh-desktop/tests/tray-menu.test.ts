import { describe, expect, it } from 'bun:test'
import type { MenuItemConstructorOptions } from 'electron'
import { statusLabel, trayMenuTemplate, trayTooltip, type TrayActions, type TrayState } from '../src/tray-menu.ts'

const state: TrayState = {
  phase: 'running',
  url: 'http://127.0.0.1:64635',
  windowVisible: true,
  closeAction: 'ask',
  openAtLogin: false,
  autoStartAvailable: true,
  autoStartLabel: 'Start with Windows',
}

function actions(): TrayActions & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    toggleWindow: () => calls.push('toggle'),
    openInBrowser: () => calls.push('browser'),
    copyUrl: () => calls.push('copy'),
    restartBackend: () => calls.push('restart'),
    openLogs: () => calls.push('logs'),
    openPreferences: () => calls.push('prefs'),
    setCloseAction: value => calls.push('close:' + value),
    setOpenAtLogin: value => calls.push('login:' + String(value)),
    quit: () => calls.push('quit'),
  }
}

function find(template: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions {
  const item = template.find(entry => entry.label === label)
  if (item === undefined) throw new Error('missing item ' + label)
  return item
}

function submenu(item: MenuItemConstructorOptions): MenuItemConstructorOptions[] {
  return Array.isArray(item.submenu) ? item.submenu : []
}

function click(item: MenuItemConstructorOptions, checked = false): void {
  if (item.click === undefined) return
  item.click({ checked } as never, undefined, {} as never)
}

describe('statusLabel', () => {
  it('describes each backend phase', () => {
    expect(statusLabel({ ...state, phase: 'starting' })).toBe('Starting backend…')
    expect(statusLabel(state)).toBe('Backend: http://127.0.0.1:64635')
    expect(statusLabel({ ...state, phase: 'failed' })).toBe('Backend: failed')
    expect(statusLabel({ ...state, phase: 'idle' })).toBe('Backend: stopped')
    expect(trayTooltip(state)).toContain('Backend: http://127.0.0.1:64635')
  })
})

describe('trayMenuTemplate', () => {
  it('shows the hide label while the window is visible and the show label while hidden', () => {
    const visible = trayMenuTemplate(state, actions())
    expect(find(visible, 'Hide RingKo')).toBeDefined()
    expect(visible.some(item => item.label === 'Show RingKo')).toBe(false)

    const hidden = trayMenuTemplate({ ...state, windowVisible: false }, actions())
    expect(find(hidden, 'Show RingKo')).toBeDefined()
    expect(hidden.some(item => item.label === 'Hide RingKo')).toBe(false)
  })

  it('enables URL actions only while a backend is running', () => {
    const running = trayMenuTemplate(state, actions())
    expect(find(running, 'Open in Browser').enabled).toBe(true)
    expect(find(running, 'Copy Backend URL').enabled).toBe(true)
    expect(find(running, 'Restart Backend').enabled).toBe(true)

    const failed = trayMenuTemplate({ ...state, phase: 'failed', url: undefined }, actions())
    expect(find(failed, 'Open in Browser').enabled).toBe(false)
    expect(find(failed, 'Copy Backend URL').enabled).toBe(false)
    expect(find(failed, 'Restart Backend').enabled).toBe(true)
  })

  it('disables the backend restart while starting', () => {
    const starting = trayMenuTemplate({ ...state, phase: 'starting' }, actions())
    expect(find(starting, 'Restart Backend').enabled).toBe(false)
  })

  it('offers every close action as a radio item', () => {
    const template = trayMenuTemplate({ ...state, closeAction: 'minimize' }, actions())
    const items = submenu(find(template, 'On Close'))
    const byLabel = (label: string) => {
      const item = items.find(entry => entry.label === label)
      if (item === undefined) throw new Error('missing radio ' + label)
      return item
    }
    expect(items.map(item => item.label)).toEqual(['Ask Each Time', 'Minimize to Tray', 'Quit'])
    expect(items.every(item => item.type === 'radio')).toBe(true)
    expect(byLabel('Ask Each Time').checked).toBe(false)
    expect(byLabel('Minimize to Tray').checked).toBe(true)
    expect(byLabel('Quit').checked).toBe(false)
  })

  it('wires callbacks and radio values', () => {
    const handler = actions()
    const template = trayMenuTemplate(state, handler)
    click(find(template, 'Hide RingKo'))
    click(find(template, 'Open in Browser'))
    click(find(template, 'Copy Backend URL'))
    click(find(template, 'Restart Backend'))
    click(find(template, 'Open Logs'))
    click(find(template, 'Open Preferences'))
    click(find(template, 'Quit RingKo'))
    const items = submenu(find(template, 'On Close'))
    click(find(items, 'Minimize to Tray'))
    click(find(items, 'Quit'))
    click(find(items, 'Ask Each Time'))
    click(find(template, 'Start with Windows'), true)
    expect(handler.calls).toEqual([
      'toggle', 'browser', 'copy', 'restart', 'logs', 'prefs', 'quit',
      'close:minimize', 'close:quit', 'close:ask', 'login:true',
    ])
    // Checked state mirrors the persisted setting, not the click argument.
    expect(find(items, 'Ask Each Time').checked).toBe(true)
    expect(find(items, 'Minimize to Tray').checked).toBe(false)
    expect(find(template, 'Start with Windows').checked).toBe(false)
  })

  it('hides the login item toggle when it cannot work', () => {
    const template = trayMenuTemplate({ ...state, autoStartAvailable: false }, actions())
    expect(template.some(item => item.label === 'Start with Windows')).toBe(false)
  })
})
