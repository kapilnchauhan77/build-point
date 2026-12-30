import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  statfsSync,
  writeSync,
  type BigIntStats
} from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { ImportFailure } from './import-errors'

const MiB = 1024 * 1024
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)

function inside(base: string, path: string): boolean {
  const rel = relative(base, path)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function sourceDirectory(path: string, target: string): string {
  const dir = lstatSync(path, { throwIfNoEntry: false })
  if (!dir) {
    throw new ImportFailure('missing')
  }
  if (!dir.isDirectory()) {
    throw new ImportFailure('unsafe')
  }
  const source = realpathSync(path)
  const destination = realpathSync(target)
  if (inside(source, destination) || inside(destination, source)) {
    throw new ImportFailure('unsafe')
  }
  return source
}

function signature(file: BigIntStats): string {
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':')
}

function describe(path: string): string {
  const file = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  if (!file) {
    return ''
  }
  if (!file.isFile() || file.nlink !== 1n || realpathSync(path) !== path) {
    throw new ImportFailure('unsafe')
  }
  return signature(file)
}

export type InputFence = [string, string][]

export function verifyInput(entries: InputFence): void {
  for (const [path, expected] of entries) {
    if (describe(path) !== expected) {
      throw new ImportFailure('changed')
    }
  }
}

// SQLite only opens private copies. Even read-only opens can create -shm in the source.
export class FrozenInput {
  private files = new Map<string, string>()
  private remaining = 16 * 1024 * MiB

  constructor(private readonly scratch: string) {}

  track(path: string): boolean {
    if (!this.files.has(path)) {
      this.files.set(path, describe(path))
    }
    return Boolean(this.files.get(path))
  }

  watchDatabase(path: string): void {
    const main = this.track(path)
    const wal = this.track(`${path}-wal`)
    if ((!main && (wal || this.track(`${path}-shm`))) || this.track(`${path}-journal`)) {
      throw new ImportFailure('changed')
    }
  }

  private read(path: string, limit: number, consume: (fd: number, size: number) => void): void {
    if (!this.track(path)) {
      throw new ImportFailure('changed')
    }
    const fd = openSync(path, flags)
    try {
      const stat = fstatSync(fd, { bigint: true })
      if (!stat.isFile() || stat.nlink !== 1n || signature(stat) !== this.files.get(path)) {
        throw new ImportFailure('changed')
      }
      const size = Number(stat.size)
      if (size > limit || size > this.remaining) {
        throw new ImportFailure('large')
      }
      this.remaining -= size
      consume(fd, size)
      if (signature(fstatSync(fd, { bigint: true })) !== this.files.get(path)) {
        throw new ImportFailure('changed')
      }
    } finally {
      closeSync(fd)
    }
  }

  text(path: string, limit = 4 * MiB): string | undefined {
    return this.rawText(path, limit)?.replace(/^\uFEFF/, '')
  }

  // The migration marker includes every original character, including a BOM.
  rawText(path: string, limit: number): string | undefined {
    if (!this.track(path)) {
      return undefined
    }
    let value = ''
    this.read(path, limit, (fd, size) => {
      const data = Buffer.allocUnsafe(size)
      for (let pos = 0; pos < size;) {
        const count = readSync(fd, data, pos, size - pos, null)
        if (!count) {
          throw new ImportFailure('changed')
        }
        pos += count
      }
      value = data.toString('utf8')
    })
    return value
  }

  copy(path: string, to: string, limit = this.remaining): void {
    this.read(path, limit, (fd, size) => {
      const space = statfsSync(this.scratch)
      if (size + 64 * MiB > space.bavail * space.bsize) {
        throw new ImportFailure('space')
      }
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
      const out = openSync(to, 'wx', 0o600)
      try {
        const bytes = Buffer.allocUnsafe(Math.min(size, MiB))
        for (let left = size; left > 0;) {
          const count = readSync(fd, bytes, 0, Math.min(left, bytes.length), null)
          if (!count) {
            throw new ImportFailure('changed')
          }
          for (let pos = 0; pos < count;) {
            const n = writeSync(out, bytes, pos, count - pos)
            if (!n) {
              throw new ImportFailure('space')
            }
            pos += n
          }
          left -= count
        }
      } finally {
        closeSync(out)
      }
    })
  }

  database(root: string, name: string, destination: string): boolean {
    const file = join(root, name)
    this.watchDatabase(file)
    if (!this.track(file)) {
      return false
    }
    this.copy(file, join(destination, name))
    if (this.track(`${file}-wal`)) {
      this.copy(`${file}-wal`, join(destination, `${name}-wal`))
    }
    return true
  }

  seal(): InputFence {
    const entries = [...this.files]
    verifyInput(entries)
    return entries
  }
}

export function sourceKey(root: string, profile: string): string {
  return createHash('sha256').update(root).update('\0').update(profile).digest('hex')
}
