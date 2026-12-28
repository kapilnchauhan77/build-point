import type { NativeChatLineDecoder } from '../../../../native-chat/transcript-decoding/transcript-decoded-line'

type Frame = Record<string, unknown>

function frame(value: unknown): Frame | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Frame) : undefined
}

function hidden(row: Frame): boolean {
  return (
    row.isMeta === true ||
    row.isSynthetic === true ||
    row.isSidechain === true ||
    row.isCompactSummary === true ||
    row.parent_tool_use_id != null ||
    row.hidden === true ||
    row.visibility === 'private' ||
    row.visibility === 'hidden' ||
    row.display === false
  )
}

const textTypes = new Set(['text', 'Text', 'input_text', 'output_text'])

function prose(value: unknown, muse: boolean): boolean {
  if (typeof value === 'string') {
    return !value.trimStart().startsWith('<bash-input>')
  }
  const part = frame(value)
  if (!part || typeof part.text !== 'string' || hidden(part)) {
    return false
  }
  if (part.text.trimStart().startsWith('<bash-input>')) {
    return false
  }
  // Muse also uses { text } without a kind in user intent records.
  const tags = [part.type, part.kind].filter((tag) => tag !== undefined)
  return (
    (muse || tags.length > 0) &&
    tags.every((tag) => typeof tag === 'string' && textTypes.has(tag)) &&
    !('thinking' in part || 'reasoning' in part || 'signature' in part)
  )
}

// Some provider decoders flatten private blocks into ordinary text, even
// inside a single assistant message with a visible reply. Project the raw
// content arrays before that distinction is lost. Never edit the source file.
function publicLine(line: string, allowFrame: boolean): string | null {
  const row = frame(JSON.parse(line))
  if (!row || hidden(row)) {
    return null
  }
  const message = frame(row.message)
  const payload = frame(row.payload)
  const item = frame(payload?.item)
  const data = frame(row.data)
  const event = frame(payload?.event)
  const attachment = frame(row.attachment)
  if ([message, payload, item, data, event, attachment].some((part) => part && hidden(part))) {
    return null
  }

  let changed = false
  function project(container: Frame | undefined, key: string) {
    if (!container) {
      return
    }
    const parts = container[key]
    if (typeof parts === 'string' && parts.trimStart().startsWith('<bash-input>')) {
      container[key] = ''
      changed = true
      return
    }
    if (!Array.isArray(parts)) {
      return
    }
    const visible = parts.filter((part) => prose(part, key === 'refill_blocks'))
    if (visible.length !== parts.length) {
      container[key] = visible
      changed = true
    }
  }
  project(row, 'content')
  project(message, 'content')
  project(attachment, 'prompt')
  project(payload, 'content')
  project(item, 'content')
  project(payload, 'refill_blocks')

  // A retained Muse frame wraps one level of independently encoded records.
  if (allowFrame && !payload && Array.isArray(row.children)) {
    for (const child of row.children) {
      const entry = frame(child)
      if (!entry || typeof entry.record_json !== 'string') {
        continue
      }
      let next = null
      try {
        if (!hidden(entry)) {
          next = publicLine(entry.record_json, false)
        }
      } catch {
        // A corrupt child is omitted without dropping its valid siblings.
      }
      if (next !== entry.record_json) {
        entry.record_json = next
        changed = true
      }
    }
  }
  return changed ? JSON.stringify(row) : line
}

// The worker cache keys on decoder identity. Reuse a distinct variant per
// provider so owner pages never satisfy guest reads or vice versa.
const variants = new WeakMap<NativeChatLineDecoder, NativeChatLineDecoder>()

export function forThreadGuest(decode: NativeChatLineDecoder): NativeChatLineDecoder {
  const cached = variants.get(decode)
  if (cached) {
    return cached
  }
  const guest: NativeChatLineDecoder = (line, id) => {
    let projected: string | null
    try {
      projected = publicLine(line, true)
    } catch {
      // An incomplete append or malformed frame has no safe guest version.
      return null
    }
    return projected === null ? null : decode(projected, id)
  }
  variants.set(decode, guest)
  return guest
}

// OMP appends a tree to one file. The initial JSONL reader visits complete
// lines newest first. Require an unbroken chain all the way to the matching
// session header, including tool and hidden rows. Each scan owns its decoder.
export function linearOmpScan(sessionId: string, limit: number) {
  const seen = new Set<string>()
  let expected: string | null | undefined
  let complete = false
  let omitted = false
  let emitted = 0
  let bytes = 0
  function invalid(): never {
    throw new Error('Cannot verify a single OMP transcript branch')
  }
  function project(decode: NativeChatLineDecoder): NativeChatLineDecoder {
    const guest = forThreadGuest(decode)
    return (line, fallbackId) => {
      bytes += Buffer.byteLength(line)
      if (complete || bytes > 8 * 1024 * 1024 || seen.size > 4096) {
        invalid()
      }
      const row = frame(JSON.parse(line))
      if (!row) {
        invalid()
      }
      const { id, parentId } = row
      if (row.type === 'session') {
        if (id !== sessionId || expected !== null) {
          invalid()
        }
        complete = true
        return null
      }
      if (
        typeof id !== 'string' ||
        !id ||
        seen.has(id) ||
        (expected !== undefined && id !== expected) ||
        (parentId !== null && (typeof parentId !== 'string' || !parentId))
      ) {
        invalid()
      }
      seen.add(id)
      expected = parentId
      if (emitted >= limit) {
        omitted = true
        return null
      }
      const decoded = guest(line, fallbackId)
      if (decoded) {
        emitted++
      }
      return decoded
    }
  }
  return { project, complete: () => complete, limited: () => omitted }
}
