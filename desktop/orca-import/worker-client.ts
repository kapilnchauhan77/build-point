import { spawnWorkerThread } from '../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveMainBundleDir,
  resolveWorkerThreadEntryPath
} from '../worker-threads/worker-thread-entry-path'
import { ImportFailure } from './import-errors'
import type { ImportJob, Prepared, PreviewJob, WorkerReply } from './import-contract'
import type { ArchivePage } from '#shared/build-point/orca-archive'

export function runImportWorker(job: PreviewJob, signal?: AbortSignal): Promise<Prepared>
export function runImportWorker(job: Extract<ImportJob, { action: 'verify' }>): Promise<null>
export function runImportWorker(job: Extract<ImportJob, { action: 'query' }>): Promise<ArchivePage>
export function runImportWorker(job: ImportJob, signal?: AbortSignal) {
  return new Promise<Prepared | ArchivePage | null>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ImportFailure('expired'))
      return
    }
    const path = resolveWorkerThreadEntryPath(
      currentWorkerEntryLayout(resolveMainBundleDir(__dirname)),
      'build-point-import-entry.js'
    )
    const worker = spawnWorkerThread(path, {
      name: 'build-point-import',
      workerData: job,
      execArgv: []
    })
    let reply: WorkerReply | undefined
    let failed = false
    let stopping = false
    // The caller owns staging files. An abort requests termination, but only exit releases them.
    const terminate = () => {
      if (stopping) {
        return
      }
      stopping = true
      failed = true
      void worker.terminate().catch(() => {})
    }
    const timer = setTimeout(terminate, job.action === 'preview' ? 600000 : 60000)
    worker.once('message', (value: WorkerReply) => {
      reply = value
    })
    worker.once('error', () => {
      failed = true
    })
    worker.once('exit', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', terminate)
      if (signal?.aborted) {
        reject(new ImportFailure('expired'))
      } else if (failed || code !== 0 || !reply) {
        reject(new ImportFailure('failed'))
      } else if (reply.ok) {
        resolve(reply.result)
      } else {
        reject(new ImportFailure(reply.code))
      }
    })
    if (signal?.aborted) {
      terminate()
    } else {
      signal?.addEventListener('abort', terminate, { once: true })
    }
  })
}
