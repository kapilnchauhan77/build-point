import { readFileSync } from "node:fs";
import { join } from "node:path";

const renderer = "src/renderer/src/";
const chat = renderer + "components/native-chat/";
const menu = chat + "pane/actions/";
const handle = renderer + "store/native-chat/mounted-composers/native-chat-composer-handle.ts";

// The chat's menu owns this opt-in. Approval cards share the code renderer and its Copy button.
export function prepareCodeDraft({ edit, write, read }) {
  const code = read(chat + "markdown/code/NativeChatCodeBlock.tsx");
  if (!code.includes("data-native-chat-code-content") || !code.includes("data-native-chat-code-block")) {
    throw new Error("Review native chat source boundaries");
  }
  for (const name of ["reply-code-edit.ts", "reply-code-action.ts"]) {
    write(menu + name, readFileSync(join(import.meta.dirname, name), "utf8"));
  }

  edit(chat + "NativeChatStructuredSession.tsx", [
    ["import { useContext } from 'react'", `import { useContext } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'`],
    ["  const surface = useNativeChatSurface({", `  const canDraftCode =
    props.isVisible &&
    props.isFocusedGroup &&
    !isWebClientLocation() &&
    viewState.kind === 'ready' &&
    controller.status === 'ready' &&
    controller.readable &&
    !controller.sendOut &&
    !controller.isWorking &&
    controller.turnId === null &&
    !controller.awaitingPromptAuthority &&
    controller.prompts.length === 0 &&
    prompt === null &&
    composerShown &&
    install.unavailableHint === undefined &&
    !install.sendBlockedReason &&
    !hostHeld
  const surface = useNativeChatSurface({`],
    ["    ...paneCommands\n  })", `    ...paneCommands,
    menu: {
      ...paneCommands.menu,
      replyCodeContext: canDraftCode
        ? {
            scopeKey: structuredAgentSessionDraftScopeKey(props.sessionId),
            owner: JSON.stringify([
              props.tabId,
              props.groupId,
              props.target,
              ownerWorktreeId,
              controller.epoch,
              transcriptResetCount,
              activeAgent
            ]),
            items: controller.journalItems
          }
        : undefined
    }
  })`]
  ]);

  edit(chat + "messages/rows/NativeChatAssistantMessageRow.tsx", [
    ["          rowKey={message.id}", `          rowKey={message.id}
          replyCodeTurn={
            showControls && endsResponse && message.role === 'assistant' &&
            message.state !== 'running' && !message.shortened && !message.command
              ? message.turnItemId
              : undefined
          }`]
  ]);
  edit(chat + "markdown/NativeChatPacedMarkdown.tsx", [
    ["  savedRevision,\n  ...props", "  savedRevision,\n  replyCodeTurn,\n  ...props"],
    ["  savedRevision?: number", "  savedRevision?: number\n  replyCodeTurn?: string"],
    ["      content={paced.text}", `      content={paced.text}
      data-reply-code-turn={
        !streaming && !paced.revealing && paced.text === content ? replyCodeTurn : undefined
      }`]
  ]);

  edit(handle, [
    ["  /** Routes pane-level paste events", `  /** Check or append a literal code block to this mounted draft only. */
  editReplyCode?: (
    scopeKey: string,
    rendered: string,
    language: string,
    mode: 'check' | 'append'
  ) => boolean
  /** Routes pane-level paste events`]
  ]);
  edit(chat + "composer/editor/use-native-chat-composer-handle.ts", [
    ["import { useNativeChatComposerPaste }", `import { readNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { areNativeChatComposerDraftsLoaded } from '@/store/native-chat/drafts/native-chat-composer-draft-listing'
import { replyCodeEdit } from '../../pane/actions/reply-code-edit'
import { useNativeChatComposerPaste }`],
    ["  const appendText = useCallback(", `  const editReplyCode = useCallback<NonNullable<NativeChatComposerHandle['editReplyCode']>>(
    (scopeKey, rendered, language, mode) => {
      const input = textareaRef.current
      if (
        scopeKey !== attachmentScopeKey ||
        !input?.applyTextEdit ||
        input.disabled ||
        isComposing() ||
        !areNativeChatComposerDraftsLoaded()
      ) {
        return false
      }
      const draft = readNativeChatComposerDraft(scopeKey)
      if (draft.text !== input.value || draft.skillOrigin) {
        return false
      }
      const edit = replyCodeEdit(draft.text, rendered, language)
      return edit !== null && (mode === 'check' || (mode === 'append' && input.applyTextEdit(edit)))
    },
    [attachmentScopeKey, isComposing, textareaRef]
  )

  const appendText = useCallback(`],
    ["      acceptsText,\n      appendText,\n      handlePasteEvent,\n      pasteFromClipboard,\n      attachGeneratedImage,\n      contains\n    }),",
      "      acceptsText,\n      appendText,\n      editReplyCode,\n      handlePasteEvent,\n      pasteFromClipboard,\n      attachGeneratedImage,\n      contains\n    }),"],
    ["      appendText,\n      handlePasteEvent,", "      appendText,\n      editReplyCode,\n      handlePasteEvent,"]
  ]);

  edit(menu + "use-native-chat-context-menu.tsx", [
    ["import { flushSync } from 'react-dom'", `import { flushSync } from 'react-dom'
import { useLatestHandler } from '@/lib/use-latest-handler'
import {
  addReplyCode,
  captureReplyCode,
  type ReplyCodeAction,
  type ReplyCodeContext
} from './reply-code-action'`],
    ["  target: NativeChatContextMenuTarget\n", "  target: NativeChatContextMenuTarget\n  replyCode?: ReplyCodeAction\n"],
    ["  enabled?: boolean\n", "  enabled?: boolean\n  replyCodeContext?: ReplyCodeContext\n"],
    ["  enabled = true,\n", "  enabled = true,\n  replyCodeContext,\n"],
    ["  const { image, target } = state", `  const { image, target, replyCode } = state
  const appendReply = useLatestHandler((action: ReplyCodeAction) => {
    if (enabled && state.shownChat === shownChat) {
      addReplyCode(rootRef.current, replyCodeContext, action)
    }
  })`],
    ["  if (state.open && (!enabled || state.shownChat !== shownChat)) {", `  const changedReply = replyCode && (
    replyCode.owner !== replyCodeContext?.owner || replyCode.scopeKey !== replyCodeContext?.scopeKey
  )
  if (state.open && (!enabled || state.shownChat !== shownChat || changedReply)) {`],
    ["    setState({ ...state, open: false, image: undefined })",
      "    setState({ ...state, open: false, image: undefined, replyCode: undefined })"],
    ["        selectedText: missesSelection ? '' : selectedText,", `        selectedText: missesSelection ? '' : selectedText,
        replyCode: !selectedText || missesSelection
          ? captureReplyCode(root, replyCodeContext, event.target)
          : undefined,`],
    ["    [composerRef, enabled, fileLinkContext, messageListRef, rootRef, shownChat]",
      "    [composerRef, enabled, fileLinkContext, messageListRef, replyCodeContext, rootRef, shownChat]"],
    ["                    image: undefined,", "                    image: undefined,\n                    replyCode: undefined,"],
    ["            target={target}", `            target={target}
            onAddCode={state.open && replyCode && !changedReply ? () => {
              flushSync(() => setState((prev) => ({ ...prev, open: false, replyCode: undefined })))
              appendReply(replyCode)
            } : undefined}`]
  ]);
  edit(menu + "NativeChatContextMenuItems.tsx", [
    ["  Copy,\n  ExternalLink,", "  CodeXml,\n  Copy,\n  ExternalLink,"],
    ["  target,\n  onQuote,", "  target,\n  onAddCode,\n  onQuote,"],
    ["  target: NativeChatContextMenuTarget\n", "  target: NativeChatContextMenuTarget\n  onAddCode?: () => void\n"],
    ["      {messageText ? (", `      {codeText && onAddCode ? (
        <DropdownMenuItem onSelect={onAddCode}>
          <CodeXml />
          {t('components.native-chat.addCodeToDraft', 'Add code to draft')}
        </DropdownMenuItem>
      ) : null}
      {messageText ? (`]
  ]);
}
