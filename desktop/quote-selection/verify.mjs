// Exercise the staged command, chat policy and editor transaction with synthetic tabs.
// No provider, Electron, storage, or file IO on the named workspace.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { join, resolve } from 'node:path'
import { compileFunction } from 'node:vm'
import { prepareChatPicker } from '../chat-picker/overlay.mjs'
import { prepareCodeDraft } from '../code-draft/overlay.mjs'
import { prepareDraftNavigation } from '../prompt/overlay.mjs'
import { checkPromptStatus } from '../prompt/verify-status.mjs'
import { checkDraftMenu } from './verify-menu.mjs'
import { prepareQuoteSelection } from './overlay.mjs'

const renderer = 'src/renderer/src/'
const editor = renderer + 'components/editor/'
const chat = renderer + 'components/native-chat/'
const quotes = chat + 'selection-quotes/'
const shared = 'src/shared/'
const composer = shared + 'native-chat/input/composer/'
const drafts = renderer + 'store/native-chat/drafts/'

function sources(directory, staged) {
  const files = new Map()
  const read = (file) => files.get(file) ?? readFileSync(join(directory, file), 'utf8')
  const write = (file, text) => files.set(file, text)
  const edit = (file, changes) => {
    let text = read(file)
    for (const [before, after] of changes) {
      assert.equal(text.split(before).length, 2, 'Review ' + file + ' ' + before)
      text = text.replace(before, () => after)
    }
    write(file, text)
  }
  if (!staged) {
    for (const apply of [
      prepareCodeDraft,
      prepareDraftNavigation,
      prepareChatPicker,
      prepareQuoteSelection
    ]) {
      apply({ edit, read, write })
    }
  }
  return read
}

function compile(read) {
  const part = (file, start, stop) => {
    const text = read(file)
    const from = text.indexOf(start)
    const to = stop ? text.indexOf(stop, from) : text.length
    assert(from >= 0 && to > from, 'Review ' + file + ' ' + start)
    return text.slice(from, to)
  }
  // The real markdown, chip, quote and line-number parsers. Skip unrelated IO and UI imports.
  const bot = shared + 'bots/turns/bot-mention-context.ts'
  const dom = composer + 'dom/bot-mention.ts'
  const doc = drafts + 'native-chat-prompt-document-text.ts'
  const code = [
    read(shared + 'text/prompt-hidden-characters.ts'),
    read(composer + 'native-chat-markdown-lines.ts'),
    read(shared + 'native-chat/attachments/native-chat-image-reference.ts'),
    part(
      renderer + 'lib/clipboard/clipboard-line-endings.ts',
      'export function withoutRenderedCodeNewline'
    ),
    part(bot, 'const MENTION =', 'const escapeName'),
    part(bot, 'export function botMentionsAt', 'export function mentionedServerBots'),
    part(dom, 'export const BOT_MENTION_NODE', 'export function botMentionText'),
    part(dom, 'export function botMentionContent'),
    part(doc, 'export const IMAGE_REFERENCE_NODE', 'export const SIDE_CHAT_NODE'),
    part(doc, 'export function promptLeafString', 'export function restorePromptBotMentions'),
    part(doc, 'export function promptTextContent', 'export function promptParagraphLines'),
    part(
      drafts + 'native-chat-pasted-text-reference.ts',
      'export const NATIVE_CHAT_PASTED_TEXT_TOKEN'
    ),
    part(chat + 'pane/actions/reply-code-edit.ts', 'export function finishedReply'),
    part(
      chat + 'pane/actions/reply-code-action.ts',
      'export function destination',
      'function replyCode('
    ),
    part(composer + 'dom/prompt-text.ts', 'export function createPromptTextMapping'),
    part(chat + 'composer/editor/native-chat-prompt-document.ts', 'export function promptLeafText'),
    part(
      chat + 'queue/editing/use-native-chat-composer-edit-session.ts',
      'const notesBlocked =',
      '// The pane'
    ),
    part(
      chat + 'composer/editor/use-native-chat-composer-handle.ts',
      'const editReplyCode =',
      'const appendText ='
    ),
    read(shared + 'markdown/fenced-code.ts'),
    part(editor + 'contextual-copy/selection-copy.ts', 'type FormatCopiedSelectionArgs'),
    part(
      shared + 'native-chat/input/quotes/native-chat-quote-selection.ts',
      'export function formatNativeChatQuote',
      'export function appendNativeChatQuote'
    ),
    part(
      renderer + 'components/tab-bar/strip/open-chat-choices.ts',
      'export function openChatChoices'
    ),
    part(quotes + 'editor-quote-destination.ts', 'type Identity ='),
    part(quotes + 'draft-tabs.ts', 'export function localTabs'),
    part(quotes + 'editor-quote.ts', 'type Source ='),
    'function readPlainSelection(editor: any) { return ({',
    part(chat + 'composer/editor/native-chat-prompt-input-adapter.ts', '    selectedPlainText:', '    get selectionStart()'),
    '}).selectedPlainText() }',
    part(
      editor + 'monaco/monaco-editor-input-bindings.ts',
      'const addToChatAction =',
      'const onLargeTextPaste'
    )
  ]
    .join('\n')
    .replace(/^export /gm, '')
  const js =
    stripTypeScriptTypes(code) +
    '\nreturn { readPlainSelection, capturePromptSelection, hasPromptPeer, addToChatAction, notesBlocked, editReplyCode, registerEditorQuoteDestination, applyPromptTextChanges, promptTextContent, promptText, promptTextOffset, localPath }'
  return (imports) => compileFunction(js, Object.keys(imports))(...Object.values(imports))
}

