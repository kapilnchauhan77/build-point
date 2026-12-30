import { useEffect, useMemo, useRef } from 'react'
import { SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  useDropdownMenuClose
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Translate } from '@/i18n/use-translate'
import { tabItemLabel } from '../model/tab-bar-item-label'
import type { TabBarItem } from '../model/tab-bar-item-model'
import type { TabBarItemProjection } from '../model/use-tab-bar-item-projection'

type JumpProps = {
  items: readonly TabBarItem[]
  activeId: string | null
  titles: TabBarItemProjection['disambiguatedTerminalTitles']
  generated: boolean
  activate: (id: string) => void
  t: Translate
}

// Mounted inside the menu so title resolution and observation do no work while it is closed.
function TerminalChoices({
  items,
  activeId,
  titles,
  generated,
  activate,
  t,
  trigger
}: JumpProps & { trigger: React.RefObject<HTMLButtonElement | null> }): React.JSX.Element {
  const close = useDropdownMenuClose()
  useEffect(() => {
    const button = trigger.current
    if (!button) {
      return
    }
    // Container queries hide the button below the tab floor. Close its portal too.
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width === 0) {
        close()
      }
    })
    observer.observe(button)
    return () => observer.disconnect()
  }, [trigger, close])

  const names = items.map(
    (item) =>
      tabItemLabel(item, generated, null, t, titles.get(item.id)).trim() ||
      t('build-point.workspace.terminal', 'Terminal')
  )
  const reserved = new Set(names.map((name) => name.toLowerCase()))
  const counts = new Map<string, number>()
  return (
    <DropdownMenuRadioGroup value={activeId ?? ''}>
      {items.map((item, index) => {
        const name = names[index]!
        const key = name.toLowerCase()
        let number = (counts.get(key) ?? 0) + 1
        while (number > 1 && reserved.has(`${key} · ${number}`)) {
          number++
        }
        counts.set(key, number)
        const suffix = number > 1 ? ` · ${number}` : ''
        return (
          <DropdownMenuRadioItem
            key={item.id}
            value={item.id}
            indicator="check"
            textValue={name + suffix}
            aria-label={name + suffix}
            onSelect={() => activate(item.id)}
          >
            <span className="min-w-0 truncate">{name}</span>
            {suffix && <span className="shrink-0 text-muted-foreground">{suffix}</span>}
          </DropdownMenuRadioItem>
        )
      })}
    </DropdownMenuRadioGroup>
  )
}

export function TerminalJump(props: JumpProps): React.JSX.Element | null {
  const { items, activate, t } = props
  const terminals = useMemo(() => items.filter((item) => item.type === 'terminal'), [items])
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = useRef(false)
  if (terminals.length === 0) {
    return null
  }
  const single = terminals.length === 1 ? terminals[0] : null
  const label = t('build-point.workspace.goToTerminal', 'Go to terminal')
  const button = (
    <Button
      ref={trigger}
      type="button"
      variant="ghost-inset"
      size="icon-xs"
      data-build-point-terminal-switch=""
      aria-label={label}
      className="titlebar-no-drag my-auto h-pill w-pill shrink-0 text-muted-foreground @max-[184px]/workspace-tabs:hidden"
      onClick={single ? () => activate(single.id) : undefined}
    >
      <SquareTerminal className="size-3.5" aria-hidden />
    </Button>
  )
  const action = (
    <Tooltip>
      <TooltipTrigger asChild>
        {single ? button : <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>}
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
  if (single) {
    return action
  }
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) {
          selected.current = false
        }
      }}
    >
      {action}
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        aria-label={label}
        data-build-point-terminal-menu=""
        className="min-w-[min(11rem,calc(100vw-1rem))] max-w-[min(22rem,calc(100vw-1rem))]"
        onCloseAutoFocus={(event) => {
          // A selection hands focus to the terminal's active leaf. Escape returns to the trigger.
          if (selected.current) {
            event.preventDefault()
          }
        }}
      >
        <TerminalChoices
          {...props}
          items={terminals}
          trigger={trigger}
          activate={(id) => {
            selected.current = true
            activate(id)
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
