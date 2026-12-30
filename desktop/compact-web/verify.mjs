// Offline only. The two policy modules run without a renderer, profile or host.
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compileFunction } from "node:vm";
import { verifyToolbar } from "./verify-toolbar.mjs";
import { prepareCompactWeb } from "./overlay.mjs";

function checkout(stage, staged) {
  const files = new Map();
  const read = file => files.get(file) ?? readFileSync(join(stage, file), "utf8");
  const write = (file, contents) => files.set(file, contents);
  if (!staged) {
    prepareCompactWeb({
      read, write,
      edit(file, pairs) {
        let text = read(file);
        for (const [before, after] of pairs) {
          assert.equal(text.split(before).length, 2, "Review " + file + " near " + before);
          text = text.replace(before, () => after);
        }
        write(file, text);
      },
    });
  }
  return file => read("src/renderer/src/" + file);
}

function policies(read, esbuild) {
  const toolbar = read("app-shell/chrome/CompactWebToolbar.tsx");
  const start = toolbar.indexOf("export function compactWebChrome(");
  const end = toolbar.indexOf("export function CompactWebToolbar(", start);
  assert(start >= 0 && end > start);
  const contents = [
    read("app-shell/platform/web-client-location.ts"),
    read("app-shell/chrome/compact-web-state.ts"),
    toolbar.slice(start, end),
  ].join("\n");
  const code = esbuild.transformSync(contents, { loader: "ts", format: "cjs", target: "node22" }).code;
  const run = compileFunction(code, ["module", "exports", "window"]);
  return window => {
    const mod = { exports: {} };
    run(mod, mod.exports, window);
    return mod.exports;
  };
}

