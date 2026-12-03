import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { preprocessTexDelimiters } from '@/lib/tex-delimiters'
import { CodeBlock } from '@/components/code-block'
import { Mermaid } from '@/components/mermaid'
import { languageFromClassName } from '@/lib/markdown-lang'
import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { MarkdownListItem, MarkdownTaskInput } from '@/components/markdown-task-list'

/**
 * Options shared by every rendered formula. Unsupported TeX is shown in the
 * error colour instead of throwing, so one bad expression cannot blank a reply.
 */
const KATEX_OPTIONS = {
  throwOnError: false,
  strict: 'ignore' as const,
  errorColor: '#e5484d',
  output: 'htmlAndMathml' as const,
}

/**
 * Markdown renderer with GitHub-flavored syntax, single-newline line breaks,
 * KaTeX math, highlighted code and Mermaid diagrams.
 */
export function Markdown({ content, className }: { content: string; className?: string }) {
  // The rewrite is linear, but a streaming reply re-renders on every delta.
  const source = useMemo(() => preprocessTexDelimiters(content), [content])
  return (
    <div
      className={cn(
        'markdown-content prose prose-sm dark:prose-invert max-w-none',
        'prose-pre:bg-muted/50 prose-pre:text-foreground prose-code:before:content-none prose-code:after:content-none',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, remarkBreaks]}
        rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}
        components={{
          li: MarkdownListItem,
          input: MarkdownTaskInput,
          pre({ children }) {
            const child = (Array.isArray(children) ? children[0] : children) as
              | { props?: { className?: string; children?: unknown } }
              | undefined
            const language = languageFromClassName(child?.props?.className)
            if (language) {
              const code = String(child?.props?.children ?? '')
              if (language === 'mermaid') return <Mermaid chart={code} />
              return <CodeBlock code={code} lang={language} />
            }
            return <pre>{children}</pre>
          },
          code({ className: codeClass, children, node: _node, ...props }) {
            return (
              <code className={codeClass} {...props}>
                {children}
              </code>
            )
          },
          a({ href, children, node: _node, ...props }) {
            // Outside the chat surface a link belongs to the system browser; the
            // desktop and IDE hosts open new windows externally.
            const external = /^https?:\/\//i.test(href ?? '')
            return (
              <a
                href={href}
                {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}
                {...props}
              >
                {children}
              </a>
            )
          },
          img({ node: _node, alt, ...props }) {
            return <img alt={alt ?? ''} loading="lazy" decoding="async" {...props} />
          },
          table({ children, node: _node, ...props }) {
            // Wide tables scroll inside the transcript instead of widening it.
            return (
              <div className="my-3 max-w-full overflow-x-auto">
                <table {...props}>{children}</table>
              </div>
            )
          },
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  )
}