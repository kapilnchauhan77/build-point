// Exercise the staged IPC handlers with synthetic windows and a synthetic room.
// Both the loopback HTTP client and the SSH connection are in memory.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { stagedLoader } from './verify-source.mjs'

export async function verifyDockHost(stage) {
  const handlers = new Map()
  const ipcMain = Object.assign(new EventEmitter(), {
    handle: (channel, handler) => handlers.set(channel, handler)
  })
  const app = new EventEmitter()
  const sent = []
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: {},
    send: (channel, room) => sent.push({ channel, room })
  })
  const event = { sender, senderFrame: sender.mainFrame }
  const other = { mainFrame: {} }
  const origin = 'http://127.0.0.1:16772'
  const id = randomUUID()
  const invitation = origin + '/web-index.html?room=' + id + '#' + 's'.repeat(43)
  const profile = { id: 'profile' }
  let listening = true
  let role = 'viewer'
  let readOnly = false
  let trusted = true
  let closed = 0
  let revoked = false
  let remote = true
  const visits = []
  const requests = []
  const result = () => ({
    version: 'v1',
    viewer: { id, name: 'Guest', role, expiresAt: Date.now() + 60000, online: true },
    online: ['Guest'],
    page: {
      title: 'Room',
      before: null,
      agents: [],
      thread: { agent: 'Claude', readOnly, limited: false, working: true, private: 'ignored' },
      lines: [
        {
          sequence: 1,
          at: 0,
          speaker: 'agent',
          text: '',
          replies: [{ name: 'Claude', text: 'First answer', status: 'pending', private: 'ignored' }]
        }
      ]
    }
  })
  const serve = async (body, signal) => {
    const input = JSON.parse(body)
    visits.push(input)
    if (input.version === 'hang') {
      return new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve(new Response(null, { status: 503 })), {
          once: true
        })
      )
    }
    if (revoked) return new Response(null, { status: 403 })
    return new Response(JSON.stringify(result()))
  }
  const load = stagedLoader(stage, {
    'node:crypto': { randomUUID },
    electron: { app, ipcMain },
    '../startup/main-process-state': {
      mainProcessState: {
        core: { runtimeRpc: { roomWebOrigin: () => (listening ? origin : null) } },
        activeOrcaProfile: { profile }
      }
    },
    '../window/app-window-registry': {
      focusedFullWindow: () => ({ window: { webContents: sender } }),
      isFullTrustWindowSender: (candidate) =>
        trusted && (candidate === sender || candidate === other)
    },
    './share-room': {
      readRoomInvitation: async () => ({
        address: new URL(invitation),
        host: 'alias',
        remote,
        isolated: true
      }),
      reportRoomError: (message) => assert.fail(message)
    },
    './room-connection': {
      createRoomConnection: () => ({
        ready: Promise.resolve(),
        close: () => closed++,
        visit: serve
      })
    },
    'node:http': {
      request: (options, callback) => {
        requests.push(options)
        const req = new EventEmitter()
        req.end = () => {
          const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} })
          callback(res)
          res.emit('data', Buffer.from(JSON.stringify(result())))
          res.emit('end')
        }
        return req
      }
    }
  })
  load('../../schema/lazy-zod-schema', 'shared/schema/lazy-zod-schema.ts')
  load('#shared/bots/groups/bot-group-sharing', 'shared/bots/groups/bot-group-sharing.ts')
  const { joinDockedRoom } = load('./room-dock-host', 'main/menu/room-dock-host.ts')
  const pending = () => handlers.get('build-point:dock-pending')(event)
  const visit = (n, input = { kind: 'read' }, source = event) =>
    handlers.get('build-point:dock-visit')(source, sent.at(-1).room.handle, n, input)
  const post = { kind: 'post', targets: [], text: 'Hi', messageId: randomUUID() }
  try {
    await joinDockedRoom()
    const { handle } = sent[0].room
    assert.deepEqual(sent[0], {
      channel: 'build-point:dock-open',
      room: { profile: profile.id, handle }
    })
    assert.deepEqual(pending(), [sent[0].room])
    await joinDockedRoom()
    assert.equal(sent.at(-1).room.handle, handle)

    // Even a full-trust window cannot use another window's grant.
    assert.equal((await visit(1, post)).status, 409)
    assert.equal((await visit(1, { kind: 'read', url: 'ignored' })).status, 409)
    assert.equal((await visit(1, { kind: 'files' })).status, 409)
    assert.equal(
      (await visit(1, undefined, { sender: other, senderFrame: other.mainFrame })).status,
      403
    )
    assert.equal((await visit(1, undefined, { sender, senderFrame: {} })).status, 403)
    trusted = false
    assert.equal((await visit(1)).status, 403)
    trusted = true
    assert.equal(visits.length, 0)
    const read = await visit(1)
    assert.equal(read.status, 200)
    assert.ok(!JSON.stringify(read).includes('ignored'))
    assert.deepEqual(read.result.page.lines[0].replies, [
      { name: 'Claude', text: 'First answer', status: 'pending' }
    ])
    assert.equal((await visit(2, post)).status, 409)
    assert.equal(visits.length, 1)
    const pendingRead = visit(3, { kind: 'read', version: 'hang' })
    ipcMain.emit('build-point:dock-cancel', event, handle, 3)
    assert.equal((await pendingRead).status, 503)
    assert.deepEqual(pending(), [{ profile: profile.id, handle }])
    profile.id = 'another'
    assert.equal((await visit(4)).status, 403)
    assert.equal(closed, 1)
    assert.deepEqual(pending(), [])

    // Once connected, both role and transcript permissions constrain posting.
    role = 'contributor'
    readOnly = true
    await joinDockedRoom()
    assert.notEqual(handle, sent.at(-1).room.handle)
    assert.equal((await visit(5)).status, 200)
    assert.equal((await visit(6, post)).status, 409)
    readOnly = false
    assert.equal((await visit(7)).status, 200)
    const sending = visit(8, post)
    assert.equal((await visit(9, post)).status, 409)
    assert.equal((await sending).status, 200)
    assert.equal(visits.filter((x) => x.kind === 'post').length, 1)
    revoked = true
    assert.equal((await visit(10)).status, 403)
    assert.equal(closed, 2)
    assert.deepEqual(pending(), [])

    // Losing the local listener must never send the invitation to a replacement.
    revoked = false
    remote = false
    await joinDockedRoom()
    assert.equal((await visit(11)).status, 200)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].hostname, '127.0.0.1')
    assert.equal(requests[0].port, '16772')
    assert.equal(requests[0].path, '/api/room')
    assert.equal(requests[0].headers['X-Orca-Room'], id)
    listening = false
    assert.equal((await visit(12)).status, 403)
    assert.equal(requests.length, 1)
    assert.deepEqual(pending(), [])

    remote = true
    await joinDockedRoom()
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    assert.equal(pending().length, 1)
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    assert.equal(pending().length, 0)
    await joinDockedRoom()
  } finally {
    app.emit('will-quit')
  }
  assert.equal(pending().length, 0)
  assert.equal(closed, 4)
}
