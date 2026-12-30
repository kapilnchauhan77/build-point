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

// Run the actual .327 settings normalization and chat launch selection in memory.
// Keep this separate from the importer's stricter no-imports test above.
function verifyFirstLoad(stage, settings, inactive, disabled) {
  const require = createRequire(join(stage, 'package.json'))
  const { outputFiles } = require('esbuild').buildSync({
    absWorkingDir: stage,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    alias: { '#shared': join(stage, 'src/shared') },
    stdin: {
      resolveDir: join(stage, 'src/main/persistence/loading-store/profile-loading'),
      contents: `
        export { prepareLoadedProfileSettings } from './prepare-loaded-profile-settings'
        export { prepareLoadedTerminalSettings } from './prepare-loaded-terminal-settings'
        export { normalizeLoadedGlobalSettings } from './normalize-loaded-global-settings'
        export { LoadedCohortMigrationOperations } from './loaded-cohort-migrations'
        export { NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE } from '#shared/feature-education/chat-ui-launch-tip-audience'
        export { getDefaultPersistedState } from '#shared/orca-profiles/constants'
        export {
          structuredLaunchSeedOptions, applyNativeChatSessionOptionSettingsMutation, interactiveChatPicks
        } from '#shared/native-chat/input/session-options/native-chat-session-option-defaults'
      `
    }
  })
  const mod = { exports: {} }
  const home = '/synthetic'
  compileFunction(outputFiles[0].text, ['module', 'exports', 'require', '__filename', '__dirname'])(
    mod,
    mod.exports,
    (name) => {
      if (name === 'node:os') {
        return { homedir: () => home }
      }
      if (name === 'node:fs') {
        return {}
      }
      assert.ok(['zod', 'smol-toml', 'node:crypto', 'node:path'].includes(name))
      return require(name)
    },
    join(home, 'check.cjs'),
    home
  )
  const api = mod.exports
  function reload(settings) {
    const state = api.getDefaultPersistedState(home)
    state.chatUiLaunchTipAudience = api.NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE
    Object.assign(state.settings, settings)
    const saved = JSON.parse(JSON.stringify(state))
    const terminal = api.prepareLoadedTerminalSettings(saved, () => {})
    const profile = api.prepareLoadedProfileSettings(saved, terminal.defaults, () => {})
    const normalized = api.normalizeLoadedGlobalSettings(saved, terminal, profile)
    const cohort = new api.LoadedCohortMigrationOperations({ load: { requestSave() {} } })
    return cohort.carryChatUiChoices(
      { ...saved, settings: normalized },
      saved,
      cohort.captureChatUiLaunchTipAudience(saved)
    ).settings
  }
  const optedOut = reload(disabled)
  for (const key of Object.keys(disabled)) {
    assert.equal(optedOut[key], false, key + ' was enabled on first launch')
  }
  assert.equal(optedOut.pluginSystemDefaultedOn, true)
  assert.equal(optedOut.nativeChatAutoContinueAfterUsageLimitDefaultedOn, true)
  const dormant = reload(inactive)
  assert.deepEqual(dormant.nativeChatSessionOptions, inactive.nativeChatSessionOptions)
  for (const [agent, model, effort] of [['codex', 'gpt-5.5', 'high'], ['claude', 'sonnet', 'medium']]) {
    const seed = api.structuredLaunchSeedOptions(dormant, agent, 'chat')
    assert.equal(seed?.model, undefined)
    assert.equal(seed?.effort, undefined)
    const options = api.applyNativeChatSessionOptionSettingsMutation(dormant.nativeChatSessionOptions, {
      type: 'apply-picks', agent, picks: [{ modelId: model, optionId: 'model', value: model }]
    })
    const pick = api.interactiveChatPicks({ nativeChatSessionOptions: options }, agent)
    assert.equal(pick.model, model)
    assert.deepEqual(pick.valuesByModel[model], { effort })
  }
  const restored = reload(settings)
  assert.deepEqual(restored.agentLaunchChoices, settings.agentLaunchChoices)
  assert.deepEqual(restored.nativeChatSessionOptions, settings.nativeChatSessionOptions)
  assert.equal(api.structuredLaunchSeedOptions(restored, 'codex', 'chat').model, 'gpt-5.5')
  let picks = restored.nativeChatSessionOptions
  for (const [id, effort] of [['gpt-5.4', 'xhigh'], ['gpt-5.5', 'high']]) {
    picks = api.applyNativeChatSessionOptionSettingsMutation(picks, {
      type: 'apply-picks', agent: 'codex', picks: [{ modelId: id, optionId: 'model', value: id }]
    })
    const active = api.interactiveChatPicks({ nativeChatSessionOptions: picks }, 'codex')
    assert.equal(active.model, id)
    assert.deepEqual(active.valuesByModel[id], { effort })
  }
  for (const agent of ['claude', 'codex']) {
    // Without interactive picks the CLI still owns the model. Check the
    // option-only launch separately from the remembered model above.
    const launch = api.structuredLaunchSeedOptions(
      { ...restored, nativeChatSessionOptions: undefined },
      agent,
      'chat'
    )
    assert.equal(launch.model, undefined)
    for (const [key, value] of Object.entries(settings.agentLaunchChoices[agent].options)) {
      assert.equal(launch[key], value)
    }
  }
}