export async function verifyCompactWeb(directory, { staged = true } = {}) {
  const stage = realpathSync(directory);
  const project = join(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const require = createRequire(join(deps, "package.json"));
  const read = checkout(stage, staged);
  const esbuild = require("esbuild");
  // Parse every changed module in isolation, without bundling the desktop.
  for (const name of [
    "app-shell/AppWorkspaceShell.tsx", "app-shell/AppWorkspaceShellLazyHosts.tsx",
    "app-shell/AppRootSurfaces.tsx", "app-shell/app-commands/app-command-handlers.ts",
    "app-shell/chrome/compact-web.ts", "app-shell/chrome/compact-web-state.ts",
    "app-shell/chrome/CompactWebToolbar.tsx", "app-shell/chrome/compact-web.css",
    "app-shell/chrome/use-app-chrome-layout.ts", "app-shell/chrome/AppShellLeftColumn.tsx",
    "app-shell/chrome/RightSidebarToggle.tsx", "components/sidebar/index.tsx",
    "components/tab-group/panel/TabGroupHeaderStrip.tsx",
    "components/right-sidebar/RightSidebar.tsx",
    "components/right-sidebar/activity-bar/use-right-sidebar-tab-routing.ts",
    "components/contextual-tours/use-contextual-tour.ts",
    "components/settings/navigation/SettingsHeader.tsx", "components/app-rail/AppRailFrame.tsx",
    "components/app-rail/AppRail.tsx", "components/app-rail/app-rail-navigation.ts",
    "components/sidebar/threads/unified/UnifiedThreadsHost.tsx",
  ]) {
    const loader = name.split(".").at(-1);
    const { warnings } = esbuild.transformSync(read(name), { loader, sourcefile: name });
    assert.deepEqual(warnings, []);
  }
  await verifyToolbar(read, esbuild);
  const load = policies(read, esbuild);
  const desktop = load({ location: { pathname: "/index.html" } });
  const web = load({ location: { pathname: "/web-index.html" } });
  assert.equal(desktop.isWebClientLocation(), false);
  assert.equal(web.isWebClientLocation(), true);
  // Source-only release checks can run before installing renderer dependencies.
  if (existsSync(join(stage, "node_modules/happy-dom/package.json"))) {
    const stagedRequire = createRequire(join(stage, "package.json"));
    const { Window } = await import(pathToFileURL(stagedRequire.resolve("happy-dom")));
    const browser = new Window({
      width: 390, height: 844,
      settings: {
        disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true,
        disableCSSFileLoading: true, disableIframePageLoading: true,
      },
    });
    try {
      const media = browser.matchMedia(web.compactWebMedia);
      for (const [width, height, narrow] of [
        [390, 844, true], [320, 568, true], [844, 390, true], [810, 1080, true],
        [900, 700, true], [901, 700, false], [1440, 900, false], [390, 420, true],
      ]) {
        browser.happyDOM.setViewport({ width, height });
        assert.equal(media.matches, narrow, width + "x" + height);
      }
    } finally {
      browser.close();
    }
  }
  const ordinary = desktop.createWebPanels(null);
  const disposeDesktop = ordinary.subscribe(() => assert.fail("Desktop drawer state changed"));
  assert.equal(ordinary.toggle("tools"), false);
  assert.equal(ordinary.snapshot(), "wide");
  disposeDesktop();

  const listeners = new Set();
  const media = {
    matches: true,
    addEventListener(type, listener) { assert.equal(type, "change"); listeners.add(listener); },
    removeEventListener(type, listener) { assert.equal(type, "change"); listeners.delete(listener); },
  };
  const resize = matches => {
    media.matches = matches;
    for (const notify of listeners) notify();
  };
  const panels = web.createWebPanels(media);
  assert.equal(panels.snapshot(), "closed");
  const history = [];
  const stop = panels.subscribe(() => history.push(panels.snapshot()));
  const stopSecond = panels.subscribe(() => {});
  assert.equal(listeners.size, 1);
  assert(panels.toggle("navigation"));
  assert(panels.toggle("tools"));
  assert(panels.toggle("tools"));
  assert(panels.toggle("navigation"));
  panels.close();
  panels.close();
  assert(panels.toggle("tools"));
  resize(false);
  assert.equal(panels.toggle("navigation"), false);
  resize(true);
  assert.deepEqual(history, ["navigation", "tools", "closed", "navigation", "closed", "tools", "wide", "closed"]);
  stopSecond();
  assert.equal(listeners.size, 1);
  stop();
  assert.equal(listeners.size, 0);

  // Every combination of the user's original sidebar preferences must return
  // unchanged, including desktop widths larger than the entire phone screen.
  for (const sidebarOpen of [true, false]) for (const rightSidebarOpen of [true, false]) {
    const saved = Object.freeze({
      sidebarOpen, rightSidebarOpen, savedSidebarOpen: sidebarOpen,
      showSidebar: true, showRightSidebarControls: true,
      sidebarWidth: 475, rightSidebarWidth: 486, rightSidebarTab: "explorer",
      appRailWidth: 48, stackedSidebarOpen: true, listHiddenByRailPage: false,
    });
    for (const which of ["closed", "navigation", "tools"]) {
      const compact = web.compactWebChrome(saved, which);
      assert.equal(compact.sidebarOpen, which === "navigation");
      assert.equal(compact.rightSidebarOpen, which === "tools");
      assert.equal(compact.appRailWidth, 0);
      assert.equal(compact.savedSidebarOpen, saved.savedSidebarOpen);
      assert.equal(compact.sidebarWidth, saved.sidebarWidth);
      assert.equal(compact.rightSidebarWidth, saved.rightSidebarWidth);
      assert.equal(compact.rightSidebarTab, saved.rightSidebarTab);
    }
    assert.equal(web.compactWebChrome(saved, "wide"), saved);
    assert.equal(web.compactWebChrome({ ...saved, showRightSidebarControls: false }, "tools").rightSidebarOpen, false);
  }
  for (const name of ["compact-web-state.ts", "compact-web.ts", "CompactWebToolbar.tsx"]) {
    assert.doesNotMatch(read("app-shell/chrome/" + name),
      /\.setState\(|appStoreActions\.|setSidebar|setRightSidebar|localStorage|sessionStorage|dismissContextualTour/);
  }
  const settings = read("components/settings/navigation/SettingsHeader.tsx");
  assert.match(settings, /onClick=\{onClose\}\s+aria-label=\{closeLabel\}/);
  assert.match(settings, /compactWeb && <span[^>]*>\{closeLabel\}/);
  assert.match(read("components/settings/page/settings-page-renderer.tsx"),
    /onClose=\{interactions.closeSettingsPageWithPromptGuard\}/);
  assert.match(read("components/app-rail/AppRailFrame.tsx"), /requestedAutoHide && !compactWeb/);
  assert.match(read("app-shell/chrome/compact-web.css"), /\[data-build-point-rail-only\] \{\s+width: auto !important/);
  assert.match(read("components/sidebar/threads/unified/UnifiedThreadsHost.tsx"),
    /panel === 'navigation' && showsWorkspaceSidebarForView\(state.activeView\)\) &&\s+!selectSidebarShowingAgents\(state\) &&\s+selectSidebarProjectsShown\(state\)/);
  assert(read("app-shell/chrome/compact-web.ts").includes("isWebClientLocation() &&"));
  assert(read("components/contextual-tours/use-contextual-tour.ts").includes("const held = compact || requestedHold"));
  assert(read("app-shell/AppRootSurfaces.tsx").includes("!compact && activeContextualTourId !== null"));
  assert(read("app-shell/AppWorkspaceShell.tsx").includes("inert={hasDrawer || undefined}"));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, , directory, mode] = process.argv;
  if (!directory || (mode && mode !== "--staged")) {
    throw new Error("Usage: node desktop/compact-web/verify.mjs PINNED_SOURCE_OR_STAGE [--staged]");
  }
  await verifyCompactWeb(directory, { staged: mode === "--staged" });
  console.log("Paired browser compact layout and desktop restoration verified");
}
