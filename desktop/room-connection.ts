import { spawn } from 'node:child_process'

const unavailable = () => new Response(null, { status: 503 })
type Pending = (response: Response) => void

// Each guest window owns exactly one grant. The selected SSH login runs the
// installed Build Point guest command, never a command or host from a link.
export function createRoomConnection(host: string, address: URL, isolated: boolean) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(host)) throw new Error('Invalid host')
  const path = process.platform === 'linux'
    ? '/Applications/Build Point.app/Contents/Resources/room_guest.py'
    : '/.local/opt/build-point/current/resources/room_guest.py'
  const command = 'exec /usr/bin/python3 -I -B -u "$HOME' + path + '"' + (isolated ? ' --isolated' : '')
  const grant = { room: address.searchParams.get('room'), secret: address.hash.slice(1) }
  let stopped = false
  let nextAttempt = 0
  let channel: ReturnType<typeof connect> | undefined

  function connect() {
    const child = spawn('/usr/bin/ssh', [
      '-T', '-a', '-x', '-S', 'none', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
      '-o', 'UpdateHostKeys=no', '-o', 'ClearAllForwardings=yes', '-o', 'ControlMaster=no',
      '-o', 'ConnectTimeout=25', '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=2',
      host, command
    ], { stdio: 'pipe', env: { ...process.env, LC_ALL: 'C', SSH_ASKPASS_REQUIRE: 'never' } })
    const pending = new Map<number, Pending>()
    let sequence = 0
    let waiting = 0
    let finished = false
    let authorized = false
    let input = ''
    let accept: () => void
    let reject: (error: Error) => void
    const ready = new Promise<void>((resolve, fail) => { accept = resolve; reject = fail })
    const timer = setTimeout(close, 35000)

    function close() {
      if (finished) return
      finished = true
      clearTimeout(timer)
      if (channel?.close === close) channel = undefined
      nextAttempt = Date.now() + 1500
      if (!authorized) reject(new Error('Paired desktop unavailable'))
      for (const finish of pending.values()) finish(unavailable())
      child.stdin.end()
      if (child.exitCode === null && !child.killed) child.kill()
    }
    function write(message: unknown) {
      if (finished) return
      if (child.stdin.writableLength > 512 * 1024) return close()
      child.stdin.write(JSON.stringify(message) + '\n')
    }
    function receive(line: string) {
      const frame = JSON.parse(line)
      if (!authorized) {
        if (frame?.ready !== 1) return close()
        clearTimeout(timer)
        write(grant)
        if (finished) return
        authorized = true
        accept()
        return
      }
      const finish = pending.get(frame.id)
      if (!finish) return // A long poll may already have been cancelled.
      const status = frame.status
      if (![200, 400, 403, 409, 429, 503].includes(status)) return close()
      const headers = new Headers({ 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
      if (status === 429 && Number.isInteger(frame.retryMs)) {
        headers.set('X-Orca-Retry-Ms', String(Math.min(1000, Math.max(50, frame.retryMs))))
      }
      if (status === 200 && frame.body?.viewer?.id !== grant.room) return close()
      finish(new Response(status === 200 ? JSON.stringify(frame.body) : null, { status, headers }))
    }
    child.stderr.resume()
    child.once('error', close)
    child.once('exit', close)
    child.stdin.on('error', close)
    child.stdout.on('error', close)
    child.stdout.on('end', close)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (finished) return
      if (input.length + chunk.length > 6 * 1024 * 1024) return close()
      input += chunk
      try {
        let boundary: number
        while (!finished && (boundary = input.indexOf('\n')) >= 0) {
          const line = input.slice(0, boundary)
          input = input.slice(boundary + 1)
          receive(line)
        }
      } catch {
        close()
      }
    })
    async function request(body: string, signal: AbortSignal): Promise<Response> {
      // A reconnect can be much slower than a visit. A cancelled poll or post must
      // stop waiting immediately and must never be written when SSH finally opens.
      if (!authorized) {
        if (waiting >= 4 || signal.aborted) return unavailable()
        waiting++
        let cancel!: () => void
        const aborted = new Promise<void>((resolve) => {
          cancel = resolve
          signal.addEventListener('abort', cancel, { once: true })
        })
        try {
          await Promise.race([ready, aborted])
        } finally {
          signal.removeEventListener('abort', cancel)
          waiting--
        }
      }
      if (finished || signal.aborted || pending.size >= 4) return unavailable()
      const visit = JSON.parse(body)
      const id = ++sequence
      return new Promise<Response>((resolve) => {
        function finish(response: Response) {
          if (!pending.delete(id)) return
          clearTimeout(deadline)
          signal.removeEventListener('abort', cancel)
          resolve(response)
        }
        function cancel() {
          finish(unavailable())
          write({ cancel: id })
        }
        const deadline = setTimeout(cancel, 14000)
        pending.set(id, finish)
        signal.addEventListener('abort', cancel, { once: true })
        write({ id, visit })
      })
    }
    return { ready, request, close }
  }
  channel = connect()
  return {
    ready: channel.ready,
    async visit(body: string, signal: AbortSignal) {
      if (stopped || signal.aborted || Date.now() < nextAttempt) return unavailable()
      try {
        // The renderer controls reconnects and idempotent retries. Never
        // replay a side effect just because the SSH process disappeared.
        channel ??= connect()
        return await channel.request(body, signal)
      } catch {
        return unavailable()
      }
    },
    close() {
      stopped = true
      grant.secret = ''
      grant.room = null
      channel?.close()
    }
  }
}
