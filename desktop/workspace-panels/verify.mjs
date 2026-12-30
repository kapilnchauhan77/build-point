// Run the same policy probes on the staged sources or a clean checkout in memory.
// No Electron, profile reads, agent discovery or plugin runtime.
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { verifyQuietStart } from "./quiet-start.mjs";
import { verifyAgentUpdateNotice } from "./verify-agent-update-notice.mjs";
import { verifySystemNotices } from "./verify-system-notices.mjs";
import { prepareWorkspacePanels } from "./overlay.mjs";

function checkout(stage, staged) {
  const files = new Map();
  const read = (file) => files.get(file) ?? readFileSync(join(stage, file), "utf8");
  const write = (file, text) => files.set(file, text);
  if (!staged) {
    prepareWorkspacePanels({
      read, write,
      edit(file, pairs) {
        let text = read(file);
        for (const [before, after] of pairs) {
          assert.equal(text.split(before).length, 2, "Review " + file);
          text = text.replace(before, () => after);
        }
        write(file, text);
      },
    });
  }
  return read;
}

// Load only the pure staged functions. The full modules start localization,
// plugin and Electron services that don't belong in the offline smoke test.
function policy(read, esbuild) {
  const section = (file, first, last) => {
    const text = read(file);
    const start = text.indexOf(first);
    const end = last ? text.indexOf(last, start) : text.length;
    assert(start >= 0 && end > start, "Review " + file);
    return text.slice(start, end);
  };
  const contents = [
    read("src/shared/settings/build-point-workspace-panels.ts"),
    read("src/shared/settings/workspace-board-availability.ts"),
    read("src/shared/native-chat/settings/native-chat-shared-codex-servers.ts"),
    "const rolloutDefault = false",
    section("src/main/codex/app-server/shared-servers/codex-shared-server-rollout.ts",
      "export function sharedCodexServersEnabled"),
    section("src/main/ipc/settings/shared-settings-handlers.ts",
      "function withoutClaudeUsers", "export function registerSharedSettingsHandlers"),
    section("src/shared/keybindings/keybinding-feature-gates.ts", "const NO_UNAVAILABLE_ACTIONS"),
    read("src/renderer/src/app-shell/platform/web-client-location.ts"),
    section("src/renderer/src/components/settings/advanced/experimental-search.ts",
      "export function getOptInOnlyExperimentVisibility", "function isOptInOnlyExperimentKey"),
    section("src/renderer/src/components/sidebar/chrome/SidebarNav.tsx",
      "export function shouldShowSkillsButton", "const AgentDashboardSidebarEntry"),
  ].join("\n");
  const code = esbuild.transformSync(contents, { loader: "ts", format: "cjs", target: "node24" }).code;
  const load = compileFunction(code, ["module", "window"]);
  return (window) => {
    const mod = { exports: {} };
    load(mod, window);
    return mod.exports;
  };
}

