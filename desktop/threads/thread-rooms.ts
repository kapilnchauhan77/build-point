import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  BotGroupLinks,
  ROOM_TEXT_LIMIT,
  type RoomLine,
  type RoomLink,
  type RoomPage,
  type RoomVisit,
  type RoomVisitResult
} from '#shared/bots/groups/bot-group-sharing'
import type { ProjectThreadLinksResult, ProjectThreadTarget } from '#shared/build-point/thread'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { ThreadStore, type ThreadGrant } from './thread-store'

type Entry = {
  role: 'user' | 'assistant'
  text: string
  at?: number
  sequence?: number
  sequenceIndex?: number
  operationId?: string
  status?: RoomLine['replies'][number]['status']
}
type Thread = {
  fence: string
  agent: string
  read(): Promise<{ entries: Entry[]; working: boolean; limited: boolean }>
  post?(text: string, operationId: string, grantId: string, check: () => void): Promise<void>
  newThreadOperation?(): string
  watch?(wake: () => void, live: () => void): () => void
}
type Resolve = (target: ProjectThreadTarget) => Promise<Thread>
type Context = {
  accepting: () => boolean
  signal: AbortSignal
  track: (work: () => Promise<void>) => Promise<void>
}
type Visitor = {
  seen: number
  next: number
  nextPost: number
  active: number
  follow?: { version: string; interval: number }
}

const identifier = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^\P{Cc}+$/u)
const Selection = z.strictObject({
  kind: z.enum(['chat', 'terminal']),
  id: identifier,
  workspace: identifier,
  title: z
    .string()
    .max(4096)
    .transform((text) => text.replace(/\s+/g, ' ').trim().slice(0, 160) || 'Thread'),
  agent: identifier.optional(),
  provider: identifier.optional(),
  pane: identifier.optional()
})
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const key = (text: string) => Number.parseInt(hash(text).slice(0, 12), 16) + 1
const scopeOf = (target: ProjectThreadTarget) =>
  hash(JSON.stringify([target.kind, target.workspace, target.id]))
const guestPrefix = (name: string) => `[Guest · ${name}] `
const authorKey = (operation: string, name: string) => hash(JSON.stringify([operation, name]))
const MAX_LINES = 48
const VISIT_INTERVAL_MS = 400
// A small active thread can refresh up to eight times per second. Larger
// histories, more readers and slower machines reduce that frequency.
const LIVE_INTERVAL_MS = 125
const ONLINE_MS = 15_000
const hosts = new WeakMap<OrcaRuntimeService, ThreadRooms>()

export class ThreadRequestError extends Error {
  constructor(
    readonly status: 403 | 409 | 429 | 503,
    readonly retryMs = 500
  ) {
    super('Thread request unavailable')
  }
}

export function threadRoomsFor(runtime: OrcaRuntimeService) {
  return hosts.get(runtime)
}

export function registerThreadRooms(
  runtime: OrcaRuntimeService,
  profile: string,
  origin: () => string | null,
  resolve: Resolve
) {
  const rooms = new ThreadRooms(profile, origin, resolve)
  hosts.get(runtime)?.stop()
  hosts.set(runtime, rooms)
  return () => {
    if (hosts.get(runtime) === rooms) {
      hosts.delete(runtime)
    }
    rooms.stop()
  }
}

class ThreadRooms {
  private storage?: ThreadStore
  private stopped = false
  private readonly visitors = new Map<string, Visitor>()
  private readonly waiting = new Map<string, Set<() => void>>()

  constructor(
    private readonly profile: string,
    private readonly origin: () => string | null,
    private readonly resolve: Resolve
  ) {}

  private get store() {
    if (this.stopped) {
      throw new ThreadRequestError(503)
    }
    return (this.storage ??= new ThreadStore(this.profile))
  }

  has(id: string) {
    return (
      !this.stopped &&
      (this.storage || existsSync(join(this.profile, 'thread-sharing', 'links.sqlite'))) &&
      Boolean(this.store.get(id))
    )
  }

  private wake(fence: string) {
    this.waiting.get(fence)?.forEach((wake) => wake())
  }

