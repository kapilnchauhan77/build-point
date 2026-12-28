import { app } from 'electron'
import { realpathSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { ROOM_VISIT_PATH, RoomVisit } from '../../shared/bots/groups/bot-group-sharing'
import {
  readBundledWebClientFiles,
  WEB_CLIENT_FILES_FILENAME
} from '../../shared/web-client/bundled-web-client-manifest'

const MAX_BYTES = 64 * 1024
const types = new Map([
  ['.css', 'text/css'], ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript'],
  ['.json', 'application/json'], ['.mjs', 'text/javascript'], ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'], ['.ttf', 'font/ttf'], ['.wasm', 'application/wasm'],
  ['.webp', 'image/webp'], ['.woff2', 'font/woff2']
])
const policy = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
}
const refuse = (status: number) => new Response(null, { status, headers: policy })

// A streamed upload can omit or misstate its length. Never buffer an unbounded body.
async function roomBody(request: Request): Promise<string | undefined> {
  const length = request.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) return
  if (!request.body || request.signal.aborted) return
  const reader = request.body.getReader()
  const stop = () => { void reader.cancel().catch(() => {}) }
  request.signal.addEventListener('abort', stop, { once: true })
  try {
    const bytes = new Uint8Array(MAX_BYTES)
    let size = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.byteLength > MAX_BYTES) {
        stop()
        return
      }
      bytes.set(value, size)
      size += value.byteLength
    }
    if (request.signal.aborted || (length !== null && size !== Number(length))) return
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))
    const parsed = RoomVisit.safeParse(JSON.parse(text))
    return parsed.success ? JSON.stringify(parsed.data) : undefined
  } catch {
    return
  } finally {
    request.signal.removeEventListener('abort', stop)
    reader.releaseLock()
  }
}

// This handles only the private guest partition. The HTTP origin is a local
// namespace for the browser client, never a network destination.
export function configureRoomPartition(
  guest: Electron.Session,
  address: URL,
  visit: (body: string, signal: AbortSignal) => Promise<Response>
): void {
  const invitation = address.href
  const match = /^http:\/\/127\.0\.0\.1:1?677[23]\/web-index\.html\?room=([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})#([\w-]{43})$/.exec(invitation)
  if (!match) throw new Error('Invalid room address')
  const { origin } = address
  const entry = origin + address.pathname + address.search
  const appPath = app.getAppPath()
  const base = appPath.endsWith('.asar') ? appPath + '.unpacked' : appPath
  const root = realpathSync(join(base, 'out', 'renderer'))
  const manifest = join(root, WEB_CLIENT_FILES_FILENAME)
  if (realpathSync(manifest) !== manifest) throw new Error('Invalid web client manifest path')
  const files = readBundledWebClientFiles(root)
  if (!files) throw new Error('Missing web client manifest')

  guest.protocol.handle('http', async (request) => {
    try {
      const url = new URL(request.url)
      const source = request.headers.get('origin')
      if (request.signal.aborted || url.origin !== origin || (source !== null && source !== origin)) {
        return refuse(403)
      }
      if (request.method === 'POST' && request.url === origin + ROOM_VISIT_PATH) {
        if (request.headers.get('content-type') !== 'application/json' ||
            request.headers.has('content-encoding') ||
            request.headers.get('x-orca-room') !== match[1] ||
            request.headers.get('authorization') !== 'Bearer ' + match[2]) return refuse(403)
        const body = await roomBody(request)
        if (!body || request.signal.aborted) return refuse(400)
        const result = await visit(body, request.signal)
        if (result.redirected || result.headers.has('location') ||
            ![200, 400, 403, 409, 429, 503].includes(result.status)) return refuse(502)
        const headers = new Headers({ ...policy, 'Content-Type': 'application/json' })
        const retry = result.headers.get('x-orca-retry-ms')
        if (result.status === 429 && retry) headers.set('X-Orca-Retry-Ms', retry)
        return new Response(result.body, { status: result.status, headers })
      }
      if (request.method !== 'GET') return refuse(405)
      const file = url.pathname.slice(1)
      const valid = file === 'web-index.html'
        ? request.url === entry || request.url === invitation
        : request.url === origin + url.pathname
      if (!valid || !files.has(file)) return refuse(404)
      const path = join(root, file)
      if (await realpath(path) !== path) return refuse(404)
      const bytes = await readFile(path, { signal: request.signal })
      return new Response(new Uint8Array(bytes), {
        headers: { ...policy, 'Content-Type': types.get(extname(file)) ?? 'application/octet-stream' }
      })
    } catch {
      return refuse(503)
    }
  })
}
