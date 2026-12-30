import type { Bot } from '#shared/bot-types'
import type { AppState } from '@/store/types'

type PairState = Pick<
  AppState,
  | 'activeOrcaProfileId'
  | 'orcaProfileSwitching'
  | 'teammateViewReturnTarget'
  | 'projects'
  | 'projectHostSetups'
  | 'repos'
  | 'settings'
>

function local(entry: { connectionId?: string | null; executionHostId?: string | null }): boolean {
  return entry.connectionId == null && (entry.executionHostId ?? 'local') === 'local'
}

function selectable(bot: Bot): boolean {
  return (
    !!bot.id.trim() &&
    !!bot.folderWorkspaceId.trim() &&
    !!bot.name.trim() &&
    bot.paused === false &&
    bot.members.length === 0 &&
    !bot.shares?.length
  )
}

// This shortcut needs positive local evidence. The normal picker also supports unbound projects.
export function projectPair(
  state: PairState,
  projectId: string,
  bots: readonly Bot[],
  ownerReady: boolean
) {
  const { activeOrcaProfileId, projects, settings } = state
  if (
    !ownerReady ||
    !activeOrcaProfileId ||
    state.orcaProfileSwitching ||
    state.teammateViewReturnTarget ||
    !settings ||
    settings.botsEnabled === false ||
    !projectId
  ) {
    return null
  }
  const project = projects.find((entry) => entry.id === projectId)
  if (!project || project.cloudTarget || !project.displayName.trim()) {
    return null
  }
  const sameLabel = (left: string, right: string) =>
    left.trim().normalize('NFC').toLowerCase() === right.trim().normalize('NFC').toLowerCase()
  const aliases = projects.filter(
    (other) => other.id === projectId || sameLabel(other.displayName, project.displayName)
  )
  if (aliases.length !== 1) {
    return null
  }
  const setups = state.projectHostSetups.filter((entry) => entry.projectId === projectId)
  const sources = new Set(project.sourceRepoIds)
  for (const setup of setups) {
    if (
      setup.hostId !== 'local' ||
      !local(setup) ||
      setup.runtimeOwnerEnvironmentId != null ||
      setup.setupState !== 'ready'
    ) {
      return null
    }
    sources.add(setup.repoId)
  }
  for (const member of project.members ?? []) {
    if (!member.repoId || (member.sourceHostId ?? 'local') !== 'local') {
      return null
    }
    sources.add(member.repoId)
  }
  const repos = state.repos.filter((repo) => sources.has(repo.id))
  if (
    !sources.size ||
    repos.length !== sources.size ||
    new Set(repos.map((repo) => repo.id)).size !== sources.size ||
    !repos.every((repo) => local(repo) && repo.hiddenAt == null && Boolean(repo.path?.trim()))
  ) {
    return null
  }

  const here = bots.filter((bot) => bot.projectId === projectId && bot.hostId === 'local')
  const [claude, extraClaude] = here.filter((bot) => bot.agent === 'claude')
  const [codex, extraCodex] = here.filter((bot) => bot.agent === 'codex')
  // Count every candidate first, including paused or shared ones. Never guess which the owner meant.
  if (!claude || !codex || extraClaude || extraCodex) {
    return null
  }
  const members = [claude, codex]
  for (const bot of members) {
    if (
      !selectable(bot) ||
      settings.disabledTuiAgents?.includes(bot.agent) ||
      settings.nativeChatProviders?.[bot.agent] === false ||
      bots.some(
        (other) =>
          other !== bot &&
          other.hostId === 'local' &&
          (other.id === bot.id ||
            other.folderWorkspaceId === bot.folderWorkspaceId ||
            (other.projectId === projectId && sameLabel(other.name, bot.name)))
      )
    ) {
      return null
    }
  }
  const identity = JSON.stringify([
    activeOrcaProfileId,
    projectId,
    project.displayName,
    project.configUpdatedAt,
    repos.map((repo) => [repo.id, repo.path]),
    members.map((bot) => [
      bot.id,
      bot.folderWorkspaceId,
      bot.agent,
      bot.name,
      bot.permissionMode,
      bot.launchRevision,
      bot.folder,
      bot.chatAgent
    ])
  ])
  return { identity, projectId, project: project.displayName, members }
}

export function matchesReview(
  identity: string,
  latest: ReturnType<typeof projectPair>,
  selected: readonly string[],
  visible: number
): boolean {
  return latest?.identity === identity && selected.length === visible
}

export function undoPair(selected: readonly string[], pair: readonly string[]): string[] {
  return selected.filter((key) => !pair.includes(key))
}
