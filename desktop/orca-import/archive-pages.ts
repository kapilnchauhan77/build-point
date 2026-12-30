import type {
  ArchivePage,
  ArchiveQuery,
  ImportedMessage,
  ImportedThread
} from '#shared/build-point/orca-archive'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { normalizeAgentSessionConversationName } from '#shared/agent-session/conversation-naming/agent-session-conversation-name'
import { sliceAtGraphemeCodeUnitLimit } from '#shared/text/surrogate-safe-text-slice'
import { ImportFailure } from './import-errors'

type ListQuery = Extract<ArchiveQuery, { action: 'list' }>
type MessagesQuery = Extract<ArchiveQuery, { action: 'messages' }>
type Store = Database.Database
const fold = (s: string) => s.normalize('NFC').toLowerCase()

function excerpt(text: string, search: string): string {
  const source = text.normalize('NFC')
  const index = Math.max(0, source.toLowerCase().indexOf(search))
  const from = Math.max(0, index - 52)
  const to = Math.min(source.length, index + search.length + 85)
  const slice = source.slice(from, to).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '')
  return (from ? '…' : '') + slice.replace(/\s+/g, ' ').trim() + (to < source.length ? '…' : '')
}

// Older one-time imports have the same columns. Use the first dialogue row of
// this archive only. Never fall through to a later answer, subagent or file.
function promptPreview(row: SqliteRow | undefined): string | undefined {
  if (
    row?.role !== 'user' ||
    row.author !== '' ||
    row.part !== 0 ||
    typeof row.prefix !== 'string'
  ) {
    return
  }
  const first = row.prefix.trimStart().split(/[\r\n\u2028\u2029]/, 1)[0]
  const line = normalizeAgentSessionConversationName(first)
  // Avoid structured wrappers, bot setup, paths and obvious credential-like lines.
  if (
    !line ||
    !/^\p{L}/u.test(line) ||
    /^(?:Orca:|Build Point:|Previous conversation from )/i.test(line) ||
    /[=<>@/\\]|[a-z0-9_-]{40}|\b(?:bearer|password|token|secret|api[ _-]?key|private key)\b/i.test(
      line
    )
  ) {
    return
  }
  const short = sliceAtGraphemeCodeUnitLimit(line, 85).trimEnd()
  return short ? (short.length < line.length ? `${short}…` : short) : undefined
}

function threadList(db: Store, request: ListQuery): ArchivePage {
  const needle = fold(request.query.trim())
  const rows = db.prepare('SELECT * FROM threads ORDER BY updatedAt DESC, id DESC')
  // One indexed row per provider-only title. With no search, limit lookups to
  // the displayed page. A search can also match the normalized preview itself.
  const opening = db.prepare(`SELECT role, author, part, substr(text, 1, 240) AS prefix
    FROM messages WHERE thread=? AND role IN ('user','assistant') ORDER BY id LIMIT 1`)
  const results: ImportedThread[] = []
  let offset = request.offset
  // Extend the beginning of a continuation with the tail of the same message.
  // Search can span chunks, but never two separate messages.
  const body = `CASE WHEN m.part=1 THEN COALESCE(
      (SELECT substr(prev.text, -400) FROM messages prev WHERE prev.id=m.id-1 AND prev.thread=m.thread),
      '') || m.text ELSE m.text END`
  const ascii = Buffer.byteLength(needle, 'utf8') === needle.length
  if (!ascii) {
    // SQLite's built-in lower() handles ASCII only. This connection serves just one request.
    db.function('bp_casefold', (value) => fold(String(value)))
  }
  const normalize = ascii ? 'lower' : 'bp_casefold'
  const find = needle
    ? db.prepare(`SELECT m.id, ${body} AS body FROM messages m
        WHERE m.thread=? AND instr(${normalize}(${body}), ?) > 0
        ORDER BY m.id DESC LIMIT 1`)
    : undefined
  for (const row of rows.iterate()) {
    const id = Number(row.id)
    const title = String(row.title)
    const project = String(row.project)
    const provider = String(row.provider)
    const hit = find?.get(id, needle)
    const matches = !needle || hit || fold([title, project, provider].join(' ')).includes(needle)
    const firstPrompt =
      !row.room && title === provider && (!matches || !offset)
        ? promptPreview(opening.get(id))
        : undefined
    if (!matches && (!firstPrompt || !fold(firstPrompt).includes(needle))) {
      continue
    }
    if (offset > 0) {
      offset--
      continue
    }
    if (results.length === 50) {
      return { action: 'list', more: true, results }
    }
    results.push({
      id,
      title,
      ...(firstPrompt ? { firstPrompt } : {}),
      project,
      provider,
      updatedAt: Number(row.updatedAt),
      closed: !!row.closed,
      room: !!row.room,
      incomplete: !!row.incomplete,
      count: Number(row.count),
      ...(hit
        ? { match: { message: Number(hit.id), snippet: excerpt(String(hit.body), needle) } }
        : {})
    })
  }
  return { action: 'list', more: false, results }
}

