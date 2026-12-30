import { join } from 'node:path'
import { isPlainRecord } from '#shared/validation/plain-record'
import {
  DEFAULT_LOCAL_ORCA_PROFILE_ID,
  ORCA_PROFILE_INDEX_SCHEMA_VERSION
} from '#shared/orca-profiles/orca-profiles'
import { SCHEMA_VERSION } from '#shared/orca-profiles/constants'
import { parseSettingsFile } from '../settings-file/settings-file-document'
import { openProfileStateDatabaseReadOnly } from '../persistence/profile-state/database/profile-state-database'
import { readProfileStateDomainsWithRevisionFromDatabase } from '../persistence/profile-state/documents/profile-state-domain-reader'
import { profileStateJsonMatchesAcceptance } from '../persistence/profile-state/documents/profile-state-documents'
import { profileStateAuthorityMarkerPath } from '../persistence/profile-state/database/profile-state-authority-marker'
import { ImportFailure } from './import-errors'
import { label, type Fields } from './catalog-utils'
import { type FrozenInput, sourceKey } from './read-snapshot'

const database = 'profile-state.db'
const legacy = 'orca-data.json'
const domains = [
  'schemaVersion',
  'settings',
  'repos',
  'retiredWorktreeNamesByRepo',
  'retiredWorktreeNamesByNamespace',
  'projects',
  'projectHostSetups',
  'folderWorkspaces',
  'projectGroups',
  'worktreeMeta',
  'worktreeMetaByIdentity',
  'worktreeIdentityAliases',
  'workspaceSession',
  'bots',
  'botsNewerAgents',
  'botShares',
  'ui'
]

function parseObject(value: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(value)
    if (isPlainRecord(raw)) {
      return raw
    }
  } catch {
    /* Preserve the source on invalid JSON. */
  }
  throw new ImportFailure('invalid')
}

type SourceProfile = { dir: string; source: string; id: string; name: string; linked?: boolean }

export function catalogProfiles(root: string, input: FrozenInput) {
  const profiles: SourceProfile[] = []
  let excluded = 0
  const index = join(root, 'orca-profile-index.json')
  const raw = input.text(index)
  if (raw === undefined) {
    if (input.track(`${index}.bak`) || !input.track(join(root, legacy))) {
      throw new ImportFailure('missing')
    }
    const id = DEFAULT_LOCAL_ORCA_PROFILE_ID
    profiles.push({ dir: root, id, name: 'Personal', source: sourceKey(root, id) })
  } else {
    const data = parseObject(raw)
    if (
      data.schemaVersion !== ORCA_PROFILE_INDEX_SCHEMA_VERSION ||
      !Array.isArray(data.profiles) ||
      !data.profiles.length ||
      data.profiles.length > 64
    ) {
      throw new ImportFailure('invalid')
    }
    const ids = new Set<string>()
    for (const row of data.profiles) {
      if (
        !isPlainRecord(row) ||
        typeof row.id !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(row.id) ||
        ids.has(row.id.toLowerCase())
      ) {
        throw new ImportFailure('invalid')
      }
      ids.add(row.id.toLowerCase())
      if (row.kind !== 'local' && row.kind !== 'cloud-linked') {
        excluded++
        continue
      }
      profiles.push({
        dir: join(root, 'profiles', row.id),
        id: row.id,
        linked: row.kind === 'cloud-linked',
        name: label(row.name, 'Personal', 48),
        source: sourceKey(root, row.id)
      })
    }
  }
  for (const profile of profiles) {
    const db = join(profile.dir, database)
    input.watchDatabase(db)
    if (
      !input.track(db) &&
      (input.track(profileStateAuthorityMarkerPath(db)) || !input.track(join(profile.dir, legacy)))
    ) {
      throw new ImportFailure('invalid')
    }
  }
  return { profiles, excluded }
}

export function profileFields(profile: SourceProfile, input: FrozenInput, scratch: string) {
  const dir = join(scratch, profile.id)
  const sqlite = input.database(profile.dir, database, dir)
  let fields: Fields
  if (sqlite) {
    // A migration may leave both formats. Check the same acceptance record
    // Orca uses on startup, against the private copy, before choosing SQLite.
    // An absent JSON must also stay absent until the import is committed.
    const retained = input.rawText(join(profile.dir, legacy), 128 * 1024 * 1024)
    let opened: ReturnType<typeof openProfileStateDatabaseReadOnly> | undefined
    try {
      opened = openProfileStateDatabaseReadOnly(join(dir, database), profile.id)
      if (retained !== undefined && !profileStateJsonMatchesAcceptance(opened.db, retained)) {
        throw new ImportFailure('diverged')
      }
      const values = readProfileStateDomainsWithRevisionFromDatabase(opened.db, domains)
      if (values.kind !== 'values') {
        throw new ImportFailure('invalid')
      }
      fields = values.values
    } catch (error) {
      throw error instanceof ImportFailure ? error : new ImportFailure('invalid')
    } finally {
      opened?.db.close()
    }
  } else {
    const obj = parseObject(input.text(join(profile.dir, legacy), 128 * 1024 * 1024) ?? '')
    fields = new Map(
      domains.filter((name) => Object.hasOwn(obj, name)).map((name) => [name, obj[name]])
    )
  }
  const version = fields.get('schemaVersion')
  if (
    (version !== undefined && version !== SCHEMA_VERSION) ||
    !isPlainRecord(fields.get('settings')) ||
    !Array.isArray(fields.get('repos'))
  ) {
    throw new ImportFailure('invalid')
  }
  return { fields, legacy: !sqlite }
}

export function configFile(path: string, input: FrozenInput, warning: () => void) {
  try {
    const value = input.text(path)
    if (value === undefined) {
      return
    }
    const result = parseSettingsFile(value)
    if (result.ok) {
      return result.entries
    }
  } catch (error) {
    if (!(error instanceof ImportFailure) || !['unsafe', 'large'].includes(error.code)) {
      throw error
    }
  }
  warning()
  return undefined
}
