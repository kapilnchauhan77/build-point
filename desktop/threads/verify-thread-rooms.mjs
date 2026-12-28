import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
            working: false,
            limited: false
          }),
          watch: (wake) => {
            watched = wake
            return () => {
              watched = undefined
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
    history.push({ text: 'next reply', role: 'assistant', sequence: 63, at: 1200 })
    watched()
    const next = await idle
    assert.equal(next.page.lines.at(-1).replies[0].text, 'next reply')
    assert.equal(watched, undefined)
    const controller = new AbortController()
    const follow = { kind: 'read', version: next.version, waitForChange: true }
    const aborted = denied(visit(viewer, follow, { signal: controller.signal }), 503)
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    await aborted
    assert.equal(watched, undefined)
    const pending = denied(visit(viewer, follow))
    await new Promise((resolve) => setImmediate(resolve))
    await current().links(room, { kind: 'revoke', id: viewer.id })
    await pending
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
