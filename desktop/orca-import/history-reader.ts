import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import {
  isAgentSessionId,
  isPersistedAgentSessionObservationRecord
} from '#shared/agent-session/lifecycle/agent-session-record'
import { decodePersistedAgentSessionProviderHandleChain } from '#shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { isAgentSessionPastConversation } from '#shared/agent-session/lifecycle/records/agent-session-record-stored-form'
import {
  JOURNAL_DB_OLDEST_RELEASED_VERSION,
  JOURNAL_DB_SCHEMA_VERSION
} from '../native-chat/agent-session-journal/database/journal-database-schema'
import { JOURNAL_DOMAIN_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import {
  JOURNAL_LEGACY_COMPARE,
  JOURNAL_LEGACY_COPY_DUE,
  prefixEnd,
  revisionHoldsHistory
} from '../native-chat/agent-session-journal/database/journal-legacy-reconcile-marks'
import {
  journalLegacyChatRevision,
  journalLegacyChatRevisionKey,
  journalLegacyConversionSource,
  journalLegacyCopySourceKey,
  journalLegacyFailureKey,
  journalLegacyPendingCopyKey,
  openJournalLegacySourceChecked
} from '../native-chat/agent-session-journal/database/journal-legacy-source'
import { loadAgentSessionStoreTabs } from '../runtime/agent-session/records/agent-session-record-rows'
import Database from '../sqlite/sync-database'
import { readDomainItems, readLegacyItems } from './history-journal'
import { historyLines, type HistoryLines } from './history-lines'
import { ImportFailure } from './import-errors'
import type { HistoryHead, HistoryKey, HistorySink } from './import-types'
import type { SessionPrivacy } from './session-privacy'
import type { TerminalPreviews } from './terminal-previews'

type Stores = { domain?: Database.Database; legacy?: Database.Database }
type Catalog = Map<string, { head: HistoryHead; db: Database.Database }>

// A legacy revision can advance after conversion, or after a chat was deliberately removed.
// Only Orca can decide whether a new copy is needed and settle the original's ownership.
function requireReconciledHistory({ domain, legacy }: Stores): void {
  if (!domain) {
    return
  }
  const outstanding = domain.prepare(
    'SELECT 1 FROM agent_session_store_meta WHERE key>=? AND key<? LIMIT 1'
  )
  for (const prefix of [
    JOURNAL_LEGACY_COMPARE,
    JOURNAL_LEGACY_COPY_DUE,
    journalLegacyPendingCopyKey(''),
    journalLegacyCopySourceKey('')
  ]) {
    if (outstanding.get(prefix, prefixEnd(prefix))) {
      throw new ImportFailure('reconcile')
    }
  }
  if (!legacy) {
    return
  }
  const converted = domain.prepare(
    'SELECT 1 FROM journal_chat_state WHERE session_id=? AND epoch IS NOT NULL'
  )
  const has = domain.prepare('SELECT 1 FROM agent_session_store_meta WHERE key=?')
  const matches = domain.prepare(
    'SELECT 1 FROM agent_session_store_meta WHERE key=? AND value=? COLLATE BINARY'
  )
  const originals = legacy.prepare(`SELECT session_id FROM agent_session_records
    UNION ALL SELECT session_id FROM journal_sessions AS j WHERE NOT EXISTS
    (SELECT 1 FROM agent_session_records AS r WHERE r.session_id=j.session_id)`)
  for (const { session_id: id } of originals.iterate()) {
    if (typeof id !== 'string') {
      continue
    }
    // A failed adoption can record the new revision without retaining the corresponding turns.
    if (has.get(journalLegacyFailureKey(id))) {
      throw new ImportFailure('reconcile')
    }
    const key = journalLegacyChatRevisionKey(id)
    const recorded = has.get(key)
    if (!recorded && !converted.get(id)) {
      continue
    }
    const revision = journalLegacyChatRevision(legacy, id) ?? 'null'
    if (recorded ? !matches.get(key, revision) : revisionHoldsHistory(revision)) {
      throw new ImportFailure('reconcile')
    }
  }
}

function snapshot(directory: string, file: string): string | undefined {
  const path = join(directory, file)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) {
    return undefined
  }
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new ImportFailure('unsafe')
  }
  return path
}

