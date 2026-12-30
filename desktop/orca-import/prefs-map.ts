import type { GlobalSettings } from '#shared/settings/global-settings-types'
import {
  PORTABLE_SETTING_KEYS,
  fromSettingsFileValue,
  isValidPortableSetting,
  portableSettingName,
  type PortableSettingKey
} from '#shared/settings/settings-file/portable-settings'
import { fields, safeName } from './prefs-safe'
import { mapLayout } from './prefs-layout'
import { mapProviders } from './prefs-providers'

// Portable also includes opt-ins to external actions and bypasses of destructive confirmations.
// prettier-ignore
const visual = new Set<PortableSettingKey>([
  'theme', 'uiLanguage', 'appFontFamily', 'reduceVisualEffects', 'showTitlebarAppName',
  'showTasksButton', 'showAutomationsButton', 'showArtifactsButton', 'showSkillsButton',
  'showPinnedWorktreesInGroups', 'compactWorktreeCards', 'terminalFontSize',
  'terminalFontFamily', 'terminalFontWeight', 'terminalFontWeightBold', 'terminalLineHeight',
  'terminalLigatures', 'terminalDroppedImagesPreview', 'terminalCursorStyle',
  'terminalCursorBlink', 'terminalCursorOpacity', 'terminalThemeDark', 'terminalThemeLight',
  'terminalUseSeparateLightTheme', 'terminalDividerColorDark', 'terminalDividerColorLight',
  'terminalAnimateSplits', 'terminalEqualizeSplits', 'terminalDividerThicknessPx',
  'terminalInactivePaneOpacity', 'terminalActivePaneOpacity', 'terminalPaneOpacityTransitionMs',
  'terminalBackgroundOpacity', 'terminalMinimumContrastRatio', 'terminalPaddingX',
  'terminalPaddingY', 'terminalScrollSensitivity', 'terminalFastScrollSensitivity',
  'terminalTuiScrollSensitivity', 'terminalScrollbackRows', 'terminalScrollOnUserInput',
  'terminalMouseHideWhileTyping', 'terminalFocusFollowsMouse', 'terminalCopyTrimsGutter',
  'terminalShortcutPolicy', 'editorFontFamily', 'editorFontSize', 'editorFontWeight',
  'editorLineHeight', 'editorLigatures', 'codeFontSmoothing', 'editorAutoSaveDelayMs',
  'editorMinimapEnabled', 'editorInlineBlame', 'editorHighlightAmbiguousCharacters',
  'editorWordWrap', 'editorPreviewTabsEnabled', 'richMarkdownSpellcheckEnabled',
  'markdownDefaultViewMode', 'markdownReviewToolsEnabled', 'diffDefaultView', 'diffWordWrap',
  'diffShowWhitespace', 'diffCollapseUnchangedRegions', 'combinedDiffFileTreeVisibleByDefault',
  'showGitIgnoredFiles', 'sourceControlViewMode', 'sourceControlGroupOrder',
  'sourceControlCompareAgainstUpstream', 'ctrlTabOrderMode', 'defaultTuiAgent',
  'agentDefaultSurface', 'nativeChatScrollToLatestOnSend', 'nativeChatTurnDiffSummary',
  'nativeChatCiResultLines', 'nativeChatOpenedPullRequests', 'nativeChatComposerSpellcheck'
])
// prettier-ignore
const disableOnly = new Set<PortableSettingKey>([
  'editorAutoSave', 'editorFormatOnSave', 'nativeChatAutoName', 'nativeChatPromptSuggestions',
  'nativeChatPromptSuggestionsFallback', 'nativeChatLinkPreviews',
  'nativeChatLinkBareGitHubReferences', 'nativeChatInlineVisuals', 'tabAutoGenerateTitle',
  'autoRenameBranchFromWork', 'refreshLocalBaseRefOnWorktreeCreate', 'terminalClipboardOnSelect',
  'terminalInlineImages', 'followSymlinkedDirectories'
])

