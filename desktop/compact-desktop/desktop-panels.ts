import type { AppState } from '@/store/types'
import type { CompactWebPanel, WebDrawer, createWebPanels } from './compact-web-state'

type Route = Pick<
  AppState,
  'activeView' | 'activeWorktreeId' | 'persistedUIReady' | 'rightSidebarRouteWorktreeId'
>

const READING_WIDTH = 520
const LARGE_DESKTOP_WIDTH = 1280

export function createDesktopPanels(
  panels: ReturnType<typeof createWebPanels>,
  media: ((query: string) => MediaQueryList) | null
) {
  let limit = 0
  const snapshot = (): CompactWebPanel => (media ? panels.snapshot() : 'wide')

  function reservePanels(list: number, tools: number, rails: number): void {
    if (!media) {
      return
    }
    // Keep the narrow layout's existing floor. At medium widths, budget for both
    // saved panels, even when closed: showing a drawer must never move its breakpoint.
    const floor = Math.max(280, Math.ceil(list)) + 220 + 80 + 320
    const readable = Math.ceil(list + Math.max(220, tools) + rails + READING_WIDTH)
    // A large saved Tools width can be up to 4000px. Restore the stock clamp
    // and resize handles on large desktops so that width can still be adjusted.
    const next = Math.max(floor, Math.min(readable, LARGE_DESKTOP_WIDTH) - 1)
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

  reservePanels(280, 280, 80)
  return { enabled: Boolean(media), snapshot, reservePanels, toggle, reveal, requestTools }
}
