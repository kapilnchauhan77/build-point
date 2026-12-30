import { createContext, useContext, type RefObject } from 'react'
import { ArrowDownToLine, ArrowUpToLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatComposerInput } from '../editor/native-chat-composer-input'
import { draftLines } from './build-point-draft-lines'

type Draft = {
  input: RefObject<NativeChatComposerInput | null>
  composing: () => boolean
  value: string
  line: number
  lines: number
}

const DraftGuide = createContext<Draft | null>(null)

/** The memoized workspace footer retains its height, focus and controls. */
export function DraftGuideProvider({
  input,
  composing,
  value,
  caret,
  children
}: Omit<Draft, 'line' | 'lines'> & { caret: number; children: React.ReactNode }): React.JSX.Element {
  const position = draftLines(value, caret)
  return (
    <DraftGuide.Provider value={position && { input, composing, value, ...position }}>
      {children}
    </DraftGuide.Provider>
  )
}

export function PromptLineStatus(): React.JSX.Element | null {
  const t = useTranslate()
  const guide = useContext(DraftGuide)
  if (!guide) return null
  const { input, composing, value, line, lines } = guide
  const jump = (offset: number) => {
    const editor = input.current
    if (!editor || editor.disabled || composing() || editor.value !== value) return
    editor.focus()
    if (editor !== input.current || editor.disabled || composing() || editor.value !== value) return
    editor.setSelectionRange(offset, offset)
    editor.scrollCaretIntoView?.()
  }
  const first = t('build-point.draft.first', 'Go to start of draft')
  const last = t('build-point.draft.last', 'Go to end of draft')
  const label = t('build-point.draft.line', 'Draft line {{line}} of {{lines}}', { line, lines })
  function control(title: string, offset: number, Icon: typeof ArrowUpToLine) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-5 pointer-coarse:w-7"
            aria-label={title}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => jump(offset)}
          >
            <Icon aria-hidden className="size-3" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <span className="ml-auto flex shrink-0 items-center gap-0.5 tabular-nums" data-draft-lines="">
      {control(first, 0, ArrowUpToLine)}
      <span title={label}>
        <span aria-hidden>{line} / {lines}</span>
        <span className="sr-only">{label}</span>
      </span>
      {control(last, value.length, ArrowDownToLine)}
    </span>
  )
}
