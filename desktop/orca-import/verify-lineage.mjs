import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { seedSource } from './fixture.mjs'

function make(path) {
  mkdirSync(path, { mode: 0o700 })
  return path
}

// Removal of a share doesn't remove the underlying chat from a normal repository.
export async function verifyLineage(api, stage, work, project) {
  const target = make(join(work, 'privacy-target'))
  const root = make(join(work, 'privacy-source'))
  const sample = await seedSource(stage, root, project)
  const hidden = 'fixture-session-claude'
  const mine = 'fixture-session-codex'
  const db = new DatabaseSync(join(root, 'orchestration.db'))
  const journal = new DatabaseSync(join(root, 'agent-session-domain.db'))
  try {
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
      CREATE TABLE bot_conversation_acts_for(
        session_id TEXT PRIMARY KEY, acts_for TEXT NOT NULL, list_holder TEXT,
        triggered_by TEXT, automation_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`)
    const stamp = db.prepare('INSERT INTO bot_conversation_acts_for (session_id, acts_for) VALUES (?, ?)')
    stamp.run(hidden, JSON.stringify([{kind: 'person', source: 'orca', userId: 'other', role: 'member', workspaceId: null}]))
    stamp.run(mine, JSON.stringify([{kind: 'owner'}]))
    const shape = journal.prepare('SELECT record_json FROM agent_session_records WHERE session_id=?')
    const original = JSON.parse(shape.get(mine).record_json)
    const save = journal.prepare('INSERT INTO agent_session_records(session_id,record_json) VALUES (?, ?)')
    const cleared = 'fixture-session-replacement'
    const fork = 'fixture-session-branch'
    const clear = next => ({
      command: 'clear', phase: 'committed', state: 'completed', operationId: 'clear-test',
      callerKey: 'test', replacementSessionId: next
    })
    // The fork precedes its parent in storage order. Neither id appears in the share table.
    save.run(fork, JSON.stringify({
      ...original, sessionId: fork, lease: {...original.lease, sessionId: fork}, conversationName: 'Private fork',
      forkedFrom: {sessionId: cleared, itemId: 'message-2', childBoundary: {kind: 'start'}}
    }))
    save.run(cleared, JSON.stringify({
      ...original, sessionId: cleared, lease: {...original.lease, sessionId: cleared}, conversationName: 'Replacement after clear'
    }))
    for (const session of [fork, cleared]) {
      journal.prepare(`INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,last_activity_at)
        SELECT ?,workspace_id,?,last_sequence,last_activity_at FROM journal_chat_state WHERE session_id=?`)
        .run(session, 'epoch-' + session, mine)
      journal.prepare(`INSERT INTO journal_items
          (session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,kind,message_role,payload_json)
        SELECT ?,?,item_id,ordinal,revision,sequence,sequence_index,owner_fence,kind,message_role,payload_json
          FROM journal_items WHERE session_id=?`).run(session, 'epoch-' + session, session === fork ? hidden : mine)
    }
    // The real fork operation copies the upload claim as well as the journal item.
    journal.prepare(`INSERT INTO agent_session_attachment_claims
      SELECT upload_id,?,claimed_at FROM agent_session_attachment_claims WHERE session_id=?`)
      .run(fork, hidden)
    const partner = JSON.parse(shape.get(hidden).record_json)
    journal.prepare('UPDATE agent_session_records SET record_json=? WHERE session_id=?')
      .run(JSON.stringify({...partner, conversationCommand: clear(cleared)}), hidden)
    const preview = name => {
      const path = make(join(work, 'privacy-' + name))
      const { receipts: [item] } = api.prepareImport({ root, target, stage: path, action: 'preview', known: [] })
      const destination = join(path, item.profile.id)
      const page = api.archivePage(destination, {action: 'list', query: '', offset: 0})
      return { report: item.profile.report, destination, titles: page.results.map(row => row.title).sort() }
    }
    const result = preview('excluded')
    assert.deepEqual(result.titles, [sample.chats[1].title])
    assert.equal(result.report.unassigned, 3)
    assert.equal(result.report.attachments, 0)
    for (const path of readdirSync(result.destination, {recursive: true})) {
      const file = join(result.destination, path)
      if (statSync(file).isFile()) {
        const data = readFileSync(file)
        for (const marker of [sample.chats[0].search, hidden, 'Private fork', cleared, sample.attachmentName]) {
          assert.ok(!data.includes(marker), 'Private chat or upload persisted')
        }
      }
    }
    // Prove these are otherwise valid, importable records.
    db.prepare('UPDATE bot_conversation_acts_for SET acts_for=? WHERE session_id=?')
      .run(JSON.stringify([{kind: 'owner'}]), hidden)
    const control = preview('owner')
    assert.deepEqual(control.titles, [
      ...sample.chats.map(item => item.title), 'Private fork', 'Replacement after clear'
    ].sort())
    assert.equal(control.report.attachments, 2)
    console.log('Revoked share, clear, fork and attachment exclusion with owner control passed')
  } finally {
    journal.close()
    db.close()
  }
}
