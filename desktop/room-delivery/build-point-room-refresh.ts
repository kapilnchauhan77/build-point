import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import { captureRuntimeTargetPairing } from '@/runtime/rpc/environment-revisions/runtime-target-pairing'
import { readBotHostState } from './bot-catalog-snapshot'
import { botHostGeneration } from './bot-host-link-read'
import { botHostTarget } from './bot-hosts'

// A stream can reconnect without a pairing change, or the same id can be paired again.
export function captureLiveRoomHost(hostId: ExecutionHostId): (() => boolean) | undefined {
  if (readBotHostState(hostId) !== 'live') {
    return undefined
  }
  const generation = botHostGeneration(hostId)
  const pairing = captureRuntimeTargetPairing(botHostTarget(hostId))
  return () =>
    readBotHostState(hostId) === 'live' &&
    generation === botHostGeneration(hostId) &&
    pairing.isCurrent()
}

// One outstanding request for this room or host. A steady stream of changes
// must never discard every completed read. Keep one more read for the end of
// the burst and discard pending work when the subscriber goes away.
export function roomRefresh(
  hostId: ExecutionHostId,
  read: (current: () => boolean) => Promise<void>,
  failed: (error: unknown) => void,
  minInterval = 0
): { current: () => boolean; request: () => void; dispose: () => void } {
  let disposed = false
  const sameHost = captureLiveRoomHost(hostId)
  const current = () => !disposed && sameHost?.() === true
  let running = false
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function drain(): void {
    if (!pending || running || timer !== undefined || !current()) {
      return
    }
    pending = false
    running = true
    if (minInterval > 0) {
      timer = setTimeout(() => {
        timer = undefined
        drain()
      }, minInterval)
    }
    void run()
  }

  async function run(): Promise<void> {
    try {
      await read(current)
    } catch (error) {
      if (current() && !pending) {
        failed(error)
      }
    } finally {
      running = false
      drain()
    }
  }

  return {
    current,
    request() {
      if (!disposed) {
        pending = true
        drain()
      }
    },
    dispose() {
      disposed = true
      pending = false
      clearTimeout(timer)
      timer = undefined
    }
  }
}
