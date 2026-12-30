import { basename, isAbsolute, resolve } from 'node:path'
import {
  foldDarwinPrivateTmp,
  isWindowsAbsolutePathLike
} from '#shared/file-access/cross-platform-path'
import { isPlainRecord } from '#shared/validation/plain-record'
import {
  mergeRetiredNameRegistries,
  type RetiredNameRegistry
} from '#shared/worktree/naming/retired-name-registry'
import type { PersistedState } from '#shared/orca-profiles/persisted-state-types'
import { normalizeRetiredNameRegistryMap } from '../persistence/loading-store/project-catalog/retired-name-registry-normalization'
import { key, type Fields, type Row } from './catalog-utils'
import { privateLocal } from './worktree-identities'

// Match .327's local retirement probe without loading its runtime or probing a shell.
function retirementKey(path: string, base: string, nested: unknown) {
  if (
    !isAbsolute(path) ||
    !base ||
    /^[\\/]{2}/.test(path) ||
    /^[\\/]{2}/.test(base) ||
    (process.platform !== 'win32' && isWindowsAbsolutePathLike(base)) ||
    typeof nested !== 'boolean'
  ) {
    return
  }
  const leaf = nested ? basename(path).replace(/\.git$/, '') : ''
  const probe = resolve(path, base, leaf, 'orca-retirement-probe')
  return process.platform === 'win32'
    ? `local:windows:${probe.toLowerCase()}`
    : `local:posix:${foldDarwinPrivateTmp(probe, process.platform)}`
}

export function restoreRetirements(
  state: PersistedState,
  fields: Fields,
  repos: Row[],
  repoIds: ReadonlyMap<string, string>
) {
  const byRepo = fields.get('retiredWorktreeNamesByRepo')
  const bySpace = fields.get('retiredWorktreeNamesByNamespace')
  if (!isPlainRecord(byRepo) && !isPlainRecord(bySpace)) {
    return
  }
  const source = new Map<string, Row | null>()
  for (const row of repos) {
    const id = key(row.id)
    source.set(id, source.has(id) ? null : row)
  }
  const targets = new Map(state.repos.map((repo) => [repo.id, repo]))
  const settings = fields.get('settings')
  const names = new Map<string, RetiredNameRegistry>()
  const spaces = new Map<string, RetiredNameRegistry>()
  // In a flat layout every checkout may refer to the same registry.
  const shared = new Map<string, RetiredNameRegistry | undefined>()
  function add(map: Map<string, RetiredNameRegistry>, id: string, value: RetiredNameRegistry) {
    const previous = map.get(id)
    // Reinsert to keep the destination namespace eviction order current.
    map.delete(id)
    map.set(
      id,
      previous && previous !== value ? mergeRetiredNameRegistries(previous, value) : value
    )
  }
  function read(input: unknown, id: string) {
    if (!isPlainRecord(input) || !Object.hasOwn(input, id)) {
      return
    }
    return normalizeRetiredNameRegistryMap({ saved: input[id] }).saved
  }
  for (const [old, id] of repoIds) {
    const row = source.get(old)
    const repo = targets.get(id)
    if (
      !row ||
      !privateLocal(row) ||
      (row.kind !== undefined && row.kind !== 'git') ||
      row.runtimeOwnerEnvironmentId != null ||
      (row.sourceHostId != null && row.sourceHostId !== 'local') ||
      repo?.kind !== 'git'
    ) {
      continue
    }
    const direct = read(byRepo, old)
    if (direct) {
      add(names, id, direct)
    }
    if (!isPlainRecord(settings) || !isPlainRecord(bySpace)) {
      continue
    }
    const override = key(row.worktreeBasePath)
    if (row.worktreeBasePath != null && row.worktreeBasePath !== override) {
      continue
    }
    const base = override.trim() || key(settings.workspaceDir)
    const oldKey = retirementKey(key(row.path), base, settings.nestWorkspaces)
    if (!oldKey) {
      continue
    }
    if (!shared.has(oldKey)) {
      shared.set(oldKey, read(bySpace, oldKey))
    }
    const inherited = shared.get(oldKey)
    if (inherited) {
      add(names, id, inherited)
    }
  }
  for (const [id, value] of names) {
    const repo = targets.get(id)
    if (repo && state.settings) {
      const { workspaceDir, nestWorkspaces } = state.settings
      const space = retirementKey(repo.path, workspaceDir, nestWorkspaces)
      if (space) {
        add(spaces, space, value)
      }
    }
  }
  state.retiredWorktreeNamesByRepo = Object.fromEntries(names)
  // Keep only new local keys, under Orca's MAX_RETIREMENT_NAMESPACES limit.
  state.retiredWorktreeNamesByNamespace = Object.fromEntries([...spaces].slice(-256))
}
