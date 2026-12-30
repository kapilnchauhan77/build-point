import { useId, useRef } from 'react'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { ROOM_TEXT_LIMIT } from '#shared/bots/groups/bot-group-sharing'
import type { Recipient } from './room-recipients'

type PromptProps = {
  text: string
  onChange: (text: string) => void
  agent?: string
  recipients: Recipient[]
  sending: boolean
  blocked: boolean
}

export function RoomPrompt({ text, onChange, agent, recipients, sending, blocked }: PromptProps) {
  const t = useTranslate()
  const prompt = useRef<HTMLTextAreaElement>(null)
  const audience = useId()
  const hint = useId()
  const mac = navigator.userAgent.includes('Mac')
  const unavailable = recipients.some(({ missing }) => missing)
  const canSend = !sending && !blocked && !unavailable && !!text.trim()
  const asking = recipients.length > 0
  const names = asking
    ? recipients.map(({ label, missing }) =>
        missing
          ? label
            ? t('bots.room.missingAgent', '{{name}} (unavailable)', { name: label })
            : t('bots.room.unknownAgent', 'Unavailable agent')
          : label
      )
    : agent !== undefined
      ? [agent || 'Agent']
      : []
  return (
    <>
      <p
        id={audience}
        role={unavailable ? 'alert' : 'status'}
        aria-atomic="true"
        className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground"
      >
        {names.length ? (
          <span className="flex min-w-0 max-w-full items-baseline">
            <bdi
              className="scrollbar-sleek min-w-0 overflow-x-auto font-medium whitespace-nowrap text-foreground"
              title={names.join(', ')}
            >
              {names.join(', ')}
            </bdi>
            {unavailable ? (
              <span className="ml-1 shrink-0 font-medium text-destructive">
                {t('bots.room.chooseAgain', 'Choose again')}
              </span>
            ) : (
              <span className="shrink-0 whitespace-pre">
                {' '}
                {names.length === 1
                  ? t('bots.room.runOnHost', 'runs on the host')
                  : t('bots.room.runOnHostPlural', 'run on the host')}
              </span>
            )}
          </span>
        ) : (
          <span>{t('bots.room.noteAudience', 'Note · No agent runs')}</span>
        )}
        <span> · {t('bots.room.sharedAudience', 'Visible to everyone here')}</span>
      </p>
      <div className="grid min-w-0 grid-cols-1 gap-1 rounded-xl border border-input bg-background p-2 shadow-xs focus-within:border-ring">
        <Textarea
          ref={prompt}
          rows={2}
          aria-label={t('bots.room.message', 'Message')}
          aria-describedby={`${audience} ${hint}`}
          aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
          aria-busy={sending}
          className="min-h-[2lh] max-h-[min(10lh,30dvh)] resize-none overflow-y-auto rounded-none border-0 bg-transparent px-1 py-0.5 text-sm leading-5 shadow-none [field-sizing:content] focus-visible:ring-0 dark:bg-transparent"
          value={text}
          placeholder={
            agent !== undefined
              ? 'Message this thread…'
              : asking
                ? t('bots.room.prompt', 'Ask the selected agents…')
                : t('bots.room.note', 'Post a note without starting an agent…')
          }
          maxLength={ROOM_TEXT_LIMIT}
          readOnly={sending}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || isImeOwnedKeyboardEvent(event)) {
              return
            }
            event.stopPropagation()
            const send = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
            if (!send || event.shiftKey || event.altKey) {
              return
            }
            event.preventDefault()
            if (!event.repeat && canSend) {
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <div className="flex min-w-0 items-center justify-between gap-2 pl-1">
          <span id={hint} className="text-2xs text-muted-foreground">
            {t('bots.room.newLine', 'Enter for a new line')} ·{' '}
            <span className="whitespace-nowrap">
              <ShortcutKeyCombo size="chip" keys={[mac ? '⌘' : 'Ctrl', 'Enter']} />{' '}
              {t('bots.room.sendShortcut', 'to send')}
            </span>
          </span>
          <Button
            type="submit"
            variant="composer-primary"
            size="sm"
            disabled={!canSend}
            onClick={() => prompt.current?.focus({ preventScroll: true })}
          >
            <Send />
            {sending ? t('bots.room.sending', 'Sending…') : t('bots.room.send', 'Send')}
          </Button>
        </div>
      </div>
    </>
  )
}
