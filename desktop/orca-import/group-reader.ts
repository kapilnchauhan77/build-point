import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { isAgentSessionId } from '#shared/agent-session/identity/agent-session-id'
import { isPlainRecord } from '#shared/validation/plain-record'
import { BotGroupThreadSchema } from '#shared/bots/groups/bot-group-record-schema'
import { key, label } from './catalog-utils'
import { botGroupSessionIds, isBotGroupMemberSession } from '../../shared/bots/groups/bot-group'
import {
  BotGroupSchema,
  LegacyBotGroupSchema,
  type BotGroupMessage,
  type BotGroupPostedReply
} from '../../shared/bots/groups/bot-group-schema'
import { decodeBotGroupMessageRow } from '../runtime/orchestration/db/bot-groups/bot-group-messages-db'
import Database from '../sqlite/sync-database'
import { appendRoom, guestLabel, prepareRoomMessage, type GroupSink } from './group-lines'

export type GroupRoom = {
  id: string
  groupId: string
  threadId?: string
  title: string
  createdAt: number
  updatedAt: number
  participants: string[]
  memberSessionIds: string[]
}

type GroupArchive = {
  rooms: GroupRoom[]
  skipped: number
  read(id: string, sink: GroupSink): void
  close(): void
}

type Index = {
  room: GroupRoom
  participants: Set<string>
  sequences: number[]
}

function decode(row: Record<string, unknown>): BotGroupMessage | undefined {
  try {
    const post = decodeBotGroupMessageRow(row)
    if (post.id === row.id && post.groupId === row.group_id) {
      return post
    }
  } catch {
    // A corrupt record cannot lend an author or a session to another room.
  }
  return undefined
}

function discover(db: Database, bots: ReadonlyMap<string, string>) {
  const indices = new Map<string, Index>()
  const ambiguous = new Set<string>()
  const seats = new Map<string, string | null>()
  let skipped = 0
  for (const row of db.prepare('SELECT id, record FROM bot_groups ORDER BY rowid').iterate()) {
    let data: unknown
    try {
      data = JSON.parse(String(row.record))
    } catch {
      skipped++
      continue
    }
    // Both schemas require hostId === 'local'. Membership on a paired computer grants no local session.
    if (!isPlainRecord(data) || data.sharedFrom || !key(data.id) || data.id !== row.id) {
      skipped++
      continue
    }
    const { threads, ...home } = data
    const group = BotGroupSchema.safeParse(home).data ?? LegacyBotGroupSchema.safeParse(home).data
    // Removing the last local bot leaves the room, former sessions and frozen turns
    // behind. None of them identifies a profile in the host-wide orchestration DB.
    if (!group?.members.length || group.members.some(({ botId }) => !bots.has(botId))) {
      skipped++
      continue
    }
    const roster = new Set(group.members.map(({ botId }) => botId))
    if (roster.size !== group.members.length) {
      skipped++
      continue
    }
    if (threads !== undefined && !Array.isArray(threads)) {
      skipped++
    }
    const siblings = Array.isArray(threads)
      ? threads.map((t: unknown) => BotGroupThreadSchema.safeParse(t).data)
      : []
    for (const [position, room] of [group, ...siblings].entries()) {
      if (!room || !key(room.id)) {
        skipped++
        continue
      }
      if (indices.has(room.id) || ambiguous.has(room.id)) {
        if (indices.delete(room.id)) {
          skipped++
        }
        ambiguous.add(room.id)
        skipped++
        continue
      }
      // Each child gets its own sessions for the same bots. Ignore ordering.
      if (position > 0) {
        const ids = new Set(room.members.map(({ botId }) => botId))
        if (
          ids.size !== room.members.length ||
          ids.size !== roster.size ||
          room.members.some(({ botId }) => !roster.has(botId))
        ) {
          skipped++
          continue
        }
      }
      const links = botGroupSessionIds([room]).filter(
        (id) => isBotGroupMemberSession(id) && isAgentSessionId(id)
      )
      for (const session of links) {
        seats.set(session, seats.has(session) ? null : room.id)
      }
      const participants = new Set(room.members.map(({ botId }) => bots.get(botId)!))
      for (const remote of group.remoteMembers ?? []) {
        participants.add(remote.name)
      }
      const subtitle = 'title' in room && room.title ? room.title : `Thread ${position}`
      indices.set(room.id, {
        participants,
        sequences: [],
        room: {
          id: room.id,
          groupId: group.id,
          ...(position ? { threadId: room.id } : {}),
          title: label(position ? `${group.name} · ${subtitle}` : group.name, 'Group'),
          participants: [],
          memberSessionIds: links,
          createdAt: room.createdAt,
          updatedAt: room.createdAt
        }
      })
    }
  }
  for (const { room } of indices.values()) {
    room.memberSessionIds = room.memberSessionIds.filter((id) => seats.get(id) === room.id)
  }
  return { indices, skipped }
}

