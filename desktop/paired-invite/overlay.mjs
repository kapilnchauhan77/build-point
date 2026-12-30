import { readFileSync } from 'node:fs'

export function preparePairedInvitations({ edit, write }) {
  const main = 'src/main/menu/'
  const group = 'src/renderer/src/components/bots/groups/'
  const copy = (root, file) => write(root + file, readFileSync(new URL(file, import.meta.url), 'utf8'))
  copy(main, 'invitation-transport.ts')
  copy(main, 'invitation-service.ts')
  copy(group, 'SendInvitation.tsx')
  edit(main + 'register-app-menu.ts', [
    ["import { joinDockedRoom } from './room-dock-host'", `import { joinDockedRoom } from './room-dock-host'
import { registerPairedInvitations } from './invitation-service'`],
    ["let lastRegisterOptions: RegisterAppMenuOptions | null = null", `registerPairedInvitations()

let lastRegisterOptions: RegisterAppMenuOptions | null = null`]
  ])
  edit('src/preload/index.ts', [
    ["    contextBridge.exposeInMainWorld('buildPointDock', {", `    contextBridge.exposeInMainWorld('buildPointInvite', {
      target: (url: string) => ipcRenderer.invoke('build-point:invite-target', url),
      send: (url: string) => ipcRenderer.invoke('build-point:invite-send', url)
    })
    contextBridge.exposeInMainWorld('buildPointDock', {`]
  ])
  edit(group + 'BotGroupShareDialog.tsx', [
    ["import { ShareLinkCopyButton }", `import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { SendInvitation } from './SendInvitation'
import { ShareLinkCopyButton }`],
    ["  const value = address ?? result?.localOrigin ?? ''", `  const locale = useIntlLocale()
  const invitationId = invitation && URL.canParse(invitation)
    ? new URL(invitation).searchParams.get('room')
    : null
  const issued = invitationId ? result?.links.find((link) => link.id === invitationId) : undefined
  const value = address ?? result?.localOrigin ?? ''`],
    [`      {!changed && invitation && (
        <div className="grid gap-1">`, `      {!changed && invitation && issued && (
        <div className="grid gap-1">
          <p className="text-xs" data-build-point-access={issued.role}>
            <strong>{issued.role === 'contributor' ? contributor : viewer}</strong>
            {' · '}<bdi className="break-words">{issued.name}</bdi>
            {' · '}{t('bots.room.expires', 'Expires {{date}}', {
              date: new Date(issued.expiresAt).toLocaleString(locale)
            })}
          </p>`],
    [`            <ShareLinkCopyButton url={invitation} />
          </div>`, `            <ShareLinkCopyButton url={invitation} />
          </div>
          {(project || group?.hostId === LOCAL_EXECUTION_HOST_ID) && available && (
            <SendInvitation url={invitation} disabled={busy || error} />
          )}`]
  ])
}
