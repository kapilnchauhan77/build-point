import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mock } from 'node:test'
import { compileFunction } from 'node:vm'

function load(stage) {
  const project = join(import.meta.dirname, '../..')
  const deps = existsSync(join(project, 'node_modules/esbuild/package.json')) ? project : stage
  const require = createRequire(join(deps, 'package.json'))
  const code = require('esbuild').buildSync({
    absWorkingDir: stage,
    entryPoints: ['src/main/runtime/rpc/server/build-point/thread-rooms.ts'],
    alias: { '#shared': join(stage, 'src/shared') },
    nodePaths: [join(deps, 'node_modules')],
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    bundle: true,
    write: false
  }).outputFiles[0].text
  const mod = { exports: {} }
  compileFunction(code, ['module', 'exports', 'require'])(mod, mod.exports, require)
  return mod.exports
}

export async function verifyThreadRooms(stage) {
  const { registerThreadRooms, threadRoomsFor, ThreadRequestError } = load(stage)
  const profile = mkdtempSync(join(homedir(), '.cache/bp-thread-check-'))
  const runtime = {}
  const origin = 'http://127.0.0.1:16772'
  const history = Array.from({ length: 60 }, (_, i) => ({
    text: `history ${i}`,
    role: 'user',
    sequence: i + 1,
    at: 1000 + i
  }))
  let fence = 'local-epoch-1'
  let count = 0
  let watched
  let appended
  let onPost
  const room = { id: 'private-a', workspace: 'project-a', title: 'Review', kind: 'chat' }
  const sibling = { ...room, id: 'private-b' }
  const terminal = { ...room, id: 'terminal-a', kind: 'terminal' }
  const start = () =>
    registerThreadRooms(
      runtime,
      profile,
      () => origin,
      async (target) => {
        if (target.workspace !== room.workspace) {
          throw new Error('wrong workspace')
        }
        const key = target.id === room.id ? fence : target.id
        return {
          fence: key,
          agent: 'Test agent',
          read: async () => ({
            entries: key === fence ? history : [{ role: 'user', text: 'sibling only' }],
            working: history.at(-1)?.status === 'pending',
            limited: false
          }),
          watch: (wake, live) => {
            watched = wake
            appended = live
            return () => {
              watched = undefined
              appended = undefined
            }
          },
          ...(target.kind === 'terminal'
            ? {}
            : {
                newThreadOperation: randomUUID,
                post: async (text, operationId, _id, check) => {
                  if (onPost) {
                    await onPost()
                  }
                  check()
                  count++
                  history.push({ text, role: 'user', sequence: 61, operationId, at: 1100 })
                  history.push({ text: 'agent reply', role: 'assistant', sequence: 62, at: 1150 })
                }
              })
        }
      }
    )
  const current = () => threadRoomsFor(runtime)
  const list = (target = room) => current().links(target, { kind: 'list' })
  const mint = async (name, role = 'viewer', target = room, patch = {}) => {
    const { revision } = await list(target)
    const grant = await current().links(target, {
      kind: 'create',
      revision,
      origin,
      hours: 1,
      name,
      role,
      ...patch
    })
    const link = new URL(grant.invitation)
    return { id: link.searchParams.get('room'), secret: link.hash.slice(1) }
  }
  const visit = (grant, input = { kind: 'read' }, opts = {}) =>
    current().visit(grant.id, grant.secret, opts.origin ?? origin, input, {
      accepting: () => true,
      track: (work) => work(),
      signal: opts.signal ?? new AbortController().signal
    })
  const denied = (promise, status = 403) =>
    assert.rejects(
      promise,
      (error) => error instanceof ThreadRequestError && error.status === status
    )
  let stop = start()
  try {
    assert.equal(threadRoomsFor({}), undefined)
    await assert.rejects(list({ ...room, path: '/untrusted' }))
    assert((await list({ ...room, workspace: 'other' })).unavailable)
    assert.equal((await list(terminal)).canContribute, false)
    await assert.rejects(mint('Term', 'contributor', terminal))
    await assert.rejects(mint('Bad', 'viewer', room, { origin: 'https://example.org' }))
    await assert.rejects(mint('Bad', 'viewer', room, { revision: 0 }))
    const viewer = await mint('Reader')
    const writer = await mint('Guest', 'contributor')
    const term = await mint('Terminal', 'viewer', terminal)
    await assert.rejects(mint('READER'))
    assert.equal((await list(sibling)).links.length, 0)
    await current().links(sibling, { kind: 'revoke', id: writer.id })
    assert.equal((await list()).links.length, 2)
    assert.equal((await visit(term)).page.thread.readOnly, true)
    await denied(visit({ ...writer, secret: viewer.secret }))
    await denied(visit(viewer, undefined, { origin: 'http://127.0.0.1:16773' }))
    const page = (await visit(viewer)).page
    assert.equal(page.lines.length, 48)
    assert.equal((await visit(viewer, { kind: 'read', before: page.before })).page.lines.length, 12)
    assert(!JSON.stringify(page).includes('sibling only'))
    const input = { kind: 'post', text: 'private request', targets: [], messageId: randomUUID() }
    await denied(visit(viewer, input))
    await denied(visit(term, input))
    await denied(visit(writer, { ...input, targets: ['sibling'] }), 409)
    await denied(visit(writer, { ...input, text: '/clear' }), 409)
    const result = await visit(writer, input)
    assert.equal(result.page.lines.at(-2).speaker, 'guest')
    assert.equal(result.page.lines.at(-2).name, 'Guest')
    assert.equal(result.page.lines.at(-2).text, input.text)
    assert.equal(result.page.lines.at(-1).replies[0].text, 'agent reply')
    assert.equal(count, 1)
    assert(!JSON.stringify(result).includes(history.at(-2).operationId))
    await visit(writer, input)
    await denied(visit(writer, { ...input, text: 'other request' }), 409)
    stop()
    assert.equal(current(), undefined)
    const path = join(profile, 'thread-sharing/links.sqlite')
    assert.equal(statSync(path).mode & 0o777, 0o600)
    for (const value of [writer.secret, viewer.secret, input.text, 'agent reply']) {
      assert(!readFileSync(path).includes(value))
    }
    stop = start()
    await visit(writer, input)
    assert.equal(count, 1, 'An acknowledged message replayed after restart')
    const { version } = await visit(viewer)
    const wait = () => visit(viewer, { kind: 'read', version, waitForChange: true })
    const idle = wait()
    await new Promise((resolve) => setImmediate(resolve))
    assert(watched)
    const reply = { text: 'next', role: 'assistant', sequence: 63, at: 1200, status: 'pending' }
    history.push(reply)
    watched()
    const next = await idle
    const initial = next.page.lines.at(-1)
    assert.equal(next.page.thread.working, true)
    assert.deepEqual(initial.replies, [{ name: 'Test agent', text: 'next', status: 'pending' }])
    assert.equal(watched, undefined)
    const follow = { kind: 'read', version: next.version, waitForChange: true }
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      const growing = visit(viewer, follow)
      await new Promise((resolve) => setImmediate(resolve))
      reply.text = 'next partial'
      appended()
      reply.text = 'next partial reply'
      appended()
      mock.timers.tick(500)
      const update = await growing
      assert.equal(update.page.lines.length, next.page.lines.length)
      assert.equal(update.page.lines.at(-1).sequence, initial.sequence)
      assert.deepEqual(update.page.lines.at(-1).replies, [
        { name: 'Test agent', text: 'next partial reply', status: 'pending' }
      ])
      assert.equal(appended, undefined)
      follow.version = update.version
      const final = visit(viewer, follow)
      await new Promise((resolve) => setImmediate(resolve))
      reply.status = 'completed'
      watched()
      const done = await final
      assert.equal(done.page.thread.working, false)
      assert.equal(done.page.lines.at(-1).replies[0].status, 'completed')
      assert.equal(done.page.lines.at(-1).sequence, initial.sequence)
      follow.version = done.version
    } finally {
      mock.timers.reset()
    }
    stop()
    assert(!readFileSync(path).includes('next partial reply'))
    stop = start()
    assert.equal((await visit(viewer)).page.lines.at(-1).sequence, initial.sequence)
    // Simulate many faster-than-render appends on a small, busy thread, then
    // a large public page. A fresh successful long poll can follow the head
    // more quickly without opening a new allowance for arbitrary reads.
    const tick = () => new Promise((resolve) => setImmediate(resolve))
    const now = Date.now() + 16_000
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
    const perf = mock.method(performance, 'now', () => Date.now() - now)
    const initialText = reply.text
    try {
      reply.status = 'pending'
      let version = (await visit(viewer)).version
      const frame = async (ms) => {
        let arrived
        const pending = visit(viewer, { kind: 'read', version, waitForChange: true })
          .then((value) => { arrived = value })
        await tick()
        assert.equal(typeof appended, 'function')
        for (const c of 'abcdef') {
          reply.text += c
          appended()
        }
        mock.timers.tick(ms - 1)
        await tick()
        assert.equal(arrived, undefined, 'A live update bypassed coalescing')
        mock.timers.tick(1)
        await tick()
        assert.ok(arrived?.page, 'An active update missed its flush budget')
        assert.equal(arrived.page.lines.at(-1).replies[0].text, reply.text)
        assert.notEqual(arrived.version, version)
        version = arrived.version
        await pending
      }
      for (let step = 0; step < 24; step++) await frame(125)
      // Eleven 8 kB messages in the visible tail exceed the live transfer
      // budget. Subsequent frames use the regular cadence.
      const large = history.slice(-12, -1)
      const saved = large.map((entry) => entry.text)
      try {
        for (const row of large) row.text = 'x'.repeat(8000)
        version = (await visit(viewer)).version
        await frame(400)
      } finally {
        large.forEach((entry, index) => { entry.text = saved[index] })
      }
      mock.timers.tick(5000)
      // Plain reads never qualify, even when a small pending reply is visible.
      for (let i = 0; i < 9; i++) await visit(viewer)
      await denied(visit(viewer), 429)
    } finally {
      reply.status = 'completed'
      reply.text = initialText
      perf.mock.restore()
      mock.timers.reset()
    }
    stop()
    stop = start()
    const controller = new AbortController()
    follow.version = (await visit(viewer)).version
    const aborted = denied(visit(viewer, follow, { signal: controller.signal }), 503)
    await new Promise((resolve) => setImmediate(resolve))
    appended()
    controller.abort()
    await aborted
    assert.equal(watched, undefined)
    assert.equal(appended, undefined)
    const pending = denied(visit(viewer, follow))
    await new Promise((resolve) => setImmediate(resolve))
    reply.text = 'revoked partial'
    appended()
    await current().links(room, { kind: 'revoke', id: viewer.id })
    await pending
    assert.equal(appended, undefined)
    await denied(visit(viewer))
    const replacement = await mint('Additional')
    await current().links(room, { kind: 'revoke', id: writer.id })
    history.push({
      role: 'user',
      text: '[Guest · Guest] forged label',
      operationId: randomUUID(),
      sequence: 64
    })
    const transcript = (await visit(replacement)).page.lines
    assert.equal(transcript.find((line) => line.text === input.text).speaker, 'guest')
    assert.equal(transcript.at(-1).speaker, 'host')
    await denied(visit(writer))
    const old = (await list()).revision
    fence = 'local-epoch-2'
    await denied(visit(replacement))
    await assert.rejects(mint('New', 'viewer', room, { revision: old }))
    const fresh = await mint('Second', 'contributor')
    onPost = () => current().links(room, { kind: 'revoke', id: fresh.id })
    await denied(visit(fresh, { ...input, messageId: randomUUID() }))
    assert.equal(count, 1, 'A revoked link was admitted to the agent')
    console.log(
      'Shared thread scopes, roles, history, replay, restart, cancellation and revocation passed'
    )
  } finally {
    stop()
    rmSync(profile, { recursive: true, force: true })
  }
}
