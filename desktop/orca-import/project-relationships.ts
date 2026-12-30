import { randomUUID } from 'node:crypto'
import { basename, isAbsolute, relative, sep } from 'node:path'
import type { PersistedState } from '#shared/orca-profiles/persisted-state-types'
import type { ProjectMember } from '#shared/project/project-config-types'
import type { Project, ProjectHostSetup } from '#shared/project/project-types'
import type { Repo } from '#shared/repository/repo-types'
import { buildStandaloneProjectRecord } from '../persistence/tracking-repos/project-record-mutations'
import {
  color,
  key,
  label,
  localFolder,
  number,
  rows,
  type Fields,
  type Row
} from './catalog-utils'
import { privateLocal } from './worktree-identities'

// Never let array order decide ownership of a duplicated identifier or root.
function unique<T>(items: T[], identify: (item: T) => string) {
  const index = new Map<string, T | null>()
  for (const item of items) {
    const id = identify(item)
    if (id) {
      index.set(id, index.has(id) ? null : item)
    }
  }
  return index
}

function owned(row: Row) {
  return (
    privateLocal(row) &&
    row.runtimeOwnerEnvironmentId == null &&
    (row.sourceHostId == null || row.sourceHostId === 'local')
  )
}

type Member = { source: Row; root: string; data: ProjectMember }

