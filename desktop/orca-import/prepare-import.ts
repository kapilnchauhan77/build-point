import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_LOCAL_ORCA_PROFILE_ID } from '#shared/orca-profiles/orca-profiles'
import Database from '../sqlite/sync-database'
import type { HistoryKey } from './import-types'
import { FrozenInput, sourceDirectory } from './read-snapshot'
import { catalogProfiles, configFile, profileFields } from './snapshot-profiles'
import { createArchive } from './archive-store'
import { openGroupArchive } from './group-reader'
import { readHistory } from './history-reader'
import {
  collectTerminalPreviews,
  writeTerminalPreviews,
  type TerminalPreviews
} from './terminal-previews'
import { ImportFailure } from './import-errors'
import { prepareFreshProfile } from './fresh-profile'
import { findOwner, owners } from './catalog-utils'
import { receipt, type Receipt, type Prepared, type PreviewJob } from './import-contract'

type Archive = ReturnType<typeof createArchive>
type Owner = ReturnType<typeof owners>
type Destination = { owner: Owner; item: Receipt; archive?: Archive }

function checkSnapshot(file: string) {
  const db = new Database(file, { foreignReadOnly: true, fileMustExist: true })
  try {
    if (db.pragma('quick_check', { simple: true }) !== 'ok') {
      throw new ImportFailure('invalid')
    }
  } finally {
    db.close()
  }
}

function importRooms(dir: string, profiles: Destination[]) {
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const { owner } of profiles) {
    for (const id of owner.bots.keys()) {
      if (seen.has(id)) {
        ambiguous.add(id)
      }
      seen.add(id)
    }
  }
  for (const { owner, item, archive } of profiles) {
    for (const id of ambiguous) {
      owner.bots.delete(id)
    }
    if (!owner.bots.size) {
      continue
    }
    const groups = openGroupArchive(dir, owner.bots)
    try {
      if (archive) {
        item.profile.report.bots = owner.bots.size
        item.profile.report.unsupported += groups.skipped
      }
      for (const room of groups.rooms) {
        for (const session of room.memberSessionIds) {
          owner.sessions.set(session, room.title)
        }
        if (!archive) {
          continue
        }
        archive.start(
          { title: room.title, updatedAt: room.updatedAt, provider: 'Group', closed: false },
          room.participants.join(', '),
          true
        )
        groups.read(room.id, archive)
        archive.flush()
      }
    } finally {
      groups.close()
    }
  }
}

function importHistory(
  dir: string,
  profiles: Destination[],
  excluded: number,
  previews: TerminalPreviews
) {
  let current: Archive | undefined
  const unassigned = new Set<string>()
  const resolve = (key: HistoryKey) => findOwner(profiles, key, excluded === 0)
  let unsupported = 0
  readHistory(
    dir,
    {
      accepts(key) {
        const match = resolve(key)
        if (!match) {
          unassigned.add(key.sessionId)
        }
        return !!match?.archive
      },
      start(head) {
        current?.flush()
        const target = resolve(head)
        if (!target?.archive) {
          throw new ImportFailure('invalid')
        }
        current = target.archive
        current.start(head, target.owner.identify(head) || 'Other conversations')
      },
      append(line) {
        if (!current) {
          throw new ImportFailure('invalid')
        }
        current.append(line)
      },
      warn(code) {
        if (current) {
          current.warn(code)
        } else {
          unsupported++
        }
      }
    },
    previews
  )
  writeTerminalPreviews(previews, profiles)
  for (const { archive, item } of profiles) {
    if (!archive) {
      continue
    }
    archive.commit()
    item.profile.report.unassigned = unassigned.size
    item.profile.report.unsupported += unsupported
  }
}

const stores = ['agent-session-domain.db', 'agent-session-journal.db', 'orchestration.db']

export function prepareImport(job: PreviewJob): Prepared {
  const root = sourceDirectory(job.root, job.target)
  const scratch = join(job.stage, 'source')
  const input = new FrozenInput(job.stage)
  const destinations: Destination[] = []
  mkdirSync(scratch, { mode: 0o700 })
  try {
    const { profiles, excluded } = catalogProfiles(root, input)
    const previews: TerminalPreviews = new Map()
    for (const name of stores) {
      input.watchDatabase(join(root, name))
    }
    const previous = new Map(job.known.map((item) => [item.source, item]))
    for (const profile of profiles) {
      const { fields, legacy } = profileFields(profile, input, scratch)
      const owner = owners(fields)
      const existing = previous.get(profile.source)
      if (existing) {
        collectTerminalPreviews(previews, fields, profile.source, [])
        destinations.push({
          owner,
          item: { ...existing, profile: { ...existing.profile, existing: true } }
        })
        continue
      }
      const id = `local-${randomUUID()}`
      const dir = join(job.stage, id)
      mkdirSync(dir, { mode: 0o700 })
      let warnings = 0
      const warning = () => {
        warnings++
      }
      const settingsRoot =
        profile.id === DEFAULT_LOCAL_ORCA_PROFILE_ID && job.homeConfig
          ? job.homeConfig
          : profile.dir
      const settings = configFile(join(settingsRoot, 'settings.json'), input, warning)
      const keys = configFile(join(job.homeConfig ?? root, 'keybindings.json'), input, warning)
      const report = prepareFreshProfile(
        dir,
        id,
        fields,
        [root, job.target, ...(job.homeConfig ? [job.homeConfig] : [])],
        { settings, keybindings: keys && Object.fromEntries(keys), warnings },
        { linked: !!profile.linked, legacy }
      )
      const item: Receipt = {
        version: 1,
        source: profile.source,
        profile: { id, name: `Imported · ${profile.name}`, report }
      }
      if (!excluded) {
        collectTerminalPreviews(previews, fields, profile.source, report.paths)
      }
      destinations.push({ owner, item, archive: createArchive(dir, root, input, report) })
    }
    if (destinations.some((item) => item.archive)) {
      for (const name of stores) {
        if (input.database(root, name, scratch)) {
          checkSnapshot(join(scratch, name))
        }
      }
      importRooms(scratch, destinations)
      importHistory(scratch, destinations, excluded, previews)
    }
    const fence = input.seal()
    for (const { item, archive } of destinations) {
      if (archive) {
        writeFileSync(join(job.stage, item.profile.id, receipt), JSON.stringify(item), {
          mode: 0o600,
          flag: 'wx',
          flush: true
        })
      }
    }
    return { root, receipts: destinations.map((entry) => entry.item), fence, excluded }
  } finally {
    try {
      for (const dest of destinations) {
        dest.archive?.close()
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}
