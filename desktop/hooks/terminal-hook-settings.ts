import { app, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { focusedFullWindow, isFullTrustWindowSender } from '../window/app-window-registry'
import { approved, canConfigureHooks, saveApproval } from '../startup/terminal-hook-consent'

function fromOwner(event: IpcMainInvokeEvent): boolean {
  return (
    app.isPackaged &&
    canConfigureHooks() &&
    isFullTrustWindowSender(event.sender) &&
    event.senderFrame === event.sender.mainFrame
  )
}

function state() {
  return {
    active: process.env.BUILD_POINT_MANAGED_HOOKS_ACTIVE === '1',
    next: approved(app.getPath('userData'))
  }
}

let dialogOpen = false
ipcMain.handle('build-point:terminal-mode', (event) => (fromOwner(event) ? state() : null))
ipcMain.handle('build-point:terminal-change', async (event, enable: unknown) => {
  if (!fromOwner(event) || typeof enable !== 'boolean' || dialogOpen) return null
  const owner = focusedFullWindow()?.window
  if (!owner || owner.webContents !== event.sender) return null
  if (state().next === enable) return state()

  const profile = app.getPath('userData')
  const frame = event.senderFrame
  dialogOpen = true
  try {
    const { response } = await dialog.showMessageBox(owner, {
      type: 'warning',
      buttons: ['Cancel', enable ? 'Allow after restart' : 'Stop after restart'],
      cancelId: 0,
      defaultId: 0,
      message: enable
        ? 'Let Build Point manage terminal agent hooks?'
        : 'Stop managing terminal agent hooks?',
      detail: enable
        ? 'On restart, Build Point can install status and permission hooks in the configured agent accounts. Those settings may affect other apps and terminals using the same accounts. Use separate provider profiles if you need to keep them independent.'
        : 'Build Point will stop managing these settings after restart. Existing provider files stay in place. To remove hooks, first cancel and turn off Agent status hooks.'
    })
    if (!fromOwner(event) || frame !== event.senderFrame || profile !== app.getPath('userData')) {
      return null
    }
    if (response === 1 && state().next !== enable) saveApproval(profile, enable)
    return state()
  } finally {
    dialogOpen = false
  }
})