  stop() {
    if (this.stopped) {
      return
    }
    this.stopped = true
    this.waiting.forEach((callbacks) => callbacks.forEach((wake) => wake()))
    this.waiting.clear()
    this.visitors.clear()
    this.storage?.close()
  }

  private link(grant: ThreadGrant): RoomLink {
    const { id, name, role, expiresAt } = grant
    const visitor = this.visitors.get(id)
    return { id, name, role, expiresAt, online: !!visitor && Date.now() - visitor.seen < ONLINE_MS }
  }

  async links(selection: unknown, command: unknown): Promise<ProjectThreadLinksResult> {
    const target = Selection.parse(selection)
    const { action } = BotGroupLinks.parse({ groupId: 'desktop', action: command })
    const scope = scopeOf(target)
    const thread = await this.resolve(target).catch(() => null)
    const localOrigin = this.origin()
    const fence = thread?.fence ?? ''
    const revision = thread ? key(scope + fence) : 0
    const canContribute =
      target.kind === 'chat' && Boolean(thread?.post && thread.newThreadOperation)
    const unavailable = !thread
      ? target.kind === 'chat'
        ? 'Open this local thread and send its first message before sharing. Linked or deleted chats cannot be shared.'
        : target.agent === 'omp'
          ? 'Share requires a complete local OMP transcript with a single branch.'
          : 'Start a local agent in this terminal and wait for a supported transcript to appear.'
      : !localOrigin
        ? 'Free the sharing port and restart Build Point to create a link.'
        : undefined
    const matching = () => this.store.matching(scope, fence)
    let invitation: string | undefined
    if (action.kind === 'revoke') {
      const grant = matching().find((row) => row.id === action.id)
      if (grant) {
        this.store.revoke(grant)
        this.visitors.delete(grant.id)
        this.wake(grant.fence)
      }
    } else if (action.kind === 'create') {
      if (
        !thread ||
        !fence ||
        !localOrigin ||
        action.origin !== localOrigin ||
        action.revision !== revision ||
        (action.role === 'contributor' && !canContribute)
      ) {
        throw new Error('Refresh the thread before creating a link.')
      }
      const existing = matching()
      const normalized = (value: string) => value.normalize('NFKC').toLowerCase()
      if (
        existing.length >= 32 ||
        existing.some((row) => normalized(row.name) === normalized(action.name))
      ) {
        throw new Error('Use a different guest name or revoke an existing link.')
      }
      const secret = randomBytes(32).toString('base64url')
      const id = randomUUID()
      this.store.add({
        id,
        name: action.name,
        role: action.role,
        digest: hash(secret),
        origin: localOrigin,
        target: JSON.stringify(target),
        scope,
        fence,
        expiresAt: Date.now() + action.hours * 3_600_000
      })
      invitation = `${localOrigin}/web-index.html?room=${id}#${secret}`
    }
    return {
      links: matching().map((row) => this.link(row)),
      localOrigin,
      revision,
      canContribute,
      ...(invitation ? { invitation } : {}),
      ...(unavailable ? { unavailable } : {})
    }
  }

  private admit(grant: ThreadGrant, input: RoomVisit) {
    const now = Date.now()
    for (const [id, visitor] of this.visitors) {
      if (!visitor.active && now - visitor.seen > ONLINE_MS) {
        this.visitors.delete(id)
      }
    }
    const visitor: Visitor = this.visitors.get(grant.id) ?? {
      seen: now,
      next: now,
      nextPost: 0,
      active: 0
    }
    if (visitor.active >= 3 || visitor.next - now > 3500) {
      throw new ThreadRequestError(429)
    }
    const joined = now - visitor.seen >= ONLINE_MS || !this.visitors.has(grant.id)
    // Only the next long poll from the same live tail earns the faster rate.
    // A post, arbitrary snapshot or replay of a consumed cursor pays full cost.
    let interval = VISIT_INTERVAL_MS
    if (
      visitor.follow &&
      input.kind === 'read' &&
      input.waitForChange &&
      input.before === undefined &&
      input.version === visitor.follow.version
    ) {
      interval = visitor.follow.interval
      delete visitor.follow
    }
    visitor.active++
    visitor.next = Math.max(now, visitor.next) + interval
    visitor.seen = now
    this.visitors.set(grant.id, visitor)
    if (joined) {
      this.wake(grant.fence)
    }
    return { visitor, interval }
  }

