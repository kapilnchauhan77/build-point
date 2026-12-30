import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, parse, relative, sep } from 'node:path'
import { isBotGroupMemberSession } from '#shared/bots/groups/bot-group'
import { isPlainRecord } from '#shared/validation/plain-record'
import {
  canonicalExecutionHostId,
  isRepoOnCatalogHost,
  parseExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '#shared/execution-host/execution-host'
import { buildFolderHostGroupIndex } from '#shared/folder-workspaces/folder-host-group-index'
import {
  findFolderWorkspaceCandidateRepos,
  resolveFolderWorkspaceRowHost
} from '#shared/folder-workspaces/folder-workspace-execution-host'
import {
  isWorktreeHostIdentity,
  getExecutionHostIdFromWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '#shared/worktree/host-qualified-identity'
import type { HistoryKey } from './import-types'

export type Row = Record<string, unknown>
export type Fields = ReadonlyMap<string, unknown>

export function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter(isPlainRecord) : []
}

export function label(value: unknown, fallback = '', limit = 180): string {
  if (typeof value !== 'string') {
    return fallback
  }
  return (
    value
      .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .trim()
      .slice(0, limit) || fallback
  )
}

export function key(value: unknown): string {
  return typeof value === 'string' && value.length < 1024 && !/[\0\r\n]/.test(value) ? value : ''
}

export function number(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function color(value: unknown): string {
  return typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) ? value : '#64748b'
}

export function local(row: Row): boolean {
  if (row.executionHostId != null && typeof row.executionHostId !== 'string') {
    return false
  }
  if (row.connectionId != null && typeof row.connectionId !== 'string') {
    return false
  }
  return isRepoOnCatalogHost(row) && !row.orcadRetained
}

// Orca's resolver expects validated rows. Keep malformed host stamps distinct
// from missing ones, which can legitimately inherit a project's host.
function hostFields(row: Row) {
  const raw = key(row.executionHostId)
  const host = raw.isWellFormed() ? parseExecutionHostId(raw) : null
  const connectionId = key(row.connectionId).trim() || null
  const invalid =
    (row.executionHostId != null && !host) ||
    (row.connectionId != null && (!connectionId || !connectionId.isWellFormed())) ||
    (!!connectionId &&
      (host?.kind === 'local' || (host?.kind === 'ssh' && host.targetId !== connectionId)))
  return { executionHostId: host?.id, connectionId: invalid ? null : connectionId, invalid }
}

// A path existing on this computer is never evidence that a remote folder
// belongs to it. Resolve against the full snapshot before filtering any repos.
export function folderHosts(fields: Fields): Map<string, string | null> {
  const result = new Map<string, string | null>()
  const folders = rows(fields.get('folderWorkspaces'))
  if (!folders.length) {
    return result
  }
  const groups = rows(fields.get('projectGroups')).map((row) => ({
    id: key(row.id),
    parentGroupId: key(row.parentGroupId) || null,
    ...hostFields(row)
  }))
  const index = buildFolderHostGroupIndex(groups)
  const invalidGroups = new Set(groups.filter((group) => group.invalid).map((group) => group.id))
  const repos = rows(fields.get('repos')).map((row) => ({
    projectGroupId: key(row.projectGroupId) || null,
    path: key(row.path),
    ...hostFields(row)
  }))
  const suspect = (row: (typeof repos)[number]) =>
    row.invalid || row.executionHostId?.startsWith('runtime:')
  const verifyCandidates = repos.some(suspect)
  const state = { folderWorkspaces: [], projectGroups: groups, repos }
  for (const row of folders) {
    const id = key(row.id)
    const projectGroupId = key(row.projectGroupId)
    const workspace = { id, projectGroupId, folderPath: key(row.folderPath), ...hostFields(row) }
    const direct = index.byId.get(projectGroupId) ?? []
    const explicit = workspace.executionHostId || workspace.connectionId
    if (
      !id ||
      result.has(id) ||
      workspace.invalid ||
      (!explicit &&
        ((row.projectGroupId != null && !projectGroupId) ||
          (projectGroupId && direct.length !== 1) ||
          invalidGroups.has(projectGroupId)))
    ) {
      result.set(id, null)
      continue
    }
    const host = resolveFolderWorkspaceRowHost(state, workspace, direct, index.children)
    // A legacy folder can inherit a host from repositories in the group
    // tree or at the same path. A runtime repo with no SSH target cannot
    // prove local ownership even when the resolver sees no SSH candidates.
    if (
      verifyCandidates &&
      !workspace.executionHostId &&
      !direct.some((group) => group.executionHostId || group.connectionId) &&
      findFolderWorkspaceCandidateRepos({ ...state, folderWorkspaces: [workspace] }, id).some(
        suspect
      )
    ) {
      result.set(id, null)
    } else if (host.kind === 'ssh') {
      result.set(id, toSshExecutionHostId(host.targetId))
    } else if (host.kind === 'runtime') {
      result.set(id, toRuntimeExecutionHostId(host.environmentId))
    } else {
      result.set(id, host.kind === 'local' ? 'local' : null)
    }
  }
  return result
}

export function localFolder(value: unknown, blocked: string[]): string {
  const path = key(value)
  if (!isAbsolute(path) || path.startsWith('\\\\') || path.startsWith('//')) {
    return ''
  }
  try {
    const resolved = realpathSync(path)
    if (resolved === parse(resolved).root) {
      return ''
    }
    for (const base of blocked) {
      const rel = relative(base, resolved)
      if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
        return ''
      }
    }
    if (statSync(resolved).isDirectory()) {
      return resolved
    }
  } catch {
    // Removed projects still have searchable history.
  }
  return ''
}

