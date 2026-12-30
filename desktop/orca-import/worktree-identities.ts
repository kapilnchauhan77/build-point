import { isAbsolute } from 'node:path'
import { isPlainRecord } from '#shared/validation/plain-record'
import { splitWorktreeId } from '#shared/worktree/id'
import { canonicalWorktreeIdentity } from '#shared/worktree/identity'
import {
  getWorktreeIdFromHostIdentity,
  isWorktreeHostIdentity
} from '#shared/worktree/host-qualified-identity'
import { key, local, type Fields, type Row } from './catalog-utils'

export function privateLocal(row: Row) {
  return (
    local(row) &&
    row.connectionId == null &&
    (row.executionHostId == null || row.executionHostId === 'local') &&
    (row.hostId == null || row.hostId === 'local') &&
    row.wslDistro == null &&
    row.sharedFrom == null &&
    row.shareViewer == null &&
    row.shares == null &&
    row.botOwner == null
  )
}

function validLocator(workspace: string): boolean {
  if (workspace.startsWith('folder:')) {
    return !!key(workspace.slice('folder:'.length))
  }
  const parsed = splitWorktreeId(workspace)
  if (!parsed || !key(parsed.repoId)) {
    return false
  }
  const path = key(parsed.worktreePath)
  return isAbsolute(path) && !path.startsWith('\\\\') && !path.startsWith('//')
}

function matchesIdentity(worktreeId: string, identity: string, row: Row): boolean {
  const instanceId = key(row.instanceId)
  if (!validLocator(worktreeId) || !instanceId || row.hostId !== 'local' || !privateLocal(row)) {
    return false
  }
  try {
    return (
      identity === canonicalWorktreeIdentity({ worktreeId, instanceId, executionHostId: 'local' })
    )
  } catch {
    // An unpaired surrogate in a damaged instance id is not a valid identity.
    return false
  }
}

export function worktreeMetadata(fields: Fields) {
  const entries = new Map<string, Row>()
  const excluded = new Set<string>()
  let complete = true
  function domain(name: string): Row {
    const value = fields.get(name)
    if (isPlainRecord(value)) {
      return value
    }
    if (value !== undefined) {
      complete = false
    }
    return {}
  }
  const legacy = domain('worktreeMeta')
  const canonical = domain('worktreeMetaByIdentity')
  const aliases = domain('worktreeIdentityAliases')
  const references = new Map<string, number>()
  for (const targets of Object.values(aliases)) {
    if (Array.isArray(targets)) {
      for (const id of targets) {
        if (typeof id === 'string') {
          references.set(id, (references.get(id) ?? 0) + 1)
        }
      }
    }
  }

  function locator(workspace: string, row: unknown) {
    if (!isPlainRecord(row) || !privateLocal(row)) {
      excluded.add(workspace)
    } else {
      entries.set(workspace, row)
    }
  }
  for (const [workspace, row] of Object.entries(legacy)) {
    if (isWorktreeHostIdentity(workspace) && !workspace.startsWith('local|')) {
      excluded.add(getWorktreeIdFromHostIdentity(workspace))
    } else {
      locator(workspace.replace(/^local\|/, ''), row)
    }
  }
  for (const [id, row] of Object.entries(canonical)) {
    if (id.startsWith('local|')) {
      locator(getWorktreeIdFromHostIdentity(id), row)
    } else if (isWorktreeHostIdentity(id)) {
      excluded.add(getWorktreeIdFromHostIdentity(id))
    } else if (!id.startsWith('wt2:') && (!isPlainRecord(row) || !privateLocal(row))) {
      excluded.add(id)
    } else if (
      id.startsWith('wt2:local:') &&
      !references.has(id) &&
      (!isPlainRecord(row) || !privateLocal(row))
    ) {
      // An orphaned private restriction cannot be attributed to a safe checkout.
      complete = false
    }
  }

  for (const [alias, targets] of Object.entries(aliases)) {
    const workspace = getWorktreeIdFromHostIdentity(alias)
    if (!alias.startsWith('local|')) {
      // A terminal preview names a bare locator. A host twin makes it ambiguous.
      excluded.add(workspace)
      continue
    }
    const identity = Array.isArray(targets) && targets.length === 1 ? key(targets[0]) : ''
    // Orca omits a matching canonical row when its locator has both identity fields.
    const row = Object.hasOwn(canonical, identity) ? canonical[identity] : legacy[workspace]
    const prior = entries.get(workspace)
    if (
      !identity ||
      references.get(identity) !== 1 ||
      !isPlainRecord(row) ||
      !matchesIdentity(workspace, identity, row) ||
      (prior?.instanceId != null && prior.instanceId !== row.instanceId)
    ) {
      entries.delete(workspace)
      excluded.add(workspace)
      continue
    }
    entries.set(workspace, row)
  }
  return { entries, excluded, complete }
}
