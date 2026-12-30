import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs'
import { createConnection, createServer, type Socket } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'

const alias = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const link =
  /^http:\/\/127\.0\.0\.1:(1?677[23])\/web-index\.html\?room=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}#[\w-]{43}$/
const greeting = /^BP1 ready (1?677[23]) ([a-f0-9]{32})\n$/
const maxClients = 4
let sending = 0

// The desktop decides when it can show a consent prompt. Background tests must
// use both their own ports and their own socket, even under the same OS login.
function invitationPort(isolated: boolean, remote: boolean): string | null {
  const mac = process.platform === 'darwin'
  const env = process.env
  if (
    (!mac && process.platform !== 'linux') ||
    !alias.test(env.BUILD_POINT_SSH_HOST ?? '') ||
    env.ORCA_ORCAD_SIDECAR === '1' ||
    (!isolated && (env.ORCA_E2E_HEADLESS === '1' || env.ORCA_E2E_HEADFUL === '1')) ||
    isolated !== (env.ORCA_BACKGROUND_LAUNCH === '1') ||
    isolated !== (env.BUILD_POINT_ISOLATED_ROOMS === '1')
  ) {
    return null
  }
  return String((mac !== remote ? 6773 : 6772) + (isolated ? 10000 : 0))
}

function valid(url: string, port: string): boolean {
  return typeof url === 'string' && url.length <= 160 && link.exec(url)?.[1] === port
}

/** One challenge, one invitation on stdin, one acknowledgement after the
 * receiving desktop queues it. No retry after an ambiguous acknowledgement. */
export async function sendInvitation(
  host: string,
  url: string,
  isolated: boolean,
  signal: AbortSignal
): Promise<boolean> {
  const port = invitationPort(isolated, false)
  if (
    !port ||
    host !== process.env.BUILD_POINT_SSH_HOST ||
    !valid(url, port) ||
    signal.aborted ||
    sending >= maxClients
  ) {
    return false
  }
  const path =
    process.platform === 'linux'
      ? '/Applications/Build Point.app/Contents/Resources/invitation_peer.py'
      : '/.local/opt/build-point/current/resources/invitation_peer.py'
  const command = `exec /usr/bin/python3 -I -B -u "$HOME${path}"${isolated ? ' --isolated' : ''}`
  sending++
  try {
    const { HOME, PATH, USER, LOGNAME, SSH_AUTH_SOCK } = process.env
    const child = spawn(
      '/usr/bin/ssh',
      [
        '-T',
        '-a',
        '-x',
        '-S',
        'none',
        '-o',
        'BatchMode=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'UpdateHostKeys=no',
        '-o',
        'ClearAllForwardings=yes',
        '-o',
        'ControlMaster=no',
        '-o',
        'ConnectTimeout=25',
        '-o',
        'ServerAliveInterval=10',
        '-o',
        'ServerAliveCountMax=2',
        host,
        command
      ],
      {
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { HOME, PATH, USER, LOGNAME, SSH_AUTH_SOCK, LC_ALL: 'C', SSH_ASKPASS_REQUIRE: 'never' }
      }
    )
    return await new Promise<boolean>((resolve) => {
      let done = false
      let input = ''
      let expected = ''
      const fail = () => finish(false)
      const timer = setTimeout(fail, 35_000)
      function finish(queued: boolean) {
        if (done) {
          return
        }
        done = true
        clearTimeout(timer)
        signal.removeEventListener('abort', fail)
        if (!queued) {
          child.stdin.destroy()
          child.stdout.destroy()
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL')
          }
        }
        resolve(queued)
      }
      child.on('error', fail)
      child.stdin.on('error', fail)
      child.stdout.on('error', fail)
      child.once('close', (code) => finish(code === 0 && !!expected && input === expected))
      child.stdout.on('data', (chunk: Buffer) => {
        if (done || signal.aborted || input.length + chunk.length > 64) {
          return fail()
        }
        input += chunk.toString('latin1')
        if (expected) {
          if (!expected.startsWith(input)) {
            fail()
          }
          return
        }
        if (!input.includes('\n')) {
          return
        }
        const ready = greeting.exec(input)
        if (!ready || ready[1] !== port) {
          return fail()
        }
        expected = `BP1 queued ${ready[2]}\n`
        input = ''
        child.stdin.end(`BP1 invite ${ready[2]} ${url}\n`)
      })
      signal.addEventListener('abort', fail, { once: true })
      if (signal.aborted) {
        fail()
      }
    })
  } catch {
    return false
  } finally {
    sending--
  }
}

