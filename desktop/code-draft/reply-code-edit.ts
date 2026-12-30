import type { AgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-types'
import type { MarkdownTextEdit } from '#shared/native-chat/input/composer/native-chat-markdown-line-edits'
import { fencedLines } from '#shared/native-chat/input/composer/native-chat-markdown-lines'
import { stripHiddenPromptCharacters } from '#shared/text/prompt-hidden-characters'
import { toLfPastedText, withoutRenderedCodeNewline } from '@/lib/clipboard/clipboard-line-endings'
import { promptTextContent } from '@/store/native-chat/drafts/native-chat-prompt-document-text'

/** A stopped provider can leave a complete-looking last row. Require the host's own verdict. */
export function finishedReply(
  items: readonly AgentJournalRenderItem[],
  messageId: string,
  turnId: string
): number | null {
  const message = items.find((item) => item.itemId === messageId)
  if (
    !message ||
    message.agentId !== undefined ||
    message.shortened ||
    message.body.kind !== 'message' ||
    message.body.role !== 'assistant' ||
    message.body.command ||
    message.body.state === 'running' ||
    message.turnScope?.kind !== 'turn' ||
    message.turnScope.turnItemId !== turnId
  ) {
    return null
  }
  const turn = items.find((item) => item.itemId === turnId)
  if (
    !turn ||
    turn.agentId !== undefined ||
    turn.body.kind !== 'turn' ||
    turn.body.state !== 'completed' ||
    turn.body.outcome !== 'success' ||
    turn.body.endInferred ||
    turn.body.steered
  ) {
    return null
  }
  return message.revision
}

// An editor edit has no paste/file fallback. Leave unusually large blocks to Copy code.
const MAX_CODE = 32 * 1024
const MAX_LINES = 512

/** One insertion past the last draft character, even with a selection or trailing spaces. */
export function replyCodeEdit(
  draft: string,
  rendered: string,
  language: string
): MarkdownTextEdit | null {
  if (!rendered || rendered.length > MAX_CODE || draft.length > 64 * 1024) {
    return null
  }
  const code = withoutRenderedCodeNewline(toLfPastedText(rendered))
  // The send path can treat @paths as attachments even when the editor kept them as text.
  if (
    !code.trim() ||
    code.includes('@') ||
    /(?:^|\s)(?:\/[\p{L}\p{N}_-]|\$[\p{L}_]|![^=\s])/u.test(code) ||
    /\[Image #\d+\]/i.test(code) ||
    code.split('\n', MAX_LINES + 1).length > MAX_LINES ||
    stripHiddenPromptCharacters(code).text !== code ||
    /^\s*[/!$]/u.test(draft) ||
    /(?:^|\s)\/(?:btw|side)(?:\s|$)/iu.test(draft)
  ) {
    return null
  }
  // A closing quote in the code must never complete an unfinished file reference in the draft.
  if (/@"[^"\n]*$|@'[^'\n]*$/m.test(draft)) {
    return null
  }
  for (const { line, block, closes } of fencedLines(draft)) {
    if (line.end === draft.length && block && !closes) {
      return null
    }
  }
  let width = 3
  for (const run of code.matchAll(/`+/g)) {
    width = Math.max(width, run[0].length + 1)
  }
  if (width > 64) {
    return null
  }
  const fence = '`'.repeat(width)
  const tag = /^[a-z0-9][a-z0-9_.+#-]{0,31}$/i.test(language) ? language : ''
  const gap = !draft || draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n'
  const text = gap + fence + tag + '\n' + code + '\n' + fence + '\n'
  // Use the very parser the transaction uses. Image, bot and pending paste tokens become atoms.
  const document = promptTextContent(text)
  if (
    !document.content?.every(
      (line) => line.type === 'paragraph' && line.content?.every((item) => item.type === 'text')
    )
  ) {
    return null
  }
  const from = draft.length
  const end = from + text.length
  return { changes: [{ from, to: from, text }], selection: { start: end, end } }
}
