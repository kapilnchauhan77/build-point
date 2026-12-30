import { parentPort, workerData } from 'node:worker_threads'
import type { ImportJob, JobResult, WorkerReply } from './import-contract'
import { failureCode } from './import-errors'
import { verifyInput } from './read-snapshot'

async function run(job: ImportJob): Promise<JobResult> {
  switch (job.action) {
    case 'verify':
      verifyInput(job.fence)
      return null
    case 'query':
      return (await import('./archive-store')).archivePage(job.directory, job.query)
    case 'preview':
      return (await import('./prepare-import')).prepareImport(job)
  }
}

const job: ImportJob = workerData
run(job).then(
  (result) => parentPort?.postMessage({ ok: true, result } satisfies WorkerReply),
  (error) =>
    parentPort?.postMessage({
      ok: false,
      code: failureCode(error, job.action === 'query' ? 'archive' : 'failed')
    } satisfies WorkerReply)
)
