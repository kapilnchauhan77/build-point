import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import type { AgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-types'
import {
  agentSessionPromptQuestions,
  legacyAgentSessionQuestionAnswers
} from '#shared/agent-session/requests/prompts/agent-session-question-answer'
import type { NativeChatEditPatch } from '#shared/native-chat/native-chat-types'
import type { HistoryLine, HistorySink } from './import-types'

type Attachment = NonNullable<HistoryLine['attachments']>[number]
type Warning = Parameters<HistorySink['warn']>[0]

/** Only renderable text and claimed images cross the archive boundary. */
export function historyLines(sink: HistorySink, claimed: (uploadId: string) => boolean) {
  const warned = new Set<Warning>()
  let count = 0
  function warn(code: Warning): void {
    if (warned.has(code)) {
      return
    }
    warned.add(code)
    sink.warn(code)
  }

  function image(path?: string): Attachment | undefined {
    if (path && isCommittedAgentSessionAttachmentPath(path)) {
      const [uploadId, name] = path.split(/[\\/]/).slice(-2)
      if (
        uploadId &&
        name &&
        name !== '.' &&
        name !== '..' &&
        !/[\p{Cc}:]/u.test(name) &&
        claimed(uploadId)
      ) {
        return { uploadId, name }
      }
    }
    warn('attachment')
    return undefined
  }

  function item({ body, observedAt, agentId, shortened }: AgentJournalRenderItem): void {
    function line(
      role: HistoryLine['role'],
      text: string,
      author?: string,
      attachments?: Attachment[]
    ) {
      if (!text && !attachments?.length) {
        return
      }
      sink.append({
        role,
        text,
        ...(author ? { author } : agentId ? { author: 'Subagent' } : {}),
        ...(Number.isFinite(observedAt) && observedAt > 0 ? { time: observedAt } : {}),
        ...(attachments?.length ? { attachments } : {})
      })
      count++
    }

    function patch(edit?: NativeChatEditPatch): void {
      if (!Array.isArray(edit?.hunks)) {
        return
      }
      for (const hunk of edit.hunks) {
        if (Array.isArray(hunk?.lines) && hunk.lines.every((part) => typeof part === 'string')) {
          line('tool', hunk.lines.join('\n'), 'Diff')
        }
      }
      if (edit.cut) {
        warn('incomplete')
      }
    }

    if (
      shortened ||
      ((body.kind === 'message' || body.kind === 'tool-call') && body.state === 'running')
    ) {
      warn('incomplete')
    }
    if (body.kind === 'question' && body.resolution.state === 'resolved') {
      const { answers, selectedOptionId } = body.resolution
      const replies =
        answers ??
        (selectedOptionId ? legacyAgentSessionQuestionAnswers(body, selectedOptionId) : null) ??
        []
      for (const question of agentSessionPromptQuestions(body)) {
        line('assistant', question.question)
        const reply = replies.find((answer) => answer.questionId === question.id)
        if (!reply) {
          continue
        }
        const labels = question.options
          .filter((option) => reply.optionIds.includes(option.id))
          .map((option) => option.label)
        if (reply.other) {
          labels.push(reply.other)
        }
        const images = (reply.attachments ?? []).flatMap((path) => image(path) ?? [])
        line('user', labels.join('\n'), undefined, images)
      }
      return
    }
    if (body.kind === 'diff' || body.kind === 'tool-call') {
      const payload = body.kind === 'diff' ? body.patch : body.output
      const images =
        body.kind === 'tool-call'
          ? (body.outputImagePaths ?? []).flatMap((path) => image(path) ?? [])
          : []
      line('tool', payload?.head ?? '', body.kind === 'diff' ? 'Diff' : body.name, images)
      if (payload?.truncated) {
        warn('incomplete')
      }
      if (body.kind === 'tool-call') {
        patch(body.editPatch)
      }
      return
    }
    if (body.kind !== 'message' || body.role === 'reasoning') {
      return
    }
    const role = body.role
    if (role !== 'assistant' && role !== 'user' && role !== 'system' && role !== 'tool') {
      warn('unsupported')
      return
    }
    let parts: string[] = []
    let images: Attachment[] = []
    function flush(): void {
      line(role, parts.join('\n'), undefined, images)
      parts = []
      images = []
    }
    for (const block of body.blocks) {
      if (block.type === 'text') {
        parts.push(block.text)
      } else if (block.type === 'image-ref') {
        const reference = image(block.path)
        if (reference) {
          images.push(reference)
        }
      } else if (block.type === 'tool-result') {
        flush()
        line('tool', block.output)
        patch(block.editPatch)
      }
    }
    flush()
  }

  return {
    item,
    warn,
    finish() {
      if (!count && !warned.size) {
        warn('empty')
      }
    }
  }
}

export type HistoryLines = ReturnType<typeof historyLines>
