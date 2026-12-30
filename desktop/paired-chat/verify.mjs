// One private DOM and synthetic workspace. Stop immediately before dispatching a launch.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'
import { preparePairedChat } from './overlay.mjs'

const renderer = 'src/renderer/src/'
const components = renderer + 'components/'
const agent = components + 'agent/'
const menu = components + 'tab-bar/create-menu/'
const host = 'runtime:test'
const factsPath = '@/lib/agent-session/launch/routing/agent-menu-launch-facts'

function sources(root, require, staged) {
  const { transformSync } = require('esbuild')
  const files = new Map()
  const read = (path) => files.get(path) ?? readFileSync(join(root, path), 'utf8')
  const write = (path, text) => files.set(path, text)
  const edit = (path, pairs) => {
    let text = read(path)
    for (const [from, to] of pairs) {
      assert.equal(text.split(from).length, 2, 'Check anchor in ' + path + ' ' + from)
      text = text.replace(from, () => to)
    }
    write(path, text)
  }
  if (!staged) preparePairedChat({ edit, write })
  return (file, deps, extend = '') => {
    const mod = { exports: {} }
    const { code } = transformSync(read(file) + extend, {
      loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
      target: 'node22',
      format: 'cjs',
      jsx: 'automatic'
    })
    compileFunction(code, ['module', 'exports', 'require'], { filename: file })(
      mod,
      mod.exports,
      (name) => deps[name] ?? {}
    )
    return mod.exports
  }
}

