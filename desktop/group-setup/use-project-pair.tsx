import { useState } from 'react'
import { toast } from 'sonner'
import type { Bot } from '#shared/bot-types'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { readBotsEnabled, readHostBots } from '@/lib/bot-catalog'
import { readBotHostListed, readBotHostState } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { useAppStoreFieldsWhen } from '@/store/use-app-store-keys'
import { useExistingGroup } from './use-existing-group'
import { matchesReview, projectPair, undoPair } from './project-pair'

function ready(): boolean {
  return Boolean(
    window.buildPointRooms &&
    !isWebClientLocation() &&
    readBotHostListed('local') &&
    readBotHostState('local') === 'live'
  )
}

type Choice = { identity: string; keys: string[] }

export function useProjectPair(
  projectId: string | undefined,
  bots: readonly Bot[],
  selected: string[],
  setSelected: (keys: string[]) => void
) {
  const t = useTranslate()
  const state = useAppStoreFieldsWhen(
    Boolean(projectId),
    [
      'activeOrcaProfileId',
      'orcaProfileSwitching',
      'teammateViewReturnTarget',
      'projects',
      'projectHostSetups',
      'repos',
      'settings'
    ],
    (fields) => fields,
    null
  )
  const pair = state && projectId ? projectPair(state, projectId, bots, ready()) : null
  const [picked, setPicked] = useState<Choice>()
  const stale = picked && picked.identity !== pair?.identity
  const reviewed =
    !stale &&
    selected.length === 2 &&
    pair?.members.every((bot) => selected.includes(botRefKey(bot)))
      ? pair
      : null
  const existing = useExistingGroup(reviewed, ready)
  const changed = t('bots.groups.projectPairChanged', 'The pair changed. Check the members again.')
  function current(identity: string, visible: number): boolean {
    if (!projectId || !ready() || !readBotsEnabled()) {
      return false
    }
    const now = projectPair(useAppStore.getState(), projectId, readHostBots('local'), true)
    return matchesReview(identity, now, selected, visible)
  }
  function toggle(): void {
    if (picked) {
      setSelected(undoPair(selected, picked.keys))
      setPicked(undefined)
    } else if (pair && !selected.length) {
      if (!current(pair.identity, 0)) {
        toast.info(changed)
        return
      }
      const keys = pair.members.map(botRefKey)
      setPicked({ identity: pair.identity, keys })
      setSelected(keys)
    }
  }
  function choose(keys: string[]): void {
    if (picked) {
      const kept = picked.keys.filter((key) => keys.includes(key))
      setPicked(kept.length ? { ...picked, keys: kept } : undefined)
    }
    setSelected(keys)
  }
  function detail(bot: Bot, purpose: string | null): string | null {
    if (!pair?.members.includes(bot)) {
      return purpose
    }
    const labels = {
      ask: t('bots.groups.pairAsk', 'Ask'),
      'accept-edits': t('bots.groups.pairAcceptEdits', 'Accept edits'),
      auto: t('bots.groups.pairAuto', 'Auto'),
      'full-access': t('bots.groups.pairFullAccess', 'Full access')
    }
    const mode = bot.permissionMode
      ? labels[bot.permissionMode]
      : t('bots.groups.pairDefault', 'Chat defaults')
    return [bot.agent === 'claude' ? 'Claude' : 'Codex', mode, purpose].filter(Boolean).join(' · ')
  }
  const action = (saving: boolean, query: string) =>
    picked || (pair && !selected.length && !query.trim()) ? (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={saving}
        onClick={toggle}
        aria-describedby="bot-group-members"
      >
        {picked
          ? t('bots.groups.pairUndo', 'Undo pair')
          : t('bots.groups.pairSelect', 'Select Claude + Codex')}
      </Button>
    ) : null
  return {
    action,
    existing,
    choose,
    detail,
    project: pair?.project,
    summary:
      pair && picked && !stale && picked.keys.length === 2 && selected.length === 2
        ? t(
            'bots.groups.pairReplies',
            'In a new group, {{claude}} (Claude) replies by default. Use @everyone to ask {{codex}} (Codex) too.',
            { claude: pair.members[0].name, codex: pair.members[1].name }
          )
        : null,
    issue: stale ? changed : null,
    validate: (visible: number) => (picked && !current(picked.identity, visible) ? changed : null)
  }
}
