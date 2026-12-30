// No browser or host. Exercise the staged toolbar with the real rail navigation
// and Settings discard guard, including a slow first paired-page restore.
import assert from "node:assert/strict";
import { compileFunction } from "node:vm";

export async function verifyToolbar(read, esbuild) {
  let ready = false, panel = "closed", keydown, selection, cleanup, focused;
  const state = {
    activeView: "terminal", sidebarOpen: false, sidebarBody: "workspaces",
    worktreeNavHistory: [], worktreeNavHistoryIndex: -1,
    closeSettingsPage() { this.activeView = "terminal"; },
    closeSpacePage() { this.activeView = "terminal"; },
    closeActivityPage() { this.activeView = "terminal"; },
    toggleSidebar() { this.sidebarOpen = !this.sidebarOpen; },
    setSidebarOpen(value) { this.sidebarOpen = value; },
    setSidebarBody(value) { this.sidebarBody = value; },
  };
  const store = { getState: () => state };
  const events = {
    addEventListener(type, handler) { assert.equal(type, "keydown"); keydown = handler; },
    removeEventListener() { keydown = null; },
    querySelectorAll: () => [],
  };
  const close = () => { panel = "closed"; };
  const jsx = (type, props) => ({ type, ...props });
  const modules = {
    react: {
      useRef: () => ({ current: null }),
      useCallback: fn => fn,
      useLayoutEffect: fn => { cleanup = fn(); },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/store/index": { useAppStore: store },
    "@/store/use-app-store-keys": {
      useAppStoreKey(key) { assert.equal(key, "persistedUIReady"); return ready; },
      subscribeAppStoreKeys(keys, fn) {
        assert(keys.includes("activeTabId") && keys.includes("activeWorktreeId") && keys.includes("activeView"));
        selection = fn;
        return () => { selection = null; };
      },
    },
    "@/lib/activity-center-enabled": { selectSidebarShowingAgents: s => s.sidebarBody === "agents" },
    "@/i18n/use-translate": { useTranslate: () => (_, fallback) => fallback },
    "./compact-web": { closeWebPanel: close, toggleWebPanel: next => { panel = panel === next ? "closed" : next; } },
  };
  function load(file) {
    const { code } = esbuild.transformSync(read(file), {
      loader: file.endsWith(".tsx") ? "tsx" : "ts", target: "node22", format: "cjs", jsx: "automatic",
    });
    const mod = { exports: {} };
    compileFunction(code, ["module", "require", "document"])(mod, key => modules[key] ?? {}, events);
    return mod.exports;
  }
  const guard = modules["@/components/settings/page/settings-leave-guard"] =
    load("components/settings/page/settings-leave-guard.ts");
  const rail = modules["@/components/app-rail/app-rail-navigation"] =
    load("components/app-rail/app-rail-navigation.ts");
  const { CompactWebToolbar } = load("app-shell/chrome/CompactWebToolbar.tsx");
  function render(appRailVisible = true) {
    cleanup?.();
    const showSidebar = state.activeView === "terminal";
    const layout = { showSidebar, appRailVisible, showRightSidebarControls: showSidebar };
    const tree = CompactWebToolbar({ panel, layout });
    if (tree.role === "status") return tree;
    const buttons = {};
    for (const item of tree.children.filter(child => child?.type === "button")) {
      const label = item["aria-label"] ?? item.children.at(-1);
      buttons[label] = item;
      if (item.ref) item.ref.current = { focus() { focused = label; } };
    }
    return buttons;
  }

  assert.equal(render().role, "status");
  state.activeView = "settings";
  ready = true;
  assert.deepEqual(Object.keys(render(false)), ["Workspaces"]);
  assert.deepEqual(Object.keys(render()), ["Menu", "Workspaces"]);
  render().Menu.onClick();
  render()["Close menu"].onClick();
  assert.equal(focused, "Menu");
  assert.equal(state.activeView, "settings");
  let allow = false;
  const release = guard.registerSettingsLeaveGuard(async () => allow);
  render().Workspaces.onClick();
  await Promise.resolve();
  assert.equal(state.activeView, "settings");
  allow = true;
  render().Workspaces.onClick();
  await Promise.resolve();
  assert.equal(state.activeView, "terminal");
  release();
  for (const page of ["activity", "space"]) {
    state.activeView = page;
    render().Workspaces.onClick();
    assert.equal(state.activeView, "terminal");
  }

  for (const trigger of ["Navigation", "Tools"]) {
    render()[trigger].onClick();
    const view = render();
    assert.equal(view[trigger]["aria-expanded"], true);
    const exit = view["Close " + trigger.toLowerCase()];
    assert.equal(exit.children.at(-1), "Close");
    assert.equal(exit["aria-controls"], view[trigger]["aria-controls"]);
    exit.onClick();
    assert.equal(panel, "closed");
    assert.equal(focused, trigger);
    render()[trigger].onClick();
    render();
    keydown({ key: "Escape", isComposing: true });
    assert.notEqual(panel, "closed");
    keydown({ key: "Escape", preventDefault() {} });
    assert.equal(panel, "closed");
  }
  render().Navigation.onClick();
  render();
  selection();
  assert.equal(panel, "closed");
  render();
  assert.equal(selection, null);

  // The rail's Workspaces button must not rewrite the desktop's open state.
  state.activeView = "activity";
  panel = "navigation";
  rail.activateListRailItem(store, "workspaces", close);
  assert.equal(state.activeView, "terminal");
  assert.equal(state.sidebarOpen, false);
  rail.activateListRailItem(store, "workspaces", close);
  assert.equal(panel, "closed");
  assert.equal(state.sidebarOpen, false);
  rail.activateListRailItem(store, "workspaces");
  assert.equal(state.sidebarOpen, true);
}
