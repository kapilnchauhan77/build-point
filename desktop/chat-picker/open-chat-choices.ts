import type { Tab, TabGroup } from '#shared/workspace-layout/tab-groups/tab-types'

/** Chat IDs can be mirrored across hosts. The tab action takes a bare ID, so
 * skip ambiguous IDs as well as other hosts, detached panes and closed tabs. */
export function openChatChoices(
  tabs: readonly Tab[],
  groups: readonly TabGroup[] | undefined,
  worktreeId: string,
  owner: string | null
): Tab[] {
  if (!owner || !groups?.length) return []
  const unique = new Map<string, Tab | null>()
  for (const tab of tabs) unique.set(tab.id, unique.has(tab.id) ? null : tab)
  const choices: Tab[] = []
  for (const group of groups) {
    if (group.worktreeId !== worktreeId) continue
    for (const id of group.tabOrder) {
      const tab = unique.get(id)
      if (
        tab?.contentType === 'agent-session' &&
        tab.groupId === group.id &&
        tab.worktreeId === worktreeId &&
        (tab.executionHostId ?? owner) === owner
      ) {
        choices.push(tab)
        unique.delete(id)
      }
    }
  }
  return choices
}

/** Match words across title and provider in either order. Keep pane/tab order
 * and never include the command's internal value in the searchable text. */
export function matchesChat(_value: string, query: string, keywords: string[] = []): number {
  const text = keywords.join(' ').toLowerCase()
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
    ? 1
    : 0
}
