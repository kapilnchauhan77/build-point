import { getRepoExecutionHostId } from '#shared/execution-host/execution-host'
import { projectGroupIdFromRepoId } from '#shared/folder-workspaces/folder-workspace-worktree'
import { hostWorktreeTarget } from '#shared/worktree/host-qualified-identity'
import type { Tab } from '#shared/workspace-layout/tab-groups/tab-types'
import { isTwinWorkspace } from '@/lib/workspace/ownership/resolve-owner'
import { workspaceOwnerKeys } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { AppState } from '@/store/types'
import { selectWorkspaceByHostTarget } from '@/store/workspaces/selection/workspace-host-target'

export const mobileScopeKeys = [
  ...workspaceOwnerKeys,
  'activeView',
  'activeModal',
  'activePendingCreationId',
  'persistedUIReady',
  'orcaProfileSwitching'
] as const

export type MobileState = Pick<AppState, (typeof mobileScopeKeys)[number]>

function name(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim()
    : ''
}

// A worktree id can be mirrored across hosts. Never infer a label from an id or filesystem path.
export function mobileChatScope(state: MobileState, worktreeId: string) {
  if (
    !state.persistedUIReady ||
    state.activeWorktreeId !== worktreeId ||
    state.orcaProfileSwitching ||
    state.activePendingCreationId ||
    state.activeView !== 'terminal' ||
    state.activeModal !== 'none' ||
    isTwinWorkspace(state, worktreeId)
  ) {
    return null
  }
  const owner = resolveStructuredAgentSessionOwner(state, worktreeId)
  if (
    !owner ||
    (state.activeWorkspaceExecutionHostId && state.activeWorkspaceExecutionHostId !== owner)
  ) {
    return null
  }
  const workspace = selectWorkspaceByHostTarget(
    state,
    hostWorktreeTarget({ id: worktreeId, hostId: owner })
  )
  if (!workspace || workspace.id !== worktreeId || workspace.unverified || workspace.botOwner) {
    return null
  }

  const group = projectGroupIdFromRepoId(workspace.repoId)
  const labels = group
    ? state.projectGroups
        .filter((item) => item.id === group && getRepoExecutionHostId(item) === owner)
        .map((item) => item.name)
    : state.repos
        .filter((repo) => repo.id === workspace.repoId && getRepoExecutionHostId(repo) === owner)
        .map((repo) => repo.displayName)
  const project = name(labels[0])
  const worktree = name(workspace.displayName)
  if (labels.length !== 1 || !project || !worktree) {
    return null
  }
  return {
    owner,
    label: `${project} / ${worktree}`,
    key: JSON.stringify([
      owner,
      worktreeId,
      workspace.repoId,
      workspace.instanceId,
      project,
      worktree
    ])
  }
}

export function mobileTabCurrent(tab: Tab, current: Tab): boolean {
  return (
    !!tab.entityId &&
    !!tab.agentSessionAgent &&
    tab.id === current.id &&
    tab.entityId === current.entityId &&
    tab.groupId === current.groupId &&
    tab.worktreeId === current.worktreeId &&
    tab.contentType === 'agent-session' &&
    current.contentType === 'agent-session' &&
    tab.createdAt === current.createdAt &&
    tab.executionHostId === current.executionHostId &&
    tab.agentSessionAgent === current.agentSessionAgent &&
    tab.label === current.label &&
    tab.customLabel === current.customLabel
  )
}
