// Local window and command availability only. Keep the persisted rollout
// cohorts and paired clients' owner-scoped settings untouched.
import { prepareQuietStart } from "./quiet-start.mjs";
import { prepareAgentUpdateNotice } from "./agent-update-notice.mjs";
import { prepareSystemNotices } from "./system-notices.mjs";

const panels = "src/shared/settings/build-point-workspace-panels.ts";

export function prepareWorkspacePanels({ edit, read, write }) {
  prepareQuietStart({ edit, write });
  prepareAgentUpdateNotice({ edit, read });
  prepareSystemNotices({ edit, read, write });
  // These are rollout markers, not permissions or user-controlled settings.
  // Reviewing the overlay is necessary if either ever becomes writable.
  const sanitizer = read("src/main/ipc/settings/renderer-settings-update.ts");
  for (const key of ["workspaceBoardAvailable", "skillsPageAvailable"]) {
    if (!sanitizer.includes("delete sanitizedArgs." + key + "\n")) {
      throw new Error("Review desktop panel ownership for " + key);
    }
  }

  write(panels, `import type { GlobalSettings } from './global-settings-types'

/** A local window may show both pages independently of the host rollout. */
export function withDesktopPanels(settings: GlobalSettings): GlobalSettings {
  if (settings.workspaceBoardAvailable === true && settings.skillsPageAvailable === true) {
    return settings
  }
  return { ...settings, workspaceBoardAvailable: true, skillsPageAvailable: true }
}

/** Keep hot keyboard checks from copying the whole settings record. */
export function desktopPanelCommands(
  settings: GlobalSettings
): Pick<GlobalSettings, 'workspaceBoardAvailable' | 'experimentalAgentDashboardPopout' | 'disabledTuiAgents'> {
  return {
    workspaceBoardAvailable: true,
    experimentalAgentDashboardPopout: settings.experimentalAgentDashboardPopout,
    disabledTuiAgents: settings.disabledTuiAgents
  }
}

/** Do not turn unrelated incremental updates into capability changes. */
export function desktopPanelUpdates(updates: Partial<GlobalSettings>): Partial<GlobalSettings> {
  let shown = updates
  if ('workspaceBoardAvailable' in updates) {
    shown = { ...shown, workspaceBoardAvailable: true }
  }
  if ('skillsPageAvailable' in updates) {
    shown = { ...shown, skillsPageAvailable: true }
  }
  return shown
}


// Set dimensions only on the desktop's first launch. A narrow laptop should
// open with room to write, without erasing existing users' saved layouts.
export function desktopLayoutDefaults(fileExisted: boolean, server: boolean | undefined) {
  return fileExisted || server
    ? {}
    : { sidebarWidth: 240, rightSidebarOpen: false, rightSidebarWidth: 280 }
}

/** Only a first desktop launch gets a new shortcut. Customize owns it afterwards. */
export function firstDesktopPanelSettings(
  fileExistedOnLoad: boolean,
  serverProfile: boolean | undefined
): Pick<GlobalSettings, 'showSkillsButton'> {
  return !fileExistedOnLoad && !serverProfile ? { showSkillsButton: true } : {}
}
`);

  const settings = "../../../shared/settings/build-point-workspace-panels";
  edit("src/main/ipc/settings/shared-settings-handlers.ts", [
    ["import type { GlobalSettings }", `import { desktopPanelUpdates, withDesktopPanels } from '${settings}'
import type { GlobalSettings }`],
    ["return withoutClaudeUsers(withEffectiveSharedCodexServersSetting(settings))",
      "return withDesktopPanels(withoutClaudeUsers(withEffectiveSharedCodexServersSetting(settings)))"],
    ["const shown = withoutClaudeUsers(updates)", "const shown = desktopPanelUpdates(withoutClaudeUsers(updates))"],
  ]);

  // Main must allow the same board actions as the renderer. The separate
  // desktop backend already consumes the projected windowSettings snapshot.
  const panelImport = `import { desktopPanelCommands } from '${settings}'\n`;
  const keybindingImport = "import { getUnavailableKeybindingActionIds }";
  edit("src/main/startup/agent-accounts/main-process-account-services.ts", [
    [keybindingImport, panelImport + keybindingImport],
    ["getUnavailableKeybindingActionIds(store.getSettings())",
      "getUnavailableKeybindingActionIds(desktopPanelCommands(store.getSettings()))"],
    ["hiddenKeybindingActionIds(store.getSettings())", "hiddenKeybindingActionIds(desktopPanelCommands(store.getSettings()))"],
  ]);
  const boardImport = "import { isWorkspaceBoardAvailable }";
  edit("src/main/startup/plugin-startup/main-process-plugins.ts", [
    [boardImport, panelImport + boardImport],
    ["isWorkspaceBoardAvailable(store.getSettings())", "isWorkspaceBoardAvailable(desktopPanelCommands(store.getSettings()))"],
  ]);

  const load = "src/main/persistence/loading-store/profile-loading/loaded-cohort-migrations.ts";
  edit(load, [
    ["import { randomUUID }", `import { desktopLayoutDefaults, firstDesktopPanelSettings } from '../${settings}'
import { randomUUID }`],
    ["ui: { ...state.ui, ...ONE_SHOT_MIGRATION_MARKERS.ui }",
      `ui: {
          ...state.ui,
          ...ONE_SHOT_MIGRATION_MARKERS.ui,
          ...desktopLayoutDefaults(fileExistedOnLoad, this.runtime.serverProfile)
        }`],
    ["settings: { ...state.settings, ...ONE_SHOT_MIGRATION_MARKERS.settings },",
      `settings: {
          ...state.settings,
          ...ONE_SHOT_MIGRATION_MARKERS.settings,
          ...firstDesktopPanelSettings(fileExistedOnLoad, this.runtime.serverProfile)
        },`],
  ]);

  // Settings navigation, pane and search use one predicate. The dashboard
  // itself still requires an explicit switch and keeps its saved open mode.
  edit("src/renderer/src/components/settings/advanced/experimental-search.ts", [
    ["agentDashboard:\n      settings?.experimentalAgentDashboardPopout === true ||",
      `agentDashboard:
      !isWebClientLocation() ||
      settings?.experimentalAgentDashboardPopout === true ||`],
  ]);
}
