"use strict";
// Only change known built-in messages. Never filter a live error, file name,
// server response or transcript. An older client can still send the old text.
module.exports = function messages(change) {
  const edit = (name, ...replacements) => change("src/" + name + ".ts", replacements);
  const rename = (text, count = 1) => [text, text.replaceAll("Orca", "Build Point"), count];
  const either = (condition) => [
    condition,
    "(" + condition + " || " + condition.replaceAll("Orca", "Build Point") + ")",
  ];

  // These bracketed notices are written to the terminal by the renderer.
  // Leave the surrounding control bytes and the agent protocol markers alone.
  edit(
    "renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-limits",
    rename("[Orca skipped hidden terminal output because main recovery was unavailable.]"),
    rename("[Orca could not restore this terminal's history from its host.]"),
  );
  edit(
    "renderer/src/lib/pane-manager/terminal-output/pane-terminal-output-queue-registry",
    rename("[Orca skipped hidden terminal output because the backlog grew too large.]"),
    rename("[Orca skipped a burst of terminal output because the backlog grew too large.]"),
  );
  // Keep the bundled third-party guides, command names and skill IDs intact.
  edit(
    "cli/skills/skill-sharing",
    ["from an Orca terminal", "from a Build Point terminal"],
    rename("The connected Orca runtime does not support agent skill sharing yet. Update Orca"),
  );
  edit("cli/skills/skill-guide-get", rename("the Orca feature it covers"));
  edit(
    "cli/skills/bundled-skill-install-command",
    rename("orca to the Orca host"),
    rename("Orca moves each copy it replaces"),
    rename("No Orca skills are installed here"),
  );
  edit(
    "cli/skills/bundled-skill-install-lines",
    rename("Orca won't remind you."),
    rename("Orca won't mention this copy again."),
  );
  edit(
    "shared/remote-runtime/remote-runtime-connect-bound",
    rename("Could not connect to the remote Orca runtime"),
  );
  edit(
    "shared/remote-runtime/remote-runtime-connection-hint",
    ["remote orca runtime", "remote (?:orca|build point) runtime", 3],
    [
      "const named = message.startsWith(",
      "const named = message.startsWith(\x60Could not connect to the remote Orca runtime at $" +
        "{origin}:\x60) || message.startsWith(",
    ],
  );
  edit("shared/remote-runtime/remote-runtime-client-error-classification", [
    "const message = error.message.toLowerCase()",
    "const message = error.message.toLowerCase().replaceAll('remote build point runtime', 'remote orca runtime')",
  ]);
  edit(
    "shared/agent-launch/startup/host-account-launch-env",
    rename("Accounts for this WSL host are managed in the Orca desktop app"),
    [
      "return message.includes(HOST_ACCOUNTS_MANAGED_BY_DESKTOP_PREFIX)",
      "return message.includes(HOST_ACCOUNTS_MANAGED_BY_DESKTOP_PREFIX) || message.includes('Accounts for this WSL host are managed in the Orca desktop app')",
    ],
  );
  for (const file of [
    "main/ipc/runtime-client/backend-core-ipc-forwarding",
    "shared/backend/backend-port-rpc-outgoing",
  ])
    edit(file, rename("Orca disconnected. Try again after it reconnects."));
  edit(
    "main/credentials/protected-secret-async-cache",
    either("error.message.includes('Orca disconnected')"),
  );
  edit(
    "renderer/src/diagnostics/telemetry/workflow-outcomes",
    ["Orca cannot confirm the checkout at", "(?:Orca|Build Point) cannot confirm the checkout at"],
    ["Orca left it in place", "(?:Orca|Build Point) left it in place"],
  );
  edit("renderer/src/components/cmd-j/app-quick-actions", [
    "'restart orca', 'restart'",
    "'restart build point', 'restart orca', 'restart'",
  ]);
  edit("cli/runtime/profile/metadata", rename("Could not read Orca runtime metadata at"));
  edit(
    "cli/mcp/mcp-connect",
    either("error.message.startsWith('Could not read Orca runtime metadata')"),
  );
  edit("cli/runtime/serve/supervision/serve-service-unit", rename("Description=Orca server"));
  for (const file of [
    "main/plugins/panels/plugin-panel-controller",
    "main/plugins/workers/host-api/plugin-host-method-bindings",
    "main/runtime/rpc/methods/plugins/plugin-view",
    "main/runtime/rpc/methods/plugins/plugins",
  ])
    edit(file, rename("only available in the Orca desktop app"));
  edit(
    "cli/plugins/dev-watch/plugin-dev-watch-shot",
    either("error.response.error.message.includes('only available in the Orca desktop app')"),
  );
  for (const file of [
    "main/plugins/workers/child-runtime/plugin-host-runtime",
    "shared/plugins/declarative/testing/testing-worker",
  ])
    edit(file, rename("Orca calls the default export"));
  for (const file of [
    "main/browser/extensions/installation/browser-extension-install-store",
    "main/local-builds/local-build-compatibility",
  ])
    edit(file, rename("Restart Orca and try again."));
  for (const file of [
    "cli/agents/agent-launch-recovery",
    "cli/workspaces/worktree-create-idempotency",
  ])
    edit(file, ["Restart Orca and try again\\.", "Restart (?:Orca|Build Point) and try again\\."]);
  edit("cli/orchestration/recovery/orchestration-mutation-recovery", [
    ".replace(' Restart Orca and try again.', '')",
    ".replace(/ Restart (?:Orca|Build Point) and try again\\./, '')",
  ]);
  edit("main/cli/appimage/appimage-stable-launcher", rename("Orca CLI is not ready; reopen Orca"));
  edit(
    "main/cli/launchers/linux-terminal-orca-cli-shim",
    rename("Orca CLI is unavailable; reopen Orca"),
  );
  edit(
    "main/cli/wsl/wsl-cli-scripts",
    rename("Orca WSL CLI requires", 2),
    rename("Invalid Orca WSL CLI bridge invocation.", 3),
    rename("Unable to start the Orca Windows CLI launcher."),
  );
  edit("main/wsl/execution/wsl-managed-cli-path-restore", rename("Orca CLI unavailable:"));
  edit(
    "main/pty/shell-startup/legacy-terminal-posix-tombstone",
    rename("Orca compatibility wrapper could not locate"),
  );
  edit(
    "main/claude/theme-sync/claude-code-theme-sync",
    rename("Could not select the Orca theme in"),
    rename("Skipping sync: Orca cannot read"),
  );
};
