import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { DockRoom } from '#shared/build-point/room-dock'

const ThreadDock = lazyWithRetry(() => import('./ThreadDock'), { reloadKey: 'build-point-dock' })

export function ThreadDockMount() {
  const profile = useAppStoreKey('activeOrcaProfileId')
  const bridge = window.buildPointDock
  return bridge && profile ? (
    <JoinedThreads key={profile} profile={profile} bridge={bridge} />
  ) : null
}

function JoinedThreads({
  profile,
  bridge
}: {
  profile: string
  bridge: NonNullable<Window['buildPointDock']>
}) {
  const [handles, setHandles] = useState<string[]>([])
  const [selected, select] = useState<string | null>(null)
  const owned = useRef(new Set<string>())

  useEffect(() => {
    const current = owned.current
    let disposed = false
    function open({ handle, profile: owner }: DockRoom) {
      if (disposed || owner !== profile) return
      if (!current.has(handle)) {
        current.add(handle)
        setHandles([...current])
      }
      select(handle)
    }
    const unsubscribe = bridge.subscribe(open)
    // Catch the menu action if it arrived before startup finished mounting the shell.
    void bridge
      .pending()
      .then((rooms) => rooms.forEach(open))
      .catch(() => {})
    return () => {
      disposed = true
      unsubscribe()
      for (const handle of current) bridge.leave(handle)
      current.clear()
    }
  }, [profile, bridge])

  const leave = useCallback(
    (handle: string) => {
      if (!owned.current.delete(handle)) return
      bridge.leave(handle)
      const remaining = [...owned.current]
      setHandles(remaining)
      select((old) => (old === handle ? (remaining.at(-1) ?? null) : old))
    },
    [bridge]
  )

  if (!handles.length) return null
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="build-point.dock"
      surface="page"
      resetKey={profile}
      title="Couldn’t display this thread."
      description="Retry to reconnect to the shared conversation."
    >
      <Suspense
        fallback={
          <p role="status" className="p-3 text-xs text-muted-foreground">
            Opening thread…
          </p>
        }
      >
        <ThreadDock
          handles={handles}
          selected={selected}
          select={select}
          leave={leave}
          bridge={bridge}
        />
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )
}
