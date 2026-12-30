import { useEffect, useRef, useState } from 'react'
import { Archive, ArrowRight, Check, CircleCheck, FolderOpen, LoaderCircle } from 'lucide-react'
import type {
  ImportCandidate,
  ImportPreview,
  OrcaImportAPI
} from '#shared/build-point/orca-archive'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { ImportSummary } from './ImportSummary'
import { ArchiveDialog } from './ArchiveDialog'
import type { View } from './ImportMount'

type Props = {
  view: View
  api: OrcaImportAPI
  archive: ImportCandidate | null
  onView: (view: View) => void
  onClose: () => void
}

function RestartProfile({ id, name, active }: { id: string; name: string; active?: boolean }) {
  const switching = useAppStoreKey('orcaProfileSwitching')
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full justify-start"
      disabled={switching || active}
      onClick={() => {
        void appStoreActions.switchOrcaProfile(id)
      }}
    >
      <span className="min-w-0 flex-1 truncate text-left">{name}</span>
      {active ? (
        <>
          <Check /> Current
        </>
      ) : (
        <>
          Switch &amp; restart <ArrowRight />
        </>
      )}
    </Button>
  )
}

function ProfileList({ archive, onView, onClose }: Props) {
  const profiles = useAppStoreKey('orcaProfiles')
  const active = useAppStoreKey('activeOrcaProfileId')
  return (
    <DialogContent size="form" scrollable>
      <DialogHeader>
        <DialogTitle>Build Point profiles</DialogTitle>
        <DialogDescription>
          Each profile keeps separate projects and settings. Save your edits before switching.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        {profiles.map((item) => (
          <RestartProfile key={item.id} id={item.id} name={item.name} active={item.id === active} />
        ))}
      </div>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        {archive && (
          <Button variant="outline" onClick={() => onView('archive')}>
            <Archive /> Imported chats
          </Button>
        )}
        <Button onClick={() => onView('import')}>Import from Orca…</Button>
      </DialogFooter>
    </DialogContent>
  )
}

