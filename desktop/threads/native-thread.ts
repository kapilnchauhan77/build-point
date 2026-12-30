import { createHash } from 'node:crypto'
import { AGENT_SESSION_HISTORY_MAX_LIMIT } from '../../../../../shared/agent-session/agent-session-history-limits'
import { isAgentSessionContextClear } from '../../../../../shared/agent-session/conversation-context/agent-session-context-clear'
import type { AgentJournalCursor } from '../../../../../shared/agent-session/journal/agent-session-journal-identity'
import {
  agentJournalSubmissionKey,
  parseAgentJournalItemKey
} from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { isRootAgentJournalItem } from '../../../../../shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { agentJournalCardReturnedItemIds } from '../../../../../shared/agent-session/requests/agent-session-queued-submission'
import { journalRowReplyText } from '../../../../../shared/agent-session/view/messages/antigravity-invented-user-turn'
import { itemBlocks } from '../../../../../shared/agent-session/view/structured-agent-session-item-blocks'
import type { RoomLine } from '../../../../../shared/bots/groups/bot-group-sharing'
import { isNativeLocalLocation } from '../../../../../shared/execution-host/execution-host'
import { maskStorePaths } from '../../../../bots/groups/bot-group-store-path-mask'
import { findLinkForSession } from '../../../../external-conversations/external-conversation-links'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { mintAgentSessionOperationId } from '../../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../../../orchestration/turn-delivery/send-agent-turn'
import { guestText } from './guest-text'

const MAX_ENTRIES = 160
const MAX_PAGES = 4
const MAX_TEXT_BYTES = 1024 * 1024

type Entry = {
  role: 'user' | 'assistant'
  text: string
  at: number
  sequence: number
  sequenceIndex: number
  operationId?: string
  status?: RoomLine['replies'][number]['status']
}

export function newThreadOperation(): string {
  return mintAgentSessionOperationId(Date.now())
}

// Older file imports can flatten a thinking block into unmarked text or
// retain sidechain messages. These rows have no native turn. Use the row's
// identity, since a chat may have changed providers after the import.
function ambiguousHistory(item: AgentJournalRenderItem): boolean {
  if (item.body.kind !== 'message' || !item.itemId || item.turnScope?.kind === 'turn') {
    return false
  }
  const key = parseAgentJournalItemKey(item.itemId)
  return (
    key?.provider === 'claude' ||
    (key?.provider === 'legacy' &&
      ['claude', 'openclaude', 'codex', 'grok', 'muse', 'pi', 'omp'].includes(key.agent))
  )
}

function replyStatus(turn: AgentJournalTurnLifecycle): NonNullable<Entry['status']> {
  if (turn.state === 'running') return 'pending'
  const outcome = readAgentJournalTurnOutcome(turn)
  if (outcome === 'cancellation' || outcome === 'superseded') return 'stopped'
  if (outcome === 'failure') return 'failed'
  return turn.state === 'completed' ? 'completed' : 'interrupted'
}

// Both providers stream a plain text block at a previously committed placement.
function streamText(item: AgentJournalRenderItem, turnId: string): string | null {
  const { body, turnScope } = item
  if (
    !isRootAgentJournalItem(item) ||
    item.shortened ||
    turnScope?.kind !== 'turn' ||
    turnScope.turnItemId !== turnId ||
    body.kind !== 'message' ||
    body.role !== 'assistant' ||
    !Object.keys(body).every((key) => ['kind', 'role', 'blocks'].includes(key)) ||
    body.blocks.length !== 1
  ) {
    return null
  }
  const [block] = body.blocks
  return block?.type === 'text' &&
    Object.keys(block).every((key) => key === 'type' || key === 'text')
    ? block.text
    : null
}

function liveReplies(
  items: AgentJournalRenderItem[],
  turnId: string,
  read: (ids: ReadonlySet<string>) => readonly AgentJournalRenderItem[]
): AgentJournalRenderItem[] {
  const bases = new Map<string, string>()
  for (const item of items) {
    const text = streamText(item, turnId)
    if (text !== null) bases.set(item.itemId, text)
  }
  if (!bases.size) return items
  const rows = new Map(read(new Set(bases.keys())).map((row) => [row.itemId, row]))
  return items.map((item) => {
    const base = bases.get(item.itemId)
    const row = rows.get(item.itemId)
    if (
      base === undefined ||
      !row ||
      row.revision !== item.revision ||
      row.sequence !== item.sequence ||
      (row.sequenceIndex ?? 0) !== (item.sequenceIndex ?? 0)
    ) {
      return item
    }
    const text = streamText(row, turnId)
    return text && text.length > base.length && text.startsWith(base)
      ? { ...item, body: row.body }
      : item
  })
}

