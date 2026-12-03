/**
 * Bridge the embedding host (a JetBrains tool window) uses to drive the chat
 * composer.
 *
 * A host dispatches one `ringko:host` CustomEvent on this window. Only scripts
 * already running in this document can dispatch it, so the browser's origin
 * boundary still applies: no cross-origin page can reach the composer. Every
 * compose command carries an id so a host that retries for delivery never
 * inserts the same text twice.
 */

/** Event name a host dispatches on `window`. */
export const HOST_BRIDGE_EVENT = 'ringko:host'

/** Global flag a host probes before dispatching, so it can wait for mount. */
export const HOST_BRIDGE_FLAG = '__ringkoHostBridge'

/** Bounds applied to untrusted host payloads. */
export const HOST_BRIDGE_LIMITS = {
  maxTextChars: 65_536,
  maxIdChars: 128,
  maxHandledIds: 64,
} as const

/** A command accepted from the host. */
export type HostCommand =
  | { command: 'compose'; id: string; text: string; submit: boolean }
  | { command: 'new-session' }

declare global {
  interface Window {
    /** Set while a bridge listener is installed. */
    __ringkoHostBridge?: boolean
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSafeId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= HOST_BRIDGE_LIMITS.maxIdChars
    && !value.includes('\0')
}

/**
 * Validate a raw event detail.
 * @param detail untrusted payload from the page.
 * @returns the command, or null when the payload is not acceptable.
 */
export function parseHostCommand(detail: unknown): HostCommand | null {
  if (!isRecord(detail) || typeof detail.command !== 'string') return null
  if (detail.command === 'new-session') return { command: 'new-session' }
  if (detail.command !== 'compose') return null
  if (!isSafeId(detail.id)) return null
  if (typeof detail.text !== 'string' || detail.text.length === 0 || detail.text.length > HOST_BRIDGE_LIMITS.maxTextChars) return null
  return {
    command: 'compose',
    id: detail.id,
    text: detail.text,
    submit: detail.submit === true,
  }
}

/**
 * Append host text to the current draft without destroying what the user typed.
 * @param current existing draft.
 * @param text text supplied by the host.
 * @returns the merged draft.
 */
export function appendToDraft(current: string, text: string): string {
  const base = current.replace(/\s+$/u, '')
  if (base.length === 0) return text
  return `${base}\n${text}`
}

/**
 * Install the host bridge for the lifetime of a component.
 * @param handler receives every validated command, once per compose id.
 * @returns a disposer that removes the listener and clears the flag.
 */
export function installHostBridge(handler: (command: HostCommand) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handled = new Set<string>()
  const listener = (event: Event): void => {
    const command = parseHostCommand((event as CustomEvent<unknown>).detail)
    if (command === null) return
    if (command.command === 'compose') {
      if (handled.has(command.id)) return
      handled.add(command.id)
      while (handled.size > HOST_BRIDGE_LIMITS.maxHandledIds) {
        const oldest = handled.values().next().value
        if (oldest === undefined) break
        handled.delete(oldest)
      }
    }
    try {
      handler(command)
    } catch {
      // A host command must never break the renderer.
    }
  }
  window.addEventListener(HOST_BRIDGE_EVENT, listener)
  window.__ringkoHostBridge = true
  return () => {
    window.removeEventListener(HOST_BRIDGE_EVENT, listener)
    delete window.__ringkoHostBridge
  }
}
