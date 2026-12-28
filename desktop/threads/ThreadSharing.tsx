import { createContext, Suspense, useCallback, useContext, useState, type ReactNode } from 'react'
import { Share2 } from 'lucide-react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { ProjectThreadTarget } from '#shared/build-point/thread'

const RoomLinks = lazyWithPreload(
  () =>
    import('../../bots/groups/BotGroupShareDialog').then(({ RoomLinks }) => ({
      default: RoomLinks
    })),
  { reloadKey: 'build-point-thread-sharing' }
)

type Subject = ProjectThreadTarget | string
type Selection = { subject: Subject; button: HTMLButtonElement; profile: string | null }
const OpenShare = createContext<((subject: Subject, button: HTMLButtonElement) => void) | null>(
  null
)

function Notice({ text }: { text: string }) {
  return (
    <DialogContent surface="security">
      <DialogHeader>
        <DialogTitle>Share thread</DialogTitle>
        <DialogDescription>{text}</DialogDescription>
      </DialogHeader>
    </DialogContent>
  )
}

// A virtualized row can disappear during a request, so the shell holds the exact selection.
export function ThreadSharing({ children }: { children: ReactNode }) {
  const profile = useAppStoreKey('activeOrcaProfileId')
  const [selection, select] = useState<Selection | null>(null)
  const open = useCallback(
    (subject: Subject, button: HTMLButtonElement) => {
      select((current) => current ?? { subject, button, profile })
    },
    [profile]
  )
  if (selection && selection.profile !== profile) {
    select(null)
  }
  return (
    <OpenShare.Provider value={window.buildPointRooms ? open : null}>
      {children}
      {selection && selection.profile === profile && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) {
              select(null)
              requestAnimationFrame(() => {
                if (document.activeElement === document.body && selection.button.isConnected) {
                  selection.button.focus({ preventScroll: true })
                }
              })
            }
          }}
        >
          {typeof selection.subject === 'string' ? (
            <Notice text={selection.subject} />
          ) : (
            <Suspense fallback={<Notice text="Loading access…" />}>
              <RoomLinks project={selection.subject} />
            </Suspense>
          )}
        </Dialog>
      )}
    </OpenShare.Provider>
  )
}

type Place = 'chat' | 'terminal' | 'thread' | 'activity' | 'project' | 'bot'
const reveal: Record<Exclude<Place, 'chat' | 'terminal'>, string> = {
  thread: 'group-hover/thread:opacity-100 group-focus-within/thread:opacity-100',
  activity:
    'size-4 group-hover:opacity-100 group-focus-within:opacity-100 group-hover/inbox-row:opacity-100 group-focus-within/inbox-row:opacity-100',
  project:
    'group-hover/compact-agent-row:opacity-100 group-focus-within/compact-agent-row:opacity-100 group-hover/agent-row:opacity-100 group-focus-within/agent-row:opacity-100',
  bot: 'relative group-hover/bot-thread:opacity-100 group-focus-within/bot-thread:opacity-100 group-hover/bot-chat:opacity-100 group-focus-within/bot-chat:opacity-100'
}

export function ThreadShareButton({
  place,
  title,
  focused,
  resolve
}: {
  place: Place
  title?: string
  focused?: boolean
  resolve: () => Subject
}) {
  const open = useContext(OpenShare)
  if (!open) {
    return null
  }
  const pane = place === 'chat' || place === 'terminal'
  const label = 'Share thread'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={pane ? 'pane-title' : 'ghost-muted'}
          size="icon-xs"
          className={
            pane
              ? undefined
              : `pointer-events-auto size-5 shrink-0 opacity-0 pointer-coarse:opacity-100 focus-visible:opacity-100 ${reveal[place]}`
          }
          aria-label={!pane && title ? `${label} · ${title.slice(0, 120)}` : label}
          aria-haspopup="dialog"
          data-build-point-share={pane && focused ? '' : undefined}
          data-build-point-thread-share={place}
          data-activity-thread-control={place === 'activity' ? '' : undefined}
          onFocus={RoomLinks.preload}
          onPointerEnter={RoomLinks.preload}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => {
            event.stopPropagation()
            RoomLinks.preload()
          }}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            open(resolve(), event.currentTarget)
          }}
        >
          <Share2 className={pane ? 'size-3' : 'size-3.5'} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side={pane ? 'bottom' : 'right'} sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
