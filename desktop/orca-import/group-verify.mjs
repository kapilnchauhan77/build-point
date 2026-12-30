import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { compileFunction } from 'node:vm'

async function load(stage) {
  const require = createRequire(join(stage, 'package.json'))
  const target = join(stage, 'src/main/build-point-import')
  const source = existsSync(join(target, 'group-reader.ts')) ? target : import.meta.dirname
  const build = await require('esbuild').build({
    stdin: {
      resolveDir: source,
      contents: `
        export { openGroupArchive } from './group-reader'
        export { owners, findOwner } from './catalog-utils'
      `
    },
    platform: 'node',
    format: 'cjs',
    bundle: true,
    write: false,
    alias: { '#shared': join(stage, 'src/shared') },
    plugins: [
      {
        name: 'group-archive',
        setup(builder) {
          builder.onResolve({ filter: /^\.\/group-lines$/ }, () => ({
            path: join(source, 'group-lines.ts')
          }))
          builder.onResolve({ filter: /^\.\.\// }, ({ importer, path }) =>
            dirname(importer) === source ? { path: resolve(target, `${path}.ts`) } : undefined
          )
        }
      }
    ]
  })
  const module = { exports: {} }
  compileFunction(build.outputFiles[0].text, ['module', 'exports', 'require'])(
    module,
    module.exports,
    require
  )
  return module.exports
}

const a = 'bot-group-member-a',
  b = 'bot-group-member-b',
  rejected = 'bot-group-member-rejected',
  shared = 'bot-group-member-shared',
  thread = 'bot-group-thread-one'
const roster = new Map([['atlas', 'Atlas']])
const record = {
  id: 'g',
  hostId: 'local',
  name: 'Design',
  revision: 1,
  createdAt: 10,
  folder: 'PRIVATE',
  folderWorkspaceId: 'PRIVATE',
  replyMode: { kind: 'mentions' },
  members: [{ botId: 'atlas', sessionId: a }],
  formerSessionIds: ['bot-group-member-former', 'bot-group-member-ambiguous'],
  threads: [
    {
      id: thread,
      createdAt: 17,
      title: 'Review',
      members: [{ botId: 'atlas', sessionId: b }],
      formerSessionIds: ['bot-group-member-ambiguous']
    },
    { id: 'broken' }
  ]
}
const turn = {
  operationId: 'op',
  botId: 'atlas',
  botName: 'Atlas',
  avatar: null,
  agent: 'codex',
  sessionId: a,
  reply: 'First answer',
  endedAt: 40,
  error: 'PRIVATE'
}
const uploadId = '12345678-1234-1234-1234-123456789abc'
const outsider = '00000000-1234-1234-1234-123456789abc'
const retiredSeat = 'bot-group-member-retired'

function membershipFixtures(add) {
  // Removing the last bot preserves previous sessions, messages and attachments.
  add.run(
    'retired',
    JSON.stringify({
      ...record,
      id: 'retired',
      members: [],
      formerSessionIds: [retiredSeat],
      threads: [{ id: 'retired-thread', createdAt: 20, members: [] }]
    })
  )
  const room = (id, ...botIds) => ({
    id,
    createdAt: 20,
    members: botIds.map((botId, index) => ({ botId, sessionId: `bot-group-member-${id}-${index}` }))
  })
  add.run(
    'pair',
    JSON.stringify({
      ...record,
      ...room('pair', 'atlas', 'nova'),
      formerSessionIds: [],
      threads: [
        room('reordered', 'nova', 'atlas'),
        room('missing', 'atlas'),
        room('empty'),
        room('different', 'atlas', 'lunar'),
        room('repeated', 'atlas', 'atlas')
      ]
    })
  )
}

function seed(file) {
  const permits = new DatabaseSync(join(dirname(file), 'agent-session-domain.db'))
  try {
    permits.exec('CREATE TABLE agent_session_attachment_claims (session_id TEXT, upload_id TEXT)')
    const claim = permits.prepare('INSERT INTO agent_session_attachment_claims VALUES (?,?)')
    claim.run(b, uploadId)
    claim.run(a, outsider)
    claim.run(retiredSeat, outsider)
  } finally {
    permits.close()
  }
  const db = new DatabaseSync(file)
  try {
    db.exec(`
      CREATE TABLE bot_groups (id TEXT PRIMARY KEY, record TEXT);
      CREATE TABLE bot_group_messages (sequence INTEGER PRIMARY KEY, id TEXT, group_id TEXT, record TEXT);
      CREATE TABLE bot_group_posted_replies (id INTEGER PRIMARY KEY, operation_id TEXT, message_id TEXT,
        group_id TEXT, thread_id TEXT, after_sequence INTEGER, reply_order INTEGER);
      CREATE TABLE bot_group_links (token_hash TEXT);
      INSERT INTO bot_group_links VALUES ('PRIVATE');
      INSERT INTO bot_group_posted_replies VALUES (1,'op','one','g','',3,100);
      INSERT INTO bot_group_posted_replies VALUES (2,'op','one','g','${thread}',2,100);
    `)
    const add = db.prepare('INSERT INTO bot_groups VALUES (?, ?)')
    add.run('g', JSON.stringify(record))
    membershipFixtures(add)
    add.run('foreign', JSON.stringify({ ...record, id: 'foreign', hostId: 'remote' }))
    add.run(
      'unknown',
      JSON.stringify({
        ...record,
        id: 'unknown',
        threads: [],
        members: [{ botId: 'unknown', sessionId: rejected }]
      })
    )
    add.run(
      'shared',
      JSON.stringify({
        ...record,
        id: 'shared',
        sharedFrom: 'other',
        threads: [],
        members: [{ botId: 'atlas', sessionId: shared }]
      })
    )
    const put = db.prepare('INSERT INTO bot_group_messages VALUES (?, ?, ?, ?)')
    put.run(
      10,
      'retired-message',
      'retired',
      JSON.stringify({
        id: 'retired-message',
        groupId: 'retired',
        text: 'PRIVATE',
        author: { kind: 'owner' },
        createdAt: 15,
        turns: [],
        images: [
          {
            path: `/PRIVATE/agent-session-attachments/${outsider}/private.png`,
            name: 'private.png',
            bytes: 2
          }
        ]
      })
    )
    const post = (sequence, id, text, extras = {}) =>
      put.run(
        sequence,
        id,
        'g',
        JSON.stringify({
          groupId: 'g',
          id,
          text,
          author: { kind: 'owner' },
          createdAt: 10 + sequence,
          turns: [],
          ...extras
        })
      )
    post(1, 'one', 'Original', { turns: [turn] })
    post(2, 'thread', 'My note', {
      threadId: thread,
      images: [
        {
          path: `/PRIVATE/agent-session-attachments/${uploadId}/tile.png`,
          name: 'tile.png',
          bytes: 4
        },
        {
          path: `/PRIVATE/agent-session-attachments/${outsider}/other.png`,
          name: 'other.png',
          bytes: 2
        }
      ]
    })
    post(3, 'guest', 'Second', {
      author: { kind: 'bot', name: 'Guest · Luna', id: 'guest:PRIVATE' },
      guestAuthor: { kind: 'guest', name: 'Luna', id: 'PRIVATE', targets: [] },
      fromChat: true
    })
    post(4, 'third', 'Third', {
      turns: [{ ...turn, operationId: 'late:moved', reply: null, openerKeepsTurn: true }]
    })
    post(5, 'fourth', 'Fourth')
    post(6, 'reply:late', 'PRIVATE', {
      author: { kind: 'bot', id: 'atlas', name: 'Atlas' },
      serves: { id: 'third', text: 'PRIVATE' },
      rootRequestId: 'third',
      rootSequence: 4,
      turns: [{ ...turn, operationId: 'late', reply: 'Late answer', answer: 'answer', endedAt: 66 }]
    })
    post(7, 'automation', 'PRIVATE', { memorySource: 'PRIVATE' })
    post(8, 'bad', 'PRIVATE', { groupId: 'wrong' })
    post(9, 'remote', 'Status?', {
      remoteAsks: [
        {
          name: 'Harbor',
          agent: 'codex',
          botId: 'other',
          avatar: null,
          joinedAfter: 0,
          environmentId: 'PRIVATE',
          chatSessionId: 'PRIVATE',
          computer: 'PRIVATE',
          requestId: 'PRIVATE',
          state: 'sent',
          reply: { kind: 'answer', text: 'Ready' }
        }
      ]
    })
  } finally {
    db.close()
  }
}

function verifyNativeSeats({ owners, findOwner }, rooms) {
  const owner = owners(
    new Map([
      [
        'bots',
        [{ id: 'atlas', name: 'Atlas', folderWorkspaceId: 'local', chatSessionId: rejected }]
      ]
    ])
  )
  // Mirror importRooms and the native history sink, including the removed-project fallback.
  for (const room of rooms) {
    for (const session of room.memberSessionIds) {
      owner.sessions.set(session, room.title)
    }
  }
  const profile = { owner }
  for (const workspaceId of ['folder:local', 'removed']) {
    const match = (sessionId) =>
      findOwner(
        [profile],
        { sessionId, workspaceId, executionHostId: 'local', wslDistro: null },
        true
      )
    for (const id of [a, b, 'bot-group-member-former', 'ordinary-chat']) {
      assert.equal(match(id), profile)
    }
    for (const id of [shared, rejected, retiredSeat, 'bot-group-member-ambiguous']) {
      assert.equal(match(id), undefined, `unassigned group seat in ${workspaceId}`)
    }
  }
}

function verifyMembership(open, directory) {
  const unrelated = open(directory, new Map([['lunar', 'Lunar']]))
  try {
    assert.deepEqual(unrelated.rooms, [])
    unrelated.read('retired', { append: () => assert.fail('Unowned room content'), warn() {} })
  } finally {
    unrelated.close()
  }
  const local = open(directory, new Map([...roster, ['nova', 'Nova'], ['lunar', 'Lunar']]))
  try {
    assert.deepEqual(
      local.rooms.map(({ id }) => id),
      ['g', thread, 'pair', 'reordered']
    )
    assert.deepEqual(local.rooms.at(-1).memberSessionIds, [
      'bot-group-member-reordered-0',
      'bot-group-member-reordered-1'
    ])
  } finally {
    local.close()
  }
}

export async function verifyGroupArchive(stage) {
  const api = await load(resolve(stage))
  const open = api.openGroupArchive
  const directory = mkdtempSync(join(tmpdir(), 'bp-group-'))
  const file = join(directory, 'orchestration.db')
  try {
    assert.deepEqual(open(directory, roster).rooms, [])
    assert(!existsSync(file))
    seed(file)
    const unchanged = readFileSync(file)
    verifyMembership(open, directory)
    const archive = open(directory, roster)
    try {
      assert.equal(archive.skipped, 6)
      assert.equal(archive.rooms.length, 2)
      const [main, side] = archive.rooms
      assert.equal(main.updatedAt, 66)
      assert.deepEqual(main.memberSessionIds, [a, 'bot-group-member-former'])
      assert.deepEqual(side.memberSessionIds, [b])
      verifyNativeSeats(api, archive.rooms)
      assert.equal(side.title, 'Design · Review')
      const collect = (id) => {
        const lines = [],
          warnings = []
        archive.read(id, {
          append: (line) => lines.push(line),
          warn: (code) => warnings.push(code)
        })
        return { lines, warnings }
      }
      const original = collect('g'),
        followup = collect(thread)
      assert.deepEqual(
        original.lines.map((l) => l.text),
        ['Original', 'Second', 'First answer', 'Third', 'Fourth', 'Late answer', 'Status?', 'Ready']
      )
      assert.equal(original.lines[1].author, 'Guest · Luna')
      assert.equal(original.lines[2].author, 'Atlas')
      assert.equal(original.lines[2].role, 'assistant')
      assert.equal(original.lines.at(-1).author, 'Harbor')
      assert.deepEqual(main.participants, ['Atlas', 'Guest · Luna', 'Harbor'])
      assert(original.warnings.includes('unsupported') && original.warnings.includes('incomplete'))
      assert.equal(followup.lines.length, 1)
      assert(followup.warnings.includes('attachment'))
      assert.equal(followup.lines[0].text, 'My note')
      assert.deepEqual(followup.lines[0].attachments, [{ uploadId, name: 'tile.png' }])
      assert(!JSON.stringify([archive.rooms, original, followup]).includes('PRIVATE'))
      assert.deepEqual(collect('foreign').lines, [])
    } finally {
      archive.close()
    }
    assert.deepEqual(readFileSync(file), unchanged)
    if (process.platform !== 'win32') {
      symlinkSync(file, `${file}-wal`)
      assert.throws(() => open(directory, roster))
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await verifyGroupArchive(process.argv[2])
  console.log('Verified private group snapshots, threads, answer placement, identities and scope')
}
