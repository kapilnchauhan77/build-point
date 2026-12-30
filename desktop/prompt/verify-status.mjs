import assert from 'node:assert/strict'
import { compileFunction } from 'node:vm'
import { withRendererWindow } from '../verify-window.mjs'

/** A second pane may have the same name and provider. Check the exact chat
 * and scope at the moment the user edits or selects part of a prompt. */
export async function checkPromptStatus({ read, require, chat, quotes }) {
  await withRendererWindow(require, async (win) => {
    const react = require('react')
    const { act, render } = require('@testing-library/react/pure')
    const { transformSync } = require('esbuild')
    const a = {
      id: 'a',
      entityId: 'one',
      groupId: 'left',
      worktreeId: 'w',
      contentType: 'agent-session',
      agentSessionAgent: 'codex',
      label: 'Audit'
    }
    const b = { ...a, id: 'b', entityId: 'two', groupId: 'right' }
    const group = { id: 'right', worktreeId: 'w', tabOrder: ['b'], activeTabId: 'b' }
    const tabs = [a, b]
    const state = {
      activeOrcaProfileId: 'local-profile',
      activeWorktreeId: 'w',
      activeGroupIdByWorktree: { w: 'right' },
      unifiedTabsByWorktree: { w: tabs },
      groupsByWorktree: { w: [{ ...group, id: 'left', tabOrder: ['a'], activeTabId: 'a' }, group] }
    }
    const values = {
      react,
      'react/jsx-runtime': require('react/jsx-runtime'),
      '@/lib/use-latest-handler': { useLatestHandler: (fn) => fn },
      '@/store/use-app-store-keys': {
        useAppStoreEntry: (key, id) => state[key][id],
        useAppStoreKey: (key) => state[key]
      },
      '@/i18n/use-translate': {
        useTranslate: () => (_, text, args) => text.replace(/\{\{(\w+)\}\}/g, (_, key) => args[key])
      },
      '@/store/native-chat/drafts/native-chat-draft-scope': {
        structuredAgentSessionDraftScopeKey: (id) => 'chat-' + id
      },
      '@/runtime/native-chat/naming/structured-conversation-name': {
        useChatTabOwner: () => state.owner ?? 'local'
      },
      '@/components/tab-bar/strip/use-open-chat-heading': {
        useOpenChatHeading: (tab) => ({
          title: tab.label,
          provider: 'Codex',
          agent: tab.actual || tab.agentSessionAgent
        })
      },
      './editor-quote': { hasPromptPeer: () => tabs.length > 1 }
    }
    function load(path) {
      const source = read(path)
      const mod = { exports: {} }
      const { code } = transformSync(source, {
        loader: 'tsx',
        format: 'cjs',
        target: 'node22',
        jsx: 'automatic'
      })
      compileFunction(code, ['module', 'exports', 'require'])(mod, mod.exports, (id) => {
        assert(Object.hasOwn(values, id), id)
        return values[id]
      })
      return mod.exports
    }
    values['@/components/tab-bar/strip/open-chat-choices'] = load(
      'src/renderer/src/components/tab-bar/strip/open-chat-choices.ts'
    )
    values['#shared/text/prompt-hidden-characters'] = load(
      'src/shared/text/prompt-hidden-characters.ts'
    )
    const commands = 'src/shared/native-chat/input/commands/'
    values['./native-chat-side-chat-quote-scan'] = load(
      commands + 'native-chat-side-chat-quote-scan.ts'
    )
    values['#shared/native-chat/input/commands/native-chat-side-chat-command'] = load(
      commands + 'native-chat-side-chat-command.ts'
    )
    const { usePromptSelection } = load(quotes + 'use-prompt-selection.ts')
    const { promptFooter, PromptStatus } = load(chat + 'composer/controls/PromptStatus.tsx')
    win.buildPointRooms = {}
    let onSelect
    const input = {
      value: 'Choose this word',
      selectionStart: 0,
      selectionEnd: 11,
      selectedPlainText() {
        return this.value.slice(this.selectionStart, this.selectionEnd)
      }
    }
    const props = {
      draftScopeKey: 'chat-two',
      draft: input.value,
      agent: 'codex',
      sideChat: true,
      onTextareaSelect() {},
      textareaRef: { current: input },
      imeEnterGesture: { isComposing: () => false },
      autocomplete: { mode: 'none' }
    }
    const target = { tabId: 'b', worktreeId: 'w' }
    function Test() {
      const { editorSelect, selectionWords } = usePromptSelection(props)
      onSelect = () => act(() => editorSelect(input))
      return promptFooter(
        { ...props, workspaceFooter: react.createElement(PromptStatus, target) },
        selectionWords
      )
    }
    const view = render(react.createElement(Test))
    const visible = () => {
      view.rerender(react.createElement(Test))
      return view.container.textContent
    }
    try {
      assert.match(visible(), /Codex.*2.*Audit/)
      // The same chat can offer /side for a whole session. Only a command
      // that changes this draft's destination should hide the normal target.
      for (const command of ['/side', '  /btw explain', '> quoted text\n\n/side explain']) {
        props.draft = command
        assert.equal(visible(), '', command)
      }
      for (const message of ['Mention /btw', '/sidebar', 'What does /side do?']) {
        props.draft = message
        assert.match(visible(), /Codex.*2.*Audit/)
      }
      props.sideChat = false
      props.draft = '/btw handled by the current provider'
      assert.match(visible(), /Codex.*2.*Audit/)
      props.sideChat = true
      props.draft = input.value
      for (const [key, value] of [
        ['disabled', true],
        ['goalMode', { active: true }],
        ['isDictating', true],
        ['draft', '']
      ]) {
        const before = props[key]
        props[key] = value
        assert.equal(visible(), '', key)
        props[key] = before
      }
      assert.match(visible(), /Codex.*2.*Audit/)
      onSelect()
      assert.match(visible(), /2 words selected/)
      input.selectionStart = 7
      onSelect()
      assert.match(visible(), /1 word selected/)
      props.draft = 'A'.repeat(input.value.length)
      assert.doesNotMatch(visible(), /selected/)
      props.draft = input.value
      input.selectedPlainText = () => null
      onSelect()
      assert.doesNotMatch(visible(), /selected/)
      for (const [object, key, value] of [
        [state, 'activeWorktreeId', 'elsewhere'],
        [state, 'owner', 'other'],
        [state, 'activeGroupIdByWorktree', { w: 'left' }],
        [group, 'activeTabId', 'other'],
        [state, 'orcaProfileSwitching', true],
        [props, 'draftScopeKey', 'chat-one'],
        [b, 'actual', 'claude'],
        [b, 'label', 'Hidden\u202e'],
        [state, 'activeWorkspaceExecutionHostId', 'remote'],
        [state.unifiedTabsByWorktree, 'w', [b]],
        [state.unifiedTabsByWorktree, 'w', [a, b, { ...b }]],
        [state.unifiedTabsByWorktree, 'w', [a, { ...b, executionHostId: 'remote' }]]
      ]) {
        const before = object[key]
        object[key] = value
        assert.equal(visible(), '', key)
        object[key] = before
        assert.match(visible(), /Audit/)
      }
      input.selectionStart = 0
      input.selectionEnd = 4097
      input.selectedPlainText = () => assert.fail('oversize selection')
      onSelect()
      assert.doesNotMatch(visible(), /selected/)
      props.imeEnterGesture.isComposing = () => true
      input.selectionEnd = 4
      onSelect()
      assert.doesNotMatch(visible(), /selected/)
      props.imeEnterGesture.isComposing = () => false
      input.selectedPlainText = () => input.value
      input.selectionEnd = input.value.length
      onSelect()
      state.unifiedTabsByWorktree.w = [b]
      assert.match(visible(), /3 words selected/)
      assert.doesNotMatch(visible(), /Audit/)
      input.selectionEnd = 0
      onSelect()
      assert.equal(visible(), '')
      assert.equal(view.container.querySelector('button'), null)
    } finally {
      view.unmount()
    }
  })
}
