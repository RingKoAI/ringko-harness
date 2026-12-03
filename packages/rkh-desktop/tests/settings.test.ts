import { describe, expect, it } from 'bun:test'
import { DEFAULT_SETTINGS, parseSettingsFile, resolveSettings } from '../src/settings.ts'

describe('resolveSettings', () => {
  it('applies the documented defaults to an empty file', () => {
    expect(resolveSettings({})).toEqual({
      workspace: '',
      cliPath: '',
      serverUrl: '',
      configPath: '',
      closeAction: DEFAULT_SETTINGS.closeAction,
      openAtLogin: DEFAULT_SETTINGS.openAtLogin,
      trayHintShown: DEFAULT_SETTINGS.trayHintShown,
    })
  })

  it('defaults the close action to asking every time', () => {
    expect(DEFAULT_SETTINGS.closeAction).toBe('ask')
    expect(resolveSettings({}).closeAction).toBe('ask')
  })

  it('keeps explicit values and drops values of the wrong type', () => {
    const resolved = resolveSettings({
      closeAction: 'minimize',
      openAtLogin: true,
      trayHintShown: 'yes' as unknown as boolean,
      workspace: '  E:/work  ',
    })
    expect(resolved.closeAction).toBe('minimize')
    expect(resolved.openAtLogin).toBe(true)
    expect(resolved.trayHintShown).toBe(false)
    expect(resolved.workspace).toBe('E:/work')
  })

  it('accepts every documented close action', () => {
    expect(resolveSettings({ closeAction: 'ask' }).closeAction).toBe('ask')
    expect(resolveSettings({ closeAction: 'minimize' }).closeAction).toBe('minimize')
    expect(resolveSettings({ closeAction: 'quit' }).closeAction).toBe('quit')
  })

  it('migrates the legacy closeToTray boolean', () => {
    expect(resolveSettings({ closeToTray: true }).closeAction).toBe('minimize')
    expect(resolveSettings({ closeToTray: false }).closeAction).toBe('quit')
    // An unknown closeAction falls back to the legacy flag before the default.
    expect(resolveSettings({ closeAction: 'bogus' as never, closeToTray: false }).closeAction).toBe('quit')
  })

  it('falls back to asking for unknown close actions', () => {
    expect(resolveSettings({ closeAction: 'dismiss' as never }).closeAction).toBe('ask')
    expect(resolveSettings({ closeAction: 42 as never }).closeAction).toBe('ask')
  })

  it('preserves window geometry and ignores non-string options', () => {
    const resolved = resolveSettings({
      window: { width: 900, height: 600, maximized: true },
      cliPath: 42 as unknown as string,
    })
    expect(resolved.window).toEqual({ width: 900, height: 600, maximized: true })
    expect(resolved.cliPath).toBe('')
  })
})
describe('parseSettingsFile', () => {
  it('accepts a UTF-8 BOM and normal JSON', () => {
    expect(parseSettingsFile('\uFEFF{"closeAction":"quit"}')).toEqual({ closeAction: 'quit' })
    expect(parseSettingsFile('{"workspace":"E:/work"}')).toEqual({ workspace: 'E:/work' })
  })

  it('degrades malformed content to an empty object', () => {
    expect(parseSettingsFile('not json')).toEqual({})
    expect(parseSettingsFile('null')).toEqual({})
    expect(parseSettingsFile('[]')).toEqual({})
    expect(parseSettingsFile('')).toEqual({})
  })
})
