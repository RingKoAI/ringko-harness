import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  HOST_BRIDGE_EVENT,
  HOST_BRIDGE_FLAG,
  HOST_BRIDGE_LIMITS,
  appendToDraft,
  installHostBridge,
  parseHostCommand,
} from '../src/lib/host-bridge'

/** Minimal window stand-in: the bridge only needs the event target surface. */
class FakeWindow extends EventTarget {}

const fakeWindow = new FakeWindow() as unknown as Window & EventTarget

function dispatch(detail: unknown): void {
  fakeWindow.dispatchEvent(new CustomEvent(HOST_BRIDGE_EVENT, { detail }))
}

beforeEach(() => {
  ;(globalThis as unknown as { window?: unknown }).window = fakeWindow
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('parseHostCommand', () => {
  it('accepts a compose command and defaults submit to false', () => {
    expect(parseHostCommand({ command: 'compose', id: 'a', text: 'hello' })).toEqual({
      command: 'compose',
      id: 'a',
      text: 'hello',
      submit: false,
    })
    expect(parseHostCommand({ command: 'compose', id: 'a', text: 'hello', submit: true })).toMatchObject({ submit: true })
  })

  it('accepts new-session without a payload', () => {
    expect(parseHostCommand({ command: 'new-session' })).toEqual({ command: 'new-session' })
  })

  it('rejects unknown, malformed and oversized payloads', () => {
    expect(parseHostCommand(null)).toBeNull()
    expect(parseHostCommand('compose')).toBeNull()
    expect(parseHostCommand({ command: 'delete-everything' })).toBeNull()
    expect(parseHostCommand({ command: 'compose', id: '', text: 'x' })).toBeNull()
    expect(parseHostCommand({ command: 'compose', id: 'a'.repeat(HOST_BRIDGE_LIMITS.maxIdChars + 1), text: 'x' })).toBeNull()
    expect(parseHostCommand({ command: 'compose', id: 'a', text: '' })).toBeNull()
    expect(parseHostCommand({ command: 'compose', id: 'a', text: 'x'.repeat(HOST_BRIDGE_LIMITS.maxTextChars + 1) })).toBeNull()
    expect(parseHostCommand({ command: 'compose', id: 'a\0b', text: 'x' })).toBeNull()
  })
})

describe('installHostBridge', () => {
  it('announces itself while installed and withdraws on dispose', () => {
    const dispose = installHostBridge(() => {})
    expect((fakeWindow as unknown as Record<string, unknown>)[HOST_BRIDGE_FLAG]).toBe(true)
    dispose()
    expect((fakeWindow as unknown as Record<string, unknown>)[HOST_BRIDGE_FLAG]).toBeUndefined()
  })

  it('delivers a compose command once per id', () => {
    const received: string[] = []
    const dispose = installHostBridge((command) => {
      if (command.command === 'compose') received.push(command.text)
    })
    dispatch({ command: 'compose', id: 'one', text: 'first' })
    dispatch({ command: 'compose', id: 'one', text: 'first' })
    dispatch({ command: 'compose', id: 'two', text: 'second' })
    expect(received).toEqual(['first', 'second'])
    dispose()
  })

  it('ignores commands after dispose and keeps the renderer alive on throwing handlers', () => {
    const dispose = installHostBridge(() => {
      throw new Error('handler failed')
    })
    expect(() => dispatch({ command: 'new-session' })).not.toThrow()
    dispose()
    expect((fakeWindow as unknown as Record<string, unknown>)[HOST_BRIDGE_FLAG]).toBeUndefined()
  })

  it('is a no-op when no window exists', () => {
    delete (globalThis as unknown as { window?: unknown }).window
    expect(() => installHostBridge(() => {})()).not.toThrow()
  })
})

describe('appendToDraft', () => {
  it('keeps the existing draft on its own line', () => {
    expect(appendToDraft('', '@src/a.ts')).toBe('@src/a.ts')
    expect(appendToDraft('   ', '@src/a.ts')).toBe('@src/a.ts')
    expect(appendToDraft('explain this  ', '@src/a.ts#L2')).toBe('explain this\n@src/a.ts#L2')
  })
})
