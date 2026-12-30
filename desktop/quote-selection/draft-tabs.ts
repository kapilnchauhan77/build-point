import { openChatChoices } from '@/components/tab-bar/strip/open-chat-choices'
import { readStructuredChatTabName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { useAppStore } from '@/store/index'

export function localTabs(worktreeId: string) {
  const state = useAppStore.getState()
  // A draft is scoped to a session id. Never write through a repeated id,
  // including a copy projected by another host in a different workspace.
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const tabs of Object.values(state.unifiedTabsByWorktree)) {
    for (const tab of tabs) {
      if (tab.contentType === 'agent-session') {
        if (seen.has(tab.entityId)) {
          repeated.add(tab.entityId)
        }
        seen.add(tab.entityId)
      }
    }
  }
  return openChatChoices(
    state.unifiedTabsByWorktree[worktreeId] ?? [],
    state.groupsByWorktree[worktreeId],
    worktreeId,
    'local'
  ).filter((tab) => tab.entityId && !repeated.has(tab.entityId))
}

// Match the numbering in Find open chat. It includes the source chat and
// unavailable destinations which are intentionally absent from this menu.
export function draftLabels(worktreeId: string) {
  const state = useAppStore.getState()
  const labels = new Map<string, { title: string; number: number }>()
  const counts = new Map<string, number>()
  const tabs = openChatChoices(
    state.unifiedTabsByWorktree[worktreeId] ?? [],
    state.groupsByWorktree[worktreeId],
    worktreeId,
    'local'
  )
  tabs.forEach((tab, index) => {
    const title = readStructuredChatTabName(tab, state).trim()
    const key = title.normalize().replace(/\s+/g, ' ')
    counts.set(key, (counts.get(key) ?? 0) + 1)
    labels.set(tab.id, { title, number: index + 1 })
  })
  return (id: string) => {
    const item = labels.get(id)
    if (!item) {
      return undefined
    }
    const count = counts.get(item.title.normalize().replace(/\s+/g, ' ')) ?? 0
    return { title: item.title, chatNumber: count > 1 ? item.number : undefined }
  }
}