function placedReplies(
  db: Database,
  room: GroupRoom,
  messages: BotGroupMessage[],
  sink: GroupSink
): BotGroupPostedReply[] {
  const byId = new Map(messages.map((message) => [message.id, message]))
  const anchors = new Set(messages.map((message) => message.sequence))
  const replies: BotGroupPostedReply[] = []
  // Older databases lack reply_tie. Read the position only, never the journal excerpt.
  const tie = db
    .prepare("SELECT 1 FROM pragma_table_info('bot_group_posted_replies') WHERE name='reply_tie'")
    .get()
  const rows = db.prepare(`SELECT operation_id, message_id, after_sequence, reply_order,
    ${tie ? 'reply_tie' : 'NULL'} AS tie FROM bot_group_posted_replies
    WHERE group_id = ? AND thread_id = ? ORDER BY id`)
  for (const row of rows.iterate(room.groupId, room.threadId ?? '')) {
    const turn = byId.get(String(row.message_id))?.turns[0]
    const after = Number(row.after_sequence)
    if (!turn || turn.operationId !== row.operation_id || !anchors.has(after)) {
      sink.warn('incomplete')
      continue
    }
    replies.push({ turn, order: { after, reply: Number(row.reply_order), tie: Number(row.tie) } })
  }
  return replies
}

function claimedImages(directory: string, members: string[]): Set<string> {
  const uploads = new Set<string>()
  for (const file of ['agent-session-domain.db', 'agent-session-journal.db']) {
    const catalog = snapshot(join(directory, file))
    if (!catalog) {
      continue
    }
    try {
      const claims = catalog.prepare(`SELECT 1 FROM sqlite_schema WHERE type='table'
        AND name='agent_session_attachment_claims' AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'`)
      if (!claims.get()) {
        continue
      }
      const query = catalog.prepare(
        'SELECT upload_id FROM agent_session_attachment_claims WHERE session_id = ?'
      )
      for (const id of members) {
        for (const row of query.iterate(id)) {
          uploads.add(String(row.upload_id))
        }
      }
    } finally {
      catalog.close()
    }
  }
  return uploads
}

function archive(directory: string, db: Database, bots: ReadonlyMap<string, string>): GroupArchive {
  const tables = new Set(
    db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'"
      )
      .all()
      .map((row) => row.name)
  )
  const { indices, skipped } = tables.has('bot_groups')
    ? discover(db, bots)
    : { indices: new Map<string, Index>(), skipped: 0 }
  const query = 'SELECT sequence, id, group_id, record FROM bot_group_messages'
  const hasMessages = tables.has('bot_group_messages')
  const damaged = new Set<string>()
  if (hasMessages && indices.size) {
    const allowed = new Set([...indices.values()].map(({ room }) => room.groupId))
    for (const row of db.prepare(`${query} ORDER BY sequence`).iterate()) {
      if (typeof row.group_id !== 'string' || !allowed.has(row.group_id)) {
        continue
      }
      const post = decode(row)
      const entry = post && indices.get(post.threadId ?? post.groupId)
      if (
        !post ||
        !entry ||
        entry.room.groupId !== post.groupId ||
        entry.room.threadId !== post.threadId
      ) {
        damaged.add(String(row.group_id))
        continue
      }
      entry.sequences.push(post.sequence)
      const { room, participants } = entry
      room.updatedAt = Math.max(room.updatedAt, post.createdAt)
      if (post.author.kind === 'guest') {
        participants.add(guestLabel(post.author.name))
      }
      for (const turn of post.turns) {
        participants.add(turn.botName)
        room.updatedAt = Math.max(room.updatedAt, turn.endedAt ?? 0)
      }
      for (const ask of post.remoteAsks ?? []) {
        participants.add(ask.name)
      }
    }
  }
  const rooms = [...indices.values()].map(({ room, participants }) => {
    return {
      ...room,
      participants: [...participants].map((name) => label(name, 'Member')),
      memberSessionIds: [...room.memberSessionIds]
    }
  })
  return {
    rooms,
    skipped,
    close: () => db.close(),
    read(id, output) {
      const warned = new Set<string>()
      const sink: GroupSink = {
        append: (line) => output.append(line),
        warn(code) {
          if (!warned.has(code)) {
            output.warn(code)
          }
          warned.add(code)
        }
      }
      const entry = indices.get(id)
      if (!entry || !hasMessages) {
        return sink.warn('unsupported')
      }
      const { room, sequences } = entry
      if (damaged.has(room.groupId)) {
        sink.warn('incomplete')
      }
      const statement = db.prepare(`${query} WHERE sequence = ?`)
      const messages: BotGroupMessage[] = []
      for (const sequence of sequences) {
        const row = statement.get(sequence)
        const message = row && decode(row)
        if (!message || message.groupId !== room.groupId || message.threadId !== room.threadId) {
          sink.warn('incomplete')
          continue
        }
        messages.push(prepareRoomMessage(message))
      }
      const replies = tables.has('bot_group_posted_replies')
        ? placedReplies(db, room, messages, sink)
        : []
      const claims = messages.some((m) => m.images?.length)
        ? claimedImages(directory, room.memberSessionIds)
        : undefined
      appendRoom(messages, replies, sink, claims)
    }
  }
}

function snapshot(file: string): Database | undefined {
  if (!lstatSync(file, { throwIfNoEntry: false })) {
    return undefined
  }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const entry = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (entry && (!entry.isFile() || entry.nlink !== 1)) {
      throw new Error('Invalid group archive snapshot')
    }
  }
  return new Database(file, { foreignReadOnly: true, fileMustExist: true, timeout: 1000 })
}

export function openGroupArchive(
  snapshotDir: string,
  ownedBots: ReadonlyMap<string, string>
): GroupArchive {
  const db = snapshot(join(snapshotDir, 'orchestration.db'))
  if (!db) {
    return { rooms: [], skipped: 0, read: (_, sink) => sink.warn('unsupported'), close() {} }
  }
  try {
    return archive(snapshotDir, db, ownedBots)
  } catch (error) {
    db.close()
    throw error
  }
}
