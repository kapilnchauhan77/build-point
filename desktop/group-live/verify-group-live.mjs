// A synthetic two-member discussion. This starts at the same post-commit entry point
// as reply-method.ts, after a peer's answer was accepted. No chat host or agent runs.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'node:module'
import { compileFunction } from 'node:vm'

function loadRoom(stage) {
  const project = join(import.meta.dirname, '../..')
  const deps = existsSync(join(project, 'node_modules/esbuild/package.json')) ? project : stage
  const require = createRequire(join(deps, 'package.json'))
  // Keep the real store, decoder, grant checks, projection, long poll and late-answer placement.
  // Unavailable private-session APIs intentionally have no implementation in this fixture.
  const ports = {
    '../../sqlite/sync-database': DatabaseSync,
    '../../runtime/orchestration/db/reader-worker/orchestration-reader-client': {
      orchestrationReader: () => ({ read: async () => null })
    },
    '../chats/bot-chat-reads': {},
    '../chats/bot-chat-session': {},
    './bot-group-follow-up-delivery': {},
    './bot-group-mention-handoffs': {},
    './bot-group-peer-requests': {},
    '../access/bot-conversation-acts-for': {},
    '../items/bot-item-dispatch-facts': {},
    '../chats/bot-session-tabs': {},
    '../chats/bot-attachment-images': {},
    './bot-group-attachments': {}
  }
  const { outputFiles } = require('esbuild').buildSync({
    absWorkingDir: stage,
    alias: { '#shared': join(stage, 'src/shared') },
    nodePaths: [join(deps, 'node_modules')],
    external: Object.keys(ports),
    stdin: {
      resolveDir: join(stage, 'src/main/bots/groups'),
      loader: 'ts',
      contents: `
        export { BotGroupStore } from './bot-group-store'
        export { visitRoom, manageRoomLinks, RoomAccessDenied } from './bot-group-sharing'
        export { saveGroupPeerAnswer } from './bot-group-peer-answer'
        export { saveGroupTurnEnd } from './bot-group-late-answer'
        export { wakeGuestReads } from './bot-group-guest-waits'
        export { agentJournalSubmissionKey } from '#shared/agent-session/journal/agent-session-journal-item-key'
        export {
          botGroupCompletedReply, withBotGroupTurnAnswer, createBotGroupJournalIndexer,
          readBotGroupDisplayTurn
        } from '#shared/bots/groups/bot-group'
      `
    },
    bundle: true,
    write: false,
    platform: 'node',
    target: 'node22',
    format: 'cjs'
  })
  const mod = { exports: {} }
  compileFunction(outputFiles[0].text, ['module', 'exports', 'require'])(
    mod,
    mod.exports,
    (name) => {
      if (Object.hasOwn(ports, name)) return ports[name]
      assert(
        ['node:crypto', 'node:timers/promises', 'node:util'].includes(name),
        'Unexpected dependency ' + name
      )
      return require(name)
    }
  )
  return mod.exports
}

const ref = { groupId: 'release', threadId: 'shipping' }
const agents = [
  { id: 'scout', name: 'Scout', agent: 'claude' },
  { id: 'forge', name: 'Forge', agent: 'codex' }
]
const members = agents.map(({ id }) => ({ botId: id, sessionId: 'bot-group-member-private-' + id }))
const turns = agents.map((bot, index) => ({
  ...members[index],
  agent: bot.agent,
  botName: bot.name,
  avatar: null,
  operationId: 'private-operation-' + bot.id
}))
const origin = 'http://127.0.0.1:16772'

function openRoom(api, db) {
  const store = new api.BotGroupStore(db)
  const groups = {
    store,
    ownsDatabase: () => true,
    runtime: {
      parts: {
        bots: {
          records: {
            enabled: () => true,
            list: () => agents,
            assertEnabled: () => {}
          }
        }
      }
    },
    changeVersion: 0,
    changed(groupId) {
      this.changeVersion++
      api.wakeGuestReads(this, groupId)
    }
  }
  store.put({
    id: ref.groupId,
    name: 'Release',
    hostId: 'local',
    revision: 1,
    folder: 'release',
    folderWorkspaceId: 'workspace',
    createdAt: 0,
    replyMode: { kind: 'all' },
    members: [{ botId: 'scout', sessionId: 'bot-group-member-private-main' }],
    threads: [{ id: ref.threadId, title: 'Shipping', createdAt: 1, members }]
  })
  store.append({
    groupId: ref.groupId,
    id: 'private-main',
    text: 'private parent discussion',
    createdAt: 1,
    author: { kind: 'owner' },
    turns: [
      {
        ...turns[0],
        operationId: 'private-operation-main',
        sessionId: 'bot-group-member-private-main'
      }
    ]
  })
  store.append({
    ...ref,
    id: 'private-request',
    createdAt: 2,
    text: 'Review the release',
    author: { kind: 'guest', id: 'private-guest', name: 'Sam', targets: ['scout', 'forge'] },
    images: [{ path: '/private/scan.png', name: 'private.png', bytes: 1 }],
    turns
  })
  return groups
}

