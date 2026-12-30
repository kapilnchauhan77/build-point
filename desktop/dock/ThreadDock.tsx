import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  Files,
  FolderOpen,
  Globe,
  MessagesSquare,
  PanelRightClose,
  PanelRightOpen
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSidebarResize } from '@/hooks/useSidebarResize'
import { PanelDragHandleBand } from '@/components/pane-resize/PaneSplitResizeHandle'
import { cn } from '@/lib/class-names'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { LOCAL_EXECUTION_HOST_ID, parseExecutionHostId } from '#shared/execution-host/execution-host'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { isFloatingWorkspaceId } from '#shared/workspace/identity/floating-workspace-worktree'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { getClientCreationActionPolicy } from '@/lib/workspace/creation/surface-policy/client-creation-action-policy'
import { RoomGuest } from '@/web/room/RoomGuest'
import { dockClient, type DockBridge } from './dock-client'

const MIN_WIDTH = 300
const CANVAS_WIDTH = 320
const MAX_WIDTH = 760

function ProjectActions({ minimize, compact }: { minimize: () => void; compact: boolean }) {
  const workspace = useActiveWorktree()
  const host = useAppStore((state) => getKnownExecutionHostIdForWorktree(state, workspace?.id))
  const [busy, setBusy] = useState(false)
  // A guest grant authorizes only room traffic. These actions follow the workspace
  // the local user selected and its existing host connection, never the room peer.
  const selected =
    workspace && !isFloatingWorkspaceId(workspace.id) && host && parseExecutionHostId(host)
  const local = host === LOCAL_EXECUTION_HOST_ID

  async function open(kind: 'files' | 'browser') {
    if (!selected || !workspace || !host || busy) return
    const id = workspace.id
    const isCurrentRequest = () => {
      const state = useAppStore.getState()
      return state.activeWorktreeId === id && getKnownExecutionHostIdForWorktree(state, id) === host
    }
    if (!isCurrentRequest()) return
    if (!activateAndRevealWorkspace(id, { executionHostId: host, providesInitialSurface: true })) {
      toast.error('Select an available project to open its workspace.')
      return
    }
    if (!isCurrentRequest()) return
    if (kind === 'files') {
      if (compact) minimize()
      appStoreActions.showRightSidebarFiles()
      return
    }
    setBusy(true)
    try {
      const state = useAppStore.getState()
      const policy = getClientCreationActionPolicy(state, id)['managed-browser']
      if (policy.state !== 'enabled') {
        toast.error('Browser access is unavailable for this workspace.')
        return
      }
      // Use the same creation path as the workspace tab bar for local, SSH and
      // paired browsers. Never substitute a local tab for a remote-only project.
      const groupId = state.activeGroupIdByWorktree[id] ?? state.ensureWorktreeRootGroup(id)
      if (!isCurrentRequest()) return
      await appStoreActions.openNewBrowserTabInActiveWorkspace(groupId, undefined, {
        isCurrentRequest,
        canActivateBrowser: isCurrentRequest
      })
      if (compact && isCurrentRequest()) minimize()
    } catch {
      if (isCurrentRequest()) toast.error('Couldn’t open a browser in this project.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="group"
      aria-label="Your project tools"
      className="flex min-w-0 items-center gap-1 border-b border-border px-3 py-1.5"
    >
      <span
        className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
        title="Uses your selected workspace and its own access permissions."
      >
        {selected && workspace ? (
          <span>
            {local ? 'Local' : 'Remote'} · <bdi>{workspace.displayName}</bdi>
          </span>
        ) : (
          'On this computer'
        )}
      </span>
      {selected && workspace ? (
        <>
          <Button variant="ghost" size="xs" onClick={() => void open('files')}>
            <Files className="size-3.5" /> Files
          </Button>
          <Button variant="ghost" size="xs" disabled={busy} onClick={() => void open('browser')}>
            <Globe className="size-3.5" /> Browser
          </Button>
        </>
      ) : (
        <Button
          variant="outline"
          size="xs"
          onClick={() => {
            if (compact) minimize()
            appStoreActions.openModal('add-repo')
          }}
        >
          <FolderOpen className="size-3.5" /> Open project
        </Button>
      )}
    </div>
  )
}

type DockProps = {
  handles: string[]
  selected: string | null
  select: (handle: string | null) => void
  leave: (handle: string) => void
  bridge: DockBridge
}

function Conversation({
  handle,
  active,
  bridge,
  leave,
  rename
}: {
  handle: string
  active: boolean
  bridge: DockBridge
  leave: DockProps['leave']
  rename: (handle: string, title: string) => void
}) {
  const [client] = useState(() => dockClient(bridge, handle))
  const titleChanged = useCallback((title: string) => rename(handle, title), [handle, rename])
  return (
    <div className={active ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
      <RoomGuest client={client} dock={{ active, titleChanged, close: () => leave(handle) }} />
    </div>
  )
}

export default function ThreadDock({ handles, selected, select, leave, bridge }: DockProps) {
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [preferred, setPreferred] = useState(390)
  const [room, setRoom] = useState(0)
  const last = useRef<string | null>(null)
  const collapsed = !selected
  const compact = room > 0 && room < CANVAS_WIDTH + MIN_WIDTH
  const wasWide = useRef(false)
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, room - CANVAS_WIDTH))
  const width = Math.min(max, preferred)
  const handleRef = useRef<HTMLDivElement>(null)
  const readout = useCallback((next: number) => {
    handleRef.current?.setAttribute('aria-valuenow', String(Math.round(next)))
  }, [])
  const { containerRef, isResizing, onResizeStart } = useSidebarResize<HTMLElement>({
    isOpen: !collapsed,
    width,
    minWidth: MIN_WIDTH,
    maxWidth: max,
    deltaSign: -1,
    setWidth: setPreferred,
    onDraftWidthChange: readout
  })
  useLayoutEffect(() => {
    const row = containerRef.current?.parentElement
    if (!row) return
    const measure = () => setRoom(row.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [containerRef])

  // Opening Files can shrink the workspace beneath the minimum split width.
  // Keep the newly opened editor visible, leaving the thread one click away.
  useLayoutEffect(() => {
    if (wasWide.current && compact && selected) {
      last.current = selected
      select(null)
    }
    wasWide.current = room > 0 && !compact
  }, [compact, room, selected, select])

  const rename = useCallback((handle: string, title: string) => {
    setTitles((current) => (current[handle] === title ? current : { ...current, [handle]: title }))
  }, [])
  const dismiss = useCallback(
    (handle: string) => {
      setTitles((current) => {
        const next = { ...current }
        delete next[handle]
        return next
      })
      leave(handle)
    },
    [leave]
  )
  function minimize() {
    last.current = selected
    select(null)
  }

  return (
    <>
      {collapsed && (
        <div className="flex w-9 shrink-0 flex-col items-center gap-2 border-l border-border bg-background pt-(--app-header-height)">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Restore shared threads"
                onClick={() =>
                  select(last.current && handles.includes(last.current) ? last.current : handles[0])
                }
              >
                <PanelRightOpen />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">Restore shared threads</TooltipContent>
          </Tooltip>
          <MessagesSquare className="size-4 text-muted-foreground" />
          <span className="text-xs text-muted-foreground [writing-mode:vertical-rl]">
            Shared threads
          </span>
        </div>
      )}
      <aside
        ref={containerRef}
        aria-label="Shared threads"
        aria-hidden={collapsed}
        data-build-point-dock=""
        className={cn(
          'min-h-0 min-w-0 shrink-0 flex-col border-l border-border bg-background text-foreground',
          collapsed ? 'hidden' : 'flex',
          compact ? 'absolute inset-y-0 right-0 z-10 w-full! max-w-full' : 'relative'
        )}
      >
        {!compact && (
          <div
            ref={handleRef}
            className={cn(
              'panel-drag-handle is-vertical is-edge-left absolute top-0 left-0 z-20 h-full w-1 cursor-col-resize [-webkit-app-region:no-drag]',
              isResizing && 'is-dragging'
            )}
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize shared threads"
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={max}
            aria-valuenow={width}
            onMouseDown={onResizeStart}
            onKeyDown={(event) => {
              if (isResizing || event.ctrlKey || event.metaKey || event.altKey) return
              const step = event.shiftKey ? 64 : 16
              const next = {
                Home: MIN_WIDTH,
                End: max,
                ArrowLeft: width + step,
                ArrowRight: width - step
              }
              if (!Object.hasOwn(next, event.key)) return
              event.preventDefault()
              event.stopPropagation()
              setPreferred(Math.max(MIN_WIDTH, Math.min(max, next[event.key as keyof typeof next])))
            }}
          >
            <PanelDragHandleBand />
          </div>
        )}
        <div className="flex h-(--app-header-height) shrink-0 items-center gap-2 border-b border-border pl-3 pr-2 [-webkit-app-region:no-drag]">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Minimize shared threads"
                onClick={minimize}
              >
                <PanelRightClose />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Minimize shared threads</TooltipContent>
          </Tooltip>
          <span className="truncate text-xs font-medium">Shared threads</span>
        </div>
        {handles.length > 1 && (
          <div className="px-3 pt-2">
            <Select value={selected ?? undefined} onValueChange={select}>
              <SelectTrigger className="w-full" size="xs" aria-label="Choose shared thread">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {handles.map((handle, index) => (
                  <SelectItem key={handle} value={handle}>
                    <bdi>{titles[handle] || 'Shared thread ' + (index + 1)}</bdi>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <ProjectActions minimize={minimize} compact={compact} />
        {handles.map((handle) => (
          <Conversation
            key={handle}
            handle={handle}
            bridge={bridge}
            active={selected === handle}
            leave={dismiss}
            rename={rename}
          />
        ))}
      </aside>
    </>
  )
}
