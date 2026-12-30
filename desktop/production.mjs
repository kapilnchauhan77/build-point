// Additions to the pinned development overlay. Every patch must match exactly once.
import { readFileSync } from "node:fs";
import { prepareCliBrand, prepareTerminalAlias } from "./cli-brand.mjs";
import { prepareDesktopSkills } from "./skills/overlay.mjs";
import { prepareOneTimeImport } from "./orca-import/overlay.mjs";
import { prepareGroupSetup } from "./group-setup/overlay.mjs";
import { prepareGroupRestart } from "./group-live/restart.mjs";
import { prepareCodeDraft } from "./code-draft/overlay.mjs";
import { prepareDraftNavigation } from "./prompt/overlay.mjs";
import { prepareChatFind } from "./chat-find/overlay.mjs";
import { prepareBrowserFocus } from "./browser-focus/overlay.mjs";
import { prepareChatPicker } from "./chat-picker/overlay.mjs";
import { prepareMobileSelection } from "./mobile-selection/overlay.mjs";
import { preparePairedChat } from "./paired-chat/overlay.mjs";
import { prepareQuoteSelection } from "./quote-selection/overlay.mjs";
import { prepareCompactWeb } from "./compact-web/overlay.mjs";
import { prepareCompactDesktop } from "./compact-desktop/overlay.mjs";
import { prepareWorkspacePanels } from "./workspace-panels/overlay.mjs";
import { prepareLegacyApproval } from "./hooks/legacy-approval.mjs";
import { prepareAgentDefaults } from "./hooks/agent-defaults.mjs";
import { prepareTerminalIntegration } from "./hooks/overlay.mjs";
import { prepareMacHelpers } from "./release/mac-helpers.mjs";
import { preparePairedInvitations } from "./paired-invite/overlay.mjs";
import { prepareThreadSharing } from "./threads/overlay.mjs";
import { prepareRoomDelivery } from "./room-delivery/overlay.mjs";

const main = "src/main/";
const updateHint = "Quit Build Point on both computers and run build-point-update on Linux.";

