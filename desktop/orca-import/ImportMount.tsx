import { Suspense, useEffect, useState } from 'react'
import { Archive, UsersRound } from 'lucide-react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { ImportCandidate, OrcaImportAPI } from '#shared/build-point/orca-archive'

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Extend the desktop preload declaration.
  interface Window {
    buildPointImport?: OrcaImportAPI
  }
}

const ImportDialogs = lazyWithPreload(() => import('./ImportDialogs'), { reloadKey: 'bp-import' })
export type View = 'import' | 'archive' | 'profiles'
const events = {
  import: 'build-point-orca-import',
  archive: 'build-point-orca-archive',
  profiles: 'build-point-profiles'
}

export function openImportView(view: View) {
  window.dispatchEvent(new Event(events[view]))
}

export function ImportMount() {
  const [view, setView] = useState<View | null>(null)
  const id = useAppStoreKey('activeOrcaProfileId')
  const profile = useArchiveProfile(id)
  useEffect(() => {
    const handlers = (['import', 'archive', 'profiles'] as const).map((name) => {
      const open = () => setView((current) => current ?? name)
      window.addEventListener(events[name], open)
      return () => window.removeEventListener(events[name], open)
    })
    return () => {
      for (const remove of handlers) {
        remove()
      }
    }
  }, [])
  const api = window.buildPointImport
  if (!view || !api) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <ImportDialogs
        key={id}
        view={view}
        api={api}
        archive={profile}
        onView={setView}
        onClose={() => setView(null)}
      />
    </Suspense>
  )
}

function useArchiveProfile(id: string | null) {
  const [archive, setArchive] = useState<ImportCandidate | null>(null)
  useEffect(() => {
    if (!id || !window.buildPointImport) {
      return
    }
    let mounted = true
    void window.buildPointImport
      .archive()
      .then((result) => {
        if (mounted) {
          setArchive(result.ok ? result.value : null)
        }
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [id])
  return archive && archive.id === id ? archive : null
}

export function ImportedHistoryButton() {
  const profiles = useAppStoreKey('orcaProfiles')
  const id = useAppStoreKey('activeOrcaProfileId')
  const entry = useArchiveProfile(id)
  if (!window.buildPointImport || (!entry && profiles.length < 2)) {
    return null
  }
  const current = profiles.find((item) => item.id === id)
  const count = entry && !entry.needsReimport && entry.report.threads + entry.report.rooms
  return (
    <div className="mx-2 flex items-center gap-1 py-1">
      {entry ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 justify-start text-muted-foreground"
          onClick={() => openImportView('archive')}
          data-testid="bp-archive-open"
        >
          <Archive className="size-4" />
          <span className="truncate">Imported chats</span>
          {!!count && <span className="ml-auto text-xs tabular-nums">{count}</span>}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size={entry ? 'icon-sm' : 'sm'}
        className="min-w-0 justify-start text-muted-foreground"
        title="Switch profile"
        aria-label="Switch profile"
        onClick={() => openImportView('profiles')}
      >
        <UsersRound className="size-4" />
        {!entry && <span className="truncate">{current?.name || 'Switch profile'}</span>}
      </Button>
    </div>
  )
}
