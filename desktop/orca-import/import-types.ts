export type HistoryKey = {
  sessionId: string
  workspaceId: string
  executionHostId: string
  wslDistro: string | null
}

export type HistoryHead = HistoryKey & {
  title: string
  provider: string
  updatedAt: number
  createdAt: number
  closed: boolean
  forkedFrom?: string
}

export type HistoryLine = {
  role: 'user' | 'assistant' | 'system' | 'tool'
  text: string
  author?: string
  time?: number
  attachments?: { uploadId: string; name: string }[]
}

export type HistorySink = {
  accepts(key: HistoryKey): boolean
  start(head: HistoryHead): void
  append(line: HistoryLine): void
  warn(code: 'incomplete' | 'unsupported' | 'empty' | 'attachment'): void
}
