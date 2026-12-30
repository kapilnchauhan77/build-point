// Verify the staged permission resolver and settings factory without a user profile.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { compileFunction } from 'node:vm'

export function verifyAgentDefaults(stage) {
  const require = createRequire(join(stage, 'package.json'))
  const code = require('esbuild').buildSync({
    absWorkingDir: stage,
    alias: { '#shared': join(stage, 'src/shared') },
    stdin: {
      resolveDir: join(stage, 'src'),
      loader: 'ts',
      contents: `
        export { buildDefaultSettings } from './shared/settings/default-global-settings'
        export * from './shared/agent-launch/permissions/tui-agent-permission-choice'
        export { configuredChatPermissionMode } from './shared/agent-launch/permissions/agent-chat-permission-mode'
        export { savedYoloPermissions } from './renderer/src/components/onboarding/use-onboarding-yolo-permissions'
        export { localAgentExample } from './renderer/src/components/settings/agents/launch/build-point-agent-example'
      `
    },
    bundle: true, write: false, platform: 'node', target: 'node22', format: 'cjs'
  }).outputFiles[0].text
  const mod = { exports: {} }
  compileFunction(code, ['module', 'exports', 'require'])(mod, mod.exports, require)
  const api = mod.exports
  const clean = api.buildDefaultSettings({ workspaceDir: '/demo', notifications: {}, voice: {} })
  assert.equal(clean.agentPermissionDefault, 'own')
  assert.deepEqual(clean.agentPermissionOverrides, {})
  assert.deepEqual(clean.agentDefaultArgs, {})
  assert.deepEqual(clean.agentDefaultEnv, {})
  assert.equal(clean.agentWorkspaceTrustEnabled, false)
  assert.equal(clean.nativeChatPermissionMode, 'ask')
  for (const settings of [undefined, null, {}, clean, { agentPermissionDefault: 'ask' }]) {
    assert.equal(api.savedYoloPermissions(settings), false)
  }
  assert.equal(api.savedYoloPermissions({ agentPermissionDefault: 'full-access' }), true)
  assert.equal(api.savedYoloPermissions({ agentPermissionDefault: 'auto' }), true)
  for (const provider of ['claude', 'codex']) {
    assert.equal(api.configuredChatPermissionMode(provider, null, clean), 'own')
    assert.equal(api.configuredChatPermissionMode(provider, null, {
      nativeChatPermissionMode: clean.nativeChatPermissionMode
    }), 'ask')
    assert.equal(api.configuredChatPermissionMode(provider, 'full-access', clean), 'full-access')
  }
  for (const agent of ['claude', 'codex', 'claude-agent-teams', 'goose']) {
    const { choice } = api.resolveAgentPermission(agent, clean)
    assert.equal(choice, 'own')
    assert.equal(api.agentPermissionArgs(agent, choice), '')
    assert.deepEqual(api.agentPermissionEnv(agent, choice), {})
    const previous = { ...clean, agentPermissionDefault: 'ask', agentPermissionOverrides: { [agent]: 'full-access' } }
    assert.equal(api.resolveAgentPermission(agent, previous).choice, 'full-access')
  }
  const teams = 'claude-agent-teams'
  assert.equal(api.localAgentExample(teams, 'orca-ide claude-teams', 'linux'), 'build-point-cli claude-teams')
  assert.equal(api.localAgentExample(teams, 'orca claude-teams', 'darwin'),
    '"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli" claude-teams')
  assert.equal(api.localAgentExample(teams, 'my-command', 'darwin'), 'my-command')
  assert.equal(api.localAgentExample('other', 'orca-ide claude-teams', 'linux'), 'orca-ide claude-teams')
  assert.equal(api.localAgentExample(teams, 'orca-ide claude-teams', 'win32'), 'orca-ide claude-teams')
  console.log('New agent profiles, explicit permissions and local Teams commands passed')
}
