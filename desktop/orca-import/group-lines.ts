import {
  agentSessionAttachmentUploadIdOfPath,
  isCommittedAgentSessionAttachmentPath,
  sanitizeAgentSessionAttachmentName
} from '../../shared/agent-session/agent-session-attachments'
import { quietBotResultText } from '../../shared/bot-quiet-result'
import { botGroupCompletedText, MOVED_GROUP_TURN } from '../../shared/bots/groups/bot-group'
import { botGroupRoomTimeline } from '../../shared/bots/groups/bot-group-room-order'
import {
  botGroupTurnReplyText,
  type BotGroupMessage,
  type BotGroupPostedReply
} from '../../shared/bots/groups/bot-group-schema'
import { maskStorePaths } from '../bots/groups/bot-group-store-path-mask'
import { label } from './catalog-utils'
import type { HistoryLine, HistorySink } from './import-types'

export type GroupSink = Pick<HistorySink, 'append' | 'warn'>

export function guestLabel(name: string): string {
  return `Guest · ${label(name, 'Guest')}`
}

// Apply the room's moved-turn rules before ordering, without shortening saved replies to page previews.
export function prepareRoomMessage(message: BotGroupMessage): BotGroupMessage {
  if (message.serves) {
    delete message.rootRequestId
    delete message.rootSequence
    delete message.parentOperationIds
  }
  for (const turn of message.turns) {
    if (turn.operationId.endsWith(MOVED_GROUP_TURN)) {
      turn.operationId = turn.operationId.slice(0, -MOVED_GROUP_TURN.length)
    }
    if (turn.reply === undefined && turn.frozenItems) {
      turn.reply = botGroupCompletedText(turn.frozenItems) ?? undefined
    }
    delete turn.frozenItems
  }
  return message
}

function images(
  message: BotGroupMessage,
  sink: GroupSink,
  claims?: ReadonlySet<string>
): HistoryLine['attachments'] {
  const refs: NonNullable<HistoryLine['attachments']> = []
  for (const { name, path } of message.images ?? []) {
    const uploadId = agentSessionAttachmentUploadIdOfPath(path)
    if (
      uploadId &&
      claims?.has(uploadId) &&
      isCommittedAgentSessionAttachmentPath(path) &&
      path.split(/[\\/]/).at(-1) === name &&
      sanitizeAgentSessionAttachmentName(name) === name
    ) {
      refs.push({ uploadId, name })
    } else {
      sink.warn('attachment')
    }
  }
  return refs.length ? refs : undefined
}

export function appendRoom(
  messages: BotGroupMessage[],
  posted: BotGroupPostedReply[],
  sink: GroupSink,
  claims?: ReadonlySet<string>
): void {
  let empty = true
  const emit = (line: HistoryLine) => {
    if (!line.text.trim() && !line.attachments?.length) {
      return
    }
    sink.append({ ...line, text: maskStorePaths(line.text, '[attachment]') })
    empty = false
  }
  for (const message of botGroupRoomTimeline(messages, posted)) {
    const { author, createdAt } = message
    // Bot line bodies can contain private hand-off instructions. Only the room answers are prose.
    if (author.kind !== 'bot') {
      if (message.command || message.memorySource || message.automationRun || message.triggeredBy) {
        sink.warn('unsupported')
      } else {
        emit({
          role: 'user',
          ...(author.kind === 'guest' ? { author: guestLabel(author.name) } : {}),
          time: createdAt,
          text: message.text,
          attachments: images(message, sink, claims)
        })
      }
    }
    for (const turn of message.turns) {
      if (turn.openerKeepsTurn || turn.continuedBy) {
        continue
      }
      const text = botGroupTurnReplyText(
        turn.reply ? quietBotResultText(turn.reply) : turn.reply,
        turn.answer
      )
      if (text) {
        emit({
          role: 'assistant',
          author: label(turn.botName, 'Bot'),
          text,
          time: turn.endedAt ?? createdAt
        })
      } else if (turn.reply === undefined && !turn.outcome) {
        sink.warn('incomplete')
      }
    }
    for (const ask of message.remoteAsks ?? []) {
      if (ask.reply?.kind === 'answer') {
        emit({
          role: 'assistant',
          author: label(ask.name, 'Bot'),
          text: ask.reply.text,
          time: createdAt
        })
        if (ask.reply.truncated) {
          sink.warn('incomplete')
        }
      } else if (!ask.reply) {
        sink.warn('incomplete')
      }
    }
  }
  if (empty) {
    sink.warn('empty')
  }
}
