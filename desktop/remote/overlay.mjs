// Version-pinned edits to the staged source. The desktop deployer and its
// headless server must agree on the paths before either reads an activation.
export function applyRemoteOverlay({ edit }) {
  const patch = (file, replacements) => edit("src/main/" + file + ".ts", replacements);
  const slots = ".build-point-remote";
  const data = ".build-point-server";
  const state = ".build-point";

  // Includes install locks, rollback, machine claims, pinned Node and GC.
  patch("managed-server/install/remote-install-root", [
    ["RELAY_REMOTE_DIR = '.orca-remote'", `RELAY_REMOTE_DIR = '${slots}'`],
  ]);
  edit("src/shared/remote-runtime/serve-supervisor/orcad-supervised-update-handoff.ts", [
    ["ORCAD_REMOTE_DIRNAME = '.orca-remote'", `ORCAD_REMOTE_DIRNAME = '${slots}'`],
  ]);
  patch("managed-server/host-state/orcad-machine-home", [
    ["'.orca/.profile-state-access'", `'${data}/.profile-state-access'`],
    ["`.orca-${machineKey.slice(0, 8)}`", "`.bp-server-${machineKey.slice(0, 8)}`"],
    ["  const claim = `\"$HOME\"/", `  const privateRoots = [RELAY_REMOTE_DIR, '${data}', '${state}']
    .map((name) => '"$HOME"/' + quotePosixShell(name)).join(' ')
  const claim = \`"$HOME"/`],
    ["    `printf '%s", `    \`for bp_root in \${privateRoots}; do if [ -L "$bp_root" ]; then echo 'Build Point requires its own remote directories.' >&2; exit 1; fi; done;\`,
    \`printf '%s`],
  ]);
  patch("managed-server/install/orcad-remote-context", [
    ...["const probe = parseOrcadMachineHomeProbe(", "const orcadHome = orcadMachineHomeDir("].map(
      (next) => {
        const match = `joinRemotePath(host, loginHome, '.orca')\n    }\n  }\n  ${next}`;
        return [match, match.replace(".orca", data)];
      }
    ),
  ]);
  patch("orcad/host-runtime/orcad-app-paths", [
    ["join(xdg, 'Orca') : join(homedir(), '.orca')",
      `join(xdg, 'Build Point Server') : join(homedir(), '${data}')`],
  ]);
  patch("orcad/instance-lock/orcad-lock-ended-pid-namespace", [
    ["join(homedir(), '.orca')", `join(homedir(), '${data}')`],
    ["The Orca app uses only ~/.orca in this distro", `Build Point uses only ~/${data} in this distro`],
  ]);
  patch("pty/history/worktree-history-file-path", [
    ["\\\\.orca-remote/terminal-history/", "\\\\.(?:orca-remote|build-point-remote)/terminal-history/"],
  ]);

  // orcad prepares its own sealing key and offers to seal old credentials
  // independently of Electron. Never migrate another installation's files.
  patch("credentials/orca-user-directory", [
    ["export function orcaUserDir(): string {", `let server = false
export function useBuildPointServerCredentials(): void {
  server = true
}

export function orcaUserDir(): string {`],
    ["join(homedir(), '.orca')", `join(homedir(), '${state}', server ? 'server' : 'desktop')`],
    ["mkdir(dir, { recursive: true })", "mkdir(dir, { recursive: true, mode: 0o700 })"],
  ]);
  patch("orcad/host-runtime/orcad-host-adapters", [
    ["orcadSecretStore.prepare({ keyDir, userDataPath })",
      "orcadSecretStore.prepare({ keyDir, userDataPath, legacyKeyring: null })"],
  ]);
  for (const [file, path] of [
    ["daemon/admission/host-terminal-policy", "join(home, '.orca', 'host-settings'"],
    ["keybindings/keybinding-file", "join(homePath, '.orca', 'keybindings.json')"],
    ["agent-hooks/installation/locking/managed-hook-install-lock", "join(home, '.orca')"],
  ]) patch(file, [[path, path.replace(".orca", state)]]);

  // The standalone server bypasses the desktop bootstrap. Apply the same
  // hook/update policy here, before it sets up listeners and opens the store.
  patch("orcad/host-runtime/orcad-entry", [
    ["import process from 'node:process'", `import process from 'node:process'
import { useBuildPointServerCredentials } from '../../credentials/orca-user-directory'`],
    ["  installOrcadHostAdapters()", `  useBuildPointServerCredentials()
  process.env.ORCA_AGENT_HOOKS_DISABLED = '1'
  process.env.ORCA_TELEMETRY_DISABLED = '1'
  process.env.ORCA_DISABLE_BUN_AOT_RUNTIME = '1'
  delete process.env.ORCA_HEADLESS_SECRET_STORE
  installOrcadHostAdapters()`],
    ["  return startBackendCore({", `  return startBackendCore({
    agentHookEndpointNamespace: 'build-point',`],
  ]);
  patch("orcad/host-runtime/orcad-managed-agent-hooks", [
    ["  const published = Promise.withResolvers<void>()", `  if (process.env.ORCA_AGENT_HOOKS_DISABLED === '1') {
    setStatusHooksEnabled(false)
    return { readinessPublished: () => undefined }
  }
  const published = Promise.withResolvers<void>()`],
  ]);
  patch("orcad/updates/orcad-remote-updater-eligibility", [
    [`  return launch.supervisorOwned && !launch.managed
    ? asLinuxServerArch(launch.platform, launch.arch)
    : null`, `  // Only the verified template from a Build Point desktop may upgrade this server.
  void launch
  return null`],
  ]);
  patch("orcad/serve-startup/orcad-cli-launcher", [
    ["const names = process.platform === 'linux' ? ['orca', 'orca-ide'] : ['orca']",
      "const names = process.platform === 'linux' ? ['orca', 'orca-ide', 'build-point-cli'] : ['orca', 'build-point-cli']"],
  ]);

  // Remedies should refer to the same directory the deployment actually uses.
  const noexec = "from ~/.orca-remote, so Orca can’t";
  for (const file of ["main/ssh/host-server/ssh-host-unserved-status", "renderer/src/ssh/ssh-host-fixable-unavailable-copy"]) {
    edit("src/" + file + ".ts", [[noexec, `from ~/${slots}, so Build Point can’t`]]);
  }
  edit("src/renderer/src/runtime/hosts/updates/managed-server-copy.ts", [
    ...["start the update", "roll back"].map((action) => {
      const hint = `did not ${action}. Check orcad.log in the server’s install folder under ~/.orca-remote`;
      return [hint, hint.replace(".orca-remote", slots)];
    }),
  ]);
}
