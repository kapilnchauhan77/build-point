import type { AppState } from '@/store/types'
import type { CompactWebPanel, WebDrawer, createWebPanels } from './compact-web-state'

type Route = Pick<
  AppState,
  'activeView' | 'activeWorktreeId' | 'persistedUIReady' | 'rightSidebarRouteWorktreeId'
>

export function createDesktopPanels(
  panels: ReturnType<typeof createWebPanels>,
  media: ((query: string) => MediaQueryList) | null
) {
  let limit = 0
  const snapshot = (): CompactWebPanel => (media ? panels.snapshot() : 'wide')

  function reserveList(width: number): void {
    if (!media) {
      return
    }
    // Stock clamps Tools to 220px. Keep two 40px rails and the workbench's 320px minimum.
    const next = Math.max(280, Math.ceil(width)) + 220 + 80 + 320
    if (limit === next) {
      return
    }
    limit = next
    panels.setMedia(media(`(max-width: ${limit}px)`))
  }

  function toggle(panel: WebDrawer): boolean {
    return snapshot() !== 'wide' && panels.toggle(panel)
  }

  function reveal(panel: WebDrawer): boolean {
    return snapshot() === panel || toggle(panel)
  }

  // Files from a dock, search, and Reveal in Explorer can request an already-open saved panel.
  function requestTools(state: Route): void {
    if (state.activeView !== 'terminal' || !state.persistedUIReady) {
      return
    }
    if (
      state.rightSidebarRouteWorktreeId &&
      state.rightSidebarRouteWorktreeId !== state.activeWorktreeId
    ) {
      return
    }
    reveal('tools')
  }

  reserveList(280)
  return { enabled: Boolean(media), snapshot, reserveList, toggle, reveal, requestTools }
}
