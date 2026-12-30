import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, FilePlus2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { waitForPromiseWithSignal } from '#shared/concurrency/abort-signal-reason'
import type {
  ArchivePage,
  ArchiveQuery,
  ImportedMessage,
  ImportedThread,
  OrcaImportAPI
} from '#shared/build-point/orca-archive'
import { ArchiveMessage, ReviewDraft } from './ArchiveMessages'
import type { ContinuationDestination } from './continue-chat'

type MessageQuery = Extract<ArchiveQuery, { action: 'messages' }>
type Messages = Extract<ArchivePage, { action: 'messages' }>
type HistoryWindow = {
  rows: ImportedMessage[]
  older: boolean
  newer: boolean
  recent: ImportedMessage[]
}

// The desktop admits one reader per window. A replacement request waits for an abandoned read.
let reader = Promise.resolve()

export function readArchivePage(
  api: OrcaImportAPI,
  profileId: string,
  query: ArchiveQuery,
  signal: AbortSignal
) {
  const request = reader.then(async () => {
    if (signal.aborted) {
      return
    }
    const result = await api.page(profileId, query)
    if (!result.ok) {
      throw new Error(result.reason)
    }
    return result.value
  })
  reader = request.then(
    () => undefined,
    () => undefined
  )
  return request
}

const capacity = 120

export function mergeHistory(
  previous: HistoryWindow,
  query: MessageQuery,
  page: Messages
): HistoryWindow {
  if (query.before) {
    const rows = [...page.results, ...previous.rows]
    return {
      ...previous,
      rows: rows.slice(0, capacity),
      older: page.more,
      newer: previous.newer || rows.length > capacity
    }
  }
  if (query.after) {
    const rows = [...previous.rows, ...page.results]
    return {
      ...previous,
      rows: rows.slice(-capacity),
      older: previous.older || rows.length > capacity,
      newer: !!page.newer
    }
  }
  return {
    rows: page.results,
    older: page.more,
    newer: !!page.newer,
    recent: page.recent ?? logicalMessages(page.results).map((row) => row.message)
  }
}

// Keep cursors on the raw chunks. A code fence or a search hit can span multiple chunks.
export function logicalMessages(chunks: ImportedMessage[]) {
  const rows: { message: ImportedMessage; lastId: number }[] = []
  for (const line of chunks) {
    const previous = rows.at(-1)
    if (
      line.part &&
      previous &&
      previous.lastId + 1 === line.id &&
      previous.message.role === line.role &&
      previous.message.author === line.author
    ) {
      const { message } = previous
      previous.message = {
        ...message,
        text: message.text + line.text,
        attachments: [...message.attachments, ...line.attachments]
      }
      previous.lastId = line.id
    } else {
      rows.push({ message: line, lastId: line.id })
    }
  }
  return rows
}

function anchorAtEdge(node: HTMLDivElement, before: boolean) {
  const item = node.querySelector<HTMLElement>(
    before ? 'article:first-of-type' : 'article:last-of-type'
  )
  if (!item) {
    return
  }
  // The leading message can grow upward when its earlier chunks arrive. Anchor its bottom.
  const side = before ? 'bottom' : 'top'
  const key = before ? 'last' : 'first'
  const id = item.dataset[key]
  const offset = item.getBoundingClientRect()[side]
  return () => {
    const anchor = node.querySelector(`[data-${key}="${id}"]`)
    if (anchor) {
      node.scrollTop += anchor.getBoundingClientRect()[side] - offset
    }
  }
}

function initialRequest(thread: ImportedThread): MessageQuery {
  return {
    action: 'messages',
    thread: thread.id,
    before: 0,
    ...(thread.match ? { around: thread.match.message } : {})
  }
}

type ReaderProps = {
  api: OrcaImportAPI
  profileId: string
  thread: ImportedThread
  search: string
  busy: boolean
  setBusy: (active: boolean) => void
  back: () => void
  done: () => void
}

