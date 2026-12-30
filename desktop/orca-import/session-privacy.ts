import { isPlainRecord } from '#shared/validation/plain-record'
import type { HistoryKey } from './import-types'

// Resolve every link before writing even the first title, group or upload.
// A fork or /clear may carry private content without an ownership stamp of its own.
export class SessionPrivacy {
  private readonly children = new Map<string, Set<string>>()
  private readonly profiles = new Map<string, string>()

  constructor(
    readonly denied: Set<string>,
    private readonly profileFor: (key: HistoryKey) => string | undefined,
    private readonly onReady: () => void
  ) {}

  link(from: unknown, to: unknown) {
    if (typeof from !== 'string' || !from || typeof to !== 'string' || !to || from === to) {
      return
    }
    const set = this.children.get(from) ?? new Set<string>()
    set.add(to)
    this.children.set(from, set)
  }

  observe(id: string, raw: unknown) {
    // Even a retired record can supply evidence for exclusion.
    if (!isPlainRecord(raw)) {
      return
    }
    const command = raw.conversationCommand
    if (isPlainRecord(command) && command.command === 'clear') {
      this.link(id, command.replacementSessionId)
      this.link(command.replacementSessionId, id)
    }
    if (isPlainRecord(raw.forkedFrom)) {
      this.link(raw.forkedFrom.sessionId, id)
    }
  }

  assign(key: HistoryKey) {
    const profile = this.profileFor(key)
    if (profile === undefined) {
      this.denied.add(key.sessionId)
    } else {
      this.profiles.set(key.sessionId, profile)
    }
  }

  finish() {
    for (const [parent, children] of this.children) {
      const source = this.profiles.get(parent)
      if (source) {
        for (const child of children) {
          const target = this.profiles.get(child)
          if (target && source !== target) {
            this.denied.add(child)
          }
        }
      }
    }
    // Set iteration visits new entries too. Each id is processed once,
    // even with long chains, duplicate edges and circular references.
    for (const id of this.denied) {
      for (const child of this.children.get(id) ?? []) {
        this.denied.add(child)
      }
    }
    this.onReady()
  }
}
