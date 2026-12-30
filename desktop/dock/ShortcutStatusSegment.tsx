import { useEffect, useState } from 'react'
import { Keyboard } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  registerShortcutHint,
  type ShortcutHint
} from '@/lib/notifications/build-point-shortcut-hint'

export function ShortcutStatusSegment(): React.JSX.Element | null {
  const [hint, setHint] = useState<ShortcutHint>()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const paused = hovered || focused
  useEffect(() => registerShortcutHint(setHint), [])
  useEffect(() => {
    if (!hint || paused) return
    const timer = window.setTimeout(() => setHint(undefined), hint.duration)
    return () => window.clearTimeout(timer)
  }, [hint, paused])

  if (!hint) return null
  const open = () => {
    setHovered(false)
    setFocused(false)
    setHint(undefined)
    hint.open()
  }
  return (
    <span role="status" className="flex min-w-0 max-w-[32%] items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={hint.title + '. ' + hint.binding + '. ' + hint.action}
            className="flex h-5 min-w-0 items-center gap-1.5 rounded px-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={open}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          >
            <Keyboard className="size-3.5 shrink-0" />
            <span className="truncate">{hint.binding}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{hint.binding} · {hint.action}</TooltipContent>
      </Tooltip>
    </span>
  )
}
