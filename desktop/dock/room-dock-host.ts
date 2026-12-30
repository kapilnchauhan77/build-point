import { app, ipcMain, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { z } from 'zod'
import { ROOM_VISIT_PATH, RoomVisit } from '#shared/bots/groups/bot-group-sharing'
import type { DockResult, DockRoom } from '#shared/build-point/room-dock'
import { mainProcessState } from '../startup/main-process-state'
import { focusedFullWindow, isFullTrustWindowSender } from '../window/app-window-registry'
import { createRoomConnection } from './room-connection'
import { readRoomInvitation, reportRoomError } from './share-room'

const grants = new Map<string, ReturnType<typeof openGrant>>()
const MAX_BODY = 64 * 1024
const MAX_RESULT = 4 * 1024 * 1024
const label = z.string().max(4096)
const timestamp = z.number().int().min(0).max(8_640_000_000_000_000)
const name = z.string().max(512)
// Only inert display fields cross into the desktop, even if the peer runs a different build.
const projection = z.object({
  viewer: z.object({
    id: z.string().uuid(),
    name,
    role: z.enum(['viewer', 'contributor']),
    expiresAt: timestamp,
    online: z.boolean()
  }),
  online: z.array(name).max(64),
  version: z.string().max(100),
  nextPostMs: z.number().nonnegative().optional(),
  page: z
    .object({
      title: label,
      agents: z.array(z.object({ id: z.string().max(128), name })).max(32),
      before: z.number().int().positive().nullable(),
      thread: z
        .object({
          agent: name,
          readOnly: z.boolean(),
          limited: z.boolean(),
          working: z.boolean()
        })
        .optional(),
      lines: z
        .array(
          z.object({
            sequence: z.number().int().positive(),
            at: timestamp,
            speaker: z.enum(['host', 'guest', 'agent']),
            name: name.optional(),
            asked: z.array(name).max(32).optional(),
            replyTo: name.optional(),
            text: z.string(),
            replies: z
              .array(
                z.object({
                  name,
                  text: z.string().nullable(),
                  status: z.enum(['pending', 'completed', 'stopped', 'failed', 'interrupted'])
                })
              )
              .max(32)
          })
        )
        .max(48)
    })
    .optional()
})

type Invitation = NonNullable<Awaited<ReturnType<typeof readRoomInvitation>>>
type Sender = Electron.IpcMainEvent | Electron.IpcMainInvokeEvent
const profile = () => mainProcessState.activeOrcaProfile?.profile.id
const trusted = (event: Sender) =>
  isFullTrustWindowSender(event.sender) && event.senderFrame === event.sender.mainFrame

// Bypass proxies and redirects. Never forward a local grant after the runtime loses its listener.
function visitLocal(address: URL, body: string, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (address.origin !== mainProcessState.core.runtimeRpc?.roomWebOrigin()) {
      resolve(new Response(null, { status: 403 }))
      return
    }
    const req = request(
      {
        hostname: '127.0.0.1',
        port: address.port,
        path: ROOM_VISIT_PATH,
        agent: false,
        method: 'POST',
        signal,
        headers: {
          Origin: address.origin,
          Authorization: 'Bearer ' + address.hash.slice(1),
          'X-Orca-Room': address.searchParams.get('room') ?? '',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        }
      },
      (response) => {
        let size = 0
        const parts: Buffer[] = []
        response.on('error', reject)
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_RESULT) response.destroy(new Error('Room response too large'))
          else parts.push(chunk)
        })
        response.once('end', () => {
          const status = response.statusCode ?? 503
          resolve(
            new Response(status === 200 ? Buffer.concat(parts).toString('utf8') : null, {
              status: [200, 403, 409, 429].includes(status) ? status : 503,
              headers: { 'X-Orca-Retry-Ms': String(response.headers['x-orca-retry-ms'] ?? '') }
            })
          )
        })
      }
    )
    req.once('error', reject)
    req.end(body)
  })
}