function fixture(load, deps, options = {}) {
  const workspace = { id: 'work', path: '/local/repo', instanceId: 'one', hostId: 'local' }
  const worktreeId = workspace.id
  const relativePath = options.path ?? 'src/Example file.ts'
  const file = {
    worktreeId,
    relativePath,
    filePath: workspace.path + '/' + relativePath,
    id: 'dirty',
    isDirty: true,
    mode: 'edit'
  }
  const editorTab = { id: 'e', worktreeId, contentType: 'editor', entityId: file.id }
  const chatTab = {
    id: 'a',
    worktreeId,
    groupId: 'g',
    contentType: 'agent-session',
    entityId: 'session',
    label: 'Fix timing',
    agentSessionAgent: 'codex',
    createdAt: 1
  }
  const target = { worktreeId, tabId: 'a', groupId: 'g', sessionId: 'session', agent: 'codex' }
  const tabs = [
    editorTab,
    chatTab,
    { ...chatTab, id: 'b', entityId: 'other', label: 'Other' },
    { ...chatTab, id: 'c', entityId: 'away', executionHostId: 'ssh:elsewhere' }
  ]
  const scope = 'draft:session'
  const draft = {
    text: 'Review this   ',
    images: [{ id: 'saved' }],
    owner: { executionHostId: 'local', workspaceId: worktreeId }
  }
  const other = Object.freeze({ text: 'leave me alone' })
  const state = {
    activeOrcaProfileId: 'profile',
    activeView: 'terminal',
    activeModal: 'none',
    activeWorktreeId: worktreeId,
    active: editorTab,
    getActiveTab: () => state.active,
    openFiles: [file],
    unifiedTabsByWorktree: { work: tabs },
    groupsByWorktree: { work: [{ id: 'g', worktreeId, tabOrder: ['e', 'a', 'b', 'c'] }] },
    settings: Object.freeze({ nativeChatPermissionMode: 'default' }),
    version: 1,
    draft,
    edits: 0,
    activations: 0,
    focus: 0
  }
  const range = (start, end, column, body) => ({
    startLineNumber: start,
    startColumn: 1,
    endLineNumber: end,
    endColumn: column,
    body,
    isEmpty: () => false,
    equalsRange(other) {
      return this === other
    },
    getEndPosition() {
      return this
    }
  })
  const ranges = [range(3, 5, 1, '  const dirty = true\n  // new\n'), range(8, 8, 4, 'log')]
  state.ranges = ranges
  const model = {
    getVersionId: () => state.version,
    isDisposed: () => false,
    uri: { toString: () => file.filePath },
    getValueInRange: (selection) => selection.body
  }
  const editorInstance = {
    getSelections: () => [...state.ranges].reverse(),
    getModel: () => model,
    addAction: (action) => action,
    getScrolledVisiblePosition: () => null
  }
  const win = new EventTarget()
  const root = {
    isConnected: true,
    closest: () => null,
    dataset: { nativeChatWorking: 'false' },
    querySelector: () => state.approval
  }
  const element = {
    isConnected: true,
    dataset: { nativeChatComposerScope: scope },
    closest: (selector) => (selector === '[data-native-chat-root]' ? root : null)
  }
  const handle = {
    acceptsText: () => true,
    isComposing: () => false,
    focus: (opts) => {
      assert.deepEqual(opts, { caretAtEnd: true, glow: true })
      state.focus++
    },
    resend: () => assert.fail('A draft must never be submitted')
  }
  const sourceRoot = { ...root }
  const button = {}
  const sourceElement = {
    ...element,
    dataset: { nativeChatComposerScope: 'draft:other' },
    contains: (item) => item === button,
    closest: (selector) => (selector === '[data-native-chat-root]' ? sourceRoot : null)
  }
  const primary = (pane) => pane === sourceRoot
    ? { handle, element: sourceElement }
    : state.unmounted ? null : { handle, element }
  const statuses = new Map(tabs.slice(1).map(tab => [tab.entityId, {
    agent: tab.agentSessionAgent, workspaceId: worktreeId, sessionId: tab.entityId, status: 'idle'
  }]))
  const input = {
    value: draft.text,
    applyTextEdit(edit) {
      state.edits++
      state.edit = edit
      return deps ? api.applyPromptTextChanges(composerEditor, edit) : true
    }
  }
  const api = load({
    ...deps,
    useLatestHandler: (fn) => fn,
    structuredTransport: { acceptsImages: !options.textOnly },
    submission: { goalActive: options.goal, messageDelivery: !options.command },
    isEditing: options.editing,
    disabled: options.disabled,
    draftScopeKey: scope,
    window: win,
    setTimeout: (fn, delay) => {
      assert(delay > 0 && delay <= 5000)
      state.expire = fn
      return 1
    },
    clearTimeout: () => {
      state.expire = null
    },
    useAppStore: { getState: () => state },
    subscribeAppStoreKeys: (_, fn) => {
      state.changed = fn
      return () => {
        state.changed = null
      }
    },
    nativeChatPrimaryComposerDestinationIn: primary,
    nativeChatComposerDestinationIn: primary,
    observeNativeChatPrimaryComposerIn: (_, fn) => {
      state.onMount = fn
      return () => {
        state.onMount = null
      }
    },
    isWebClientLocation: () => state.web,
    workspaceIsProvenLocal: () => !state.remoteHost,
    resolveEditorOwnerRoute: () =>
      state.ambiguous
        ? { kind: 'ambiguous' }
        : {
            kind: 'resolved',
            route: { executionHostId: state.remoteHost ?? 'local' }
          },
    resolveEditorModelOwner: () => ({ hostId: state.modelHost ?? 'local' }),
    assertEditorFileOperationCurrent: () => {
      throw new Error('Owner changed')
    },
    resolveStructuredAgentSessionOwner: () => 'local',
    hostWorktreeTarget: (value) => value,
    selectWorkspaceByHostTarget: () => workspace,
    getEditorModelOwnerKey: () => '',
    toEditorModelUri: (name) => name,
    readStructuredChatTabName: (tab) => tab.label,
    formatAgentTypeLabel: (name) => name,
    structuredAgentSessionDraftScopeKey: (id) => 'draft:' + id,
    areNativeChatComposerDraftsLoaded: () => !state.loadingDrafts,
    currentDraftScope: (scope) => state.alias ?? scope,
    isNativeChatComposerEditorDisposed: (editor) => editor.disposed,
    getStructuredAgentSessionStatusFeed: () => ({
      getSnapshot: () => statuses,
      getSessionObservation: () => state.observation ?? 'live'
    }),
    readNativeChatComposerDraft: (key) => (key === scope ? state.draft : state.source ?? other),
    getStructuredAgentSessionLaunchLifecycle: () => state.lifecycle ?? null,
    getStructuredAgentSessionLaunchOwner: () => state.launchOwner,
    activateStructuredAgentSessionTab: (args) => {
      assert.deepEqual(args, {
        worktreeId,
        tabId: 'a',
        sessionId: 'session',
        target: { kind: 'local' }
      })
      state.activations++
      state.active = chatTab
      return true
    },
    editorInstance,
    worktreeId,
    editorDomNode: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    translate: (_, fallback) => fallback,
    toast: {
      info: (message) => {
        state.notice = message
      }
    },
    passiveMirror: options.passiveMirror,
    readOnlyRef: { current: options.readOnly },
    propsRef: { current: { relativePath, language: 'typescript' } },
    params: { fileIdRef: { current: file.id } },
    openAddToChatMenuAt: (menu) => {
      state.menu = menu
    },
    useCallback: (fn) => fn,
    attachmentScopeKey: scope,
    isComposing: () => false,
    textareaRef: { current: input }
  })
  let composerEditor
  if (deps) {
    const schema = new deps.Schema({
      nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} }
    })
    const doc = schema.nodeFromJSON(api.promptTextContent(draft.text))
    composerEditor = {
      schema,
      state: deps.EditorState.create({
        doc,
        selection: deps.TextSelection.create(doc, 8, 3),
        plugins: [deps.history()]
      }),
      view: {
        dispatch(tr) {
          composerEditor.state = composerEditor.state.apply(tr)
        }
      }
    }
  }
  handle.editReplyCode = api.editReplyCode
  handle.notesBlocked = api.notesBlocked
  const open = () => {
    api.addToChatAction.run()
    return state.menu?.editorQuote
  }
  const mount = (patch) =>
    api.registerEditorQuoteDestination({ root, ...target, state: 'ready', ...patch })
  return {
    api,
    state,
    open,
    mount,
    win,
    workspace,
    file,
    ranges,
    element,
    draft,
    input,
    composerEditor,
    tabs,
    chatTab,
    sourceRoot,
    button,
    statuses
  }
}

