import { createContext, useContext, useMemo } from 'react'
import { nativeChatSideChatCommandToken } from '#shared/native-chat/input/commands/native-chat-side-chat-command'
import { stripHiddenPromptCharacters } from '#shared/text/prompt-hidden-characters'
import type { Tab } from '#shared/workspace-layout/tab-groups/tab-types'
import { openChatChoices } from '@/components/tab-bar/strip/open-chat-choices'
import { useOpenChatHeading } from '@/components/tab-bar/strip/use-open-chat-heading'
import { useTranslate } from '@/i18n/use-translate'
import { useChatTabOwner } from '@/runtime/native-chat/naming/structured-conversation-name'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { useAppStoreEntry, useAppStoreKey } from '@/store/use-app-store-keys'

import type { NativeChatComposerFieldProps } from '../../native-chat-composer-field-props'

type Hint = { scope: string; agent: string; words?: number }
type Target = { tabId: string; worktreeId: string }
const PromptHint = createContext<Hint | null>(null)

export function promptFooter(props: NativeChatComposerFieldProps, words?: number) {
  const {
    workspaceFooter,
    draftScopeKey,
    agent,
    disabled,
    sideChat,
    draft,
    goalMode,
    isDictating
  } = props
  if (!workspaceFooter) {
    return null
  }
  // sideChat indicates that the composer can fork. Only a matching command
  // redirects this draft, including when it follows a quoted passage.
  const hidden =
    disabled ||
    !draft ||
    goalMode?.active ||
    isDictating ||
    (sideChat && nativeChatSideChatCommandToken(draft) !== null)
  return (
    <PromptStatusProvider scope={draftScopeKey} agent={hidden ? undefined : agent} words={words}>
      {workspaceFooter}
    </PromptStatusProvider>
  )
}

/** Never expose the string to the status component. Without changed selection,
 * scope or agent, typing doesn't need to invalidate the memoized footer. */
export function PromptStatusProvider({
  scope,
  agent,
  words,
  children
}: Omit<Hint, 'agent'> & { agent?: string; children: React.ReactNode }) {
  const value = useMemo(
    () => (window.buildPointRooms && agent && agent !== 'unknown' ? { scope, agent, words } : null),
    [scope, agent, words]
  )
  return <PromptHint.Provider value={value}>{children}</PromptHint.Provider>
}

export function PromptStatus(props: Target) {
  const hint = useContext(PromptHint)
  return hint ? <ActivePrompt {...props} hint={hint} /> : null
}

function ActivePrompt({ tabId, worktreeId, hint }: Target & { hint: Hint }) {
  const current = useAppStoreKey('activeWorktreeId')
  const host = useAppStoreKey('activeWorkspaceExecutionHostId')
  const owner = useChatTabOwner({ worktreeId })
  const profile = useAppStoreKey('activeOrcaProfileId')
  const switching = useAppStoreKey('orcaProfileSwitching')
  const groups = useAppStoreEntry('groupsByWorktree', worktreeId)
  const focused = useAppStoreEntry('activeGroupIdByWorktree', worktreeId)
  const tabs = useAppStoreEntry('unifiedTabsByWorktree', worktreeId)
  const choices = useMemo(
    () => openChatChoices(tabs ?? [], groups, worktreeId, owner),
    [tabs, groups, worktreeId, owner]
  )
  if (
    !profile ||
    switching ||
    current !== worktreeId ||
    owner !== 'local' ||
    (host && host !== 'local') ||
    (!hint.words && choices.length < 2)
  ) {
    return null
  }

  const index = choices.findIndex((item) => item.id === tabId)
  const tab = choices[index]
  if (
    !tab?.entityId ||
    structuredAgentSessionDraftScopeKey(tab.entityId) !== hint.scope ||
    (focused && tab.groupId !== focused) ||
    !groups?.some(
      (group) =>
        group.id === tab.groupId && group.worktreeId === worktreeId && group.activeTabId === tab.id
    ) ||
    choices.some((other) => other !== tab && other.entityId === tab.entityId)
  ) {
    return null
  }
  return (
    <PromptLabel
      key={JSON.stringify([profile, tab.id])}
      tab={tab}
      hint={hint}
      number={choices.length > 1 ? index + 1 : undefined}
    />
  )
}

function PromptLabel({ tab, hint, number }: { tab: Tab; hint: Hint; number?: number }) {
  const t = useTranslate()
  const { title, agent, provider } = useOpenChatHeading(tab, 'local')
  if (
    !title.trim() ||
    title.length > 2048 ||
    agent !== hint.agent ||
    stripHiddenPromptCharacters(title).text !== title
  ) {
    return null
  }
  const words =
    hint.words === 1
      ? t('build-point.draft.one-word', '1 word selected')
      : hint.words
        ? t('build-point.draft.selected', '{{count}} words selected', { count: hint.words })
        : null
  const destination = number
    ? t('build-point.draft.address', '{{provider}} · {{number}}. {{title}}', {
        provider,
        number,
        title
      })
    : null
  return (
    <span
      className="ml-auto hidden max-w-[48%] min-w-0 items-center justify-end gap-2 @min-[344px]:flex"
      data-build-point-prompt-status=""
    >
      {words && (
        <span className="truncate tabular-nums" title={words}>
          {words}
        </span>
      )}
      {destination && (
        <bdi dir="auto" className="min-w-0 truncate text-chat-foreground" title={destination}>
          {destination}
        </bdi>
      )}
    </span>
  )
}
