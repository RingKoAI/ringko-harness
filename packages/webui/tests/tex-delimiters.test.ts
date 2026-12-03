import { describe, expect, it } from 'bun:test'
import { preprocessTexDelimiters } from '../src/lib/tex-delimiters'

/** Backslash and newline without fighting the test file's own escaping. */
const BS = String.fromCharCode(92)
const NL = String.fromCharCode(10)

describe('preprocessTexDelimiters', () => {
  it('converts inline and single-line display brackets', () => {
    expect(preprocessTexDelimiters('a ' + BS + '(x^2' + BS + ') b')).toBe('a $x^2$ b')
    expect(preprocessTexDelimiters(BS + '[y^2' + BS + ']')).toBe(NL + '$$' + NL + 'y^2' + NL + '$$' + NL)
  })

  it('converts display math that spans lines', () => {
    const source = ['before', BS + '[', 'x^2', BS + ']', 'after'].join(NL)
    const out = preprocessTexDelimiters(source)
    expect(out).toContain('$$')
    expect(out).toContain('x^2')
    expect(out).not.toContain(BS + '[')
  })

  it('leaves fenced code and inline code untouched', () => {
    const fenced = [
      'before',
      '```ts',
      'const re = /' + BS + '(/',
      '```',
      'after ' + BS + '(z' + BS + ')',
    ].join(NL)
    const out = preprocessTexDelimiters(fenced)
    expect(out).toContain('const re = /' + BS + '(/')
    expect(out).toContain('after $z$')
    const inline = 'use `' + BS + '(x' + BS + ')` here'
    expect(preprocessTexDelimiters(inline)).toBe(inline)
  })

  it('keeps unterminated delimiters literal while streaming', () => {
    expect(preprocessTexDelimiters('a ' + BS + '(x')).toBe('a ' + BS + '(x')
  })

  it('returns the input unchanged when there is nothing to convert', () => {
    expect(preprocessTexDelimiters('plain $x$ text')).toBe('plain $x$ text')
  })
})
