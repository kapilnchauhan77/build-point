import { closeSync, constants, lstatSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import SyncDatabase from '../../../../sqlite/sync-database'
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
  private readonly db: SyncDatabase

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
    this.db = new SyncDatabase(path, { fileMustExist: true })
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
        );
        CREATE TABLE IF NOT EXISTS authors (
          fence TEXT NOT NULL, marker TEXT NOT NULL,
          PRIMARY KEY(fence, marker)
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

  reserve(
    grant: ThreadGrant,
    message: string,
    operation: string,
    fingerprint: string,
    marker: string
  ) {
    // Revocation removes the invitation and its retry state. Keep guest labels
    // accurate with opaque marks covering the most recent 160 visible messages.
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('INSERT INTO receipts(link,message,operation,fingerprint) VALUES (?,?,?,?)')
        .run(grant.id, message, operation, fingerprint)
      this.db.prepare('INSERT INTO authors(fence,marker) VALUES (?,?)').run(grant.fence, marker)
      this.db
        .prepare(
          'DELETE FROM authors WHERE rowid IN (SELECT rowid FROM authors WHERE fence=? ORDER BY rowid DESC LIMIT -1 OFFSET 256)'
        )
        .run(grant.fence)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  confirm(operation: string) {
    this.db.prepare('UPDATE receipts SET sent=1 WHERE operation=?').run(operation)
  }

  authored(fence: string, marker: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM authors WHERE fence=? AND marker=?').get(fence, marker)
  }

  close() {
    this.db.close()
  }
}
