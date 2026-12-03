/**
 * Theme control for embedding hosts.
 *
 * In a browser the client keeps its own (dark) default, but an IDE tool window
 * must follow the IDE look and feel so the panel and the page agree. The host
 * passes `?theme=light|dark`; the client then forces that theme for the whole
 * document instead of letting its own switcher fight the host.
 */

/** Theme a host can force. */
export type HostTheme = 'light' | 'dark'

/** Query parameter carrying the forced theme. */
export const HOST_THEME_PARAM = 'theme'

/**
 * Read the forced theme from a location search string.
 * @param search raw `location.search` value, with or without the leading '?'.
 * @returns the theme, or undefined when the host did not force one.
 */
export function readHostTheme(search: string): HostTheme | undefined {
  const value = new URLSearchParams(search).get(HOST_THEME_PARAM)
  return value === 'light' || value === 'dark' ? value : undefined
}

/** The DOM surface the bootstrap touches; kept small so it can be unit tested. */
export interface ThemeRoot {
  classList: { toggle: (name: string, force?: boolean) => void }
  style: { colorScheme: string }
}

/**
 * Apply a forced theme before React renders.
 *
 * Without a song and dance this only toggles the `dark` class and the CSS
 * colour scheme; the same values next-themes would apply after hydration.
 * @param theme forced theme, or undefined to keep the default dark look.
 * @param root document element.
 */
export function applyHostTheme(theme: HostTheme | undefined, root: ThemeRoot): void {
  const dark = theme !== 'light'
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
}
