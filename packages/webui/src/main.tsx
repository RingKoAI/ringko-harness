import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import 'katex/dist/katex.min.css'
import './index.css'
import App from './App.tsx'
import { I18nProvider } from '@/i18n'
import { applyHostTheme, readHostTheme } from '@/lib/host-theme'

// The IDE host passes ?theme=...; apply it before the first paint so the
// tool window never flashes the wrong background.
const hostTheme = readHostTheme(window.location.search)
applyHostTheme(hostTheme, document.documentElement)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme={hostTheme ?? 'dark'}
      enableSystem={false}
      {...(hostTheme === undefined ? {} : { forcedTheme: hostTheme })}
      disableTransitionOnChange
    >
      <I18nProvider>
        <App />
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>,
)