// Private work belongs to the owner. A later tool call can turn even a plain
// root-assistant message into commentary excluded from the public reply.
function verifyPrivateOwnerStreams(api, turn, otherTurn) {
  const operation = turn.operationId
  const turnItemId = 'private-turn'
  const item = (itemId, sequence, body) => ({
    itemId,
    sequence,
    revision: 1,
    observedAt: sequence,
    turnScope: { kind: 'turn', turnItemId },
    body
  })
  const message = (id, seq, role, text) =>
    item(id, seq, { kind: 'message', role, blocks: [{ type: 'text', text }] })
  const prompt = message(api.agentJournalSubmissionKey(operation), 1, 'user', 'private context')
  const running = item(turnItemId, 2, {
    kind: 'turn',
    turnId: '1',
    state: 'running',
    userItemId: prompt.itemId
  })
  const submissions = [
    {
      clientMessageId: operation,
      fence: 1,
      payloadFingerprint: 'private',
      dispatchState: 'accepted',
      providerItemId: null,
      reason: null,
      submittedAt: 1,
      resolvedAt: 2,
      answeredInTurn: { turnItemId, via: 'start' }
    }
  ]
  const index = api.createBotGroupJournalIndexer()
  const rows = (items) => {
    const read = index({ items, submissions }, [operation])
    assert.deepEqual(api.readBotGroupDisplayTurn(otherTurn, read).journalItems, [])
    return api.readBotGroupDisplayTurn(turn, read).journalItems
  }
  for (const text of ['private work', 'private work by ' + turn.botName]) {
    const live = rows([prompt, running, message('draft', 3, 'assistant', text)])
    assert.equal(live.at(-1).body.blocks[0].text, text)
    assert.equal(api.botGroupCompletedReply(live), null)
  }
  const completed = rows([
    prompt,
    { ...running, body: { ...running.body, state: 'completed', completedAt: 7 } },
    message('draft', 3, 'assistant', 'private work by ' + turn.botName),
    item('private-tool', 4, {
      kind: 'tool-call',
      name: 'Read',
      input: { path: '/private/file' },
      state: 'completed'
    }),
    message('reasoning', 5, 'reasoning', 'private reasoning'),
    message('last', 6, 'assistant', turn.botName + ' ready')
  ])
  assert.equal(api.botGroupCompletedReply(completed)?.text, turn.botName + ' ready')
  return completed
}

function openGuest(api, groups) {
  const invite = (action) => api.manageRoomLinks(groups, { ...ref, action }, origin)
  const { invitation } = invite({
    kind: 'create',
    revision: 1,
    name: 'Reader',
    role: 'viewer',
    origin,
    hours: 1
  })
  const url = new URL(invitation)
  const linkId = url.searchParams.get('room')
  const context = {
    linkId,
    signal: AbortSignal.timeout(5000),
    accepting: () => true,
    track: () => assert.fail('A viewer must not send a message')
  }
  const visit = (request) => api.visitRoom(groups, url.hash.slice(1), origin, request, context)
  let version
  return {
    async read(publish) {
      // The read arms before the revision. No sleep, polling loop or direct page injection.
      const waiting = visit({ kind: 'read', version, waitForChange: Boolean(version) })
      publish?.()
      const result = await waiting
      assert.doesNotMatch(JSON.stringify(result), /private/i)
      assert.equal(result.viewer.id, linkId)
      assert.equal(result.viewer.role, 'viewer')
      version = result.version
      return result.page
    },
    post: () =>
      visit({ kind: 'post', text: 'Request', targets: ['scout'], messageId: crypto.randomUUID() }),
    revoke: () => invite({ kind: 'revoke', id: linkId })
  }
}

