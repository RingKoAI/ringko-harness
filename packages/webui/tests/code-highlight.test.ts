import { describe, expect, it } from 'bun:test'
import { getSingletonHighlighter } from 'shiki'
import { highlightCode } from '../src/lib/code-highlight'

const highlighter = await getSingletonHighlighter({
  themes: ['github-light', 'github-dark'],
  langs: ['typescript'],
})

describe('highlightCode', () => {
  it('highlights a bundled language through its alias', async () => {
    const out = await highlightCode(highlighter, 'const answer: number = 42', 'ts')
    expect(out).toContain('shiki')
    expect(out).toContain('answer')
  })

  it('loads a grammar on demand for languages outside the core bundle', async () => {
    const out = await highlightCode(highlighter, 'void main() { print(1); }', 'dart')
    expect(out).toContain('shiki')
  })

  it('falls back to plain text for unknown languages', async () => {
    const out = await highlightCode(highlighter, 'not really code', 'definitely-not-a-language')
    expect(out).toContain('not really code')
  })
})