function ImportWizard({ api, onView, onClose }: Props) {
  const [preview, setPreview] = useState<ImportPreview>()
  const [selected, setSelected] = useState<string[]>([])
  const [result, setResult] = useState<ImportCandidate[]>()
  const [phase, setPhase] = useState<'scan' | 'commit'>()
  const [error, setError] = useState('')
  const busy = !!phase
  const committing = phase === 'commit'
  const alive = useRef(true)
  const scanning = useRef(false)
  const pending = useRef('')
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (scanning.current) {
        void api.cancel('').catch(() => {})
      }
      if (pending.current) {
        void api.cancel(pending.current).catch(() => {})
      }
    }
  }, [api])
  async function scan(browse: boolean) {
    if (busy || scanning.current) {
      return
    }
    scanning.current = true
    setPhase('scan')
    setError('')
    try {
      const response = await api.preview(browse)
      if (!alive.current) {
        if (response.ok && response.value) {
          await api.cancel(response.value.ticket)
        }
        return
      }
      if (!response.ok) {
        setPreview(undefined)
        setError(response.reason)
        return
      }
      // Canceling the native folder picker keeps the previous ticket and selection.
      if (!response.value) {
        return
      }
      const data = response.value
      pending.current = data.ticket
      setPreview(data)
      setSelected(data.profiles.filter((item) => !item.existing).map((item) => item.id))
    } catch {
      if (alive.current) {
        setPreview(undefined)
        setError('Could not open the import preview. Try choosing the data folder.')
      }
    } finally {
      scanning.current = false
      if (alive.current) {
        setPhase(undefined)
      }
    }
  }

  async function commit() {
    if (!preview || busy || !selected.length) {
      return
    }
    setError('')
    pending.current = ''
    setPhase('commit')
    try {
      const response = await api.commit(preview.ticket, selected)
      if (!response.ok) {
        setError(response.reason)
        setPreview(undefined)
        return
      }
      setResult(response.value)
      await appStoreActions.fetchOrcaProfiles()
    } catch {
      setPreview(undefined)
      setError('Could not confirm the import. Check your profile list before trying again.')
    } finally {
      setPhase(undefined)
    }
  }

  const available = preview?.profiles.some((p) => !p.existing)
  return (
    <DialogContent
      size="form"
      busy={committing}
      scrollable
      className="sm:max-w-xl"
      onInteractOutside={(event) => {
        if (busy) {
          event.preventDefault()
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {result ? 'Import complete' : preview ? 'Review your import' : 'Import from Orca'}
        </DialogTitle>
        <DialogDescription>
          {result
            ? 'Your original profile is still active. Switch when you’re ready to restart Build Point.'
            : preview
              ? 'Each selection becomes a separate Build Point profile. Your current projects and settings stay in place.'
              : 'Bring your projects, saved chats, settings and provider choices into a new Build Point profile on this computer.'}
        </DialogDescription>
      </DialogHeader>
      {busy ? (
        <p role="status" className="flex items-center gap-2 py-5 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          {committing
            ? 'Checking the source and adding your profiles…'
            : 'Reading local profiles and saved conversations…'}
        </p>
      ) : result ? (
        <div className="space-y-3 text-sm" data-testid="bp-import-finished">
          <p className="flex items-center gap-2">
            <CircleCheck className="size-4" />
            Open Imported chats in the sidebar to read your conversations.
          </p>
          {result.map((profile) => (
            <RestartProfile key={profile.id} id={profile.id} name={profile.name} />
          ))}
          <p className="text-muted-foreground">
            Reconnect providers in Settings → AI Provider Accounts. Use Build Point Profiles… to
            return to your original profile.
          </p>
        </div>
      ) : preview ? (
        <div className="space-y-3" data-testid="bp-import-preview">
          <p className="break-all font-mono text-xs text-muted-foreground">{preview.source}</p>
          <div className="divide-y divide-border rounded-lg border border-border p-3">
            {preview.profiles.map((p) => (
              <ImportSummary
                key={p.id}
                profile={p}
                selected={selected.includes(p.id)}
                onToggle={() =>
                  setSelected((ids) =>
                    ids.includes(p.id) ? ids.filter((id) => id !== p.id) : [...ids, p.id]
                  )
                }
              />
            ))}
            {preview.excluded > 0 && (
              <p className="pt-2 text-sm">Unsupported profiles skipped · {preview.excluded}</p>
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {available
              ? 'Project files stay in their original folders. Edits from either app affect those files. Chats are private copies. You can use them to draft new messages.'
              : 'No new profiles to import from this folder.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2 text-sm leading-relaxed">
          <p>Quit Orca for a consistent snapshot. You’ll review the contents before importing.</p>
          <p className="text-muted-foreground">
            This is a one-time copy. Nothing is written to Orca. Passwords, sign-ins and running
            agents stay behind.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={committing} onClick={onClose}>
          {result ? 'Stay in this profile' : 'Cancel'}
        </Button>
        {!result && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                void scan(true)
              }}
            >
              <FolderOpen /> Choose folder
            </Button>
            {!preview ? (
              <Button
                type="button"
                disabled={busy}
                data-testid="bp-import-scan"
                onClick={() => {
                  void scan(false)
                }}
              >
                Preview import
              </Button>
            ) : available ? (
              <Button
                type="button"
                disabled={busy || !selected.length}
                data-testid="bp-import-commit"
                onClick={() => {
                  void commit()
                }}
              >
                {selected.length > 1 ? `Import ${selected.length} profiles` : 'Import profile'}
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => onView('profiles')}>
                View profiles
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </DialogContent>
  )
}

function LockedArchive({ api, archive, onView, onClose }: Props) {
  const profiles = useAppStoreKey('orcaProfiles')
  const active = useAppStoreKey('activeOrcaProfileId')
  const [copy, setCopy] = useState<string | null>()
  useEffect(() => {
    let current = true
    void api
      .archive(true)
      .then((result) => {
        if (current) {
          const entry = result.ok ? result.value : null
          setCopy(
            entry?.needsReimport && entry.id === archive?.id ? (entry.filteredCopyId ?? null) : null
          )
        }
      })
      .catch(() => {
        if (current) {
          setCopy(null)
        }
      })
    return () => {
      current = false
    }
  }, [api, archive?.id])
  const filtered =
    active === archive?.id && copy && copy !== active
      ? profiles.find((item) => item.id === copy && item.kind === 'local')
      : undefined
  return (
    <DialogContent size="form" scrollable>
      <DialogHeader>
        <DialogTitle>
          {copy === undefined
            ? 'Imported chats'
            : filtered
              ? 'Open your filtered chats'
              : 'Re-import your Orca chats'}
        </DialogTitle>
        <DialogDescription>
          Build Point locked this archive because an earlier import could include another person’s
          private bot messages.{' '}
          {copy === undefined
            ? 'Checking for a filtered copy…'
            : filtered
              ? 'A filtered copy is available in the profile below. Save your work before switching.'
              : 'Import the original Orca profile again to create a filtered copy. Your existing profile and files will stay in place.'}
        </DialogDescription>
      </DialogHeader>
      {filtered && <RestartProfile id={filtered.id} name={filtered.name} />}
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        {copy !== undefined && !filtered && (
          <Button onClick={() => onView('import')}>Import from Orca…</Button>
        )}
      </DialogFooter>
    </DialogContent>
  )
}

export default function ImportDialogs(props: Props) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          props.onClose()
        }
      }}
    >
      {props.view === 'import' ? (
        <ImportWizard {...props} />
      ) : props.view === 'archive' && props.archive?.needsReimport ? (
        <LockedArchive {...props} />
      ) : props.view === 'archive' && props.archive ? (
        <ArchiveDialog
          api={props.api}
          archive={props.archive}
          onClose={props.onClose}
          profiles={() => props.onView('profiles')}
        />
      ) : (
        <ProfileList {...props} />
      )}
    </Dialog>
  )
}
