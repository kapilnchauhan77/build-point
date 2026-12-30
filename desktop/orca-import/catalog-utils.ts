import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, parse, relative, sep } from 'node:path'
import { isBotGroupMemberSession } from '#shared/bots/groups/bot-group'
import { isPlainRecord } from '#shared/validation/plain-record'
import { isRepoOnCatalogHost } from '#shared/execution-host/execution-host'
import {
  isWorktreeHostIdentity,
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

export function owners(fields: Fields) {
  const labels = new Map<string, string>()
  const bots = new Map<string, string>()
  const sessions = new Map<string, string>()
  const excluded = new Set<string>()
  const excludedSessions = new Set<string>()
  const sharedHomes = new Set<string>()
  for (const bot of [...rows(fields.get('bots')), ...rows(fields.get('botsNewerAgents'))]) {
    const id = key(bot.id)
    const folder = key(bot.folderWorkspaceId)
    const session = key(bot.chatSessionId)
    // A teammate's Home can name the owner's physical folder. A revoked share or an
    // older homeAgent still identifies another person's conversation.
    const viewer = isPlainRecord(bot.shareViewer) ? bot.shareViewer : undefined
    if (typeof viewer?.ownerHomeSessionId === 'string') {
      excludedSessions.add(viewer.ownerHomeSessionId)
    }
    for (const share of [...rows(bot.shares), ...rows(viewer?.teammates)]) {
      if (folder && share.kind !== 'invite') {
        sharedHomes.add(folder)
      }
      for (const value of [
        share.homeSessionId,
        isPlainRecord(share.homeAgent) ? share.homeAgent.sessionId : undefined
      ]) {
        if (typeof value === 'string' && value) {
          excludedSessions.add(value)
        }
      }
    }
    if (!id || bot.sharedFrom || bot.shareViewer || (bot.hostId && bot.hostId !== 'local')) {
      if (folder) {
        excluded.add(folder)
      }
      if (session) {
        excludedSessions.add(session)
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
        key(row.executionHostId) ||
        (key(row.connectionId) ? `ssh:${key(row.connectionId)}` : 'local')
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
      (sharedHomes.has(folder) && !sessions.has(input.sessionId)) ||
      excludedSessions.has(input.sessionId)
    ) {
      return null
    }
    const host = input.executionHostId
    return (
      sessions.get(input.sessionId) ??
      labels.get(owner(host, workspace)) ??
      labels.get(owner(host, `folder:${folder}`)) ??
      labels.get(owner(host, workspace.split('::')[0]!))
    )
  }
  return { bots, sessions, identify, excluded }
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
  if (!target && allowRemoved && profiles.length === 1) {
    return profiles[0]
  }
  return target
}
