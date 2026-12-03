import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BACKEND_LOG_MAX_BYTES, appendBackendLog } from '../src/backend-log.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots.length = 0
})

function temporaryLog(): string {
  const root = mkdtempSync(join(tmpdir(), 'ringko-desktop-log-'))
  roots.push(root)
  return join(root, 'logs', 'backend.log')
}

describe('appendBackendLog', () => {
  it('creates the directory and appends chunks', () => {
    const logPath = temporaryLog()
    appendBackendLog(logPath, 'first\n')
    appendBackendLog(logPath, 'second\n')
    expect(readFileSync(logPath, 'utf8')).toBe('first\nsecond\n')
  })

  it('rotates to one previous file before exceeding the cap', () => {
    const logPath = temporaryLog()
    appendBackendLog(logPath, 'x'.repeat(BACKEND_LOG_MAX_BYTES))
    appendBackendLog(logPath, 'y')
    expect(readFileSync(logPath, 'utf8')).toBe('y')
    expect(readFileSync(`${logPath}.1`, 'utf8').length).toBe(BACKEND_LOG_MAX_BYTES)
    expect(statSync(logPath).size).toBe(1)
  })

  it('ignores empty chunks and unwritable paths', () => {
    const logPath = temporaryLog()
    appendBackendLog(logPath, '')
    expect(() => appendBackendLog(join(logPath, 'nested', 'file.log'), 'x')).not.toThrow()
  })
})
