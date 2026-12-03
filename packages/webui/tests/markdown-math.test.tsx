import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '../src/i18n'
import { Markdown } from '../src/components/markdown'

const html = (content: string): string =>
  renderToStaticMarkup(
    <I18nProvider>
      <Markdown content={content} />
    </I18nProvider>,
  )

const fenced = (info: string, body: string): string => '\u0060\u0060\u0060' + info + '\n' + body + '\n\u0060\u0060\u0060'

describe('KaTeX math', () => {
  it('renders inline dollar math', () => {
    const out = html('Euler: $e^{i\\pi}+1=0$ holds')
    expect(out).toContain('class="katex"')
    expect(out).not.toContain('$e^{')
  })

  it('renders display dollar math', () => {
    const out = html('$$\n\\int_0^1 x \\, dx = \\frac{1}{2}\n$$')
    expect(out).toContain('katex-display')
  })

  it('renders LaTeX bracket delimiters', () => {
    const out = html('inline \\(a^2\\) and display \\[b^2\\]')
    expect(out).toContain('class="katex"')
    expect(out).toContain('katex-display')
  })

  it('keeps dollar signs inside code fences literal', () => {
    const out = html(fenced('ts', 'const price = "$5"'))
    expect(out).not.toContain('class="katex"')
    expect(out).toContain('$5')
  })
})

describe('markdown surface', () => {
  it('opens external links in a new window and keeps in-page anchors local', () => {
    const out = html('[site](https://example.com) and [top](#top)')
    expect(out).toContain('target="_blank"')
    expect(out).toContain('rel="noreferrer noopener"')
    expect(out).toContain('href="#top"')
  })

  it('renders single newlines as line breaks', () => {
    expect(html('line one\nline two')).toContain('<br/>')
  })

  it('scrolls wide tables instead of widening the transcript', () => {
    const out = html('| a | b |\n| - | - |\n| 1 | 2 |')
    expect(out).toContain('overflow-x-auto')
    expect(out).toContain('<table')
  })

  it('lazy-loads images', () => {
    const out = html('![diagram](https://example.com/a.png)')
    expect(out).toContain('loading="lazy"')
    expect(out).toContain('alt="diagram"')
  })
})