function sessionHead(
  id: unknown,
  json: unknown,
  closed: boolean,
  previews?: TerminalPreviews,
  privacy?: SessionPrivacy
): HistoryHead | undefined {
  if (!isAgentSessionId(id) || typeof json !== 'string') {
    return undefined
  }
  let record: unknown
  try {
    record = JSON.parse(json)
  } catch {
    return undefined
  }
  privacy?.observe(id, record)
  if (!isPersistedAgentSessionObservationRecord(record) || record.sessionId !== id) {
    return undefined
  }
  if (previews?.size) {
    const links = decodePersistedAgentSessionProviderHandleChain(record.providerHandleChain)
    if (!links) {
      previews.clear()
    }
    for (const { handle } of links ?? []) {
      previews.delete(handle.nativeId.trim().toLowerCase())
    }
    if (record.pastConversations !== undefined) {
      if (
        !Array.isArray(record.pastConversations) ||
        !record.pastConversations.every(isAgentSessionPastConversation)
      ) {
        previews.clear()
      } else {
        for (const past of record.pastConversations) {
          previews.delete(past.nativeId.trim().toLowerCase())
        }
      }
    }
  }
  const { workspaceId, executionHostId, wslDistro } = record.location
  if ([workspaceId, executionHostId, wslDistro].some((value) => value?.includes('\0'))) {
    return undefined
  }
  const parent = record.forkedFrom?.sessionId
  return {
    sessionId: id,
    workspaceId,
    executionHostId,
    wslDistro,
    provider: record.provider,
    title: record.conversationName?.trim() || record.provider,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    closed,
    ...(isAgentSessionId(parent) && parent !== id ? { forkedFrom: parent } : {})
  }
}

function accepts(sink: HistorySink, key: HistoryKey): boolean {
  const { sessionId, workspaceId, executionHostId, wslDistro } = key
  return sink.accepts({ sessionId, workspaceId, executionHostId, wslDistro })
}

function sameScope(a: HistoryKey, b: HistoryKey): boolean {
  return (
    a.workspaceId === b.workspaceId &&
    a.executionHostId === b.executionHostId &&
    a.wslDistro === b.wslDistro
  )
}

const RECORD_COLUMNS = `session_id, CASE WHEN octet_length(record_json)<=16777216 THEN record_json END AS record_json`

function indexedHead(db: Database.Database, id: string): HistoryHead | undefined {
  const row = db
    .prepare(`SELECT ${RECORD_COLUMNS} FROM agent_session_records WHERE session_id=?`)
    .get(id)
  return sessionHead(id, row?.record_json, false)
}

function readSession(
  stores: Stores,
  catalog: Database.Database,
  head: HistoryHead,
  admitted: ReadonlySet<string>,
  lines: HistoryLines
): void {
  const { domain, legacy } = stores
  let id = head.sessionId
  let pending = false
  if (domain && catalog === domain) {
    const state = domain
      .prepare('SELECT workspace_id, epoch FROM journal_chat_state WHERE session_id=?')
      .get(id)
    if (state && state.workspace_id !== head.workspaceId) {
      lines.warn('unsupported')
      return
    }
    if (state && state.epoch !== null) {
      if (typeof state.epoch !== 'string' || !state.epoch) {
        lines.warn('unsupported')
        return
      }
      readDomainItems(domain, id, state.epoch, lines)
      return
    }
    if (!legacy) {
      if (state) {
        lines.warn('incomplete')
      }
      return
    }
    pending = !!state
    id = journalLegacyConversionSource(domain, id)
  }
  if (!legacy) {
    return
  }
  const source = legacy
    .prepare('SELECT workspace_id FROM journal_sessions WHERE session_id=?')
    .get(id)
  if (!source) {
    if (pending) {
      lines.warn('incomplete')
    }
    return
  }
  // A frozen legacy copy may have its own id. Verify the original independently before replay.
  const original = catalog === legacy ? head : indexedHead(legacy, id)
  if (
    !admitted.has(id) ||
    !original ||
    !sameScope(head, original) ||
    source.workspace_id !== head.workspaceId
  ) {
    lines.warn('unsupported')
    return
  }
  readLegacyItems(legacy, id, lines)
}

function readCatalog(
  stores: Stores,
  db: Database.Database,
  sink: HistorySink,
  catalog: Catalog,
  previews?: TerminalPreviews,
  privacy?: SessionPrivacy
): void {
  const domain = db !== stores.domain ? stores.domain : undefined
  const tabs = loadAgentSessionStoreTabs(db)
  const rows = db.prepare(`SELECT ${RECORD_COLUMNS} FROM agent_session_records ORDER BY rowid`)
  for (const row of rows.iterate()) {
    const id = row.session_id
    // Retired records and chats in other profiles can still own a provider identity.
    const closed =
      typeof id === 'string' &&
      tabs?.backgroundBackfilled === true &&
      !tabs.tabIdFor(id) &&
      !tabs.isInBackground(id)
    const head = sessionHead(id, row.record_json, closed, previews, privacy)
    if (privacy && typeof id === 'string' && db === stores.domain && stores.legacy) {
      privacy.link(journalLegacyConversionSource(db, id), id)
    }
    if (!head) {
      previews?.clear()
    }
    // Reconciled above. Retired records stay deleted at the same legacy revision.
    if (
      domain &&
      typeof id === 'string' &&
      (domain.prepare('SELECT 1 FROM agent_session_records WHERE session_id=?').get(id) ||
        domain
          .prepare('SELECT 1 FROM agent_session_store_meta WHERE key=?')
          .get(journalLegacyChatRevisionKey(id)))
    ) {
      continue
    }
    if (!head) {
      if (typeof id === 'string') {
        privacy?.denied.add(id)
      }
      sink.warn('unsupported')
      continue
    }
    catalog.set(head.sessionId, { head, db })
  }
  if (
    previews?.size &&
    db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='agent_session_past_conversations'"
      )
      .get()
  ) {
    for (const row of db
      .prepare('SELECT native_id FROM agent_session_past_conversations')
      .iterate()) {
      if (typeof row.native_id !== 'string' || !row.native_id.trim()) {
        previews.clear()
        break
      }
      previews.delete(row.native_id.trim().toLowerCase())
    }
  }
}

