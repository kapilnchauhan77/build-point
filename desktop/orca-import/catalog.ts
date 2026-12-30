import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { projectCompatibilityFromRepos } from '#shared/project/catalog/project-compatibility-merge'
import type { PersistedState } from '#shared/orca-profiles/persisted-state-types'
import type { ImportReport } from '#shared/build-point/orca-archive'
import { restoreRetirements } from './retired-workspaces'
import { restoreProjectRelationships } from './project-relationships'
import {
  color,
  folderHosts,
  key,
  label,
  local,
  localFolder,
  number,
  rows,
  type Fields,
  type Row
} from './catalog-utils'
import { worktreeMetadata } from './worktree-identities'

function workspaceInfo(row: Row) {
  return {
    isPinned: row.isPinned === true,
    isArchived: row.isArchived === true,
    isUnread: row.isUnread === true,
    lastActivityAt: number(row.lastActivityAt),
    sortOrder: number(row.sortOrder),
    comment: typeof row.comment === 'string' ? row.comment.slice(0, 32768) : ''
  }
}

// Rebuild the catalog with new IDs. Project scripts, trust, remote targets and runnable jobs never cross.
export function assignCatalog(
  state: PersistedState,
  fields: Fields,
  report: ImportReport,
  blocked: string[]
): void {
  const groups = new Map<string, string>()
  const repoIds = new Map<string, string>()
  const rootIds = new Map<string, string>()
  const paths = new Set<string>()
  const now = Date.now()
  function path(value: unknown): string {
    const checked = localFolder(value, blocked)
    if (checked) {
      paths.add(checked)
    }
    return checked
  }
  function omit(row: Row): void {
    report.otherProjects++
    if (report.unavailable.length < 100) {
      report.unavailable.push(label(row.displayName ?? row.name, 'Unavailable project'))
    }
  }
  function addGroup(row: Row): string {
    const id = randomUUID()
    groups.set(key(row.id), id)
    state.projectGroups.push({
      id,
      name: label(row.name, 'Imported folders'),
      parentPath: null,
      parentGroupId: null,
      createdFrom: 'migration',
      tabOrder: number(row.tabOrder),
      isCollapsed: row.isCollapsed === true,
      color: row.color ? color(row.color) : null,
      createdAt: number(row.createdAt, now),
      updatedAt: number(row.updatedAt, now)
    })
    return id
  }
  const groupRows = rows(fields.get('projectGroups'))
  const folders = rows(fields.get('folderWorkspaces'))
  const hosts = folderHosts(fields)
  const botFolders = new Set(
    [...rows(fields.get('bots')), ...rows(fields.get('botsNewerAgents'))]
      .map((bot) => key(bot.folderWorkspaceId))
      .filter(Boolean)
  )
  const regular = folders.filter((row) => !botFolders.has(key(row.id)) && !row.botOwner)
  const repos = rows(fields.get('repos'))
  const usedGroups = new Set([...regular, ...repos].map((row) => key(row.projectGroupId)))
  const byId = new Map(groupRows.map((row) => [key(row.id), row]))
  for (const id of usedGroups) {
    if (id) {
      usedGroups.add(key(byId.get(id)?.parentGroupId))
    }
  }
  for (const row of groupRows) {
    const group = key(row.id)
    if (group && !groups.has(group) && usedGroups.has(group) && local(row)) {
      addGroup(row)
    }
  }
  const mappedGroups = new Map(state.projectGroups.map((group) => [group.id, group]))
  for (const [source, target] of groups) {
    const parent = groups.get(key(byId.get(source)?.parentGroupId))
    if (!parent) {
      continue
    }
    let current: string | null = parent
    while (current && current !== target) {
      current = mappedGroups.get(current)?.parentGroupId ?? null
    }
    if (!current) {
      mappedGroups.get(target)!.parentGroupId = parent
    }
  }
  for (const row of repos) {
    const old = key(row.id)
    const root = old && local(row) ? path(row.path) : ''
    if (!root || repoIds.has(old)) {
      omit(row)
      continue
    }
    const existing = rootIds.get(root)
    if (existing) {
      repoIds.set(old, existing)
      continue
    }
    const id = randomUUID()
    rootIds.set(root, id)
    repoIds.set(old, id)
    const folder = row.kind === 'folder'
    state.repos.push({
      id,
      path: root,
      displayName: label(row.displayName, basename(root)),
      kind: folder ? 'folder' : 'git',
      addedAt: number(row.addedAt, now),
      badgeColor: color(row.badgeColor),
      ...(folder ? { keepFolderKind: true } : {}),
      projectGroupId: groups.get(key(row.projectGroupId)) ?? null,
      projectGroupOrder: number(row.projectGroupOrder, state.repos.length)
    })
  }
  restoreRetirements(state, fields, repos, repoIds)
  const projection = projectCompatibilityFromRepos(state.repos)
  state.projects = [...projection.projects]
  state.projectHostSetups = [...projection.projectHostSetups]
  const links = restoreProjectRelationships(state, fields, repoIds, blocked, paths, omit)
  for (const row of regular) {
    const root = hosts.get(key(row.id)) === 'local' && local(row) ? path(row.folderPath) : ''
    if (!root) {
      omit(row)
      continue
    }
    const oldGroup = key(row.projectGroupId)
    const groupId = groups.get(oldGroup) ?? addGroup({ id: oldGroup })
    state.folderWorkspaces.push({
      id: randomUUID(),
      projectGroupId: groupId,
      projectId: links.folderProject(row),
      name: label(row.name, basename(root)),
      folderPath: root,
      linkedTask: null,
      createdAt: number(row.createdAt, now),
      updatedAt: number(row.updatedAt, now),
      ...workspaceInfo(row)
    })
  }
  const metadata = worktreeMetadata(fields)
  for (const [worktree, entry] of metadata.entries) {
    const old = worktree.split('::')[0]!
    const next = repoIds.get(old)
    if (!next) {
      continue
    }
    state.worktreeMeta[next + worktree.slice(old.length)] = {
      ...workspaceInfo(entry),
      ...(!metadata.excluded.has(worktree) ? links.worktreeProject(entry, old) : {}),
      displayName: label(entry.displayName),
      displayNameIsPinned: entry.displayNameIsPinned === true,
      linkedIssue: null,
      linkedPR: null,
      linkedLinearIssue: null
    }
  }
  report.projects = state.projects.length
  report.folders = state.folderWorkspaces.length
  report.paths = [...paths]
}
