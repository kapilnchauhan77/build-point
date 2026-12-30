// Managed terminals can start with no user bin directory on PATH.
// Keep existing resume and session command names fully compatible.
export function prepareTerminalAlias({ edit }) {
  edit('src/main/cli/launchers/linux-terminal-orca-cli-shim.ts', [
    ['    [aliasPath, ALIAS_SCRIPT]', `    [aliasPath, ALIAS_SCRIPT],
    [join(shimDir, 'build-point-cli'), ALIAS_SCRIPT]`]
  ])
}

// Limit command display changes to local help and Settings. Remote handoffs,
// compatibility checks and the machine-readable --version stay untouched.
export function prepareCliBrand({ edit }) {
  const mac = '"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli"';
  const linux = '"$HOME/.local/bin/build-point-cli"';

  edit("src/cli/discovery/root-help.ts", [
    ["    'orca',\n    '',\n    'Usage: orca <command> [options]',",
      "    'Build Point CLI',\n    '',\n    'Usage: orca <command> [options]',"],
  ]);
  edit("src/cli/discovery/help.ts", [
    ["import { withInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'",
      "import { withInvokedCliCommand as platformHelp } from '../orchestration/recovery/runtime-compatibility'"],
    ["export function printHelp(", `// Render authored command examples only. Retain paths, selectors, protocol names and skill IDs.
function withInvokedCliCommand(text: string): string {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return platformHelp(text)
  const command = process.platform === 'darwin' ? '${mac}' : 'build-point-cli'
  return text.replace(/(^[ \\t]*(?:\\$ )?|Usage: |\\x60|\\b[Rr]un )orca(?:-ide|-dev)?(?=\\s|$|\\x60)/gm,
    (_match, prefix: string) => prefix + command)
}

export function printHelp(`],
  ]);
  edit("src/cli/cli-main.ts", [
    ["Could not determine the Orca version for this build.", "Could not determine the Build Point version."],
  ]);

  // Keep the original skill panel, browser-mode behavior and Windows registration.
  edit("src/renderer/src/components/settings/cli/install/CliSection.tsx", [
    ['        <div data-settings-row="" className="space-y-3 py-3">',
      `        {!isBrowserManaged && (currentPlatform === 'linux' || currentPlatform === 'darwin') ? (
          <div data-settings-row="" className="space-y-2 py-3">
            <Label>Build Point CLI</Label>
            <p className="text-xs text-muted-foreground">
              {currentPlatform === 'darwin'
                ? 'Run the command bundled with Build Point in Terminal.'
                : 'Run build-point-cli in a terminal. If it is outside your PATH, use this full command.'}
            </p>
            <code className="block select-all break-all rounded-md bg-muted px-3 py-2 text-xs">
              {currentPlatform === 'darwin' ? '${mac} --help' : '${linux} --help'}
            </code>
          </div>
        ) : (
        <div data-settings-row="" className="space-y-3 py-3">`],
    ['        </div>\n\n        {!isBrowserManaged ? (\n          <div id={GENERAL_SETTING_ANCHORS.cliSkill}>',
      '        </div>\n        )}\n\n        {!isBrowserManaged ? (\n          <div id={GENERAL_SETTING_ANCHORS.cliSkill}>'],
  ]);
}
