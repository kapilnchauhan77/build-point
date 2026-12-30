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
  return { ...media, ...desktop, project, binds };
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
    appRailWidth: 40, stackedSidebarOpen: false, listHiddenByRailPage: false,
  });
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

  tile.resize(941);
  assert.equal(drawn(), saved);
  assert.equal(drawn(hidden), hidden);
  assert.equal(desktop.reveal("tools"), false);
  assert.equal(desktop.toggle("navigation"), false);
  tile.resize(545);
  assert.equal(desktop.snapshot(), "closed");
  assert(desktop.toggle("tools"));
  tile.resize(941);
  assert.deepEqual(states, ["navigation", "tools", "wide", "closed", "tools", "wide"]);

  // A wider saved list can exhaust the same workbench at 941px. When a
  // breakpoint changes, crossing the stale breakpoint must not close a drawer.
  desktop.reserveList(500);
  assert.equal(desktop.snapshot(), "closed");
  assert(desktop.toggle("navigation"));
  tile.resize(860);
  assert.equal(desktop.snapshot(), "navigation");
  tile.resize(1050);
  assert.equal(desktop.snapshot(), "navigation");
  tile.resize(1440);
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
  disabled.reserveList(500);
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
