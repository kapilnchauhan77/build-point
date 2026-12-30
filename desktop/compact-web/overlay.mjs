import { readFileSync } from "node:fs";

const root = "src/renderer/src/";
const chrome = "app-shell/chrome/";
const controls = "@/app-shell/chrome/compact-web";

// Project the saved shell onto a narrow paired browser. Never toggle a saved
// preference to change the size, open state or tab of a temporary drawer.
export function prepareCompactWeb({ edit, write, read }) {
  for (const file of ["compact-web-state.ts", "compact-web.ts", "CompactWebToolbar.tsx", "compact-web.css"]) {
    write(root + chrome + file, readFileSync(new URL(file, import.meta.url), "utf8"));
  }
  function patch(file, names, pairs, extra = "") {
    const path = root + file;
    edit(path, pairs);
    write(path, "import { " + names + " } from '" + controls + "'\n" + extra + read(path));
  }

  patch("app-shell/AppWorkspaceShell.tsx", "useCompactWebPanel", [
    ["  const { layout, floatingWorkspace } = props", `  const { floatingWorkspace } = props
  const webPanel = useCompactWebPanel()
  const compact = webPanel !== 'wide'
  const hasDrawer = webPanel === 'navigation' || webPanel === 'tools'
  const layout = compactWebChrome(props.layout, webPanel)`],
    ['      <div\n        className="app-shell-frame', `      {compact && <CompactWebToolbar panel={webPanel} layout={layout} />}
      <div
        data-build-point-web-panel={compact ? webPanel : undefined}
        className="app-shell-frame`],
    ["        {/* Keep the non-workspace titlebar", `        {hasDrawer && <CompactWebBackdrop />}
        {/* Keep the non-workspace titlebar`],
    ["{!layout.leftTitlebarChromeLayout.shouldMount ? (", `{compact && layout.activeView === 'activity' ? (
            <div className="titlebar">{titlebarMainStrip}</div>
          ) : null}
          {!compact && !layout.leftTitlebarChromeLayout.shouldMount ? (`],
    ['            <div className="flex flex-1 min-w-0 min-h-0 overflow-clip" data-shell-card-slot="">', `            <div
              className="flex flex-1 min-w-0 min-h-0 overflow-clip"
              data-shell-card-slot=""
              inert={hasDrawer || undefined}
            >`],
    ["{showsFloatingRightSidebarToggle(layout) && (", "{!compact && showsFloatingRightSidebarToggle(layout) && ("],
    ["{floatingWorkspace.showToggleButton &&", "{!hasDrawer &&\n        floatingWorkspace.showToggleButton &&"],
  ], "import { CompactWebToolbar, CompactWebBackdrop, compactWebChrome } from './chrome/CompactWebToolbar'\n");

  patch(chrome + "use-app-chrome-layout.ts", "useCompactWebViewport", [
    ["  const workspaceWindowMode = isSingleWorkspaceWindow()", "  const compact = useCompactWebViewport()\n  const workspaceWindowMode = isSingleWorkspaceWindow()"],
    ["  }, [sidebarOpen, rightSidebarOpen, appRailWidth])", "  }, [sidebarOpen, rightSidebarOpen, appRailWidth, compact])"],
    ["    leftTitlebarChromeLayout.isFloating,\n    sidebarOpen,", "    leftTitlebarChromeLayout.isFloating,\n    compact,\n    sidebarOpen,"],
    [
      `  const effectiveCollapsedSidebarHeaderWidth = Math.max(
    0,
    collapsedSidebarHeaderWidth - appRailWidth
  )`,
      `  const effectiveCollapsedSidebarHeaderWidth = compact
    ? 0
    : Math.max(0, collapsedSidebarHeaderWidth - appRailWidth)`,
    ],
  ]);
  patch("components/tab-group/panel/TabGroupHeaderStrip.tsx", "useCompactWebViewport", [
    ["  const reserveRightTitlebarSpace = reserveClosedExplorerToggleSpace && !rightSidebarOpen", `  const compact = useCompactWebViewport()
  const reserveRightTitlebarSpace = reserveClosedExplorerToggleSpace && !rightSidebarOpen && !compact`],
  ]);

  // Keep assigned shortcuts and command-palette toggles on the same temporary
  // drawer state as the touch controls. Desktop actions keep their old paths.
  patch("app-shell/app-commands/app-command-handlers.ts", "toggleWebPanel", [
    ["        claim('sidebar.left.toggle', () => {", `        claim('sidebar.left.toggle', () => {
          if (toggleWebPanel('navigation')) return`],
    ["? claim('sidebar.right.toggle', () => actions.toggleRightSidebar())", `? claim('sidebar.right.toggle', () => {
              if (!toggleWebPanel('tools')) actions.toggleRightSidebar()
            })`],
  ]);

  edit(root + chrome + "AppShellLeftColumn.tsx", [
    ['      data-app-left-column=""', `      id="build-point-navigation"
      data-app-left-column=""
      data-build-point-rail-only={railOn && !layout.showSidebar ? '' : undefined}`],
  ]);

  // On touch screens an off-edge, hover-only rail is inaccessible. Dock
  // it within the temporary menu, leaving the host's auto-hide choice alone.
  patch("components/app-rail/AppRailFrame.tsx", "useCompactWebViewport", [
    ["  autoHide,\n  divider,", "  autoHide: requestedAutoHide,\n  divider,"],
    ["  const navRef = useRef<HTMLElement | null>(null)", `  const compactWeb = useCompactWebViewport()
  const autoHide = requestedAutoHide && !compactWeb
  const navRef = useRef<HTMLElement | null>(null)`],
    ["        <AppRailHideHandle autoHide={autoHide} />",
     "        {!compactWeb && <AppRailHideHandle autoHide={autoHide} />}"],
  ]);

  // A second press on the active rail item closes this drawer. Neither
  // opening the list from another page nor closing it changes sidebarOpen.
  patch("components/app-rail/AppRail.tsx", "closeWebPanel, useCompactWebViewport", [
    ["  const autoHide = useAppStore(selectAppRailAutoHide)", `  const closeDrawer = useCompactWebViewport() ? closeWebPanel : undefined
  const autoHide = useAppStore(selectAppRailAutoHide)`],
    ["activateListRailItem(useAppStore, 'workspaces')", "activateListRailItem(useAppStore, 'workspaces', closeDrawer)"],
    ["              onClick={() => navigateFromRail(() => activateListRailItem(useAppStore, 'activity'))}",
      `              onClick={() =>
                navigateFromRail(() => activateListRailItem(useAppStore, 'activity', closeDrawer))
              }`],
  ]);
  edit(root + "components/app-rail/app-rail-navigation.ts", [
    ["export function activateListRailItem(store: RailNavigationStore, item: ListRailItemId): void {",
      `export function activateListRailItem(
  store: RailNavigationStore,
  item: ListRailItemId,
  closeDrawer?: () => void
): void {`],
    ["    getState().toggleSidebar()", `    if (closeDrawer) {
      closeDrawer()
      return
    }
    getState().toggleSidebar()`],
    ["  if (!getState().sidebarOpen) {", "  if (!closeDrawer && !getState().sidebarOpen) {"],
  ]);

  // The unified thread source pauses when the saved desktop list is closed.
  // Follow the temporary list's visibility too, retaining all project filters.
  patch("components/sidebar/threads/unified/UnifiedThreadsHost.tsx", "useCompactWebPanel", [
    ["import { selectWorkspaceListShown }", `import {
  selectWorkspaceListShown,
  showsWorkspaceSidebarForView
}`],
    ["function useUnifiedThreadSources() {", `function useUnifiedThreadSources() {
  const panel = useCompactWebPanel()`],
    ["      selectWorkspaceListShown(state) &&", `      (panel === 'wide'
        ? selectWorkspaceListShown(state)
        : panel === 'navigation' && showsWorkspaceSidebarForView(state.activeView)) &&`],
  ]);

  // A paired browser can restore Settings from the host at launch. Keep
  // the native unsaved-edit prompt and make the real exit discoverable.
  patch("components/settings/navigation/SettingsHeader.tsx", "useCompactWebViewport", [
    ["  const scrolled = useIsScrolledPastTop(scrollElement)", `  const compactWeb = useCompactWebViewport()
  const scrolled = useIsScrolledPastTop(scrollElement)`],
    [`          <Button variant="ghost-muted" size="icon-sm" onClick={onClose} aria-label={closeLabel}>
            <X />`, `          <Button
            variant="ghost-muted"
            size={compactWeb ? 'toolbar' : 'icon-sm'}
            className={compactWeb ? 'h-11 min-w-11 max-w-[42vw] px-2' : undefined}
            onClick={onClose}
            aria-label={closeLabel}
          >
            <X />
            {compactWeb && <span className="truncate">{closeLabel}</span>}`],
  ]);

  patch("components/sidebar/index.tsx", "useCompactWebPanel", [
    ["  const sidebarOpen = useAppStore(selectWorkspaceListOpen)", `  const panel = useCompactWebPanel()
  const savedListOpen = useAppStore(selectWorkspaceListOpen)
  const sidebarOpen = panel === 'wide' ? savedListOpen : panel === 'navigation'`],
    ["  const rowsMounted = useAppStoreKey('sidebarOpen')", "  const rowsMounted = useAppStoreKey('sidebarOpen') || panel !== 'wide'"],
    ["  const hiddenByRailPage = useAppStore(selectRailPageHidesWorkspaceList)", "  const hiddenByRailPage = useAppStore(selectRailPageHidesWorkspaceList) && panel === 'wide'"],
    ["        {sidebarOpen && (\n          <SidebarResizeSeam", "        {sidebarOpen && panel === 'wide' && (\n          <SidebarResizeSeam"],
  ]);

  // Both the live panel and its lazy shell have a close button and a resizer.
  const rightClose = [
    "  const toggleRightSidebar = appStoreActions.toggleRightSidebar",
    "  const toggleRightSidebar = compact ? closeWebPanel : appStoreActions.toggleRightSidebar",
  ];
  const rightId = [
    "        data-right-sidebar-open=",
    '        id="build-point-tools"\n        data-build-point-tools=""\n        data-right-sidebar-open=',
  ];
  patch("components/right-sidebar/RightSidebar.tsx", "closeWebPanel, useCompactWebPanel", [
    ["  const rightSidebarOpen = useAppStoreKey('rightSidebarOpen')", `  const webPanel = useCompactWebPanel()
  const compact = webPanel !== 'wide'
  const savedRightOpen = useAppStoreKey('rightSidebarOpen')
  const rightSidebarOpen = compact ? webPanel === 'tools' : savedRightOpen`],
    rightClose, rightId,
    ["    s.rightSidebarOpen && !creatingWorktree ?", "    rightSidebarOpen && !creatingWorktree ?"],
    ["    enabled: rightSidebarOpen,", "    enabled: rightSidebarOpen && !compact,"],
    ["        {rightSidebarOpen ? (\n          <RightSidebarResizeHandle", "        {rightSidebarOpen && !compact ? (\n          <RightSidebarResizeHandle"],
  ]);
  patch("app-shell/AppWorkspaceShellLazyHosts.tsx", "closeWebPanel, useCompactWebViewport", [
    ["  const savedWidth = useAppStoreKey('rightSidebarWidth')", "  const compact = useCompactWebViewport()\n  const savedWidth = useAppStoreKey('rightSidebarWidth')"],
    rightClose, rightId.map(line => line.replaceAll("        ", "      ")),
    ["      <RightSidebarResizeHandle\n", "      {!compact && <RightSidebarResizeHandle\n"],
    ["        onWidthChange={setRightSidebarWidth}\n      />", "        onWidthChange={setRightSidebarWidth}\n      />}"],
  ]);
  edit(root + chrome + "RightSidebarToggle.tsx", [
    ['            className="sidebar-toggle relative mr-2"', '            data-build-point-desktop-toggle=""\n            className="sidebar-toggle relative mr-2"'],
  ]);

  // The normal Explorer action also persists rightSidebarOpen. Use a temporary
  // visible tab while browsing the drawer, preserving the desktop route.
  patch("components/right-sidebar/activity-bar/use-right-sidebar-tab-routing.ts", "useCompactWebViewport", [
    ["import { useEffect, useRef } from 'react'", "import { useEffect, useRef, useState } from 'react'"],
    ["  const { effectiveTab, normalizedActiveTab, rightSidebarTab, rightSidebarRouteRequestId, choice } =", "  const { effectiveTab: savedTab, normalizedActiveTab, rightSidebarTab, rightSidebarRouteRequestId, choice } ="],
    ["  const setRightSidebarTab = appStoreActions.setRightSidebarTab", `  const compact = useCompactWebViewport()
  const [drawerTab, setDrawerTab] = useState<ActiveRightSidebarTab | null>(null)
  const effectiveTab =
    compact && drawerTab && items.visibleItems.some((item) => item.id === drawerTab)
      ? drawerTab
      : savedTab
  useEffect(() => {
    setDrawerTab(null)
  }, [compact, activeFolderWorkspaceKey, rightSidebarRouteRequestId])
  const setRightSidebarTab = appStoreActions.setRightSidebarTab`],
    ["    if (!activeFolderWorkspaceKey) {", "    if (compact || !activeFolderWorkspaceKey) {"],
    ["  }, [activeFolderWorkspaceKey, effectiveTab, choice,", "  }, [compact, activeFolderWorkspaceKey, effectiveTab, choice,"],
    ["    if (tab === 'explorer') {", `    if (compact) {
      setDrawerTab(tab)
      return
    }
    if (tab === 'explorer') {`],
  ]);

  // Hold tour requests at their gate. Do not mark UI education as dismissed,
  // interacted with or seen because a phone lacks space for an anchored popover.
  patch("components/contextual-tours/use-contextual-tour.ts", "useCompactWebViewport", [
    ["    interactionActive = enabled,", "    interactionActive: requestedInteraction = enabled,"],
    ["    held = false,", "    held: requestedHold = false,"],
    ["  const requestContextualTour = appStoreActions.requestContextualTour", `  const compact = useCompactWebViewport()
  const held = compact || requestedHold
  const interactionActive = !compact && requestedInteraction
  const requestContextualTour = appStoreActions.requestContextualTour`],
  ]);
  patch("app-shell/AppRootSurfaces.tsx", "useCompactWebViewport", [
    ["  const activeContextualTourId = useAppStoreKey('activeContextualTourId')", "  const compact = useCompactWebViewport()\n  const activeContextualTourId = useAppStoreKey('activeContextualTourId')"],
    ["      {activeContextualTourId !== null && (", "      {!compact && activeContextualTourId !== null && ("],
  ]);
}
