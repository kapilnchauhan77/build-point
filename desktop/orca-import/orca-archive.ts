/** Only plain display data crosses the privileged desktop boundary. */
export type ImportedAccount = { provider: string; label: string }

export type ImportReport = {
  projects: number
  paths: string[]
  folders: number
  otherProjects: number
  unavailable: string[]
  settings: number
  skippedSettings: number
  providers: string[]
  accounts: ImportedAccount[]
  threads: number
  previews: number
  rooms: number
  messages: number
  attachments: number
  bots: number
  incomplete: number
  unsupported: number
  empty: number
  attachment: number
  unassigned: number
  linked: boolean
  legacy: boolean
  configWarnings: number
}

export type ImportCandidate = {
  id: string
  name: string
  existing?: false
  needsReimport?: boolean
  filteredCopyId?: string
  report: ImportReport
}

// A duplicate only identifies a registered profile. Its import report belongs
// to that profile and must not cross into the active profile's review.
export type ExistingImport = { id: string; name: string; existing: true }

export type ImportPreview = {
  ticket: string
  source: string
  profiles: (ImportCandidate | ExistingImport)[]
  excluded: number
}

export type ImportedThread = {
  id: number
  title: string
  /** Display only inside the archive. Never use for continuation, tabs or receipts. */
  firstPrompt?: string
  project: string
  provider: string
  updatedAt: number
  closed: boolean
  room: boolean
  incomplete: boolean
  count: number
  match?: { message: number; snippet: string }
}

export type ImportedMessage = {
  id: number
  role: 'user' | 'assistant' | 'system' | 'tool'
  text: string
  author: string
  time: number
  part: boolean
  attachments: { id: number; name: string }[]
}

export type ArchiveQuery =
  | { action: 'list'; query: string; offset: number }
  | { action: 'messages'; thread: number; before: number; after?: number; around?: number }

export type ArchivePage =
  | { action: 'list'; results: ImportedThread[]; more: boolean }
  | {
      action: 'messages'
      results: ImportedMessage[]
      more: boolean
      newer?: boolean
      recent?: ImportedMessage[]
    }

export type ImportResponse<T> = { ok: true; value: T } | { ok: false; reason: string }

export type OrcaImportAPI = {
  preview: (browse: boolean) => Promise<ImportResponse<ImportPreview | null>>
  cancel: (ticket: string) => Promise<ImportResponse<null>>
  commit: (ticket: string, selected: string[]) => Promise<ImportResponse<ImportCandidate[]>>
  archive: (findCopy?: boolean) => Promise<ImportResponse<ImportCandidate | null>>
  page: (profile: string, query: ArchiveQuery) => Promise<ImportResponse<ArchivePage>>
  save: (profile: string, attachment: number) => Promise<ImportResponse<boolean>>
}