export async function verifyPairedChat(
  root,
  product = resolve(import.meta.dirname, '../..'),
  staged = true
) {
  root = resolve(root)
  const require = createRequire(join(root, 'package.json'))
  const load = sources(root, require, staged)
  const { withRendererWindow } = await import(
    pathToFileURL(join(product, 'desktop/verify-window.mjs'))
  )
  await withRendererWindow(require, async (window) => {
    const react = require('react')
    const el = react.createElement
    const { render, fireEvent, waitFor } = require('@testing-library/react/pure')
    const menuUI = require('radix-ui/dropdown-menu')
    const noop = () => null
    const translate = (_, fallback, values) => fallback.replace('{{value0}}', values?.value0 ?? '')
    const facts = {
      executionHostId: host,
      runtimeId: 'one',
      pairingRevision: 4,
      contact: '1:1:false',
      hostOnline: true,
      checking: false,
      capabilities: 'structured'
    }
    const workspace = { kind: 'worktree', worktreeId: 'w' }
    const state = {
      activeOrcaProfileId: 'p',
      activeGroupIdByWorktree: { w: 'g' },
      groupsByWorktree: { w: [{ id: 'g', worktreeId: 'w' }] },
      scope: { owner: host, key: 'first' }
    }
    const deps = {
      react,
      'react/jsx-runtime': require('react/jsx-runtime'),
      '@/store/index': { useAppStore: { getState: () => state } },
      '@/store/use-app-store-keys': {
        useAppStoreFieldsWhen: (enabled, _, selector, fallback) =>
          enabled ? selector(state) : fallback
      },
      '@/i18n/use-translate': { useTranslate: () => translate },
      '@/i18n/i18n': { translate },
      '@/components/ui/input': { Input: noop },
      '@/store/slices/runtime-status/views/runtime-status-owner': {
        readRuntimeStatuses: () => ({})
      },
      '@/app-shell/platform/web-client-location': load(
        renderer + 'app-shell/platform/web-client-location.ts',
        {}
      ),
      '#shared/execution-host/execution-host': load(
        'src/shared/execution-host/execution-host.ts',
        {}
      ),
      '../strip/mobile-chat-state': { mobileScopeKeys: [], mobileChatScope: (s) => s.scope },
      '@/components/ui/dropdown-menu': {
        DropdownMenuItem: menuUI.Item,
        DropdownMenuSeparator: menuUI.Separator,
        useDropdownMenuClose: () => noop
      }
    }
    const { agentMenuContextKeys } = load(renderer + factsPath.slice(2) + '.ts', deps)
    deps[factsPath] = {
      agentMenuContextKeys,
      readAgentMenuLaunchFacts: () => facts,
      readAgentMenuTerminalPending: () => false
    }
    const context = {
      workspace,
      executionHostId: host,
      key: agentMenuContextKeys(workspace, undefined, facts).acquisitionKey
    }
    const rows = ['claude', 'codex'].map((agent) => ({
      kind: 'cli',
      agent,
      chat: true,
      executionHostId: host
    }))
    const entries = rows.map((row, index) => ({
      rows: [row],
      label: index ? 'Codex' : 'Claude',
      agent: row.agent,
      worktreeId: 'w',
      surfaces: ['chat', 'terminal'],
      defaultSurface: 'terminal'
    }))
    const model = {
      state: 'settled',
      rows,
      detection: { detectedIds: ['claude', 'codex'] },
      pickerContext: context
    }
    const launches = []
    const presentation = load(agent + 'launch-menu/agent-menu-row-presentation.ts', deps)
    const launch = load(agent + 'launch-menu/use-tab-agent-menu-launch.ts', {
      ...deps,
      '@/lib/agent-catalog/agent-catalog': { getAgentCatalog: () => [] },
      '../../../../../shared/identifiers/non-secure-context-uuid': {
        createNonSecureContextUuid: () => 'id'
      },
      '@/runtime/native-chat/session-ownership/structured-agent-session-owner': {
        structuredAgentSessionTargetForHost: () => ({ kind: 'environment', environmentId: 'test' })
      },
      '@/lib/text-input/focus/native-chat-composer-focus-intent': {
        captureNativeChatComposerFocusIntent: noop
      },
      '../../terminal/keyboard-shortcuts/agent-tab-shortcut-launch': {
        botChatDefaults: () => undefined
      },
      '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab': {
        launchAgentInNewTabWithOutcome: (args) => {
          launches.push(args)
          return { surface: { kind: 'host-published' } }
        }
      }
    })
    const hook = load(menu + 'use-paired-chat-row.tsx', {
      ...deps,
      '@/components/agent/launch-menu/agent-menu-row-presentation': presentation
    })
    const listing = {
      isAgentMenuZeroReady: () => false,
      listAgentPickerEntries: (entries) => entries
    }
    const originalRow = load(agent + 'AgentLaunchPickerMenuRow.tsx', {
      ...deps,
      '@/components/ui/button': { Button: 'button' },
      '@/components/agent/icons/AgentIcon': { AgentIcon: noop },
      '@/i18n/use-ui-language-revision': { useUiLanguageRevision: noop },
      './agent-combobox-items': { AgentDefaultContextMenu: ({ children }) => children },
      './launch-menu/agent-menu-row-presentation': presentation,
      './AgentLaunchSetupButton': {
        AgentLaunchSetupButton: ({ entry, renderAnchor }) =>
          el(
            menuUI.Sub,
            {},
            el(
              menuUI.SubTrigger,
              { asChild: true },
              renderAnchor(el('button', { 'aria-label': 'Configure ' + entry.label }))
            )
          )
      }
    })
    const picker = load(agent + 'AgentLaunchPickerMenu.tsx', {
      ...deps,
      './agent-picker-draft-liveness': { agentPickerDraftTargetAlive: noop },
      './AgentLaunchSetupButton': { retireAgentPickerDrafts: noop },
      './AgentPickerResultsScroller': { AgentPickerResultsScroller: ({ children }) => children },
      './AgentLaunchPickerMenuRow': originalRow,
      '@/lib/keyboard/use-opening-focus-ring': { useOpeningFocusRing: () => ({}) },
      '../../../../shared/agent-launch/picker/agent-launch-picker-search': {
        searchAgentPickerSetups: () => []
      },
      '../../../../shared/agent-launch/picker/agent-launch-picker-listing': listing,
      './use-agent-launch-picker-inventory': {
        useAgentPickerInventoryEntries: (inventory) => inventory
      }
    })
    const projected = load(agent + 'launch-menu/AgentMenuItems.tsx', {
      ...deps,
      '@/components/agent/AgentLaunchPickerMenu': picker,
      './agent-menu-shortcut-labels': { useAgentMenuShortcutLabels: noop },
      '../../../../../shared/agent-launch/picker/agent-launch-picker-listing': listing,
      './OpenAgentSettingsMenuItem': { OpenAgentSettingsMenuItem: noop }
    })
    const controls = {
      agentMenu: model,
      agentPickerInventory: entries,
      showStaticCreateMenuItems: true
    }
    const { TabBarNewTabMenuBody } = load(
      menu + 'TabBarNewTabMenuContent.tsx',
      {
        ...deps,
        './use-paired-chat-row': hook,
        '../../agent/launch-menu/AgentMenuItems': projected,
        './use-tab-bar-create-menu-controller': {
          useTabBarCreateMenuController: ({ worktreeId, resolvedGroupId }) => ({
            ...controls,
            launchAgentRow: launch.useTabAgentMenuLaunch({ worktreeId, groupId: resolvedGroupId })
          })
        },
        './tab-bar-static-create-menu': { TabBarStaticCreateMenu: noop },
        '../create-entry/TabBarAgentPickerEntry': { TabBarAgentPickerEntry: noop }
      },
      '\nexport { TabBarNewTabMenuBody }'
    )
    function show(props) {
      return render(
        el(
          menuUI.Root,
          { defaultOpen: true, modal: false },
          el(
            menuUI.Content,
            {},
            el(TabBarNewTabMenuBody, {
              worktreeId: 'w',
              resolvedGroupId: 'g',
              showAgentLaunchItems: true,
              onOpenEntry: noop,
              newTabMenuSurface: 'tab-bar',
              bot: null,
              botGroup: null,
              sharedBot: null,
              ...props
            })
          )
        )
      )
    }
    const find = (view, provider) =>
      view.queryByRole('menuitem', { name: 'Start a chat with ' + provider })
    let view = show()
    assert.equal(find(view, 'Claude'), null)
    view.unmount()
    window.__ORCA_WEB_CLIENT__ = true
    const populated = state.groupsByWorktree
    state.groupsByWorktree = {}
    state.activeGroupIdByWorktree = {}
    view = show()
    assert.equal(find(view, 'Claude'), null)
    view.unmount()
    view = show({ resolvedGroupId: 'w' })
    assert.ok(find(view, 'Claude'))
    view.unmount()
    state.groupsByWorktree = populated
    state.activeGroupIdByWorktree = { w: 'g' }
    for (const props of [
      { terminalOnly: true },
      { newTabMenuSurface: 'floating-panel' },
      { sharedBot: {} }
    ]) {
      view = show(props)
      assert.equal(find(view, 'Claude'), null)
      view.unmount()
    }
    for (const patch of [
      { defaultSurface: 'chat' },
      { worktreeId: 'elsewhere' },
      { surfaces: ['terminal'] },
      { rows: [{ ...rows[0], chat: undefined }] },
      { rows: [{ ...rows[0], executionHostId: 'runtime:other' }] },
      { rows: [{ ...rows[0], kind: 'chat', setup: true }] }
    ]) {
      controls.agentPickerInventory = [{ ...entries[0], ...patch }]
      view = show()
      assert.equal(find(view, 'Claude'), null)
      view.unmount()
    }
    controls.agentPickerInventory = entries
    for (const patch of [
      { rows: [{ ...rows[0], chat: undefined }] },
      { detection: { ...model.detection, hostChecking: true } },
      { detection: { ...model.detection, detectionFailed: true } },
      { detection: { ...model.detection, detectedIds: ['codex'] } },
      { pickerContext: { ...context, executionHostId: 'local' } },
      { pickerContext: { ...context, executionHostId: 'ssh:one' } },
      { pickerContext: { ...context, workspace: { ...workspace, worktreeId: 'another' } } }
    ]) {
      controls.agentMenu = { ...model, ...patch }
      view = show()
      assert.equal(find(view, 'Claude'), null)
      view.unmount()
    }
    controls.agentMenu = model
    // Even if the picker is reused for sending notes or choosing a preset, never
    // expose the blank launch alongside a caller-owned prompt or model draft.
    const fail = () => assert.fail('A nonempty launch supplied a Chat action')
    const guarded = [
      el(projected.ProjectedAgentMenuItems, {
        model,
        prompt: 'never send',
        pairedChatRow: fail,
        runLaunch: fail,
        pickerInventory: entries,
        hidePickerSearch: true
      }),
      ...[
        { mode: 'select' },
        { draftForEntry: () => ({ prompt: 'keep this' }) },
        { disabled: true },
        { initialQuery: 'claude' }
      ].map((extra) =>
        el(picker.AgentLaunchPickerMenu, {
          model,
          entries,
          pairedChatRow: fail,
          runLaunch: fail,
          hideSearch: true,
          ...extra
        })
      )
    ]
    for (const contents of guarded) {
      view = render(
        el(menuUI.Root, { defaultOpen: true, modal: false }, el(menuUI.Content, {}, contents))
      )
      view.unmount()
    }
    view = show()
    const stale = find(view, 'Claude')
    assert.ok(stale)
    assert.equal(stale.textContent, 'Chat')
    for (const [obj, key, change] of [
      [facts, 'hostOnline', false],
      [facts, 'runtimeId', 'two'],
      [facts, 'capabilities', 'terminal-only'],
      [facts, 'pairingRevision', 5],
      [facts, 'contact', '2:1:false'],
      [state, 'activeOrcaProfileId', 'other'],
      [state, 'scope', null],
      [state, 'scope', { owner: host, key: 'recreated' }],
      [state.activeGroupIdByWorktree, 'w', 'other']
    ]) {
      const prior = obj[key]
      obj[key] = change
      fireEvent.click(stale)
      assert.equal(launches.length, 0, key)
      obj[key] = prior
    }
    fireEvent.click(stale)
    view.unmount()
    view = show()
    const original = view.getByRole('button', { name: 'Codex' }).closest('[role="menuitem"]')
    react.act(() => original.focus())
    fireEvent.keyDown(original, { key: 'ArrowDown' })
    await waitFor(() => assert.ok(window.document.activeElement === find(view, 'Codex')))
    fireEvent.keyDown(window.document.activeElement, { key: 'Enter' })
    view.unmount()
    view = show()
    fireEvent.click(view.getByRole('button', { name: 'Claude' }))
    view.unmount()
    assert.deepEqual(
      launches.map((item) => [
        item.agent,
        item.requestedSurface,
        item.selectedExecutionHostId,
        item.worktreeId,
        item.groupId
      ]),
      [
        ['claude', 'chat', host, 'w', 'g'],
        ['codex', 'chat', host, 'w', 'g'],
        ['claude', 'terminal', host, 'w', 'g']
      ]
    )
    for (const result of launches) {
      for (const field of [
        'prompt',
        'promptAttachments',
        'promptDelivery',
        'sessionOptions',
        'agentArgs'
      ]) {
        assert.equal(Object.hasOwn(result, field), false, field)
      }
      assert.equal(result.chatSessionOptions, undefined)
    }
  })
  console.log(
    'Paired Chat passed explicit blank launches, keyboard, unchanged CLI and stale-owner checks'
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await verifyPairedChat(process.argv[2], process.argv[3], process.argv.includes('--staged'))
}
