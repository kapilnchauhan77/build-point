import { readFileSync } from "node:fs";

export function prepareGroupSetup({ edit, write }) {
  const renderer = 'src/renderer/src/';
  for (const file of ['ProjectGroupMount.tsx', 'ProjectGroupSetup.tsx']) {
    write(renderer + 'components/bots/groups/' + file, readFileSync(new URL(file, import.meta.url), 'utf8'));
  }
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
