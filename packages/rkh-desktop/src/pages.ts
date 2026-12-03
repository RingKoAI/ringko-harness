/** Content shown while the backend starts, and when it cannot start at all. */

/** Colours for the local startup and failure pages. */
export interface PagePalette {
  background: string
  foreground: string
  muted: string
  border: string
  panel: string
  code: string
  accent: string
  scheme: 'dark' | 'light'
}

/** Palette used when the operating system is dark (the product default). */
export const DARK_PAGE: PagePalette = {
  background: '#101014',
  foreground: '#e8e8ec',
  muted: '#a9a9b3',
  border: '#2a2a33',
  panel: '#17171d',
  code: '#9d9daa',
  accent: '#7c7cf0',
  scheme: 'dark',
}

/** Palette used when the operating system asks for a light window. */
export const LIGHT_PAGE: PagePalette = {
  background: '#ffffff',
  foreground: '#16161a',
  muted: '#5b5b66',
  border: '#d9d9e0',
  panel: '#f5f5f8',
  code: '#4a4a55',
  accent: '#3b5bdb',
  scheme: 'light',
}

/**
 * Pick the palette that matches the system theme.
 * @param dark whether the operating system is in dark mode.
 * @returns the matching palette.
 */
export function pagePalette(dark: boolean): PagePalette {
  return dark ? DARK_PAGE : LIGHT_PAGE
}

/** Escape text for embedding in the local HTML pages below. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] as string)
}

/** Shell that matches the surrounding window theme so startup does not flash. */
function page(title: string, body: string, palette: PagePalette): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<meta name="color-scheme" content="${palette.scheme}" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: ${palette.scheme}; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: ${palette.background}; color: ${palette.foreground};
         font: 14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: min(560px, calc(100vw - 64px)); }
  h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
  p { margin: 0 0 12px; color: ${palette.muted}; }
  pre { margin: 16px 0 0; padding: 12px; max-height: 240px; overflow: auto; border: 1px solid ${palette.border};
        border-radius: 8px; background: ${palette.panel}; color: ${palette.code}; font-size: 12px; white-space: pre-wrap; }
  .spinner { width: 16px; height: 16px; border-radius: 50%; border: 2px solid ${palette.border}; border-top-color: ${palette.accent};
             animation: spin 900ms linear infinite; display: inline-block; vertical-align: -3px; margin-right: 8px; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style></head><body><main>${body}</main></body></html>`
}

/**
 * Startup page; the window swaps to the backend URL once it answers.
 * @param dark whether the operating system is in dark mode.
 */
export function loadingPage(dark = true): string {
  return page('Starting RingKo', `
    <h1><span class="spinner"></span>Starting RingKo</h1>
    <p>The desktop app is bringing up its local backend for this workspace.</p>`, pagePalette(dark))
}

/**
 * Failure page.
 * @param message short description of what failed.
 * @param detail captured backend output, shown so the cause is actionable.
 * @param dark whether the operating system is in dark mode.
 */
export function failurePage(message: string, detail?: string, dark = true): string {
  const palette = pagePalette(dark)
  return page('RingKo could not start', `
    <h1>RingKo could not start</h1>
    <p>${escapeHtml(message)}</p>
    <p>Use <strong>RingKo → Restart backend</strong> after fixing the cause. Set <code>cliPath</code>
       in desktop.json when the CLI is not on PATH.</p>
    ${detail === undefined || detail.trim() === '' ? '' : `<pre>${escapeHtml(detail)}</pre>`}`, palette)
}

/** Render a page into a data URL the window can load without touching the network. */
export function inlineUrl(html: string): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}
