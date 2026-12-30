// A 280px workspace list, 220px tool panel and two 40px rails need 900px
// to leave the workbench its 320px minimum. Height changes include the keyboard.
export const compactWebMedia = '(max-width: 900px)'

export type WebDrawer = 'navigation' | 'tools'
export type CompactWebPanel = WebDrawer | 'closed' | 'wide'

// The saved workspace layout belongs to the host. This state lasts only until this
// browser leaves its narrow layout, even if the desktop sidebars were already open.
export function createWebPanels(media: MediaQueryList | null) {
  let selected: WebDrawer | null = null
  const listeners = new Set<() => void>()
  const snapshot = (): CompactWebPanel => media?.matches ? selected ?? 'closed' : 'wide'
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const resize = () => {
    selected = null
    notify()
  }
  function subscribe(listener: () => void) {
    if (listeners.size === 0) media?.addEventListener('change', resize)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        media?.removeEventListener('change', resize)
        selected = null
      }
    }
  }
  function toggle(next: WebDrawer): boolean {
    if (!media?.matches || !listeners.size) return false
    selected = selected === next ? null : next
    notify()
    return true
  }
  function close(): void {
    if (!selected) return
    selected = null
    notify()
  }
  return { snapshot, subscribe, toggle, close }
}
