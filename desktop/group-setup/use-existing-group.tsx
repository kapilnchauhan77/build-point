import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { Bot } from '#shared/bot-types'
import type { BotGroup } from '#shared/bots/groups/bot-group'
import { subscribeToNothing } from '#shared/collections/subscribe-to-nothing'
import { waitForPromiseWithSignal } from '#shared/concurrency/abort-signal-reason'
import type { FolderWorkspace } from '#shared/folder-workspaces/folder-workspace-types'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import { readBotsEnabled, readHostBots, useHostBots } from '@/lib/bot-catalog'
import { openBotGroupRoom } from '@/lib/bot-group-catalog'
import {
  readBotGroupHostListed,
  readBotGroups,
  subscribeToBotGroupChanges
} from '@/lib/bot-group-catalog-snapshot'
import { readBotGroupsForOpen } from '@/lib/bot-group-list'
import { callBotRpc } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { useAppStoreKeyWhen } from '@/store/use-app-store-keys'
import { existingGroup, reopenReviewedGroup, type ReviewedPair } from './existing-group'
import { projectPair } from './project-pair'

const noGroups = (): null => null

export function useExistingGroup(reviewed: ReviewedPair | null, ready: () => boolean) {
  const t = useTranslate()
  const pending = useRef<AbortController | null>(null)
  const [opening, setOpening] = useState(false)
  const selected = reviewed?.identity
  const local = useHostBots('local', Boolean(reviewed))
  const homes = useAppStoreKeyWhen(Boolean(reviewed), 'folderWorkspaces', (rows) => rows, null)
  const groups = useSyncExternalStore<readonly BotGroup[] | null>(
    reviewed ? subscribeToBotGroupChanges : subscribeToNothing,
    reviewed ? readBotGroups : noGroups
  )
  // Only ask this computer. Never cause a refresh on every paired host just to offer a shortcut.
  useEffect(() => {
    if (!selected) {
      return
    }
    const request = new AbortController()
    void readBotGroupsForOpen('local', request.signal)
    return () => request.abort()
  }, [selected])

  const offer =
    reviewed && groups && homes && readBotGroupHostListed('local')
      ? existingGroup(reviewed, groups, homes, local)
      : null
  const identity = offer?.identity
  useLayoutEffect(() => () => pending.current?.abort(), [identity])

  async function reopen(onClose: () => void): Promise<void> {
    if (!reviewed || !identity || pending.current) {
      return
    }
    const request = new AbortController()
    pending.current = request
    setOpening(true)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
    const { projectId } = reviewed
    const unavailable = t(
      'bots.groups.cannotReopen',
      'Couldn’t open this group. Check the project and members again.'
    )
    cancelPendingBotThreadOpen()
    const intent = watchChatOpenIntent()
    const match = (
      bots: readonly Bot[],
      list: readonly BotGroup[],
      folders: readonly FolderWorkspace[]
    ) => {
      const pair = projectPair(
        useAppStore.getState(),
        projectId,
        bots,
        ready() && readBotsEnabled()
      )
      return pair && pair.identity === selected ? existingGroup(pair, list, folders, bots) : null
    }
    const current = () =>
      !signal.aborted &&
      !intent.moved() &&
      readBotGroupHostListed('local') &&
      match(readHostBots('local'), readBotGroups(), useAppStore.getState().folderWorkspaces)
        ?.identity === identity

    try {
      const opened = await reopenReviewedGroup(
        identity,
        current,
        async () => {
          const host = { hostId: 'local' } as const
          const options = { signal, timeoutMs: 5_000 }
          const [roster, rooms, folders] = await waitForPromiseWithSignal(
            Promise.all([
              callBotRpc(host, 'bots.list', undefined, options),
              callBotRpc(host, 'bots.groups.list', undefined, options),
              window.api.folderWorkspaces.list()
            ]),
            signal
          )
          return roster.botsEnabled === false ? null : match(roster.bots, rooms.groups, folders)
        },
        (group) => openBotGroupRoom(group, group.id, group.name, current, signal)
      )
      if (opened && !request.signal.aborted) {
        onClose()
      } else if (!request.signal.aborted) {
        toast.info(unavailable)
      }
    } catch {
      if (!request.signal.aborted) {
        toast.info(unavailable)
      }
    } finally {
      intent.stop()
      pending.current = null
      setOpening(false)
    }
  }

  function action(saving: boolean, onClose: () => void) {
    if (!offer || !reviewed) {
      return null
    }
    const { name, replyMode } = offer.group
    const label = t('bots.groups.reopenOriginal', 'Open existing group “{{name}}”', { name })
    const replies =
      replyMode.kind === 'bot'
        ? t('bots.groups.originalDefault', 'Original room · {{bot}} replies by default', {
            bot: reviewed.members.find((member) => member.id === replyMode.botId)?.name ?? ''
          })
        : replyMode.kind === 'all'
          ? t('bots.groups.originalAll', 'Original room · Both reply by default')
          : t('bots.groups.originalMentions', 'Original room · Mentions only')
    return (
      <Button
        key={offer.identity}
        type="button"
        size="sm"
        variant="outline"
        className="h-auto min-w-0 max-w-full justify-start py-1.5 text-left whitespace-normal"
        disabled={saving}
        aria-busy={opening}
        onClick={() => {
          if (!saving) {
            void reopen(onClose)
          }
        }}
      >
        <span className="grid min-w-0 [overflow-wrap:anywhere]">
          <span>{opening ? t('bots.groups.openingOriginal', 'Checking group…') : label}</span>
          <span className="text-xs font-normal text-muted-foreground">{replies}</span>
        </span>
      </Button>
    )
  }
  return { action, opening }
}
