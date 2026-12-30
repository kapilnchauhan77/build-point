import { readFileSync } from 'node:fs'

export function prepareRoomDelivery({ edit, write }) {
  edit('src/main/bots/core/bot-change-notices.ts', [
    ['  private timer: ReturnType<typeof setTimeout>', `  private roomChanges?: BotChangeNotices
  private delayedRooms?: PendingBotChanges
  private disposed = false
  private timer: ReturnType<typeof setTimeout>`],
    ['    this.enqueue(scope)', `    // Batch room invalidations separately so they never consume the owner's urgent notification.
    if (scope.kinds?.length === 1 && scope.kinds[0] === 'groups' && scope.groupIds?.length) {
      this.roomChanges ??= new BotChangeNotices({
        ...this.deps,
        delayMs: Math.min(125, this.deps.delayMs ?? BOT_CHANGE_NOTICE_DELAY_MS),
        emit: (notice) => this.sendRooms(notice)
      })
      this.roomChanges.enqueue(scope)
      return
    }
    this.enqueue(scope)`],
    ['  private enqueue(scope: BotChangeScope): void {', `  private sendRooms(scope: BotChangeScope): void {
    // A slow badge count must not release a burst of identical refresh requests.
    if (!this.sending) {
      this.deps.emit(scope)
      return
    }
    if (this.delayedRooms) {
      addBotChange(this.delayedRooms, scope)
      return
    }
    const pending = pendingBotChanges()
    this.delayedRooms = pending
    addBotChange(pending, scope)
    void this.sending
      .then(() => {
        if (this.delayedRooms === pending) {
          this.delayedRooms = undefined
          this.deps.emit(botChangeNotice(pending))
        }
      })
      .catch((error: unknown) => console.warn('[bots] sending a room change failed', error))
  }

  private enqueue(scope: BotChangeScope): void {`],
    ['      .then((needsYou) => this.deps.emit(needsYou ? { ...scope, needsYou } : scope))',
      `      .then((needsYou) => {
        if (!this.disposed) {
          this.deps.emit(needsYou ? { ...scope, needsYou } : scope)
        }
      })`],
    ['    this.pending ??= pendingBotChanges()', `    if (this.disposed) {
      return
    }
    this.pending ??= pendingBotChanges()`],
    ['    if (!this.deps.hasBots()) {', '    if (this.disposed || !this.deps.hasBots()) {'],
    ['  dispose(): void {', `  dispose(): void {
    this.disposed = true
    this.delayedRooms = undefined
    this.roomChanges?.dispose()
    this.roomChanges = undefined`]
  ])
  write(
    'src/renderer/src/lib/build-point-room-refresh.ts',
    readFileSync(new URL('./build-point-room-refresh.ts', import.meta.url), 'utf8')
  )
  const groups = 'src/renderer/src/components/bots/groups/'
  edit(groups + 'use-bot-group-composer-room.tsx', [
    ['  const [error, setError] = useState<string | null>(null)', `  // An incoming reply says nothing about whether our post succeeded.
  const [postError, setError] = useState<string | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const error = postError ?? readError`],
    ['subscribeRuntimeHostContactRegained(environmentId, () => setError(null))', `subscribeRuntimeHostContactRegained(environmentId, () => {
            setError(null)
            setReadError(null)
          })`],
    ['  return { notices, setError }', '  return { notices, setError, setReadError }']
  ])
  edit(groups + 'BotGroupChat.tsx', [
    ['{ notices, setError } = useBotGroupRoomNotices(', '{ notices, setError, setReadError } = useBotGroupRoomNotices('],
    ['    isVisible,\n    setError\n  )', '    isVisible,\n    setReadError\n  )']
  ])
  edit(groups + 'use-bot-group-transcript.ts', [
    ["import { onBotsChanged }", `import { roomRefresh } from '@/lib/build-point-room-refresh'
import { onBotsChanged }`],
    ['    let closed = false\n', ''],
    [`    earlier.current = earlierBotGroupPage(
      readRoom,
      apply,
      (error) => setError(botErrorText(error)),
      () => !closed
    )
    let request = 0
    const read = () => {
      const current = ++request
      void readBotGroupTranscript(
        readRoom,
        roomData(),
        undefined,
        () => !closed && request === current
      )
        .then((page) => {
          if (!closed && request === current) {
            apply({ kind: 'recent', page })
            setError(null)
          }
        })
        .catch((error: unknown) => !closed && setError(botErrorText(error)))
    }
    read()`, `    const open = () => {
      const failed = (error: unknown) => setError(botErrorText(error))
      const refresh = roomRefresh(
        hostId,
        async (current) => {
          const page = await readBotGroupTranscript(readRoom, roomData(), undefined, current)
          if (current()) {
            apply({ kind: 'recent', page })
            setError(null)
          }
        },
        failed
      )
      earlier.current = earlierBotGroupPage(readRoom, apply, failed, refresh.current)
      return refresh
    }
    let latest = open()
    latest.request()`],
    ['          read()', `          if (!latest.current()) {
            latest.dispose()
            awaited.current = null
            latest = open()
          }
          latest.request()`],
    ['      closed = true', '      latest.dispose()']
  ])
  edit('src/renderer/src/lib/bot-group-list.ts', [
    ["import { onBotsChanged }", `import type { BotChangeScope } from '#shared/bots/core/bot-change-scope'
import { captureLiveRoomHost, roomRefresh } from './build-point-room-refresh'
import { onBotsChanged }`],
    ['  let publishedGroups: readonly BotGroup[] | undefined', `  // A user opening a room may join this read after the sidebar unsubscribes.
  const current = captureLiveRoomHost(hostId)
  let publishedGroups: readonly BotGroup[] | undefined`],
    ['      const result = await waitForPromiseWithSignal(', `      if (current && !current()) {
        return
      }
      const result = await waitForPromiseWithSignal(`],
    ['      if (requests.get(hostId) === read) {\n        // A list read',
      '      if (requests.get(hostId) === read && (!current || current())) {\n        // A list read'],
    ['let stopListening: (() => void) | null = null', `const updates = new Map<ExecutionHostId, ReturnType<typeof roomRefresh>>()
let stopListening: (() => void) | null = null`],
    ['      stopListening = null', `      stopListening = null
      updates.forEach((update) => update.dispose())
      updates.clear()`],
    [`function refresh(hostId: ExecutionHostId): void {
  void refreshBotHostGroups(hostId).catch(console.error)
}`, `function refresh(hostId: ExecutionHostId, scope?: BotChangeScope): void {
  // Fast transcript updates do not need a complete sidebar lookup each time.
  // Opening a room, reordering or changing the roster stays immediate.
  const rooms = scope?.groupIds ?? scope?.receivedGroupIds
  let update = updates.get(hostId)
  if (scope?.kinds?.length !== 1 || scope.kinds[0] !== 'groups' || !rooms?.length) {
    update?.dispose()
    updates.delete(hostId)
    void refreshBotHostGroups(hostId).catch(console.error)
    return
  }
  if (!update?.current()) {
    update?.dispose()
    update = roomRefresh(hostId, () => refreshBotHostGroups(hostId), console.error, 500)
    updates.set(hostId, update)
  }
  update.request()
}`]
  ])
  edit('src/renderer/src/web/room/RoomGuest.tsx', [
    ["import { useLayoutEffect, useState } from 'react'", `import { memo, useLayoutEffect, useState } from 'react'
import { structuralValuesEqual } from '#shared/collections/structural-value-equality'`],
    ['function Post({ line }', 'function RoomPost({ line }'],
    ['type RoomDock = {', `// Each snapshot clones even the rows that did not change.
const Post = memo(RoomPost, (previous, next) => structuralValuesEqual(previous.line, next.line))

type RoomDock = {`]
  ])
}
