import { Layers, Menu, PanelLeft, PanelRight, X } from 'lucide-react'
import { useCallback, useLayoutEffect, useRef, type JSX } from 'react'
import { navigateFromRail, returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import { useAppStore } from '@/store/index'
import { subscribeAppStoreKeys, useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { TitlebarLeftControls } from './TitlebarLeftControls'
import type { AppChromeLayout } from './use-app-chrome-layout'
import { closeWebPanel, toggleWebPanel } from './compact-web'
import type { CompactWebPanel } from './compact-web-state'
import './compact-web.css'

export function compactWebChrome(layout: AppChromeLayout, panel: CompactWebPanel): AppChromeLayout {
  if (panel === 'wide') {
    return layout
  }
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
  // A paired tab first renders a default workspace. Its restored page may be
  // Settings, which has a guarded exit and no workspace list in its rail.
  const ready = useAppStoreKey('persistedUIReady')
  const navigation = panel === 'navigation'
  const tools = panel === 'tools'
  const canNavigate = ready && (layout.showSidebar || layout.appRailVisible)
  const canInspect = ready && layout.showRightSidebarControls
  const navTrigger = useRef<HTMLButtonElement>(null)
  const toolsTrigger = useRef<HTMLButtonElement>(null)
  const dismiss = useCallback(() => {
    const opener = (navigation ? navTrigger : toolsTrigger).current
    closeWebPanel()
    opener?.focus({ preventScroll: true })
  }, [navigation])
  useLayoutEffect(() => {
    if (!navigation && !tools) {
      return
    }
    if ((navigation && !canNavigate) || (tools && !canInspect)) {
      closeWebPanel()
      return
    }
    function escape(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== 'Escape' || event.isComposing) {
        return
      }
      const overlays = document.querySelectorAll(
        '[role="dialog"],[role="alertdialog"],[role="menu"]'
      )
      if (Array.from(overlays).some((overlay) => overlay.getClientRects().length > 0)) {
        return
      }
      event.preventDefault()
      dismiss()
    }
    document.addEventListener('keydown', escape)
    const unsubscribe = subscribeAppStoreKeys(
      [
        'activeView',
        'activeWorktreeId',
        'worktreeNavHistoryIndex',
        'activeTabType',
        'activeTabId',
        'activeFileId',
        'activeBrowserTabId'
      ],
      closeWebPanel
    )
    return () => {
      unsubscribe()
      document.removeEventListener('keydown', escape)
    }
  }, [canInspect, canNavigate, dismiss, navigation, tools])

  if (!ready) {
    return (
      <div
        role="status"
        data-build-point-web-toolbar=""
        className="flex min-h-11 shrink-0 items-center border-b border-border bg-app-canvas text-xs text-muted-foreground"
      >
        <span className="px-2">
          {t('sidebar.startupWorktreeRefresh.loading', 'Loading workspaces…')}
        </span>
      </div>
    )
  }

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
          {layout.showSidebar ? (
            <PanelLeft aria-hidden size={17} />
          ) : (
            <Menu aria-hidden size={17} />
          )}
          {layout.showSidebar
            ? t('buildPoint.web.navigation', 'Navigation')
            : t('buildPoint.web.menu', 'Menu')}
        </button>
      )}
      {navigation || tools ? (
        <button
          type="button"
          aria-label={
            tools
              ? t('buildPoint.web.closeTools', 'Close tools')
              : layout.showSidebar
                ? t('buildPoint.web.closeNavigation', 'Close navigation')
                : t('buildPoint.web.closeMenu', 'Close menu')
          }
          aria-controls={navigation ? 'build-point-navigation' : 'build-point-tools'}
          onClick={dismiss}
        >
          <X aria-hidden size={17} />
          {t('common.close', 'Close')}
        </button>
      ) : !layout.showSidebar ? (
        // Settings, Activity and Space have no worktree list. Use the normal
        // guarded page exit without toggling the owner's saved sidebar.
        <button
          type="button"
          onClick={() => navigateFromRail(() => returnToTerminalView(useAppStore))}
        >
          <Layers aria-hidden size={17} />
          {t('appRail.workspaces', 'Workspaces')}
        </button>
      ) : (
        <div className="flex h-11 min-w-0 items-center justify-center">
          <TitlebarLeftControls
            layout={{ ...layout, showSidebar: false, showTitlebarAppName: false }}
          />
        </div>
      )}
      {canInspect && (
        <button
          type="button"
          ref={toolsTrigger}
          aria-expanded={tools}
          aria-controls={tools ? 'build-point-tools' : undefined}
          onClick={() => toggleWebPanel('tools')}
        >
          <PanelRight aria-hidden size={17} />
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
