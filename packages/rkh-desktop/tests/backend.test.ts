import { afterEach, describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'
import { backendCandidates, backendUrlFromOutput, busySessionCount, quoteWindowsArgument, requestGracefulStop, startBackend, windowsShimCommandLine } from '../src/backend.ts'

/** Repository root of this checkout, used as a real source-launch directory. */
const repositoryRoot = resolve(import.meta.dirname, '../../..')
const windows = process.platform === 'win32'

it('reads the backend URL from the launcher output', () => {
  expect(backendUrlFromOutput('RingKo WebUI: http://127.0.0.1:5198')).toBe('http://127.0.0.1:5198')
  expect(backendUrlFromOutput('Shared backend: http://localhost:4010\n')).toBe('http://localhost:4010')
  expect(backendUrlFromOutput('RingKo WebUI (static): http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
})

it('ignores output without a loopback URL', () => {
  expect(backendUrlFromOutput('')).toBeUndefined()
  expect(backendUrlFromOutput('starting…')).toBeUndefined()
  expect(backendUrlFromOutput('http://192.168.1.4:8080')).toBeUndefined()
})

it('prefers an explicitly configured CLI over the bundled and PATH entries', () => {
  const candidates = backendCandidates({ workspace: '.', cliPath: 'C:/tools/ringko.exe', resourcesPath: 'C:/app/resources' })
  expect(candidates[0]).toEqual({ command: 'C:/tools/ringko.exe', prefix: [] })
  // With no source checkout, the PATH entry comes last; on Windows it is either
  // the npm batch shim or the standalone executable, depending on the machine.
  const pathEntry = candidates.at(-1)
  expect(pathEntry?.command.toLowerCase()).toMatch(windows ? /ringko\.(cmd|exe)$/ : /(^|\/)ringko$/)
})

it('uses the PATH lookup when no CLI is configured', () => {
  const candidates = backendCandidates({ workspace: '.', cliPath: '' })
  expect(candidates).toHaveLength(1)
  const [entry] = candidates
  if (windows && entry?.command.endsWith('.cmd') === true) {
    // npm global installs expose a batch shim, which needs the interpreter.
    expect(entry.shim).toBe(true)
  } else {
    expect(entry?.command).toBe(windows ? 'ringko.exe' : 'ringko')
  }
})

it('quotes Windows arguments that the interpreter would otherwise split', () => {
  expect(quoteWindowsArgument('ringko')).toBe('ringko')
  expect(quoteWindowsArgument('C:/a/b')).toBe('C:/a/b')
  expect(quoteWindowsArgument('C:/Users/me/My Projects')).toBe('"C:/Users/me/My Projects"')
  expect(quoteWindowsArgument('a&b')).toBe('"a&b"')
})

it('wraps a shim command line so cmd keeps the outer argument quotes', () => {
  const line = windowsShimCommandLine('C:/Program Files/RingKo/ringko.cmd', ['web', '--workspace', 'C:/My Projects'])
  expect(line).toBe('""C:/Program Files/RingKo/ringko.cmd" web --workspace "C:/My Projects""')
  expect(line.startsWith('""')).toBe(true)
  expect(line.endsWith('""')).toBe(true)
})

it('adds the source checkout launcher only when it exists', () => {
  const missing = backendCandidates({ workspace: '.', cliPath: '', developmentRoot: 'C:/definitely/not/here' })
  expect(missing.some(candidate => candidate.command === 'bun')).toBe(false)

  const present = backendCandidates({ workspace: '.', cliPath: '', developmentRoot: repositoryRoot })
  expect(present.at(-1)?.command).toBe('bun')
})
it('refuses to start when the signal is already aborted', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(startBackend({ workspace: '.', cliPath: 'ringko', signal: controller.signal }, 8799))
    .rejects.toThrow('cancelled')
})

describe('busySessionCount', () => {
  const originalFetch = globalThis.fetch
  const originalToken = process.env.RINGKO_WEB_TOKEN

  function stubFetch(handler: typeof fetch): void {
    globalThis.fetch = handler
  }

  afterEach(() => {
    globalThis.fetch = originalFetch
    if (originalToken === undefined) delete process.env.RINGKO_WEB_TOKEN
    else process.env.RINGKO_WEB_TOKEN = originalToken
  })

  it('counts the sessions that report busy', async () => {
    stubFetch((async () => new Response(JSON.stringify([
      { id: 'a', busy: true },
      { id: 'b' },
      { id: 'c', busy: true },
      null,
      'junk',
    ]), { status: 200 })) as unknown as typeof fetch)
    expect(await busySessionCount('http://127.0.0.1:5198')).toBe(2)
  })

  it('requests the sessions endpoint on the backend origin', async () => {
    let requested = ''
    stubFetch((async (input: RequestInfo | URL) => {
      requested = String(input)
      return new Response('[]', { status: 200 })
    }) as unknown as typeof fetch)
    await busySessionCount('http://127.0.0.1:5198')
    expect(requested).toBe('http://127.0.0.1:5198/api/sessions')
  })

  it('sends the web token only when one is configured', async () => {
    const seen: Array<Record<string, string>> = []
    stubFetch((async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push((init?.headers ?? {}) as Record<string, string>)
      return new Response('[]', { status: 200 })
    }) as unknown as typeof fetch)

    delete process.env.RINGKO_WEB_TOKEN
    await busySessionCount('http://127.0.0.1:5198')
    process.env.RINGKO_WEB_TOKEN = 'secret'
    await busySessionCount('http://127.0.0.1:5198')
    expect(seen).toEqual([{}, { authorization: 'Bearer secret' }])
  })

  it('treats an unreachable or unhappy backend as zero busy sessions', async () => {
    stubFetch((async () => { throw new Error('connection refused') }) as unknown as typeof fetch)
    expect(await busySessionCount('http://127.0.0.1:5198')).toBe(0)

    stubFetch((async () => new Response('nope', { status: 503 })) as unknown as typeof fetch)
    expect(await busySessionCount('http://127.0.0.1:5198')).toBe(0)

    stubFetch((async () => new Response('{"not":"an array"}', { status: 200 })) as unknown as typeof fetch)
    expect(await busySessionCount('http://127.0.0.1:5198')).toBe(0)
  })

  it('skips the request when no backend URL is known', async () => {
    let calls = 0
    stubFetch((async () => { calls += 1; return new Response('[]', { status: 200 }) }) as unknown as typeof fetch)
    expect(await busySessionCount(undefined)).toBe(0)
    expect(await busySessionCount('')).toBe(0)
    expect(calls).toBe(0)
  })
})

describe('requestGracefulStop', () => {
  const originalFetch = globalThis.fetch
  const originalToken = process.env.RINGKO_WEB_TOKEN

  afterEach(() => {
    globalThis.fetch = originalFetch
    if (originalToken === undefined) delete process.env.RINGKO_WEB_TOKEN
    else process.env.RINGKO_WEB_TOKEN = originalToken
  })

  /** A backend whose lifecycle reports `clients` leases and answers stop with `stopStatus`. */
  function stubBackend(clients: number, stopStatus = 200) {
    const calls: Array<{ url: string; method: string; authorization?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, method: init?.method ?? 'GET', ...(headers.authorization === undefined ? {} : { authorization: headers.authorization }) })
      if (url.endsWith('/api/backend')) return new Response(JSON.stringify({ lifecycle: { clients } }), { status: 200 })
      return new Response('{"ok":true}', { status: stopStatus })
    }) as unknown as typeof fetch
    return calls
  }

  it('stops an exclusively owned backend through its own endpoint', async () => {
    const calls = stubBackend(1)
    expect(await requestGracefulStop('http://127.0.0.1:5198')).toBe('accepted')
    expect(calls.map(call => `${call.method} ${call.url.replace('http://127.0.0.1:5198', '')}`)).toEqual([
      'GET /api/backend',
      'POST /api/backend/stop',
    ])
  })

  it('leaves a shared backend running for the other frontends', async () => {
    const calls = stubBackend(3)
    expect(await requestGracefulStop('http://127.0.0.1:5198')).toBe('shared')
    expect(calls).toHaveLength(1)
  })

  it('treats an unknown lifecycle shape as shared', async () => {
    globalThis.fetch = (async () => new Response('{"nope":true}', { status: 200 })) as unknown as typeof fetch
    expect(await requestGracefulStop('http://127.0.0.1:5198')).toBe('shared')
  })

  it('reports a busy backend separately so the caller can fall back', async () => {
    stubBackend(1, 409)
    expect(await requestGracefulStop('http://127.0.0.1:5198')).toBe('busy')
  })

  it('reports an unavailable backend for errors, timeouts and missing URLs', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch
    expect(await requestGracefulStop('http://127.0.0.1:5198')).toBe('unavailable')

    globalThis.fetch = (async () => { throw new Error('connection refused') }) as unknown as typeof fetch
    expect(await requestGracefulStop('http://127.0.0.1:5198')).toBe('unavailable')

    let calls = 0
    globalThis.fetch = (async () => { calls += 1; return new Response('', { status: 200 }) }) as unknown as typeof fetch
    expect(await requestGracefulStop(undefined)).toBe('unavailable')
    expect(await requestGracefulStop('')).toBe('unavailable')
    expect(calls).toBe(0)
  })

  it('sends the web token on both requests', async () => {
    process.env.RINGKO_WEB_TOKEN = 'secret'
    const calls = stubBackend(1)
    await requestGracefulStop('http://127.0.0.1:5198')
    expect(calls).toHaveLength(2)
    expect(calls.every(call => call.authorization === 'Bearer secret')).toBe(true)
  })
})
