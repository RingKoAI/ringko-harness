import { describe, expect, it } from 'bun:test'
import { DARK_PAGE, LIGHT_PAGE, failurePage, loadingPage, pagePalette } from '../src/pages.ts'

describe('pagePalette', () => {
  it('selects the palette that matches the system theme', () => {
    expect(pagePalette(true)).toBe(DARK_PAGE)
    expect(pagePalette(false)).toBe(LIGHT_PAGE)
  })
})

describe('local pages', () => {
  it('paints the loading page in the requested theme', () => {
    expect(loadingPage(true)).toContain('background: #101014')
    expect(loadingPage(true)).toContain('color-scheme: dark')
    expect(loadingPage(false)).toContain('background: #ffffff')
    expect(loadingPage(false)).toContain('color-scheme: light')
  })

  it('escapes backend output on the failure page', () => {
    const page = failurePage('No backend <running>', '<img src=x onerror=alert(1)>', false)
    expect(page).toContain('No backend &lt;running&gt;')
    expect(page).not.toContain('<img src=x')
    expect(page).toContain('background: #ffffff')
  })
})