  private async post(
    thread: Thread,
    grant: ThreadGrant,
    input: Extract<RoomVisit, { kind: 'post' }>,
    visitor: Visitor,
    context: Context,
    check: () => void
  ) {
    if (grant.role !== 'contributor' || !thread.post || !thread.newThreadOperation) {
      throw new ThreadRequestError(403)
    }
    if (input.targets.length || input.text.startsWith('/') || input.text.includes('\0')) {
      throw new ThreadRequestError(409)
    }
    const { post, newThreadOperation } = thread
    const fingerprint = hash(input.text)
    await context.track(async () => {
      check()
      const prior = this.store.receipt(grant.id, input.messageId)
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          throw new ThreadRequestError(409)
        }
        if (!prior.sent) {
          // A crash after admission but before the acknowledgement must never
          // start another turn. Only the exact published operation proves success.
          const { entries } = await thread.read()
          check()
          if (
            !entries.some((entry) => entry.role === 'user' && entry.operationId === prior.operation)
          ) {
            throw new ThreadRequestError(409)
          }
          this.store.confirm(prior.operation)
        }
        return
      }
      const now = Date.now()
      if (visitor.nextPost > now) {
        throw new ThreadRequestError(429, visitor.nextPost - now)
      }
      const operation = newThreadOperation()
      visitor.nextPost = now + 750
      this.store.reserve(
        grant,
        input.messageId,
        operation,
        fingerprint,
        authorKey(operation, grant.name)
      )
      try {
        await post(guestPrefix(grant.name) + input.text, operation, grant.id, check)
      } catch (error) {
        if (error instanceof ThreadRequestError) {
          throw error
        }
        throw new ThreadRequestError(409)
      } finally {
        this.wake(grant.fence)
      }
      if (!this.stopped) {
        this.store.confirm(operation)
      }
    })
  }

  private page(
    grant: ThreadGrant,
    target: ProjectThreadTarget,
    thread: Thread,
    snapshot: Awaited<ReturnType<Thread['read']>>,
    before?: number
  ): RoomPage {
    const { entries, working } = snapshot
    const ids = entries.map((entry, index) =>
      key(JSON.stringify([entry.sequence ?? index, entry.sequenceIndex, entry.role, entry.at]))
    )
    const cursor = before === undefined ? entries.length : ids.indexOf(before)
    const end = cursor === -1 ? entries.length : cursor
    const start = Math.max(0, end - MAX_LINES)
    let limited = snapshot.limited || cursor < 0
    const lines = entries.slice(start, end).map((entry, index): RoomLine => {
      const sequence = ids[start + index]
      const at = entry.at ?? 0
      const agent = entry.role === 'assistant'
      const prefix =
        !agent && entry.operationId && /^\[Guest \u00b7 ([^\]\r\n]{1,48})\] /u.exec(entry.text)?.[1]
      const name =
        prefix &&
        entry.operationId &&
        this.store.authored(grant.fence, authorKey(entry.operationId, prefix))
          ? prefix
          : undefined
      let text = name ? entry.text.slice(guestPrefix(name).length) : entry.text
      if (text.length > ROOM_TEXT_LIMIT) {
        text = `${text.slice(0, ROOM_TEXT_LIMIT)}…`
        limited = true
      }
      if (agent) {
        return {
          sequence,
          at,
          speaker: 'agent',
          text: '',
          replies: [{ name: thread.agent, text, status: entry.status ?? 'completed' }]
        }
      }
      return { sequence, at, speaker: name ? 'guest' : 'host', name, text, replies: [] }
    })
    return {
      title: target.title,
      agents: [],
      lines,
      before: start ? ids[start] : null,
      thread: { agent: thread.agent, working, limited, readOnly: !thread.post }
    }
  }

  // Arm the journal observer before reading the snapshot. This closes the gap
  // in which the next reply could otherwise be missed until the next poll.
  private follow(
    grant: ThreadGrant,
    thread: Thread,
    signal: AbortSignal,
    tail: boolean,
    interval: number
  ) {
    const callbacks = this.waiting.get(grant.fence) ?? new Set<() => void>()
    let wake!: () => void
    const changed = new Promise<void>((resolve) => {
      wake = resolve
    })
    // A provider can emit many appends in one visit. Keep only a wakeup, never the text.
    const next = Date.now() + interval
    let liveTimer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = thread.watch?.(wake, () => {
      if (tail && !liveTimer) {
        liveTimer = setTimeout(wake, Math.max(0, next - Date.now()))
      }
    })
    callbacks.add(wake)
    this.waiting.set(grant.fence, callbacks)
    signal.addEventListener('abort', wake, { once: true })
    if (signal.aborted) {
      wake()
    }
    const timer = setTimeout(
      wake,
      Math.min(thread.watch ? 3500 : 1200, grant.expiresAt - Date.now())
    )
    return {
      changed,
      dispose: () => {
        clearTimeout(timer)
        clearTimeout(liveTimer)
        callbacks.delete(wake)
        if (!callbacks.size) {
          this.waiting.delete(grant.fence)
        }
        signal.removeEventListener('abort', wake)
        unsubscribe?.()
      }
    }
  }

  async visit(
    id: string,
    secret: string,
    origin: string,
    input: RoomVisit,
    context: Context
  ): Promise<RoomVisitResult> {
    const digest = Buffer.from(hash(secret))
    const access = () => {
      if (this.stopped || context.signal.aborted || !context.accepting()) {
        throw new ThreadRequestError(503)
      }
      const current = this.store.get(id)
      if (
        !current ||
        current.origin !== origin ||
        origin !== this.origin() ||
        !timingSafeEqual(digest, Buffer.from(current.digest))
      ) {
        throw new ThreadRequestError(403)
      }
      return current
    }
    const grant = access()
    const target = Selection.parse(JSON.parse(grant.target))
    const { visitor, interval } = this.admit(grant, input)
    const open = async () => {
      const thread = await this.resolve(target).catch(() => null)
      access()
      if (!thread || grant.fence !== thread.fence || scopeOf(target) !== grant.scope) {
        throw new ThreadRequestError(403)
      }
      return thread
    }
    const result = async (thread: Thread) => {
      const started = performance.now()
      const snapshot = await thread.read()
      access()
      const page = this.page(
        grant,
        target,
        thread,
        snapshot,
        input.kind === 'read' ? input.before : undefined
      )
      const online = this.store
        .matching(grant.scope, grant.fence)
        .filter((row) => row.fence === grant.fence && this.link(row).online)
        .map((row) => row.name)
      const encoded = JSON.stringify([page, online])
      const version = hash(encoded)
      if (input.kind === 'read' && input.before === undefined && version !== input.version) {
        // Retain only a digest and cadence. Never cache a journal, message
        // or permission. Large or expensive snapshots retain the old rate.
        if (thread.watch && page.thread?.working && !snapshot.limited) {
          visitor.follow = {
            version,
            interval: Math.min(
              VISIT_INTERVAL_MS,
              Math.max(
                LIVE_INTERVAL_MS,
                Math.ceil((1000 * Buffer.byteLength(encoded)) / (192 * 1024)),
                Math.ceil((performance.now() - started) * 8),
                online.length * 100
              )
            )
          }
        } else {
          delete visitor.follow
        }
      }
      return {
        viewer: this.link(grant),
        online,
        version,
        nextPostMs: Math.max(0, visitor.nextPost - Date.now()),
        ...(input.kind === 'read' && input.version === version ? {} : { page })
      }
    }
    try {
      const thread = await open()
      if (input.kind === 'post') {
        await this.post(thread, grant, input, visitor, context, access)
        access()
        return await result(thread)
      }
      if (!input.waitForChange || !input.version) {
        return await result(thread)
      }
      const watch = this.follow(grant, thread, context.signal, input.before === undefined, interval)
      try {
        const initial = await result(thread)
        if (initial.page) {
          return initial
        }
        await watch.changed
        access()
        return await result(await open())
      } finally {
        watch.dispose()
      }
    } finally {
      visitor.active--
    }
  }
}
