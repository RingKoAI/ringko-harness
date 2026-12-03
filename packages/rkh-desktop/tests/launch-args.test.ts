import { describe, expect, it } from 'bun:test'
import { HIDDEN_ARGUMENT, parseLaunchOptions } from '../src/launch-args.ts'

describe('parseLaunchOptions', () => {
  it('detects a hidden login start', () => {
    expect(parseLaunchOptions(['electron.exe', '.', HIDDEN_ARGUMENT]).hidden).toBe(true)
  })

  it('defaults to a visible window', () => {
    expect(parseLaunchOptions(['electron.exe', '.']).hidden).toBe(false)
    expect(parseLaunchOptions([]).hidden).toBe(false)
  })

  it('ignores unknown switches', () => {
    expect(parseLaunchOptions(['--enable-logging', '--hidden=false']).hidden).toBe(false)
  })
})
