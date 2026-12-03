import * as React from "react"

const MOBILE_BREAKPOINT = 768
const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(MOBILE_QUERY)
  media.addEventListener("change", onChange)
  return () => media.removeEventListener("change", onChange)
}

function snapshot(): boolean {
  return window.matchMedia(MOBILE_QUERY).matches
}

/** Track the mobile breakpoint through an external store instead of a state-syncing effect. */
export function useIsMobile(): boolean {
  return React.useSyncExternalStore(subscribe, snapshot, () => false)
}
