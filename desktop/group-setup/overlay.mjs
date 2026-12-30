import { readFileSync } from "node:fs";

export function prepareGroupSetup({ edit, write }) {
  const renderer = 'src/renderer/src/';
  for (const file of ['ProjectGroupMount.tsx', 'ProjectGroupSetup.tsx', 'project-pair.ts', 'use-project-pair.tsx']) {
    write(renderer + 'components/bots/groups/' + file, readFileSync(new URL(file, import.meta.url), 'utf8'));
  }
  edit(renderer + 'components/bots/groups/BotGroupMembersDialog.tsx', [
    ["import { missingText }", `import { useProjectPair } from './use-project-pair'
import { missingText }`],
    ['  availableBots,\n  onClose', '  availableBots,\n  localPairProjectId,\n  onClose'],
    ['  availableBots?: readonly Bot[]', '  availableBots?: readonly Bot[]\n  localPairProjectId?: string'],
    ['  const filterRef = useRef', `  const pair = useProjectPair(
    !group && availableBots && canMix ? localPairProjectId : undefined,
    allBots,
    selected,
    setSelected
  )
  const filterRef = useRef`],
    ['  const missing = needsLocal', '  const missing = pair.issue ?? (needsLocal'],
    ['missingText(botGroupMissing(order.length, name, group !== undefined))',
      'missingText(botGroupMissing(order.length, name, group !== undefined)))'],
    ['    setSelected(on ?', '    pair.choose(on ?'],
    ['purpose={purposes.get(key) ?? null}', 'purpose={pair.detail(bot, purposes.get(key) ?? null)}'],
    ['    setSaving(true)', `    const issue = pair.validate(picked.length)
    if (issue) {
      setError(issue)
      return
    }
    setSaving(true)`],
    [`            <Label id="bot-group-members">{t('bots.groups.members', 'Members')}</Label>`,
      `            <Label id="bot-group-members" className={pair.project ? 'min-w-0' : undefined}>
              {t('bots.groups.members', 'Members')}
              {pair.project ? <span className="truncate"> · {pair.project}</span> : null}
            </Label>
            {pair.action(saving, query)}`],
    ['          {showFilter ? (', `          {pair.summary ? (
            <p role="status" className="text-xs break-words text-muted-foreground">{pair.summary}</p>
          ) : null}
          {showFilter ? (`],
  ]);
  edit('src/main/menu/register-app-menu.ts', [
    [`        {
          id: 'build-point-share-room',`, `        {
          id: 'build-point-create-group',
          label: 'Set Up Multi-Agent Group…',
          click: () => { focusedFullWindow()?.window.webContents.send('ui:setupBuildPointGroup') }
        },
        { type: 'separator' },
        {
          id: 'build-point-share-room',`],
  ]);
  edit('src/preload/index.ts', [
    ["    ipcRenderer.on('ui:shareBuildPointRoom', () => {", `    ipcRenderer.on('ui:setupBuildPointGroup', () => {
      window.dispatchEvent(new Event('build-point-group-setup'))
    })
    ipcRenderer.on('ui:shareBuildPointRoom', () => {`],
  ]);
  edit(renderer + 'App.tsx', [
    ['import { ThreadSharing }', `import { ProjectGroupMount } from '@/components/bots/groups/ProjectGroupMount'
import { ThreadSharing }`],
    ['                <AppBackgroundServices />', `                <AppBackgroundServices />
                {desktop && window.buildPointRooms && <ProjectGroupMount />}`],
  ]);
}
