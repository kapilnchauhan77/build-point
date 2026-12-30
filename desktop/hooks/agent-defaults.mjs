// Keep provider approval settings and folder trust in the owner's hands.
// The default object is consulted only for absent settings. Never rewrite a profile.
export function prepareAgentDefaults({ edit, write }) {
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
    ["          {grantRole === 'contributor' && (", `          {grantRole === 'contributor' && fullAccess && (
            <p role="alert" className="text-sm font-medium text-destructive">
              Full access is enabled in agent settings. Check Settings → Agents before sharing.
            </p>
          )}
          {grantRole === 'contributor' && (`],
  ]);
}
