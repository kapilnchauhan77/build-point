import { readFileSync } from "node:fs";

export function prepareTerminalIntegration({ edit, write }) {
  const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
  const main = "src/main/";
  const settings = "src/renderer/src/components/settings/agents/";
  write(main + "startup/terminal-hook-consent.ts", source("terminal-hook-consent.ts"));
  write(main + "menu/terminal-hook-settings.ts", source("terminal-hook-settings.ts"));
  write(settings + "DesktopTerminalIntegration.tsx", source("DesktopTerminalIntegration.tsx"));

  edit(main + "startup/build-point-environment.ts", [
    ["import { mkdirSync }", "import { approved, canConfigureHooks } from './terminal-hook-consent'\nimport { mkdirSync }"],
    ["if (app.isPackaged) {", "delete process.env.BUILD_POINT_MANAGED_HOOKS_ACTIVE\nif (app.isPackaged) {"],
    ["  process.env.ORCA_USER_DATA_PATH = profile", `  process.env.ORCA_USER_DATA_PATH = profile
  if (canConfigureHooks() && approved(profile)) {
    process.env.BUILD_POINT_MANAGED_HOOKS_ACTIVE = '1'
  }`],
    ["process.env.ORCA_AGENT_HOOKS_DISABLED = '1'", `if (process.env.BUILD_POINT_MANAGED_HOOKS_ACTIVE !== '1') {
  process.env.ORCA_AGENT_HOOKS_DISABLED = '1'
}`],
  ]);
  edit(main + "startup/configure-process.ts", [
    ["  void isDev\n  return false", "  return !isDev && process.env.BUILD_POINT_MANAGED_HOOKS_ACTIVE === '1'"],
  ]);
  edit(main + "menu/register-app-menu.ts", [
    ["import { joinSharedRoom } from './share-room'", "import './terminal-hook-settings'\nimport { joinSharedRoom } from './share-room'"],
  ]);
  edit("src/preload/index.ts", [
    ["    contextBridge.exposeInMainWorld('api', api)", `    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('buildPointTerminalMode', {
      read: () => ipcRenderer.invoke('build-point:terminal-mode'),
      request: (enable: boolean) => ipcRenderer.invoke('build-point:terminal-change', enable)
    })`],
  ]);
  const controls = `        <AgentStatusHooksSetting settings={settings} updateSettings={updateSettings} />
        <ClaudeSubagentNavigationSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
        />`;
  edit(settings + "AgentsPane.tsx", [
    ["import { AgentStatusHooksSetting }", `import { DesktopTerminalIntegration } from './DesktopTerminalIntegration'
import { AgentStatusHooksSetting }`],
    [controls, `        {hostScope.available && hostScope.target.kind === 'local' && !isPairedWebClientWindow() && (
          <DesktopTerminalIntegration>
${controls.replace(/^/gm, "    ")}
          </DesktopTerminalIntegration>
        )}`],
  ]);
}