export async function verifyWorkspacePanels(directory, { staged = true } = {}) {
  const stage = realpathSync(directory);
  const project = join(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const require = createRequire(join(deps, "package.json"));
  const read = checkout(stage, staged);
  verifyQuietStart(read, assert);
  await verifyAgentUpdateNotice(read, require("esbuild"));
  verifySystemNotices(read, require("esbuild"));
  const load = policy(read, require("esbuild"));
  const app = load({ location: { pathname: "/index.html" } });
  const stock = Object.freeze({
    workspaceBoardAvailable: false, skillsPageAvailable: false, showSkillsButton: false,
    experimentalAgentDashboardPopout: false, experimentalAgentDashboardEverEnabled: false,
    experimentalSharedCodexServers: false, experimentalSharedCodexServersUserSet: true,
    disabledTuiAgents: ["claude"], agentStatusHooksEnabled: false,
    pluginConsents: {}, disabledPlugins: ["example.disabled"], pluginExternalHostGrants: {},
  });

  // New desktops get a shortcut. Opening or upgrading a profile never re-pins it.
  const fresh = app.windowSettings({ ...stock, ...app.firstDesktopPanelSettings(false, false) });
  assert.equal(app.shouldShowSkillsButton(fresh), true);
  assert.equal(app.isWorkspaceBoardAvailable(fresh), true);
  assert.equal(app.shouldShowAgentDashboardButton(fresh), false);
  assert.equal(app.getOptInOnlyExperimentVisibility(fresh).agentDashboard, true);
  assert.deepEqual(app.firstDesktopPanelSettings(false, true), {});
  assert.deepEqual(app.firstDesktopPanelSettings(true, false), {});
  assert.deepEqual(app.desktopLayoutDefaults(false, true), {});
  assert.deepEqual(app.desktopLayoutDefaults(true, false), {});
  assert.deepEqual(app.desktopLayoutDefaults(false, false),
    { sidebarWidth: 240, rightSidebarOpen: false, rightSidebarWidth: 280 });
  const upgraded = app.windowSettings(stock);
  assert.deepEqual(upgraded, { ...stock, workspaceBoardAvailable: true, skillsPageAvailable: true });
  assert.equal(app.shouldShowSkillsButton(upgraded), false);
  assert.equal(app.shouldShowSkillsButton(app.windowSettings({ ...stock, showSkillsButton: true })), true);

  // The board chord works. The dashboard chord remains unavailable until selected.
  assert.deepEqual(app.getUnavailableKeybindingActionIds(app.desktopPanelCommands(stock)), ["dashboard.toggle"]);
  assert.deepEqual(app.desktopPanelCommands(stock).disabledTuiAgents, ["claude"]);
  const optedIn = app.windowSettings({ ...stock, experimentalAgentDashboardPopout: true });
  assert.equal(app.shouldShowAgentDashboardButton(optedIn), true);
  assert.deepEqual(app.getUnavailableKeybindingActionIds(app.desktopPanelCommands(optedIn)), []);
  assert.equal(app.shouldShowAgentDashboardButton(app.windowSettings(stock)), false);

  // Partial updates stay partial, and account internals never reach the window.
  const accounts = { claudeManagedAccounts: [{ id: "sample", claudeUser: "private" }] };
  assert.deepEqual(app.windowSettings({ ...stock, ...accounts }).claudeManagedAccounts,
    [{ id: "sample", claudeUser: undefined }]);
  assert.deepEqual(app.settingsChangedPayload(accounts, stock), {
    claudeManagedAccounts: [{ id: "sample", claudeUser: undefined }],
  });
  assert.deepEqual(app.settingsChangedPayload({ showSkillsButton: false }, fresh), { showSkillsButton: false });
  assert.deepEqual(app.settingsChangedPayload({ skillsPageAvailable: false }, stock), { skillsPageAvailable: true });
  assert.deepEqual(app.settingsChangedPayload({ workspaceBoardAvailable: false }, stock), { workspaceBoardAvailable: true });
  for (const client of [{ __ORCA_WEB_CLIENT__: true }, { location: { pathname: "/web-index.html" } }]) {
    const web = load(client);
    assert.equal(web.getOptInOnlyExperimentVisibility(stock).agentDashboard, false);
    assert.equal(web.getOptInOnlyExperimentVisibility(optedIn).agentDashboard, true);
    assert.equal(web.shouldShowSkillsButton(stock), false);
    assert.equal(web.isWorkspaceBoardAvailable(stock), false);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [directory, mode] = process.argv.slice(2);
  if (!directory || (mode && mode !== "--staged")) {
    throw new Error("Usage: node desktop/workspace-panels/verify.mjs PINNED_SOURCE_OR_STAGE [--staged]");
  }
  await verifyWorkspacePanels(directory, { staged: mode === "--staged" });
  console.log("Workspace panels and desktop opt-in verified");
}
