import type { ProjectThreadTarget } from '#shared/build-point/thread'
import type { AgentStatusEntry } from '#shared/agent-status/contracts/agent-status-types'
import { chatPaneKeySessionId } from '#shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import { isBotGroupMemberSession } from '#shared/bots/groups/bot-group'
import { isProgramStatusRow } from '#shared/program-status/program-status-row'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { toHostSessionPaneKey } from '#shared/workspace-layout/terminal-surface-id'
import {
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '#shared/execution-host/execution-host'
import { useAppStore } from '@/store'
import { useAppStoreEntry } from '@/store/use-app-store-keys'
import { getAgentPaneExecutionHost } from '@/store/slices/agent-status/pane-authority/agent-pane-execution-host'
import { resolveStructuredChatTabName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import type { DashboardAgentRow } from '@/lib/agent-status/presentation/dashboard-agent-row'
import { useWorktreeAgentRow } from '../workspace-card/activity/useWorktreeAgentRows'
import type { SidebarThread } from './thread-record'
import { ThreadShareButton } from './ThreadSharing'

const remote = 'Open this thread in Build Point on the computer that runs the agent to share it.'
const unknown = 'The thread is no longer in this workspace. Reopen the conversation and try again.'
const missingId =
  'This agent hasn’t supplied a conversation ID. Reopen this thread or send a message, then try again.'

function label(title: string, agent?: string) {
  return (title.trim() || agent || 'Thread').replace(/\s+/gu, ' ').slice(0, 120)
}

function chat(
  workspace: string,
  id: string,
  title: string,
  agent?: string
): ProjectThreadTarget | string {
  if (!id || !workspace) {
    return unknown
  }
  if (isBotGroupMemberSession(id)) {
    return 'Open the group in Bots and use Share beside the room title.'
  }
  return { kind: 'chat', workspace, id, title: label(title, agent), agent }
}

export function ChatShare({
  tabId,
  workspace,
  sessionId,
  focused
}: {
  tabId: string
  workspace: string
  sessionId: string
  focused: boolean
}) {
  return (
    <ThreadShareButton
      place="chat"
      focused={focused}
      resolve={() => {
        const state = useAppStore.getState()
        const tab = state.unifiedTabsByWorktree[workspace]?.find(
          (candidate) => candidate.id === tabId
        )
        if (!tab || tab.contentType !== 'agent-session' || tab.entityId !== sessionId) {
          return unknown
        }
        const { owner, savedName } = resolveStructuredChatTabName(tab, state)
        if (!owner) {
          return unknown
        }
        if (owner !== LOCAL_EXECUTION_HOST_ID) {
          return remote
        }
        return chat(workspace, sessionId, savedName || tab.label, tab.agentSessionAgent)
      }}
    />
  )
}

export function BotChatShare({
  host,
  folderId,
  workspace,
  row,
  title
}: {
  host: string
  folderId: string
  workspace?: string
  row: BotChatTreeChat
  title: string
}) {
  if (
    row.run ||
    row.person ||
    row.homeOf !== undefined ||
    (row.origin !== 'home' && row.origin !== 'side')
  ) {
    return null
  }
  const ownerWorkspace = folderWorkspaceKey(folderId)
  return (
    <ThreadShareButton
      place="bot"
      title={title}
      resolve={() =>
        host === LOCAL_EXECUTION_HOST_ID &&
        (workspace === undefined || workspace === ownerWorkspace)
          ? chat(ownerWorkspace, row.chatId, title)
          : remote
      }
    />
  )
}

function terminal(
  workspace: string,
  pane: string,
  title: string,
  agent: string,
  session?: string | null,
  provider?: string | null
): ProjectThreadTarget | string {
  // A terminal pane can be reused. Never grant access to its next occupant.
  const id = session || provider
  if (!id) {
    return missingId
  }
  return {
    kind: 'terminal',
    id,
    workspace,
    title: label(title, agent),
    agent,
    pane: toHostSessionPaneKey(pane),
    provider: provider || undefined
  }
}

function live(
  workspace: string,
  pane: string,
  tabId: string,
  title: string,
  agent: string,
  entry?: AgentStatusEntry,
  ptyId?: string | null
): ProjectThreadTarget | string {
  const state = useAppStore.getState()
  const sessionId = chatPaneKeySessionId(pane)
  const tab = state.unifiedTabsByWorktree[workspace]?.find((item) =>
    sessionId
      ? item.contentType === 'agent-session' && item.entityId === sessionId
      : item.contentType === 'terminal' && item.entityId === tabId
  )
  if (!tab || (entry?.worktreeId && entry.worktreeId !== workspace)) {
    return unknown
  }
  const host = getAgentPaneExecutionHost(state, pane, entry, ptyId, tab.executionHostId)
  if (!host) {
    return unknown
  }
  if (
    host !== LOCAL_EXECUTION_HOST_ID ||
    entry?.connectionId ||
    (tab.executionHostId && tab.executionHostId !== LOCAL_EXECUTION_HOST_ID)
  ) {
    return remote
  }
  if (sessionId) {
    return chat(workspace, sessionId, title, agent)
  }
  if (entry?.executionHost === 'shared') {
    return 'Open the original agent conversation on its host to share it.'
  }
  const identity = state.agentConversationsByPaneKey[pane]
  const provider =
    entry?.providerSession?.id ??
    (identity?.worktreeId === workspace &&
    identity.agent === agent &&
    identity.executionHostId === host
      ? identity.providerSession?.id
      : undefined)
  return terminal(workspace, pane, title, agent, entry?.orcaSessionId, provider)
}

export function ListedThreadShare({
  thread,
  place
}: {
  thread: SidebarThread
  place: 'thread' | 'activity'
}) {
  return (
    <ThreadShareButton
      place={place}
      title={thread.paneTitle}
      resolve={() => {
        const { saved, worktree, repo, tab, paneKey, paneTitle, agentType } = thread
        if (saved) {
          if (saved.host !== LOCAL_EXECUTION_HOST_ID) {
            return remote
          }
          return saved.chat
            ? chat(saved.workspace, saved.chat, saved.title, saved.agent)
            : terminal(
                saved.workspace,
                saved.pane,
                saved.title,
                saved.agent,
                saved.terminalSessionId,
                saved.provider
              )
        }
        if (getWorktreeExecutionHostId(worktree, repo ?? undefined) !== LOCAL_EXECUTION_HOST_ID) {
          return remote
        }
        const entry = thread.currentAgentEntry ?? thread.paneEntry ?? thread.latestEvent?.entry
        return live(worktree.id, paneKey, tab.id, paneTitle, agentType, entry, tab.ptyId)
      }}
    />
  )
}

export function ProjectAgentShare({ row, title }: { row: DashboardAgentRow; title: string }) {
  if (row.rowSource === 'subagent' || isProgramStatusRow(row.entry)) {
    return null
  }
  return (
    <ThreadShareButton
      place="project"
      title={title}
      resolve={() =>
        live(
          row.tab.worktreeId,
          row.paneKey,
          row.tab.id,
          title,
          row.agentType,
          row.entry,
          row.tab.ptyId
        )
      }
    />
  )
}

export function TerminalShare({
  pane,
  paneId,
  workspace,
  tabId,
  focused,
  title,
  single,
  leafAgent
}: {
  pane: string
  paneId: number
  workspace: string
  tabId: string
  focused: boolean
  title?: string
  single: boolean
  leafAgent?: string
}) {
  const stable = useWorktreeAgentRow(pane)
  const legacy = useWorktreeAgentRow(`${tabId}:${paneId}`)
  const launched = useAppStoreEntry(
    'tabsByWorktree',
    single ? workspace : null,
    (tabs) => tabs?.find((tab) => tab.id === tabId)?.launchAgent
  )
  const row = stable ?? legacy
  const agent = row?.agentType ?? leafAgent ?? launched
  if (!agent || (row && isProgramStatusRow(row.entry))) {
    return null
  }
  return (
    <ThreadShareButton
      place="terminal"
      focused={focused}
      resolve={() =>
        live(
          workspace,
          pane,
          tabId,
          title || row?.tab.customTitle || agent,
          agent,
          row?.entry,
          row?.tab.ptyId
        )
      }
    />
  )
}
