import type { AgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-types'
import {
  nativeChatComposerDestinationIn,
  nativeChatPrimaryComposerDestinationIn
} from '@/store/native-chat/mounted-composers/native-chat-composer-destination'
import { finishedReply } from './reply-code-edit'

export type ReplyCodeContext = {
  owner: string
  scopeKey: string
  items: readonly AgentJournalRenderItem[]
}

export type ReplyCodeAction = {
  root: HTMLElement
  owner: string
  scopeKey: string
  composer: HTMLElement
  source: HTMLElement
  messageId: string
  turnId: string
  revision: number
  rendered: string
  language: string
}

/** Only a native chat's own primary composer, never a prompt, edit box or agent picker. */
function destination(root: HTMLElement, scopeKey: string) {
  if (
    !root.isConnected ||
    root.dataset.nativeChatWorking !== 'false' ||
    root.closest('[hidden], [inert]') ||
    root.querySelector(
      '[data-native-chat-worker-approval], [data-native-chat-approval-card], [data-native-chat-paired-server-ask], [data-queued-message-editor]'
    )
  ) {
    return null
  }
  const primary = nativeChatPrimaryComposerDestinationIn(root)
  if (!primary || nativeChatComposerDestinationIn(root)?.element !== primary.element) {
    return null
  }
  const { handle, element } = primary
  if (
    element.dataset.nativeChatComposerScope !== scopeKey ||
    element.closest('[data-native-chat-root]') !== root ||
    !element.isConnected ||
    element.closest('[hidden], [inert]') ||
    !handle.acceptsText() ||
    handle.isComposing?.() !== false ||
    handle.notesBlocked?.() !== null
  ) {
    return null
  }
  return primary
}

function replyCode(
  root: HTMLElement | null,
  context: ReplyCodeContext | undefined,
  target: EventTarget | null
) {
  if (!root || !context || !(target instanceof Element)) {
    return null
  }
  const source = target.closest<HTMLElement>('[data-native-chat-code-content]')
  const prose = source?.closest<HTMLElement>('[data-reply-code-turn]')
  const row = prose?.closest<HTMLElement>('[data-native-chat-message-id]')
  const messageId = row?.dataset.nativeChatMessageId
  const turnId = prose?.dataset.replyCodeTurn
  if (
    !source ||
    !turnId ||
    !messageId ||
    row?.dataset.nativeChatMessageAuthor !== 'agent' ||
    source.closest('[data-native-chat-root]') !== root ||
    source.closest('[hidden], [inert], [data-native-chat-subagent-view]') ||
    !source.isConnected ||
    source.closest('.native-chat-markdown') !== prose
  ) {
    return null
  }
  const revision = finishedReply(context.items, messageId, turnId)
  if (revision === null) {
    return null
  }
  const block = source.closest('[data-native-chat-code-block]')
  const rendered = source.textContent
  if (!block || !rendered || !prose?.contains(block)) {
    return null
  }
  const language = block.querySelector<HTMLElement>('[data-code-language]')?.dataset.codeLanguage ?? ''
  const { owner, scopeKey } = context
  const primary = destination(root, scopeKey)
  if (!primary) {
    return null
  }
  return {
    handle: primary.handle,
    action: {
      root, owner, scopeKey, composer: primary.element, source, messageId, turnId, revision,
      rendered, language
    }
  }
}

export function captureReplyCode(
  root: HTMLElement | null,
  context: ReplyCodeContext | undefined,
  target: EventTarget | null
): ReplyCodeAction | undefined {
  const found = replyCode(root, context, target)
  if (!found) {
    return undefined
  }
  const { action, handle } = found
  return handle.editReplyCode?.(action.scopeKey, action.rendered, action.language, 'check')
    ? action
    : undefined
}

/** Resolve the live handle again after menu dismissal. React may have replaced it. */
export function addReplyCode(
  root: HTMLElement | null,
  context: ReplyCodeContext | undefined,
  previous: ReplyCodeAction
): void {
  const found = replyCode(root, context, previous.source)
  if (!found) {
    return
  }
  const { action, handle } = found
  if (!sameReplyCode(action, previous)) {
    return
  }
  if (handle.editReplyCode?.(action.scopeKey, action.rendered, action.language, 'append')) {
    handle.focus({ caretAtEnd: true, glow: true })
  }
}

function sameReplyCode(action: ReplyCodeAction, previous: ReplyCodeAction): boolean {
  return (
    action.root === previous.root &&
    action.owner === previous.owner &&
    action.scopeKey === previous.scopeKey &&
    action.composer === previous.composer &&
    action.source === previous.source &&
    action.messageId === previous.messageId &&
    action.turnId === previous.turnId &&
    action.revision === previous.revision &&
    action.rendered === previous.rendered &&
    action.language === previous.language
  )
}
