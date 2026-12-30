import type { GlobalSettings } from '#shared/settings/global-settings-types'
import type { KeybindingOverrides } from '#shared/keybindings/types'
import { isKeybindingActionId } from '#shared/keybindings/definitions'
import { normalizeKeybindingArrayForAction } from '#shared/keybindings/normalization'
import { normalizeNativeChatAppearanceSettings } from '#shared/native-chat/settings/native-chat-appearance-settings'
import { normalizeNewTabMenuLayout } from '#shared/new-tab-menu/new-tab-menu-layout'
import { fields, safeName } from './prefs-safe'

// prettier-ignore
const navigation = new Set([
  'worktree.quickOpen', 'worktree.palette', 'worktree.navigateUp', 'worktree.navigateDown',
  'worktree.history.back', 'worktree.history.forward', 'workspace.selectByIndex',
  'workspace.openBoard', 'app.settings', 'settings.search', 'page.search', 'dashboard.toggle',
  'zoom.in', 'zoom.out', 'zoom.reset', 'browser.find', 'browser.focusAddressBar', 'chat.find',
  'editor.find', 'editor.replace', 'editor.save', 'editor.markdownPreview',
  'editor.toggleWordWrap', 'editor.toggleChangesView', 'editor.previousChange',
  'editor.nextChange', 'editor.navigateBack', 'editor.navigateForward',
  'editor.goToSymbolInWorkspace', 'editor.addReviewNote', 'fileExplorer.toggleDotfiles',
  'terminal.search', 'terminal.focusNextPane', 'terminal.focusPreviousPane',
  'terminal.equalizePaneSizes', 'terminal.expandPane', 'terminal.selectAll', 'tab.moveLeft',
  'tab.moveRight', 'tab.nextSameType', 'tab.previousSameType', 'tab.nextAllTypes',
  'tab.previousAllTypes', 'tab.previousRecent', 'tab.nextTerminal', 'tab.previousTerminal',
  'tab.selectByIndex'
])

function shortcuts(legacy: unknown, raw: unknown) {
  const file = fields(raw)
  const bindings: KeybindingOverrides = {}
  for (const layer of [
    legacy,
    file.keybindings ?? file,
    fields(file.platforms)[process.platform]
  ]) {
    for (const [action, value] of Object.entries(fields(layer))) {
      if (
        !isKeybindingActionId(action) ||
        (!navigation.has(action) && !action.startsWith('sidebar.'))
      ) {
        continue
      }
      const list =
        value === false || value === null ? [] : typeof value === 'string' ? [value] : value
      if (
        !Array.isArray(list) ||
        list.length > 12 ||
        !list.every((v) => typeof v === 'string' && v.length <= 120)
      ) {
        continue
      }
      const result = normalizeKeybindingArrayForAction(action, list)
      if (Array.isArray(result) && result.length <= 12) {
        bindings[action] = result
      }
    }
  }
  return Object.keys(bindings).length ? bindings : undefined
}