// A saved opt-out must survive the move. Keep security decisions, environment
// contents, hook permissions and plugin registrations out of this projection.
const profileOptOuts = [
  'agentBrowserUseEnabled',
  'agentStatusHooksEnabled',
  'antigravityServerAutoUpdateEnabled',
  'claudeOAuthUsageEnabled',
  'codexShareHistoryAcrossAccounts',
  'editorRemoteJsonSchemas',
  'mobileEmulatorAndroidClipboardSync',
  'nativeChatIdleCompaction',
  'nativeChatInheritShellEnvironment'
] as const satisfies readonly (keyof GlobalSettings)[]

function applySavedOptOuts(input: Record<string, unknown>, settings: Partial<GlobalSettings>) {
  for (const key of profileOptOuts) {
    if (input[key] === false) {
      settings[key] = false
    }
  }
  // Older Orca releases wrote false as the default. A migration marker
  // distinguishes a later explicit off choice. The new profile owns its stamps.
  if (input.pluginSystemDefaultedOn === true && input.pluginSystemEnabled === false) {
    settings.pluginSystemEnabled = false
  }
  if (
    input.nativeChatAutoContinueAfterUsageLimitDefaultedOn === true &&
    input.nativeChatAutoContinueAfterUsageLimit === false
  ) {
    settings.nativeChatAutoContinueAfterUsageLimit = false
  }
}

function allowed(key: PortableSettingKey, value: unknown) {
  if (!isValidPortableSetting(key, value)) {
    return false
  }
  if (key.endsWith('FontFamily') || key === 'terminalThemeDark' || key === 'terminalThemeLight') {
    return safeName(value, 160)
  }
  if (key.startsWith('terminalDividerColor')) {
    return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)
  }
  return (
    visual.has(key) ||
    (disableOnly.has(key) && value === false) ||
    (key === 'prAutoRefresh' && value === 'off')
  )
}

/** The active file can contain older field names or dotted settings.json names. Never adopt its write state. */
export function mapPreferences(
  raw: unknown,
  settingsFile?: unknown,
  keybindingsFile?: unknown
): {
  settings: Partial<GlobalSettings>
  providers: string[]
  accounts: { provider: string; label: string }[]
  skipped: number
} {
  const input = fields(raw)
  const state = fields(input.settingsFileState)
  const pending = fields(state.pending)
  const file =
    settingsFile instanceof Map ? settingsFile : new Map(Object.entries(fields(settingsFile)))
  const active =
    state.paused !== true &&
    (settingsFile instanceof Map ||
      (!!settingsFile && typeof settingsFile === 'object' && !Array.isArray(settingsFile)))
  const governed = new Set(Array.isArray(state.governed) ? state.governed : [])
  const settings = mapLayout(input, keybindingsFile)
  for (const key of PORTABLE_SETTING_KEYS) {
    let value = input[key]
    if (active) {
      const name = portableSettingName(key)
      const named = fromSettingsFileValue(key, file.get(name))
      const prior = file.get(key)
      const old = isValidPortableSetting(key, prior) ? prior : fromSettingsFileValue(key, prior)
      const disk = file.has(name) && isValidPortableSetting(key, named) ? named : old
      const waiting = fields(pending[key])
      const keep =
        Object.hasOwn(pending, key) && (waiting.unknownBase === true || waiting.base === disk)
      if (!keep && isValidPortableSetting(key, disk)) {
        value = disk
      } else if (!keep && !file.has(name) && !file.has(key) && governed.has(key)) {
        continue
      }
    }
    if (allowed(key, value)) {
      Object.assign(settings, { [key]: value })
    }
  }
  // Only the saved local profile can supply host preferences, never settings.json.
  applySavedOptOuts(input, settings)
  if (typeof input.nativeChatResumeWorkOnRestart === 'boolean') {
    settings.nativeChatResumeWorkOnRestart = input.nativeChatResumeWorkOnRestart
  }
  const { providers, accounts } = mapProviders(input, settings)
  // Count omitted source settings, including account registries. Relogin hints are not imported accounts.
  const skipped = Object.keys(input).filter((key) => !Object.hasOwn(settings, key)).length
  return { settings, providers, accounts, skipped }
}
