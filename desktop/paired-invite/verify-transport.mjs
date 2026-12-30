// No processes, sockets, profiles or clipboard. Both sides run against in-memory pipes.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileFunction } from 'node:vm'

const peer = 'paired-peer'
const invitation = (port) => 'http://127.0.0.1:' + port +
  '/web-index.html?room=00000000-1234-4321-a456-000000000000#' + 'A'.repeat(43)

function pipe() {
  return Object.assign(new EventEmitter(), {
    data: '',
    destroyed: false,
    setTimeout() {},
    write(text) { this.data += text },
    end(text) { this.write(text); this.destroy() },
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('close')
    },
    read(text) { this.emit('data', Buffer.from(text, 'latin1')) }
  })
}

function boundary(run, home, platform, isolated) {
  let nonce = 0
  const env = { BUILD_POINT_SSH_HOST: peer }
  if (isolated) Object.assign(env, { ORCA_BACKGROUND_LAUNCH: '1', BUILD_POINT_ISOLATED_ROOMS: '1' })
  const calls = []
  const timers = new Map()
  const point = { env, calls, timers, listens: 0, unlinks: 0, ino: 7 }
  const uid = fs.lstatSync(home).uid
  const endpoint = join(home, platform === 'darwin' ? 'Library/Caches/BuildPoint' : '.cache/build-point',
    isolated ? 'invite-test-v1.sock' : 'invite-v1.sock')
  const mocks = {
    'node:os': { userInfo: () => ({ homedir: home }) },
    'node:path': { join },
    'node:crypto': { randomBytes: (n) => Buffer.alloc(n, ++nonce) },
    'node:fs': {
      realpathSync: fs.realpathSync,
      mkdirSync(path, opts) {
        assert(path.startsWith(home + '/'))
        return fs.mkdirSync(path, opts)
      },
      lstatSync: (path) => path !== endpoint ? fs.lstatSync(path) :
        { isSocket: () => !point.symlink, uid: point.other ? uid + 1 : uid, ino: point.ino, dev: 1 },
      chmodSync(path, mode) {
        assert.equal(path, endpoint)
        assert.equal(mode, 0o600)
        point.private = true
      },
      unlinkSync(path) { assert.equal(path, endpoint); point.unlinks++ }
    },
    'node:net': {
      createConnection(path) {
        assert.equal(path, endpoint)
        point.probe = pipe()
        return point.probe
      },
      createServer(options, accept) {
        assert.equal(options.allowHalfOpen, true)
        point.server = Object.assign(new EventEmitter(), {
          unref() {},
          close() { this.listening = false },
          listen(path) {
            assert.equal(path, endpoint)
            point.listens++
            if (point.occupied && point.listens === 1) return this.emit('error', { code: 'EADDRINUSE' })
            this.listening = true
            this.emit('listening')
          },
          client() {
            const client = pipe()
            accept(client)
            return client
          }
        })
        return point.server
      }
    },
    'node:child_process': {
      spawn(file, args, options) {
        const child = Object.assign(new EventEmitter(), {
          file, args, options, stdin: pipe(), stdout: pipe(), exitCode: null, signalCode: null,
          kill(sig) { this.signalCode = sig },
          exit(code) { this.exitCode = code; this.emit('close', code) }
        })
        calls.push(child)
        return child
      }
    }
  }
  const module = { exports: {} }
  run(module, module.exports, (id) => {
    assert(Object.hasOwn(mocks, id))
    return mocks[id]
  }, { env, platform, getuid: () => uid }, (fn, ms) => { timers.set(fn, ms); return fn },
  (fn) => timers.delete(fn))
  return Object.assign(point, module.exports)
}

