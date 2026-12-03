import type { Highlighter, LanguageInput } from 'shiki'
import { normalizeLanguage } from './markdown-lang'

/**
 * Highlight one fenced block, loading its grammar first when necessary.
 * @returns highlighted HTML, or null when even the plain-text fallback fails.
 */
export async function highlightCode(instance: Highlighter, code: string, lang: string | undefined): Promise<string | null> {
  const normalized = normalizeLanguage(lang)
  const themes = { light: 'github-light', dark: 'github-dark' } as const
  if (normalized !== 'text' && !instance.getLoadedLanguages().includes(normalized)) {
    try {
      // Shiki types the argument as a literal union; ids arrive as strings.
      await instance.loadLanguage(normalized as unknown as LanguageInput)
    } catch {
      // Unknown id or an alias of a grammar that is already loaded.
    }
  }
  for (const candidate of [normalized, 'text']) {
    try {
      return instance.codeToHtml(code, { lang: candidate, themes, defaultColor: false })
    } catch {
      // Try the next candidate; an unknown language falls back to plain text.
    }
  }
  return null
}
