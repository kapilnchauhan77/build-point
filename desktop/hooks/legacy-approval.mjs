// The 1.4.327 factory supplies a typed default, but the profile reader,
// old clients and an early launch can all have only a few saved fields.
// A missing field must never manufacture an approval or folder trust.
export function prepareLegacyApproval({ edit }) {
  const choices = "src/shared/agent-launch/choices/";
  edit(choices + "tui-agent-launch-defaults.ts", [
    ["// What an untouched agent ran with before permissions were stored as a choice; legacy text only.",
      "// Older clients need explicit empty entries. Full access still uses the separate permission recipes."],
    ["Readonly<Record<string, string | undefined>> = YOLO_TUI_AGENT_ARGS",
      `Readonly<Record<string, string | undefined>> = Object.fromEntries(
    Object.keys(YOLO_TUI_AGENT_ARGS).map((agent) => [agent, ''])
  )`],
    ["  YOLO_TUI_AGENT_ENV\n", "  Object.fromEntries(Object.keys(YOLO_TUI_AGENT_ENV).map((agent) => [agent, {}]))\n"],
    ["Legacy missing Arguments use Orca’s bypass default; Manual stores an explicit empty value that overrides it.",
      "Check the effective launch, including any explicit user arguments."],
  ]);
  edit(choices + "agent-launch-profile.ts", [
    ["import { YOLO_TUI_AGENT_ARGS } from '../permissions/tui-agent-permissions'\n", ""],
    [`  const userArgs =
    input.userArgs ??
    settings?.agentDefaultArgs?.[agent] ??
    (typed || input.choices?.permissionMode !== undefined ? '' : (YOLO_TUI_AGENT_ARGS[agent] ?? ''))`,
      "  const userArgs = input.userArgs ?? settings?.agentDefaultArgs?.[agent] ?? ''"],
  ]);

  // This historical rewrite appended a folder-trust override. Do not clear or
  // broaden a user's existing explicit command when the defaults change.
  edit("src/main/persistence/applying-settings/terminal-settings-migrations.ts", [
    [`  if (existingArgs.devin === '--permission-mode bypass') {
    existingArgs.devin = DEFAULT_TUI_AGENT_ARGS.devin
  }
`, ""],
    ["// Pin newly added agents to manual; missing keys otherwise inherit current yolo defaults.",
      "// Pin newly added agents to manual for older clients."],
  ]);
  const web = "src/renderer/src/web/preload-api/preferences/web-preference-normalization.ts";
  edit(web, [
    [`import {
  YOLO_TUI_AGENT_ARGS,
  YOLO_TUI_AGENT_ENV
} from '../../../../../shared/agent-launch/permissions/tui-agent-permissions'
`, ""],
    ["  normalizeTuiAgentArgsRecord,\n", "  DEFAULT_TUI_AGENT_ARGS,\n  DEFAULT_TUI_AGENT_ENV,\n  normalizeTuiAgentArgsRecord,\n"],
    ["...YOLO_TUI_AGENT_ARGS, ...stored.agentDefaultArgs", "...DEFAULT_TUI_AGENT_ARGS, ...stored.agentDefaultArgs"],
    ["...YOLO_TUI_AGENT_ENV, ...stored.agentDefaultEnv", "...DEFAULT_TUI_AGENT_ENV, ...stored.agentDefaultEnv"],
  ]);

  // An unavailable host setting is not affirmative permission. A saved
  // global opt-in still respects each repository's "Let agents ask".
  edit("src/shared/agent-launch/permissions/agent-workspace-trust-decision.ts", [
    ["pre-trust unless the repo opted out. Defaults on.", "pre-trust unless the repo opted out. Defaults off."],
    ["return globalEnabled !== false &&", "return globalEnabled === true &&"],
  ]);
  edit("src/main/persistence/tracking-repos/agent-workspace-trust-existing-repos-migration.ts", [
    ["Repos saved before per-repo decisions keep pre-trust once, unless the user had turned it off globally.",
      "Only carry trust forward for repositories with a saved global opt-in."],
    ["if (settings?.agentWorkspaceTrustEnabled === false)", "if (settings?.agentWorkspaceTrustEnabled !== true)"],
  ]);
  for (const file of ["agents/behavior/AgentWorkspaceTrustSetting", "repository/RepositoryAgentTrustSection"]) {
    edit("src/renderer/src/components/settings/" + file + ".tsx", [
      ["agentWorkspaceTrustEnabled !== false", "agentWorkspaceTrustEnabled === true"],
    ]);
  }
}