function readMember(row: Row, repos: Map<string, Repo>, blocked: string[]): Member | undefined {
  if (!key(row.id) || !owned(row) || (row.kind !== 'git' && row.kind !== 'folder')) {
    return
  }
  const repo = repos.get(key(row.repoId))
  // A rejected repo link must never turn into a new filesystem root.
  if (row.repoId != null && (!repo || repo.kind !== row.kind)) {
    return
  }
  if (!repo && row.sourceHostId !== 'local') {
    return
  }
  const root = repo && row.sourcePath == null ? repo.path : localFolder(row.sourcePath, blocked)
  if (!root || (repo && root !== repo.path)) {
    return
  }
  if (
    !repo &&
    blocked.some((base) => {
      const rel = relative(root, base)
      return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
    })
  ) {
    return
  }
  const displayName = label(row.displayName, basename(root))
  if (/[\\/:*?"<>|]/.test(displayName) || /^\.{1,2}$/.test(displayName)) {
    return
  }
  return {
    source: row,
    root,
    data: {
      id: randomUUID(),
      displayName,
      kind: row.kind,
      ...(repo ? { repoId: repo.id } : { sourcePath: root, sourceHostId: 'local' })
    }
  }
}

function sourceRepo(project: Row) {
  const ids = project.sourceRepoIds
  return project.isStandalone !== true && Array.isArray(ids) && ids.length === 1 ? key(ids[0]) : ''
}

function ready(setup: Row, root: string, kind: unknown, blocked: string[]) {
  return (
    owned(setup) &&
    setup.hostId === 'local' &&
    setup.setupState === 'ready' &&
    (setup.kind == null || setup.kind === kind) &&
    localFolder(setup.path, blocked) === root
  )
}

export function restoreProjectRelationships(
  state: PersistedState,
  fields: Fields,
  repoIds: Map<string, string>,
  blocked: string[],
  paths: Set<string>,
  omit: (row: Row) => void
) {
  const projects = rows(fields.get('projects'))
  const setups = rows(fields.get('projectHostSetups'))
  const localSetups = setups.filter((row) => row.hostId === 'local')
  const slot = (row: Row) => JSON.stringify([key(row.projectId), key(row.memberId)])
  const slots = unique(localSetups, slot)
  const byId = unique(projects, (row) => key(row.id))
  const setupIds = unique(setups, (row) => key(row.id))
  const setupRepos = unique(setups, (row) => key(row.repoId))
  const owners = new Map<string, Row | null>()
  for (const row of projects) {
    if (row.isStandalone !== true && Array.isArray(row.sourceRepoIds)) {
      for (const id of row.sourceRepoIds) {
        const old = key(id)
        owners.set(old, owners.has(old) ? null : row)
      }
    }
  }
  const projected = new Map(state.projects.map((project) => [project.id, project]))
  const projectedSetups = new Map(state.projectHostSetups.map((setup) => [setup.repoId, setup]))
  const result = new Map<
    string,
    { project: Project; anchor?: Repo; members: Map<string, Member> }
  >()
  const mappedSetups = new Map<string, ProjectHostSetup>()
  const fresh = new Map(state.repos.map((repo) => [repo.id, repo]))
  const sources = unique(rows(fields.get('repos')), (row) => key(row.id))
  const roots = unique([...repoIds], ([, next]) => next)
  const repos = new Map<string, Repo>()
  for (const [old, next] of repoIds) {
    const repo = fresh.get(next)
    const source = sources.get(old)
    if (source && owned(source) && repo && roots.get(next)) {
      repos.set(old, repo)
    }
  }

  // Repo identity can change after dropping remotes. Match the single source
  // repo to its new projection, never by URL, title or old project id alone.
  function anchorFor(row: Row) {
    const old = sourceRepo(row)
    const repo = repos.get(old)
    const setup = repo && projectedSetups.get(repo.id)
    const project = setup && projected.get(setup.projectId)
    if (!repo || !setup || !project || owners.get(old) !== row) {
      return
    }
    const source = setupRepos.get(old)
    const localSlot = slots.get(slot({ projectId: row.id }))
    if (localSlot !== source) {
      return
    }
    if (source === undefined && !setupIds.has(old) && row.id === `repo:${old}`) {
      return { project, repo }
    }
    if (
      !source ||
      source.id !== old ||
      setupIds.get(old) !== source ||
      source.memberId != null ||
      source.projectId !== row.id ||
      !ready(source, repo.path, repo.kind, blocked)
    ) {
      return
    }
    mappedSetups.set(old, setup)
    return { project, repo }
  }

  const now = Date.now()
  for (const row of projects) {
    const id = key(row.id)
    const valid = owned(row) && byId.get(id) === row
    const anchor = valid && row.isStandalone !== true ? anchorFor(row) : undefined
    if (!valid || (!anchor && row.isStandalone !== true)) {
      if (row.isStandalone === true || row.shortCode || rows(row.members).length) {
        omit(row)
      }
      continue
    }
    const raw = rows(row.members)
    const memberIds = unique(raw, (member) => key(member.id))
    const candidates = raw.flatMap((member) => {
      const candidate =
        memberIds.get(key(member.id)) === member && readMember(member, repos, blocked)
      if (candidate) {
        return [candidate]
      }
      omit(member)
      return []
    })
    const memberRoots = unique(candidates, (member) => member.root)
    const members = new Map<string, Member>()
    for (const member of candidates) {
      if (!memberRoots.get(member.root)) {
        omit(member.source)
        continue
      }
      members.set(key(member.source.id), member)
      paths.add(member.root)
    }
    const attached = [...members.values()].map((member) => member.data)
    const code = key(row.shortCode)
    const shortCode = /^[A-Za-z][A-Za-z0-9]{0,11}$/.test(code) ? code.toUpperCase() : undefined
    const project =
      anchor?.project ??
      buildStandaloneProjectRecord(
        state.projects,
        {
          displayName: label(row.displayName, 'Imported project'),
          badgeColor: color(row.badgeColor),
          members: attached,
          shortCode
        },
        Math.min(now, Math.max(0, number(row.createdAt, now)))
      )
    if (!anchor) {
      state.projects.push(project)
    } else {
      if (shortCode) {
        project.shortCode = shortCode
      }
      if (attached.length) {
        project.members = attached
      }
    }
    project.updatedAt = Math.max(project.updatedAt, Math.min(now, number(row.updatedAt)))
    if (shortCode || attached.length) {
      project.configUpdatedAt = project.updatedAt
    }
    result.set(id, { project, anchor: anchor?.repo, members })
  }

  // Independent ready setups can only reuse a root already approved through
  // this project's exact member. Never recover commands or a setup-only path.
  for (const row of localSetups) {
    if (row.repoId !== '' || setupIds.get(key(row.id)) !== row || slots.get(slot(row)) !== row) {
      continue
    }
    const link = result.get(key(row.projectId))
    if (!link) {
      continue
    }
    const member =
      row.memberId == null && !link.anchor && link.members.size === 1
        ? [...link.members.values()][0]
        : link.members.get(key(row.memberId))
    if (!member || !ready(row, member.root, member.data.kind, blocked)) {
      continue
    }
    const setup: ProjectHostSetup = {
      id: randomUUID(),
      projectId: link.project.id,
      hostId: 'local',
      repoId: '',
      ...(row.memberId != null ? { memberId: member.data.id } : {}),
      path: member.root,
      displayName: label(row.displayName, member.data.displayName),
      kind: member.data.kind,
      setupState: 'ready',
      setupMethod: 'imported-existing-folder',
      createdAt: now,
      updatedAt: now
    }
    state.projectHostSetups.push(setup)
    mappedSetups.set(key(row.id), setup)
  }

  return {
    folderProject(row: Row) {
      return owned(row) ? result.get(key(row.projectId))?.project.id : undefined
    },
    worktreeProject(entry: Row, old: string) {
      const link = result.get(key(entry.projectId))
      const repo = repos.get(old)
      if (!owned(entry) || !link || !repo || (entry.repoId != null && entry.repoId !== old)) {
        return {}
      }
      if (link.anchor ? link.anchor !== repo : !link.project.sourceRepoIds.includes(repo.id)) {
        return {}
      }
      const projectId = link.project.id
      if (entry.projectHostSetupId == null) {
        return { projectId }
      }
      const setup = mappedSetups.get(key(entry.projectHostSetupId))
      return setup?.projectId === projectId && setup.path === repo.path
        ? { projectId, projectHostSetupId: setup.id }
        : {}
    }
  }
}
