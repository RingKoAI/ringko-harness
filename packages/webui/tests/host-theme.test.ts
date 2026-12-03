import { describe, expect, it } from 'bun:test'
import { applyHostTheme, readHostTheme, type ThemeRoot } from '../src/lib/host-theme'

function fakeRoot(): ThemeRoot & { dark: boolean | undefined } {
  const root = {
    dark: undefined as boolean | undefined,
    classList: {
      toggle(_name: string, force?: boolean): void {
        root.dark = force
      },
    },
    style: { colorScheme: '' },
  }
  return root
}

describe('readHostTheme', () => {
  it('accepts both explicit themes', () => {
    expect(readHostTheme('?theme=light')).toBe('light')
    expect(readHostTheme('?theme=dark')).toBe('dark')
    expect(readHostTheme('theme=light')).toBe('light')
    expect(readHostTheme('?foo=1&theme=dark')).toBe('dark')
  })

  it('ignores missing or invalid values', () => {
    expect(readHostTheme('')).toBeUndefined()
    expect(readHostTheme('?theme=system')).toBeUndefined()
    expect(readHostTheme('?theme=')).toBeUndefined()
    expect(readHostTheme('?other=dark')).toBeUndefined()
  })
})

describe('applyHostTheme', () => {
  it('marks the document dark by default', () => {
    const root = fakeRoot()
    applyHostTheme(undefined, root)
    expect(root.dark).toBe(true)
    expect(root.style.colorScheme).toBe('dark')
  })

  it('follows a forced light theme', () => {
    const root = fakeRoot()
    applyHostTheme('light', root)
    expect(root.dark).toBe(false)
    expect(root.style.colorScheme).toBe('light')
  })

  it('follows a forced dark theme', () => {
    const root = fakeRoot()
    applyHostTheme('dark', root)
    expect(root.dark).toBe(true)
    expect(root.style.colorScheme).toBe('dark')
  })
})
