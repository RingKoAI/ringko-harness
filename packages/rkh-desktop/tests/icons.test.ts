import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { appIconPath, iconDirectory, trayIconPath, windowIconPath } from '../src/icons.ts'

describe('iconDirectory', () => {
  it('reads packaged icons from the resources directory', () => {
    const directory = iconDirectory({ packaged: true, resourcesPath: 'C:/app/resources', bundleDirectory: 'C:/app/resources/app.asar/dist' })
    expect(directory).toBe(join('C:/app/resources', 'icons'))
    expect(trayIconPath(directory)).toBe(join('C:/app/resources', 'icons', 'tray.png'))
    expect(windowIconPath(directory)).toBe(join('C:/app/resources', 'icons', 'icon.png'))
  })

  it('reads development icons from the desktop package', () => {
    const directory = iconDirectory({ packaged: false, resourcesPath: 'ignored', bundleDirectory: 'E:/repo/packages/rkh-desktop/dist' })
    expect(directory).toBe(join('E:/repo/packages/rkh-desktop/dist', '..', 'resources', 'icons'))
  })
})
describe('appIconPath', () => {
  it('uses the multi-resolution ICO on Windows and the PNG elsewhere', () => {
    const directory = join('C:/app/resources', 'icons')
    expect(appIconPath(directory, 'win32')).toBe(join(directory, 'ringko.ico'))
    expect(appIconPath(directory, 'darwin')).toBe(join(directory, 'icon.png'))
    expect(appIconPath(directory, 'linux')).toBe(join(directory, 'icon.png'))
  })
})
