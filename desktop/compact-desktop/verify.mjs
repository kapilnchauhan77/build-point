// Offline against a pinned checkout or an already staged source tree.
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { prepareCompactWeb } from "../compact-web/overlay.mjs";
import { verifyToolbar } from "../compact-web/verify-toolbar.mjs";
import { prepareCompactDesktop } from "./overlay.mjs";

function source(stage, staged, esbuild) {
  const changed = new Map();
  const read = file => changed.get(file) ?? readFileSync(join(stage, file), "utf8");
  const write = (file, text) => changed.set(file, text);
  const edit = (file, replacements) => {
    let text = read(file);
    for (const [before, after] of replacements) {
      assert.equal(text.split(before).length, 2, file + " near " + before);
      text = text.replace(before, () => after);
    }
    write(file, text);
  };
  if (!staged) {
    prepareCompactWeb({ read, write, edit });
    prepareCompactDesktop({ read, write, edit });
    for (const [name, body] of changed) {
      const options = { loader: name.split(".").at(-1), sourcefile: name };
      assert.deepEqual(esbuild.transformSync(body, options).warnings, []);
    }
  }
  return file => read("src/renderer/src/" + file);
}

function viewport(width) {
  const queries = [];
  function matchMedia(query) {
    const limit = Number(query.match(/^\(max-width: (\d+)px\)$/)[1]);
    const changes = new EventTarget();
    const media = {
      get matches() { return width <= limit; },
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    };
    queries.push({ changes, limit });
    return media;
  }
  function resize(next) {
    const old = width;
    width = next;
    for (const { changes, limit } of queries) {
      if ((old <= limit) !== (next <= limit)) changes.dispatchEvent(new Event("change"));
    }
  }
  return { matchMedia, resize };
}

function controllers(read, esbuild) {
  const chrome = file => read("app-shell/chrome/" + file);
  const toolbar = chrome("CompactWebToolbar.tsx");
  const start = toolbar.indexOf("export function compactWebChrome(");
  const end = toolbar.indexOf("export function CompactWebToolbar(", start);
  assert(start >= 0 && end > start);
  const load = (text, modules = {}, window) => {
    const mod = { exports: {} };
    const { code } = esbuild.transformSync(text, { loader: "ts", target: "node22", format: "cjs" });
    compileFunction(code, ["module", "require", "window"])(mod, key => modules[key], window);
    return mod.exports;
  };
  const { compactWebChrome: project } = load(toolbar.slice(start, end));
  const media = load(chrome("compact-web-state.ts"));
  const desktop = load(chrome("desktop-panels.ts"));
  const binds = window => load(chrome("compact-web.ts"), {
    react: {},
    "../platform/web-client-location": load(read("app-shell/platform/web-client-location.ts"), {}, window),
    "./desktop-panels": desktop,
    "./compact-web-state": media,
  }, window).desktopPanels.enabled;
  const { clampRightSidebarPanelWidth, selectRightSidebarActivityBarWidth } =
    load(read("components/right-sidebar/layout/right-sidebar-width.ts"));
  // Compare docked and closed projections using Orca's own Tools clamp, before
  // the workbench's inner padding. No simulated width for a floating drawer.
  function workbench(width, layout) {
    const left = layout.appRailWidth + (layout.sidebarOpen ? layout.sidebarWidth : 0);
    if (!layout.rightSidebarOpen) return width - left;
    const taken = left + selectRightSidebarActivityBarWidth(layout);
    return width - taken - clampRightSidebarPanelWidth(layout.rightSidebarWidth, width, taken);
  }
  const shortcuts = (desktopPanels, state) => load(read("app-shell/app-commands/settings-sidebar-ipc-bridge.ts"), {
    "../chrome/compact-web": { desktopPanels },
    "@/store/index": { useAppStore: { getState: () => state } },
    "@/store/slices/right-sidebar/right-sidebar-visibility": { canShowRightSidebarForView: () => true },
    "@/components/app-rail/app-rail-navigation": { showWorkspaceListThen: () => false },
    "@/lib/plugins/commands/plugin-command-replacements": { runBuiltInOrReplacement: (_, run) => run() },
    "@/components/browser-pane/assemble-chrome/address-bar/focus-active-browser-address-bar": {
      tryFocusActiveBrowserAddressBar: () => true,
    },
  });
  return { ...media, ...desktop, project, binds, workbench, shortcuts };
}