export function bareWorktree(id: string): string {
  const raw = id.replace(/^worktree:/, '')
  const workspace = isWorktreeHostIdentity(raw) ? getWorktreeIdFromHostIdentity(raw) : raw
  return workspace.replace(/^worktree:/, '')
}

function owner(host: string, workspace: string): string {
  return JSON.stringify([host, workspace])
}

// Orca can keep share records on the bot, in botShares, or both during a
// migration. Treat every form as evidence for exclusion only. Parsing into a
// current share schema here would discard revoked and future-format records.
function shareRestrictions(fields: Fields, records: Row[]) {
  const sessions = new Set<string>()
  const folders = new Set<string>()
  const byBot = new Map<string, Set<string>>()
  let uncertain = false

  function deny(value: unknown) {
    if (typeof value === 'string' && value) {
      sessions.add(value)
    }
  }

  function inspect(raw: unknown, homes: ReadonlySet<string> | undefined) {
    const entries = Array.isArray(raw) ? raw : [raw]
    if (!Array.isArray(raw)) {
      uncertain = true
    }
    for (const item of entries) {
      if (isPlainRecord(item)) {
        deny(item.homeSessionId)
        deny(isPlainRecord(item.homeAgent) ? item.homeAgent.sessionId : undefined)
        if (item.kind === 'invite' && !item.homeSessionId && !item.homeAgent) {
          continue
        }
      }
      if (!homes?.size || !isPlainRecord(item)) {
        uncertain = true
      }
      for (const home of homes ?? []) {
        folders.add(home)
      }
    }
  }

  for (const bot of records) {
    const id = key(bot.id)
    const folder = key(bot.folderWorkspaceId)
    if (id && folder) {
      const homes = byBot.get(id) ?? new Set<string>()
      homes.add(folder)
      byBot.set(id, homes)
    }
  }
  for (const bot of records) {
    const homes = byBot.get(key(bot.id))
    if (bot.shares !== undefined) {
      inspect(bot.shares, homes)
    }
    const viewer = bot.shareViewer
    if (isPlainRecord(viewer)) {
      deny(viewer.ownerHomeSessionId)
      if (viewer.teammates !== undefined) {
        inspect(viewer.teammates, homes)
      }
    }
  }
  const store = fields.get('botShares')
  if (store !== undefined) {
    if (!isPlainRecord(store)) {
      uncertain = true
    } else {
      for (const [id, entry] of Object.entries(store)) {
        const homes = byBot.get(id)
        if (!isPlainRecord(entry) || !Array.isArray(entry.shares)) {
          uncertain = true
          inspect(entry, homes)
        }
        if (isPlainRecord(entry) && entry.shares !== undefined) {
          inspect(entry.shares, homes)
        }
      }
    }
  }
  return { sessions, folders, uncertain }
}

