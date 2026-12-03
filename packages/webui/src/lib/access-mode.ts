import type { AccessMode } from '@/api'

/** Switching into full access is a security boundary and needs a second confirmation. */
export function requiresFullAccessConfirmation(current: AccessMode, next: AccessMode): boolean {
  return next === 'full' && current !== 'full'
}
