import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type WebContents
} from 'electron'
import { mainProcessState } from '../startup/main-process-state'
import { focusedFullWindow, isFullTrustWindowSender } from '../window/app-window-registry'
import { joinDockedRoom } from './room-dock-host'
import { sendInvitation, startInvitationReceiver } from './invitation-transport'

const shape =
  /^http:\/\/127\.0\.0\.1:(1?677[23])\/web-index\.html\?room=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}#[\w-]{43}$/
const profile = () => mainProcessState.activeOrcaProfile?.profile.id
const installedPeer = () => {
  const env = process.env
  const isolated = env.BUILD_POINT_ISOLATED_ROOMS === '1'
  const enabled =
    (env.ORCA_BACKGROUND_LAUNCH === '1') === isolated &&
    (isolated || (env.ORCA_E2E_HEADLESS !== '1' && env.ORCA_E2E_HEADFUL !== '1')) &&
    env.ORCA_ORCAD_SIDECAR !== '1' &&
    app.isPackaged
  return {
    host: enabled ? (env.BUILD_POINT_SSH_HOST ?? '') : '',
    platform: process.platform,
    isolated
  }
}

// The renderer may offer a link it already holds. The main process owns
// pairing, both confirmation dialogs and the lifetime of the transfer.
export function registerPairedInvitations({ platform, host, isolated } = installedPeer()) {
  const mac = platform === 'darwin'
  const destination = mac ? 'Linux' : 'Mac'
  const enabled = (mac || platform === 'linux') && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(host)
  let stop: (() => void) | undefined
  let pending: AbortController | undefined
  let finished = false
  let offeredAt = -Infinity

  function alive(sender: WebContents) {
    return (
      enabled &&
      !finished &&
      !mainProcessState.isServeMode &&
      !mainProcessState.isQuitting &&
      !!profile() &&
      !sender.isDestroyed() &&
      isFullTrustWindowSender(sender)
    )
  }
  function valid(value: unknown, remote: boolean): value is string {
    const port = (mac !== remote ? 6773 : 6772) + (isolated ? 10000 : 0)
    if (
      typeof value !== 'string' ||
      value.length > 160 ||
      shape.exec(value)?.[1] !== String(port)
    ) {
      return false
    }
    return remote || new URL(value).origin === mainProcessState.core.runtimeRpc?.roomWebOrigin()
  }
  function authorized(event: IpcMainInvokeEvent, url: unknown): url is string {
    return (
      alive(event.sender) &&
      !!event.senderFrame &&
      event.senderFrame === event.sender.mainFrame &&
      valid(url, false)
    )
  }

  async function confirm(sender: WebContents, url: string, receiving: boolean) {
    const parent = BrowserWindow.fromWebContents(sender)
    if (!parent || parent.isDestroyed() || pending || !alive(sender)) {
      return 'unavailable'
    }
    const active = profile()
    const frame = sender.mainFrame
    const controller = new AbortController()
    pending = controller
    const abort = () => controller.abort()
    const timeout = setTimeout(abort, 90_000)
    sender.once('destroyed', abort)
    sender.once('render-process-gone', abort)
    sender.once('did-start-navigation', abort)
    try {
      const { response } = await dialog.showMessageBox(parent, {
        type: 'question',
        title: 'Build Point',
        message: receiving
          ? `Join a shared thread from ${destination}?`
          : `Send this invitation to ${destination}?`,
        detail: receiving
          ? `Open a shared thread on the paired computer (${
              host
            }) in your workspace. Only join if you expected this invitation. Messages you send will be visible there.`
          : `The user of Build Point on ${
              host
            } will be asked to join. Anyone with this link can read the thread. Contributors can also send messages and may start agent work. You can revoke access from Share.`,
        buttons: ['Cancel', receiving ? 'Join' : 'Send invitation'],
        defaultId: 0,
        cancelId: 0,
        signal: controller.signal
      })
      if (
        response !== 1 ||
        controller.signal.aborted ||
        !alive(sender) ||
        profile() !== active ||
        frame !== sender.mainFrame ||
        !valid(url, receiving)
      ) {
        return 'cancelled'
      }
      if (receiving) {
        await joinDockedRoom({
          sender,
          invitation: { address: new URL(url), remote: true, host, isolated }
        })
        return 'opened'
      }
      return (await sendInvitation(host, url, isolated, controller.signal)) ? 'sent' : 'unavailable'
    } catch {
      return 'unavailable'
    } finally {
      clearTimeout(timeout)
      sender.removeListener('destroyed', abort)
      sender.removeListener('render-process-gone', abort)
      sender.removeListener('did-start-navigation', abort)
      if (pending === controller) {
        pending = undefined
      }
    }
  }

  ipcMain.handle('build-point:invite-target', (event, url: unknown) =>
    authorized(event, url) ? destination : null
  )
  ipcMain.handle('build-point:invite-send', (event, url: unknown) =>
    authorized(event, url) ? confirm(event.sender, url, false) : 'unavailable'
  )

  app.once('will-quit', () => {
    finished = true
    pending?.abort()
    stop?.()
  })
  if (!enabled) {
    return
  }
  void app
    .whenReady()
    .then(() => {
      if (finished || mainProcessState.isServeMode || mainProcessState.isQuitting) {
        return
      }
      stop = startInvitationReceiver(isolated, (url) => {
        if (pending || finished || !valid(url, true) || performance.now() - offeredAt < 5000) {
          return false
        }
        const window = focusedFullWindow()?.window
        if (!window || window.isDestroyed() || !alive(window.webContents)) {
          return false
        }
        offeredAt = performance.now()
        void confirm(window.webContents, url, true).catch(() => {})
        return true
      })
    })
    .catch(() => {
      // A local socket conflict must leave clipboard joining available.
    })
}
