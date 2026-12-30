import type { ReactElement } from 'react'
import { parseExecutionHostId } from '#shared/execution-host/execution-host'
import type { AgentPickerEntry } from '#shared/agent-launch/picker/agent-launch-picker'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { AgentPickerMenuLaunch } from '@/components/agent/AgentLaunchPickerMenuRow'
import { rowTitle } from '@/components/agent/launch-menu/agent-menu-row-presentation'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { NewTabAgentMenuModel } from '@/lib/agent-session/launch/new-tab/new-tab-agent-menu-model'
import {
  agentMenuContextKeys,
  readAgentMenuLaunchFacts
} from '@/lib/agent-session/launch/routing/agent-menu-launch-facts'
import { useAppStore } from '@/store/index'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { AppState } from '@/store/types'
import { useAppStoreFieldsWhen } from '@/store/use-app-store-keys'
import { mobileChatScope, mobileScopeKeys } from '../strip/mobile-chat-state'

const keys = [
  ...mobileScopeKeys,
  'activeOrcaProfileId',
  'activeGroupIdByWorktree',
  'groupsByWorktree'
] as const

export type PairedChatRow = (entry: AgentPickerEntry, original: ReactElement) => ReactElement

/** The New tab menu's ordinary agent rows only. A setup card can hold an unsent prompt. */
export function usePairedChatRow(
  enabled: boolean,
  worktreeId: string,
  groupId: string,
  model: NewTabAgentMenuModel,
  launch: AgentPickerMenuLaunch
): PairedChatRow | undefined {
  const t = useTranslate()
  const context = model.state === 'settled' ? model.pickerContext : undefined
  const host = parseExecutionHostId(context?.executionHostId)
  const paired = enabled && isWebClientLocation() && host?.kind === 'runtime'
  const identity = (state: Pick<AppState, (typeof keys)[number]>) => {
    const scope = mobileChatScope(state, worktreeId)
    const active = state.activeGroupIdByWorktree[worktreeId]
    const groups = state.groupsByWorktree[worktreeId]
    // Before the first tab, useTabBarRuntimeModel uses the workspace as its group.
    const present = groups?.length
      ? groups.some((group) => group.id === groupId && group.worktreeId === worktreeId)
      : !active && groupId === worktreeId
    if (!present || !scope || scope.owner !== host?.id || (active && active !== groupId)) {
      return null
    }
    return JSON.stringify([state.activeOrcaProfileId, scope.key, groupId, !!groups?.length])
  }
  const opened = useAppStoreFieldsWhen(paired, keys, identity, null)
  if (
    !paired ||
    !context ||
    !host ||
    context.workspace.worktreeId !== worktreeId ||
    model.state !== 'settled'
  ) {
    return
  }
  const { detection } = model
  const supported = new Set(
    model.rows
      .filter((item) => item.kind === 'cli' && item.chat && item.executionHostId === host.id)
      .map((item) => item.agent)
  )
  const actionKey = JSON.stringify([opened, context.key])
  return (entry, original) => {
    const [row] = entry.rows
    const ready =
      opened &&
      entry.worktreeId === worktreeId &&
      entry.defaultSurface === 'terminal' &&
      entry.surfaces.includes('terminal') &&
      entry.surfaces.includes('chat') &&
      entry.rows.length === 1 &&
      row?.agent === entry.agent &&
      row.kind === 'cli' &&
      row.chat &&
      row.executionHostId === host.id &&
      !detection.detectionFailed &&
      !detection.needsServerUpdate &&
      !detection.hostUnavailableReason &&
      !detection.hostChecking &&
      detection.detectedIds?.includes(entry.agent) &&
      supported.has(entry.agent)
    const chat = { kind: 'chat' as const, agent: entry.agent, executionHostId: host.id }
    const title = rowTitle(chat, entry.label, t)
    return (
      <div
        key={entry.agent}
        className={
          ready
            ? 'flex min-w-0 gap-1 [&>[data-agent-launch-row]]:min-w-0 [&>[data-agent-launch-row]]:flex-1'
            : 'contents'
        }
      >
        {original}
        {ready && (
          <DropdownMenuItem
            key={actionKey}
            variant="launch"
            className="min-w-11 shrink-0 justify-center border border-border pointer-coarse:h-11"
            aria-label={title}
            textValue={title}
            onSelect={(event) => {
              const state = useAppStore.getState()
              const facts = readAgentMenuLaunchFacts(
                state,
                readRuntimeStatuses(),
                context.workspace
              )
              // The picker key covers the pairing, runtime, capabilities and connection generation.
              if (
                identity(state) !== opened ||
                !facts.hostOnline ||
                agentMenuContextKeys(context.workspace, context.launchCwd, facts).acquisitionKey !==
                  context.key
              ) {
                event.preventDefault()
                return
              }
              if (launch(chat) === false) {
                event.preventDefault()
              }
            }}
          >
            {t('agentPicker.surfaceChat', 'Chat')}
          </DropdownMenuItem>
        )}
      </div>
    )
  }
}
