import { isAbsolute } from 'node:path'
import { isWslUncPath } from '#shared/file-access/wsl-paths'
import { isPlainRecord } from '#shared/validation/plain-record'
import { sleepingAgentSessionRecordSchema } from '#shared/workspace-session/workspace-session-sleeping-agents'
import { findOwner, folderHosts, key, rows, type owners, type Fields } from './catalog-utils'
import { privateLocal, worktreeMetadata } from './worktree-identities'
import type { createArchive } from './archive-store'
import type { KnownImport, Receipt } from './import-contract'
import type { HistoryLine } from './import-types'

type Preview = {
  source: string
  workspaceId: string
  provider: string
  updatedAt: number
  lines: HistoryLine[]
}

// IDs are transient exclusion keys only. Even a collision across providers or accounts is
// reason to omit a preview. Never fill gaps from a transcript path or a launch recipe.
export type TerminalPreviews = Map<string, Preview | null>

function privateRoots(fields: Fields, imported: ReadonlySet<string>) {
  const folders = new Set(
    [...rows(fields.get('bots')), ...rows(fields.get('botsNewerAgents'))].map((bot) =>
      key(bot.folderWorkspaceId)
    )
  )
  const roots = new Map<string, string>()
  const hosts = folderHosts(fields)
  for (const domain of ['repos', 'folderWorkspaces']) {
    const repo = domain === 'repos'
    const candidates = rows(fields.get(domain))
    const ids = new Set<string>()
    const repeated = new Set<string>()
    for (const row of candidates) {
      const id = key(row.id)
      if (ids.has(id)) {
        repeated.add(id)
      }
      ids.add(id)
    }
    for (const row of candidates) {
      const id = key(row.id)
      const path = key(repo ? row.path : row.folderPath)
      if (
        !id ||
        repeated.has(id) ||
        !isAbsolute(path) ||
        path.startsWith('\\\\') ||
        path.startsWith('//')
      ) {
        continue
      }
      const workspace = repo ? `${id}::${path}` : `folder:${id}`
      const approved =
        !roots.has(workspace) &&
        (repo || (!folders.has(id) && hosts.get(id) === 'local')) &&
        privateLocal(row) &&
        imported.has(path)
      roots.set(workspace, approved ? path : '')
    }
  }
  const { complete, excluded } = worktreeMetadata(fields)
  if (!complete) {
    roots.clear()
  }
  for (const workspace of excluded) {
    roots.delete(workspace)
  }
  return roots
}

export function collectTerminalPreviews(
  previews: TerminalPreviews,
  fields: Fields,
  source: string,
  imported: readonly string[]
) {
  const session = fields.get('workspaceSession')
  if (
    !isPlainRecord(session) ||
    !privateLocal(session) ||
    !isPlainRecord(session.sleepingAgentSessionsByPaneKey)
  ) {
    return
  }
  const roots = privateRoots(fields, new Set(imported))
  for (const [pane, raw] of Object.entries(session.sleepingAgentSessionsByPaneKey)) {
    if (!isPlainRecord(raw) || !isPlainRecord(raw.providerSession)) {
      continue
    }
    const id = key(raw.providerSession.id).trim().toLowerCase()
    if (!id) {
      continue
    }
    const duplicate = previews.has(id)
    previews.set(id, null)
    if (duplicate || !privateLocal(raw) || !privateLocal(raw.providerSession)) {
      continue
    }
    // Validate the saved record without processing executable arguments or environment values.
    const record = sleepingAgentSessionRecordSchema.safeParse({
      ...raw,
      launchConfig: undefined
    }).data
    if (
      !record ||
      record.paneKey !== pane ||
      record.providerSession.id !== raw.providerSession.id
    ) {
      continue
    }
    const root = roots.get(record.worktreeId)
    const { cwd, transcriptPath } = record.providerSession
    if (
      !root ||
      (cwd && cwd !== root) ||
      (transcriptPath &&
        (isWslUncPath(transcriptPath) ||
          (process.platform === 'win32' && transcriptPath.startsWith('/'))))
    ) {
      continue
    }
    const lines: HistoryLine[] = []
    if (record.prompt.trim()) {
      lines.push({ role: 'user', text: record.prompt, author: 'Saved prompt' })
    }
    if (record.lastAssistantMessage?.trim()) {
      lines.push({
        role: 'assistant',
        text: record.lastAssistantMessage,
        author: 'Last saved reply'
      })
    }
    if (lines.length) {
      previews.set(id, {
        source,
        workspaceId: record.worktreeId,
        provider: record.agent,
        updatedAt: record.updatedAt,
        lines
      })
    }
  }
}

type Destination = {
  owner: ReturnType<typeof owners>
  item: Receipt | KnownImport
  archive?: Pick<ReturnType<typeof createArchive>, 'start' | 'warn' | 'append'>
}

export function writeTerminalPreviews(previews: TerminalPreviews, profiles: Destination[]) {
  for (const preview of previews.values()) {
    if (!preview) {
      continue
    }
    // No native id, so require an actual workspace match in exactly the source profile.
    const key = {
      sessionId: '',
      workspaceId: preview.workspaceId,
      executionHostId: 'local',
      wslDistro: null
    }
    const target = findOwner(profiles, key)
    if (!target?.archive || target.item.source !== preview.source || target.item.profile.existing) {
      continue
    }
    const name = target.owner.identify(key)
    if (!name) {
      continue
    }
    const { provider, updatedAt } = preview
    target.archive.start(
      { title: `Terminal preview · ${provider}`, provider, updatedAt, closed: true },
      name
    )
    target.archive.warn('incomplete')
    for (const line of preview.lines) {
      target.archive.append(line)
    }
    target.item.profile.report.previews++
  }
}