export function mapLayout(raw: Record<string, unknown>, file: unknown): Partial<GlobalSettings> {
  const out: Partial<GlobalSettings> = {}
  for (const key of [
    'showProjectsSection',
    'showBotsSection',
    'showThreadsSection',
    'showMobileButton',
    'experimentalUnifiedSidebar',
    'experimentalAppRail',
    'appRailAutoHide',
    'nativeChatComposerDetails',
    'nativeChatComposerMarkdown',
    'nativeChatMarkNewMessages',
    'nativeChatContinueInTerminalButton',
    'terminalJISYenToBackslash'
  ] as const) {
    if (typeof raw[key] === 'boolean') {
      out[key] = raw[key]
    }
  }
  const {
    editorKeybindings,
    nativeChatSendShortcut,
    leftSidebarAppearanceMode,
    terminalMacOptionAsAlt
  } = raw
  if (editorKeybindings === 'default' || editorKeybindings === 'vim') {
    out.editorKeybindings = editorKeybindings
  }
  if (
    nativeChatSendShortcut === 'enter' ||
    nativeChatSendShortcut === 'mod-enter' ||
    nativeChatSendShortcut === 'shift-enter'
  ) {
    out.nativeChatSendShortcut = nativeChatSendShortcut
  }
  if (
    leftSidebarAppearanceMode === 'default' ||
    leftSidebarAppearanceMode === 'match-terminal' ||
    leftSidebarAppearanceMode === 'tinted'
  ) {
    out.leftSidebarAppearanceMode = leftSidebarAppearanceMode
  }
  if (
    terminalMacOptionAsAlt === 'auto' ||
    terminalMacOptionAsAlt === 'true' ||
    terminalMacOptionAsAlt === 'false' ||
    terminalMacOptionAsAlt === 'left' ||
    terminalMacOptionAsAlt === 'right'
  ) {
    out.terminalMacOptionAsAlt = terminalMacOptionAsAlt
  }
  if (
    typeof raw.leftSidebarTintColor === 'string' &&
    /^#[\da-f]{6}$/i.test(raw.leftSidebarTintColor)
  ) {
    out.leftSidebarTintColor = raw.leftSidebarTintColor
  }
  if (
    typeof raw.leftSidebarTintOpacity === 'number' &&
    raw.leftSidebarTintOpacity >= 0 &&
    raw.leftSidebarTintOpacity <= 1
  ) {
    out.leftSidebarTintOpacity = raw.leftSidebarTintOpacity
  }

  const view = fields(raw.unifiedSidebarView)
  const sidebar: NonNullable<GlobalSettings['unifiedSidebarView']> = {}
  for (const key of [
    'workspaces',
    'showProjectsSection',
    'plainTerminals',
    'closedThreads',
    'reviews',
    'workspaceName',
    'projectName',
    'agentIcon',
    'timestamp',
    'status'
  ] as const) {
    if (typeof view[key] === 'boolean') {
      sidebar[key] = view[key]
    }
  }
  const { threadGroupBy, newChatsStartIn } = view
  if (
    threadGroupBy === 'repo' ||
    threadGroupBy === 'pr-status' ||
    threadGroupBy === 'agent-status' ||
    threadGroupBy === 'none'
  ) {
    sidebar.threadGroupBy = threadGroupBy
  }
  if (newChatsStartIn === 'last' || newChatsStartIn === 'new') {
    sidebar.newChatsStartIn = newChatsStartIn
  }
  if (Object.keys(sidebar).length) {
    out.unifiedSidebarView = sidebar
  }

  const builtIn = (id: string) =>
    [
      'terminal',
      'browser',
      'markdown',
      'open-markdown',
      'mobile-emulator',
      'mobile-emulator-device'
    ].includes(id)
  for (const key of ['newTabMenuLayout', 'floatingTerminalNewTabMenuLayout'] as const) {
    const layout = normalizeNewTabMenuLayout(fields(raw[key]))
    if (!layout) {
      continue
    }
    const order = layout.order.filter(builtIn)
    const hidden = layout.hidden.filter(builtIn)
    if (order.length || hidden.length) {
      out[key] = { order, hidden }
    }
  }

  const chat = fields(raw.nativeChatAppearance)
  const appearance = normalizeNativeChatAppearanceSettings({
    fontFamily: safeName(chat.fontFamily, 160) ? chat.fontFamily : undefined,
    fontSize: chat.fontSize,
    codeFontSize: chat.codeFontSize,
    lineHeight: chat.lineHeight,
    width: chat.width,
    contrast: chat.contrast,
    matchTerminalInterface: chat.matchTerminalInterface
  })
  if (appearance) {
    out.nativeChatAppearance = appearance
  }
  const bindings = shortcuts(raw.keybindings, file)
  if (bindings) {
    out.keybindings = bindings
  }
  return out
}
