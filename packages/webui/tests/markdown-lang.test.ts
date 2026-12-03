import { describe, expect, it } from 'bun:test'
import { languageFromClassName, normalizeLanguage } from '../src/lib/markdown-lang'

describe('normalizeLanguage', () => {
  it('maps the aliases models actually emit', () => {
    expect(normalizeLanguage('TS')).toBe('typescript')
    expect(normalizeLanguage('tsx')).toBe('tsx')
    expect(normalizeLanguage('c++')).toBe('cpp')
    expect(normalizeLanguage('c#')).toBe('csharp')
    expect(normalizeLanguage('yml')).toBe('yaml')
    expect(normalizeLanguage('sh')).toBe('shell')
    expect(normalizeLanguage('plaintext')).toBe('text')
    expect(normalizeLanguage('docker')).toBe('dockerfile')
  })

  it('keeps unknown ids recognizable and defaults to text', () => {
    expect(normalizeLanguage('dart')).toBe('dart')
    expect(normalizeLanguage('')).toBe('text')
    expect(normalizeLanguage(undefined)).toBe('text')
    expect(normalizeLanguage('  Zig  ')).toBe('zig')
  })
})

describe('languageFromClassName', () => {
  it('extracts normalized languages from markdown classes', () => {
    expect(languageFromClassName('language-c++')).toBe('cpp')
    expect(languageFromClassName('language-TS')).toBe('typescript')
    expect(languageFromClassName('language-mermaid')).toBe('mermaid')
    expect(languageFromClassName('hljs language-python')).toBe('python')
  })

  it('ignores classes without a language', () => {
    expect(languageFromClassName(undefined)).toBeUndefined()
    expect(languageFromClassName('')).toBeUndefined()
    expect(languageFromClassName('foo')).toBeUndefined()
  })
})