function socketPath(isolated: boolean, uid: number): string {
  const mac = process.platform === 'darwin'
  let dir = userInfo().homedir
  if (realpathSync(dir) !== dir) {
    throw new Error('Home directory is not available for invitations')
  }
  const parts = mac ? ['Library', 'Caches', 'BuildPoint'] : ['.cache', 'build-point']
  for (const part of ['', ...parts]) {
    if (part) {
      dir = join(dir, part)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    }
    const st = lstatSync(dir)
    if (!st.isDirectory() || st.uid !== uid || st.mode & 0o022) {
      throw new Error('A private invitations folder is required')
    }
  }
  const path = join(dir, isolated ? 'invite-test-v1.sock' : 'invite-v1.sock')
  if (Buffer.byteLength(path) >= 104) {
    throw new Error('Invitation socket path is too long')
  }
  return path
}

/** A separate, owner-only inbox. Nothing here joins or inspects a room.
 * Wait for EOF so two lines on one connection can never queue either one. */
export function startInvitationReceiver(
  isolated: boolean,
  receive: (url: string) => boolean
): () => void {
  const port = invitationPort(isolated, true)
  const uid = process.getuid?.()
  const skip = () => {}
  if (!port || uid === undefined) {
    return skip
  }
  let path: string
  try {
    path = socketPath(isolated, uid)
  } catch {
    return skip
  }
  const clients = new Set<Socket>()
  let stopped = false
  let ready = false
  let probe: Socket | undefined
  const server = createServer({ allowHalfOpen: true }, (client) => {
    const discard = () => {
      client.destroy()
    }
    client.on('error', discard)
    if (!ready || stopped || clients.size >= maxClients) {
      return discard()
    }
    clients.add(client)
    const timer = setTimeout(discard, 10_000)
    client.once('close', () => {
      clearTimeout(timer)
      clients.delete(client)
    })
    const nonce = randomBytes(16).toString('hex')
    const prefix = `BP1 invite ${nonce} `
    let input = ''
    client.on('data', (chunk: Buffer) => {
      if (input.length + chunk.length > 208) {
        return discard()
      }
      input += chunk.toString('latin1')
    })
    client.once('end', () => {
      if (stopped || client.destroyed || !input.startsWith(prefix) || !input.endsWith('\n')) {
        return discard()
      }
      const url = input.slice(prefix.length, -1)
      try {
        if (!valid(url, port) || receive(url) !== true) {
          return discard()
        }
        client.end(`BP1 queued ${nonce}\n`)
      } catch {
        client.destroy()
      }
    })
    client.write(`BP1 ready ${port} ${nonce}\n`)
  })
  server.maxConnections = maxClients
  function stop() {
    stopped = true
    ready = false
    probe?.destroy()
    if (server.listening) {
      server.close()
    }
    for (const client of clients) {
      client.destroy()
    }
  }
  function listen() {
    if (stopped) {
      return
    }
    try {
      server.listen(path)
      server.unref()
    } catch {
      stop()
    }
  }
  server.on('listening', () => {
    if (stopped) {
      return stop()
    }
    try {
      const st = lstatSync(path)
      if (!st.isSocket() || st.uid !== uid) {
        throw new Error('The invitation socket is not owned by this user')
      }
      chmodSync(path, 0o600)
      ready = true
    } catch {
      stop()
    }
  })
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (stopped || probe || error.code !== 'EADDRINUSE') {
      return stop()
    }
    // Remove only a refused, unchanged socket owned by this login, once.
    try {
      const prior = lstatSync(path)
      if (!prior.isSocket() || prior.uid !== uid) {
        return stop()
      }
      probe = createConnection(path)
      probe.setTimeout(1000, stop)
      probe.once('connect', stop)
      probe.once('error', (cause: NodeJS.ErrnoException) => {
        if (stopped || cause.code !== 'ECONNREFUSED') {
          return stop()
        }
        try {
          const st = lstatSync(path)
          if (!st.isSocket() || st.uid !== uid || st.dev !== prior.dev || st.ino !== prior.ino) {
            return stop()
          }
          unlinkSync(path)
          listen()
        } catch {
          stop()
        }
      })
    } catch {
      stop()
    }
  })
  listen()
  return stop
}
