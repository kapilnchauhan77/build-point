import { useSyncExternalStore } from 'react'
import { isWebClientLocation } from '../platform/web-client-location'
import { compactWebMedia, createWebPanels, type CompactWebPanel } from './compact-web-state'

const web = createWebPanels(
  isWebClientLocation() && typeof window.matchMedia === 'function'
    ? window.matchMedia(compactWebMedia)
    : null
)

export const closeWebPanel = web.close
export const toggleWebPanel = web.toggle

export function useCompactWebPanel(): CompactWebPanel {
  return useSyncExternalStore(web.subscribe, web.snapshot, () => 'wide' as const)
}

const narrow = () => web.snapshot() !== 'wide'

export function useCompactWebViewport(): boolean {
  return useSyncExternalStore(web.subscribe, narrow, () => false)
}
