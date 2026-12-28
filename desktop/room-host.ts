import { chmodSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { createConnection } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'

// The companion runs as the same login from SSH. The only API available on
// this socket is the ordinary guest read/post endpoint, with its usual grant.
export function startRoomHost(origin: string, handle: RequestListener): () => void {
  const isolated = process.env.ORCA_BACKGROUND_LAUNCH === '1' &&
    process.env.BUILD_POINT_ISOLATED_ROOMS === '1'
  const mac = process.platform === 'darwin'
  const expected = 'http://127.0.0.1:' + ((mac ? 6773 : 6772) + (isolated ? 10000 : 0))
  const unavailable = () => console.warn('[Build Point] Paired room service unavailable')
  const skip = () => {}
  if ((!mac && process.platform !== 'linux') || origin !== expected) return skip

  let path: string
  const uid = process.getuid?.()
  try {
    const dir = join(userInfo().homedir, mac ? 'Library/Caches/BuildPoint' : '.cache/build-point')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const st = lstatSync(dir)
    if (!st.isDirectory() || st.uid !== uid || (st.mode & 0o022)) throw new Error()
    path = join(dir, isolated ? 'guest-test-v1.sock' : 'guest-v1.sock')
    // Leave room for the trailing NUL in sockaddr_un on Darwin.
    if (Buffer.byteLength(path) >= 104) throw new Error()
  } catch {
    unavailable()
    return skip
  }

  let stopped = false
  let ready = false
  let retried = false
  const server = createServer({ maxHeaderSize: 8192 }, (request, response) => {
    if (!ready || request.url !== '/api/room' || request.method !== 'POST' ||
        request.headers.origin !== expected || request.socket.remoteAddress !== undefined) {
      response.writeHead(403, { Connection: 'close' }).end()
      return
    }
    handle(request, response)
  })
  server.maxConnections = 32
  server.maxRequestsPerSocket = 1
  server.headersTimeout = 5000
  server.requestTimeout = 15000
  server.setTimeout(20000)
  const stop = () => {
    stopped = true
    ready = false
    server.close()
    server.closeAllConnections()
  }
  function listen() {
    if (stopped) return
    try {
      server.listen(path)
      server.unref()
    } catch {
      unavailable()
    }
  }
  server.on('listening', () => {
    if (stopped) return stop()
    try {
      chmodSync(path, 0o600)
      ready = true
    } catch {
      stop()
      unavailable()
    }
  })
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (stopped) return
    if (err.code !== 'EADDRINUSE' || retried) return unavailable()
    retried = true
    // A force-quit may leave a dead socket. Never unlink another live
    // desktop, a symlink, or a file that changed underneath the probe.
    try {
      const prior = lstatSync(path)
      if (!prior.isSocket() || prior.uid !== uid) return unavailable()
      const probe = createConnection(path)
      probe.setTimeout(1000, () => probe.destroy())
      probe.once('connect', () => { probe.destroy(); unavailable() })
      probe.once('error', (error: NodeJS.ErrnoException) => {
        if (stopped) return
        if (error.code !== 'ECONNREFUSED') return unavailable()
        try {
          const st = lstatSync(path)
          if (!st.isSocket() || st.uid !== uid || st.dev !== prior.dev || st.ino !== prior.ino) {
            return unavailable()
          }
          unlinkSync(path)
          listen()
        } catch {
          unavailable()
        }
      })
    } catch {
      unavailable()
    }
  })
  listen()
  return stop
}
