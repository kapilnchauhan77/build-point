import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, realpath, unlink } from 'node:fs/promises'
import type { ArchiveQuery } from '#shared/build-point/orca-archive'
import { isPlainRecord } from '#shared/validation/plain-record'
import { ImportFailure } from './import-errors'

export function positive(value: unknown, zero = false): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= (zero ? 0 : 1)
}

export function pageRequest(input: unknown): ArchiveQuery {
  if (isPlainRecord(input)) {
    const { action, query, offset, thread, before, after, around } = input
    if (
      action === 'list' &&
      typeof query === 'string' &&
      query.length <= 200 &&
      !query.includes('\0') &&
      positive(offset, true)
    ) {
      return { action, query, offset }
    }
    if (action === 'messages' && positive(thread) && positive(before, true)) {
      if (after === undefined && around === undefined) {
        return { action, thread, before }
      }
      if (before === 0 && positive(after) && around === undefined) {
        return { action, thread, before, after }
      }
      if (before === 0 && positive(around) && after === undefined) {
        return { action, thread, before, around }
      }
    }
  }
  throw new ImportFailure('archive')
}

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino
}

function checkSource(current: BigIntStats, expected: BigIntStats) {
  if (
    !current.isFile() ||
    current.nlink !== 1n ||
    current.size > 128n * 1024n * 1024n ||
    !sameFile(current, expected) ||
    current.ctimeNs !== expected.ctimeNs ||
    current.mtimeNs !== expected.mtimeNs ||
    current.size !== expected.size
  ) {
    throw new ImportFailure('attachment')
  }
}

// The save dialog may have stayed open across a profile change or an attachment replacement.
// Check the open file itself. Never chmod, truncate or follow an existing destination.
export async function saveCheckedCopy(
  source: string,
  destination: string,
  expected: BigIntStats,
  stillActive: () => boolean
) {
  if (!stillActive() || (await realpath(source)) !== source) {
    throw new ImportFailure('attachment')
  }
  const from = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    checkSource(await from.stat({ bigint: true }), expected)
    if (!stillActive()) {
      throw new ImportFailure('attachment')
    }
    const to = await open(destination, 'wx', 0o600)
    try {
      const block = Buffer.alloc(256 * 1024)
      let remaining = Number(expected.size)
      while (remaining > 0) {
        const { bytesRead } = await from.read(block, 0, Math.min(block.length, remaining), null)
        if (!bytesRead) {
          throw new ImportFailure('attachment')
        }
        await to.writeFile(block.subarray(0, bytesRead))
        remaining -= bytesRead
      }
      checkSource(await from.stat({ bigint: true }), expected)
      await to.sync()
    } catch (error) {
      const opened = await to.stat({ bigint: true })
      const current = await lstat(destination, { bigint: true }).catch(() => undefined)
      if (current && sameFile(current, opened)) {
        await unlink(destination).catch(() => {})
      }
      throw error
    } finally {
      await to.close()
    }
  } finally {
    await from.close()
  }
}
