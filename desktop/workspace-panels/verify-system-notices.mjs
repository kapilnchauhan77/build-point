// Test the rendered-app contracts on staged files without starting Electron,
// reading a profile, installing a renderer or changing actual cleanup policy.
import assert from "node:assert/strict";
import { compileFunction } from "node:vm";

function loadSource(esbuild, source, deps, globals = {}) {
  const { code } = esbuild.transformSync(source, {
    loader: "tsx", target: "node22", format: "cjs", jsx: "automatic",
  });
  const load = compileFunction(code, ["module", "require", ...Object.keys(globals)]);
  const mod = { exports: {} };
  load(mod, (key) => {
    assert.ok(key in deps, "Unexpected dependency in a notice: " + key);
    return deps[key];
  }, ...Object.values(globals));
  return mod.exports;
}

function verifySpace(esbuild, source, anchored) {
  let top = 715;
  let list = null;
  let occupied = false;
  let resize, change, resizeWindow;
  const observed = new Set();
  const listElement = (height) => ({
    height,
    style: {
      setProperty(key, value) { this[key] = value; },
      removeProperty(key) { delete this[key]; },
    },
    getBoundingClientRect() { return { height: this.height }; },
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
  });
  const shell = {};
  const slot = {
    style: { height: "" },
    closest: () => ({ querySelector: () => shell }),
    getBoundingClientRect: () => ({ top }),
    toggleAttribute(key, value) {
      assert.equal(key, "data-occupied");
      occupied = value;
    },
  };
  const region = {};
  const layer = {
    querySelector(selector) {
      if (selector === "section") return region;
      assert.equal(selector, '[data-sonner-toaster][data-y-position="bottom"][data-x-position="right"]');
      return list;
    },
  };
  const { reserveDesktopNotices } = loadSource(esbuild, source, { "./desktop-notices.css": {} }, {
    globalThis: { CSS: { supports: () => anchored } },
    ResizeObserver: class {
      constructor(fn) { resize = fn; }
      observe(node) { observed.add(node); }
      unobserve(node) { observed.delete(node); }
      disconnect() { observed.clear(); }
    },
    MutationObserver: class {
      constructor(fn) { change = fn; }
      observe(node) { assert.equal(node, region); }
      disconnect() { change = undefined; }
    },
    window: {
      addEventListener(_, fn) { resizeWindow = fn; },
      removeEventListener() { resizeWindow = undefined; },
    },
  });
  const dispose = reserveDesktopNotices(slot, layer);
  assert.equal(slot.style.height, "");
  assert.equal(observed.has(shell), !anchored);
  const first = list = listElement(134.25);
  change();
  assert.equal(first["data-build-point-toast-row"], "");
  assert.equal(occupied, true);
  assert.equal(slot.style.height, "135px");
  assert.equal(first.style["--bp-toast-top"], anchored ? undefined : "715px");
  // A reflow, several concurrent notices and a status-bar change.
  first.height = 41;
  resize();
  assert.equal(slot.style.height, "41px");
  first.height = 198;
  resize();
  assert.equal(slot.style.height, "198px");
  top = 641;
  resizeWindow?.();
  assert.equal(first.style["--bp-toast-top"], anchored ? undefined : "641px");
  const next = list = listElement(75);
  change();
  assert.equal(observed.has(first), false);
  assert.equal(first["data-build-point-toast-row"], undefined);
  assert.equal(first.style["--bp-toast-top"], undefined);
  assert.equal(slot.style.height, "75px");
  list = null;
  change();
  assert.equal(occupied, false);
  assert.equal(slot.style.height, "");
  list = next;
  change();
  dispose();
  assert.equal(change, undefined);
  assert.equal(resizeWindow, undefined);
  assert.equal(observed.size, 0);
  assert.equal(occupied, false);
  assert.equal(slot.style.height, "");
  assert.equal(next["data-build-point-toast-row"], undefined);
}

