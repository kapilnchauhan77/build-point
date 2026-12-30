import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Same epoch and record ID in both stores. A downgrade adds an answer to the old file.
export function verifyLegacySnapshot(api, seed) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'bp-legacy-snapshot-'))
  try {
    const files = seed(api, dir)
    const [current, original] = files
    const edit = (file, action) => {
      const db = new api.Database(file)
      try {
        action(db)
      } finally {
        db.close()
      }
    }
    const meta = (key, value) =>
      edit(current, (db) => {
        if (value === undefined) {
          db.prepare('DELETE FROM agent_session_store_meta WHERE key=?').run(key)
        } else {
          db.prepare('INSERT OR REPLACE INTO agent_session_store_meta VALUES(?,?)').run(key, value)
        }
      })
    const read = (reject = false, available = files) => {
      const bytes = available.map((file) => readFileSync(file))
      const seen = new Map()
      let lines
      const readAll = () =>
        api.readHistory(dir, {
          accepts: () => true,
          start(head) {
            lines = []
            seen.set(head.sessionId, lines)
          },
          append(line) {
            lines.push(line.text)
          },
          warn() {}
        })
      if (reject) {
        assert.throws(readAll, (e) => e.code === 'reconcile')
        assert.equal(seen.size, 0)
      } else {
        readAll()
      }
      assert.deepEqual(
        available.map((file) => readFileSync(file)),
        bytes
      )
      return seen
    }
    const id = 'session-example'
    const retired = 'session-archived'
    const base = '["e1",3,null,null]'
    const revision = `journal.legacy-revision:${id}`
    meta(`journal.legacy-revision:${retired}`, base)
    const before = read()
    assert(!before.has(retired))
    assert(before.get(id).includes('hello world'))
    assert.deepEqual(before.get('session-legacy'), ['archive'])
    renameSync(current, `${current}.aside`)
    assert.deepEqual(read(false, [original]).get(id), ['archive'])
    renameSync(`${current}.aside`, current)
    renameSync(original, `${original}.aside`)
    assert.deepEqual(read(false, [current]).get(id), before.get(id))
    meta(`journal.legacy-pending-copy:${id}`, 'session-copy')
    read(true, [current])
    meta(`journal.legacy-pending-copy:${id}`)
    renameSync(`${original}.aside`, original)
    const append = (chat) =>
      edit(original, (db) =>
        api.insertJournalRow(db, chat, {
          v: 2,
          epoch: 'e1',
          fence: 1,
          ts: 20,
          seq: 4,
          kind: 'item',
          revision: 1,
          itemId: 'extra',
          body: {
            kind: 'message',
            role: 'assistant',
            blocks: [{ type: 'text', text: 'older turn' }]
          }
        })
      )
    append(id)
    read(true)
    meta(revision)
    read(true) // converted before baseline tracking, needs comparison
    const latest = '["e1",4,null,null]'
    meta(revision, latest)
    for (const [key, value] of [
      [`journal.legacy-compare:${id}`, latest],
      [`journal.legacy-copy-due:${id}`, latest],
      [`journal.legacy-pending-copy:${id}`, 'session-copy'],
      ['journal.legacy-copy-source:session-copy', id],
      [`journal.legacy-failed:${id}`, JSON.stringify({ revision: latest, error: 'failed' })]
    ]) {
      meta(key, value)
      read(true)
      meta(key)
    }
    // A settled copy has its own epoch. Deleting an unchanged original stays respected.
    edit(current, (db) => {
      const copy = 'session-copy'
      const record = api.agentSessionRecordFixture(
        api.agentSessionLeaseFixture({ sessionId: copy })
      )
      db.prepare('INSERT INTO agent_session_records VALUES(?,?)').run(
        copy,
        JSON.stringify(api.encodeAgentSessionRecord(record))
      )
      db.prepare('INSERT INTO journal_chat_state(session_id,workspace_id,epoch) VALUES(?,?,?)').run(
        copy,
        'workspace-1',
        'second'
      )
      const item = {
        itemId: 'extra',
        revision: 1,
        sequence: 4,
        sequenceIndex: 0,
        observedAt: 20,
        body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'older turn' }] }
      }
      db.prepare(`INSERT INTO journal_items
        (session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,hidden,payload_json)
        VALUES(?, 'second','extra',1,1,4,0,1,0,?)`).run(copy, JSON.stringify(item))
    })
    const settled = read()
    assert.deepEqual(settled.get(id), before.get(id))
    assert.deepEqual(settled.get('session-copy'), ['older turn'])
    assert(!settled.has(retired))
    edit(original, (db) => {
      api.ensureJournalOutcomeTables(db)
      db.prepare('INSERT INTO journal_outcome_epochs VALUES(?,?,1,3,5,4)').run(id, 'e1')
    })
    read(true) // input tip unchanged, outcome advanced
    meta(revision, '["e1",4,1,5]')
    read()
    append(retired)
    read(true) // a previously retired chat gained history
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
