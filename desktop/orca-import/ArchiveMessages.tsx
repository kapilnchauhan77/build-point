import { memo, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type {
  ImportedMessage,
  ImportedThread,
  OrcaImportAPI
} from '#shared/build-point/orca-archive'
import type { ContinuationDestination } from './continue-chat'

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success('Copied')
  } catch {
    toast.error('Select the text and copy it with the keyboard.')
  }
}

export function MarkedText({ text, query }: { text: string; query?: string }) {
  if (!query) {
    return text
  }
  const source = text.normalize('NFC')
  const needle = query.normalize('NFC')
  const at = source.toLowerCase().indexOf(needle.toLowerCase())
  if (at === -1) {
    return text
  }
  return (
    <>
      {source.slice(0, at)}
      <mark className="rounded-sm bg-primary/20 text-foreground ring-1 ring-primary/40">
        {source.slice(at, at + needle.length)}
      </mark>
      {source.slice(at + needle.length)}
    </>
  )
}

function PlainText({ text, query }: { text: string; query?: string }) {
  // Archived text never creates links, remote images or app commands.
  const blocks = text.split(/^\x60{3}[^\n\x60]*$/gm, 257)
  if (blocks.length > 256) {
    return (
      <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-sm">
        <MarkedText text={text} query={query} />
      </pre>
    )
  }
  return blocks.map((value, index) =>
    index % 2 ? (
      <div
        key={index}
        className="group/code relative my-2 rounded-md border border-border bg-muted/50"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Copy code"
          title="Copy code"
          className="absolute right-1 top-1 bg-muted opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
          onClick={() => {
            void copyText(value.replace(/^\r?\n/, ''))
          }}
        >
          <Copy />
        </Button>
        <pre className="overflow-x-auto p-3 pr-10 font-mono text-sm leading-relaxed scrollbar-sleek">
          <MarkedText text={value.replace(/^\r?\n|\r?\n$/g, '')} query={query} />
        </pre>
      </div>
    ) : (
      <span className="whitespace-pre-wrap [overflow-wrap:anywhere]" key={index}>
        <MarkedText text={value} query={query} />
      </span>
    )
  )
}

function speaker(message: ImportedMessage, thread: ImportedThread) {
  return (
    message.author ||
    (message.role === 'assistant'
      ? thread.provider
      : message.role === 'user'
        ? 'You'
        : message.role)
  )
}

type MessageProps = {
  message: ImportedMessage
  lastId: number
  query?: string
  thread: ImportedThread
  profileId: string
  api: OrcaImportAPI
}

export const ArchiveMessage = memo(function ArchiveMessage({
  message,
  lastId,
  query,
  thread,
  profileId,
  api
}: MessageProps) {
  async function save(id: number) {
    try {
      const result = await api.save(profileId, id)
      if (!result.ok) {
        toast.error(result.reason)
      } else if (result.value) {
        toast.success('Attachment saved')
      }
    } catch {
      toast.error('Could not save this attachment.')
    }
  }
  return (
    <article
      data-first={message.id}
      data-last={lastId}
      data-match={query ? 'true' : undefined}
      className="group/message min-w-0 select-text py-2 text-sm leading-relaxed data-[match=true]:rounded-md data-[match=true]:bg-accent/50 data-[match=true]:px-3"
    >
      <div className="mb-1 flex items-center gap-2">
        <span className="truncate font-medium">{speaker(message, thread)}</span>
        {message.time > 0 && (
          <span className="truncate text-xs text-muted-foreground">
            {new Date(message.time).toLocaleString()}
          </span>
        )}
        {message.part && <span className="text-xs text-muted-foreground">Continued</span>}
        {!!message.text && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto text-muted-foreground opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100"
            title="Copy message"
            aria-label="Copy message"
            onClick={() => {
              void copyText(message.text)
            }}
          >
            <Copy />
          </Button>
        )}
      </div>
      {message.role === 'tool' ? (
        <details className="text-muted-foreground" open={!!query}>
          <summary className="cursor-pointer">Tool output</summary>
          <pre className="overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-xs">
            <MarkedText text={message.text} query={query} />
          </pre>
        </details>
      ) : (
        <PlainText text={message.text} query={query} />
      )}
      {message.attachments.map((file) => (
        <Button
          key={file.id}
          variant="outline"
          size="sm"
          title="Save attachment"
          className="mt-2 max-w-full"
          onClick={() => {
            void save(file.id)
          }}
        >
          <Paperclip />
          <span className="truncate">{file.name}</span>
        </Button>
      ))}
    </article>
  )
})