export function ArchiveReader({
  api,
  profileId,
  thread,
  search,
  busy,
  setBusy,
  back,
  done
}: ReaderProps) {
  const [query, setQuery] = useState(() => initialRequest(thread))
  const [history, setHistory] = useState<HistoryWindow>({
    rows: [],
    older: false,
    newer: false,
    recent: []
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [destination, setDestination] = useState<ContinuationDestination>()
  const [draftError, setDraftError] = useState('')
  const opening = useRef<AbortController | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const restore = useRef<(() => void) | undefined>(undefined)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const messages = useMemo(() => logicalMessages(history.rows), [history.rows])

  function load(request: MessageQuery) {
    log.current?.focus({ preventScroll: true })
    setError('')
    setLoading(true)
    setQuery(request)
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void readArchivePage(api, profileId, query, signal)
      .then((page) => {
        if (signal.aborted || page?.action !== 'messages') {
          return
        }
        if (log.current && (query.before || query.after)) {
          restore.current = anchorAtEdge(log.current, !!query.before)
        } else if (query.around) {
          restore.current = () => {
            const match = log.current?.querySelector<HTMLElement>('[data-match]')
            const target = match?.querySelector('mark') ?? match
            target?.scrollIntoView({ block: 'center', inline: 'nearest' })
          }
        }
        setHistory((previous) => mergeHistory(previous, query, page))
      })
      .catch((cause) => {
        if (!signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Could not load the conversation.')
        }
      })
      .finally(() => {
        if (!signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [api, profileId, query])

  useLayoutEffect(() => {
    const scroller = log.current
    if (scroller) {
      if (restore.current) {
        restore.current()
      } else {
        scroller.scrollTop = scroller.scrollHeight
      }
      restore.current = undefined
    }
  }, [history])
  useLayoutEffect(() => {
    log.current?.focus({ preventScroll: true })
    return () => {
      const active = opening.current
      opening.current = null
      active?.abort()
    }
  }, [])

  async function continueWith(text?: string) {
    if (opening.current) {
      return false
    }
    const controller = new AbortController()
    const { signal } = controller
    opening.current = controller
    // A stalled local response must not trap the user or deliver a draft after a retry.
    const timeout = window.setTimeout(() => {
      controller.abort(new Error('Opening the chat timed out. Your edit is still here.'))
    }, 30_000)
    setBusy(true)
    setDraftError('')
    try {
      const chat = await waitForPromiseWithSignal(import('./continue-chat'), signal)
      if (signal.aborted) {
        return false
      }
      if (destination && text !== undefined) {
        await waitForPromiseWithSignal(
          chat.continueChat(text, thread.provider, destination, signal, thread.title),
          signal
        )
        if (!signal.aborted) {
          done()
        }
        return true
      }
      setDestination(chat.continuationDestination(thread.provider, profileId))
    } catch (cause) {
      if (opening.current === controller) {
        setDraftError(cause instanceof Error ? cause.message : 'Could not create a new draft.')
      }
    } finally {
      window.clearTimeout(timeout)
      if (opening.current === controller) {
        opening.current = null
        setBusy(false)
      }
    }
    return false
  }

  const first = history.rows[0]
  const last = history.rows.at(-1)
  const available = history.recent.some(
    (line) => line.text.trim() && (line.role === 'user' || line.role === 'assistant')
  )

  return (
    <>
      <div className={destination ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
        <header className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="All imported chats"
            disabled={busy}
            onClick={back}
          >
            <ArrowLeft />
          </Button>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-medium">
              <bdi>{thread.firstPrompt ?? thread.title}</bdi>
            </h3>
            <p className="truncate text-xs text-muted-foreground">
              {thread.provider} · {thread.count} {thread.count === 1 ? 'message' : 'messages'}
              {thread.incomplete && ' · Partial history'}
            </p>
          </div>
          {history.newer && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || loading}
              onClick={() => load({ action: 'messages', thread: thread.id, before: 0 })}
            >
              Latest
            </Button>
          )}
        </header>
        <div
          className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-3 scrollbar-sleek focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          ref={log}
          role="region"
          tabIndex={0}
          aria-label="Saved messages"
          aria-busy={loading}
        >
          {history.older && first && (
            <Button
              size="sm"
              variant="outline"
              disabled={loading || busy}
              className="mx-auto flex"
              onClick={() => load({ action: 'messages', thread: thread.id, before: first.id })}
            >
              Earlier messages
            </Button>
          )}
          {messages.map(({ message, lastId }) => (
            <ArchiveMessage
              key={message.id}
              message={message}
              lastId={lastId}
              query={
                thread.match && message.id <= thread.match.message && lastId >= thread.match.message
                  ? search.trim()
                  : undefined
              }
              api={api}
              thread={thread}
              profileId={profileId}
            />
          ))}
          {history.newer && last && (
            <Button
              size="sm"
              variant="outline"
              disabled={loading || busy}
              className="mx-auto flex"
              onClick={() =>
                load({ action: 'messages', thread: thread.id, before: 0, after: last.id })
              }
            >
              Newer messages
            </Button>
          )}
          {!loading && !messages.length && !error && (
            <p className="text-sm text-muted-foreground">
              Orca didn’t save messages for this thread on this computer.
            </p>
          )}
        </div>
        {error && (
          <div role="alert" className="flex items-center gap-2 px-4 py-2 text-sm text-destructive">
            {error}
            <Button size="sm" variant="outline" onClick={() => load({ ...query })}>
              Retry
            </Button>
          </div>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <span role="status" className="text-xs text-muted-foreground">
            {loading ? 'Loading messages…' : 'Read-only copy'}
          </span>
          <Button
            size="sm"
            ref={reviewButton}
            data-testid="bp-archive-continue"
            disabled={loading || busy || !available}
            onClick={() => {
              void continueWith()
            }}
          >
            <FilePlus2 /> Continue in new chat
          </Button>
        </footer>
      </div>
      {destination && (
        <ReviewDraft
          thread={thread}
          messages={history.recent}
          destination={destination}
          busy={busy}
          back={() => {
            setDestination(undefined)
            setDraftError('')
            requestAnimationFrame(() => reviewButton.current?.focus())
          }}
          open={continueWith}
        />
      )}
      {draftError && (
        <p role="alert" className="px-4 pb-3 text-sm text-destructive">
          {draftError}
        </p>
      )}
    </>
  )
}