async function verifyPublicIncrements(api, groups, guest, finished) {
  const { store } = groups
  const first = await guest.read()
  assert.equal(first.title, 'Shipping')
  assert.deepEqual(first.lines, [
    {
      sequence: 2,
      at: 2,
      speaker: 'guest',
      name: 'Sam',
      text: 'Review the release',
      asked: ['Scout', 'Forge'],
      replies: [
        { name: 'Scout', status: 'pending', text: null },
        { name: 'Forge', status: 'pending', text: null }
      ]
    }
  ])
  await assert.rejects(guest.post, api.RoomAccessDenied)

  const answer = (turn, text) =>
    guest.read(() =>
      api.saveGroupPeerAnswer(
        groups,
        {
          operationId: turn.operationId,
          askerBotId: null
        },
        text
      )
    )
  const complete = (index) =>
    guest.read(() => {
      const turn = turns[index]
      const current = store.operationMessage(turn.operationId)
      const pending = current.turns.find((row) => row.operationId === turn.operationId)
      const { text, completedAt } = api.botGroupCompletedReply(finished[index])
      store.transaction(() =>
        api.saveGroupTurnEnd(
          groups,
          current,
          {
            ...pending,
            outcome: 'success',
            reply: text,
            endedAt: completedAt
          },
          completedAt
        )
      )
      groups.changed(ref.groupId)
    })

  // A wake for a different room can update presence, never the selected page.
  assert.equal(await answer({ operationId: 'private-operation-main' }, 'private answer'), undefined)
  const path = '/private/agent-session-attachments/12345678-1234-4234-a456-123456789012/private.png'
  const one = await answer(turns[0], 'Reviewed ' + path)
  assert.deepEqual(one.lines[0].replies, [
    { name: 'Scout', status: 'pending', text: 'Reviewed [attachment]' },
    { name: 'Forge', status: 'pending', text: null }
  ])
  const both = await answer(turns[1], 'Build passed')
  assert.deepEqual(both.lines[0].replies, [
    { name: 'Scout', status: 'pending', text: 'Reviewed [attachment]' },
    { name: 'Forge', status: 'pending', text: 'Build passed' }
  ])
  // Two distinct, already committed answers on one operation retain order.
  const more = await answer(turns[1], 'Tests passed')
  assert.deepEqual(more.lines[0].replies, [
    { name: 'Scout', status: 'pending', text: 'Reviewed [attachment]' },
    { name: 'Forge', status: 'pending', text: 'Build passed\n\nTests passed' }
  ])
  const ownerTurn = store.operationMessage(turns[1].operationId).turns[1]
  assert.equal(
    api.withBotGroupTurnAnswer([], ownerTurn)[0].blocks[0].text,
    'Build passed\n\nTests passed'
  )

  const forgeFinal = await complete(1)
  assert.deepEqual(forgeFinal.lines[0].replies, [
    { name: 'Scout', status: 'pending', text: 'Reviewed [attachment]' },
    { name: 'Forge', status: 'completed', text: 'Forge ready\n\nBuild passed\n\nTests passed' }
  ])
  // An intervening guest post moves Scout's late answer. Its audience stays Sam.
  store.append({
    ...ref,
    id: 'newer',
    createdAt: 4,
    text: 'My separate note',
    author: { kind: 'guest', id: 'other', name: 'River', targets: [] },
    turns: []
  })
  const scoutFinal = await complete(0)
  assert.equal(scoutFinal.lines.length, 3)
  assert.equal(scoutFinal.lines[0].replies.length, 1)
  assert.equal(scoutFinal.lines[0].replies[0].name, 'Forge')
  assert.equal(scoutFinal.lines[1].name, 'River')
  assert.equal(scoutFinal.lines[2].replyTo, 'Sam')
  assert.deepEqual(scoutFinal.lines[2].replies, [
    { name: 'Scout', status: 'completed', text: 'Scout ready\n\nReviewed [attachment]' }
  ])
}

async function verifyPrivateFailuresAndRevocation(api, groups, guest, finished) {
  // A historical turn can retain a complete private journal. Neither prior text
  // nor apparent last words from a failed attempt is a public answer.
  const frozenItems = finished.map((row) =>
    row.body.kind === 'turn' ? { ...row, body: { ...row.body, outcome: 'failure' } } : row
  )
  const page = await guest.read(() => {
    groups.store.append({
      ...ref,
      id: 'failure',
      createdAt: 9,
      text: 'Retry later',
      author: { kind: 'owner' },
      turns: [
        { ...turns[0], operationId: 'private-failed', error: 'private provider error', frozenItems }
      ]
    })
    groups.changed(ref.groupId)
  })
  assert.deepEqual(page.lines.at(-1).replies, [{ name: 'Scout', status: 'failed', text: null }])
  await assert.rejects(() => guest.read(guest.revoke), api.RoomAccessDenied)
  await assert.rejects(() => guest.read(), api.RoomAccessDenied)
}

async function verifyPrivateSessionChanges(api, groups) {
  const guest = openGuest(api, groups)
  await guest.read()
  const group = groups.store.get(ref.groupId)
  const thread = group.threads[0]
  // Same visible name and bot, different member session. Restoring the prior
  // assignment must not restore previously issued credentials.
  await assert.rejects(
    () =>
      guest.read(() => {
        groups.store.put({
          ...group,
          threads: [
            {
              ...thread,
              members: [
                { ...members[0], sessionId: 'bot-group-member-private-replaced' },
                members[1]
              ]
            }
          ]
        })
        groups.store.put(group)
        groups.changed(ref.groupId)
      }),
    api.RoomAccessDenied
  )
}

export async function verifyGroupLive(stage) {
  const api = loadRoom(stage)
  const db = new DatabaseSync(':memory:')
  try {
    const groups = openRoom(api, db)
    const finished = turns.map((turn, i) => verifyPrivateOwnerStreams(api, turn, turns[1 - i]))
    const guest = openGuest(api, groups)
    await verifyPublicIncrements(api, groups, guest, finished)
    await verifyPrivateFailuresAndRevocation(api, groups, guest, finished[0])
    await verifyPrivateSessionChanges(api, groups)
    console.log(
      'Group public answers and independent completions passed. Private journals, other rooms, failures and revocation stayed separate.'
    )
  } finally {
    db.close()
  }
}
