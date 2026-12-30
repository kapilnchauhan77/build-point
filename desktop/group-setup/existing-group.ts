import type { Bot } from '#shared/bot-types'
import type { BotGroup } from '#shared/bots/groups/bot-group'
import type { FolderWorkspace } from '#shared/folder-workspaces/folder-workspace-types'
import type { projectPair } from './project-pair'

export type ReviewedPair = NonNullable<ReturnType<typeof projectPair>>
export type ExistingGroup = { group: BotGroup; identity: string }

// Group records don't have a project id. Only the current local members' project bindings
// establish that connection. A former session, a similar name or a subset never identifies it.
export function existingGroup(
  pair: ReviewedPair,
  groups: readonly BotGroup[],
  homes: readonly FolderWorkspace[],
  bots: readonly Bot[]
): ExistingGroup | null {
  const ids = new Set(pair.members.map((bot) => bot.id))
  if (
    ids.size !== 2 ||
    pair.members.length !== 2 ||
    pair.members.some((bot) => {
      const [listed, duplicate] = bots.filter(
        (entry) => entry.hostId === 'local' && entry.id === bot.id
      )
      return (
        bot.hostId !== 'local' ||
        bot.projectId !== pair.projectId ||
        duplicate ||
        !listed ||
        listed.projectId !== pair.projectId ||
        listed.folderWorkspaceId !== bot.folderWorkspaceId ||
        listed.agent !== bot.agent
      )
    })
  ) {
    return null
  }
  const [group, another] = groups.filter(
    (entry) =>
      entry.hostId === 'local' &&
      !entry.remoteMembers?.length &&
      entry.members.length === 2 &&
      entry.members.every((member) => ids.has(member.botId))
  )
  if (
    !group ||
    another ||
    !group.id.trim() ||
    !group.name.trim() ||
    !Number.isSafeInteger(group.revision) ||
    group.revision < 1 ||
    !group.folder?.startsWith('group-') ||
    !['all', 'bot', 'mentions'].includes(group.replyMode.kind) ||
    new Set(group.members.map((member) => member.botId)).size !== 2 ||
    (group.replyMode.kind === 'bot' && !ids.has(group.replyMode.botId))
  ) {
    return null
  }
  // The opener names the original room by id. Even a thread on a second host with that id
  // makes a room-only lookup ambiguous. Don't fall back to the most recently opened thread.
  const seats = new Set(group.members.map((member) => member.sessionId))
  if (
    seats.size !== 2 ||
    group.members.some((member) => !member.sessionId.startsWith('bot-group-member-')) ||
    group.formerSessionIds?.some((id) => seats.has(id)) ||
    groups.some(
      (other) =>
        (other !== group && other.id === group.id) ||
        other.threads?.some((thread) => thread.id === group.id)
    )
  ) {
    return null
  }
  const owners = [group, ...pair.members]
  const localOwners = [...bots, ...groups].filter((entry) => entry.hostId === 'local')
  const places: [id: string, projectGroup: string, path: string][] = []
  for (const owner of owners) {
    const id = owner.folderWorkspaceId
    const [home, duplicate] = homes.filter((entry) => entry.id === id)
    if (
      !id.trim() ||
      !owner.folder ||
      /[/\\]/.test(owner.folder) ||
      !home ||
      duplicate ||
      !home.projectGroupId ||
      home.isArchived !== false ||
      home.connectionId != null ||
      (home.executionHostId ?? 'local') !== 'local' ||
      home.orcadRetained ||
      (home.projectId != null && home.projectId !== pair.projectId) ||
      !home.folderPath?.replaceAll('\\', '/').endsWith(`/${owner.folder}`) ||
      localOwners.filter((entry) => entry.folderWorkspaceId === id).length !== 1
    ) {
      return null
    }
    places.push([id, home.projectGroupId, home.folderPath])
  }
  if (
    new Set(places.map((entry) => entry[1])).size !== 1 ||
    new Set(places.map((entry) => entry[2])).size !== 3
  ) {
    return null
  }
  return {
    group,
    identity: JSON.stringify([
      pair.identity,
      group.id,
      group.revision,
      group.name,
      group.createdAt,
      group.replyMode,
      group.members.map(({ botId, sessionId }) => [botId, sessionId]),
      places
    ])
  }
}

// A refresh may arrive after a dialog closed, a window switched profile or the roster changed.
// The caller must keep checking the same intent through the normal asynchronous room opener.
export async function reopenReviewedGroup(
  expected: string,
  current: () => boolean,
  read: () => Promise<ExistingGroup | null>,
  open: (group: BotGroup) => Promise<boolean>
): Promise<boolean> {
  if (!current()) {
    return false
  }
  const fresh = await read()
  if (fresh?.identity !== expected || !current()) {
    return false
  }
  return open(fresh.group)
}
