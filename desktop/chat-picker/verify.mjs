// Use in-memory overlay transforms against the pinned tree, or the final staged
// files. React, cmdk and the Radix popover run in a synthetic DOM only.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'
import { prepareDraftNavigation } from '../prompt/overlay.mjs'
import { prepareChatPicker } from './overlay.mjs'

const bar = 'src/renderer/src/components/tab-bar/'
const strip = bar + 'strip/'
const shortcut = bar + 'quick-commands/tab-bar-quick-commands-shortcut.ts'
const component = strip + 'OpenChatPicker.tsx'
const model = strip + 'open-chat-choices.ts'

function loadSources(stage, require) {
  const { transformSync } = require('esbuild')
  const files = new Map()
  const read = (path) => files.get(path) ?? readFileSync(join(stage, path), 'utf8')
  const write = (path, text) => files.set(path, text)
  const edit = (path, changes) => {
    let text = read(path)
    for (const [needle, replacement] of changes) {
      assert.equal(text.split(needle).length, 2, path + ': ' + needle)
      text = text.replace(needle, () => replacement)
    }
    write(path, text)
  }
  if (!existsSync(join(stage, component))) {
    prepareDraftNavigation({ edit, write })
    prepareChatPicker({ edit, write })
  }
  const transform = (path) =>
    transformSync(read(path), {
      loader: path.endsWith('tsx') ? 'tsx' : 'ts',
      jsx: 'automatic',
      format: 'cjs',
      target: 'node22'
    }).code
  for (const path of files.keys()) transform(path)
  const source = read(strip + 'tab-bar-surface.tsx')
  assert(
    source.replace(/\s+/g, ' ').includes(
      'workspaceActions && window.buildPointRooms && props.onActivateAgentSession'
    )
  )
  assert(source.includes('activate={itemActions.activateAgentSession}'))
  assert(source.replace(/\s+/g, ' ').includes('!props.terminalOnly && !bot && !botGroup && !sharedBot'))
  assert(source.replace(/\s+/g, ' ').includes(
    'workspaceActions && !window.buildPointRooms && props.onActivateAgentSession && ' +
    'worktreeId !== FLOATING_TERMINAL_WORKTREE_ID && isWebClientLocation() ? ( <MobileOpenChatPicker'
  ))
  assert(source.includes('worktreeId !== FLOATING_TERMINAL_WORKTREE_ID'))
  assert(
    !/ipcRenderer|sendMessage|openSession|draft|startSession|newTab/i.test(
      transform(component).replace(/\/\/[^\n]*/g, '')
    )
  )
  const definitions = [1, 2, 3, 4]
    .map((index) => read('src/shared/keybindings/definitions-core-' + index + '.ts'))
    .join('\n')
  assert.equal(definitions.match(/Mod\+(Alt\+Shift|Shift\+Alt)\+K/g)?.length, 1)
  const cache = new Map()
  function load(path, dependencies = {}) {
    if (cache.has(path)) return cache.get(path)
    const mod = { exports: {} }
    cache.set(path, mod.exports)
    compileFunction(transform(path), ['module', 'exports', 'require'], { filename: path })(
      mod,
      mod.exports,
      (name) => {
        if (path.startsWith('src/shared/keybindings/')) {
          if (/^\.\/[a-z0-9-]+$/.test(name))
            return load('src/shared/keybindings/' + name.slice(2) + '.ts')
          if (name === '../agent-launch/catalog/tui-agent-display-names') {
            return load('src/shared/agent-launch/catalog/tui-agent-display-names.ts')
          }
        }
        assert(Object.hasOwn(dependencies, name), 'Unexpected dependency ' + name)
        return dependencies[name]
      }
    )
    cache.set(path, mod.exports)
    return mod.exports
  }
  return load
}

