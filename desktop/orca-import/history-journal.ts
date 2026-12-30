import { zstdDecompressSync } from 'node:zlib'
import { compareAgentJournalItems } from '#shared/agent-session/journal/agent-session-journal-position'
import { isAdmissibleAgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-schemas'
import type { AgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-types'
import { memoryJournalMap } from '../native-chat/agent-session-journal/in-memory/journal-memory-collections'
import { journalInputPresentationMember } from '../native-chat/agent-session-journal/input-order/journal-input-obligations'
import {
  FORMAT_ZSTD_JSON,
  journalStoredOutputMarker,
  MAX_STORED_TEXT_BYTES
} from '../native-chat/agent-session-journal/output/journal-stored-output'
import { restoreJournal } from '../native-chat/agent-session-journal/replay/journal-open'
import {
  hasJournalTextTailTable,
  hydrateJournalTextTail
} from '../native-chat/agent-session-journal/text-tail/journal-text-tail'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type { HistoryLines } from './history-lines'

const MAX_ITEM_BYTES = 32 * 1024 * 1024

/** Decode just the stored text, keeping corrupt JSON fragments out of diagnostic logs. */
function decodeItem(row: SqliteRow): AgentJournalRenderItem | undefined {
  if (typeof row.payload_json !== 'string') {
    return undefined
  }
  try {
    const item: unknown = JSON.parse(row.payload_json)
    if (
      !isAdmissibleAgentJournalRenderItem(item) ||
      item.itemId !== row.item_id ||
      item.sequence !== row.sequence ||
      (item.sequenceIndex ?? 0) !== row.sequence_index
    ) {
      return undefined
    }
    const stored = journalStoredOutputMarker(item)
    if (stored) {
      const blob = row.output_blob
      if (!(blob instanceof Uint8Array) || blob.length < 2 || blob[0] !== FORMAT_ZSTD_JSON) {
        return undefined
      }
      const bytes = zstdDecompressSync(blob.subarray(1), {
        maxOutputLength: 6 * MAX_STORED_TEXT_BYTES + 2
      })
      const text: unknown = JSON.parse(bytes.toString('utf8'))
      if (typeof text !== 'string') {
        return undefined
      }
      const length = Buffer.byteLength(text)
      const { payload, marker } = stored
      if (
        length > MAX_STORED_TEXT_BYTES ||
        (marker.truncated ? length > payload.byteLength : length !== payload.byteLength)
      ) {
        return undefined
      }
      payload.head = text
      payload.truncated = marker.truncated
    }
    return item
  } catch {
    // Only decoding runs here. SQLite and sink failures propagate outside this boundary.
    return undefined
  }
}

/** Cursor streams the entire visible epoch, including ties across presentation page boundaries. */
export function readDomainItems(
  db: Database.Database,
  sessionId: string,
  epoch: string,
  lines: HistoryLines
): void {
  const prefix = [sessionId, epoch] as const
  const blob = db
    .prepare("SELECT 1 FROM pragma_table_info('journal_items') WHERE name='output_blob'")
    .get()
  const rows = db.prepare(`SELECT item_id, sequence, sequence_index,
    CASE WHEN octet_length(payload_json)<=? THEN payload_json END AS payload_json,
    ${blob ? 'CASE WHEN octet_length(output_blob)<=? THEN output_blob END' : 'NULL'} AS output_blob
    FROM journal_items WHERE session_id=? AND epoch=? AND hidden=0
    ORDER BY sequence, sequence_index, ordinal`)
  const limits = blob ? [MAX_ITEM_BYTES, MAX_ITEM_BYTES] : [MAX_ITEM_BYTES]
  for (const row of rows.iterate(...limits, ...prefix)) {
    const item = decodeItem(row)
    if (!item) {
      lines.warn('incomplete')
      continue
    }
    if (
      item.body.kind === 'message' &&
      item.body.role === 'assistant' &&
      hasJournalTextTailTable(db)
    ) {
      const size = db
        .prepare(`SELECT sum(octet_length(text)) AS bytes, count(*) AS rows FROM journal_text_tail
        WHERE session_id=? AND epoch=? AND item_id=? AND seq>?`)
        .get(...prefix, item.itemId, item.revision)
      if (!size?.rows) {
        lines.item(item)
        continue
      }
      if (Number(size.bytes) > MAX_ITEM_BYTES || Number(size.rows) > 65536) {
        lines.warn('incomplete')
        lines.item(item)
        continue
      }
      lines.item(hydrateJournalTextTail(db, prefix, item))
    } else {
      lines.item(item)
    }
  }
}

/** Legacy journal_rows are mutations. Orca's replay resolves superseded rows and removed turns. */
export function readLegacyItems(
  db: Database.Database,
  sessionId: string,
  lines: HistoryLines
): void {
  const loaded = restoreJournal(db, sessionId)
  if (!loaded || loaded.newer || loaded.damage) {
    lines.warn(loaded?.newer ? 'unsupported' : 'incomplete')
    return
  }
  const { state } = loaded
  const items = [...memoryJournalMap(state.items).values()].sort(compareAgentJournalItems)
  for (const item of items) {
    if (journalInputPresentationMember(state, item.itemId)) {
      lines.item(item)
    }
  }
}
