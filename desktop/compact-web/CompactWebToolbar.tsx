import { PanelLeft, PanelRight, X } from 'lucide-react'
import { useLayoutEffect, useRef, type JSX } from 'react'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { TitlebarLeftControls } from './TitlebarLeftControls'
import type { AppChromeLayout } from './use-app-chrome-layout'
import { closeWebPanel, toggleWebPanel } from './compact-web'
import type { CompactWebPanel } from './compact-web-state'
import './compact-web.css'

export function compactWebChrome(layout: AppChromeLayout, panel: CompactWebPanel): AppChromeLayout {
  if (panel === 'wide') return layout
  return {
    ...layout,
    appRailWidth: 0,
    listHiddenByRailPage: false,
    leftTitlebarChromeLayout: { shouldMount: false, isFloating: false },
    stackedSidebarOpen: false,
    sidebarOpen: panel === 'navigation' && layout.showSidebar,
    rightSidebarOpen: panel === 'tools' && layout.showRightSidebarControls
  }
}

export function CompactWebToolbar({
  panel,
  layout
}: {
  panel: CompactWebPanel
  layout: AppChromeLayout
}): JSX.Element {
  const t = useTranslate()
  const navigation = panel === 'navigation'
  const tools = panel === 'tools'
  const canNavigate = layout.showSidebar || layout.appRailVisible
  const canInspect = layout.showRightSidebarControls
  const navTrigger = useRef<HTMLButtonElement>(null)
  const toolsTrigger = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!navigation && !tools) return
    if ((navigation && !canNavigate) || (tools && !canInspect)) {
      closeWebPanel()
      return
    }
    const opener = (navigation ? navTrigger : toolsTrigger).current
    function escape(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== 'Escape' || event.isComposing) return
      const overlays = document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"]')
      if (Array.from(overlays).some((overlay) => overlay.getClientRects().length > 0)) return
      event.preventDefault()
      closeWebPanel()
      opener?.focus({ preventScroll: true })
    }
    document.addEventListener('keydown', escape)
    const unsubscribe = subscribeAppStoreKeys(
      [
        'activeView', 'activeWorktreeId', 'worktreeNavHistoryIndex', 'activeTabType',
        'activeTabId', 'activeFileId', 'activeBrowserTabId'
      ],
      closeWebPanel
    )
    return () => {
      unsubscribe()
      document.removeEventListener('keydown', escape)
    }
  }, [canInspect, canNavigate, navigation, tools])

  return (
    <nav
      className="flex shrink-0 items-center justify-between gap-1 border-b border-border bg-app-canvas px-1"
      aria-label={t('buildPoint.web.panels', 'Workspace panels')}
      data-build-point-web-toolbar=""
    >
      {canNavigate && (
        <button
          type="button"
          ref={navTrigger}
          aria-expanded={navigation}
          aria-controls={navigation ? 'build-point-navigation' : undefined}
          onClick={() => toggleWebPanel('navigation')}
        >
          {navigation ? <X aria-hidden size={17} /> : <PanelLeft aria-hidden size={17} />}
          {t('buildPoint.web.navigation', 'Navigation')}
        </button>
      )}
      <div className="flex h-11 min-w-0 items-center justify-center">
        <TitlebarLeftControls layout={{ ...layout, showSidebar: false, showTitlebarAppName: false }} />
      </div>
      {canInspect && (
        <button
          type="button"
          ref={toolsTrigger}
          aria-expanded={tools}
          aria-controls={tools ? 'build-point-tools' : undefined}
          onClick={() => toggleWebPanel('tools')}
        >
          {tools ? <X aria-hidden size={17} /> : <PanelRight aria-hidden size={17} />}
          {t('buildPoint.web.tools', 'Tools')}
        </button>
      )}
    </nav>
  )
}

export function CompactWebBackdrop(): JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-build-point-backdrop=""
      aria-label={t('buildPoint.web.closePanel', 'Close panel')}
      onClick={closeWebPanel}
      className="absolute inset-0 z-30 bg-black/30"
    />
  )
}