async function exercise(stage) {
  const require = createRequire(join(stage, 'package.json'))
  const load = loadSources(stage, require)
  const choices = load(model)
  const tab = (id, agent, extra = {}) => ({
    id,
    agentSessionAgent: agent,
    contentType: 'agent-session',
    entityId: 'session-' + id,
    worktreeId: 'w',
    groupId: 'a',
    label: 'Untitled',
    ...extra
  })
  const tabs = [
    tab('first', 'claude', {
      customLabel: 'Codex notes',
      actual: 'codex',
      userTitle: 'Fix layout'
    }),
    tab('second', 'codex', { groupId: 'b', actual: 'claude', label: 'Fix layout' }),
    tab('third', 'claude', { label: 'Read parser' }),
    tab('foreign', 'claude', { executionHostId: 'paired:other' }),
    tab('other', 'claude', { worktreeId: 'elsewhere' }),
    tab('diff', null, { contentType: 'diff' }),
    tab('shell', null, { contentType: 'terminal' }),
    tab('room', null, { contentType: 'room' }),
    tab('detached', 'codex')
  ]
  const groups = [
    {
      id: 'a',
      worktreeId: 'w',
      tabOrder: ['third', 'first', 'shell', 'room', 'diff', 'foreign', 'other']
    },
    { id: 'b', worktreeId: 'w', tabOrder: ['second'] }
  ]
  const list = (all, host = 'local') =>
    choices.openChatChoices(all, groups, 'w', host).map((t) => t.id)
  assert.deepEqual(list(tabs), ['third', 'first', 'second'])
  assert.deepEqual(list(tabs, null), [])
  assert.deepEqual(list([...tabs, tabs[0]]), ['third', 'second'])
  assert.equal(choices.matchesChat('private-id', 'private', ['Fix layout', 'Codex']), 0)
  const matching = load('src/shared/keybindings/matching.ts')
  const { KEYBINDING_DEFINITIONS } = load('src/shared/keybindings/definitions.ts')
  const keys = {
    key: 'K',
    code: 'KeyK',
    altKey: true,
    shiftKey: true,
    ctrlKey: true,
    metaKey: false
  }
  for (const platform of ['linux', 'darwin']) {
    const chord = { ...keys, ctrlKey: platform === 'linux', metaKey: platform === 'darwin' }
    const matches = KEYBINDING_DEFINITIONS.filter(({ id }) =>
      matching.keybindingMatchesAction(id, chord, platform)
    )
    assert.deepEqual(
      matches.map((m) => m.id),
      ['tab.findOpenChat']
    )
    assert(
      !matching.keybindingMatchesAction('tab.findOpenChat', chord, platform, {
        'tab.findOpenChat': []
      })
    )
  }

  const { Window } = await import(pathToFileURL(require.resolve('happy-dom')).href)
  const win = new Window({
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true
    }
  })
  const restored = new Map()
  const install = (name, value) => {
    restored.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  install('window', win)
  install('IS_REACT_ACT_ENVIRONMENT', true)
  for (const key of [
    'document',
    'navigator',
    'HTMLElement',
    'HTMLInputElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'CustomEvent',
    'MutationObserver',
    'ResizeObserver',
    'KeyboardEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'DocumentFragment',
    'CSS'
  ]) {
    install(key, win[key])
  }
  try {
    const React = require('react')
    const { render, fireEvent, waitFor } = require('@testing-library/react/pure')
    const radix = require('radix-ui/popover')
    const cmdk = require('cmdk').Command
    const state = {
      activeView: 'terminal',
      activeWorktreeId: 'w',
      activeGroupIdByWorktree: { w: 'a' },
      groupsByWorktree: { w: groups },
      unifiedTabsByWorktree: { w: tabs },
      activeOrcaProfileId: 'clean'
    }
    const store = {
      useAppStoreEntry: (key, id) => state[key][id],
      useAppStoreKey: (key, select) => (select ? select(state[key]) : state[key])
    }
    const keyboard = load(shortcut, {
      react: React,
      '../../../../../shared/keybindings/matching': matching,
      '../../../../../shared/keybindings/modifier-double-tap-detector': load(
        'src/shared/keybindings/modifier-double-tap-detector.ts'
      ),
      '@/lib/keyboard/shortcut-platform': { getShortcutPlatform: () => 'linux' },
      '@/lib/terminal/quick-commands/quick-commands-menu-events': {
        TOGGLE_QUICK_COMMANDS_MENU_EVENT: 'toggle-other-menu'
      },
      '@/store/use-app-store-keys': store,
      '@/lib/keyboard/app-keyboard-router': {
        addAppKeyListener: (event, fn) => win.addEventListener(event, fn),
        removeAppKeyListener: (event, fn) => win.removeEventListener(event, fn)
      }
    })
    const ui =
      (type) =>
      ({ children }) =>
        React.createElement(type, null, children)
    const pickerImports = {
      react: React,
      'react/jsx-runtime': require('react/jsx-runtime'),
      'lucide-react': { Check: ui('i'), MessagesSquare: ui('i') },
      '#shared/agent-status/presentation/agent-type-label': load(
        'src/shared/agent-status/presentation/agent-type-label.ts',
        {
          '../../agent-launch/catalog/tui-agent-display-names': load(
            'src/shared/agent-launch/catalog/tui-agent-display-names.ts'
          )
        }
      ),
      '#shared/agent-session/view/structured-chat-row-name': load(
        'src/shared/agent-session/view/structured-chat-row-name.ts'
      ),
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/command': {
        Command: cmdk,
        CommandEmpty: cmdk.Empty,
        CommandItem: cmdk.Item,
        CommandInput: cmdk.Input,
        CommandList: cmdk.List
      },
      '@/components/ui/popover': {
        Popover: radix.Root,
        PopoverAnchor: radix.Anchor,
        PopoverTrigger: radix.Trigger,
        PopoverContent: radix.Content
      },
      '@/components/ui/ShortcutKeyCombo': { ShortcutKeyCombo: () => null },
      '@/components/ui/tooltip': {
        Tooltip: ui(React.Fragment),
        TooltipTrigger: ui(React.Fragment),
        TooltipContent: () => null
      },
      '@/i18n/use-translate': { useTranslate: () => (_, value) => value },
      '@/lib/keyboard/useShortcutLabel': { useShortcutKeyComboDetails: () => [] },
      '@/lib/overlay-interaction/overlay-focus-ownership': { getOverlayFocusOwners: () => [] },
      '@/runtime/native-chat/naming/structured-conversation-name': {
        useChatTabOwner: () => 'local',
        useStructuredChatTabPresentation: (item) => ({
          preWork: { agent: item.actual },
          chatNaming: { userNamed: Boolean(item.userTitle) },
          conversationName: item.userTitle ?? null
        })
      },
      '@/runtime/native-chat/session-ownership/structured-agent-session-owner': {
        resolveStructuredAgentSessionOwner: () => state.owner ?? 'local'
      },
      '@/store/index': { useAppStore: { getState: () => state } },
      '@/store/keyed-subscriptions/use-keyed-store-hooks': { useLiveTabLabel: (_, label) => label },
      '@/store/use-app-store-keys': store,
      '../model/tab-bar-item-label': { chatTabLabel: (text) => text || 'New Chat' },
      '../quick-commands/tab-bar-quick-commands-shortcut': keyboard,
      './open-chat-choices': choices
    }
    const { OpenChatPicker } = load(component, {
      ...pickerImports,
      './use-open-chat-heading': load(strip + 'use-open-chat-heading.ts', pickerImports)
    })
    const activations = []
    const draft = win.document.createElement('textarea')
    win.document.body.appendChild(draft)
    draft.value = 'unsent'
    const widget = () =>
      React.createElement(OpenChatPicker, {
        tabs,
        worktreeId: 'w',
        groupId: 'a',
        activeId: 'first',
        activate: (id) => activations.push(id)
      })
    const view = render(widget())
    view.container.setAttribute('data-shell-card-slot', '')
    view.container.dataset.tabGroupStripId = 'a'
    view.container.dataset.worktreeId = 'w'
    const trigger = view.getByRole('button', { name: 'Find open chat' })
    trigger.getClientRects = () => [{ width: 24, height: 24 }]
    draft.focus()
    state.orcaProfileSwitching = true
    assert(fireEvent.keyDown(draft, keys))
    fireEvent.click(trigger)
    assert(!view.queryByRole('combobox'))
    state.orcaProfileSwitching = false
    view.container.setAttribute('inert', '')
    assert(fireEvent.keyDown(draft, keys))
    fireEvent.click(trigger)
    assert(!view.queryByRole('combobox'))
    view.container.removeAttribute('inert')
    fireEvent(win, new win.Event('toggle-other-menu'))
    fireEvent.keyDown(draft, { ...keys, altKey: false })
    assert(!view.queryByRole('combobox'))
    fireEvent.keyDown(draft, keys)
    const input = await view.findByRole('combobox')
    await waitFor(() => assert(win.document.activeElement === input))
    assert.equal(view.getAllByRole('option').length, 3)
    assert.equal(
      view.getByRole('option', { name: /Fix layout, Codex/ }).getAttribute('aria-current'),
      'true'
    )
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    assert.equal(
      view.getByRole('option', { name: /Fix layout, Codex/ }).getAttribute('aria-selected'),
      'true'
    )
    fireEvent.change(input, { target: { value: 'unmatched word' } })
    assert(view.getByText('No matching chats'))
    fireEvent.keyDown(input, { key: 'Enter' })
    assert.deepEqual(activations, [])
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => assert(win.document.activeElement === draft))
    assert.deepEqual(activations, [])
    fireEvent.click(trigger)
    const search = await view.findByRole('combobox')
    fireEvent.change(search, { target: { value: 'ClAuDe layout' } })
    assert.equal(view.getAllByRole('option').length, 1)
    fireEvent.keyDown(search, { key: 'Enter' })
    assert.deepEqual(activations, ['second'])
    await waitFor(() => assert(!view.queryByRole('combobox')))
    for (const change of [
      'different-workspace', 'profile', 'switching', 'owner', 'focus', 'inert', 'closed', 'moved', 'replaced'
    ]) {
      fireEvent.click(trigger)
      const row = await view.findByRole('option', { name: /Read parser/ })
      if (change === 'different-workspace') state.activeWorktreeId = 'other'
      if (change === 'profile') state.activeOrcaProfileId = 'other'
      if (change === 'switching') state.orcaProfileSwitching = true
      if (change === 'owner') state.owner = 'runtime:other'
      if (change === 'focus') state.activeGroupIdByWorktree.w = 'b'
      if (change === 'inert') view.container.setAttribute('inert', '')
      if (change === 'closed')
        state.unifiedTabsByWorktree.w = tabs.filter((item) => item.id !== 'third')
      if (change === 'moved' || change === 'replaced') {
        const edit = change === 'moved' ? { groupId: 'b' } : { entityId: 'other' }
        state.unifiedTabsByWorktree.w = tabs.map((item) =>
          item.id === 'third' ? { ...item, ...edit } : item
        )
      }
      fireEvent.click(row)
      assert.deepEqual(activations, ['second'])
      state.activeWorktreeId = 'w'
      state.activeOrcaProfileId = 'clean'
      state.orcaProfileSwitching = false
      state.owner = 'local'
      state.activeGroupIdByWorktree.w = 'a'
      view.container.removeAttribute('inert')
      state.unifiedTabsByWorktree.w = tabs
      await waitFor(() => assert(!view.queryByRole('combobox')))
    }

    // A covered workbench keeps its geometry. Opening a drawer by shortcut
    // must dismiss a portaled picker without focusing the old text field.
    draft.focus()
    fireEvent.keyDown(draft, keys)
    const covered = await view.findByRole('combobox')
    await waitFor(() => assert(win.document.activeElement === covered))
    view.container.setAttribute('inert', '')
    await waitFor(() => assert(!covered.isConnected))
    assert.notEqual(win.document.activeElement, draft)
    view.container.removeAttribute('inert')

    // Simulate the container query hiding the icon, including a collapsed
    // split, a hidden strip, and a live 190px strip. The anchor costs no width.
    const anchor = view.container.querySelector('[data-build-point-chat-anchor]')
    assert(anchor)
    trigger.getClientRects = () => []
    anchor.getClientRects = () => [{ width: 0, height: 24 }]
    anchor.parentElement.getClientRects = () => [{ width: 0, height: 24 }]
    draft.focus()
    assert(fireEvent.keyDown(draft, keys))
    anchor.parentElement.getClientRects = () => [{ width: 190, height: 24 }]
    view.container.setAttribute('hidden', '')
    assert(fireEvent.keyDown(draft, keys))
    view.container.removeAttribute('hidden')
    assert(!view.queryByRole('combobox'))
    draft.setSelectionRange(1, 4)
    fireEvent.keyDown(draft, keys)
    const narrow = await view.findByRole('combobox')
    await waitFor(() => assert(win.document.activeElement === narrow))
    fireEvent.keyDown(narrow, { key: 'Escape' })
    await waitFor(() => assert(win.document.activeElement === draft))
    assert.deepEqual([draft.selectionStart, draft.selectionEnd], [1, 4])
    fireEvent.keyDown(draft, keys)
    const narrowSearch = await view.findByRole('combobox')
    fireEvent.change(narrowSearch, { target: { value: 'Read parser' } })
    fireEvent.keyDown(narrowSearch, { key: 'Enter' })
    assert.deepEqual(activations, ['second', 'third'])
    await waitFor(() => assert(!view.queryByRole('combobox')))

    draft.focus()
    fireEvent.keyDown(draft, keys)
    const stale = await view.findByRole('combobox')
    state.orcaProfileSwitching = true
    view.rerender(widget())
    await waitFor(() => assert(!stale.isConnected))
    assert(!view.queryByRole('button', { name: 'Find open chat' }))
    assert.deepEqual(activations, ['second', 'third'])
    assert.equal(draft.value, 'unsent')
    view.unmount()
  } finally {
    await win.happyDOM.abort()
    win.close()
    for (const [key, descriptor] of restored) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
}

export async function verifyChatPicker(stage) {
  await exercise(resolve(stage))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await verifyChatPicker(process.argv[2] || '.')
  console.log('Open chat picker passed')
}