function messageRow(row: SqliteRow): ImportedMessage {
  return {
    id: Number(row.id),
    text: String(row.text),
    part: !!row.part,
    author: String(row.author),
    role:
      row.role === 'user' || row.role === 'assistant' || row.role === 'tool' ? row.role : 'system',
    time: Number(row.time),
    attachments: []
  }
}

// Continue uses recent dialogue even when viewing an old hit or after a long tool log.
// A full storage chunk exceeds the draft budget, so 16 rows always suffice for 16 messages.
function draftMessages(db: Store, thread: number) {
  const query = db.prepare(`SELECT * FROM messages WHERE thread=? AND role IN ('user','assistant')
    ORDER BY id DESC LIMIT 16`)
  const messages: ImportedMessage[] = []
  let available = 14_000
  for (const row of query.iterate(thread)) {
    const line = messageRow(row)
    const head = messages[0]
    if (line.text.length > available) {
      line.text = line.text.slice(-available).replace(/^[\udc00-\udfff]/, '')
      available = 0
    } else {
      available -= line.text.length
    }
    if (head?.part && head.id === line.id + 1) {
      line.text += head.text
      messages.shift()
    }
    line.part = !!row.part && available > 0
    messages.unshift(line)
    if (!available) {
      break
    }
  }
  return messages
}

function threadMessages(db: Store, request: MessagesQuery): ArchivePage {
  const { thread, before, around } = request
  let after = request.after
  if (around) {
    if (!db.prepare('SELECT 1 FROM messages WHERE thread=? AND id=?').get(thread, around)) {
      throw new ImportFailure('archive')
    }
    const previous = db
      .prepare(`SELECT id FROM messages WHERE thread=? AND id <= ?
      ORDER BY id DESC LIMIT 1 OFFSET 20`)
      .get(thread, around)
    after = Number(previous?.id ?? 0)
  }
  const rows =
    after !== undefined
      ? db
          .prepare('SELECT * FROM messages WHERE thread=? AND id > ? ORDER BY id LIMIT 40')
          .all(thread, after)
      : db
          .prepare('SELECT * FROM messages WHERE thread=? AND id < ? ORDER BY id DESC LIMIT 40')
          .all(thread, before || Number.MAX_SAFE_INTEGER)
          .toReversed()
  const files = db.prepare('SELECT id, name FROM attachments WHERE message=? ORDER BY id')
  const results = rows.map((row) => {
    const message = messageRow(row)
    message.attachments = files
      .all(message.id)
      .map((f) => ({ id: Number(f.id), name: String(f.name) }))
    return message
  })
  const first = results[0]?.id
  const last = results.at(-1)?.id
  const more =
    !!first &&
    !!db.prepare('SELECT 1 FROM messages WHERE thread=? AND id<? LIMIT 1').get(thread, first)
  const newer =
    !!last &&
    !!db.prepare('SELECT 1 FROM messages WHERE thread=? AND id>? LIMIT 1').get(thread, last)
  return {
    action: 'messages',
    more,
    newer,
    results,
    ...(!before && !request.after ? { recent: draftMessages(db, thread) } : {})
  }
}

export function readArchivePage(db: Store, request: ArchiveQuery): ArchivePage {
  return request.action === 'list' ? threadList(db, request) : threadMessages(db, request)
}