function verifyWarnings(esbuild, source) {
  const events = [];
  let enabled = false;
  let latest;
  const { showPerfNotice } = loadSource(esbuild, source, {
    "react/jsx-runtime": { jsx: () => ({}) },
    "lucide-react": {},
    "sonner": { toast(title, options) { latest = { title, ...options }; } },
    "@/i18n/i18n": { translate: (_, text, data) => text.replace("{{size}}", data?.size ?? "") },
    "@/components/ui/sonner": {},
    "@/store/index": { useAppStore: { getState: () => ({
      settings: {}, openModal: (...args) => events.push(args),
      updateSettings: () => assert.fail("Presentation must not enable cleanup"),
    }) } },
    "../../../../shared/browser/guest-lifecycle/browser-memory-saver": {},
    "../../../../shared/text/format-bytes": { formatBytes: () => "4.59 GB" },
    "../../../../shared/workspace-cleanup/workspace-cleanup-policy": {
      normalizeWorkspaceCleanupRules: () => ({}),
      hasEnabledGeneralWorkspaceCleanupRule: () => enabled,
    },
    "./perf-notice-ledger": {
      recordPerfNoticeShown: (id, time) => events.push(["shown", id, time]),
      snoozePerfNotice: (id) => events.push(["snoozed", id]),
    },
    "./perf-notice-opt-out": { setPerfNoticeOff: (id, value) => events.push(["off", id, value]) },
  });
  const id = "disk-almost-full";
  for (const choice of ["Turn on auto-cleanup", "Review auto-cleanup"]) {
    showPerfNotice({ id, freeBytes: 4_590_000_000 }, 514);
    assert.equal(latest.id, "perf-notice-" + id);
    assert.equal(latest.title, "Your disk is almost full");
    assert.match(latest.description, /4\.59 GB/);
    assert.equal(latest.action.label, choice);
    assert.equal(latest.cancel, undefined);
    assert.equal(latest.duration, Infinity);
    assert.deepEqual(events.splice(0), [["shown", id, 514]]);
    latest.action.onClick();
    assert.deepEqual(events.splice(0), [["workspace-cleanup-setup"]]);
    latest.onDismiss();
    assert.deepEqual(events.splice(0), [["snoozed", id]]);
    enabled = true;
  }
  showPerfNotice({ id: "hidden-browser-tabs", count: 10, hours: 2 }, 515);
  latest.cancel.onClick();
  assert.deepEqual(events, [["shown", "hidden-browser-tabs", 515], ["off", "hidden-browser-tabs", true]]);
}

export function verifySystemNotices(read, esbuild) {
  const source = (name) => read("src/renderer/src/" + name);
  const app = source("App.tsx");
  const cards = source("app-shell/root-surfaces/AppNotificationCards.tsx");
  const toaster = source("components/ui/sonner.tsx");
  const layout = source("components/notifications/desktop-notices.ts");
  const css = source("components/notifications/desktop-notices.css");
  esbuild.transformSync(css, { loader: "css" });
  for (const text of [app, toaster, cards]) esbuild.transformSync(text, { loader: "tsx" });
  assert.match(app, /<AppWorkspaceShell[\s\S]*desktop && <div ref=\{noticeSpace\} data-build-point-toast-space="" \/>\}\s+<AppRootSurfaces/);
  assert.match(app, /createPortal\(\s+<Toaster\s+closeButton\s+noticeSpace=\{desktop && !managedAuthBlocked \? noticeSpace : undefined\}[\s\S]*?document.body/);
  assert.match(toaster, /useToasterModalLayer\(wrapperRef\)/);
  assert.match(toaster, /onClickCapture=\{gateModalToastInteraction\}/);
  assert.match(toaster, /expand=\{noticeSpace \? true : undefined\}/);
  assert.match(toaster, /visibleToasts=\{noticeSpace \? Number.MAX_SAFE_INTEGER : undefined\}/);
  assert.match(cards, /isWebClientLocation\(\) \? Fragment : DesktopNotices/);
  assert.match(cards, /<Notices>[\s\S]*<AgentCliAutoUpdateCard[\s\S]*<NotificationCardStack>[\s\S]*<\/NotificationCardStack>\s+<\/Notices>/);
  assert.match(css, /\[data-build-point-notices\] \.notification-card-stack:not\(:empty\) \{\s+position: relative/);
  assert.match(css, /anchor\(--bp-toast-space top\)/);
  assert.match(css, /\[data-occupied\] ~ \[data-build-point-notices\] \{\s+max-height: min\(18dvh,/);
  assert.match(css, /max-height: min\(22dvh,[\s\S]*?overflow: auto/);
  verifySpace(esbuild, layout, true);
  verifySpace(esbuild, layout, false);
  verifyWarnings(esbuild, source("components/perf-notices/perf-notice-toast.tsx"));
}
