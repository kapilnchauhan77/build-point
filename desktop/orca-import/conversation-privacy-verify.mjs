import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const owner = { kind: 'owner' }
const person = {
  kind: 'person',
  source: 'slack',
  role: 'owner',
  workspaceId: null,
  name: 'A "quoted" name: one',
  placeKind: 'direct_message',
  viaAccount: 'owner-account',
  userId: 'Owner'
}
const member = { ...person, source: 'orca', role: 'member' }

export function verifyConversationPrivacy(api, work) {
  const fresh = () => mkdtempSync(join(work, 'conversation-test-'))
  const database = (dir) => join(dir, 'orchestration.db')
  const read = (dir) => api.readPrivateConversations(dir)
  function seed(sql, fill) {
    const dir = fresh()
    const db = new DatabaseSync(database(dir))
    try {
      db.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; BEGIN')
      db.exec(sql)
      fill?.(db)
      db.exec('COMMIT')
    } finally {
      db.close()
    }
    return dir
  }
  const empty = fresh()
  assert.deepEqual(read(empty), new Set(), 'No orchestration store')
  const legacy = seed('CREATE TABLE unrelated (id TEXT)')
  assert.deepEqual(read(legacy), new Set(), 'Store predates conversation ownership')
  const old = seed(
    'CREATE TABLE bot_conversation_acts_for (session_id TEXT PRIMARY KEY, acts_for TEXT NOT NULL)',
    (db) => {
      const insert = db.prepare('INSERT INTO bot_conversation_acts_for VALUES (?, ?)')
      insert.run('older-public', JSON.stringify([person]))
      insert.run('older-secret', JSON.stringify([member]))
    }
  )
  assert.deepEqual(read(old), new Set(['older-secret']), 'Old acts-for without list_holder')

  // The private input copies the WAL and regenerates its own shared-memory
  // index. A new restriction may only exist in the committed sidecar.
  const frozen = fresh()
  const writer = new DatabaseSync(database(old))
  try {
    writer.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
      INSERT INTO bot_conversation_acts_for VALUES ('private-wal','[{"kind":"unknown"}]')`)
    for (const suffix of ['', '-wal']) {
      copyFileSync(`${database(old)}${suffix}`, `${database(frozen)}${suffix}`)
    }
  } finally {
    writer.close()
  }
  assert.deepEqual(read(frozen), new Set(['older-secret', 'private-wal']))

  const excluded = new Set()
  const current = seed(
    `CREATE TABLE bot_conversation_acts_for (
      session_id TEXT PRIMARY KEY, acts_for TEXT NOT NULL, triggered_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), list_holder TEXT COLLATE NOCASE,
      automation_id TEXT
    )`,
    (db) => {
      const insert = db.prepare(`INSERT INTO bot_conversation_acts_for
        (session_id,acts_for,list_holder) VALUES (?,?,?)`)
      insert.run('direct-owner', JSON.stringify([owner]), null)
      insert.run('listed-owner', JSON.stringify([person]), 'owner')
      insert.run(
        'all-owners',
        JSON.stringify([owner, person, { ...person, source: 'github' }], null, 2),
        null
      )
      function deny(id, requests, list = null) {
        excluded.add(id)
        insert.run(id, Array.isArray(requests) ? JSON.stringify(requests) : requests, list)
      }
      deny('teammate-only', [member])
      deny('teammate-owner-tab', [member], 'owner')
      deny('mixed-askers', [owner, member])
      deny('owner-in-their-home', [owner], 'teammate:bot:member')
      deny('case-sensitive', [owner], 'OWNER')
      deny('unknown-list', [owner], 'future')
      deny('empty-list', [owner], '')
      deny('unknown-asker', [{ kind: 'unknown' }])
      deny('future-asker', [{ ...owner, shared: true }])
      deny('future-source', [{ ...person, source: 'future' }])
      deny('future-place', [{ ...person, placeKind: 'future' }])
      deny('null-person-role', [{ ...person, role: null }])
      deny('missing-person', [{ kind: 'person', role: 'owner' }])
      deny('empty-person', [{ ...person, userId: '   ' }])
      deny('malformed-person', [{ ...person, workspaceId: [] }])
      deny('mixed-malformed', [person, null])
      deny('empty-askers', [])
      deny('invalid-askers', '[{')
      deny('invalid-record', JSON.stringify(owner))
      deny('repeated-field', '[{"kind":"unknown","kind":"owner"}]')
      deny('binary-owner', Buffer.from(JSON.stringify([owner])))
      deny('oversized-record', JSON.stringify([owner]) + ' '.repeat(64 * 1024))
      deny(
        'oversized-array',
        Array.from({ length: 129 }, () => ({ ...owner }))
      )
    }
  )
  const original = readFileSync(database(current))
  assert.deepEqual(read(current), excluded, 'Only strict owner-only records on a host list survive')
  assert.deepEqual(
    readFileSync(database(current)),
    original,
    'No migration or writes to the snapshot'
  )

  const duplicate = seed(`CREATE TABLE bot_conversation_acts_for (session_id TEXT, acts_for TEXT);
    INSERT INTO bot_conversation_acts_for VALUES
      ('ambiguous-id','[{"kind":"owner"}]'), ('ambiguous-id','[{"kind":"owner"}]')`)
  assert.deepEqual(read(duplicate), new Set(['ambiguous-id']))
  const invalid = [
    'CREATE VIEW bot_conversation_acts_for AS SELECT 1 AS session_id, 2 AS acts_for',
    'CREATE TABLE bot_conversation_acts_for(session_id TEXT, sharing TEXT)',
    'CREATE TABLE bot_conversation_acts_for(session_id TEXT, acts_for BLOB)',
    'CREATE TABLE bot_conversation_acts_for(session_id TEXT, acts_for TEXT, future_acl TEXT)',
    'CREATE TABLE bot_conversation_acts_for(session_id TEXT, acts_for TEXT, automation_id TEXT)',
    `CREATE TABLE bot_conversation_acts_for(session_id TEXT, acts_for TEXT,
      list_holder TEXT GENERATED ALWAYS AS ('owner'))`,
    `CREATE TABLE bot_conversation_acts_for(session_id TEXT, acts_for TEXT);
      INSERT INTO bot_conversation_acts_for VALUES (NULL, '[]')`
  ]
  for (const sql of invalid) {
    const dir = seed(sql)
    assert.throws(() => read(dir), { code: 'invalid' })
  }
  const corrupt = fresh()
  writeFileSync(database(corrupt), 'Invalid database')
  assert.throws(() => read(corrupt), { code: 'invalid' })
  const linked = fresh()
  symlinkSync(database(current), database(linked))
  assert.throws(() => read(linked), { code: 'unsafe' })
  symlinkSync(database(current), `${database(legacy)}-shm`)
  assert.throws(() => read(legacy), { code: 'unsafe' })
}
