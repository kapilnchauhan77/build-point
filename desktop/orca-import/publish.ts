import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { bestEffortFsyncDirectorySync } from '#shared/secure-storage/secure-file'
import {
  createDefaultLocalOrcaProfile,
  type OrcaProfileIndex
} from '#shared/orca-profiles/orca-profiles'
import { isPlainRecord } from '#shared/validation/plain-record'
import { normalizeProfileIndex, sanitizeProfileName } from '../orca-profiles/profile-index-schema'
import { ImportFailure } from './import-errors'
import { receipt, type KnownImport, type Receipt } from './import-contract'

const importedId = /^local-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export function readReceipt(base: string, id: string): Receipt | undefined {
  if (!importedId.test(id)) {
    return
  }
  const path = join(base, 'profiles', id, receipt)
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (!file) {
    return
  }
  if (
    !file.isFile() ||
    file.size > 16 * 1024 * 1024 ||
    file.nlink !== 1 ||
    realpathSync(path) !== path
  ) {
    throw new ImportFailure('archive')
  }
  const data: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (
    !isPlainRecord(data) ||
    (data.version !== 1 && data.version !== 2) ||
    typeof data.source !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.source) ||
    !isPlainRecord(data.profile) ||
    data.profile.id !== id ||
    typeof data.profile.name !== 'string' ||
    !isPlainRecord(data.profile.report)
  ) {
    throw new ImportFailure('archive')
  }
  return data as Receipt
}

// Older archives may contain private bot messages from other people. Keep the
// profile intact, but allow only a new, filtered copy to serve chats and files.
export function requireArchive(entry: Receipt | undefined, current: string, requested: unknown) {
  if (entry?.version !== 2 || entry.profile.id !== current || requested !== current) {
    throw new ImportFailure('archive')
  }
}

// Match registered local receipts alone. Names and paths can change. The
// renderer receives an ID for its existing profile switch, never another
// profile's archive, import report or source fingerprint.
export function filteredCopyId(
  base: string,
  index: OrcaProfileIndex,
  entry: Receipt | undefined
): string | undefined {
  if (entry?.version !== 1 || index.activeProfileId !== entry.profile.id) {
    return
  }
  let match: string | undefined
  for (const profile of index.profiles) {
    if (profile.kind !== 'local' || profile.cloud || profile.id === index.activeProfileId) {
      continue
    }
    let copy: Receipt | undefined
    try {
      copy = readReceipt(base, profile.id)
    } catch {
      // A broken receipt could be a second match. Do not guess a destination.
      return
    }
    if (copy?.version === 2 && copy.source === entry.source) {
      if (match) {
        return
      }
      match = profile.id
    }
  }
  return match
}

export function knownImports(base: string, index: OrcaProfileIndex): KnownImport[] {
  return index.profiles.flatMap(({ id, name }) => {
    const item = readReceipt(base, id)
    if (item?.version !== 2) {
      return []
    }
    // The source fingerprint is a worker-only matching key. Never forward
    // another profile's stored paths, provider labels or account reminders.
    return [{ source: item.source, profile: { id, name, existing: true as const } }]
  })
}

function uniqueName(name: string, names: Set<string>): string {
  for (let n = 1; n <= names.size + 1; n++) {
    const suggestion = sanitizeProfileName(n > 1 ? `${name.slice(0, 30)} (${n})` : name)
    if (!names.has(suggestion)) {
      names.add(suggestion)
      return suggestion
    }
  }
  throw new ImportFailure('invalid')
}

// Publish the whole selection with a single index rename. Existing profile stores never open for writing.
export function publish(
  base: string,
  stage: string,
  chosen: Receipt[],
  current: OrcaProfileIndex,
  writeIndex: (indexPath: string, index: OrcaProfileIndex) => void
) {
  const indexPath = join(base, 'orca-profile-index.json')
  const raw: unknown = JSON.parse(readFileSync(indexPath, 'utf8'))
  const source = normalizeProfileIndex(raw)
  if (
    !source ||
    !isPlainRecord(raw) ||
    !Array.isArray(raw.profiles) ||
    raw.activeProfileId !== current.activeProfileId ||
    raw.profiles.length !== current.profiles.length ||
    source.activeProfileId !== current.activeProfileId ||
    source.profiles.length !== current.profiles.length ||
    current.profiles.some((profile, i) => {
      const stored = source.profiles[i]
      return (
        !stored ||
        profile.id !== stored.id ||
        profile.name !== stored.name ||
        profile.kind !== stored.kind ||
        profile.cloud?.userId !== stored.cloud?.userId ||
        profile.cloud?.cloudProfileId !== stored.cloud?.cloudProfileId
      )
    })
  ) {
    throw new ImportFailure('changed')
  }
  const oldKeys = new Set(knownImports(base, current).map((entry) => entry.source))
  const dir = join(base, 'profiles')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) {
    throw new ImportFailure('unsafe')
  }
  const names = new Set(current.profiles.map(({ name }) => name))
  const imported = chosen.map(({ version, source: origin, profile }) => {
    if (
      version !== 2 ||
      profile.existing ||
      !importedId.test(profile.id) ||
      oldKeys.has(origin) ||
      current.profiles.some((p) => p.id === profile.id) ||
      existsSync(join(dir, profile.id))
    ) {
      throw new ImportFailure('expired')
    }
    oldKeys.add(origin)
    return { ...profile, name: uniqueName(profile.name, names) }
  })
  if (!imported.length) {
    throw new ImportFailure('expired')
  }
  const profiles = [
    ...current.profiles,
    ...imported.map(({ id, name }) => ({
      ...createDefaultLocalOrcaProfile(Date.now()),
      id,
      name,
      avatar: { kind: 'initials' as const, color: 'neutral' as const, initials: 'I' }
    }))
  ]
  const moved: string[] = []
  try {
    for (const { id } of imported) {
      const from = join(stage, id)
      if (
        !lstatSync(from).isDirectory() ||
        realpathSync(from) !== from ||
        !lstatSync(join(from, receipt)).isFile() ||
        !lstatSync(join(from, 'profile-state.db')).isFile()
      ) {
        throw new ImportFailure('expired')
      }
      renameSync(from, join(dir, id))
      moved.push(id)
    }
    bestEffortFsyncDirectorySync(dir)
    writeIndex(indexPath, { ...current, profiles })
  } catch (error) {
    // A post-rename observer can fail. Never roll back a directory that the actual index references.
    const after = normalizeProfileIndex(JSON.parse(readFileSync(indexPath, 'utf8')))
    if (!after) {
      throw error
    }
    const present = new Set(after.profiles.map(({ id }) => id))
    for (const id of moved) {
      if (!present.has(id)) {
        renameSync(join(dir, id), join(stage, id))
      }
    }
    if (!imported.every(({ id }) => present.has(id))) {
      throw error
    }
  }
  return imported
}
