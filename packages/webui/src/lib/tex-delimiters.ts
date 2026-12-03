/**
 * Normalize LaTeX delimiters before Markdown parsing.
 *
 * remark-math only understands `$…$` and `$$…$$`, while models keep emitting
 * `\(…\)` and `\[…\]`. Micromark consumes those backslashes as escapes, so the
 * rewrite has to happen on the source text first — but never inside fenced code
 * blocks or inline code, where a literal backslash must survive.
 */

/** Lines that open or close a fenced code block. */
const FENCE = /^\s{0,3}(```|~~~)/

/** Inline code spans; display math may span lines, code spans rarely do. */
const INLINE_CODE = /(`+)([\s\S]*?)\1/g

function convert(segment: string): string {
  return segment
    // Display math becomes its own block so remark-math treats it as `math`.
    .replace(/\\\[([\s\S]+?)\\\]/g, (_match, body: string) => '\n$$\n' + body + '\n$$\n')
    .replace(/\\\(([\s\S]+?)\\\)/g, (_match, body: string) => '$' + body + '$')
}

/** Convert prose while leaving every inline code span byte-identical. */
function convertChunk(chunk: string): string {
  let output = ''
  let last = 0
  INLINE_CODE.lastIndex = 0
  for (let match = INLINE_CODE.exec(chunk); match !== null; match = INLINE_CODE.exec(chunk)) {
    output += convert(chunk.slice(last, match.index))
    output += match[0]
    last = match.index + match[0].length
  }
  return output + convert(chunk.slice(last))
}

/**
 * Rewrite LaTeX bracket delimiters into remark-math syntax.
 * @param source raw Markdown reply.
 * @returns Markdown with `\(…\)` / `\[…\]` converted outside code.
 */
export function preprocessTexDelimiters(source: string): string {
  if (!source.includes('\\(') && !source.includes('\\[')) return source
  const output: string[] = []
  let prose: string[] = []
  let inFence = false
  const flush = (): void => {
    if (prose.length === 0) return
    output.push(convertChunk(prose.join('\n')))
    prose = []
  }
  for (const line of source.split('\n')) {
    if (FENCE.test(line)) {
      flush()
      inFence = !inFence
      output.push(line)
      continue
    }
    if (inFence) {
      flush()
      output.push(line)
    } else {
      prose.push(line)
    }
  }
  flush()
  return output.join('\n')
}