export function prepareProduction({ edit, write, read }) {
  prepareCliBrand({ edit });
  prepareTerminalAlias({ edit });
  const patch = (path, pairs) => edit(main + path + ".ts", pairs);
  // Run before any imported module can capture a sibling terminal's CLI or profile.
  write(main + "startup/build-point-environment.ts", `import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

if (app.isPackaged) {
  // Keep display controls and the headless browser role. Never inherit another
  // desktop's profile, lock bypass, CLI, pairing, update or hook endpoints.
  const controls = new Set([
    'ORCA_BACKGROUND_LAUNCH', 'ORCA_ORCAD_SIDECAR', 'ORCA_SERVE_GPU', 'ORCA_DEV_SHM',
    'ORCA_DISABLE_GPU', 'ORCA_DISABLE_HTTP2', 'ORCA_E2E_HEADLESS', 'ORCA_E2E_HEADFUL'
  ])
  for (const key of Object.keys(process.env)) {
    if (/^(ORCA|KAPIL_CODE)_/i.test(key) && !controls.has(key)) {
      delete process.env[key]
    }
  }
  // This distribution is an unpacked app. Inherited AppImage variables belong to its parent.
  delete process.env.APPIMAGE
  delete process.env.APPDIR
  delete process.env.ARGV0
  const home = homedir()
  const xdg = process.env.XDG_CONFIG_HOME
  const base = process.platform === 'darwin'
    ? join(home, 'Library', 'Application Support')
    : process.platform === 'linux'
      ? (xdg && isAbsolute(xdg) ? xdg : join(home, '.config'))
      : app.getPath('appData')
  const profile = join(base, 'Build Point')
  mkdirSync(join(profile, 'Crashpad'), { mode: 0o700, recursive: true })
  if (process.env.ORCA_BACKGROUND_LAUNCH === '1' && process.env.BUILD_POINT_ISOLATED_ROOMS === '1') {
    app.setPath('home', home)
    app.setPath('appData', base)
  }
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setPath('crashDumps', join(profile, 'Crashpad'))
  process.env.ORCA_USER_DATA_PATH = profile
}
process.env.ORCA_TELEMETRY_DISABLED = '1'
process.env.ORCA_DISABLE_BUN_AOT_RUNTIME = '1'
process.env.ORCA_AGENT_HOOKS_DISABLED = '1'
`);
  patch("index", [
    ["import { app, clipboard, dialog, ipcMain } from 'electron'",
      "import './startup/build-point-environment'\nimport { app, clipboard, dialog, ipcMain } from 'electron'"],
    ["desktopLaunch: !state.isServeMode && !isBackgroundLaunch() && !isOrcadSidecarLaunch()",
      "desktopLaunch: false"],
    ["  !runWslHolderUninstallPreflight() &&\n  !runAgentHooksUninstallPreflight() &&",
      "  (app.isPackaged || (!runWslHolderUninstallPreflight() && !runAgentHooksUninstallPreflight())) &&"],
  ]);

  write(main + "startup/profile-startup/build-point-lock-temp.ts",
    readFileSync(new URL("./lock-temp.ts", import.meta.url), "utf8"));
  // The composite web check explicitly enumerates the main-side type graph.
  const startup = "../src/main/startup/profile-startup/";
  const lockEntry = JSON.stringify(startup + "single-instance-lock.ts") + ",";
  edit("config/tsconfig.tc.web.json", [
    [lockEntry, lockEntry + "\n    " + JSON.stringify(startup + "build-point-lock-temp.ts") + ","],
  ]);
  patch("startup/profile-startup/single-instance-lock", [
    ["import type { App } from 'electron'",
      "import type { App } from 'electron'\nimport { withLockTemp } from './build-point-lock-temp'"],
    ["if (!app.requestSingleInstanceLock({ launchKind }))",
      "if (!withLockTemp(() => app.requestSingleInstanceLock({ launchKind })))"],
  ]);
  patch("startup/linux-display/ensure-virtual-display", [
    ["orca-ide serve", "build-point-cli serve"],
  ]);

  // These IDs also select macOS cache, notification and managed-preference directories.
  const bundle = "io.github.kapilnchauhan77.buildpoint";
  for (const [file, suffix] of [
    ["window/desktop-integration/macos-press-and-hold-default", ""],
    ["notifications/macos-notification-bundle-id", ""],
    ["orca-profiles/managed-policy/managed-policy-paths", ""],
    ["uninstall/orca-install-identity", ""],
    ["computer/macos-permissions/macos-computer-use-permissions", ".computer-use"],
  ]) patch(file, [[`'com.stablyai.orca${suffix}'`, `'${bundle}${suffix}'`]]);
  patch("macos-permissions/macos-tcc-prompt-watch", [
    ...["", ".helper", ".dev", ".dev.helper", ".local", ".local.helper"].map((suffix) =>
      [`'com.stablyai.orca${suffix}'`, `'${bundle}${suffix}'`]),
  ]);
  patch("daemon/executable-host/macos/macos-daemon-job-label", [
    ["com.stablyai.orca.terminal.", bundle + ".terminal."],
  ]);
  const shared = "src/shared/remote-runtime/";
  for (const extension of ["ts", "json"]) {
    edit(shared + "orcad-distribution/local-build-compatibility-contract." + extension,
      [["com.stablyai.orca", bundle]]);
  }
  edit(shared + "serve-supervisor/serve-bundle-coordination.ts", [
    ["com.stablyai.orca.serve", bundle + ".serve"],
  ]);
  patch("ipc/orca-uninstall", [
    ["  const previews = new Map<string, UninstallPreview>()", `  if (app.isPackaged) {
    for (const action of ['getPlan', 'commitPlan', 'runStep', 'finish']) {
      ipc.handle('orcaUninstall:' + action, () => {
        throw new Error('Remove Build Point using its own installation tools.')
      })
    }
    return
  }
  const previews = new Map<string, UninstallPreview>()`],
  ]);
  patch("startup/main-process-preflight", [
    [`state.devAgentHookEndpointNamespace = state.devInstanceIdentity.isDev
    ? state.devInstanceIdentity.appUserModelId
    : undefined`, "state.devAgentHookEndpointNamespace = state.devInstanceIdentity.appUserModelId"],
    ["state.isServeMode ? 'unsupported-headless-serve' : 'interactive'", "'unsupported-headless-serve'"],
  ]);
  patch("startup/runtime-startup/main-process-runtime-launch", [
    ["const devWsPort = !app.isPackaged && !isE2E ? 16774 : undefined",
      `const isolated = process.env.ORCA_BACKGROUND_LAUNCH === '1' && process.env.BUILD_POINT_ISOLATED_ROOMS === '1'
  const roomPort = (process.platform === 'darwin' ? 6773 : 6772) + (isolated ? 10000 : 0)
  const devWsPort = isE2E || serveOptions ? undefined : roomPort`],
    // A link's port identifies the paired host. Never use the other machine's
    // port, even if a previous build persisted it as a fallback.
    ["...(devWsPort !== undefined ? { wsPort: devWsPort } : {}),",
      "...(devWsPort !== undefined ? { wsPort: devWsPort, pinnedBindHost: '127.0.0.1',\n" +
      "      preferPinnedWsPort: true, requirePinnedWsPort: true, keepLocalRpcOnPortConflict: true } : {}),"],
  ]);
  // A busy sharing port should disable invitations, not workers or the local CLI.
  // Explicit serve --port must still refuse to start when unavailable.
  patch("runtime/rpc/server/runtime-rpc-pairing-types", [
    ["  requirePinnedWsPort?: boolean", "  requirePinnedWsPort?: boolean\n  keepLocalRpcOnPortConflict?: boolean"],
  ]);
  patch("runtime/rpc/server/runtime-rpc-parts", [
    ["  requirePinnedWsPort = false,", "  requirePinnedWsPort = false,\n  keepLocalRpcOnPortConflict = false,"],
    ["{ userDataPath, pid, platform, enableWebSocket, keepaliveIntervalMs },",
      "{ userDataPath, pid, platform, enableWebSocket, keepaliveIntervalMs, keepLocalRpcOnPortConflict },"],
  ]);
  patch("runtime/rpc/server/runtime-rpc-lifecycle", [
    ["  keepaliveIntervalMs: number", "  keepaliveIntervalMs: number\n  keepLocalRpcOnPortConflict?: boolean"],
    ["if (error instanceof PinnedPortUnavailableError)",
      "if (error instanceof PinnedPortUnavailableError && !options.keepLocalRpcOnPortConflict)"],
  ]);
  // A paired desktop accepts the same limited guest protocol over a user-private
  // socket. It exposes neither the local CLI nor a second network listener.
  write(main + "runtime/rpc/server/build-point-room-host.ts",
    readFileSync(new URL("./room-host.ts", import.meta.url), "utf8"));
  patch("runtime/rpc/server/room-web-requests", [
    ["  admission: ClientAdmission\n): RequestListener {",
      "  admission: ClientAdmission,\n  source: 'loopback' | 'private-room-socket' = 'loopback'\n): RequestListener {"],
    ["classifyNetworkSource(request.socket.remoteAddress) !== 'loopback' ||",
      "(source === 'private-room-socket' ? request.socket.remoteAddress !== undefined\n" +
      "        : classifyNetworkSource(request.socket.remoteAddress) !== 'loopback') ||"],
  ]);
  patch("runtime/rpc/server/runtime-rpc", [
    ["import type { BotShareProvisionPhoneParams }", `import { startRoomHost } from './build-point-room-host'
import { roomWebRequests } from './room-web-requests'
import type { BotShareProvisionPhoneParams }`],
    ["  private startEnded = false", `  private startEnded = false
  private readonly pairedRequests?: ReturnType<typeof roomWebRequests>
  private stopRoomHost?: () => void`],
    ["    this.parts = createRuntimeRpcParts(options)", `    this.parts = createRuntimeRpcParts(options)
    if (options.keepLocalRpcOnPortConflict && process.env.BUILD_POINT_SSH_HOST) {
      this.pairedRequests = roomWebRequests(runtime, this.parts.admission, 'private-room-socket')
    }`],
    ["return this.parts.lifecycle.start().finally(() => {", `return this.parts.lifecycle.start().then(() => {
      const origin = this.roomWebOrigin()
      if (origin && this.pairedRequests && !this.stopRoomHost) {
        this.stopRoomHost = startRoomHost(origin, this.pairedRequests)
      }
    }).finally(() => {`],
    ["    return this.parts.lifecycle.stop()", `    this.stopRoomHost?.()
    this.stopRoomHost = undefined
    return this.parts.lifecycle.stop()`],
  ]);
  patch("daemon/executable-host/macos/macos-stable-daemon-launch", [
    ["  return null", `  // This distribution does not ship the signed launchd helper. Use the stock fork fallback.
  return 'not-eligible'`],
  ]);

  patch("cli/cli-installer", [
    ["export class CliInstaller {", "const globalCliEnabled = false\nexport class CliInstaller {"],
    ["async install(): Promise<CliInstallStatus> {",
      "async install(): Promise<CliInstallStatus> {\n    if (!globalCliEnabled) return this.getStatus()"],
    ["if (!this.environment.isPackaged) return this.getStatus()", "if (!globalCliEnabled) return this.getStatus()"],
    ["if (!this.environment.isPackaged) return Promise.resolve(null)",
      "if (!globalCliEnabled) return Promise.resolve(null)"],
    ["The bundled CLI launcher is missing from this Orca build.", "Build Point leaves your existing CLI unchanged."],
  ]);
  patch("startup/serve-launch/serve-cli-registration", [
    ["if (!app.isPackaged) return", "if (app.isPackaged || process.defaultApp) return"],
  ]);
  // Codex has its own startup pass outside the managed-hook branch. Also
  // protect existing user-wide entries when Settings changes after launch.
  patch("agent-hooks/installation/managed-agent-hook-startup", [
    ["  const birthProof = ensureAgentHookBirthProof(host.store)",
      "  if (!host.installManagedHooks) return\n  const birthProof = ensureAgentHookBirthProof(host.store)"],
  ]);
  patch("agent-hooks/installation/managed-agent-hook-controls", [
    ["  return serializeManagedAgentHookWork(settings, () => refreshScripts(options, settings))",
      "  if (process.env.ORCA_AGENT_HOOKS_DISABLED === '1') return Promise.resolve()\n  return serializeManagedAgentHookWork(settings, () => refreshScripts(options, settings))"],
    ...[
      "  return serializeManagedAgentHookWork(settings, () => installHooks(settings, options))",
      "  return serializeManagedAgentHookWork(options.launchSettings ?? null, async () =>",
      "  return serializeManagedAgentHookWork(settings, () => applyHooks(enabled, settings, options))",
    ].map((before) => [before, "  if (process.env.ORCA_AGENT_HOOKS_DISABLED === '1') return Promise.resolve([])\n" + before]),
    ["  options: RemoveOptions = {}\n): Promise<AgentHookInstallStatus[]> {",
      "  options: RemoveOptions = {}\n): Promise<AgentHookInstallStatus[]> {\n  if (process.env.ORCA_AGENT_HOOKS_DISABLED === '1') return []"],
  ]);

  // Keep dynamic import boundaries intact while declining all upstream update paths.
  patch("updater/updater-service-slot", [
    ["if (!app.isPackaged) throw new Error('Rebuild Build Point from source to update this development copy.')",
      `if (app.isPackaged || process.defaultApp) throw new Error('${updateHint}')`],
  ]);
  patch("updater/lifecycle/main-window-updater", [
    ["  if (!app.isPackaged) return\n  const [", "  if (app.isPackaged || process.defaultApp) return\n  const ["],
    ["  // Cold Windows/Defender", "  if (app.isPackaged) return markUpdaterSetupRegistered()\n  // Cold Windows/Defender"],
    ["  setImmediate(() => {\n    void setupAutoUpdaterWithAppProxy(null",
      "  if (app.isPackaged) return markUpdaterSetupRegistered()\n  setImmediate(() => {\n    void setupAutoUpdaterWithAppProxy(null"],
  ]);
  patch("updater/lifecycle/updater-ipc-handlers", [
    ["  ipcMain.handle('updater:check',", `  if (app.isPackaged) {
    for (const channel of UPDATER_IPC_CHANNELS) {
      if (channel === 'updater:getVersion' || channel === 'updater:getStatus') continue
      ipcMain.handle(channel, async (event) => {
        assertTrustedUpdaterRecoverySender(event)
        if (channel === 'updater:getInstallReadiness') return { ready: false }
        if (channel === 'updater:listBuilds') return { ok: false, message: '${updateHint}' }
        if (channel === 'updater:check' && process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
          const { dialog } = await import('electron')
          await dialog.showMessageBox({ message: 'Build Point ' + app.getVersion(), detail: '${updateHint}' })
        }
        return undefined
      })
    }
    return
  }
  ipcMain.handle('updater:check',`],
  ]);
  patch("startup/main-process-ready-foundation", [
    ["        isPackaged: true,", "        isPackaged: false,"],
    ["force: process.env.ORCA_ALWAYS_REPORT_SECRET_PROTECTION === '1',", "force: false,"],
    ["skipInDevelopment: !app.isPackaged", "skipInDevelopment: true"],
  ]);
  patch("telemetry/consent", [
    [`  if (isEnvVarTruthy('ORCA_TELEMETRY_DISABLED')) {
    return { effective: 'disabled', reason: 'orca_disabled' }
  }
  return null`, "  return { effective: 'disabled', reason: 'orca_disabled' }"],
  ]);
  patch("ipc/crash-reporting/crash-reporting-submission", [
    ["  // Keep feedback.ts out", `  if (process.env.ORCA_TELEMETRY_DISABLED === '1') {
    return { ok: false, status: null, error: 'Build Point keeps crash reports on this computer.', report: null }
  }
  // Keep feedback.ts out`],
  ]);
  patch("ipc/feedback/feedback", [
    ["  // Ignore discarded crash-lane", `  if (process.env.ORCA_TELEMETRY_DISABLED === '1') {
    return { ok: false, status: null, error: 'Use the Build Point issue tracker to send feedback.' }
  }
  // Ignore discarded crash-lane`],
  ]);

  for (const file of ["components/bots/groups/BotGroupShareDialog.tsx", "i18n/locales/en.json"]) {
    edit("src/renderer/src/" + file, [
      ["The local address works on this computer or through an SSH tunnel. For other devices, enter your trusted HTTPS proxy origin. Orca won’t open a port.",
        "Keep the suggested address for a paired Mac or Linux computer. Custom HTTPS links open in a browser."],
      ["Sharing needs Orca Web on the host and a group of agents on that host only.",
        "Use a group of local agents. If the sharing port is busy, free it and restart Build Point."],
    ]);
  }
  write(main + "menu/native-handoff.ts",
    readFileSync(new URL("./native-handoff/native-handoff.ts", import.meta.url), "utf8"));
  for (const name of ["share-room", "room-connection", "room-partition"]) {
    write(main + "menu/" + name + ".ts", readFileSync(new URL("./" + name + ".ts", import.meta.url), "utf8"));
  }
  patch("menu/register-app-menu", [
    ["import { BrowserWindow, Menu, app } from 'electron'", `import { BrowserWindow, Menu, app, dialog } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { focusedFullWindow } from '../window/app-window-registry'
import { joinSharedRoom } from './share-room'`],
    ["label: translateMain('menu.checkForUpdates', 'Check for Updates...'),",
      "label: 'Build Point Version and Updates…',"],
    ["      const modifierClick = !event.triggeredByAccelerator", `      if (app.isPackaged) {
        if (!isBackgroundLaunch()) {
          void dialog.showMessageBox({ message: 'Build Point ' + app.getVersion(), detail: '${updateHint}' })
        }
        return
      }
      const modifierClick = !event.triggeredByAccelerator`],
    ["    editMenu,\n    viewMenu,", `    editMenu,
    {
      label: 'Rooms',
      submenu: [
        {
          id: 'build-point-share-room',
          label: 'Share Active Thread or Group…',
          click: () => { focusedFullWindow()?.window.webContents.send('ui:shareBuildPointRoom') }
        },
        {
          id: 'build-point-join-room',
          label: 'Join Shared Room from Clipboard',
          accelerator: 'CmdOrCtrl+Alt+Shift+J',
          click: () => { void joinSharedRoom() }
        },
        { type: 'separator' },
        {
          label: 'How to Share',
          click: () => {
            if (!isBackgroundLaunch()) {
              void dialog.showMessageBox({
                message: 'Share a thread or group',
                detail: 'Click Share on a thread in Projects or Bots. Enter a guest name and keep the suggested address. Viewers can read the conversation. Contributors can ask the agent to act on your computer. Only give that access to people you trust. Terminal transcripts are view-only. Create a link. Check the guest, role and expiry. Choose Send to Mac or Send to Linux and confirm. Choose Join on the other desktop. To share manually, copy the private link before closing. On the other desktop, use Rooms → Join Shared Room from Clipboard.'
              })
            }
          }
        }
      ]
    },
    viewMenu,`],
  ]);
  // Only the trusted preload receives this request. The guest has no preload or IPC API.
  edit("src/preload/index.ts", [
    ["    contextBridge.exposeInMainWorld('api', api)", `    contextBridge.exposeInMainWorld('api', api)
    ipcRenderer.on('ui:shareBuildPointRoom', () => {
      const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-build-point-share]'))
        .filter((button) => !button.disabled && button.getClientRects().length > 0)
      if (buttons.length === 1) {
        buttons[0]?.click()
        return
      }
      const hint = document.createElement('div')
      hint.setAttribute('role', 'status')
      hint.textContent = 'Click Share beside a thread in Projects or Bots.'
      hint.style.cssText = 'position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:9999;padding:10px 15px;border:1px solid var(--border);border-radius:var(--radius);background:var(--popover);color:var(--popover-foreground)'
      document.body.append(hint)
      setTimeout(() => hint.remove(), 4500)
    })`],
  ]);
  edit("src/renderer/src/components/bots/groups/BotGroupShareDialog.tsx", [
    ['<Button type="button" variant="chat-ghost" size="icon-xs" aria-label={label}>',
      '<Button type="button" data-build-point-share="" variant="chat-ghost" size="icon-xs" aria-label={label}>'],
  ]);
  prepareThreadSharing({ edit, write });
  prepareRoomDelivery({ edit, write });
  preparePairedInvitations({ edit, write });
  prepareMacHelpers({ edit, read, write });
  prepareTerminalIntegration({ edit, write });
  prepareAgentDefaults({ edit, write });
  prepareLegacyApproval({ edit, read, write });
  prepareDesktopSkills({ edit, read, write });
  prepareWorkspacePanels({ edit, read, write });
  prepareCompactWeb({ edit, read, write });
  prepareCompactDesktop({ edit, read, write });
  prepareCodeDraft({ edit, read, write });
  prepareDraftNavigation({ edit, write });
  prepareGroupSetup({ edit, write });
  prepareGroupRestart({ edit });
  prepareOneTimeImport({ edit, write });
  prepareChatPicker({ edit, read, write });
  prepareQuoteSelection({ edit, read, write });
  prepareChatFind({ edit, read, write });
  prepareMobileSelection({ edit, write });
  preparePairedChat({ edit, write });
  prepareBrowserFocus({ edit });
}
