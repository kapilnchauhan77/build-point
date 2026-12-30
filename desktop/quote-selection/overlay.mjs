import { readFileSync } from 'node:fs'

const renderer = 'src/renderer/src/'
const editor = renderer + 'components/editor/'
const chat = renderer + 'components/native-chat/'
const quotes = chat + 'selection-quotes/'

// Runs after the code draft and open chat overlays. Keep the single Monaco command,
// its keyboard entry and the existing behavior on every other selection surface.
export function prepareQuoteSelection({ edit, read, write }) {
  if (
    !read(renderer + 'components/tab-bar/strip/open-chat-choices.ts').includes(
      'export function openChatChoices('
    )
  ) {
    throw new Error('Review open chat selection before wiring editor quotes')
  }
  for (const name of ['draft-tabs.ts', 'editor-quote.ts', 'editor-quote-destination.ts', 'EditorQuoteTargets.tsx', 'PromptDraftMenu.tsx', 'use-prompt-selection.ts']) {
    write(quotes + name, readFileSync(new URL(name, import.meta.url), 'utf8'))
  }
  edit(editor + 'monaco/use-monaco-editor-mount.ts', [
    [
      '        propsRef,\n        readOnlyRef,',
      '        propsRef,\n        fileIdRef,\n        readOnlyRef,'
    ]
  ])
  edit(editor + 'monaco/monaco-editor-input-bindings.ts', [
    [
      'import { openAddToChatMenuAt }',
      `import { captureEditorQuote } from '../../native-chat/selection-quotes/editor-quote'
import { openAddToChatMenuAt }`
    ],
    [
      '  propsRef: MonacoEditorPropsRef',
      '  propsRef: MonacoEditorPropsRef\n  fileIdRef: MutableRefObject<string>'
    ],
    [
      '      openAddToChatMenuAt({\n        worktreeId,\n        quote: formatNativeChatQuote(reference),',
      `      const quote = formatNativeChatQuote(reference)
      const editorQuote = captureEditorQuote({
        worktreeId,
        fileId: params.fileIdRef.current,
        relativePath: propsRef.current.relativePath,
        model,
        editorInstance,
        readOnly: passiveMirror || readOnlyRef.current,
        selections,
        reference,
        quote
      })
      if (editorQuote === null) {
        toast.info(translate('build-point.quote.unsafeSource',
          'Cannot quote this selection. Choose an editable, non-sensitive file in the active workspace.'))
        return
      }
      openAddToChatMenuAt({
        worktreeId,
        quote,
        editorQuote,`
    ]
  ])
  edit(quotes + 'add-to-chat-point-menu.ts', [
    [
      'import type { LaunchSource }',
      "import type { EditorQuote } from './editor-quote'\nimport type { LaunchSource }"
    ],
    ['{ x: number; y: number }', '{ x: number; y: number; editorQuote?: EditorQuote }']
  ])
  edit(quotes + 'AddToChatMenu.tsx', [
    [
      'import { setPointMenu,',
      "import { EditorQuoteTargets } from './EditorQuoteTargets'\nimport { setPointMenu,"
    ],
    [
      '{ worktreeId, quote, launchSource }: AddToChatSource',
      `{
  worktreeId, quote, launchSource, terminalsOnly
}: AddToChatSource & { terminalsOnly?: boolean }`
    ],
    [
      '        mode="add-to-chat"',
      '        mode="add-to-chat"\n        terminalsOnly={terminalsOnly}'
    ],
    [
      '        <AddToChatTargets {...menu} />',
      `        {menu.editorQuote ? (
          <EditorQuoteTargets menu={menu} source={menu.editorQuote}>
            <AddToChatTargets {...menu} terminalsOnly />
          </EditorQuoteTargets>
        ) : (
          <AddToChatTargets {...menu} />
        )}`
    ]
  ])
  edit(editor + 'review-note-delivery/ReviewNotesSendMenuContent.tsx', [
    ["  mode = 'send'\n", "  terminalsOnly,\n  mode = 'send'\n"],
    [
      "  mode?: 'send' | 'add-to-chat'",
      "  mode?: 'send' | 'add-to-chat'\n  terminalsOnly?: boolean"
    ],
    [
      '      <WorkspaceSendTargets\n        workspaceId={worktreeId}',
      '      <WorkspaceSendTargets\n        terminalsOnly={terminalsOnly}\n        workspaceId={worktreeId}'
    ],
    [
      '  now,\n  onSend\n}: {',
      '  now,\n  terminalsOnly,\n  onSend\n}: {\n  terminalsOnly?: boolean'
    ],
    [
      '  return useNotesSendTargets(workspaceId).map(({ target, agent }) => {',
      `  const targets = useNotesSendTargets(workspaceId)
  const shown = terminalsOnly
    ? targets.filter(({ target }) => target.messageTarget.kind === 'terminal')
    : targets
  return shown.map(({ target, agent }) => {`
    ]
  ])

  // Share the same idle, approval-free session gate and primary composer used by
  // Add code to draft. An editor quote can also be the first text in a new draft.
  edit(chat + 'NativeChatStructuredSession.tsx', [
    [
      "import { useContext } from 'react'",
      `import { useContext, useLayoutEffect } from 'react'
import { registerEditorQuoteDestination } from './selection-quotes/editor-quote-destination'`
    ],
    ['  const canDraftCode =\n', '  const canEditDraft =\n'],
    [
      "    viewState.kind === 'ready' &&\n    controller.status === 'ready' &&",
      `    (viewState.kind === 'ready' || viewState.kind === 'empty') &&
    controller.status === 'ready' &&`
    ],
    [
      '  const surface = useNativeChatSurface({',
      `  const canDraftCode = canEditDraft && viewState.kind === 'ready'
  const surface = useNativeChatSurface({`
    ],
    [
      '  useVisibleChatHostAgents(props.target, props.isVisible, props.sessionId)',
      `  useLayoutEffect(() => {
    if (
      !props.isVisible ||
      !props.isFocusedGroup ||
      props.target.kind !== 'local' ||
      isWebClientLocation()
    ) {
      return
    }
    const open = provisionalLaunch.lifecycle === null || provisionalLaunch.lifecycle === 'published'
    const ready =
      canEditDraft &&
      open &&
      !chatBot &&
      !turnBot &&
      !controller.contextClear.clearing &&
      !controller.pending.length &&
      (!staged || staged.agent === activeAgent)
    // Retained messages can already be visible while this pane is reopening.
    const reading = controller.status === 'idle' || controller.status === 'loading'
    return registerEditorQuoteDestination({
      root: surface.rootRef.current,
      tabId: props.tabId,
      groupId: props.groupId,
      worktreeId: ownerWorktreeId,
      sessionId: props.sessionId,
      agent: activeAgent,
      state: ready ? 'ready' : reading ? 'loading' : 'blocked'
    })
  })
  useVisibleChatHostAgents(props.target, props.isVisible, props.sessionId)`
    ]
  ])
  // A plain editor quote needs no image support. Keep the goal, command,
  // editing and disabled guards even for a provider that rejects image notes.
  edit(chat + 'queue/editing/use-native-chat-composer-edit-session.ts', [
    [
      "    (): 'unavailable' | 'images' | 'editing' | 'goal' | 'command' | null => {",
      "    (content?: 'text'): 'unavailable' | 'images' | 'editing' | 'goal' | 'command' | null => {"
    ],
    [
      '      if (structuredTransport?.acceptsImages === false) {',
      "      if (content !== 'text' && structuredTransport?.acceptsImages === false) {"
    ]
  ])
  edit(chat + 'pane/actions/reply-code-action.ts', [
    [
      'function destination(root: HTMLElement, scopeKey: string)',
      "export function destination(root: HTMLElement, scopeKey: string, content?: 'text')"
    ],
    ['handle.notesBlocked?.() !== null', 'handle.notesBlocked?.(content) !== null']
  ])
  edit(chat + 'pane/actions/reply-code-edit.ts', [
    [
      '  language: string\n): MarkdownTextEdit',
      "  language: string,\n  quote: boolean | 'copy' = false\n): MarkdownTextEdit"
    ],
    [
      '  const code = withoutRenderedCodeNewline(toLfPastedText(rendered))',
      "  const code = quote === 'copy' ? rendered : withoutRenderedCodeNewline(toLfPastedText(rendered))"
    ],
    [
      '    !code.trim() ||',
      `    !code.trim() ||
    (quote === 'copy' && (draft.length + code.length + 2 > 64 * 1024 || !code.isWellFormed() || /[\\r\\u2028\\u2029]|^\\s*[/!$]/u.test(code))) ||
    (quote === true && code.split('\\n').some((line) => line && !line.startsWith('>'))) ||`
    ],
    [
      "  const text = gap + fence + tag + '\\n' + code + '\\n' + fence + '\\n'",
      '  const text = quote === \'copy\' ? gap + code : quote ? `${gap}${code}\\n` : `${gap}${fence}${tag}\\n${code}\\n${fence}\\n`'
    ]
  ])
  edit(renderer + 'store/native-chat/mounted-composers/native-chat-composer-handle.ts', [
    [
      "  notesBlocked?: () => 'unavailable'",
      "  notesBlocked?: (content?: 'text') => 'unavailable'"
    ],
    ["    mode: 'check' | 'append'", "    mode: 'check' | 'append' | 'quote' | 'copy'"]
  ])
  edit(chat + 'composer/editor/use-native-chat-composer-handle.ts', [
    [
      '      const edit = replyCodeEdit(draft.text, rendered, language)',
      "      const edit = replyCodeEdit(draft.text, rendered, language, mode === 'copy' ? 'copy' : mode === 'quote')"
    ],
    [
      "(mode === 'append' && input.applyTextEdit(edit))",
      "((mode === 'append' || mode === 'quote' || mode === 'copy') && input.applyTextEdit(edit))"
    ]
  ])
  edit(chat + 'composer/editor/native-chat-composer-input.ts', [
    ['  positionFileDrop?:', '  selectedPlainText?: () => string | null\n  positionFileDrop?:']
  ])
  edit(chat + 'composer/editor/native-chat-prompt-input-adapter.ts', [
    [
      '    get selectionStart() {',
      `    selectedPlainText: () => {
      if (isNativeChatComposerEditorDisposed(editor) || !editor.isEditable) {
        return null
      }
      const {
        doc,
        selection: { from, to }
      } = editor.state
      if (from >= to || to - from > 33 * 1024) {
        return null
      }
      // Never expand chips, file references, skills or staged pastes into a different chat.
      let plain = true
      doc.nodesBetween(from, to, (node) => {
        if (node.isLeaf && !node.isText) {
          plain = false
        }
      })
      return plain ? doc.textBetween(from, to, '\\n') : null
    },
    get selectionStart() {`
    ]
  ])
  const field = chat + 'composer/editor/NativeChatComposerField.tsx'
  const params = read(field).match(
    /export function NativeChatComposerField\(\{\n((?:  [^\n]+\n)+)\}: NativeChatComposerFieldProps\): React.JSX.Element \{/
  )
  if (!params || params[1].split('  onTextareaSelect,\n').length !== 2) {
    throw new Error('Review composer props before wiring prompt selection')
  }
  const names = params[1].replace('  workspaceFooter,\n', '').replace('  onTextareaSelect,\n', '').replace(/^  /gm, '    ')
  edit(field, [
    [
      'import type { NativeChatComposerFieldProps }',
      "import { promptFooter } from '../controls/PromptStatus'\nimport { usePromptSelection } from '../../selection-quotes/use-prompt-selection'\nimport type { NativeChatComposerFieldProps }"
    ],
    [
      params[0],
      'export function NativeChatComposerField(props: NativeChatComposerFieldProps): React.JSX.Element {\n  const {\n' +
        names + '  } = props'
    ],
    [
      '  const editorSelect = useLatestHandler(onTextareaSelect)',
      '  const { editorSelect, readSelection, selectionWords } = usePromptSelection(props)'
    ],
    [
      '          {workspaceFooter}',
      '          {promptFooter(props, selectionWords)}'
    ],
    [
      '                <NativeChatComposerActions\n',
      '                <NativeChatComposerActions\n                  readSelection={readSelection}\n'
    ]
  ])
  edit(chat + 'composer/controls/NativeChatComposerActions.tsx', [
    [
      'import { NativeChatAttachButton }',
      "import { PromptDraftMenu, type ReadPromptSelection } from '../../selection-quotes/PromptDraftMenu'\nimport { NativeChatAttachButton }"
    ],
    ['  attachDisabled: boolean', '  readSelection?: ReadPromptSelection\n  attachDisabled: boolean'],
    ['  editSession,\n  attachDisabled,', '  editSession,\n  readSelection,\n  attachDisabled,'],
    [
      "    { id: 'attach', priority: 6, content: attach },",
      `    { id: 'attach', priority: 6, content: attach },
    ...(readSelection
      ? [{ id: 'copy-selection', content: <PromptDraftMenu read={readSelection} /> }]
      : []),`
    ]
  ])
}
