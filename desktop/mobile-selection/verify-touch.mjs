// Only in-memory renderer parts. No browser, host store, paired runtime or desktop process.
import assert from 'node:assert/strict'
import { withRendererWindow } from '../verify-window.mjs'

const root = 'src/renderer/src/'
const bar = root + 'components/tab-bar/strip/'

export async function exerciseTouchPicker({ load, require, helpers, state, ownership, tab }) {
  await withRendererWindow(require, async (win) => {
    let view
    try {
      const react = require('react')
      const { render, fireEvent, waitFor } = require('@testing-library/react/pure')
      const popover = require('radix-ui/popover')
      const command = require('cmdk').Command
      const slot = win.document.createElement('span')
      const draft = win.document.createElement('textarea')
      win.document.body.append(slot, draft)
      draft.value = 'Unsent notes'
      const prefix = 'Compare feedback from the internal editorial review for'
      const tabs = Array.from({ length: 23 }, (_, i) => ({
        ...tab,
        id: 'item' + i,
        entityId: 'session' + i,
        conversationName: prefix + ' section ' + (i + 1),
        groupId: i < 12 ? 'g' : 'other',
        actual: i % 2 ? 'claude' : 'codex'
      }))
      for (const change of [
        { executionHostId: 'runtime:other' },
        { worktreeId: 'another' },
        { contentType: 'terminal' },
        { agentSessionAgent: undefined },
        { agentSessionAgent: 'unknown' },
        { entityId: '' }
      ])
        tabs.push({ ...tab, id: 'excluded' + tabs.length, ...change })
      const groups = ['g', 'other'].map((id) => ({
        id,
        worktreeId: 'w',
        tabOrder: tabs.filter((t) => t.groupId === id).map((t) => t.id)
      }))
      Object.assign(state, {
        activeOrcaProfileId: 'sample',
        groupsByWorktree: { w: groups },
        activeGroupIdByWorktree: { w: 'g' },
        unifiedTabsByWorktree: { w: tabs }
      })
      const common = {
        react,
        'react/jsx-runtime': require('react/jsx-runtime'),
        '@/store/index': { useAppStore: { getState: () => state } },
        '@/store/use-app-store-keys': {
          useAppStoreEntry: (key, id) => state[key][id],
          useAppStoreKey: (key) => state[key],
          useAppStoreFields: (_, selector) => selector(state)
        }
      }
      const empty = () => null
      const wrap = ({ children }) => children
      const pickerImports = {
        ...common,
        'lucide-react': { Check: empty, MessagesSquare: empty },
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
          Command: command,
          CommandInput: ({ wrapperClassName, ...props }) =>
            react.createElement(
              'div',
              { className: wrapperClassName },
              react.createElement(command.Input, props)
            ),
          CommandItem: command.Item,
          CommandList: command.List,
          CommandEmpty: command.Empty
        },
        '@/components/ui/popover': {
          Popover: popover.Root,
          PopoverAnchor: popover.Anchor,
          PopoverTrigger: popover.Trigger,
          PopoverContent: popover.Content
        },
        '@/components/ui/ShortcutKeyCombo': { ShortcutKeyCombo: empty },
        '@/components/ui/tooltip': { Tooltip: wrap, TooltipTrigger: wrap, TooltipContent: empty },
        '@/i18n/use-translate': { useTranslate: () => (_, text) => text },
        '@/lib/keyboard/useShortcutLabel': { useShortcutKeyComboDetails: () => [] },
        '@/lib/overlay-interaction/overlay-focus-ownership': { getOverlayFocusOwners: () => [] },
        '@/runtime/native-chat/naming/structured-conversation-name': {
          useChatTabOwner: () => state.owner,
          useStructuredChatTabPresentation: (item) => ({
            preWork: { agent: item.actual },
            conversationName: item.conversationName,
            chatNaming: { userNamed: true }
          })
        },
        '@/runtime/native-chat/session-ownership/structured-agent-session-owner': ownership,
        '@/store/keyed-subscriptions/use-keyed-store-hooks': {
          useLiveTabLabel: (_, label) => label
        },
        '../model/tab-bar-item-label': { chatTabLabel: (label) => label },
        '../quick-commands/tab-bar-quick-commands-shortcut': {
          useTabBarQuickCommandsShortcut: empty
        },
        './open-chat-choices': load(bar + 'open-chat-choices.ts')
      }
      const picker = load(bar + 'OpenChatPicker.tsx', {
        ...pickerImports,
        './use-open-chat-heading': load(bar + 'use-open-chat-heading.ts', pickerImports)
      })
      const context = load(root + 'app-shell/chrome/mobile-chat-slot.ts', { react })
      const { MobileOpenChatPicker } = load(bar + 'MobileOpenChatPicker.tsx', {
        ...common,
        'react-dom': require('react-dom'),
        '@/app-shell/chrome/mobile-chat-slot': context,
        '@/store/shallow': { useShallow: (selector) => selector },
        './OpenChatPicker': picker,
        './mobile-chat-state': helpers
      })
      const opened = []
      const widget = (value, items = tabs) =>
        react.createElement(
          context.MobileChatSlot.Provider,
          { value },
          react.createElement(MobileOpenChatPicker, {
            worktreeId: 'w',
            groupId: 'g',
            activeId: 'item0',
            tabs: items,
            activate: (id) => opened.push(id)
          })
        )
      view = render(widget(null))
      assert(!view.queryByRole('button'))
      view.rerender(widget(slot, tabs.slice(0, 1)))
      assert(!view.queryByRole('button'))
      view.rerender(widget(slot))
      const button = view.getByRole('button', {
        name: 'Chats, Find open chat, Side project / Search work'
      })
      assert(slot.contains(button))
      button.getClientRects = () => [{ width: 72, height: 44 }]
      const open = async () => {
        fireEvent(
          button,
          new win.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
        )
        fireEvent.click(button)
        return view.findByRole('combobox')
      }
      const input = await open()
      await waitFor(() =>
        assert(win.document.activeElement?.textContent === 'Side project / Search work')
      )
      assert.equal(view.getAllByRole('option').length, 23)
      assert.equal(
        view
          .getByRole('option', {
            name: '1. ' + prefix + ' section 1, Codex, Side project / Search work'
          })
          .getAttribute('aria-current'),
        'true'
      )
      fireEvent.change(input, { target: { value: 'claude section 22' } })
      const row = view.getByRole('option')
      assert(row.textContent.includes(prefix + ' section 22'))
      assert(row.getAttribute('aria-label').includes('Claude'))
      assert.deepEqual(opened, [])
      fireEvent.click(row)
      assert.deepEqual(opened, ['item21'])
      for (const change of [
        { activeWorktreeId: 'another' },
        { activeOrcaProfileId: 'other' },
        { workspace: { ...state.workspace, instanceId: 'replacement' } },
        { repos: [{ ...state.repos[0], displayName: 'Renamed project' }] },
        { unifiedTabsByWorktree: { w: tabs.map((t) => ({ ...t, createdAt: 2 })) } }
      ]) {
        await open()
        const target = view.getByText(prefix + ' section 22')
        const before = { ...state }
        Object.assign(state, change)
        fireEvent.click(target)
        Object.assign(state, before)
        assert.deepEqual(opened, ['item21'])
      }
      await open()
      view.rerender(widget(null))
      assert(!view.queryByRole('combobox'))
      view.rerender(widget(slot))
      const again = view.getByRole('button', { name: /Find open chat/ })
      again.getClientRects = button.getClientRects
      fireEvent.keyDown(again, { key: 'Enter' })
      fireEvent.click(again)
      const keyboardSearch = await view.findByRole('combobox')
      await waitFor(() => assert(win.document.activeElement === keyboardSearch))
      fireEvent.keyDown(keyboardSearch, { key: 'Escape' })
      await waitFor(() => assert(!view.queryByRole('combobox')))
      assert.equal(draft.value, 'Unsent notes')
      assert.deepEqual(opened, ['item21'])
    } finally {
      view?.unmount()
    }
  })
}
