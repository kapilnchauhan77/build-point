import { join } from 'node:path'
import { z } from 'zod'
import { isAgentSessionId } from '#shared/agent-session/identity/agent-session-id'
import { actsForOwner } from '#shared/bots/access/bot-acts-for'
import { CONNECTOR_ASKER_PLACE_KINDS } from '#shared/connector-asker-contract'
import { CONNECTOR_SOURCES } from '#shared/connectors/external-conversation-link'
import Database from '../sqlite/sync-database'
import { ImportFailure } from './import-errors'
import { FrozenInput } from './read-snapshot'

const MAX_ROWS = 250_000
const MAX_RECORD_BYTES = 64 * 1024
const MAX_TOTAL_BYTES = 128 * 1024 * 1024

// Validate the recorded identity before applying Orca's all-owner rule. A new
// field or kind might qualify that rule, so an older importer cannot ignore it.
const text = z
  .string()
  .min(1)
  .max(1024)
  .refine((s) => Boolean(s.trim()) && !/[\0\r\n]/.test(s))
const asker = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('owner') }),
  z.strictObject({
    kind: z.literal('person'),
    source: z.enum([...CONNECTOR_SOURCES, 'orca'] as const),
    userId: text,
    name: text.optional(),
    workspaceId: text.nullable(),
    role: z.enum(['owner', 'member']).nullable(),
    placeKind: z.enum(CONNECTOR_ASKER_PLACE_KINDS).optional(),
    viaAccount: text.optional()
  })
])

function ownerOnly(raw: unknown): boolean {
  if (typeof raw !== 'string') {
    return false
  }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return false
  }
  if (!Array.isArray(value) || !value.length || value.length > 128) {
    return false
  }
  let fields = 0
  for (const item of value) {
    const result = asker.safeParse(item)
    if (!result.success || !actsForOwner([result.data])) {
      return false
    }
    fields += Object.keys(result.data).length
  }
  // JSON.parse keeps only the last duplicate field. With a validated flat
  // array every colon outside a string must correspond to one surviving key.
  return raw.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1 === fields
}

const knownColumns = new Set([
  'session_id',
  'acts_for',
  'triggered_by',
  'created_at',
  'list_holder',
  'automation_id'
])

function privateRoots(db: Database): Set<string> {
  const denied = new Set<string>()
  const table = db.prepare("PRAGMA main.table_list('bot_conversation_acts_for')").get()
  if (!table) {
    return denied
  }
  if (
    table.type !== 'table' ||
    table.name !== 'bot_conversation_acts_for' ||
    Number(table.ncol) > knownColumns.size
  ) {
    throw new ImportFailure('invalid')
  }
  const columns = db.prepare("PRAGMA main.table_xinfo('bot_conversation_acts_for')").all()
  const names = new Set(columns.map((column) => column.name))
  if (
    !names.has('session_id') ||
    !names.has('acts_for') ||
    (names.has('automation_id') && !names.has('list_holder')) ||
    columns.some(
      (column) =>
        column.type !== 'TEXT' ||
        column.hidden !== 0 ||
        typeof column.name !== 'string' ||
        !knownColumns.has(column.name)
    )
  ) {
    throw new ImportFailure('invalid')
  }

  // Older stores predate list_holder. Never load unrelated automation details
  // or a teammate's list key, and bound values before they cross into JS.
  const ownerList = names.has('list_holder')
    ? "list_holder IS NULL OR (octet_length(list_holder) = 5 AND list_holder COLLATE BINARY = 'owner')"
    : '1'
  const query = db.prepare(`SELECT
    CASE WHEN typeof(session_id) = 'text' AND octet_length(session_id) <= 128
      THEN session_id END AS id,
    CASE WHEN (${ownerList}) AND typeof(acts_for) = 'text' AND octet_length(acts_for) <= ?
      THEN acts_for END AS askers
    FROM main.bot_conversation_acts_for NOT INDEXED LIMIT ?`)
  const seen = new Set<string>()
  let remaining = MAX_ROWS
  let budget = MAX_TOTAL_BYTES
  for (const row of query.iterate(MAX_RECORD_BYTES, MAX_ROWS + 1)) {
    if (!isAgentSessionId(row.id)) {
      throw new ImportFailure('invalid')
    }
    budget -= typeof row.askers === 'string' ? Buffer.byteLength(row.askers) : 0
    remaining--
    if (budget < 0 || remaining < 0) {
      throw new ImportFailure('large')
    }
    if (seen.has(row.id) || !ownerOnly(row.askers)) {
      denied.add(row.id)
    }
    seen.add(row.id)
  }
  return denied
}

// These are bare /clear roots. Successors are linked by conversationCommand
// in the session store, never by invoking the running orchestration service.
export function readPrivateConversations(snapshotDir: string): Set<string> {
  try {
    const file = join(snapshotDir, 'orchestration.db')
    const snapshot = new FrozenInput(snapshotDir)
    snapshot.watchDatabase(file)
    snapshot.track(`${file}-shm`)
    if (!snapshot.track(file)) {
      return new Set()
    }
    const db = new Database(file, { foreignReadOnly: true, fileMustExist: true, timeout: 1000 })
    try {
      return privateRoots(db)
    } finally {
      db.close()
    }
  } catch (error) {
    throw error instanceof ImportFailure ? error : new ImportFailure('invalid')
  }
}
