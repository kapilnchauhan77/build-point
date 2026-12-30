import type { ArchivePage, ArchiveQuery, ImportCandidate } from '#shared/build-point/orca-archive'
import type { InputFence } from './read-snapshot'
import type { FailureCode } from './import-errors'

export const receipt = 'build-point-import.json'
export type Receipt = { version: 1 | 2; source: string; profile: ImportCandidate }

export type PreviewJob = {
  action: 'preview'
  root: string
  target: string
  stage: string
  known: Receipt[]
  homeConfig?: string
}
export type ImportJob =
  | PreviewJob
  | { action: 'query'; directory: string; query: ArchiveQuery }
  | { action: 'verify'; fence: InputFence }

export type Prepared = {
  root: string
  receipts: Receipt[]
  fence: InputFence
  excluded: number
}
export type JobResult = Prepared | ArchivePage | null
export type WorkerReply = { ok: true; result: JobResult } | { ok: false; code: FailureCode }
