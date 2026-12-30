import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { lstat, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { ImportResponse } from '#shared/build-point/orca-archive'
import { pageRequest, positive, saveCheckedCopy } from './archive-access'
import { isSignInRequiredByManagedPolicy } from '../orca-profiles/managed-policy/managed-policy-state'
import {
  getOrcaProfileIndexPath,
  getProfileUserDataPath
} from '../orca-profiles/profile-storage-paths'
import { readProfileIndex, writeProfileIndex } from '../orca-profiles/profile-index-store'
import { acquireProfileStateRuntimeAdmission } from '../persistence/profile-state/access/profile-state-access'
import { ImportFailure, failureCode, failures } from './import-errors'
import { filteredCopyId, knownImports, publish, readReceipt, requireArchive } from './publish'
import type { Prepared, Receipt } from './import-contract'
import { runImportWorker } from './worker-client'

type Review = {
  owner: WebContents
  active: string
  stage: string
  ticket: string
  data: Prepared
  detach: () => void
}

type Scan = {
  owner: WebContents
  controller: AbortController
  finished: Promise<void>
  stage?: string
}

let scan: Scan | undefined
let review: Review | undefined
let busy = false
const prefix = '.build-point-import-'
const marker = '.one-time-preview'
const pageReaders = new Set<number>()

// The desktop's in-memory index is keyed by its configured path. Keep that identity even
// on a symlinked config volume, while verifying every file against the canonical base.
function indexPath(base: string) {
  const path = getOrcaProfileIndexPath()
  if (realpathSync(path) !== join(base, 'orca-profile-index.json')) {
    throw new ImportFailure('unsafe')
  }
  return path
}

function indexAt(base: string) {
  const index = readProfileIndex(indexPath(base))
  if (!index) {
    throw new ImportFailure('policy')
  }
  return index
}

function requireLocalProfiles() {
  if (isSignInRequiredByManagedPolicy()) {
    throw new ImportFailure('policy')
  }
}

function watchPreview(owner: WebContents, cancel: () => void) {
  const timer = setTimeout(cancel, 15 * 60_000)
  timer.unref()
  owner.once('destroyed', cancel)
  owner.once('render-process-gone', cancel)
  owner.once('did-navigate', cancel)
  app.once('will-quit', cancel)
  return () => {
    clearTimeout(timer)
    owner.removeListener('destroyed', cancel)
    owner.removeListener('render-process-gone', cancel)
    owner.removeListener('did-navigate', cancel)
    app.removeListener('will-quit', cancel)
  }
}

async function discard(entry: Review) {
  // An admitted commit owns this directory until its verification worker has exited.
  if (review !== entry || (busy && !scan)) {
    return
  }
  review = undefined
  entry.detach()
  await rm(entry.stage, { recursive: true, force: true })
}

async function cancelPreview(owner: WebContents, ticket: unknown) {
  if (ticket === '' && scan?.owner === owner) {
    const current = scan
    current.controller.abort()
    await current.finished
  } else if (review?.owner === owner && review.ticket === ticket) {
    await discard(review)
  }
  return null
}

// A killed preview may leave only its private directory. Never sweep user-selected paths.
export async function cleanOldPreviews(base: string) {
  for (const name of await readdir(base, { withFileTypes: true })) {
    if (
      !name.isDirectory() ||
      !name.name.startsWith(prefix) ||
      !/^[\w-]{6}$/.test(name.name.slice(prefix.length))
    ) {
      continue
    }
    const dir = join(base, name.name)
    if (dir === review?.stage || dir === scan?.stage) {
      continue
    }
    const proof = await lstat(join(dir, marker)).catch(() => null)
    if (proof?.isFile() && proof.size === 0 && Date.now() - proof.mtimeMs > 30 * 60_000) {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

async function preview(owner: WebContents, browse: boolean) {
  requireLocalProfiles()
  if (busy || (review && review.owner !== owner)) {
    throw new ImportFailure('busy')
  }
  if (owner.isDestroyed()) {
    throw new ImportFailure('expired')
  }
  const controller = new AbortController()
  const { signal } = controller
  const finished = Promise.withResolvers<void>()
  const current: Scan = { owner, controller, finished: finished.promise }
  const detach = watchPreview(owner, () => controller.abort())
  scan = current
  busy = true
  try {
    const base = await realpath(getProfileUserDataPath())
    signal.throwIfAborted()
    const normal = join(dirname(base), 'orca')
    let path = normal
    if (browse) {
      const window = BrowserWindow.fromWebContents(owner)
      if (!window) {
        throw new ImportFailure('policy')
      }
      const previous = review
      const result = await Promise.race([
        dialog.showOpenDialog(window, {
          title: 'Choose Orca data folder',
          properties: ['openDirectory', 'showHiddenFiles']
        }),
        new Promise<null>((resolve) => {
          signal.addEventListener('abort', () => resolve(null), { once: true })
        })
      ])
      signal.throwIfAborted()
      if (!result || result.canceled || !result.filePaths[0]) {
        if (previous !== review) {
          throw new ImportFailure('expired')
        }
        return null
      }
      path = resolve(result.filePaths[0])
    }
    if (review) {
      await discard(review)
    }
    signal.throwIfAborted()
    const index = indexAt(base)
    const known = knownImports(base, index)
    await cleanOldPreviews(base)
    signal.throwIfAborted()
    const stage = await mkdtemp(join(base, prefix))
    current.stage = stage
    signal.throwIfAborted()
    await writeFile(join(stage, marker), '', { flag: 'wx', mode: 0o600 })
    const data = await runImportWorker(
      {
        action: 'preview',
        stage,
        target: base,
        root: path,
        known,
        homeConfig: path === normal ? join(homedir(), '.orca') : undefined
      },
      signal
    )
    signal.throwIfAborted()
    if (owner.isDestroyed() || indexAt(base).activeProfileId !== index.activeProfileId) {
      throw new ImportFailure('expired')
    }
    const ticket = randomUUID()
    const entry: Review = {
      stage,
      owner,
      active: index.activeProfileId,
      data,
      ticket,
      detach: watchPreview(owner, () => {
        void discard(entry).catch(() => {})
      })
    }
    review = entry
    current.stage = undefined
    return {
      ticket,
      source: data.root,
      profiles: data.receipts.map((item) => item.profile),
      excluded: data.excluded
    }
  } catch (error) {
    if (signal.aborted) {
      return null
    }
    throw error
  } finally {
    detach()
    try {
      if (current.stage) {
        await rm(current.stage, { recursive: true, force: true })
      }
    } finally {
      scan = undefined
      busy = false
      finished.resolve()
    }
  }
}

async function commit(owner: WebContents, base: string, ticket: unknown, selected: unknown) {
  requireLocalProfiles()
  const entry = review
  if (busy) {
    throw new ImportFailure('busy')
  }
  if (
    !entry ||
    entry.owner !== owner ||
    ticket !== entry.ticket ||
    !Array.isArray(selected) ||
    !selected.length ||
    selected.length > entry.data.receipts.length
  ) {
    throw new ImportFailure('expired')
  }
  const chosen = entry.data.receipts.filter(
    (item): item is Receipt =>
      'version' in item && !item.profile.existing && selected.includes(item.profile.id)
  )
  if (chosen.length !== selected.length) {
    throw new ImportFailure('expired')
  }
  busy = true
  try {
    await runImportWorker({ action: 'verify', fence: entry.data.fence })
    requireLocalProfiles()
    const index = indexAt(base)
    if (entry !== review || owner.isDestroyed() || index.activeProfileId !== entry.active) {
      throw new ImportFailure('expired')
    }
    const access = acquireProfileStateRuntimeAdmission(base)
    try {
      return publish(base, entry.stage, chosen, index, (_, next) =>
        writeProfileIndex(indexPath(base), next)
      )
    } finally {
      access.release()
    }
  } finally {
    busy = false
    await discard(entry).catch(() => {})
  }
}

async function readPage(owner: WebContents, directory: string, request: unknown) {
  const id = owner.id
  if (pageReaders.has(id) || pageReaders.size >= 2) {
    throw new ImportFailure('busy')
  }
  pageReaders.add(id)
  try {
    return await runImportWorker({ action: 'query', directory, query: pageRequest(request) })
  } finally {
    pageReaders.delete(id)
  }
}

async function saveAttachment(
  owner: WebContents,
  directory: string,
  id: unknown,
  current: () => boolean
) {
  if (!positive(id)) {
    throw new ImportFailure('archive')
  }
  const window = BrowserWindow.fromWebContents(owner)
  if (!window) {
    throw new ImportFailure('policy')
  }
  const { archiveAttachment, attachmentName } = await import('./archive-store')
  const path = archiveAttachment(directory, id)
  const info = await lstat(path, { bigint: true })
  if (!info.isFile() || info.nlink !== 1n || (await realpath(path)) !== path) {
    throw new ImportFailure('attachment')
  }
  const name = attachmentName(directory, id)
  const result = await dialog.showSaveDialog(window, {
    title: 'Save a copy of this attachment',
    defaultPath: join(app.getPath('downloads'), name)
  })
  if (result.canceled || !result.filePath) {
    return false
  }
  await saveCheckedCopy(path, result.filePath, info, current)
  return true
}

async function dispatch(owner: WebContents, command: unknown, arg?: unknown, input?: unknown) {
  if (command === 'preview') {
    return preview(owner, arg === true)
  }
  if (command === 'cancel') {
    return cancelPreview(owner, arg)
  }
  const base = await realpath(getProfileUserDataPath())
  if (command === 'commit') {
    return commit(owner, base, arg, input)
  }
  const index = indexAt(base)
  const current = index.activeProfileId
  const entry = readReceipt(base, current)
  if (command === 'archive') {
    const profile = index.profiles.find((p) => p.id === current)
    return entry && profile
      ? {
          ...entry.profile,
          name: profile.name,
          needsReimport: entry.version === 1,
          filteredCopyId: arg === true ? filteredCopyId(base, index, entry) : undefined
        }
      : null
  }
  requireArchive(entry, current, arg)
  const directory = join(base, 'profiles', current)
  if (command === 'save') {
    const frame = owner.mainFrame
    try {
      return await saveAttachment(
        owner,
        directory,
        input,
        () =>
          !owner.isDestroyed() &&
          owner.mainFrame === frame &&
          indexAt(base).activeProfileId === current
      )
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        throw new ImportFailure('exists')
      }
      throw new ImportFailure(failureCode(error, 'attachment'))
    }
  }
  if (command !== 'page') {
    throw new ImportFailure('archive')
  }
  const page = await readPage(owner, directory, input)
  if (indexAt(base).activeProfileId !== current) {
    throw new ImportFailure('expired')
  }
  return page
}

export async function importCommand(
  owner: WebContents,
  action: unknown,
  arg: unknown,
  input: unknown
): Promise<ImportResponse<unknown>> {
  try {
    return { ok: true, value: await dispatch(owner, action, arg, input) }
  } catch (error) {
    return { ok: false, reason: failures[failureCode(error)] }
  }
}
