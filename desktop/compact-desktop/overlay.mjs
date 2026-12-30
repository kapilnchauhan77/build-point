import { readFileSync } from "node:fs";

const root = "src/renderer/src/";
const chrome = root + "app-shell/chrome/";

// Reuse the temporary, mutually exclusive drawers from compact-web. Keep the
// desktop titlebar outside the frame so the workbench never changes parents.
export function prepareCompactDesktop({ edit, write, read }) {
  for (const file of ["CompactDesktopTitlebar.tsx", "desktop-panels.ts", "compact-desktop.css"]) {
    write(chrome + file, readFileSync(new URL(file, import.meta.url), "utf8"));
  }

  // Keep the first browser preview clear. The annotation button still offers
  // the tooltip, palette and context menu. Don't consume a profile hint.
  edit(root + "components/browser-pane/assemble-chrome/toolbar/browser-annotate-tool-button.tsx", [
    ["  const { showHint, dismissHint } = useMarkupDrawHintState(\n    markup.canShowDiscoveryHint,\n    !markup.disabled && !markup.active\n  )",
      "  const { showHint, dismissHint } = useMarkupDrawHintState(\n    false,\n    !markup.disabled && !markup.active\n  )"],
  ]);

  edit(chrome + "compact-web-state.ts", [
    ["  return { snapshot, subscribe, toggle, close }", `  function setMedia(next: MediaQueryList): void {
    const wasCompact = media?.matches
    if (listeners.size) {
      media?.removeEventListener('change', resize)
    }
    media = next
    if (listeners.size) {
      media.addEventListener('change', resize)
    }
    if (wasCompact !== next.matches) {
      resize()
    }
  }
  return { snapshot, subscribe, toggle, close, setMedia }`],
  ]);
  edit(chrome + "compact-web.ts", [
    ["import { useSyncExternalStore }", "import { useLayoutEffect, useSyncExternalStore }"],
    ["import { isWebClientLocation }", `import { createDesktopPanels } from './desktop-panels'
import { isWebClientLocation }`],
    ["export const closeWebPanel = web.close", `export const desktopPanels = createDesktopPanels(
  web,
  !isWebClientLocation() && typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? (query) => window.matchMedia(query)
    : null
)

export const isDesktopWindow = desktopPanels.enabled

export function useDesktopPanelWidths(list: number, tools: number, rails: number): void {
  useLayoutEffect(() => desktopPanels.reservePanels(list, tools, rails), [list, tools, rails])
}

export function useDesktopPanel(): CompactWebPanel {
  return useSyncExternalStore(web.subscribe, desktopPanels.snapshot, () => 'wide' as const)
}

export const closeWebPanel = web.close`],
  ]);
  edit(chrome + "use-app-chrome-layout.ts", [
    ["import { useCompactWebViewport }", `import { selectRightSidebarActivityBarWidth } from '@/components/right-sidebar/layout/right-sidebar-width'
import { useCompactWebViewport, useDesktopPanelWidths }`],
    ["  const appRailWidth = workspaceWindowMode ? 0 : rawAppRailWidth", `  const appRailWidth = workspaceWindowMode ? 0 : rawAppRailWidth
  const toolsRailWidth = useAppStore(selectRightSidebarActivityBarWidth)
  const toolsWidth = useAppStoreKey('rightSidebarWidth')
  useDesktopPanelWidths(sidebarWidth, toolsWidth, appRailWidth + toolsRailWidth)`],
  ]);
  edit(chrome + "CompactWebToolbar.tsx", [
    ["import { closeWebPanel, toggleWebPanel }", `import { CompactDesktopTitlebar } from './CompactDesktopTitlebar'
import { closeWebPanel, isDesktopWindow, toggleWebPanel }`],
    ["  if (!ready) {", `  if (isDesktopWindow) {
    return (
      <CompactDesktopTitlebar
        layout={layout}
        panel={panel}
        canNavigate={canNavigate}
        canInspect={canInspect}
        navTrigger={navTrigger}
        toolsTrigger={toolsTrigger}
        dismiss={dismiss}
      />
    )
  }

  if (!ready) {`],
    ['      data-build-point-backdrop=""', `      data-build-point-backdrop=""
      data-paints-over-native-views={isDesktopWindow ? '' : undefined}`],
  ]);

  // Retain platform insets, native menus, badge counts, hover preloads, keyboard
  // hints and focus handoffs. Only the two compact header controls use drawers.
  edit(chrome + "TitlebarLeftControls.tsx", [
    ["import { useCallback,", `import type { DesktopPanelControl } from './CompactDesktopTitlebar'
import { useCallback,`],
    ["export function TitlebarLeftControls({ layout }: { layout: AppChromeLayout }): React.JSX.Element {",
      `export function TitlebarLeftControls({
  layout,
  drawer
}: {
  layout: AppChromeLayout
  drawer?: DesktopPanelControl
}): React.JSX.Element {`],
    ["  const sidebarToggleRef = useCallback((node: HTMLButtonElement | null) => {",
      `  const drawerButton = drawer?.button
  const sidebarToggleRef = useCallback((node: HTMLButtonElement | null) => {
    if (drawerButton) {
      drawerButton.current = node
    }`],
    ["  }, [])\n  useTitlebarControlFocusHandoff", "  }, [drawerButton])\n  useTitlebarControlFocusHandoff"],
    ["                ref={sidebarToggleRef}", `                ref={sidebarToggleRef}
                aria-expanded={drawer?.expanded}
                aria-controls={drawer?.expanded ? 'build-point-navigation' : undefined}`],
    ["                {...keepPaneFocusPressProps}\n                aria-label={t('auto.App.e4b9e7dff7'",
     "                {...(drawer ? {} : keepPaneFocusPressProps)}\n                aria-label={t('auto.App.e4b9e7dff7'"],
    ["                  if (!showWorkspaceListThen(useAppStore)) {", `                  if (drawer) {
                    drawer.toggle()
                  } else if (!showWorkspaceListThen(useAppStore)) {`],
  ]);
  edit(chrome + "RightSidebarToggle.tsx", [
    ["import { memo,", `import type { DesktopPanelControl } from './CompactDesktopTitlebar'
import { memo,`],
    ["memo(function RightSidebarToggle(): React.JSX.Element {", `memo(function RightSidebarToggle({
  drawer
}: {
  drawer?: DesktopPanelControl
}): React.JSX.Element {`],
    ["  const open = useAppStoreKey('rightSidebarOpen')", `  const savedOpen = useAppStoreKey('rightSidebarOpen')
  const open = drawer?.expanded ?? savedOpen`],
    ["            {...keepPaneFocusPressProps}", "            {...(drawer ? {} : keepPaneFocusPressProps)}"],
    ["            onClick={toggleRightSidebar}", `            ref={drawer?.button}
            aria-expanded={drawer?.expanded}
            aria-controls={drawer?.expanded ? 'build-point-tools' : undefined}
            onClick={drawer?.toggle ?? toggleRightSidebar}`],
  ]);

  // The header already clears the window controls. Put the tool tabs in the
  // drawer's first row instead of adding a second window-controls row.
  const panel = "  const webPanel = useCompactWebPanel()\n  const compact = webPanel !== 'wide'\n";
  edit(root + "components/right-sidebar/RightSidebar.tsx", [
    [panel, ""],
    ["  const hasDesktopWindowChrome = shouldRenderDesktopWindowChrome(", panel +
      "  const hasDesktopWindowChrome = !compact && shouldRenderDesktopWindowChrome("],
  ]);
  // The compact desktop already has a persistent toggle above the drawer.
  for (const file of ["components/right-sidebar/RightSidebar.tsx", "app-shell/AppWorkspaceShellLazyHosts.tsx"]) {
    edit(root + file, [
      ["import { closeWebPanel, useCompactWeb", "import { closeWebPanel, isDesktopWindow, useCompactWeb"],
      file.endsWith("RightSidebar.tsx")
        ? ["  const closeButton = rightSidebarOpen ? (", "  const closeButton = rightSidebarOpen && !(compact && isDesktopWindow) ? ("]
        : ["  const closeButton = (", "  const closeButton = compact && isDesktopWindow ? null : ("],
    ]);
  }
  // The mounted Files tree, its keyboard scope, and SCM also use visibility
  // to gate their work. A saved closed sidebar must not yield an empty drawer.
  for (const file of [
    "file-explorer/panel/FileExplorer.tsx",
    "file-explorer/selection/useFileExplorerKeys.ts",
    "file-explorer/watching/useFileExplorerWatch.ts",
    "source-control/listing/use-worktree-context.ts",
  ]) {
    const path = root + "components/right-sidebar/" + file;
    const saved = file.startsWith("source-control")
      ? "useSourceControlState((s) => s.rightSidebarOpen)"
      : "useAppStoreKey('rightSidebarOpen')";
    edit(path, [
      ["  const rightSidebarOpen = " + saved, `  const panel = useDesktopPanel()
  const savedOpen = ${saved}
  const rightSidebarOpen = panel === 'wide' ? savedOpen : panel === 'tools'`],
    ]);
    if (file.endsWith("useFileExplorerKeys.ts")) {
      edit(path, [
        ["  const rightSidebarTab = useAppStoreKey('rightSidebarTab')",
          `  const savedTab = useAppStoreKey('rightSidebarTab')
  const rightSidebarTab = panel === 'tools' ? 'explorer' : savedTab`],
      ]);
    }
    write(path, "import { useDesktopPanel } from '@/app-shell/chrome/compact-web'\n" + read(path));
  }
  // The companion sheets normally start beside a docked list. A floating
  // list reserves no width, otherwise only 225px remains in a 545px tile.
  for (const file of [
    "components/dashboard/AgentDashboardDrawer.tsx",
    "components/sidebar/workspace-board/surface/WorkspaceKanbanSheet.tsx",
  ]) {
    const path = root + file;
    edit(path, [
      ["  const railWidth = useAppStore(selectAppRailWidth)", `  const docked = useDesktopPanel() === 'wide'
  const railWidth = useAppStore(selectAppRailWidth)`],
      ["resolveSidebarDrawerLeftEdge({\n    sidebarOpen,\n    sidebarWidth,\n    railWidth",
       `resolveSidebarDrawerLeftEdge({
    sidebarOpen: docked && sidebarOpen,
    sidebarWidth,
    railWidth: docked ? railWidth : 0`],
    ]);
    write(path, "import { useDesktopPanel } from '@/app-shell/chrome/compact-web'\n" + read(path));
  }
  edit(root + "app-shell/app-commands/agent-dashboard-command.ts", [
    ["import { resolveAgentDashboardMode }", `import { desktopPanels } from '../chrome/compact-web'
import { showsWorkspaceSidebarForView } from '@/components/app-rail/app-rail-layout'
import { resolveAgentDashboardMode }`],
    ["  const nextOpen = !state.agentDashboardDrawerOpen", `  const nextOpen = !state.agentDashboardDrawerOpen
  if (nextOpen && showsWorkspaceSidebarForView(state.activeView) && desktopPanels.reveal('navigation')) {
    state.setAgentDashboardDrawerOpen(true)
    return
  }`],
  ]);
  // Menu accelerators have their own dispatcher on desktop. Keep browser
  // address-bar priority and plugin overrides ahead of the drawer handlers.
  edit(root + "app-shell/app-commands/settings-sidebar-ipc-bridge.ts", [
    ["import { canShowRightSidebarForView }", `import { desktopPanels } from '../chrome/compact-web'
import { canShowRightSidebarForView }`],
    ["    if (!showWorkspaceListThen(useAppStore)) {",
      "    if (!desktopPanels.toggle('navigation') && !showWorkspaceListThen(useAppStore)) {"],
    ["  runBuiltInOrReplacement('sidebar.right.toggle', () => store.toggleRightSidebar())",
      `  runBuiltInOrReplacement('sidebar.right.toggle', () => {
    if (!desktopPanels.toggle('tools')) {
      store.toggleRightSidebar()
    }
  })`],
  ]);
  edit(root + "app-shell/app-commands/app-command-handlers.ts", [
    ["import { toggleWebPanel }", "import { desktopPanels, toggleWebPanel }"],
    ["          if (nextShowSleeping) {", "          if (nextShowSleeping && !desktopPanels.reveal('navigation')) {"],
    ["          if (expanding) {", "          if (expanding && !desktopPanels.reveal('navigation')) {"],
    ["          useAppStore.getState().setSidebarOpen(true)", `          if (!desktopPanels.reveal('navigation')) {
            useAppStore.getState().setSidebarOpen(true)
          }`],
  ]);
}
