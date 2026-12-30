import { useState } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { useBotsEnabled, useHostBots } from '@/lib/bot-catalog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useBotHostProjects } from '../workspaces/BotProjectPicker'
import { NewBotDialog } from '../create/NewBotDialog'
import { LazyBotGroupMembersDialog } from '../create/lazy-bot-dialogs'

type Entry = 'claude' | 'codex' | 'other'
const hosts = [LOCAL_EXECUTION_HOST_ID] as const

/** Leave provider, account and workspace confirmation to the owner's normal
 *  forms. Nothing here starts a provider or generates a grant. */
export default function ProjectGroupSetup({ onClose }: { onClose: () => void }) {
  const enabled = useBotsEnabled()
  if (enabled) {
    return <ChooseLocalBots onClose={onClose} />
  }
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) {
          onClose()
        }
      }}
    >
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle>Multi-agent group</DialogTitle>
          <DialogDescription>Enable bots in Settings → Bots to create a group.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ChooseLocalBots({ onClose }: { onClose: () => void }) {
  const projects = useBotHostProjects(LOCAL_EXECUTION_HOST_ID)
  const bots = useHostBots(LOCAL_EXECUTION_HOST_ID)
  const [project, setProject] = useState(() => (projects.length === 1 ? projects[0].id : ''))
  const [creating, setCreating] = useState<{ entry: Entry; projectId?: string }>()
  const [choosing, setChoosing] = useState(false)
  const selected = projects.find((entry) => entry.id === project)
  const unavailable = Boolean(project && !selected)
  const eligible = bots.filter(
    (bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID && (!project || bot.projectId === project)
  )
  if (creating) {
    return (
      <NewBotDialog
        open
        hosts={hosts}
        initialSetup={creating.entry === 'other' ? undefined : { agent: creating.entry }}
        initialProjectId={creating.projectId}
        onOpenChange={(open, made) => {
          if (open) {
            return
          }
          setCreating(undefined)
          if (made && project && made.projectId !== project) {
            toast.info(
              'This bot belongs to a different project. Choose All local bots to include it.'
            )
          }
        }}
      />
    )
  }
  if (choosing) {
    return (
      <LazyBotGroupMembersDialog
        availableBots={eligible}
        localPairProjectId={selected?.id}
        onClose={onClose}
      />
    )
  }
  const start = (entry: Entry) => {
    if (!unavailable) {
      setCreating({ entry, projectId: selected?.id })
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) {
          onClose()
        }
      }}
    >
      <DialogContent size="confirm" scrollable>
        <DialogHeader>
          <DialogTitle>Set up a multi-agent group</DialogTitle>
          <DialogDescription>
            Each bot runs in its own folder on this computer. Check the provider, account and
            project before you choose Create to start a new bot.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {projects.length > 0 || project ? (
            <Select
              value={project && !unavailable ? `project:${project}` : unavailable ? '' : 'all'}
              onValueChange={(next) => {
                if (next === 'all') {
                  setProject('')
                } else if (projects.some((item) => `project:${item.id}` === next)) {
                  setProject(next.slice(8))
                }
              }}
            >
              <SelectTrigger aria-label="Project for local bots" className="w-full">
                <SelectValue placeholder="Choose an available project" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All local bots</SelectItem>
                {projects.map((entry) => (
                  <SelectItem key={entry.id} value={`project:${entry.id}`}>
                    {entry.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={unavailable}
              onClick={() => start('claude')}
            >
              <Plus aria-hidden className="size-3.5" /> Claude
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={unavailable}
              onClick={() => start('codex')}
            >
              <Plus aria-hidden className="size-3.5" /> Codex
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={unavailable}
              onClick={() => start('other')}
            >
              Other agent…
            </Button>
          </div>
          <div className="space-y-1 text-sm">
            <div className="font-medium" role="status">
              {unavailable
                ? 'Project unavailable'
                : eligible.length === 0
                  ? 'No bots here yet'
                  : eligible.length === 1
                    ? '1 bot available'
                    : `${eligible.length} bots available`}
            </div>
            {eligible.length > 0 ? (
              <div className="truncate text-muted-foreground">
                {eligible
                  .slice(0, 4)
                  .map((bot) => bot.name)
                  .join(' · ')}
                {eligible.length > 4 ? ' …' : ''}
              </div>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Choose members to reopen a matching group or name a new one. Invite people separately
            with Share.
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            type="button"
            disabled={unavailable || !eligible.length}
            onClick={() => setChoosing(true)}
          >
            Choose members <ArrowRight aria-hidden className="size-3.5" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
