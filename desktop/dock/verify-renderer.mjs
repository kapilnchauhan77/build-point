// Run after installing the staged desktop's locked React and happy-dom dependencies.
// All remote reads, app store actions and IPC calls here use in-memory fixtures.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stagedLoader } from './verify-source.mjs'
import { verifyLegacyApproval } from '../hooks/verify-legacy-approval.mjs'
import { verifyManagedTerminal } from '../hooks/verify-managed-terminal.mjs'
import { verifyAgentDefaults } from '../hooks/verify-agent-defaults.mjs'

async function verifyShortcutNotice(stage) {
  const require = createRequire(join(stage, 'package.json'))
  const notices = []
  const opened = []
  const load = stagedLoader(stage, {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': require('lucide-react'),
    sonner: { toast: { message: (title, options) => notices.push({ title, ...options }) } },
    '../../../../shared/keybindings/formatting': { formatKeybindingList: () => 'Ctrl+Shift+E' },
    '../../../../shared/keybindings/effective': {
      getEffectiveKeybindingsForAction: () => [],
      isKeybindingPotentialTerminalConflict: () => true
    },
    '../../../../shared/keybindings/definitions': { getKeybindingDefinition: () => ({}) },
    '../../store/index': { useAppStore: { getState: () => ({
      openSettingsPage: () => opened.push('settings'),
      openSettingsTarget: (target) => opened.push(target.sectionId)
    }) } },
    '@/i18n/i18n': { translate: (_, label) => label },
    '@/app-shell/startup/lazy-with-retry': {
      loadChunkWithRetry: async () => ({ localizedKeybindingTitle: () => 'Show Explorer' })
    }
  })
  const { registerShortcutHint } = load(
    './build-point-shortcut-hint',
    'renderer/src/lib/notifications/build-point-shortcut-hint.ts'
  )
  const { showTerminalShortcutCaptureNotification: notify } = load(
    'shortcut',
    'renderer/src/lib/notifications/terminal-shortcut-capture-notification.tsx'
  )
  const input = { actionId: 'explorer', platform: 'linux' }
  notify(input)
  notify(input)
  await new Promise((resolve) => setImmediate(resolve))
  notify(input)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(notices.length, 1)
  const hint = notices[0]
  assert.equal(hint.position, 'top-center')
  assert.equal(hint.description, 'Show Explorer (Ctrl+Shift+E)')
  assert.ok(hint.duration >= 4000 && hint.duration <= 6500)
  assert.ok(hint.dismissible)
  assert.ok(hint.classNames.content.includes('!basis-0'))
  assert.equal(hint.action.label, 'Open Shortcuts')
  assert.deepEqual(opened, [])
  hint.action.onClick()
  assert.deepEqual(opened, ['settings', 'terminal-shortcut-policy'])
  notify({ ...input, actionId: 'terminal' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(notices.length, 2)
  assert.ok(hint.id && hint.id === notices[1].id, 'Do not stack shortcut notices over the workspace')
  const messages = []
  const detachPrevious = registerShortcutHint(() => assert.fail('Unmounted bar received a hint'))
  const detach = registerShortcutHint((message) => messages.push(message))
  detachPrevious()
  notify({ ...input, actionId: 'newTab' })
  notify({ ...input, actionId: 'newTab' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(notices.length, 2, 'The status bar can show this shortcut without covering the terminal')
  assert.equal(messages.length, 1)
  assert.equal(messages[0].title, hint.title)
  assert.equal(messages[0].action, hint.action.label)
  assert.equal(messages[0].binding, hint.description)
  assert.equal(messages[0].duration, hint.duration)
  assert.deepEqual(opened, ['settings', 'terminal-shortcut-policy'])
  messages[0].open()
  assert.deepEqual(opened.slice(2), opened.slice(0, 2))
  detach()
  notify({ ...input, actionId: 'toggleTerminal' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(notices.length, 3)
  assert.equal(messages.length, 1)
}

async function verify(stage, window) {
  const require = createRequire(join(stage, 'package.json'))
  const { act, createElement } = require('react')
  const { createRoot } = require('react-dom/client')
  const { fireEvent } = require('@testing-library/react')
  const owner = 'Sam'
  const agent = 'Codex'
  const expiresAt = Date.now() + 60000
  const room = { handle: crypto.randomUUID(), profile: 'test-profile' }
  const visits = []
  const closed = new Set()
  const actions = []
  const writes = []
  let reads = 0
  let denyCopy = false
  let nativeWrites = 0
  let webWrites = 0
  window.api = {
    ui: {
      writeClipboardText: async (text) => {
        nativeWrites++
        if (denyCopy) throw new Error('Desktop clipboard unavailable')
        writes.push(text)
      }
    }
  }
  Object.defineProperty(window.navigator, 'clipboard', {
    value: {
      writeText: async (text) => {
        webWrites++
        if (denyCopy) throw new Error('Permission denied')
        writes.push(text)
      },
      readText: () => {
        reads++
        assert.fail('A shared message cannot read the clipboard')
      }
    }
  })
  const state = {
    activeOrcaProfileId: room.profile,
    activeWorktreeId: 'project',
    activeWorkspaceExecutionHostId: 'local',
    activeGroupIdByWorktree: { project: 'group' },
    groupsByWorktree: {},
    ensureWorktreeRootGroup: (id) => 'root-' + id
  }
  let joined
  window.buildPointDock = {
    subscribe: (open) => {
      joined = open
      return () => {
        joined = undefined
      }
    },
    pending: async () => [room],
    visit: (handle, seq, input) =>
      new Promise((resolve) => visits.push({ handle, seq, input, resolve })),
    cancel: (handle, seq) =>
      visits.find((v) => v.seq === seq && v.handle === handle).resolve({ status: 503 }),
    leave: (handle) => closed.add(handle)
  }
  const passthrough = ({ children }) => children
  let availability = { state: 'enabled', provider: 'local-client' }
  let request
  const mocks = {
    react: require('react'),
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-dom/client': { createRoot },
    '../../assets/renderer.css': {},
    'lucide-react': require('lucide-react'),
    'class-variance-authority': require('class-variance-authority'),
    'radix-ui/slot': require('radix-ui/slot'),
    'tailwind-merge': require('tailwind-merge'),
    clsx: require('clsx'),
    sonner: { toast: { error: (message) => actions.push(message) } },
    '@/components/ui/collapsible': {},
    '@/components/ui/select': {},
    '@/components/ui/tooltip': {
      Tooltip: passthrough,
      TooltipTrigger: passthrough,
      TooltipContent: () => null
    },
    '@/components/pane-resize/PaneSplitResizeHandle': { PanelDragHandleBand: () => null },
    '@/components/error-boundaries/RecoverableRenderErrorBoundary': {
      RecoverableRenderErrorBoundary: passthrough
    },
    '@/app-shell/startup/lazy-with-retry': { lazyWithRetry: () => mocks['./ThreadDock'].default },
    '@/lib/pane-manager/pane-layout/pty-resize-hold-for-drag': {},
    '@/i18n/i18n': { translate: (_, label) => label },
    '@/i18n/localized-catalog': { createLocalizedCatalog: (builder) => builder },
    '@/i18n/use-translate': {
      useIntlLocale: () => 'en-US',
      useTranslate: () => (_, text, params) => text.replace(/{{(.*?)}}/g, (_, key) => params[key])
    },
    '#shared/bots/groups/bot-group-sharing': { ROOM_TEXT_LIMIT: 8000 },
    '#shared/identifiers/non-secure-context-uuid': {
      createNonSecureContextUuid: () => crypto.randomUUID()
    },
    '#shared/execution-host/execution-host': {
      LOCAL_EXECUTION_HOST_ID: 'local',
      parseExecutionHostId: (host) =>
        host === 'local' || /^(ssh|runtime):[a-z]+$/.test(host) ? { kind: host.split(':')[0] } : null
    },
    '#shared/workspace/identity/floating-workspace-worktree': {
      isFloatingWorkspaceId: () => false
    },
    '@/store': { useAppStore: Object.assign((fn) => fn(state), { getState: () => state }) },
    '@/store/use-app-store-keys': { useAppStoreKey: (key) => state[key] },
    '@/store/workspaces/selection/use-selected-worktree': {
      useActiveWorktree: () =>
        state.activeWorktreeId && { id: state.activeWorktreeId, displayName: 'Local copy' }
    },
    '@/lib/workspace/ownership/worktree-runtime-owner': {
      getKnownExecutionHostIdForWorktree: (current) => current.activeWorkspaceExecutionHostId
    },
    '@/lib/workspace/activation/worktree-activation': {
      activateAndRevealWorkspace: (id, options) =>
        actions.push(['reveal', id, options.executionHostId])
    },
    '@/lib/workspace/creation/surface-policy/client-creation-action-policy': {
      getClientCreationActionPolicy: () => ({
        'managed-browser': availability
      })
    },
    '@/store/actions': {
      appStoreActions: {
        showRightSidebarFiles: () => actions.push('files'),
        openNewBrowserTabInActiveWorkspace: (group, _split, options) => {
          request = options
          actions.push(['browser', group])
        },
        openModal: (kind) => actions.push(kind)
      }
    }
  }
  const load = stagedLoader(stage, mocks)
  const web = 'renderer/src/web/room/'
  const dock = 'renderer/src/components/sidebar/threads/'
  load('@/lib/class-names', 'renderer/src/lib/class-names.ts')
  load('./inverted-surface-context', 'renderer/src/components/ui/inverted-surface-context.ts')
  const ime = 'renderer/src/lib/text-input/ime/'
  mocks['@/lib/text-input/ime/ime-composition-keyboard-event'] = load(
    './ime-composition-keyboard-event',
    ime + 'ime-composition-keyboard-event.ts'
  )
  load('@/lib/text-input/ime/ime-text-field', ime + 'ime-text-field.tsx')
  for (const name of ['button', 'badge', 'textarea', 'ShortcutKeyCombo']) {
    load('@/components/ui/' + name, 'renderer/src/components/ui/' + name + '.tsx')
  }
  for (const path of [
    'editor/rich-markdown/code-blocks/rich-markdown-code-block-languages',
    'native-chat/markdown/code/code-fence-language-label'
  ])
    load('@/components/' + path, 'renderer/src/components/' + path + '.ts')
  mocks['@/web/room/room-client'] = load('./room-client', web + 'room-client.ts')
  load('#shared/collections/structural-value-equality', 'shared/collections/structural-value-equality.ts')
  load('./RoomText', web + 'RoomText.tsx')
  load('./RoomCode', web + 'RoomCode.tsx')
  const { roomRecipients } = load('./room-recipients', web + 'room-recipients.ts')
  const saved = [{ id: 'saved' }]
  for (const agents of [[], [{ id: 'saved', name: ' ' }], [
    { id: 'saved', name: 'One' }, { id: 'saved', name: 'Two' }
  ]]) {
    const proposal = roomRecipients({ agents }, saved)
    assert.equal(proposal.unavailable, true)
    assert.deepEqual(proposal.targets, ['saved'])
  }
  const roster = [{ id: 'saved', name: 'One' }]
  assert.equal(roomRecipients({ agents: roster }, saved).unavailable, false)
  assert.equal(roomRecipients({ agents: roster }, [...saved, ...saved]).unavailable, true)
  assert.equal(roomRecipients({ agents: roster, thread: {} }, saved).unavailable, true)
  load('./RoomPrompt', web + 'RoomPrompt.tsx')
  load('./use-guest-viewport', web + 'use-guest-viewport.ts')
  load('./use-guest-room', web + 'use-guest-room.ts')
  load('@/web/room/RoomGuest', web + 'RoomGuest.tsx')
  load('@/hooks/useSidebarResize', 'renderer/src/hooks/useSidebarResize.ts')
  load('./dock-client', dock + 'dock-client.ts')
  load('./ThreadDock', dock + 'ThreadDock.tsx')
  const { ThreadDockMount } = load('./ThreadDockMount', dock + 'ThreadDockMount.tsx')
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: 980 })
  document.body.append(el)
  const app = createRoot(el)
  const render = () =>
    act(async () => {
      app.render(createElement(ThreadDockMount))
    })
  const members = [
    { id: 'review', name: 'Reviewer' },
    { id: 'planning', name: 'Planner' }
  ]
  const respond = (text, status = 'pending', role = 'contributor', group = false, roster = members) =>
    act(async () =>
      visits.at(-1).resolve({
        status: 200,
        result: {
          viewer: { id: visits.at(-1).handle, name: owner, role, expiresAt, online: true },
          online: [owner],
          version: 'v' + visits.length,
          page: {
            title: 'My room',
            agents: group ? roster : [],
            before: null,
            thread: group
              ? undefined
              : { agent, readOnly: false, limited: false, working: status === 'pending' },
            lines: [
              {
                sequence: 1,
                at: 1,
                speaker: 'host',
                text: 'Test',
                replies: group
                  ? roster.map(({ name }) => ({ name, text, status }))
                  : [{ name: agent, text, status }]
              }
            ]
          }
        }
      })
    )
  const element = (query) => el.querySelector(query)
  const button = (label) =>
    [...el.querySelectorAll('button')].find(
      (x) => (x.getAttribute('aria-label') || x.textContent.trim()) === label
    )
  const click = (label) =>
    act(async () => {
      fireEvent.click(button(label))
    })
  try {
    await render()
    assert.match(el.textContent, /Opening room/)
    await respond('Alpha')
    assert.match(el.textContent, /LiveAlpha/)
    assert.ok(element('[data-build-point-live]'))
    assert.ok(!el.textContent.includes('Waiting'))
    assert.equal(actions.length, 0)
    const log = element('[role=log]')
    assert.equal(log.getAttribute('aria-label'), 'Shared conversation')
    Object.defineProperties(log, { clientHeight: { value: 100 }, scrollHeight: { value: 2000 } })
    log.scrollTop = 30
    await act(async () => {
      fireEvent.scroll(log)
    })
    await respond('Alpha beta')
    assert.equal(log.scrollTop, 30)
    assert.match(el.textContent, /Alpha beta/)
    await click('Jump to latest')
    assert.equal(log.scrollTop, 2000)

    // React must leave a selected text node alone as the agent finishes.
    const selection = document.getSelection()
    const range = document.createRange()
    const reply = [...log.querySelectorAll('p')].find((p) => p.textContent === 'Alpha beta')
    range.selectNodeContents(reply)
    await act(async () => {
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
    await respond('Alpha beta gamma')
    assert.equal(reply.textContent, 'Alpha beta')
    assert.ok(button('Jump to latest'))
    await act(async () => {
      selection.removeAllRanges()
      document.dispatchEvent(new Event('selectionchange'))
    })
    assert.match(el.textContent, /gamma/)

    // Only an explicit click sends the selected code to the trusted desktop bridge.
    // Neither raw markup nor link-like prose can become an active element.
    const code = '  const card = "<script>ignored</script>"\n  const n = 1  '
    const prefix = '[open](https://example.invalid/) <img src="file:///private">\n```ts\n'
    await respond(prefix + code + '\n``')
    assert.equal(element('pre code').textContent, code)
    assert.equal(element('pre').getAttribute('aria-label'), 'TypeScript code')
    assert.equal(element('a, img, script, iframe, object, embed, webview'), null)
    assert.deepEqual(writes, [])
    assert.equal(button('Wrap lines').getAttribute('aria-pressed'), 'true')
    await click('Wrap lines')
    assert.equal(button('Wrap lines').getAttribute('aria-pressed'), 'false')
    await click('Copy code')
    assert.deepEqual(writes, [code])
    assert.equal(button('Copy code').textContent.trim(), 'Copied')
    const updated = code + '\n  const next = 2'
    const codeView = element('pre')
    Object.defineProperties(codeView, { clientHeight: { value: 80 }, scrollHeight: { value: 400 } })
    await respond(prefix + updated + '\n```\nAfter', 'completed')
    assert.equal(element('pre code').textContent, updated)
    assert.equal(codeView.scrollTop, 400)
    assert.equal(button('Wrap lines').getAttribute('aria-pressed'), 'false')
    assert.equal(button('Copy code').textContent.trim(), 'Copy code')
    await click('Collapse TypeScript code')
    assert.equal(element('pre'), null)
    await click('Expand TypeScript code')
    denyCopy = true
    await click('Copy code')
    assert.match(el.textContent, /Code selected/)
    assert.equal(selection.toString(), updated)
    await click('Jump to latest')
    assert.equal(selection.rangeCount, 0)
    assert.equal(nativeWrites, 2)
    assert.equal(webWrites, 0)
    assert.deepEqual(writes, [code])
    denyCopy = false
    await click('Copy code')
    assert.deepEqual(writes, [code, updated])
    const second = 'line 1\r\n  line 2'
    await respond('~~~py\nprint(1)\n~~~\nProse\n````text\r\n' + second + '\r\n````', 'completed')
    const blocks = el.querySelectorAll('[data-build-point-code]')
    assert.equal(blocks.length, 2)
    assert.equal(blocks[1].querySelector('code').textContent, second)
    await act(async () => {
      fireEvent.click(blocks[1].querySelector('[aria-label="Copy code"]'))
    })
    assert.deepEqual(writes, [code, updated, second])
    assert.equal(
      visits.some((visit) => visit.input.kind === 'post'),
      false
    )
    assert.deepEqual(actions, [])

    const separator = element('[role=separator]')
    const originalWidth = Number(separator.getAttribute('aria-valuenow'))
    await act(async () => {
      fireEvent.keyDown(separator, { key: 'ArrowLeft' })
    })
    assert.equal(Number(separator.getAttribute('aria-valuenow')), originalWidth + 16)
    const textarea = element('textarea')
    assert.equal(textarea.getAttribute('aria-keyshortcuts'), 'Control+Enter')
    assert.match(el.textContent, /Ctrl\+Enter to send/)
    assert.match(el.textContent, /Codex runs on the host/)
    await act(async () => {
      fireEvent.input(textarea, { target: { value: 'Keep draft' } })
    })
    await click('Minimize shared threads')
    assert.equal(element('[data-build-point-dock]').getAttribute('aria-hidden'), 'true')
    await respond('Alpha beta gamma delta', 'completed')
    await click('Restore shared threads')
    await click('Files')
    await click('Browser')
    assert.deepEqual(actions, [
      ['reveal', 'project', 'local'],
      'files',
      ['reveal', 'project', 'local'],
      ['browser', 'group']
    ])
    assert.equal(request.isCurrentRequest(), true)
    state.activeWorkspaceExecutionHostId = 'ssh:studio'
    assert.equal(request.isCurrentRequest(), false)
    await render()
    assert.match(el.textContent, /Remote · Local copy/)
    await click('Files')
    delete state.activeGroupIdByWorktree.project
    await click('Browser')
    assert.deepEqual(actions.slice(-4), [
      ['reveal', 'project', 'ssh:studio'],
      'files',
      ['reveal', 'project', 'ssh:studio'],
      ['browser', 'root-project']
    ])
    availability = { state: 'enabled', provider: 'paired-runtime' }
    state.activeWorkspaceExecutionHostId = 'runtime:peer'
    assert.equal(request.canActivateBrowser('stale-tab'), false)
    await render()
    await click('Browser')
    assert.deepEqual(actions.slice(-2), [
      ['reveal', 'project', 'runtime:peer'],
      ['browser', 'root-project']
    ])
    assert.equal(request.canActivateBrowser('new-tab'), true)
    availability = { state: 'disabled', reason: 'offline' }
    await click('Browser')
    assert.equal(actions.at(-1), 'Browser access is unavailable for this workspace.')
    state.activeWorkspaceExecutionHostId = null
    await render()
    assert.ok(!button('Browser') && !button('Files'))
    state.activeWorkspaceExecutionHostId = 'remote'
    await render()
    assert.ok(!button('Browser') && !button('Files'))
    await click('Open project')
    assert.equal(actions.at(-1), 'add-repo')
    assert.equal(textarea, element('textarea'))
    assert.equal(textarea.value, 'Keep draft')
    assert.equal(element('[data-build-point-live]'), null)

    // Plain Enter keeps its native newline. An IME, key repeat or extra modifier cannot post.
    await act(async () => {
      textarea.focus()
      assert.equal(fireEvent.keyDown(textarea, { key: 'Enter' }), true)
      assert.equal(fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true }), true)
      fireEvent.compositionStart(textarea)
      fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true })
      fireEvent.compositionEnd(textarea)
      for (const extra of [
        { isComposing: true },
        { keyCode: 229 },
        { repeat: true },
        { altKey: true },
        { shiftKey: true }
      ]) {
        fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true, ...extra })
      }
      fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
    })
    assert.equal(
      visits.some((visit) => visit.input.kind === 'post'),
      false
    )
    // A shortcut plus a second submit yields one post. A retry must reuse its ID.
    await act(async () => {
      assert.equal(fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true }), false)
      fireEvent.submit(element('form'))
    })
    assert.equal(visits.filter((v) => v.input.kind === 'post').length, 1)
    assert.equal(visits.at(-1).input.text, 'Keep draft')
    assert.ok(textarea.readOnly)
    assert.equal(document.activeElement, textarea)
    const messageId = visits.at(-1).input.messageId
    await act(async () => visits.at(-1).resolve({ status: 503 }))
    assert.equal(textarea.value, 'Keep draft')
    assert.ok(element('[role=alert]'))
    await click('Send')
    assert.equal(document.activeElement, textarea)
    assert.equal(visits.at(-1).input.messageId, messageId)
    await respond('Confirmed', 'completed')
    assert.equal(textarea.value, '')
    assert.equal(textarea.readOnly, false)
    assert.equal(document.activeElement, textarea)
    await act(async () => visits.at(-1).resolve({ status: 403 }))
    assert.match(el.textContent, /access ended/)
    assert.ok(!el.textContent.includes('Confirmed'))
    assert.equal(element('textarea'), null)
    assert.ok(closed.has(room.handle))
    await click('Close')
    assert.equal(element('[data-build-point-dock]'), null)

    // A Mac contributor addresses only the chosen agent. A late confirmation
    // cannot pull focus out of the local project to the shared composer.
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)',
      configurable: true
    })
    const group = { ...room, handle: crypto.randomUUID() }
    await act(async () => {
      joined(group)
    })
    await respond('Still reviewing', 'pending', 'contributor', true)
    const compose = element('textarea')
    assert.equal(compose.getAttribute('aria-keyshortcuts'), 'Meta+Enter')
    assert.match(el.textContent, /⌘Enter to send/)
    assert.equal(el.querySelectorAll('[data-build-point-live]').length, 2)
    const audience = () => document.getElementById(compose.getAttribute('aria-describedby').split(' ')[0])
    assert.match(audience().textContent, /Note · No agent runs/)
    await click('Reviewer')
    assert.match(audience().textContent, /Reviewer runs on the host/)
    assert.equal(audience().getAttribute('role'), 'status')
    const draft = 'A multiline request\nwith a second line.'
    await act(async () => {
      compose.focus()
      fireEvent.input(compose, { target: { value: draft } })
      fireEvent.keyDown(compose, { key: 'Enter', ctrlKey: true })
    })
    assert.equal(visits.at(-1).input.kind, 'read')
    assert.match(audience().textContent, /Reviewer runs on the host/)
    await click('Planner')
    assert.match(audience().textContent, /Reviewer, Planner run on the host/)

    // A held selection may freeze visible messages, never the send destination.
    const held = document.createRange()
    held.selectNodeContents(element('[role=log] article'))
    await act(async () => {
      selection.addRange(held)
      document.dispatchEvent(new Event('selectionchange'))
    })
    await respond('Roster changed', 'completed', 'contributor', true, [
      { id: 'replacement', name: 'Reviewer' }, members[1]
    ])
    assert.ok(button('Jump to latest'))
    assert.equal(audience().getAttribute('role'), 'alert')
    assert.match(audience().textContent, /Reviewer \(unavailable\), Planner/)
    assert.equal(button('Send').disabled, true)
    const readsOnly = visits.length
    await act(async () => {
      fireEvent.keyDown(compose, { key: 'Enter', metaKey: true })
      fireEvent.submit(element('form'))
    })
    assert.equal(visits.length, readsOnly)
    assert.equal(compose.value, draft)
    await click('Jump to latest')
    await click('Clear selection')
    assert.equal(compose.value, draft)
    assert.match(audience().textContent, /Note · No agent runs/)
    await respond('Review again', 'completed', 'contributor', true)
    await click('Reviewer')
    await act(async () => {
      fireEvent.keyDown(compose, { key: 'Enter', metaKey: true })
    })
    assert.equal(visits.at(-1).handle, group.handle)
    assert.equal(visits.at(-1).input.kind, 'post')
    assert.equal(visits.at(-1).input.text, draft)
    assert.deepEqual(visits.at(-1).input.targets, ['review'])
    const localControl = button('Open project')
    localControl.focus()
    await respond('Done', 'completed', 'contributor', true)
    assert.equal(document.activeElement, localControl)

    await click('Planner')
    await act(async () => fireEvent.input(compose, { target: { value: 'Ask both' } }))
    await click('Send')
    assert.deepEqual(visits.at(-1).input.targets, ['review', 'planning'])
    await respond('Both replied', 'completed', 'contributor', true)
    await click('Clear')
    await act(async () => fireEvent.input(compose, { target: { value: 'Room note' } }))
    await click('Send')
    assert.deepEqual(visits.at(-1).input.targets, [])
    const long = 'Review ' + 'R'.repeat(64)
    const twins = [{ id: 'one', name: long }, { id: 'two', name: long }]
    await respond('Two agents', 'completed', 'contributor', true, twins)
    await click('2 · ' + long)
    await respond('Reordered', 'completed', 'contributor', true, [...twins].reverse())
    assert.equal(audience().querySelector('bdi').title, '2 · ' + long)
    await act(async () => fireEvent.input(compose, { target: { value: 'Ask second' } }))
    await click('Send')
    assert.deepEqual(visits.at(-1).input.targets, ['two'])
    await respond('Renamed', 'completed', 'contributor', true, [{ id: 'two', name: 'Someone else' }])
    await act(async () => fireEvent.input(compose, { target: { value: 'Hold draft' } }))
    assert.equal(button('Send').disabled, true)
    assert.equal(audience().getAttribute('role'), 'alert')

    // A role-only update must immediately remove the composer, even without a page.
    await act(async () => visits.at(-1).resolve({
      status: 200,
      result: {
        viewer: { id: group.handle, name: owner, role: 'viewer', expiresAt, online: true },
        online: [owner],
        version: 'role-change'
      }
    }))
    assert.equal(element('form'), null)
    await click('Leave')
    assert.ok(closed.has(group.handle))

    const viewer = { ...room, handle: crypto.randomUUID() }
    await act(async () => {
      joined(viewer)
    })
    await respond('Viewer text', 'pending', 'viewer')
    assert.equal(element('textarea'), null)
    assert.match(el.textContent, /Read-only access/)
    assert.match(el.textContent, /LiveViewer text/)
    await respond('```html\n<a href="javascript:void(0)">Literal</a>\n```', 'completed', 'viewer')
    assert.equal(element('a'), null)
    assert.equal(element('form'), null)
    assert.deepEqual(writes, [code, updated, second])
    await click('Copy code')
    assert.equal(writes.at(-1), '<a href="javascript:void(0)">Literal</a>')
    assert.equal(reads, 0)
    assert.equal(nativeWrites, 5)
    assert.equal(webWrites, 0)
    // Browsers and separate guests have no dock bridge. Even a browser API
    // polyfill on window.api must not route those writes to a desktop.
    const bridge = window.buildPointDock
    window.buildPointDock = undefined
    await click('Copy code')
    assert.equal(nativeWrites, 5)
    assert.equal(webWrites, 1)
    assert.equal(writes.length, 5)
    denyCopy = true
    await click('Copy code')
    assert.equal(writes.length, 5)
    assert.equal(nativeWrites, 5)
    assert.equal(webWrites, 2)
    assert.equal(reads, 0)
    assert.match(el.textContent, /Code selected|Copy unavailable/)
    window.buildPointDock = bridge
    state.activeOrcaProfileId = 'another'
    await render()
    assert.ok(closed.has(viewer.handle))
    assert.equal(element('[data-build-point-dock]'), null)
  } finally {
    await act(async () => app.unmount())
  }
}

if (process.argv.length !== 3)
  throw new Error('Usage: node desktop/dock/verify-renderer.mjs STAGED_DIRECTORY')
const stage = resolve(process.argv[2])
const require = createRequire(join(stage, 'package.json'))
const { Window } = await import(pathToFileURL(require.resolve('happy-dom')))
const window = new Window({
  settings: {
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
    disableIframePageLoading: true,
    disableJavaScriptEvaluation: true
  }
})
for (const key of [
  'window',
  'localStorage',
  'navigator',
  'document',
  'HTMLElement',
  'Event',
  'Node',
  'ResizeObserver'
]) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
try {
  await verifyLegacyApproval(stage)
  verifyAgentDefaults(stage)
  verifyManagedTerminal(stage)
  await verifyShortcutNotice(stage)
  await verify(stage, window)
  console.log('Shared thread dock, live replies, local and remote workspace actions and permissions passed')
} finally {
  await window.happyDOM.close()
}
