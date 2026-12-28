import { app, BrowserWindow, clipboard, dialog, session } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mainProcessState } from '../startup/main-process-state'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'

const isolated = process.env.ORCA_BACKGROUND_LAUNCH === '1' && process.env.BUILD_POINT_ISOLATED_ROOMS === '1'
const linuxPort = isolated ? '16772' : '6772'
const macPort = isolated ? '16773' : '6773'
const peerPort = process.platform === 'darwin' ? linuxPort : macPort
const localPort = process.platform === 'darwin' ? macPort : linuxPort

type Tunnel = {
  child: ChildProcessWithoutNullStreams
  ready: Promise<void>
  leases: number
  windows: Set<BrowserWindow>
  forwardingDenied: boolean
}
let active: Tunnel | undefined
let quitting = false

function report(message: string, detail: string) {
  if (quitting) return
  if (isBackgroundLaunch()) {
    console.warn('[Build Point]', message)
    return
  }
  void dialog.showMessageBox({ type: 'info', title: 'Build Point', message, detail })
}

function disconnect(tunnel: Tunnel) {
  if (active !== tunnel) return
  active = undefined
  if (tunnel.child.exitCode === null && !tunnel.child.killed) {
    tunnel.child.stdin.end()
    tunnel.child.kill()
  }
  for (const win of tunnel.windows) if (!win.isDestroyed()) win.destroy()
}

// A user can still cancel before-quit and keep working.
app.once('will-quit', () => {
  quitting = true
  if (active) disconnect(active)
})

function openTunnel(host: string): Tunnel {
  // An SSH configuration alias is chosen by the launching user, never by the invitation.
  const forward = ['127.0.0.1', peerPort, '127.0.0.1', peerPort].join(':')
  const child = spawn('/usr/bin/ssh', [
    '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'UpdateHostKeys=no',
    '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'ControlPersist=no',
    '-o', 'ConnectTimeout=40', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2',
    '-o', 'ExitOnForwardFailure=yes', '-L', forward, host,
    "printf 'build-point-ready\\n'; exec cat >/dev/null"
  ], { stdio: 'pipe', env: { ...process.env, LC_ALL: 'C', SSH_ASKPASS_REQUIRE: 'never' } })
  const tunnel: Tunnel = {
    child, ready: Promise.resolve(), leases: 0, windows: new Set(), forwardingDenied: false
  }
  active = tunnel
  child.stderr.on('data', (chunk) => {
    if (String(chunk).includes('administratively prohibited')) tunnel.forwardingDenied = true
  })
  child.stdin.on('error', () => {})
  tunnel.ready = new Promise<void>((resolve, reject) => {
    let connected = false
    let data = ''
    const failed = () => {
      clearTimeout(timer)
      const hadWindows = tunnel.windows.size > 0
      disconnect(tunnel)
      if (connected && hadWindows) {
        report('Shared room disconnected', 'Check the other computer and choose Join again with your link.')
      }
      reject(new Error('Room connection unavailable'))
    }
    const timer = setTimeout(failed, 55000)
    child.once('error', failed)
    child.once('exit', failed)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (connected || active !== tunnel) return
      data = (data + chunk).slice(-2048)
      if (!data.split('\n').includes('build-point-ready')) return
      connected = true
      clearTimeout(timer)
      resolve()
    })
  })
  return tunnel
}

export async function joinSharedRoom(): Promise<void> {
  // Only read the clipboard in response to the explicit Join menu action.
  const invitation = (await clipboard.readText().catch(() => '')).trim()
  if (quitting) return
  const match = /^http:\/\/127\.0\.0\.1:(1?677[23])\/web-index\.html\?room=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}#[\w-]{43}$/.exec(invitation)
  if (!match || (match[1] !== localPort && match[1] !== peerPort)) {
    report('Copy a Build Point room link', 'Use Share in a bot group or thread. Keep the suggested local address and copy the complete private link, then choose Join again.')
    return
  }
  const remote = match[1] === peerPort
  if (!remote && mainProcessState.core.runtimeRpc?.roomWebOrigin() !== new URL(invitation).origin) {
    report('This room is unavailable', 'Check that Build Point is sharing on port ' + localPort + ' here. If another app uses this port, close it and restart Build Point.')
    return
  }
  const host = process.env.BUILD_POINT_SSH_HOST ?? ''
  if (remote && (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(host) || process.platform === 'win32')) {
    report('Configure a trusted SSH connection', 'Start Build Point with BUILD_POINT_SSH_HOST set to an existing SSH host alias for the other computer.')
    return
  }
  let tunnel: Tunnel | undefined
  let room: BrowserWindow | undefined
  let guest: Electron.Session | undefined
  let released = false
  const valid = () => !quitting && !released && (!tunnel || tunnel === active)
  const release = () => {
    if (released) return
    released = true
    if (guest) {
      void guest.closeAllConnections().catch(() => {})
      void guest.clearStorageData().catch(() => {})
    }
    if (tunnel) {
      if (room) tunnel.windows.delete(room)
      if (--tunnel.leases === 0) disconnect(tunnel)
    }
  }
  try {
    if (remote) {
      // A lease includes pending joins. Closing the first window cannot interrupt the second.
      tunnel = active ?? openTunnel(host)
      tunnel.leases++
      await tunnel.ready
      if (!valid()) throw new Error('Disconnected')
    }
    const address = new URL(invitation)
    guest = session.fromPartition('build-point-room-' + randomUUID(), { cache: false })
    guest.setPermissionCheckHandler(() => false)
    guest.setPermissionRequestHandler((_sender, _permission, done) => done(false))
    guest.on('will-download', (event) => event.preventDefault())
    guest.webRequest.onBeforeRequest((details, done) => {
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
    tunnel?.windows.add(room)
    room.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    room.webContents.on('will-navigate', (event) => event.preventDefault())
    room.webContents.on('will-redirect', (event) => event.preventDefault())
    room.once('closed', release)
    await room.loadURL(invitation)
  } catch {
    if (released) return
    if (room && !room.isDestroyed()) room.destroy()
    release()
    report('Could not join the shared room', tunnel?.forwardingDenied
      ? 'The other computer does not allow SSH forwarding. Try hosting the room on this computer instead.'
      : remote
        ? 'Keep Build Point running on the other computer. Check the trusted SSH connection and make sure port ' + peerPort + ' is free here. Then choose Join again.'
        : 'Check that the room is still shared on this computer, copy a fresh invitation and try again.')
  }
}
