import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Archive, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type {
  ImportedThread,
  ImportCandidate,
  OrcaImportAPI
} from '#shared/build-point/orca-archive'
import { MarkedText } from './ArchiveMessages'
import { ArchiveReader, readArchivePage } from './ArchiveReader'
import { ImportDetails } from './ImportSummary'

type Props = {
  api: OrcaImportAPI
  archive: ImportCandidate
  onClose: () => void
  profiles: () => void
}

export function ArchiveDialog({ api, archive, onClose, profiles }: Props) {
  const [request, setRequest] = useState({ search: '', offset: 0, previous: false })
  const { search } = request
  const [list, setList] = useState<{ rows: ImportedThread[]; more: boolean; start: number }>({
    rows: [],
    more: false,
    start: 0
  })
  const [selected, setSelected] = useState<{ thread: ImportedThread; revision: number }>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const enter = useRef(false)
  const nextFocus = useRef<number | undefined>(undefined)

  function load(next: typeof request) {
    enter.current = false
    setError('')
    setLoading(true)
    setRequest(next)
  }

  function searchFor(value: string) {
    setSelected(undefined)
    setList({ rows: [], more: false, start: 0 })
    load({ search: value, offset: 0, previous: false })
  }

  function select(thread: ImportedThread) {
    setSelected((previous) => ({ thread, revision: (previous?.revision ?? 0) + 1 }))
  }

  function back() {
    setSelected(undefined)
    requestAnimationFrame(() => input.current?.focus())
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const { offset, previous } = request
    const timer = window.setTimeout(
      () => {
        void readArchivePage(api, archive.id, { action: 'list', query: search, offset }, signal)
          .then((page) => {
            if (signal.aborted || page?.action !== 'list') {
              return
            }
            const first = page.results[0]
            const openFirst = enter.current && document.activeElement === input.current
            enter.current = false
            if (openFirst && first) {
              select(first)
            } else if ((offset || previous) && document.activeElement === document.body) {
              nextFocus.current = previous ? page.results.at(-1)?.id : first?.id
            }
            setList((prior) => {
              if (previous) {
                const rows = [...page.results, ...prior.rows]
                return {
                  rows: rows.slice(0, 200),
                  start: offset,
                  more: prior.more || rows.length > 200
                }
              }
              const rows = offset ? [...prior.rows, ...page.results] : page.results
              const retained = rows.slice(-200)
              return {
                rows: retained,
                start: offset + page.results.length - retained.length,
                more: page.more
              }
            })
          })
          .catch((cause) => {
            if (!signal.aborted) {
              setError(cause instanceof Error ? cause.message : 'Could not load the archive.')
            }
          })
          .finally(() => {
            if (!signal.aborted) {
              setLoading(false)
            }
          })
      },
      search && !offset && !previous ? 180 : 0
    )
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [api, archive.id, request, search])

  useLayoutEffect(() => {
    if (nextFocus.current) {
      results.current
        ?.querySelector<HTMLButtonElement>(`[data-thread="${nextFocus.current}"]`)
        ?.focus()
      nextFocus.current = undefined
    }
  }, [list])

  const count = archive.report.threads + archive.report.rooms
  return (
    <DialogContent
      size="flush"
      showCloseButton
      busy={busy}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        input.current?.focus()
      }}
      onKeyDown={(event) => {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === 'f' &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault()
          event.stopPropagation()
          if (!busy) {
            if (input.current?.getClientRects().length) {
              input.current.focus()
              input.current.select()
            } else {
              back()
            }
          }
        }
      }}
      className="h-[min(80vh,760px)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-5xl"
    >
      <header className="flex min-w-0 items-center gap-3 border-b border-border px-5 py-3 pr-14">
        <Archive className="size-4 shrink-0 text-muted-foreground" />
        <DialogTitle>Imported chats</DialogTitle>
        <DialogDescription className="hidden truncate sm:block">
          {archive.name} · {count} saved
        </DialogDescription>
        <Button variant="ghost" size="sm" onClick={profiles} disabled={busy} className="ml-auto">
          Profiles
        </Button>
      </header>
      <div className="flex min-h-0 flex-col sm:flex-row">
        <aside
          className={cn(
            'min-h-0 min-w-0 flex-1 flex-col bg-muted/30 sm:w-72 sm:flex-none sm:border-r sm:border-border',
            selected ? 'hidden sm:flex' : 'flex'
          )}
        >
          <div className="relative mx-3 my-3">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={input}
              type="search"
              value={search}
              disabled={busy}
              maxLength={200}
              aria-label="Search imported conversations"
              className="h-8 pl-8"
              placeholder="Search chats and code…"
              data-testid="bp-archive-search"
              onChange={(event) => searchFor(event.target.value)}
              onBlur={() => {
                enter.current = false
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                  return
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (loading) {
                    enter.current = true
                  } else if (list.rows[0]) {
                    select(list.rows[0])
                  }
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  results.current?.querySelector<HTMLButtonElement>('[data-thread]')?.focus()
                }
              }}
            />
          </div>
          <div
            ref={results}
            className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2 scrollbar-sleek"
          >
            {list.start > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={loading || busy}
                className="w-full"
                onClick={() =>
                  load({ search, offset: Math.max(0, list.start - 50), previous: true })
                }
              >
                Previous results
              </Button>
            )}
            {list.rows.map((item, index) => (
              <button
                type="button"
                data-testid="bp-archive-thread"
                key={item.id}
                data-thread={item.id}
                aria-current={item.id === selected?.thread.id}
                data-current={item.id === selected?.thread.id}
                disabled={busy}
                onClick={() => select(item)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault()
                    const next = index + (event.key === 'ArrowDown' ? 1 : -1)
                    if (next === -1) {
                      input.current?.focus()
                    } else {
                      results.current
                        ?.querySelectorAll<HTMLButtonElement>('[data-thread]')
                        [next]?.focus()
                    }
                  }
                }}
                className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring data-[current=true]:bg-accent"
              >
                <span className="block truncate font-medium">
                  <bdi>
                    <MarkedText text={item.firstPrompt ?? item.title} query={search.trim()} />
                  </bdi>
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {[item.provider, item.project, item.closed ? 'Closed' : '']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {item.match && (
                  <span className="mt-1 line-clamp-2 text-xs [overflow-wrap:anywhere]">
                    <MarkedText text={item.match.snippet} query={search.trim()} />
                  </span>
                )}
              </button>
            ))}
            {list.more && (
              <Button
                variant="ghost"
                size="sm"
                disabled={loading || busy}
                className="w-full"
                onClick={() =>
                  load({ search, offset: list.start + list.rows.length, previous: false })
                }
              >
                Load more
              </Button>
            )}
            {loading && (
              <p role="status" className="p-3 text-sm text-muted-foreground">
                Searching…
              </p>
            )}
            {!loading && !list.rows.length && !error && (
              <p role="status" className="p-3 text-sm text-muted-foreground">
                {search ? 'No chats match your search.' : 'No saved chats in this profile.'}
              </p>
            )}
            {error && (
              <div role="alert" className="space-y-2 p-3 text-sm text-destructive">
                <p>{error}</p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => load({ ...request })}
                >
                  Retry
                </Button>
              </div>
            )}
          </div>
        </aside>
        <section
          className={cn('min-h-0 min-w-0 flex-1 flex-col', selected ? 'flex' : 'hidden sm:flex')}
        >
          {selected ? (
            <ArchiveReader
              key={selected.revision}
              api={api}
              profileId={archive.id}
              thread={selected.thread}
              search={search}
              busy={busy}
              setBusy={setBusy}
              back={back}
              done={onClose}
            />
          ) : (
            <div className="my-auto max-h-full space-y-4 overflow-y-auto p-8 scrollbar-sleek">
              <h3 className="text-lg font-medium">
                {count ? 'Choose a conversation' : 'Your import'}
              </h3>
              <p className="text-sm text-muted-foreground">
                Search across saved messages and code. To pick up where you left off, select a local
                workspace and continue in a new chat.
              </p>
              <ImportDetails report={archive.report} />
            </div>
          )}
        </section>
      </div>
    </DialogContent>
  )
}