async function exercise(run, home, mac, isolated) {
  const port = String((mac ? 6773 : 6772) + (isolated ? 10000 : 0))
  const url = invitation(port)
  const wrong = invitation(String(Number(port) + (mac ? -1 : 1)))
  const sender = boundary(run, home, mac ? 'darwin' : 'linux', isolated)
  const inbox = boundary(run, home, mac ? 'linux' : 'darwin', isolated)
  const accepted = []
  const stop = inbox.startInvitationReceiver(isolated, (value) => accepted.push(value) === 1)
  assert(inbox.private)
  const send = (signal = new AbortController().signal) => sender.sendInvitation(peer, url, isolated, signal)
  const result = send()
  const child = sender.calls[0]
  assert.equal(child.file, '/usr/bin/ssh')
  assert.equal(child.args.at(-2), peer)
  const path = mac ? '/.local/opt/build-point/current/resources' : '/Applications/Build Point.app/Contents/Resources'
  assert.equal(child.args.at(-1), 'exec /usr/bin/python3 -I -B -u "$HOME' + path +
    '/invitation_peer.py"' + (isolated ? ' --isolated' : ''))
  for (const flag of ['-a', '-x', '-T', 'BatchMode=yes', 'StrictHostKeyChecking=yes', 'UpdateHostKeys=no',
    'ClearAllForwardings=yes', 'ControlMaster=no']) assert(child.args.includes(flag))
  assert.equal(child.options.env.SSH_ASKPASS_REQUIRE, 'never')
  assert(!JSON.stringify([child.args, child.options]).includes(url))
  assert.equal(child.stdin.data.length, 0)
  const client = inbox.server.client()
  const ready = client.data
  child.stdout.read(ready.slice(0, -1))
  assert.equal(child.stdin.data.length, 0)
  child.stdout.read('\n')
  const frame = child.stdin.data
  assert(frame.endsWith(' ' + url + '\n'))
  client.read(frame.slice(0, 23))
  client.read(frame.slice(23))
  assert.equal(accepted.length, 0)
  client.emit('end')
  assert(accepted.length === 1 && accepted[0] === url)
  const ack = client.data.slice(ready.length)
  child.stdout.read(ack.slice(0, 4))
  child.stdout.read(ack.slice(4))
  child.exit(0)
  assert.equal(await result, true)
  const nonce = ready.trim().split(' ').at(-1)
  for (const bad of [frame, frame.slice(0, -1), frame + frame, frame + 'x', frame.replace(url, wrong),
    frame.replace('#', '%23'), frame.replace('web-index', 'web-índex'), frame.replace('4321', '7321')]) {
    const c = inbox.server.client()
    const greeting = c.data
    c.read(bad === frame ? frame : bad.replace(nonce, greeting.trim().split(' ').at(-1)))
    c.emit('end')
    assert(c.destroyed && c.data === greeting)
  }
  assert.equal(accepted.length, 1)
  const declined = inbox.server.client()
  const greeting = declined.data
  declined.read(frame.replace(nonce, greeting.trim().split(' ').at(-1)))
  declined.emit('end')
  assert(declined.destroyed && declined.data === greeting && accepted.length === 2)
  const stalled = inbox.server.client()
  for (const timer of inbox.timers.keys()) timer()
  assert(stalled.destroyed)
  const open = Array.from({ length: 4 }, () => inbox.server.client())
  assert(inbox.server.client().destroyed)
  stop()
  assert(open.every(c => c.destroyed) && !inbox.server.listening && !inbox.timers.size)

  for (const [host, value, test] of [[peer, wrong, isolated], [peer, url, !isolated],
    ['other', url, isolated], [peer, url + '\n', isolated], [peer, url + 'x', isolated],
    [peer, url.replace('127.0.0.1', 'localhost'), isolated], [peer, url.replace('http:', 'https:'), isolated]]) {
    assert.equal(await sender.sendInvitation(host, value, test, new AbortController().signal), false)
  }
  assert.equal(await send(AbortSignal.abort()), false)
  assert.equal(sender.calls.length, 1)
  for (const bad of [ready + ready, ready.replace(port, '9999'), 'extra\n', 'x'.repeat(65)]) {
    const rejected = send()
    const c = sender.calls.at(-1)
    c.stdout.read(bad)
    assert(!await rejected && c.signalCode && !c.stdin.data.length)
  }
  for (const [reply, status] of [[ack, 1], [ack.slice(0, -1), 0], [ack + ack, 0], ['other\n', 0]]) {
    const rejected = send()
    const c = sender.calls.at(-1)
    c.stdout.read(ready)
    c.stdout.read(reply)
    c.exit(status)
    assert.equal(await rejected, false)
  }
  for (const failure of ['abort', 'timeout', 'error']) {
    const cancel = new AbortController()
    const rejected = send(cancel.signal)
    const c = sender.calls.at(-1)
    if (failure === 'abort') cancel.abort()
    if (failure === 'timeout') for (const timer of sender.timers.keys()) timer()
    if (failure === 'error') c.emit('error', new Error('unavailable'))
    c.stdout.read(ready)
    assert(!await rejected && c.signalCode && !c.stdin.data.length && !sender.timers.size)
  }
  const cancel = new AbortController()
  const count = sender.calls.length
  const pending = Array.from({ length: 4 }, () => send(cancel.signal))
  assert.equal(await send(), false)
  assert.equal(sender.calls.length, count + 4)
  sender.calls.at(-1).stdout.read(ready)
  cancel.abort()
  assert((await Promise.all(pending)).every(value => !value))
  assert(sender.calls.slice(count).every(c => c.signalCode) && !sender.timers.size)
}

