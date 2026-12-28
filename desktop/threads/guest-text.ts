import { isKnownHarnessInjectedUserTurnText } from '#shared/agent-session/journal/harness-injected-user-turns'
import { imageSourcePathFromText } from '#shared/native-chat/transcript/images/native-chat-image-transcript-markers'
import type { NativeChatBlock } from '#shared/native-chat/native-chat-types'
import {
  isEditorContextBlock,
  isHiddenContextOpening
} from '../../../../ai-vault/parsing/session-scanner-text-normalization'
import { codexUserRequestContent } from '../../../../ai-vault/scanners/codex/session-scanner-codex-request-text'

// The local chat may have an explicitly labelled attachment, IDE selection,
// command or agent envelope in what otherwise looks like a plain text block.
export function guestText(role: 'user' | 'assistant', block: NativeChatBlock): string {
  if (
    block.type !== 'text' ||
    !Object.keys(block).every((key) => key === 'type' || key === 'text') ||
    imageSourcePathFromText(block.text.trim()) !== null
  ) {
    return ''
  }
  if (role === 'assistant') {
    return /^(?:NO_REPLY(?:CP)?\s*)?<(?:USER_REQUEST|SYSTEM_MESSAGE)>/u.test(block.text.trimStart())
      ? ''
      : block.text
  }

  // Split out the actual request before checking for hidden context. A user
  // message may contain several adjacent blocks, only one of which is typed.
  const request = codexUserRequestContent(block.text)
  if (typeof request !== 'string') {
    return ''
  }
  const head = request.trimStart()
  if (
    isKnownHarnessInjectedUserTurnText(head) ||
    isEditorContextBlock(head) ||
    isHiddenContextOpening(head, 0) ||
    /^<(?:user_shell_command|environment_context|orca_context|page-comment-context)(?:\s|>)/iu.test(
      head
    ) ||
    /^# (?:Chrome tabs|Context from my IDE setup|Attached files):/iu.test(head)
  ) {
    return ''
  }
  return request
}
