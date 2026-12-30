import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'

function mapper(stage) {
  const project = join(import.meta.dirname, '../..')
  const deps = existsSync(join(project, 'node_modules/esbuild/package.json')) ? project : stage
  const esbuild = createRequire(join(deps, 'package.json'))('esbuild')
  const staged = join(stage, 'src/main/build-point-import/prefs-map.ts')
  const build = esbuild.buildSync({
    entryPoints: [existsSync(staged) ? staged : join(import.meta.dirname, 'prefs-map.ts')],
    alias: { '#shared': join(stage, 'src/shared') },
    nodePaths: [join(stage, 'node_modules')],
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    bundle: true,
    write: false,
    metafile: true
  })
  assert.deepEqual(Object.values(build.metafile.outputs)[0].imports, [])
  const mod = { exports: {} }
  compileFunction(build.outputFiles[0].text, ['module', 'exports', 'require'])(
    mod,
    mod.exports,
    () => assert.fail('Preference mapping attempted external I/O')
  )
  return mod.exports.mapPreferences
}

export function verifyPreferences(stage) {
  const map = mapper(resolve(stage))
  const secret = 'sk-synthetic-denied'
  const raw = {
    theme: 'dark',
    agentDefaultSurface: 'terminal',
    editorKeybindings: 'vim',
    nativeChatSendShortcut: 'mod-enter',
    nativeChatAppearance: { fontFamily: 'JetBrains Mono', codeFontSize: 17, token: secret },
    unifiedSidebarView: { workspaces: false, threadGroupBy: 'repo', status: true, auth: secret },
    newTabMenuLayout: {
      order: ['browser', 'plugin-file:' + secret, 'terminal:' + secret, 'browser', 'markdown'],
      hidden: ['mobile-emulator', secret]
    },
    disabledTuiAgents: ['aider', 'aider', secret],
    nativeChatProviders: { codex: true, claude: false, [secret]: true },
    agentLaunchChoices: {
      claude: { model: 'opus', options: { effort: 'high', permissionMode: 'unsafe', secret } },
      codex: { model: 'gpt-5.4', options: { effort: 'xhigh', token: secret } },
      unknown: { model: secret }
    },
    nativeChatSessionOptions: {
      codex: {
        interactive: { model: 'gpt-5.5', valuesByModel: { 'gpt-5.5': { effort: 'high', secret } } }
      },
      claude: {
        interactiveByAccount: { system: { model: 'sonnet' }, 'managed:old-id': { model: 'haiku' } }
      }
    },
    managedAccountDisplayNames: { claude: { 'old-id': 'Work' }, codex: { 'old-id': secret } },
    activeCodexManagedAccountIdsByRuntime: { host: 'old-id' },
    activeClaudeManagedAccountId: 'old-id',
    claudeManagedAccounts: [
      { id: 'old-id', email: 'fixture@example.invalid', managedAuthPath: '/fake/managed/auth' }
    ],
    codexManagedAccounts: [
      { id: 'old-id', managedHomePath: '/fake/managed/home' },
      { id: 'old-id' }
    ],
    agentDefaultArgs: { codex: secret },
    agentCmdOverrides: { claude: secret },
    agentDefaultEnv: { claude: { KEY: secret } },
    agentHookAdmission: { v: 3 },
    agentStatusHooksEnabled: true,
    telemetry: { installId: secret },
    plugins: [secret],
    activeRuntimeEnvironmentId: secret,
    opencodeSessionCookie: secret,
    githubToken: secret,
    httpProxyUrl: secret,
    terminalQuickCommands: [secret],
    editorFormatOnSave: true,
    skipDeleteChatConfirm: true,
    editorAutoSave: true,
    keybindings: { 'app.settings': ['Mod+Comma'], 'editor.find': 'Mod+P' }
  }
  const original = JSON.stringify(raw)
  const file = new Map([
    ['appearance.theme', 'light'],
    ['agents.openAs', 'chat'],
    ['agents.defaultAgent', 'codex'],
    ['tab.switchOrder', 'recent'],
    ['editor.fontSize', 17],
    ['editor.fontFamily', secret],
    ['editor.formatOnSave', true],
    ['chat.autoName', true],
    ['links.previews', true],
    ['confirm.deleteChat', false],
    ['executable', secret]
  ])
  const result = map(raw, file, {
    keybindings: {
      'editor.find': 'Mod+F',
      'editor.toggleWordWrap': 'Alt+Z',
      'plugin:sample.demo/test': 'Alt+P',
      'fileExplorer.delete': 'Alt+D',
      'terminal.paste': 'Ctrl+V',
      'tab.newAgent.codex': 'Alt+M',
      'editor.save': secret
    },
    platforms: { [process.platform]: { 'editor.find': 'Control+F' } }
  })
  assert.equal(JSON.stringify(raw), original)
  assert.deepEqual(result.providers, ['codex', 'claude'])
  assert.deepEqual(result.accounts, [
    { provider: 'claude', label: 'Work' },
    { provider: 'codex', label: 'Account 1' }
  ])
  assert.ok(result.skipped > 15)
  assert.deepEqual(result.settings, {
    theme: 'light',
    agentDefaultSurface: 'chat',
    defaultTuiAgent: 'codex',
    ctrlTabOrderMode: 'mru',
    editorFontSize: 17,
    editorKeybindings: 'vim',
    nativeChatSendShortcut: 'mod-enter',
    nativeChatAppearance: { fontFamily: 'JetBrains Mono', codeFontSize: 17 },
    unifiedSidebarView: { workspaces: false, threadGroupBy: 'repo', status: true },
    newTabMenuLayout: { order: ['browser', 'markdown'], hidden: ['mobile-emulator'] },
    disabledTuiAgents: ['aider'],
    nativeChatProviders: { codex: true, claude: false },
    agentLaunchChoices: {
      claude: { model: 'opus', options: { effort: 'high' } },
      codex: { model: 'gpt-5.4', options: { effort: 'xhigh' } }
    },
    nativeChatSessionOptions: {
      codex: {
        interactive: { model: 'gpt-5.5', valuesByModel: { 'gpt-5.5': { effort: 'high' } } }
      },
      claude: { interactiveByAccount: { system: { model: 'sonnet' } } }
    },
    keybindings: {
      'editor.find': ['Ctrl+F'],
      'editor.toggleWordWrap': ['Alt+Z'],
      'app.settings': ['Mod+Comma']
    }
  })
  assert.doesNotMatch(
    JSON.stringify(result),
    /synthetic-denied|old-id|example[.]invalid|fake|managed:|unsafe/
  )
  for (const value of [null, 42, 'bad', [], JSON.parse('{"__proto__":{"theme":"light"}}')])
    assert.deepEqual(map(value).settings, {})
  for (const value of [
    '../unsafe',
    '--help',
    'gpt-5.4;env',
    'x@example.invalid',
    secret,
    'a'.repeat(60),
    'bad\\nline',
    'auth token'
  ]) {
    const dropped = map({
      agentLaunchChoices: { codex: { model: value } },
      managedAccountDisplayNames: { codex: { a: value } },
      codexManagedAccounts: [{ id: 'a' }]
    })
    assert.deepEqual(dropped.settings, {})
    assert.equal(dropped.accounts[0].label, 'Account 1')
  }
  const pending = { theme: 'dark', settingsFileState: { pending: { theme: { base: 'light' } } } }
  assert.equal(map(pending, { 'appearance.theme': 'light' }).settings.theme, 'dark')
  assert.equal(map(pending, { 'appearance.theme': 'system' }).settings.theme, 'system')
  assert.equal(
    map({ ...pending, settingsFileState: { paused: true } }, { theme: 'light' }).settings.theme,
    'dark'
  )
  assert.deepEqual(
    map({ theme: 'dark', settingsFileState: { governed: ['theme'] } }, {}).settings,
    {}
  )
  assert.deepEqual(
    map({ editorFontSize: 17 }, { 'editor.fontSize': 401, editorFontSize: 21 }).settings,
    { editorFontSize: 21 }
  )
  assert.deepEqual(map({ theme: 'dark' }, { 'appearance.theme': 'malformed' }).settings, {
    theme: 'dark'
  })
  assert.deepEqual(
    map({}, { defaultTuiAgent: 'none', ctrlTabOrderMode: 'position', prAutoRefresh: 'manual' })
      .settings,
    { defaultTuiAgent: 'blank', ctrlTabOrderMode: 'sequential', prAutoRefresh: 'off' }
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyPreferences(process.argv[2])
  console.log(
    'Synthetic import verified. Preferences, provider choices, relogin labels and shortcut precedence passed without loading a profile.'
  )
}
