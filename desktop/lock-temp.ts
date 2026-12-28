import { lstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'

// Chromium creates <temp>/scoped_dirXXXXXX/SingletonSocket. AF_UNIX on Linux
// has 108 bytes including the terminator. Leave some space for suffix changes.
const MAX_LOCK_TEMP_BYTES = 70

function safeDirectory(path: string, uid: number): boolean {
  if (!isAbsolute(path) || Buffer.byteLength(path) > MAX_LOCK_TEMP_BYTES) return false
  try {
    const info = lstatSync(path)
    if (!info.isDirectory()) return false
    if (path === '/tmp') return info.uid === 0 && (info.mode & 0o1777) === 0o1777
    return info.uid === uid && (info.mode & 0o777) === 0o700
  } catch {
    return false
  }
}

/** Only the synchronous lock call needs a short pathname. Preserve the app's
 * temp directory for its other files, terminal children and agent processes. */
export function withLockTemp<T>(lock: () => T): T {
  const original = process.env.TMPDIR
  if (process.platform !== 'linux' || !original || Buffer.byteLength(original) <= MAX_LOCK_TEMP_BYTES) {
    return lock()
  }
  const uid = process.getuid!()
  const candidates = [process.env.XDG_RUNTIME_DIR, '/run/user/' + uid, '/tmp']
  const short = candidates.find((path) => path && safeDirectory(path, uid))
  if (!short) throw new Error('Build Point needs a shorter TMPDIR for its desktop lock socket.')
  try {
    process.env.TMPDIR = short
    return lock()
  } finally {
    process.env.TMPDIR = original
  }
}
