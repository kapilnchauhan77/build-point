import { readFileSync } from 'node:fs'

const components = 'src/renderer/src/components/'
const main = 'src/main/'

export function prepareOneTimeImport({ edit, write }) {
  const copy = (root, file) => write(root + file, readFileSync(new URL(file, import.meta.url), 'utf8'))
  copy('src/shared/build-point/', 'orca-archive.ts')
  for (const name of [
    'archive-access', 'archive-pages', 'archive-store', 'catalog', 'catalog-utils', 'retired-workspaces', 'conversation-privacy', 'desktop-service', 'fresh-profile',
    'group-lines', 'group-reader', 'history-journal', 'history-lines', 'history-reader',
    'import-contract', 'import-errors', 'import-types', 'import-worker-entry',
    'prefs-layout', 'prefs-map', 'prefs-providers', 'prefs-safe', 'prepare-import', 'project-relationships',
    'publish', 'read-snapshot', 'session-privacy', 'snapshot-profiles', 'terminal-previews', 'worker-client', 'worktree-identities'
  ]) copy(main + 'build-point-import/', name + '.ts')
  for (const file of [
    'ArchiveDialog.tsx', 'ArchiveMessages.tsx', 'ArchiveReader.tsx', 'ImportDialogs.tsx', 'ImportMount.tsx',
    'ImportSummary.tsx', 'continue-chat.ts'
  ]) copy(components + 'build-point-import/', file)
  edit(main + 'worker-threads/worker-thread-roles.ts', [
    ["  | 'orca-profile-state-backup'", "  | 'orca-profile-state-backup'\n  | 'build-point-import'"]
  ])
  edit(main + 'index.ts', [
    ["ipcMain.handle('build-point:thread-links',", `ipcMain.handle('build-point:profile-import', async (event, action, arg, input) => {
  const { isFullTrustRendererSender } = await import('./ipc/renderer-requests/main-renderer-sender-trust')
  if (!isFullTrustRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false, reason: 'Open the local desktop to import a profile.' }
  }
  const { importCommand } = await import('./build-point-import/desktop-service')
  return importCommand(event.sender, action, arg, input)
})

ipcMain.handle('build-point:thread-links',`]
  ])
  edit('src/preload/index.ts', [
    ["    contextBridge.exposeInMainWorld('buildPointRooms', {", `    const profileImport = (action: string, arg?: unknown, input?: unknown) =>
      ipcRenderer.invoke('build-point:profile-import', action, arg, input)
    contextBridge.exposeInMainWorld('buildPointImport', {
      preview: (browse: unknown) => profileImport('preview', browse),
      commit: (ticket: unknown, ids: unknown) => profileImport('commit', ticket, ids),
      cancel: (ticket: unknown) => profileImport('cancel', ticket),
      archive: (findCopy?: boolean) => profileImport('archive', findCopy === true),
      page: (profile: unknown, query: unknown) => profileImport('page', profile, query),
      save: (profile: unknown, attachment: unknown) => profileImport('save', profile, attachment)
    })
    ipcRenderer.on('ui:importOrcaProfile', () => window.dispatchEvent(new Event('build-point-orca-import')))
    ipcRenderer.on('ui:buildPointProfiles', () => window.dispatchEvent(new Event('build-point-profiles')))
    contextBridge.exposeInMainWorld('buildPointRooms', {`]
  ])
  edit(main + 'menu/register-app-menu.ts', [
    ['  const macAppMenu: Electron.MenuItemConstructorOptions = {', `  const importItem: Electron.MenuItemConstructorOptions = {
    label: 'Import from Orca…',
    click: () => { focusedFullWindow()?.window.webContents.send('ui:importOrcaProfile') }
  }
  const profilesItem: Electron.MenuItemConstructorOptions = {
    label: 'Build Point Profiles…',
    click: () => { focusedFullWindow()?.window.webContents.send('ui:buildPointProfiles') }
  }
  const macAppMenu: Electron.MenuItemConstructorOptions = {`],
    ['      settingsItem,\n', '      settingsItem,\n      importItem,\n      profilesItem,\n'],
    ['    submenu: [settingsItem, {', '    submenu: [settingsItem, importItem, profilesItem, {']
  ])
  edit('src/renderer/src/App.tsx', [
    ['import { ProjectGroupMount }', `import { ImportMount } from '@/components/build-point-import/ImportMount'
import { ProjectGroupMount }`],
    ['                {desktop && window.buildPointRooms && <ProjectGroupMount />}', `                {desktop && window.buildPointRooms && <ProjectGroupMount />}
                {desktop && window.buildPointImport && <ImportMount />}`]
  ])
  edit(components + 'sidebar/index.tsx', [
    ['import SidebarToolbar from', `import { ImportedHistoryButton } from '../build-point-import/ImportMount'
import SidebarToolbar from`],
    ['                  <SidebarUpdatePillGate />', `                  <SidebarUpdatePillGate />
                  {window.buildPointImport && <ImportedHistoryButton />}`]
  ])
  edit(components + 'settings/general/GeneralPane.tsx', [
    ["import { AppWindow, Folder, GitFork } from 'lucide-react'", `import { AppWindow, Folder, GitFork, Import } from 'lucide-react'
import { openImportView } from '@/components/build-point-import/ImportMount'`],
    ['      {showNavigation || showRuntime || showDefaultWorktreeHost ? (', `      {window.buildPointImport && hostScope.target.kind === 'local' && matchesSettingsSearch(query, {
        title: 'Import from Orca', keywords: ['profiles', 'settings', 'providers', 'chats', 'projects']
      }) && (
        <SettingsGroup title="Profile">
          <SettingsNavigationRow icon={<Import className="size-4" />} title="Import from Orca"
            description="Copy projects, chats and preferences once" onClick={() => openImportView('import')} />
        </SettingsGroup>
      )}
      {showNavigation || showRuntime || showDefaultWorktreeHost ? (`]
  ])
}
