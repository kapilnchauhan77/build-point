// Clients predating the provider-settings choice only understand explicit
// chat permission modes. They must fall back to asking for permission.
export function prepareChatDefaults({ edit }) {
  edit("src/shared/settings/default-native-chat-settings.ts", [
    ["    nativeChatPermissionMode: 'full-access'", "    nativeChatPermissionMode: 'ask'"],
  ]);
  edit("src/renderer/src/components/onboarding/use-onboarding-yolo-permissions.ts", [
    ["settings?.agentPermissionDefault ?? 'full-access'", "settings?.agentPermissionDefault ?? 'own'"],
  ]);
}

// Keep provider approval settings and folder trust in the owner's hands.
// The default object is consulted only for absent settings. Never rewrite a profile.
export function prepareAgentDefaults({ edit, write }) {
  prepareChatDefaults({ edit });
  edit("src/shared/settings/default-global-settings.ts", [
    ["    agentPermissionDefault: 'full-access',", "    agentPermissionDefault: 'own',"],
    ["    agentWorkspaceTrustEnabled: true,", "    agentWorkspaceTrustEnabled: false,"],
  ]);

  // Brand only our own desktop's built-in shortcut. SSH hosts have their own
  // launcher names. Saved overrides and provider arguments remain verbatim.
  const catalog = "src/renderer/src/components/settings/agents/launch/";
  write(catalog + "build-point-agent-example.ts", `export function localAgentExample(id: string, command: string, platform: string) {
  if (id === 'claude-agent-teams') {
    if (platform === 'linux' && command === 'orca-ide claude-teams') {
      return 'build-point-cli claude-teams'
    }
    if (platform === 'darwin' && command === 'orca claude-teams') {
      return '"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli" claude-teams'
    }
  }
  return command
}
`);
  edit(catalog + "AgentLaunchSettingsCatalog.tsx", [
    ["  const isLocalTarget = detectionTarget.kind === 'local'", "  const isLocalTarget = detectionTarget.kind === 'local'\n  const localPlatform = isLocalTarget && window.buildPointDock ? window.api.platform.get().platform : null"],
    ["    defaultCmd: agent.cmd,", `    defaultCmd: localPlatform
      ? localAgentExample(agent.id, agent.cmd, localPlatform)
      : agent.cmd,`],
    ["import { useAppStateValue }", "import { localAgentExample } from './build-point-agent-example'\nimport { useAppStateValue }"],
  ]);

  // Old profiles can still deliberately use Full access. Tell the owner
  // about that choice only when issuing a contributor grant.
  edit("src/renderer/src/components/bots/groups/BotGroupShareDialog.tsx", [
    ["import { useIntlLocale, useTranslate }", "import { useAppStoreKey } from '@/store/use-app-store-keys'\nimport { useIntlLocale, useTranslate }"],
    ["  const grantRole = canContribute ? role : 'viewer'", `  const grantRole = canContribute ? role : 'viewer'
  const fullAccess = useAppStoreKey('settings', (settings) =>
    settings?.agentPermissionDefault === 'full-access' ||
    Object.values(settings?.agentPermissionOverrides ?? {}).includes('full-access')
  )`],
    ["Contributors can direct agents that use your files, tools and accounts. Only invite people you trust with that access.",
      "Contributors can direct agents to use files, tools and accounts. Check each agent’s permissions on its host and only invite people you trust."],
    ["          {grantRole === 'contributor' && (", `          {grantRole === 'contributor' && fullAccess && (
            <p role="alert" className="text-sm font-medium text-destructive">
              Full access is enabled for local agents. Review Settings → Agents.
            </p>
          )}
          {grantRole === 'contributor' && (`],
  ]);
}
