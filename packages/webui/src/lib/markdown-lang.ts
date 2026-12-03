/**
 * Language identifiers for fenced code blocks.
 *
 * Models emit aliases (`ts`, `c++`, `yml`) far more often than the canonical
 * Shiki ids, so the renderer normalizes them before asking the highlighter for a
 * grammar; unknown ids still render as plain text.
 */

/** Common aliases mapped onto the canonical Shiki language id. */
const ALIASES: Readonly<Record<string, string>> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  sh: 'shell',
  zsh: 'shell',
  console: 'shell',
  yml: 'yaml',
  md: 'markdown',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  'c#': 'csharp',
  'c++': 'cpp',
  h: 'c',
  hpp: 'cpp',
  hh: 'cpp',
  golang: 'go',
  ps1: 'powershell',
  pwsh: 'powershell',
  txt: 'text',
  plain: 'text',
  plaintext: 'text',
  docker: 'dockerfile',
  proto: 'protobuf',
  gql: 'graphql',
  jsonc: 'json',
  json5: 'json',
  conf: 'ini',
  html5: 'html',
  xhtml: 'html',
}

/**
 * Normalize a fenced-code info string.
 * @param raw language written on the fence, without the `language-` prefix.
 * @returns a canonical id, or `text` when none was given.
 */
export function normalizeLanguage(raw: string | undefined): string {
  const value = (raw ?? '').trim().toLowerCase()
  if (value.length === 0) return 'text'
  return ALIASES[value] ?? value
}

/**
 * Read the language from a react-markdown `code` class name.
 * @param className class attribute such as `language-c++`.
 * @returns the normalized language, or undefined when the fence had none.
 */
export function languageFromClassName(className: string | undefined): string | undefined {
  const match = /language-([\w+#.-]+)/i.exec(className ?? '')
  if (match === null) return undefined
  return normalizeLanguage(match[1])
}