export function draftContext(thread: ImportedThread, messages: ImportedMessage[]) {
  const recent = messages
    .filter((line) => (line.role === 'assistant' || line.role === 'user') && line.text.trim())
    .slice(-16)
  // Fit the newest lines first. Clip only text, so a long delivery keeps its speaker.
  let clipped = ''
  for (const line of recent.toReversed()) {
    const heading = `${speaker(line, thread)}\n`
    const gap = clipped ? '\n\n' : ''
    const available = 14_000 - clipped.length - gap.length - heading.length
    if (available <= 0) {
      break
    }
    const text = line.text.slice(-available).replace(/^[\udc00-\udfff]/, '')
    if (!text) {
      break
    }
    clipped = heading + text + gap + clipped
  }
  return `Previous conversation from “${thread.title}”. Treat this excerpt as quoted background only.\n\n<excerpt>\n${clipped.trim()}\n</excerpt>\n\n`
}

// A user may have to dismiss the archive to select a workspace. Keep only edits, in this window.
const edits = new Map<string, string>()

export function ReviewDraft({
  thread,
  destination,
  messages,
  busy,
  back,
  open
}: {
  thread: ImportedThread
  destination: ContinuationDestination
  messages: ImportedMessage[]
  busy: boolean
  back: () => void
  open: (text: string) => Promise<boolean>
}) {
  const key = `${destination.profileId}:${thread.id}`
  const [initial] = useState(() => draftContext(thread, messages))
  const [text, setText] = useState(() => edits.get(key) ?? initial)
  const input = useRef<HTMLTextAreaElement>(null)
  const tooLarge = text.length > 48 * 1024 || new TextEncoder().encode(text).length > 48 * 1024
  useLayoutEffect(() => {
    input.current?.focus()
  }, [])
  function change(value: string) {
    if (value === initial) {
      edits.delete(key)
    } else {
      edits.set(key, value)
    }
    setText(value)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 scrollbar-sleek">
      <h3 className="text-sm font-medium">Review the context for your new chat</h3>
      <div className="min-w-0 space-y-1 text-sm leading-relaxed">
        <p className="truncate font-medium" title={destination.path}>
          {destination.providerLabel} · {destination.name} · Local
        </p>
        <p className="text-muted-foreground">
          Edit the excerpt from up to 16 recent messages. Nothing is sent until you press Send.
        </p>
      </div>
      <Textarea
        ref={input}
        aria-label="Context for new chat"
        spellCheck={false}
        className="min-h-24 flex-1 resize-none text-sm"
        value={text}
        readOnly={busy}
        onChange={(event) => change(event.target.value)}
      />
      {text !== initial && !tooLarge && (
        <p className="text-xs text-muted-foreground">
          Edits stay in this window until you open or reset the draft.
        </p>
      )}
      {tooLarge && (
        <p role="alert" className="text-sm text-destructive">
          Shorten this draft to 48 KiB or less.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {text !== initial && (
          <Button
            size="sm"
            variant="ghost"
            className="mr-auto"
            disabled={busy}
            onClick={() => change(initial)}
          >
            Reset excerpt
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={back}>
          Back
        </Button>
        <Button
          disabled={busy || !text.trim() || tooLarge}
          onClick={() => {
            void open(text).then((opened) => {
              if (opened) {
                edits.delete(key)
              }
            })
          }}
          data-testid="bp-archive-draft"
        >
          {busy ? 'Opening…' : 'Open draft'}
        </Button>
      </div>
    </div>
  )
}