function verifySavedOptOuts(map) {
  const keys = [
    'agentBrowserUseEnabled', 'agentStatusHooksEnabled', 'antigravityServerAutoUpdateEnabled',
    'claudeOAuthUsageEnabled', 'codexShareHistoryAcrossAccounts', 'editorRemoteJsonSchemas',
    'mobileEmulatorAndroidClipboardSync', 'nativeChatIdleCompaction', 'nativeChatInheritShellEnvironment'
  ]
  const guarded = {
    pluginSystemEnabled: 'pluginSystemDefaultedOn',
    nativeChatAutoContinueAfterUsageLimit: 'nativeChatAutoContinueAfterUsageLimitDefaultedOn'
  }
  const choices = keys.concat(Object.keys(guarded))
  const flags = (value) => Object.fromEntries(choices.map((key) => [key, value]))
  const stamps = Object.fromEntries(Object.values(guarded).map((key) => [key, true]))
  const disabled = map({
    ...flags(false), ...stamps, nativeChatShellEnvironmentVariables: ['OMIT_NAME'],
    agentHookAdmission: { codex: true }, pluginInstallations: ['OMIT_PACKAGE']
  }, new Map(Object.entries(flags(true))))
  assert.deepEqual(disabled.settings, flags(false))
  assert.deepEqual(map({}, { ...flags(false), ...stamps }).settings, {})
  for (const value of [true, 0, null, 'false', [], {}]) {
    assert.deepEqual(map({ ...flags(value), ...stamps }).settings, {})
  }
  for (const [key, stamp] of Object.entries(guarded)) {
    for (const invalid of [false, undefined, 'true', 1, null]) {
      assert.deepEqual(map({ [key]: false, [stamp]: invalid }, stamps).settings, {})
    }
  }
  return disabled.settings
}

