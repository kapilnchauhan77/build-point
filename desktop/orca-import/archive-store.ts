import { chmodSync, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { ArchivePage, ArchiveQuery, ImportReport } from '#shared/build-point/orca-archive'
import Database from '../sqlite/sync-database'
import type { FrozenInput } from './read-snapshot'
import type { HistoryHead, HistoryLine, HistorySink } from './import-types'
import { label, number } from './catalog-utils'
import { readArchivePage } from './archive-pages'
import { ImportFailure } from './import-errors'

const file = 'imported-history.db'
const schema = `
  PRAGMA trusted_schema=OFF;
  PRAGMA synchronous=FULL;
  PRAGMA user_version=1;
  BEGIN;
  CREATE TABLE threads (
    id INTEGER PRIMARY KEY, title TEXT, project TEXT, provider TEXT,
    updatedAt INTEGER, closed INTEGER, room INTEGER, incomplete INTEGER DEFAULT 0,
    count INTEGER DEFAULT 0
  ) STRICT;
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY, thread INTEGER, role TEXT, text TEXT, author TEXT, time INTEGER, part INTEGER
  ) STRICT;
  CREATE TABLE attachments (id INTEGER PRIMARY KEY, message INTEGER, name TEXT) STRICT;
  CREATE INDEX recent ON threads(updatedAt DESC, id DESC);
  CREATE INDEX replies ON messages(thread, id);
  CREATE INDEX images ON attachments(message);
  CREATE INDEX dialogue ON messages(thread,id) WHERE role IN ('user','assistant');
`

export function archiveAttachment(dir: string, id: number): string {
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new ImportFailure('archive')
  }
  return join(dir, 'imported-files', String(id))
}

export function createArchive(dir: string, root: string, input: FrozenInput, report: ImportReport) {
  const db = new Database(join(dir, file))
  try {
    chmodSync(join(dir, file), 0o600)
    db.exec(schema)
    return writer(db, dir, root, input, report)
  } catch (error) {
    db.close()
    throw error
  }
}

function writer(
  db: Database.Database,
  dir: string,
  root: string,
  input: FrozenInput,
  report: ImportReport
) {
  const thread = db.prepare(
    'INSERT INTO threads(title, project, provider, updatedAt, closed, room) VALUES (?,?,?,?,?,?)'
  )
  const message = db.prepare(
    'INSERT INTO messages(thread, role, text, author, time, part) VALUES (?,?,?,?,?,?)'
  )
  const attachment = db.prepare('INSERT INTO attachments(id, message, name) VALUES (?,?,?)')
  const finish = db.prepare('UPDATE threads SET count=?, incomplete=? WHERE id=?')
  let active = 0
  let count = 0
  const missing = new Set<string>()
  function flush() {
    if (!active) {
      return
    }
    if (!count && !missing.size) {
      warn('empty')
    }
    finish.run(count, Number(missing.size > 0), active)
    active = count = 0
    missing.clear()
  }
  function start(
    head: Pick<HistoryHead, 'title' | 'provider' | 'updatedAt' | 'closed'>,
    project: string,
    room = false
  ) {
    flush()
    const t = thread.run(
      label(head.title, 'Untitled thread', 500),
      label(project),
      label(head.provider),
      Math.trunc(number(head.updatedAt)),
      Number(head.closed),
      Number(room)
    )
    active = Number(t.lastInsertRowid)
    if (room) {
      report.rooms++
    } else {
      report.threads++
    }
  }
  const warn: HistorySink['warn'] = (code) => {
    const issue = active && code === 'attachment' ? 'incomplete' : code
    if (active) {
      // Count unavailable files individually and flag their conversation once.
      if (code === 'attachment') {
        report.attachment++
      }
      if (missing.has(issue)) {
        return
      }
      missing.add(issue)
    }
    report[issue]++
  }
  function attach(id: number, upload: string, name: string) {
    if (
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(upload) ||
      !name ||
      name === '.' ||
      name === '..' ||
      name !== label(name, '', 255) ||
      /[\\/:]/.test(name)
    ) {
      return warn('attachment')
    }
    const from = join(root, 'agent-session-attachments', upload, name)
    const dest = ++report.attachments
    try {
      if (!input.track(from)) {
        throw new ImportFailure('missing')
      }
      input.copy(from, archiveAttachment(dir, dest), 128 * 1024 * 1024)
      attachment.run(dest, id, name)
    } catch (error) {
      if (
        !(error instanceof ImportFailure) ||
        !['unsafe', 'large', 'missing'].includes(error.code)
      ) {
        throw error
      }
      report.attachments--
      warn('attachment')
    }
  }
  function append(line: HistoryLine) {
    if (!active) {
      throw new ImportFailure('invalid')
    }
    // Split long outputs before pagination. Never split a UTF-16 pair.
    let offset = 0
    do {
      let end = Math.min(line.text.length, offset + 32768)
      if (end < line.text.length && /[\ud800-\udbff]/.test(line.text[end - 1]!)) {
        end--
      }
      const result = message.run(
        active,
        line.role,
        line.text.slice(offset, end).replaceAll('\0', '�'),
        label(line.author, '', 100),
        Math.trunc(number(line.time)),
        Number(offset > 0)
      )
      if (offset === 0) {
        for (const item of line.attachments ?? []) {
          attach(Number(result.lastInsertRowid), item.uploadId, item.name)
        }
      }
      offset = end
    } while (offset < line.text.length)
    count++
    report.messages++
  }
  return {
    start,
    append,
    warn,
    flush,
    commit() {
      flush()
      db.exec('COMMIT')
    },
    close: () => db.close()
  }
}

function openArchive(dir: string): Database.Database {
  const path = join(dir, file)
  if (!lstatSync(path).isFile() || realpathSync(path) !== path) {
    throw new ImportFailure('archive')
  }
  return new Database(path, { foreignReadOnly: true, fileMustExist: true })
}

export function attachmentName(dir: string, id: number): string {
  const db = openArchive(dir)
  try {
    const result = db.prepare('SELECT name FROM attachments WHERE id=?').get(id)?.name
    if (
      typeof result !== 'string' ||
      !result ||
      /[\\/:]/.test(result) ||
      result === '.' ||
      result === '..'
    ) {
      throw new ImportFailure('archive')
    }
    return result
  } finally {
    db.close()
  }
}

export function archivePage(dir: string, request: ArchiveQuery): ArchivePage {
  const db = openArchive(dir)
  try {
    return readArchivePage(db, request)
  } finally {
    db.close()
  }
}