export function owners(fields: Fields) {
  const labels = new Map<string, string>()
  const bots = new Map<string, string>()
  const sessions = new Map<string, string>()
  const excluded = new Set<string>()
  const records = [...rows(fields.get('bots')), ...rows(fields.get('botsNewerAgents'))]
  const restrictions = shareRestrictions(fields, records)
  const folders = folderHosts(fields)
  for (const bot of records) {
    const id = key(bot.id)
    const folder = key(bot.folderWorkspaceId)
    const session = key(bot.chatSessionId)
    if (
      !id ||
      bot.sharedFrom ||
      bot.shareViewer ||
      (bot.hostId && bot.hostId !== 'local') ||
      (folder && folders.has(folder) && folders.get(folder) !== 'local')
    ) {
      if (folder) {
        excluded.add(folder)
      }
      if (session) {
        restrictions.sessions.add(session)
      }
      continue
    }
    const name = label(bot.name, 'Bot')
    bots.set(id, name)
    // Only importRooms can claim a group seat, never a bot's Home record.
    if (session && !isBotGroupMemberSession(session)) {
      sessions.set(session, name)
    }
    if (folder) {
      labels.set(owner('local', `folder:${folder}`), name)
    }
  }
  for (const domain of ['repos', 'folderWorkspaces']) {
    for (const row of rows(fields.get(domain))) {
      const id = key(row.id)
      if (!id) {
        continue
      }
      const host =
        domain === 'folderWorkspaces'
          ? folders.get(id)
          : key(row.executionHostId) ||
            (key(row.connectionId) ? `ssh:${key(row.connectionId)}` : 'local')
      if (!host) {
        continue
      }
      const workspace = domain === 'repos' ? id : `folder:${id}`
      if (!labels.has(owner(host, workspace))) {
        labels.set(owner(host, workspace), label(row.displayName ?? row.name, 'Project'))
      }
    }
  }
  function identify(input: HistoryKey): string | null | undefined {
    const workspace = bareWorktree(input.workspaceId)
    const folder = workspace.replace(/^folder:/, '')
    // Exclude the entire reserved namespace, including damaged or wrapped person keys,
    // before the caller's single-profile fallback for removed projects.
    if (
      /(?:^|[|:])person:/.test(input.workspaceId) ||
      excluded.has(folder) ||
      restrictions.sessions.has(input.sessionId) ||
      (!sessions.has(input.sessionId) &&
        (restrictions.folders.has(folder) ||
          (restrictions.uncertain &&
            (workspace.startsWith('folder:') || labels.has(owner('local', `folder:${folder}`))))))
    ) {
      return null
    }
    let host = input.executionHostId
    if (folders.has(folder)) {
      const expected = folders.get(folder)
      const raw = input.workspaceId.replace(/^worktree:/, '')
      if (!expected || !raw.isWellFormed() || !host.isWellFormed()) {
        return null
      }
      host = canonicalExecutionHostId(host) ?? ''
      if (
        isWorktreeHostIdentity(raw) &&
        canonicalExecutionHostId(getExecutionHostIdFromWorktreeHostIdentity(raw)) !== host
      ) {
        return null
      }
      if (expected !== host) {
        return sessions.has(input.sessionId) ? null : undefined
      }
    }
    return (
      sessions.get(input.sessionId) ??
      labels.get(owner(host, workspace)) ??
      labels.get(owner(host, `folder:${folder}`)) ??
      labels.get(owner(host, workspace.split('::')[0]!))
    )
  }
  return {
    bots,
    folders,
    sessions,
    identify,
    excluded,
    denied: restrictions.sessions,
    uncertain: restrictions.uncertain
  }
}

export function findOwner<T extends { owner: ReturnType<typeof owners> }>(
  profiles: readonly T[],
  key: HistoryKey,
  allowRemoved = false
): T | undefined {
  let target: T | undefined
  for (const profile of profiles) {
    const match = profile.owner.identify(key)
    if (match === null) {
      return
    }
    if (match === undefined) {
      continue
    }
    if (target) {
      return
    }
    target = profile
  }
  // A rejected or ambiguous seat must not inherit a matching folder or a removed project.
  if (isBotGroupMemberSession(key.sessionId)) {
    return target?.owner.sessions.has(key.sessionId) ? target : undefined
  }
  // A known folder on a different host was never a removed local workspace.
  if (
    !target &&
    allowRemoved &&
    profiles.length === 1 &&
    !profiles[0]!.owner.uncertain &&
    !profiles[0]!.owner.folders.has(bareWorktree(key.workspaceId).replace(/^folder:/, ''))
  ) {
    return profiles[0]
  }
  return target
}
