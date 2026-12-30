import type { RoomClient } from '@/web/room/room-client'
import { EndedInvitation, RoomBusy, waitForRetry } from '@/web/room/room-client'

export type DockBridge = NonNullable<Window['buildPointDock']>

export function dockClient(bridge: DockBridge, handle: string): RoomClient {
  let closed = false
  let sequence = 0
  let nextPostAt = 0
  function forget() {
    if (!closed) {
      closed = true
      bridge.leave(handle)
    }
  }
  return {
    retry: null,
    forget,
    async visit(input, signal) {
      if (closed) throw new EndedInvitation()
      if (input.kind === 'post' && nextPostAt > performance.now()) {
        await waitForRetry(Math.ceil(nextPostAt - performance.now()), signal)
      }
      signal.throwIfAborted()
      if (closed) throw new EndedInvitation()
      const id = ++sequence
      const cancel = () => bridge.cancel(handle, id)
      signal.addEventListener('abort', cancel, { once: true })
      try {
        const reply = await bridge.visit(handle, id, input)
        signal.throwIfAborted()
        if (reply.status === 403 || closed) {
          forget()
          throw new EndedInvitation()
        }
        if (reply.status === 429) throw new RoomBusy(reply.retryMs)
        if (reply.status !== 200) throw new Error('Room unavailable')
        if (input.kind === 'post') {
          nextPostAt = performance.now() + Math.min(1000, reply.result.nextPostMs ?? 0)
        }
        return reply.result
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    }
  }
}