async function verifyPromptHandoff(make, deps) {
  function source(text = '  keep spaces\nand a newline\n') {
    const f = make()
    const { state, tabs, api, button, sourceRoot } = f
    state.active = tabs[2]
    tabs[2].agentSessionAgent = 'claude'
    f.statuses.get('other').agent = 'claude'
    state.source = Object.freeze({text: 'before' + text + 'after'})
    const input = {
      selectionStart: 6, selectionEnd: 6 + text.length, value: state.source.text,
      selectedPlainText: () => text
    }
    api.registerEditorQuoteDestination({
      root: sourceRoot, worktreeId:'work', groupId:'g', tabId:'b',
      sessionId:'other', agent:'claude', state:'ready'
    })
    const read = () => api.capturePromptSelection('draft:other', input, button)
    return { ...f, sourceInput:input, read }
  }
  const repeated = source()
  const sameName = { ...repeated.chatTab, id: 'd', entityId: 'copy' }
  repeated.tabs.push(sameName)
  const order = repeated.state.groupsByWorktree.work[0].tabOrder
  order.push('d')
  repeated.statuses.set('copy', { ...repeated.statuses.get('session'), sessionId: 'copy' })
  const twins = repeated.read()
  assert.deepEqual(twins.map(item => item.chatNumber),[1,3])
  order.splice(1, 4, 'd', 'b', 'a', 'c')
  assert.equal(await twins[0].add(), false)
  assert.equal(repeated.state.activations, 0)
  const good = source()
  assert(good.api.hasPromptPeer('draft:other'))
  const offered = good.read()
  assert.equal(offered[0].chatNumber, undefined)
  assert.deepEqual(offered.map(item => [item.title, item.provider]), [['Fix timing', 'codex']])
  assert.equal(good.state.activations, 0)
  const pending = offered[0].add()
  good.mount()
  assert.equal(await pending, true)
  assert.equal(await offered[0].add(), false)
  assert.equal(good.state.edits, 1)
  assert.deepEqual(good.state.edit.changes, [
    {from:14, to:14, text:'\n\n  keep spaces\nand a newline\n'}
  ])
  assert.equal(good.state.source.text, 'before  keep spaces\nand a newline\nafter')
  assert.deepEqual(good.state.draft.images, [{ id: 'saved' }])
  assert.equal(good.state.focus, 1)
  assert.equal(good.state.activations, 1)
  assert.equal(good.state.changed, null)
  if (deps) {
    const {api, composerEditor} = good
    assert.equal(api.promptText(composerEditor.state.doc), 'Review this   \n\n  keep spaces\nand a newline\n')
    assert(deps.undo(composerEditor.state, composerEditor.view.dispatch))
    assert.equal(api.promptText(composerEditor.state.doc), 'Review this   ')
    assert.equal(composerEditor.state.selection.anchor,8)
    assert.equal(composerEditor.state.selection.head,3)
  }

  const doc = {
    nodesBetween: (_, __, callback) => callback({isLeaf:true,isText:false}),
    textBetween: () => assert.fail('Must not expand a chip')
  }
  assert.equal(good.api.readPlainSelection({isEditable:true,state:{doc,selection:{from:2,to:5}}}),null)
  const held = source()
  held.statuses.get('session').status = 'working'
  assert.deepEqual(held.read(), [])
  held.statuses.get('session').status = 'idle'
  held.sourceInput.selectedPlainText = () => null
  assert.equal(held.read(), null)
  for (const text of ['@file','/clear','!',' $','[Image #1]','[Bot: test](bot:one)','x\ry','x\u2028y','x\u202ey','\ud800',' '.repeat(3)]) {
    assert.equal(source(text).read(), null)
  }
  for (const change of [
    f => { f.state.observation = 'unverifiable' },
    f => { f.state.alias = 'draft:elsewhere' },
    f => { f.statuses.get('session').keepRunningOnClose = true },
    f => { f.statuses.get('session').launchDirectory = '/other' },
    f => { f.statuses.get('session').status = 'working' },
    f => { f.statuses.get('other').pendingPromptIds = ['question'] },
    f => { f.statuses.get('session').workspaceId = 'unrelated' },
    f => { f.statuses.get('session').botLatestRequest = null },
    f => { f.sourceInput.selectionEnd-- },
    f => { f.sourceInput.value = 'newer text' },
    f => { f.sourceInput.disabled = true },
    f => { f.state.active = f.chatTab },
    f => { f.state.source = {text:'changed'} },
    f => { f.state.draft = {text:'changed'} },
    f => { f.state.activeOrcaProfileId = 'different' },
    f => { f.chatTab.executionHostId = 'ssh:remote' },
    f => { f.tabs.push({...f.tabs[2], id:'alias'}) },
    f => { f.state.approval = true }
  ]) {
    const f = source()
    const [choice] = f.read()
    change(f)
    assert.equal(await choice.add(),false)
    assert.equal(f.state.activations,0)
    assert.equal(f.state.edits,0)
  }
  for (const change of [
    f => { f.statuses.get('session').status = 'attention' },
    f => { f.state.source = {text:'draft changed elsewhere'} },
    f => { f.state.draft = {text:'late update'} },
    f => { f.win.dispatchEvent(new Event('beforeinput')) }
  ]) {
    const f = source()
    const transfer = f.read()[0].add()
    change(f)
    f.mount()
    assert.equal(await transfer,false)
    assert.equal(f.state.edits,0)
  }
}