// A journal without an ownership record is never imported. Count it exactly once, even
// with healthy chats alongside it or with a matching row in the other generation.
function warnOrphans(stores: Stores, sink: HistorySink, previews?: TerminalPreviews) {
  const seen = new Set<unknown>()
  const holds = [stores.domain, stores.legacy].map((db) =>
    db?.prepare('SELECT 1 FROM agent_session_records WHERE session_id=?')
  )
  const retired = stores.domain?.prepare('SELECT 1 FROM agent_session_store_meta WHERE key=?')
  for (const db of [stores.domain, stores.legacy]) {
    if (!db) {
      continue
    }
    const table = db === stores.domain ? 'journal_chat_state' : 'journal_sessions'
    const rows = db.prepare(`SELECT session_id FROM ${table} AS j WHERE NOT EXISTS (
      SELECT 1 FROM agent_session_records AS r WHERE r.session_id=j.session_id)`)
    for (const { session_id: id } of rows.iterate()) {
      if (
        seen.has(id) ||
        (typeof id === 'string' &&
          (holds.some((query) => query?.get(id)) || retired?.get(journalLegacyChatRevisionKey(id))))
      ) {
        continue
      }
      seen.add(id)
      previews?.clear()
      sink.warn('unsupported')
    }
  }
}

/** Only the importer's private, consistent snapshots. Never run a profile migration here. */
export function readHistory(
  directory: string,
  sink: HistorySink,
  previews?: TerminalPreviews,
  privacy?: SessionPrivacy
): void {
  const files: Stores = {}
  try {
    const current = snapshot(directory, 'agent-session-domain.db')
    const original = snapshot(directory, 'agent-session-journal.db')
    if (current) {
      files.domain = new Database(current, { foreignReadOnly: true, fileMustExist: true })
      const version = Number(files.domain.pragma('user_version', { simple: true }))
      if (version < 1 || version > JOURNAL_DOMAIN_SCHEMA_VERSION) {
        throw new ImportFailure('invalid')
      }
    }
    if (original) {
      // Orca supplies TEMP-only compatibility tables for optional fields from older releases.
      const { source, missing } = openJournalLegacySourceChecked(original)
      files.legacy = source
      source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
      const version = Number(source.pragma('user_version', { simple: true }))
      if (
        missing.length ||
        version < JOURNAL_DB_OLDEST_RELEASED_VERSION ||
        version > JOURNAL_DB_SCHEMA_VERSION
      ) {
        throw new ImportFailure('invalid')
      }
    }
    requireReconciledHistory(files)
    // Catalog warnings have no owning thread. Report them before the first start().
    const catalog: Catalog = new Map()
    if (files.domain) {
      readCatalog(files, files.domain, sink, catalog, previews, privacy)
    }
    if (files.legacy) {
      readCatalog(files, files.legacy, sink, catalog, previews, privacy)
    }
    warnOrphans(files, sink, previews)
    if (privacy) {
      for (const { head } of catalog.values()) {
        privacy.assign(head)
      }
      privacy.finish()
    }
    const admitted = new Set<string>()
    for (const { head, db } of catalog.values()) {
      if (!accepts(sink, head)) {
        continue
      }
      admitted.add(head.sessionId)
      if (head.forkedFrom) {
        const parent = catalog.get(head.forkedFrom)
        if (!admitted.has(head.forkedFrom) || !parent || !sameScope(head, parent.head)) {
          delete head.forkedFrom
        }
      }
      sink.start(head)
      const claims = db.prepare(
        'SELECT 1 FROM agent_session_attachment_claims WHERE upload_id=? AND session_id=?'
      )
      const lines = historyLines(sink, (uploadId) => !!claims.get(uploadId, head.sessionId))
      readSession(files, db, head, admitted, lines)
      lines.finish()
    }
  } finally {
    try {
      files.legacy?.close()
    } finally {
      files.domain?.close()
    }
  }
}
