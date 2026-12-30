import { structuredChatDisplayName } from '#shared/agent-session/view/structured-chat-row-name'
import { formatAgentTypeLabel } from '#shared/agent-status/presentation/agent-type-label'
import type { Tab } from '#shared/workspace-layout/tab-groups/tab-types'
import { useTranslate } from '@/i18n/use-translate'
import { useStructuredChatTabPresentation } from '@/runtime/native-chat/naming/structured-conversation-name'
import { useLiveTabLabel } from '@/store/keyed-subscriptions/use-keyed-store-hooks'
import { chatTabLabel } from '../model/tab-bar-item-label'

/** Use the displayed name and staged agent for both the picker and the active prompt. */
export function useOpenChatHeading(tab: Tab, owner: string) {
  const t = useTranslate()
  const label = useLiveTabLabel(tab.id, tab.label)
  const { preWork, chatNaming, conversationName } = useStructuredChatTabPresentation(
    tab,
    label,
    false,
    undefined,
    owner
  )
  const title = structuredChatDisplayName(
    tab.customLabel,
    conversationName,
    chatTabLabel(preWork?.label ?? label, t),
    chatNaming.userNamed ? 'user' : undefined
  )
  const agent = preWork?.agent ?? tab.agentSessionAgent
  return { title, agent, provider: formatAgentTypeLabel(agent) }
}
