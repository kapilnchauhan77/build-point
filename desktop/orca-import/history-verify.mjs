// Build only the reader and its upstream codecs. All databases are synthetic and disposable.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'
import { verifyLegacySnapshot } from './legacy-snapshot-verify.mjs'

const here = import.meta.dirname

async function bundle(root) {
  const require = createRequire(join(root, 'package.json'))
  const { build } = require('esbuild')
  const { outputFiles } = await build({
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    logLevel: 'silent',
    alias: { '#shared': join(root, 'src/shared') },
    stdin: {
      loader: 'ts',
      resolveDir: join(root, 'src/main'),
      contents: `
        export { historyLines } from ${JSON.stringify(join(here, 'history-lines.ts'))}
        export { archivePage, createArchive } from ${JSON.stringify(join(here, 'archive-store.ts'))}
        export { readHistory } from ${JSON.stringify(join(here, 'history-reader.ts'))}
        export { findOwner, owners } from ${JSON.stringify(join(here, 'catalog-utils.ts'))}
        export { collectTerminalPreviews, writeTerminalPreviews } from ${JSON.stringify(join(here, 'terminal-previews.ts'))}
        export { default as Database } from './sqlite/sync-database'
        export { agentSessionRecordFixture, agentSessionLeaseFixture } from '#shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
        export { codexProviderHandle } from '#shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
        export { encodeAgentSessionRecord } from "#shared/agent-session/lifecycle/records/agent-session-record-stored-form"
        export { migrateJournalDomainSchema } from './native-chat/agent-session-journal/database/journal-domain-migrations'
        export { createAgentSessionRecordTablesSql, createJournalTablesSql } from './native-chat/agent-session-journal/database/journal-database-schema'
        export { ensureJournalOutcomeTables } from './native-chat/agent-session-journal/outcomes/journal-outcome-format'
        export { insertJournalRow } from './native-chat/agent-session-journal/durable-rows/journal-row-table'
        export { storeJournalItemOutput } from './native-chat/agent-session-journal/output/journal-stored-output'
        export { ensureAgentSessionPastConversationsTable } from './runtime/agent-session/records/agent-session-past-conversation-rows'
      `
    },
    plugins: [
      {
        name: 'overlay-imports',
        setup(build) {
          build.onResolve(
            { filter: /^\.\.\/(native-chat|sqlite|runtime)\// },
            ({ importer, path }) =>
              dirname(importer) === here
                ? { path: resolve(root, 'src/main/runtime', `${path}.ts`) }
                : undefined
          )
        }
      }
    ]
  })
  const module = { exports: {} }
  compileFunction(outputFiles[0].text, ['module', 'require'])(module, require)
  return module.exports
}

const primary = 'session-example'
const converted = 'session-legacy'
const archived = 'session-archived'
const denied = 'session-private'
const uploadId = 'aa102030-abcd-4390-8090-0123456789ab'
const workspace = 'workspace-1'
const wall = 'echo regular output\n'.repeat(2048)
const message = (role, text) => ({ kind: 'message', role, blocks: [{ type: 'text', text }] })

const agentRequest = (text) => ({
  ...message('user', text),
  from: {
    kind: 'agent',
    senders: [
      {
        name: 'You',
        party: { address: 'private-address', terminalHandle: null, orcaSessionId: null }
      }
    ],
    orchestration: null
  }
})

function seed(api, folder) {
  const old = join(folder, 'agent-session-journal.db')
  const current = join(folder, 'agent-session-domain.db')
  const add = (db, sessionId, extra = {}) => {
    const row = api.agentSessionRecordFixture(api.agentSessionLeaseFixture({ sessionId }))
    if (sessionId === denied) {
      row.location.workspaceId = 'elsewhere'
    }
    if (sessionId === 'incomplete') {
      row.provider = 'codex'
      row.accountHome = { variable: 'CODEX_HOME', path: '/fixture/.codex' }
      row.providerHandleChain[0].handle = api.codexProviderHandle('fixture-thread')
    }
    db.prepare('INSERT INTO agent_session_records(session_id,record_json) VALUES (?,?)').run(
      sessionId,
      JSON.stringify(api.encodeAgentSessionRecord({ ...row, ...extra }))
    )
  }
  const legacy = new api.Database(old)
  try {
    legacy.exec(api.createAgentSessionRecordTablesSql() + api.createJournalTablesSql())
    legacy.exec('PRAGMA user_version=4')
    legacy.exec(
      "INSERT INTO agent_session_store_meta VALUES('session_tabs_recorded','1'),('background_sessions_backfilled','1')"
    )
    const orphan = legacy.prepare('INSERT INTO journal_sessions VALUES(?,?,?)')
    for (const id of ['legacy-orphan', 'both-orphan', 'removed']) {
      orphan.run(id, workspace, 'e1')
    }
    for (const id of [primary, converted, archived]) {
      add(legacy, id)
      legacy.prepare('INSERT INTO journal_sessions VALUES(?,?,?)').run(id, workspace, 'e1')
      const base = { v: 2, epoch: 'e1', fence: 1, ts: 10 }
      const saved = (text) => (id === converted ? agentRequest(text) : message('assistant', text))
      api.insertJournalRow(legacy, id, {
        ...base,
        seq: 1,
        kind: 'epoch',
        reason: 'session_created',
        providerHandle: { kind: 'claude', sessionId: 'fixture-1', leafUuid: null }
      })
      api.insertJournalRow(legacy, id, {
        ...base,
        seq: 2,
        kind: 'item',
        revision: 1,
        itemId: 'answer',
        body: saved('earlier')
      })
      api.insertJournalRow(legacy, id, {
        ...base,
        seq: 3,
        kind: 'item',
        revision: 2,
        itemId: 'answer',
        body: saved('archive')
      })
    }
  } finally {
    legacy.close()
  }
  const db = new api.Database(current)
  try {
    api.migrateJournalDomainSchema(db)
    api.ensureAgentSessionPastConversationsTable(db)
    db.exec(
      "INSERT INTO agent_session_past_conversations VALUES('session-example','claude','previous-provider-id')"
    )
    db.exec('BEGIN')
    add(db, primary, { conversationName: 'History', forkedFrom: { sessionId: denied } })
    add(db, converted)
    add(db, denied)
    add(db, 'missing-state')
    add(db, 'wrong-scope')
    add(db, 'incomplete')
    add(db, 'missing-legacy')
    db.exec(
      "INSERT INTO agent_session_store_meta VALUES ('session_tabs_recorded','1'),('background_sessions_backfilled','1'),('background_sessions_rows','1')"
    )
    db.exec("INSERT INTO agent_session_background VALUES ('missing-state')")
    const revision = db.prepare('INSERT INTO agent_session_store_meta VALUES(?,?)')
    revision.run('journal.legacy-revision:removed', '["e1",0,null,null]')
    revision.run(`journal.legacy-revision:${primary}`, '["e1",3,null,null]')
    db.prepare('INSERT INTO agent_session_records(session_id,record_json) VALUES (?,?)').run(
      'broken-record',
      '{'
    )
    db.prepare('INSERT INTO agent_session_tabs VALUES(?,?,1)').run('tab-1', primary)
    db.prepare('INSERT INTO agent_session_attachment_claims VALUES(?,?,1)').run(uploadId, primary)
    const session = db.prepare(
      'INSERT INTO journal_chat_state(session_id,workspace_id,epoch) VALUES(?,?,?)'
    )
    session.run(primary, workspace, 'e1')
    session.run(converted, workspace, null)
    session.run(denied, 'elsewhere', 'e1')
    session.run('wrong-scope', 'elsewhere', 'e1')
    session.run('incomplete', workspace, 'e1')
    session.run('missing-legacy', workspace, null)
    session.run('domain-orphan', workspace, 'e1')
    session.run('both-orphan', workspace, 'e1')
    session.run('broken-record', workspace, 'e1')
    const row = db.prepare(`INSERT INTO journal_items
      (session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,hidden,payload_json,output_blob)
      VALUES(?,?,?,?,1,?,?,1,?,?,?)`)
    let ordinal = 0
    function insert(seq, body, { id = primary, hidden = 0, epoch = 'e1', index = 0 } = {}) {
      const item = {
        itemId: `row-${++ordinal}`,
        revision: 1,
        body,
        sequence: seq,
        sequenceIndex: index,
        observedAt: 1000 - seq
      }
      const stored = api.storeJournalItemOutput(item)
      row.run(
        id,
        epoch,
        item.itemId,
        ordinal,
        seq,
        index,
        hidden,
        JSON.stringify(stored?.item ?? item),
        stored?.blob ?? null
      )
      return item.itemId
    }
    const answer = insert(1, message('assistant', 'hello'), { index: 1 })
    db.prepare(
      'INSERT INTO journal_text_tail(session_id,epoch,item_id,seq,text,saved_chars,folded_chars,saved_hash,skeleton) VALUES(?,?,?,?,?,11,5,?,?)'
    ).run(primary, 'e1', answer, 2, ' world', '', '')
    insert(1, {
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: '  code\n' },
        { type: 'image-ref', path: `/fixture/agent-session-attachments/${uploadId}/test.png` }
      ]
    })
    insert(2, message('reasoning', 'hidden'))
    insert(3, message('user', 'hidden'), { hidden: 1 })
    insert(4, message('assistant', 'retired'), { epoch: 'retired' })
    insert(5, message('assistant', 'excluded'), { id: denied })
    insert(6, message('assistant', 'excluded'), { id: 'wrong-scope' })
    insert(7, {
      kind: 'tool-call',
      state: 'completed',
      name: 'Read',
      input: { private: true },
      output: { head: wall, byteLength: wall.length, digest: 'd', truncated: false }
    })
    const bad = insert(
      1,
      {
        kind: 'tool-call',
        state: 'completed',
        name: 'Read',
        input: {},
        output: { head: wall, byteLength: wall.length, digest: 'd', truncated: false }
      },
      { id: 'incomplete' }
    )
    db.prepare('UPDATE journal_items SET output_blob=? WHERE session_id=? AND item_id=?').run(
      Buffer.from([1, 5]),
      'incomplete',
      bad
    )
    insert(2, message('assistant', 'recovered'), { id: 'incomplete' })
    insert(
      3,
      {
        kind: 'message',
        role: 'user',
        blocks: [
          {
            type: 'image-ref',
            path: `/fixture/agent-session-attachments/${uploadId}/test.png`
          }
        ]
      },
      { id: 'incomplete' }
    )
    insert(
      4,
      {
        kind: 'question',
        question: 'Which one?',
        options: [{ id: 'one', label: 'First' }],
        resolution: { state: 'resolved', selectedOptionId: 'one', resolvedBy: null, resolvedAt: 10 }
      },
      { id: 'incomplete' }
    )
    for (let i = 0; i < 270; i++) {
      insert(i + 8, message('assistant', String(i)))
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
  return [current, old]
}

// A completed message isn't evidence of a completed turn. Keep the fragment and
// the authorship of user-role deliveries through storage, list and draft reads.
function checkArchivedTurns(api, folder) {
  const report = { threads: 0, messages: 0, incomplete: 0 }
  const archive = api.createArchive(folder, folder, {}, report)
  const save = (project, ...bodies) => {
    const updatedAt = report.threads + 1
    archive.start({ title: 'codex', provider: 'codex', updatedAt, closed: true }, project)
    const lines = api.historyLines(archive, assert.fail)
    bodies.forEach((body) => lines.item({ body }))
    lines.finish()
  }
  const tool = { kind: 'tool-call', name: 'Read', state: 'failed', input: {} }
  const turn = { kind: 'turn', turnId: 'fixture-turn' }
  const fragment = { ...message('assistant', 'Saved fragment'), state: 'completed' }
  try {
    save(
      'Interrupted turn',
      agentRequest('Review the plan'),
      { ...message('user', 'CLI delivery'), typedBy: { by: 'agent', deviceId: 'private-device' } },
      { ...message('user', 'From phone'), typedBy: { by: 'device', deviceId: 'private-device' } },
      { ...message('user', 'Automation'), origin: 'automation-run' },
      { ...message('user', 'Posted elsewhere'), origin: 'connector' },
      { ...message('user', 'Shared context'), quoted: [[0, 14]] },
      { ...message('user', 'My reply'), typedBy: { by: 'host' } },
      fragment,
      { ...turn, state: 'interrupted' }
    )
    save('Finished', message('user', 'Local opening'), fragment, tool, {
      ...turn,
      state: 'completed'
    })
    save('Running', fragment, { ...turn, state: 'running' })
    save('Unverifiable', fragment, { ...turn, state: 'unverifiable' })
    save('Old status', fragment, {
      kind: 'status',
      text: 'private-status',
      turnLifecycle: { turnId: turn.turnId, state: 'interrupted' }
    })
    save('Stopped', fragment, {
      kind: 'status',
      text: 'private-status',
      orcaStop: { cause: 'quit' }
    })
    save('Lost tool', fragment, { ...tool, endedAs: 'unverifiable' })
    save('Stopped tool', fragment, { ...tool, endedAs: 'interrupted' })
    save('Embedded tool', {
      ...fragment,
      blocks: [
        ...fragment.blocks,
        { type: 'tool-call', name: 'Read', state: 'failed', endedAs: 'interrupted' }
      ]
    })
    save('Preview', fragment, {
      ...tool,
      state: 'completed',
      codexHelperPreview: true,
      output: { head: 'Preview only', byteLength: 12, digest: 'd', truncated: false }
    })
    archive.commit()
  } finally {
    archive.close()
  }
  const list = api.archivePage(folder, { action: 'list', query: '', offset: 0 }).results
  assert.equal(list.length, 10)
  for (const row of list) {
    assert.equal(row.incomplete, row.project !== 'Finished', row.project)
    assert.equal(row.firstPrompt, row.project === 'Finished' ? 'Local opening' : undefined)
  }
  assert.equal(report.incomplete, 9)
  const read = (project) => {
    const { id } = list.find((row) => row.project === project)
    return api.archivePage(folder, { action: 'messages', thread: id, before: 0 })
  }
  const page = read('Interrupted turn')
  assert.deepEqual(page.recent, page.results)
  assert.deepEqual(
    page.results.map(({ role, author, text }) => [role, author, text]),
    [
      ['user', 'Agent', 'Review the plan'],
      ['user', 'Agent', 'CLI delivery'],
      ['user', 'Paired device', 'From phone'],
      ['user', 'System', 'Automation'],
      ['user', 'Connector', 'Posted elsewhere'],
      ['user', 'Quoted input', 'Shared context'],
      ['user', '', 'My reply'],
      ['assistant', '', 'Saved fragment']
    ]
  )
  assert.doesNotMatch(JSON.stringify(page), /private-|fixture-turn/)
  assert.deepEqual(
    read('Old status').results.map((line) => line.text),
    ['Saved fragment']
  )
  assert.equal(read('Preview').results.at(-1).text, 'Preview only')
}

function checkTerminalPreviews(api, folder, files) {
  // Remove the intentionally damaged rows after the read-only assertions above.
  for (const [index, file] of files.entries()) {
    const db = new api.Database(file)
    try {
      db.exec("DELETE FROM agent_session_records WHERE session_id='broken-record'")
      const table = index ? 'journal_sessions' : 'journal_chat_state'
      db.exec(`DELETE FROM ${table} WHERE session_id LIKE '%-orphan' OR session_id='broken-record'`)
    } finally {
      db.close()
    }
  }
  const path = resolve(folder, 'private-repo')
  const worktreeId = `repo::${path}`
  const saved = (paneKey, extra = {}) => ({
    paneKey,
    worktreeId,
    agent: 'claude',
    providerSession: { key: 'session_id', id: paneKey, cwd: path },
    state: 'done',
    origin: 'quit',
    capturedAt: 1,
    updatedAt: 2,
    prompt: 'Saved question',
    lastAssistantMessage: 'Saved reply',
    launchConfig: {
      agentCommand: 'excluded',
      agentArgs: 'excluded',
      agentEnv: { TOKEN: 'excluded' }
    },
    terminalTitle: 'excluded',
    ...extra
  })
  const cases = [
    saved('terminal'),
    saved('folder', { agent: 'codex', worktreeId: 'folder:private' }),
    saved('provider-session-alpha-1'),
    saved('fixture-thread', { agent: 'codex' }),
    saved('previous-provider-id'),
    saved('repeated'),
    saved('remote', { connectionId: 'ssh' }),
    saved('nonlocal', { executionHostId: 'runtime:remote' }),
    saved('wsl', { wslDistro: 'Linux' }),
    saved('wrong', { worktreeId: `repo::${resolve(folder, 'other')}` }),
    saved('person', { worktreeId: 'person:shared:bot:other' }),
    saved('bot', { worktreeId: 'folder:shared' }),
    saved('empty', { prompt: '', lastAssistantMessage: '' }),
    saved('moved', { providerSession: { key: 'session_id', id: 'moved', cwd: folder } })
  ]
  const fields = new Map([
    ['repos', [{ id: 'repo', path, displayName: 'Local' }]],
    [
      'folderWorkspaces',
      [
        { id: 'shared', folderPath: path },
        { id: 'private', name: 'Folder', folderPath: path }
      ]
    ],
    [
      'bots',
      [
        {
          id: 'bot',
          name: 'Owner',
          folderWorkspaceId: 'shared',
          chatSessionId: 'owner',
          shares: [
            { kind: 'account', homeSessionId: 'other', homeAgent: { sessionId: 'old-home' } }
          ]
        }
      ]
    ],
    [
      'workspaceSession',
      { sleepingAgentSessionsByPaneKey: Object.fromEntries(cases.map((r) => [r.paneKey, r])) }
    ]
  ])
  const owner = api.owners(fields)
  const identify = (sessionId, workspaceId = 'folder:shared') =>
    owner.identify({ sessionId, workspaceId, executionHostId: 'local', wslDistro: null })
  assert.equal(identify('owner'), 'Owner')
  assert.equal(identify('unowned'), null)
  assert.equal(identify('other'), null)
  assert.equal(identify('old-home', worktreeId), null)
  const destination = { owner }
  const key = {
    sessionId: 'other',
    workspaceId: worktreeId,
    executionHostId: 'local',
    wslDistro: null
  }
  assert.equal(api.findOwner([destination], key, true), undefined)
  const missing = { ...key, sessionId: 'removed', workspaceId: 'missing' }
  assert.equal(api.findOwner([destination], missing), undefined)
  assert.equal(api.findOwner([destination], missing, true), destination)
  // Real profiles save shares separately. Neither the surviving folder label nor the
  // single-profile fallback may claim a participant's old or current Home.
  const stored = {
    bot: {
      shares: [
        { kind: 'account', homeSessionId: 'other', homeAgent: { sessionId: 'old-home' } },
        { kind: 'revoked', homeSessionId: 'revoked' },
        { kind: 'unknown', homeAgent: { sessionId: 'replaced' } }
      ]
    },
    removed: { shares: [{ kind: 'account', homeSessionId: 'orphan' }] }
  }
  for (const domain of ['bots', 'botsNewerAgents']) {
    const detached = new Map(fields)
    detached.delete('bots')
    detached.set(domain, [{
      id: 'bot', name: 'Owner', folderWorkspaceId: 'shared', chatSessionId: 'owner',
      shares: [{ kind: 'account', homeSessionId: 'legacy' }]
    }])
    detached.set('botShares', stored)
    const source = { owner: api.owners(detached) }
    for (const sessionId of ['other', 'old-home', 'revoked', 'replaced', 'orphan', 'legacy']) {
      for (const workspaceId of ['folder:shared', worktreeId, 'missing']) {
        const input = { ...key, sessionId, workspaceId }
        assert.equal(source.owner.identify(input), null, sessionId)
        assert.equal(api.findOwner([source], input, true), undefined)
        assert.equal(api.findOwner([source, { owner: api.owners(new Map()) }], input), undefined)
      }
    }
    assert.equal(source.owner.identify({ ...key, sessionId: 'owner', workspaceId: 'folder:shared' }), 'Owner')
    assert.equal(api.findOwner([source], { ...key, sessionId: 'public' }), source)
    assert.equal(api.findOwner([source], missing, true), undefined)
  }
  for (const store of [[], false, { bot: null }, { bot: { shares: [null] } }, { bot: {} }]) {
    const source = new Map(fields)
    source.set('bots', [{ id: 'bot', folderWorkspaceId: 'shared', chatSessionId: 'owner' }])
    source.set('botShares', store)
    const guarded = { owner: api.owners(source) }
    assert.equal(guarded.owner.identify({ ...key, workspaceId: 'folder:shared' }), null)
    assert.equal(api.findOwner([guarded], missing, true), undefined)
  }
  const viewer = api.owners(
    new Map([
      [
        'bots',
        [
          {
            id: 'view',
            shareViewer: {
              ownerHomeSessionId: 'other',
              teammates: [{ homeSessionId: 'elsewhere' }]
            }
          }
        ]
      ]
    ])
  )
  assert.equal(viewer.identify(key), null)
  assert.equal(viewer.identify({ ...key, sessionId: 'elsewhere' }), null)
  for (const prefix of ['', 'worktree:', 'local|', 'local|worktree:', 'worktree:local|']) {
    assert.equal(identify('owner', `${prefix}person:shared:bot:other`), null)
    assert.equal(identify('unowned', `${prefix}folder:shared`), null)
  }
  const previews = new Map()
  api.collectTerminalPreviews(previews, fields, 'first', [path])
  fields.set('workspaceSession', {
    sleepingAgentSessionsByPaneKey: { repeated: saved('repeated') }
  })
  api.collectTerminalPreviews(previews, fields, 'second', [path])
  const active = () => [...previews.keys()].filter((key) => previews.get(key))
  assert.deepEqual(active(), [
    'terminal',
    'folder',
    'provider-session-alpha-1',
    'fixture-thread',
    'previous-provider-id'
  ])
  // Duplicate suppression also applies to native sessions in another or an unselected profile.
  api.readHistory(
    folder,
    { accepts: () => false, warn: assert.fail, start: assert.fail, append: assert.fail },
    previews
  )
  assert.deepEqual(active(), ['terminal', 'folder'])
  const preview = previews.get('terminal')
  assert.deepEqual(
    preview.lines.map((line) => line.text),
    ['Saved question', 'Saved reply']
  )
  assert(!JSON.stringify(preview).includes('excluded'))
  const report = { previews: 0 }
  const starts = []
  const lines = []
  const warnings = []
  const target = {
    owner,
    item: { source: 'first', profile: { report } },
    archive: {
      start: (head, name) => starts.push([head.title, name]),
      append: (line) => lines.push(line.role),
      warn: (code) => warnings.push(code)
    }
  }
  api.writeTerminalPreviews(previews, [target, destination])
  api.writeTerminalPreviews(previews, [{ ...target, item: { source: 'different' } }])
  assert.equal(starts.length, 0)
  api.writeTerminalPreviews(previews, [target])
  assert.deepEqual(starts, [
    ['Terminal preview · claude', 'Local'],
    ['Terminal preview · codex', 'Folder']
  ])
  assert.deepEqual(lines, ['user', 'assistant', 'user', 'assistant'])
  assert.deepEqual(warnings, ['incomplete', 'incomplete'])
  assert.equal(report.previews, 2)
}

export async function verifyHistory(stage) {
  const api = await bundle(resolve(stage))
  verifyLegacySnapshot(api, seed)
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'bp-history-fixture-'))
  try {
    const files = seed(api, folder)
    const snapshots = files.map((file) => readFileSync(file))
    const result = new Map()
    const warnings = []
    let last
    let accepted
    const sink = {
      accepts(key) {
        accepted =
          key.workspaceId === workspace && key.executionHostId === 'local' ? key.sessionId : null
        return Boolean(accepted)
      },
      start(head) {
        assert.equal(accepted, head.sessionId)
        assert(!result.has(head.sessionId))
        last = { head, lines: [] }
        result.set(head.sessionId, last)
      },
      append(line) {
        last.lines.push(line)
      },
      warn(code) {
        warnings.push(code)
      }
    }
    const invalid = new Map([['cannot-rule-out-duplicate', null]])
    api.readHistory(folder, sink, invalid)
    assert.equal(invalid.size, 0)
    assert.deepEqual(
      [...result.keys()],
      [primary, converted, 'missing-state', 'wrong-scope', 'incomplete', 'missing-legacy', archived]
    )
    const root = result.get(primary)
    assert.equal(root.head.closed, false)
    assert(!root.head.forkedFrom && !root.head.lease && !root.head.accountHome)
    assert.equal(root.lines.length, 273)
    assert.deepEqual(root.lines[0], {
      role: 'user',
      text: '  code\n',
      time: 999,
      attachments: [{ uploadId, name: 'test.png' }]
    })
    assert.deepEqual(root.lines[1], { role: 'assistant', text: 'hello world', time: 999 })
    assert.deepEqual(root.lines[2], { role: 'tool', text: wall, time: 993, author: 'Read' })
    assert.equal(root.lines.at(-1).text, '269')
    for (const id of [converted, archived]) {
      assert.equal(result.get(id).head.closed, true)
      assert.deepEqual(
        result.get(id).lines.map((line) => line.text),
        ['archive']
      )
    }
    assert.equal(result.get(converted).lines[0].author, 'Agent')
    assert.equal(result.get('missing-state').head.closed, false)
    assert.deepEqual(
      result.get('incomplete').lines.map((line) => line.text),
      ['recovered', 'Which one?', 'First']
    )
    assert.equal(result.get('incomplete').head.provider, 'codex')
    assert.deepEqual(warnings, [
      'unsupported', // Malformed record and three distinct unowned journals, no retired duplicate.
      'unsupported',
      'unsupported',
      'unsupported',
      'empty',
      'unsupported',
      'incomplete',
      'attachment',
      'incomplete'
    ])
    assert.throws(
      () =>
        api.readHistory(folder, {
          ...sink,
          start() {},
          append() {
            throw new Error('sink-failed')
          }
        }),
      /sink-failed/
    )
    assert.deepEqual(
      files.map((file) => readFileSync(file)),
      snapshots
    )
    checkArchivedTurns(api, folder)
    checkTerminalPreviews(api, folder, files)
  } finally {
    rmSync(folder, { force: true, recursive: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await verifyHistory(process.argv[2])
  console.log('Native archive reader passed')
}
