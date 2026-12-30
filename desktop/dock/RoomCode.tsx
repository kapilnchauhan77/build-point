import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, WrapText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getCodeFenceLanguageLabel } from '@/components/native-chat/markdown/code/code-fence-language-label'
import { useTranslate } from '@/i18n/use-translate'
import { RoomText } from './RoomText'

type Part = { start: number; text: string; language?: string }

// Parse only line-delimited fences. Code, links, HTML and everything between
// fences stay text, with no Markdown plugins, file lookups or preview providers.
function splitCode(text: string, streaming: boolean): Part[] {
  const lines = text.split('\n')
  const parts: Part[] = []
  let start = 0
  let open: { fence: string; language: string } | undefined
  function append(end: number) {
    const from = open ? start + 1 : start
    const content = lines.slice(from, end).join('\n')
    if (!open && !content.trim()) return
    parts.push({
      start,
      language: open?.language,
      text: end < lines.length && content.endsWith('\r') ? content.slice(0, -1) : content
    })
  }
  for (const [index, line] of lines.entries()) {
    // Bound the number of interactive controls in a single untrusted message.
    if (!open && parts.length >= 64) break
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(line)
      if (close?.[1].startsWith(open.fence)) {
        append(index)
        start = index + 1
        open = undefined
      }
      continue
    }
    if (index === lines.length - 1) break
    const match = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/.exec(line)
    if (!match) continue
    const language = match[2].trim().split(/\s/u, 1)[0]
    if (!/^[\w.+#-]{0,32}$/u.test(language)) continue
    append(index)
    start = index
    open = { fence: match[1], language }
  }
  // A partial closing fence is syntax in flight. It must not land in a copy.
  const end = lines.at(-1)?.trim()
  append(streaming && open && end && open.fence.startsWith(end) ? lines.length - 1 : lines.length)
  return parts
}

type Feedback = { source: string; success: boolean; selected?: boolean }

function CodeBlock({
  text,
  language,
  streaming
}: {
  text: string
  language: string
  streaming: boolean
}) {
  const t = useTranslate()
  const [wrap, setWrap] = useState(true)
  const [folded, setFolded] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>()
  const content = useRef<HTMLPreElement>(null)
  const latestCopy = useRef(0)
  const follow = useRef(true)
  const wasStreaming = useRef(false)
  const label = getCodeFenceLanguageLabel(language)
  const copyLabel = t('components.native-chat.copyCode', 'Copy code')
  const wrapLabel = t('components.native-chat.wrapLines', 'Wrap lines')
  const copied = feedback?.source === text && feedback.success
  const failed = feedback?.source === text && !feedback.success

  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(undefined), feedback.success ? 1800 : 4000)
    return () => window.clearTimeout(timer)
  }, [feedback])

  useLayoutEffect(() => {
    const pre = content.current
    if (pre && (streaming || wasStreaming.current) && follow.current) {
      pre.scrollTop = pre.scrollHeight
    }
    wasStreaming.current = streaming
  }, [text, streaming])

  async function copy() {
    const current = ++latestCopy.current
    try {
      // Only the desktop dock has a trusted preload. Keep remote guest pages
      // inside their own browser's clipboard policy, with no bridge or reads.
      if (window.buildPointDock) await window.api.ui.writeClipboardText(text)
      else await navigator.clipboard.writeText(text)
      if (current === latestCopy.current) setFeedback({ source: text, success: true })
    } catch {
      if (current !== latestCopy.current) return
      // Some browsers and the separate guest window block programmatic writes.
      // Select the same visible bytes for the user's standard Copy command.
      const code = content.current?.querySelector('code')
      let selected = false
      if (code && code.textContent === text) {
        try {
          const selection = window.getSelection()
          content.current?.focus({ preventScroll: true })
          selection?.selectAllChildren(code)
          selected = selection?.toString() === text
        } catch {
          // The document can lose focus or close during a clipboard request.
        }
      }
      setFeedback({ source: text, success: false, selected })
    }
  }

  return (
    <div
      dir="ltr"
      role="group"
      aria-label={label + ' code block'}
      data-build-point-code=""
      className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted/50"
    >
      <div className="flex min-w-0 items-center gap-1 px-1.5 py-1 select-none">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="min-w-0 shrink justify-start text-muted-foreground"
          aria-expanded={!folded}
          aria-label={(folded ? 'Expand ' : 'Collapse ') + label + ' code'}
          onClick={() => setFolded(!folded)}
        >
          <ChevronDown className={folded ? '-rotate-90' : ''} />
          <span className="truncate">{label}</span>
        </Button>
        <Button
          type="button"
          className="ml-auto"
          variant={wrap ? 'secondary' : 'ghost'}
          size="xs"
          aria-label={wrapLabel}
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText /> {t('bots.room.wrap', 'Wrap')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={copyLabel}
          disabled={!text}
          onClick={() => void copy()}
        >
          {copied ? <Check /> : <Copy />}
          <span aria-live="polite">
            {copied ? t('components.native-chat.copyMessage.copied', 'Copied') : copyLabel}
          </span>
        </Button>
      </div>
      {failed && (
        <p role="status" className="px-3 pb-2 text-xs text-muted-foreground">
          {feedback?.selected
            ? `Code selected. Press ${navigator.userAgent.includes('Mac') ? '⌘C' : 'Ctrl+C'} to copy.`
            : 'Copy unavailable. Select the code and copy it manually.'}
        </p>
      )}
      {!folded && (
        <pre
          ref={content}
          tabIndex={0}
          aria-label={label + ' code'}
          className={
            'scrollbar-sleek max-h-72 overflow-auto border-t border-border p-3 font-mono text-xs leading-5 text-foreground select-text ' +
            (wrap ? 'whitespace-pre-wrap wrap-anywhere' : 'whitespace-pre')
          }
          onScroll={({ currentTarget: el }) => {
            if (el.clientHeight) {
              follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24
            }
          }}
        >
          <code>{text}</code>
        </pre>
      )}
    </div>
  )
}

export const RoomMessage = memo(function RoomMessage({
  text,
  streaming = false
}: {
  text: string
  streaming?: boolean
}) {
  if (!text.includes('```') && !text.includes('~~~')) return <RoomText text={text} />
  return (
    <div className="min-w-0 space-y-2">
      {splitCode(text, streaming).map((part) =>
        part.language === undefined ? (
          <p key={part.start} dir="auto" className="whitespace-pre-wrap">
            {part.text}
          </p>
        ) : (
          <CodeBlock
            key={part.start}
            text={part.text}
            language={part.language}
            streaming={streaming}
          />
        )
      )}
    </div>
  )
})