export async function verifyQuoteSelection(directory, { staged = true } = {}) {
  const project = realpathSync(directory)
  const read = sources(project, staged)
  const require = createRequire(join(project, 'package.json'))
  const deps = Object.assign(
    {},
    ...['state', 'model', 'history'].map((name) => require('@tiptap/pm/' + name))
  )
  const load = compile(read)
  const make = (options) => fixture(load, deps, options)
  await checkDraftMenu({ read, require, quotes })
  await checkPromptStatus({ read, require, chat, quotes })
  await verifyPromptHandoff(make, deps)
  const { open, mount, state, draft, api, composerEditor, file } = make()
  const menu = open()
  assert.equal(menu.preview, 'src/Example file.ts:3-4, 8')
  assert.equal(menu.safe, true)
  assert.deepEqual(
    menu.choices.map((item) => item.title),
    ['Fix timing', 'Other']
  )
  const expected = [
    '> src/Example file.ts:3-4',
    '> ```ts',
    '>   const dirty = true',
    '>   // new',
    '> ```',
    '>',
    '> src/Example file.ts:8',
    '> ```ts',
    '> log',
    '> ```',
    '',
    ''
  ].join('\n')
  assert.equal(state.menu.quote, expected)
  const result = menu.choices[0].add()
  const loading = mount({ state: 'loading' })
  await Promise.resolve()
  assert.equal(state.edits, 0)
  loading()
  state.unmounted = true
  const release = mount()
  await Promise.resolve()
  state.unmounted = false
  state.onMount()
  assert.equal(await result, true)
  assert.equal(await menu.choices[0].add(), false)
  assert.equal(state.edits, 1)
  assert.equal(state.focus, 1)
  assert.equal(state.activations, 1)
  assert.equal(state.changed, null)
  assert.equal(state.expire, null)
  assert.equal(state.onMount, null)
  assert.equal(file.isDirty, true)
  assert.equal(state.settings.nativeChatPermissionMode, 'default')
  assert.deepEqual(draft.images, [{ id: 'saved' }])
  const text = draft.text + '\n\n' + expected
  assert.equal(api.promptText(composerEditor.state.doc), text)
  assert.equal(
    api.promptTextOffset(composerEditor.state.doc, composerEditor.state.selection.head),
    text.length
  )
  assert(deps.undo(composerEditor.state, composerEditor.view.dispatch))
  assert.equal(api.promptText(composerEditor.state.doc), draft.text)
  assert.equal(composerEditor.state.selection.anchor, 8)
  assert.equal(composerEditor.state.selection.head, 3)
  assert(deps.redo(composerEditor.state, composerEditor.view.dispatch))
  assert.equal(api.promptText(composerEditor.state.doc), text)
  release()
  const mounted = make()
  mounted.mount()
  assert(await mounted.open().choices[0].add())
  assert.equal(mounted.state.edits, 1)
  const delayed = make()
  const expired = delayed.open().choices[0].add()
  delayed.state.expire()
  delayed.mount()
  assert.equal(await expired, false)
  assert.equal(delayed.state.edits, 0)
  // Only a plain quote can pass a chat's image gate. Keep notes, goals,
  // commands and temporary message editors behind their original checks.
  const textOnly = make({ textOnly: true })
  assert.equal(textOnly.api.notesBlocked(), 'images')
  assert.equal(textOnly.api.notesBlocked('text'), null)
  textOnly.mount()
  assert(await textOnly.open().choices[0].add())
  assert.equal(textOnly.state.edits, 1)
  for (const [flag, reason] of [
    ['disabled', 'unavailable'],
    ['editing', 'editing'],
    ['goal', 'goal'],
    ['command', 'command']
  ]) {
    const blocked = make({ textOnly: true, [flag]: true })
    assert.equal(blocked.api.notesBlocked('text'), reason)
    blocked.mount()
    assert.equal(await blocked.open().choices[0].add(), false)
    assert.equal(blocked.state.edits, 0)
  }

  for (const path of [
    '.env',
    '../x',
    '/etc/passwd',
    'a//b',
    '.git/config',
    'a\nb',
    'a\u202eb',
    'directory/../file',
    'id_rsa',
    'key.pem'
  ]) {
    assert(!api.localPath('/p', '/p/' + path, path))
  }
  assert(api.localPath('C:\\Repo', 'C:\\Repo\\src\\file.ts', 'src/file.ts'))
  // Preserve the original remote/web menu, but never substitute it when a
  // desktop selection fails local validation or the host stamps disagree.
  for (const remoteHost of ['ssh:away', 'runtime:away', null]) {
    const f = make({ readOnly: true })
    Object.assign(f.state, {
      remoteHost,
      modelHost: remoteHost,
      activeWorkspaceExecutionHostId: remoteHost,
      web: !remoteHost
    })
    assert.equal(f.open(), undefined)
    assert.equal(f.state.menu.quote, expected)
    assert.equal(f.state.notice, undefined)
  }
  for (const options of [
    { path: '.env' },
    { path: '../outside.ts' },
    { passiveMirror: true },
    { readOnly: true }
  ]) {
    const f = make(options)
    f.open()
    assert.equal(f.state.menu, undefined)
    assert.match(f.state.notice, /Cannot quote/)
  }
  for (const change of [
    (f) => {
      f.state.openFiles.push({ ...f.file })
    },
    (f) => {
      f.state.remoteHost = 'runtime:elsewhere'
    },
    (f) => {
      f.state.remoteHost = 'runtime:other'
      f.state.ambiguous = true
    },
    (f) => {
      f.file.operationProvenance = {}
    },
    (f) => {
      f.state.activeWorkspaceExecutionHostId = 'ssh:away'
    },
    (f) => {
      f.file.externalSshTargetId = 'away'
    },
    (f) => {
      f.file.filePath = '/elsewhere'
    },
    (f) => {
      f.file.readOnly = true
    },
    (f) => {
      f.workspace.botOwner = {}
    },
    (f) => {
      f.file.externalMutation = 'changed'
    }
  ]) {
    const f = make()
    change(f)
    assert.equal(f.open(), undefined)
    assert.equal(f.state.menu, undefined)
    assert.match(f.state.notice, /Cannot quote/)
    assert.equal(f.state.activations, 0)
  }
  for (const raw of [
    '@file',
    '/clear',
    '!login',
    '$skill',
    'a\u202eb',
    'a\u2028b',
    'x\ry',
    '[Image](orca-image:x)',
    '[Bot: test](bot:one)',
    'X'.repeat(32769)
  ]) {
    const f = make()
    f.ranges[0].body = raw
    const selection = f.open()
    assert(!selection.safe)
    assert.equal(await selection.choices[0].add(), false)
    assert.equal(f.state.activations, 0)
  }
  for (const change of [
    (f) => {
      f.state.activeOrcaProfileId = 'elsewhere'
    },
    (f) => {
      f.state.launchOwner = 'ssh:elsewhere'
    },
    (f) => {
      f.state.loadingDrafts = true
    },
    (f) => {
      f.state.version++
    },
    (f) => {
      f.state.ranges = f.ranges.slice(1)
    },
    ...['pending', 'failed', 'visibility-unknown', 'cancelled'].map((lifecycle) => (f) => {
      f.state.lifecycle = lifecycle
    }),
    (f) => {
      f.chatTab.label = 'renamed'
    },
    (f) => {
      f.chatTab.agentSessionAgent = 'claude'
    },
    (f) => {
      f.state.draft = { ...f.draft, text: 'new' }
    },
    (f) => {
      f.draft.skillOrigin = 'slash'
    },
    (f) => {
      f.draft.targetSelection = { agent: 'claude' }
    },
    (f) => {
      f.draft.owner.executionHostId = 'ssh:away'
    },
    (f) => {
      f.tabs.push({ ...f.chatTab, id: 'clone' })
    },
    (f) => {
      f.workspace.instanceId = 'replacement'
    }
  ]) {
    const f = make()
    const pick = f.open().choices[0]
    change(f)
    assert.equal(await pick.add(), false)
    assert.equal(f.state.activations, 0)
  }
  for (const change of [
    (f) => {
      f.state.active = f.tabs[2]
      f.state.changed()
      f.state.active = f.chatTab
    },
    (f) => {
      f.win.dispatchEvent(new Event('beforeinput'))
    },
    (f) => {
      f.state.version++
    },
    (f) => {
      f.input.value = 'typed independently'
    },
    (f) => {
      f.state.approval = true
    },
    (f) => {
      f.element.dataset.nativeChatComposerScope = 'other'
    },
    (f) => ({ sessionId: 'other' }),
    (f) => ({ state: 'blocked' }),
    (f) => ({ agent: 'claude' }),
    (f) => ({ worktreeId: 'other' }),
    (f) => ({ groupId: 'other' })
  ]) {
    const f = make()
    const pending = f.open().choices[0].add()
    f.mount(change(f))
    assert.equal(await pending, false)
    assert.equal(f.state.edits, 0)
    assert.equal(f.state.changed, null)
  }

  const ui = read(quotes + 'EditorQuoteTargets.tsx')
  assert.match(ui, /aria-label=/)
  assert.match(ui, /readPointMenu\(\) === menu/)
  assert.match(read(quotes + 'AddToChatMenu.tsx'), /<AddToChatTargets \{\.\.\.menu\} terminalsOnly/)
  assert.match(
    read(editor + 'review-note-delivery/ReviewNotesSendMenuContent.tsx'),
    /target.messageTarget.kind === 'terminal'/
  )
  for (const file of [
    'EditorQuoteTargets.tsx',
    'draft-tabs.ts',
    'editor-quote-destination.ts',
    'editor-quote.ts',
    'PromptDraftMenu.tsx',
    'use-prompt-selection.ts'
  ]) {
    assert.doesNotMatch(
      read(quotes + file),
      /sendMessageToAgent|submitPrompt|updateNativeChatComposerDraft|createSession|clipboard|writeFile|updateSettings|dispatchRuntime|callRuntimeRpc/
    )
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [directory, mode] = process.argv.slice(2)
  if (directory && mode === '--draft-only') {
    const load = compile(sources(resolve(directory), false))
    await verifyPromptHandoff(() => fixture(load, null), null)
    console.log('Draft safety and exact append ranges verified without renderer dependencies')
  } else if (!directory || (mode && mode !== '--staged')) {
    throw new Error(
      'Usage: node desktop/quote-selection/verify.mjs PINNED_SOURCE_OR_STAGE [--staged | --draft-only]'
    )
  } else {
    await verifyQuoteSelection(directory, { staged: mode === '--staged' })
    console.log('Editor selection, local handoff, cancellation, draft undo and safety verified')
  }
}