export async function verifyCompactDesktop(directory, { staged = true } = {}) {
  const stage = realpathSync(directory);
  const project = join(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const esbuild = createRequire(join(deps, "package.json"))("esbuild");
  const read = source(stage, staged, esbuild);
  const annotate = read("components/browser-pane/assemble-chrome/toolbar/browser-annotate-tool-button.tsx");
  assert.match(annotate, /useMarkupDrawHintState\(\s*false,/, "The first preview should not be covered by a Draw hint");
  assert(annotate.includes("Annotate, grab or draw") && annotate.includes("Draw on screenshot"));
  assert(annotate.includes("markup.onToggle()") && annotate.includes("onContextMenu="));
  const api = controllers(read, esbuild);
  const tile = viewport(545);
  assert(api.binds({ ...tile, location: { pathname: "/index.html" } }));
  assert(!api.binds({ ...tile, location: { pathname: "/web-index.html" } }));
  assert(!api.binds({ ...tile, __ORCA_WEB_CLIENT__: true }));
  assert(!api.binds({}));

  const route = Object.freeze({
    activeView: "terminal", activeWorktreeId: "fixture", persistedUIReady: true,
    rightSidebarRouteWorktreeId: null,
  });
  const panels = api.createWebPanels(null);
  const desktop = api.createDesktopPanels(panels, tile.matchMedia);
  const states = [];
  const dispose = panels.subscribe(() => states.push(desktop.snapshot()));
  const saved = Object.freeze({
    showSidebar: true, showRightSidebarControls: true, sidebarOpen: true, savedSidebarOpen: true,
    rightSidebarOpen: true, sidebarWidth: 280, rightSidebarWidth: 350, rightSidebarTab: "ports",
    appRailWidth: 40, activityBarPosition: "side", stackedSidebarOpen: false, listHiddenByRailPage: false,
  });
  desktop.reservePanels(saved.sidebarWidth, saved.rightSidebarWidth, 80);
  const drawn = (layout = saved) => api.project(layout, desktop.snapshot());
  const sides = layout => [layout.sidebarOpen, layout.rightSidebarOpen];
  assert.deepEqual(sides(drawn()), [false, false]);
  assert(desktop.reveal("navigation"));
  assert.deepEqual(sides(drawn()), [true, false]);
  for (const overrides of [
    { activeView: "settings" }, { persistedUIReady: false }, { rightSidebarRouteWorktreeId: "elsewhere" },
  ]) {
    desktop.requestTools({ ...route, ...overrides });
    assert.equal(desktop.snapshot(), "navigation");
  }

  // A Files request after minimizing a guest dock must show Tools even when
  // the user's saved panel is already open. Repeating it must never toggle off.
  desktop.requestTools(route);
  desktop.requestTools(route);
  assert.deepEqual(sides(drawn()), [false, true]);
  const hidden = Object.freeze({ ...saved, sidebarOpen: false, rightSidebarOpen: false, savedSidebarOpen: false });
  assert.deepEqual(sides(drawn(hidden)), [false, true]);
  assert.deepEqual(sides(drawn({ ...hidden, showRightSidebarControls: false })), [false, false]);

  const writes = [];
  const commands = api.shortcuts(desktop, {
    ...route,
    toggleSidebar: () => writes.push("left"),
    toggleRightSidebar: () => writes.push("right"),
  });
  // Resizing from a tile into a medium window keeps explicit opens. A
  // second press closes it, giving all the workbench space back to the draft.
  tile.resize(941);
  commands.toggleRightSidebarFromShortcut({ preferBrowserAddressBar: true });
  assert.equal(desktop.snapshot(), "tools");
  commands.toggleRightSidebarFromShortcut();
  assert.equal(desktop.snapshot(), "closed");
  assert.equal(api.workbench(941, saved), 320);
  assert.equal(api.workbench(941, drawn()), 941);
  commands.toggleLeftSidebarFromShortcut();
  assert.equal(desktop.snapshot(), "navigation");
  desktop.requestTools(route);
  assert.deepEqual(sides(drawn(hidden)), [false, true]);
  desktop.reservePanels(saved.sidebarWidth, saved.rightSidebarWidth, 80);
  tile.resize(1229);
  assert.equal(desktop.snapshot(), "tools");
  assert.deepEqual(writes, []);
  tile.resize(1230);
  assert.equal(api.workbench(1230, drawn()), 520);
  assert.equal(drawn(), saved);
  assert.equal(drawn(hidden), hidden);
  assert.equal(desktop.reveal("tools"), false);
  assert.equal(desktop.toggle("navigation"), false);
  commands.toggleLeftSidebarFromShortcut();
  commands.toggleRightSidebarFromShortcut();
  assert.deepEqual(writes, ["left", "right"]);
  tile.resize(545);
  assert.equal(desktop.snapshot(), "closed");
  assert(desktop.toggle("tools"));
  tile.resize(1230);
  assert.deepEqual(states, [
    "navigation", "tools", "closed", "navigation", "tools", "wide", "closed", "tools", "wide",
  ]);

  // A wider saved list can exhaust the same workbench at 1230px. Crossing
  // the stale threshold in either direction must not close the active drawer.
  desktop.reservePanels(500, 350, 80);
  assert.equal(desktop.snapshot(), "closed");
  assert(desktop.toggle("navigation"));
  tile.resize(860);
  assert.equal(desktop.snapshot(), "navigation");
  tile.resize(1050);
  assert.equal(desktop.snapshot(), "navigation");
  tile.resize(1230);
  assert.equal(desktop.snapshot(), "navigation");
  tile.resize(1440);
  assert.equal(drawn(), saved);

  // The list stays fixed. A saved wider Tools panel can trigger drawers,
  // while moving a side activity rail to the top can make both fit again.
  desktop.reservePanels(280, 220, 80);
  tile.resize(1130);
  assert.equal(desktop.snapshot(), "wide");
  desktop.reservePanels(280, 260, 80);
  assert.equal(desktop.snapshot(), "closed");
  desktop.requestTools(route);
  assert.equal(desktop.snapshot(), "tools");
  desktop.reservePanels(280, 260, 40);
  assert.equal(desktop.snapshot(), "wide");
  desktop.reservePanels(280, 260, 80);
  assert.equal(desktop.snapshot(), "closed");

  // Keep the old narrow floor with both rails off. A 4000px preference
  // must still leave a way to restore the resize handles on a large window.
  desktop.reservePanels(220, 220, 0);
  tile.resize(900);
  assert.equal(desktop.snapshot(), "closed");
  tile.resize(960);
  assert.equal(desktop.snapshot(), "wide");
  desktop.reservePanels(280, 4000, 80);
  tile.resize(1279);
  assert.equal(desktop.snapshot(), "closed");
  tile.resize(1280);
  assert.equal(drawn(), saved);
  tile.resize(545);
  assert.equal(desktop.snapshot(), "closed");
  dispose();
  assert.equal(desktop.reveal("navigation"), false);

  const phone = api.createWebPanels(tile.matchMedia(api.compactWebMedia));
  const disabled = api.createDesktopPanels(phone, null);
  const stop = phone.subscribe(() => {});
  phone.toggle("navigation");
  disabled.requestTools(route);
  assert.equal(disabled.toggle("tools"), false);
  disabled.reservePanels(500, 4000, 80);
  assert.equal(phone.snapshot(), "navigation");
  assert.equal(disabled.snapshot(), "wide");
  tile.resize(941);
  assert.equal(phone.snapshot(), "wide");
  stop();
  await verifyToolbar(read, esbuild);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, , directory, mode] = process.argv;
  if (!directory || (mode && mode !== "--staged")) {
    throw new Error("Usage: node desktop/compact-desktop/verify.mjs PINNED_SOURCE_OR_STAGE [--staged]");
  }
  await verifyCompactDesktop(directory, { staged: mode === "--staged" });
  console.log("Desktop tiling, saved panels, Files routing and paired web isolation verified");
}