function openGrant(sender: WebContents, room: DockRoom, invitation: Invitation) {
  const { address, remote, host, isolated } = invitation
  const linkId = address.searchParams.get('room')
  const calls = new Map<number, AbortController>()
  const connection = remote ? createRoomConnection(host, address, isolated) : undefined
  void connection?.ready.catch(() => {})
  let posting = false
  let writable = false
  let role: 'viewer' | 'contributor' | undefined
  const valid = () =>
    grants.has(room.handle) && profile() === room.profile && isFullTrustWindowSender(sender)
  const expire = setTimeout(close, 60_000)
  function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
    if (event.isMainFrame && !event.isSameDocument) close()
  }
  function close() {
    if (!grants.delete(room.handle)) return
    clearTimeout(expire)
    sender.off('destroyed', close)
    sender.off('render-process-gone', close)
    sender.off('did-start-navigation', navigation)
    for (const call of calls.values()) call.abort()
    connection?.close()
    address.hash = ''
  }
  sender.once('destroyed', close)
  sender.once('render-process-gone', close)
  sender.on('did-start-navigation', navigation)

  async function visit(id: number, input: unknown): Promise<DockResult> {
    if (!valid()) {
      close()
      return { status: 403 }
    }
    const parsed = RoomVisit.safeParse(input)
    if (!parsed.success || !Number.isSafeInteger(id) || id < 1 || calls.has(id)) {
      return { status: 409 }
    }
    const { data } = parsed
    if (data.kind !== 'read' && data.kind !== 'post') return { status: 409 }
    if (data.kind === 'post' && (!writable || posting)) return { status: 409 }
    const body = JSON.stringify(data)
    if (Buffer.byteLength(body) > MAX_BODY) return { status: 409 }
    if (calls.size >= 3) return { status: 429, retryMs: 500 }
    clearTimeout(expire)
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(remote ? 55_000 : 15_000)
    ])
    calls.set(id, controller)
    if (data.kind === 'post') posting = true
    try {
      const response = connection
        ? await connection.visit(body, signal)
        : await visitLocal(address, body, signal)
      if (response.status === 403 || !valid()) {
        close()
        return { status: 403 }
      }
      if (response.status === 429) {
        const ms = Number(response.headers.get('X-Orca-Retry-Ms')) || 500
        return { status: 429, retryMs: Math.max(50, Math.min(1000, ms)) }
      }
      if (response.status !== 200) return { status: response.status === 409 ? 409 : 503 }
      const result = projection.parse(await response.json())
      if (!valid() || result.viewer.id !== linkId || (role && role !== result.viewer.role)) {
        close()
        return { status: 403 }
      }
      if (signal.aborted) return { status: 503 }
      role = result.viewer.role
      if (result.page) writable = role === 'contributor' && !result.page.thread?.readOnly
      return { status: 200, result }
    } catch {
      return { status: valid() ? 503 : 403 }
    } finally {
      calls.delete(id)
      if (data.kind === 'post') posting = false
    }
  }

  return {
    room,
    sender,
    visit,
    close,
    matches: (other: URL) => address.href === other.href,
    cancel: (id: number) => calls.get(id)?.abort()
  }
}

function owned(event: Sender, handle: string) {
  if (!trusted(event)) return
  const grant = grants.get(handle)
  return grant?.sender === event.sender ? grant : undefined
}

ipcMain.handle('build-point:dock-pending', (event) =>
  trusted(event)
    ? [...grants.values()]
        .filter((grant) => grant.sender === event.sender && grant.room.profile === profile())
        .map((grant) => grant.room)
    : []
)
ipcMain.handle(
  'build-point:dock-visit',
  (event, handle, id, input) => owned(event, handle)?.visit(id, input) ?? { status: 403 }
)
ipcMain.on('build-point:dock-cancel', (event, handle, id) => owned(event, handle)?.cancel(id))
ipcMain.on('build-point:dock-leave', (event, handle) => owned(event, handle)?.close())
app.once('will-quit', () => {
  for (const grant of grants.values()) grant.close()
})

export async function joinDockedRoom(offered?: { sender: WebContents; invitation: Invitation }) {
  const sender = offered?.sender ?? focusedFullWindow()?.window.webContents
  const active = profile()
  if (!sender || !active) {
    reportRoomError('Open Build Point first', 'Open the desktop window and try Join again.')
    return
  }
  const frame = sender.mainFrame
  try {
    const invitation = offered?.invitation ?? (await readRoomInvitation())
    if (
      !invitation ||
      profile() !== active ||
      !isFullTrustWindowSender(sender) ||
      sender.mainFrame !== frame ||
      mainProcessState.isQuitting
    )
      return
    const current = [...grants.values()].filter((grant) => grant.sender === sender)
    const existing = current.find(
      (grant) => grant.room.profile === active && grant.matches(invitation.address)
    )
    if (existing) {
      sender.send('build-point:dock-open', existing.room)
      return
    }
    if (current.length >= 6) {
      reportRoomError('Six threads are open', 'Leave a shared thread before joining another.')
      return
    }
    const room = { handle: randomUUID(), profile: active }
    grants.set(room.handle, openGrant(sender, room, invitation))
    sender.send('build-point:dock-open', room)
  } catch {
    reportRoomError(
      'Could not join the thread',
      'Check the invitation and the paired computer, then try again.'
    )
  }
}
