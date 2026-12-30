import { Layers, X } from 'lucide-react'
import { useLayoutEffect, type JSX, type RefObject } from 'react'
import { navigateFromRail, returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { hasCustomTitleBar } from './app-window-chrome'
import { desktopPanels } from './compact-web'
import type { CompactWebPanel } from './compact-web-state'
import { RightSidebarToggle } from './RightSidebarToggle'
import { TitlebarLeftControls } from './TitlebarLeftControls'
import type { AppChromeLayout } from './use-app-chrome-layout'
import './compact-desktop.css'

export type DesktopPanelControl = {
  button: RefObject<HTMLButtonElement | null>
  expanded: boolean
  toggle: () => void
}

function WorkspaceName(): JSX.Element | null {
  const workspace = useActiveWorktree()
  const project = useRepoById(workspace?.repoId ?? null)
  if (!workspace) {
    return null
  }
  const name = workspace.displayName
  const repo = project?.displayName
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs font-medium">
      {repo && repo !== name && (
        <>
          <bdi className="truncate text-muted-foreground">{repo}</bdi>
          <span aria-hidden className="text-muted-foreground">
            /
          </span>
        </>
      )}
      <bdi className="truncate">{name}</bdi>
    </span>
  )
}

type Props = {
  layout: AppChromeLayout
  panel: CompactWebPanel
  canNavigate: boolean
  canInspect: boolean
  navTrigger: DesktopPanelControl['button']
  toolsTrigger: DesktopPanelControl['button']
  dismiss: () => void
}

export function CompactDesktopTitlebar({
  layout,
  panel,
  canNavigate,
  canInspect,
  navTrigger,
  toolsTrigger,
  dismiss
}: Props): JSX.Element {
  const t = useTranslate()
  const navigation = panel === 'navigation'
  const tools = panel === 'tools'

  useLayoutEffect(
    () =>
      subscribeAppStoreKeys(['rightSidebarRouteRequestId'], () => {
        desktopPanels.requestTools(useAppStore.getState())
      }),
    []
  )

  return (
    <nav
      className="titlebar shrink-0 gap-1"
      data-build-point-compact-desktop=""
      aria-label={t('buildPoint.web.panels', 'Workspace panels')}
    >
      <div className="flex h-full shrink-0 items-center">
        <TitlebarLeftControls
          layout={{ ...layout, showSidebar: canNavigate, showTitlebarAppName: false }}
          drawer={{
            button: navTrigger,
            expanded: navigation,
            toggle: () => desktopPanels.toggle('navigation')
          }}
        />
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-center">
        {navigation || tools ? (
          <Button
            className="titlebar-no-drag min-w-0 shrink"
            variant="ghost-muted"
            size="toolbar-responsive"
            aria-label={
              tools
                ? t('buildPoint.web.closeTools', 'Close tools')
                : t('buildPoint.web.closeNavigation', 'Close navigation')
            }
            aria-controls={navigation ? 'build-point-navigation' : 'build-point-tools'}
            onClick={dismiss}
          >
            <X aria-hidden />
            <span className="truncate max-[480px]:hidden">{t('common.close', 'Close')}</span>
          </Button>
        ) : !layout.showSidebar ? (
          <Button
            className="titlebar-no-drag min-w-0 shrink"
            variant="ghost-muted"
            size="toolbar-responsive"
            aria-label={t('appRail.workspaces', 'Workspaces')}
            onClick={() => navigateFromRail(() => returnToTerminalView(useAppStore))}
          >
            <Layers aria-hidden />
            <span className="truncate max-[480px]:hidden">
              {t('appRail.workspaces', 'Workspaces')}
            </span>
          </Button>
        ) : layout.workspaceChromeActive ? (
          <WorkspaceName />
        ) : null}
      </div>
      {canInspect && (
        <RightSidebarToggle
          drawer={{
            button: toolsTrigger,
            expanded: tools,
            toggle: () => desktopPanels.toggle('tools')
          }}
        />
      )}
      {hasCustomTitleBar && <div className="window-controls-titlebar-spacer" />}
    </nav>
  )
}