export async function verifyInvitationTransport(stage) {
  const project = resolve(import.meta.dirname, '../..')
  const deps = fs.existsSync(join(project, 'node_modules/esbuild/package.json')) ? project : stage
  const esbuild = createRequire(resolve(deps, 'package.json'))('esbuild')
  const staged = join(stage, 'src/main/menu/invitation-transport.ts')
  const source = fs.readFileSync(fs.existsSync(staged) ? staged : new URL('invitation-transport.ts', import.meta.url), 'utf8')
  const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' })
  const run = compileFunction(code, ['module', 'exports', 'require', 'process', 'setTimeout', 'clearTimeout'])
  const home = fs.realpathSync(fs.mkdtempSync('/tmp/bp-invite-'))
  try {
    for (const mac of [true, false]) {
      for (const isolated of [true, false]) await exercise(run, home, mac, isolated)
    }
    for (const state of ['live', 'replaced', 'stale', 'symlink', 'other']) {
      const inbox = boundary(run, home, 'linux', false)
      inbox.occupied = true
      inbox[state] = true
      const stop = inbox.startInvitationReceiver(false, () => false)
      if (state === 'live') inbox.probe.emit('connect')
      else {
        if (state === 'replaced') inbox.ino++
        inbox.probe?.emit('error', { code: 'ECONNREFUSED' })
      }
      assert.equal(inbox.unlinks, state === 'stale' ? 1 : 0)
      assert.equal(inbox.listens, state === 'stale' ? 2 : 1)
      stop()
    }
    for (const host of ['-oProxy', 'host\n', 'bad host', 'x'.repeat(129), undefined]) {
      const test = boundary(run, home, 'darwin', false)
      test.env.BUILD_POINT_SSH_HOST = host
      test.startInvitationReceiver(false, () => true)()
      assert.equal(await test.sendInvitation(host, invitation('6773'), false, new AbortController().signal), false)
      assert(!test.server && !test.calls.length)
    }
    for (const key of ['ORCA_BACKGROUND_LAUNCH', 'BUILD_POINT_ISOLATED_ROOMS', 'ORCA_ORCAD_SIDECAR',
      'ORCA_E2E_HEADLESS', 'ORCA_E2E_HEADFUL']) {
      const test = boundary(run, home, 'linux', false)
      test.env[key] = '1'
      test.startInvitationReceiver(false, () => true)()
      test.startInvitationReceiver(true, () => true)()
      assert.equal(await test.sendInvitation(peer, invitation('6772'), false, new AbortController().signal), false)
      assert(!test.server && !test.calls.length)
    }
    fs.chmodSync(join(home, '.cache'), 0o777)
    const refused = boundary(run, home, 'linux', false)
    refused.startInvitationReceiver(false, () => true)()
    assert(!refused.server)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await verifyInvitationTransport(process.argv[2] || '.')
  console.log('Invitation transport passed with synthetic peers')
}
