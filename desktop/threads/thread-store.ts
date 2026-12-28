import { closeSync, constants, lstatSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { RoomLink } from '#shared/bots/groups/bot-group-sharing'

export type ThreadGrant = Omit<RoomLink, 'online'> & {
  digest: string
  origin: string
  target: string
  scope: string
  fence: string
}

type Receipt = { operation: string; fingerprint: string; sent: number }

// The agent journal remains the only transcript. Store the grant digest and
// one-way submission fingerprints so that relaunches cannot replay a prompt.
export class ThreadStore {
  private readonly db: DatabaseSync

  constructor(profile: string) {
    const folder = join(profile, 'thread-sharing')
    mkdirSync(folder, { mode: 0o700, recursive: true })
    const info = lstatSync(folder)
    const user = process.getuid?.()
    if (!info.isDirectory() || (user !== undefined && (info.uid !== user || info.mode & 0o077))) {
      throw new Error('The thread sharing folder must be private.')
    }
    const path = join(folder, 'links.sqlite')
    closeSync(
      openSync(path, constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0), 0o600)
    )
    const file = lstatSync(path)
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      (user !== undefined && (file.uid !== user || file.mode & 0o077))
    ) {
      throw new Error('The thread links database must be private.')
    }
    this.db = new DatabaseSync(path)
    try {
      this.db.exec(`PRAGMA foreign_keys=ON;
        PRAGMA trusted_schema=OFF;
        PRAGMA busy_timeout=500;
        PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS grants (
          id TEXT PRIMARY KEY, digest TEXT NOT NULL, origin TEXT NOT NULL,
          target TEXT NOT NULL, scope TEXT NOT NULL, fence TEXT NOT NULL,
          name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('contributor', 'viewer')),
          expiresAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS by_scope ON grants(scope);
        CREATE INDEX IF NOT EXISTS by_fence ON grants(fence);
        CREATE TABLE IF NOT EXISTS receipts (
          link TEXT NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
          message TEXT NOT NULL, operation TEXT UNIQUE NOT NULL,
          fingerprint TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(link, message)
        );`)
      this.prune()
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  prune() {
    this.db.prepare('DELETE FROM grants WHERE expiresAt <= ?').run(Date.now())
  }

  get(id: string) {
    return this.db
      .prepare('SELECT * FROM grants WHERE id = ? AND expiresAt > ?')
      .get(id, Date.now()) as ThreadGrant | undefined
  }

  matching(scope: string, fence: string) {
    return this.db
      .prepare(
        'SELECT * FROM grants WHERE (scope = ? OR fence = ?) AND expiresAt > ? ORDER BY rowid'
      )
      .all(scope, fence, Date.now()) as ThreadGrant[]
  }

  add(grant: ThreadGrant) {
    this.prune()
    this.db
      .prepare(`INSERT INTO grants(id,digest,origin,target,scope,fence,name,role,expiresAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        grant.id,
        grant.digest,
        grant.origin,
        grant.target,
        grant.scope,
        grant.fence,
        grant.name,
        grant.role,
        grant.expiresAt
      )
  }

  revoke(grant: ThreadGrant) {
    this.db.prepare('DELETE FROM grants WHERE id = ? AND scope = ?').run(grant.id, grant.scope)
  }

  receipt(id: string, message: string) {
    return this.db
      .prepare('SELECT operation,fingerprint,sent FROM receipts WHERE link=? AND message=?')
      .get(id, message) as Receipt | undefined
  }

  reserve(id: string, message: string, operation: string, fingerprint: string) {
    this.db
      .prepare('INSERT INTO receipts(link,message,operation,fingerprint) VALUES (?,?,?,?)')
      .run(id, message, operation, fingerprint)
  }

  confirm(operation: string) {
    this.db.prepare('UPDATE receipts SET sent=1 WHERE operation=?').run(operation)
  }

  author(fence: string, operation: string): string | undefined {
    const row = this.db
      .prepare(`SELECT name FROM grants JOIN receipts ON grants.id=receipts.link
      WHERE grants.fence=? AND receipts.operation=?`)
      .get(fence, operation)
    return row?.name as string | undefined
  }

  close() {
    this.db.close()
  }
}
