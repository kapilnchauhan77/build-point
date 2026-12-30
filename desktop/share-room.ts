import { app, BrowserWindow, clipboard, dialog, session } from 'electron'
import { createRoomConnection } from './room-connection'
import { handleNativeInvitation } from './native-handoff'
import { configureRoomPartition } from './room-partition'
import { randomUUID } from 'node:crypto'
import { mainProcessState } from '../startup/main-process-state'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'

const isolated = process.env.ORCA_BACKGROUND_LAUNCH === '1' && process.env.BUILD_POINT_ISOLATED_ROOMS === '1'
const linuxPort = isolated ? '16772' : '6772'
const macPort = isolated ? '16773' : '6773'
const peerPort = process.platform === 'darwin' ? linuxPort : macPort
const localPort = process.platform === 'darwin' ? macPort : linuxPort
// No grant, script, file or network dependency while the other computer signs in.
const openingPage = 'data:text/html;charset=utf-8,' + encodeURIComponent(`
  <!doctype html><html lang="en"><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>Build Point · Shared room</title>
  <style>
    :root { color-scheme: light dark }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 15px system-ui }
  </style>
  <main role="status">Opening room…</main>
`)

type Connection = ReturnType<typeof createRoomConnection>
const active = new Set<Connection>()
let quitting = false

export function reportRoomError(message: string, detail: string) {
  if (quitting) return
  if (isBackgroundLaunch()) {
    console.warn('[Build Point]', message)
    return
  }
  void dialog.showMessageBox({ type: 'info', title: 'Build Point', message, detail })
}

// A user can still cancel before-quit and keep working.
app.once('will-quit', () => {
  quitting = true
  for (const connection of active) connection.close()
  active.clear()
})

export async function readRoomInvitation() {
  // Only read the clipboard in response to the explicit Join menu action.
  const raw = await clipboard.readText().catch(() => '')
  if (quitting) return
  if (await handleNativeInvitation(raw, {
    background: isBackgroundLaunch(),
    quitting: () => quitting,
    report: reportRoomError,
    confirm: (options) => dialog.showMessageBox(options)
  })) return
  if (quitting) return
  const invitation = raw.trim()
  const match = /^http:\/\/127\.0\.0\.1:(1?677[23])\/web-index\.html\?room=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}#[\w-]{43}$/.exec(invitation)
  if (!match || (match[1] !== localPort && match[1] !== peerPort)) {
    reportRoomError('Copy a Build Point room link', 'Use Share in a bot group or thread. Keep the suggested local address and copy the complete private link, then choose Join again.')
    return
  }
  const remote = match[1] === peerPort
  if (!remote && mainProcessState.core.runtimeRpc?.roomWebOrigin() !== new URL(invitation).origin) {
    reportRoomError('This room is unavailable', 'Check that Build Point is sharing on port ' + localPort + ' here. If another app uses this port, close it and restart Build Point.')
    return
  }
  const host = process.env.BUILD_POINT_SSH_HOST ?? ''
  if (remote && (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(host) || process.platform === 'win32')) {
    reportRoomError('Configure a trusted SSH connection', 'Start Build Point with BUILD_POINT_SSH_HOST set to an existing SSH host alias for the other computer.')
    return
  }
  return { address: new URL(invitation), remote, host, isolated }
}

export async function joinSharedRoom(): Promise<void> {
  const request = await readRoomInvitation()
  if (!request || quitting) return
  const { address, remote, host } = request
  const invitation = address.href
  let connection: Connection | undefined
  let room: BrowserWindow | undefined
  let guest: Electron.Session | undefined
  let partitionConfigured = false
  let released = false
  const valid = () => !quitting && !released && (!connection || active.has(connection))
  const release = () => {
    if (released) return
    released = true
    if (guest) {
      // Electron retains the partition after its last window closes. Drop
      // the invitation-bearing closures and deny any late requests.
      guest.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }))
      if (partitionConfigured) guest.protocol.unhandle('http')
      void guest.closeAllConnections().catch(() => {})
      void guest.clearStorageData().catch(() => {})
    }
    if (connection) {
      active.delete(connection)
      connection.close()
    }
  }
  try {
    guest = session.fromPartition('build-point-room-' + randomUUID(), { cache: false })
    if (remote) guest.setUserAgent(guest.getUserAgent() + ' BuildPointRoom/1')
    guest.setPermissionCheckHandler(() => false)
    guest.setPermissionRequestHandler((_sender, _permission, done) => done(false))
    guest.on('will-download', (event) => event.preventDefault())
    guest.webRequest.onBeforeRequest((details, done) => {
      if (remote && !partitionConfigured) {
        const opening = details.method === 'GET' && details.resourceType === 'mainFrame' &&
          details.url === openingPage
        return done({ cancel: !valid() || !opening })
      }
      const url = URL.canParse(details.url) ? new URL(details.url) : null
      const allowed = valid() && url?.origin === address.origin &&
        (details.resourceType !== 'mainFrame' ||
          (url.pathname === address.pathname && url.search === address.search)) &&
        (details.method === 'GET' || (details.method === 'POST' && url.pathname === '/api/room'))
      done({ cancel: !allowed })
    })
    await guest.setProxy({ mode: 'direct' })
    if (!valid()) throw new Error('Disconnected')
    room = new BrowserWindow({
      width: 920, height: 760, minWidth: 360, minHeight: 420,
      show: !isBackgroundLaunch(), title: 'Build Point · Shared room',
      autoHideMenuBar: true,
      webPreferences: {
        session: guest, sandbox: true, nodeIntegration: false, contextIsolation: true,
        webSecurity: true, webviewTag: false, devTools: false
      }
    })
    room.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    room.webContents.on('will-navigate', (event) => event.preventDefault())
    room.webContents.on('will-redirect', (event) => event.preventDefault())
    room.once('closed', release)
    if (remote) {
      connection = createRoomConnection(host, address, isolated)
      active.add(connection)
      await Promise.all([connection.ready, room.loadURL(openingPage)])
      if (!valid()) throw new Error('Disconnected')
      configureRoomPartition(guest, address, connection.visit)
      partitionConfigured = true
    }
    await room.loadURL(invitation)
  } catch {
    if (released) return
    if (room && !room.isDestroyed()) room.destroy()
    release()
    reportRoomError('Could not join the shared room', remote
      ? 'Open Build Point on the other computer. Check the trusted SSH login and update both copies of Build Point, then choose Join again.'
      : 'Check that the room is still shared on this computer, copy a fresh invitation and try again.')
  }
}