// Hold incomplete markers and local paths until the normal attachment mask can recognize them.
const MARKERS = ['<USER_REQUEST>', '<SYSTEM_MESSAGE>', '<heartbeat>', '<automation_id>', '[Image:']

function safePrefix(text: string): string {
  const head = text.trimStart().replace(/^NO_REPLY(?:CP)?\s*/u, '')
  if (MARKERS.some((marker) => head.startsWith(marker) || marker.startsWith(head))) return ''
  const lineStart = text.lastIndexOf('\n') + 1
  const line = text.slice(lineStart)
  const root = /(?:^|[\s"'([])(?:[a-z]:[\\/]|~[\\/]|[\\/])/iu.exec(line)
  if (root) return text.slice(0, lineStart + root.index).trimEnd()
  const marker = line.toLowerCase().indexOf('agent-session-attachments')
  if (marker < 0) return text
  let start = marker
  while (start > 0 && !/\s/u.test(line[start - 1])) start--
  return text.slice(0, lineStart + start).trimEnd()
}

function visibleEntry(item: AgentJournalRenderItem): Entry | null {
  const { body } = item
  if (
    !isRootAgentJournalItem(item) ||
    body.kind !== 'message' ||
    (body.role !== 'user' && body.role !== 'assistant') ||
    body.command ||
    body.from ||
    body.origin ||
    body.quoted ||
    body.connectorDelivery ||
    body.connectorConversation ||
    body.connectorClaim ||
    body.itemOwner ||
    body.automationRun
  ) {
    return null
  }

  // Only ordinary prose. A text block can also stand for a setup card, provider frame or notice.
  const { role } = body
  const shown = itemBlocks(item)
  if (!shown || shown.role !== role) {
    return null
  }
  const words = shown.blocks
    .map((block) => journalRowReplyText(item.itemId, role, guestText(role, block)))
    .filter(Boolean)
    .join('\n')
    .trim()
  const text = maskStorePaths(words, '[attachment]')
  if (!text) {
    return null
  }
  return {
    role: body.role,
    text,
    at: item.observedAt,
    sequence: item.sequence,
    sequenceIndex: item.sequenceIndex ?? 0
  }
}

/** Resolve only the session the owner selected. Never follow a /clear successor, open a
 *  provider by alias or turn a read into a new agent launch. */
export async function openNativeThread(runtime: OrcaRuntimeService, id: string, workspace: string) {
  await runtime.parts.chatHost.ensureStructuredAgentSessionHost()
  const host = getStructuredAgentSessionHost()
  if (!host || !workspace || !id || id.startsWith('bot-group-')) {
    throw new Error('Thread unavailable')
  }
  const { store } = host.deps
  const current = () => {
    const record = store.getRecord(id)
    if (
      getStructuredAgentSessionHost() !== host ||
      !record ||
      record.sessionId !== id ||
      store.deletedChats.hasSession(id) ||
      store.isSessionUnreadable(id) ||
      !isNativeLocalLocation(record.location) ||
      record.location.workspaceId !== workspace ||
      (record.conversationCommand?.command === 'clear' &&
        (record.conversationCommand.phase !== 'committed' ||
          record.conversationCommand.replacementSessionId)) ||
      record.rewind?.phase === 'prepared' ||
      record.rewind?.phase === 'provider-succeeded' ||
      runtime.parts.bots.getExternalConversationSeam()?.linkForSession(id) ||
      findLinkForSession(runtime.parts.host.requireStore(), id)
    ) {
      throw new Error('Thread unavailable')
    }
    return record
  }

  const initial = current()
  const { journal } = await host.conversation(id)
  const { epoch } = journal.cursor()
  const agent = initial.provider
  // A context clear can retain both the session ID and epoch. A provider can also switch
  // away and back. Ordinary restarts change the runtime lease and must preserve the link.
  const identity = (record: typeof initial) =>
    JSON.stringify([
      id,
      workspace,
      record.location.workspaceKind,
      record.createdAt,
      record.provider,
      record.providerSwitchedAtFence,
      record.providerContextBoundary?.operationId,
      epoch
    ])
  const pinned = identity(initial)
  const assertCurrent = () => {
    const record = current()
    if (identity(record) !== pinned || journal.cursor().epoch !== epoch) {
      throw new Error('Thread changed')
    }
    return record
  }
  assertCurrent()

  const read = async () => {
    assertCurrent()
    const floor = await journal.reads.contextFloor()
    assertCurrent()
    if (floor && floor.epoch !== epoch) {
      throw new Error('Thread changed')
    }
    const entries: Entry[] = []
    const replyTurns = new Map<Entry, string>()
    const turns = new Map<string, AgentJournalTurnLifecycle>()
    let working = false
    let limited = false
    let bytes = 0
    let cursor: AgentJournalCursor | undefined
    const finish = (more = false) => {
      const seen = new Set<string>()
      for (const [reply, turnId] of replyTurns) {
        const turn = turns.get(turnId)
        if (!turn) continue
        const status = replyStatus(turn)
        if (status !== 'completed') reply.text = safePrefix(reply.text)
        if (reply.text && !seen.has(turnId)) {
          reply.status = status
          seen.add(turnId)
        }
      }
      return {
        entries: entries.filter((entry) => entry.text).reverse(),
        working,
        limited: more || limited
      }
    }
    // A run of tools spends the page budget too, even when it contributes no visible text.
    for (let count = 0; count < MAX_PAGES; count++) {
      const result = await host.history(
        {
          sessionId: id,
          direction: cursor ? 'before' : 'tail',
          cursor,
          limit: AGENT_SESSION_HISTORY_MAX_LIMIT
        },
        'own-agent'
      )
      assertCurrent()
      const { page } = result
      if (!result.ok || page.sessionId !== id || page.epoch !== epoch) {
        throw new Error('Thread changed')
      }
      if (!cursor) {
        if (page.latestTurn) turns.set(page.latestTurn.itemId, page.latestTurn.turn)
        working =
          (page.working ?? page.latestTurn?.turn.state === 'running') ||
          Boolean(page.queuedMessages?.length)
      }
      const returned = agentJournalCardReturnedItemIds(page.submissions)
      // A queued card gets a new submission ID at handover. Keep its original operation
      // for host-side attribution, even if the prompt happens to match another user's.
      const operations = new Map(
        page.submissions.map((row) => [
          agentJournalSubmissionKey(row.clientMessageId),
          row.queuedMessageId ?? row.clientMessageId
        ])
      )
      const running = page.latestTurn?.turn.state === 'running' ? page.latestTurn.itemId : undefined
      const source = running && !cursor && host.reads.threadLiveText(id, journal)
      const items = source && running ? liveReplies(page.items, running, source.read) : page.items
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]
        if ((floor && item.sequence <= floor.sequence) || isAgentSessionContextClear(item.body)) {
          return finish()
        }
        if (returned.has(item.itemId)) {
          continue
        }
        if (ambiguousHistory(item)) {
          limited = true
          continue
        }
        const turn = readAgentJournalTurn(item.body)
        if (turn && isRootAgentJournalItem(item) && !turns.has(item.itemId)) {
          turns.set(item.itemId, turn)
          continue
        }
        const turnId = item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : undefined
        const entry = visibleEntry(item)
        if (!entry) {
          continue
        }
        const operation = operations.get(item.itemId)
        if (entry.role === 'user' && operation) {
          entry.operationId = operation
        }
        if (entries.length >= MAX_ENTRIES) {
          return finish(true)
        }
        if (entry.role === 'assistant' && turnId) replyTurns.set(entry, turnId)
        bytes += Buffer.byteLength(entry.text)
        if (bytes > MAX_TEXT_BYTES) {
          if (entries.length === 0) {
            entry.text = `${entry.text.slice(0, MAX_TEXT_BYTES / 4)}…`
            entries.push(entry)
          }
          return finish(true)
        }
        limited ||= item.shortened === true
        entries.push(entry)
      }
      if (!page.hasOlder) {
        return finish()
      }
      cursor = page.window.nextCursor
    }
    return finish(true)
  }

  const post = async (text: string, operationId: string, grantId: string, check: () => void) => {
    if (!text.trim() || text.trimStart().startsWith('/') || maskStorePaths(text, '') !== text) {
      throw new Error('Invalid thread message')
    }
    const guard = () => {
      const record = assertCurrent()
      if (record.stagedTargetSelection && record.stagedTargetSelection.agent !== agent) {
        throw new Error('Thread agent changing')
      }
      check()
    }
    guard()
    const result = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId: id,
      callerKey: `build-point:${grantId}`,
      admissionOnly: true,
      turn: {
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
        operationId,
        expectedRuntimeFence: store.requireWritableRecord(id).lease.runtimeFence,
        expectedEpoch: epoch,
        delivery: 'queue',
        personsMessage: true,
        beforeRun: guard,
        admitting: guard
      }
    })
    if (result.kind === 'refused') {
      throw new Error('Thread message refused')
    }
  }

  const watch = (wake: () => void, live: () => void = wake) => {
    assertCurrent()
    // Registration delivers a synchronous reset containing the current snapshot.
    let seeded = false
    const release = host.observeConversationPublications(id, {
      next(hint) {
        if (seeded || hint.kind === 'end') {
          wake()
        }
        seeded = true
      },
      error: wake
    })
    const stopLive = host.reads.threadLiveText(id, journal)?.observe?.(live)
    return () => {
      stopLive?.()
      release()
    }
  }

  return { fence: createHash('sha256').update(pinned).digest('hex'), agent, read, post, watch }
}