function verifyIndependentChoices(stage, map) {
  for (const value of [false, true, 'true', 1, null, undefined]) {
    const key = 'nativeChatResumeWorkOnRestart'
    const { settings } = map({ [key]: value }, new Map([[key, !value]]))
    assert.deepEqual(settings, typeof value === 'boolean' ? { [key]: value } : {})
  }
  const reminders = map({
    claudeManagedAccounts: [{ id: 'old', displayName: 'Sample' }],
    agentLaunchChoices: { codex: { model: '' } },
    nativeChatSessionOptions: { gemini: { model: '' } }
  })
  assert.deepEqual(reminders.settings, {})
  assert.deepEqual(reminders.accounts, [{ provider: 'claude', label: 'Sample' }])
  assert.deepEqual(reminders.providers, [])
  assert.deepEqual(map({ disabledTuiAgents: ['aider', 'aider', 'missing'] }).providers, ['aider'])
  assert.deepEqual(map({ nativeChatProviders: { codex: false } }).providers, ['codex'])
  assert.deepEqual(map({ agentLaunchChoices: { claude: { model: 'opus' } } }).providers, ['claude'])
  assert.deepEqual(
    map({ nativeChatSessionOptions: { codex: { model: 'gpt-5.4' } } }).providers,
    ['codex']
  )

  const { settings } = map({
    agentLaunchChoices: {
      claude: { options: { effort: 'high', fastMode: 'false', permissionMode: 'full-access' } },
      codex: { options: { effort: 'xhigh', serviceTier: 'default', token: 'sk-synthetic' } },
      copilot: { options: { effort: 'minimal' } },
      cursor: { options: { effort: 'high' } },
      gemini: { options: { effort: 'high' } }
    },
    nativeChatSessionOptions: {
      codex: {
        interactive: {
          model: 'gpt-5.5',
          valuesByModel: {
            'gpt-5.5': { effort: 'high' },
            'gpt-5.4': { effort: 'xhigh', serviceTier: 'fast', permissionMode: 'full-access' },
            'gpt-5.3': { effort: 'unrecognized' },
            '../foreign': { effort: 'high' },
            ['__proto__']: { effort: 'high' }
          }
        }
      }
    }
  })
  assert.deepEqual(settings, {
    agentLaunchChoices: {
      claude: { options: { effort: 'high', fastMode: 'false' } },
      codex: { options: { effort: 'xhigh', serviceTier: 'default' } },
      copilot: { options: { effort: 'minimal' } }
    },
    nativeChatSessionOptions: {
      codex: {
        interactive: {
          model: 'gpt-5.5',
          valuesByModel: { 'gpt-5.5': { effort: 'high' }, 'gpt-5.4': { effort: 'xhigh' } }
        }
      }
    }
  })
  const inactive = map({
    nativeChatSessionOptions: {
      codex: {
        model: '',
        valuesByModel: { 'gpt-5.2-codex': { effort: 'medium' } },
        interactive: {
          model: '../retired',
          valuesByModel: {
            '../retired': { effort: 'low' },
            'gpt-5.5': { effort: 'high', serviceTier: 'fast', token: 'EXCLUDE' },
            'gpt-5.6-luna': { effort: 'ultra' },
            'gpt-5.2-codex': { effort: '--help' },
            ['__proto__']: { effort: 'low' }
          }
        }
      },
      claude: {
        interactiveByAccount: {
          system: {
            model: null,
            valuesByModel: {
              sonnet: { effort: 'medium', fastMode: 'true' },
              opus: { effort: 'max' },
              fable: { effort: 'ultracode' }
            }
          },
          'managed:EXCLUDE': { valuesByModel: { haiku: { effort: 'low' } } }
        }
      }
    },
    agentLaunchChoices: { codex: { model: '../retired', options: { effort: 'high' } } }
  }).settings
  assert.deepEqual(inactive, {
    nativeChatSessionOptions: {
      codex: {
        valuesByModel: { 'gpt-5.2-codex': { effort: 'medium' } },
        interactive: { valuesByModel: { 'gpt-5.5': { effort: 'high' } } }
      },
      claude: { interactiveByAccount: { system: { valuesByModel: { sonnet: { effort: 'medium' } } } } }
    }
  })
  verifyFirstLoad(stage, settings, inactive, verifySavedOptOuts(map))
  assert.deepEqual(
    map({
      agentLaunchChoices: {
        claude: { options: { effort: 'ultra', fastMode: 'true' } },
        codex: { options: { effort: '--help', serviceTier: 'fast' } },
        copilot: { model: '../bad', options: { effort: 'high' } }
      }
    }).settings,
    {}
  )
  assert.deepEqual(
    map({
      agentLaunchChoices: {
        claude: { options: { fastMode: 'false' } },
        codex: { model: 'gpt-5.5', options: { effort: 'persistent', serviceTier: 'default' } }
      }
    }).settings.agentLaunchChoices,
    {
      claude: { options: { fastMode: 'false' } },
      codex: { model: 'gpt-5.5', options: { serviceTier: 'default' } }
    }
  )
}

export function verifyPreferences(stage) {
  const map = mapper(resolve(stage))
  verifyIndependentChoices(resolve(stage), map)
  const secret = 'sk-synthetic-denied'
  const raw = {
    theme: 'dark',
    agentDefaultSurface: 'terminal',
    editorKeybindings: 'vim',
    nativeChatSendShortcut: 'mod-enter',
    nativeChatAppearance: { fontFamily: 'JetBrains Mono', codeFontSize: 17, token: secret },
    unifiedSidebarView: { workspaces: false, threadGroupBy: 'repo', status: true, auth: secret },
    newTabMenuLayout: {
      order: ['browser', `plugin-file:${secret}`, `terminal:${secret}`, 'browser', 'markdown'],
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
  // The default provider appears first, even if the source also sets its chat surface.
  assert.deepEqual(result.providers, ['codex', 'aider', 'claude'])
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
  for (const value of [null, 42, 'bad', [], JSON.parse('{"__proto__":{"theme":"light"}}')]) {
    assert.deepEqual(map(value).settings, {})
  }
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
      agentLaunchChoices: { codex: { model: value, options: { effort: 'high' } } },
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
    'Synthetic import verified. Provider choices survived first-load normalization. Account filtering and shortcut precedence passed.'
  )
}
