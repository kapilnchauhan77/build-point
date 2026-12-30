import { useCallback, useLayoutEffect, useRef, useState, type UIEvent } from 'react'
import type { RoomPage } from '#shared/bots/groups/bot-group-sharing'

function selectionInside(el: HTMLDivElement) {
  const selection = el.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) {
    return null
  }
  return el.contains(selection.anchorNode) && el.contains(selection.focusNode) ? selection : null
}

export function useGuestViewport(latest: RoomPage | undefined, active: boolean) {
  const view = useRef<{ el: HTMLDivElement; scroll: () => void } | null>(null)
  const position = useRef<'following' | 'near' | 'reviewing'>('following')
  const committed = useRef(latest)
  const [reviewing, setReviewing] = useState(false)
  const [reading, setReading] = useState<RoomPage>()
  const page = latest ? (reading ?? latest) : undefined
  const visible = active && !!latest
  const paused = !!reading

  useLayoutEffect(() => {
    committed.current = latest
    if (!visible && paused) {
      setReading(undefined)
    }
    // Preserve follow within the 40px threshold even if the new text fits on the same line.
    if (position.current === 'near') {
      view.current?.scroll()
    }
  }, [latest, visible, paused])

  // A stream replaces the page on each update. Keep observing the same two
  // elements until the log itself changes, pauses, or leaves the foreground.
  const viewport = useCallback(
    (el: HTMLDivElement | null) => {
      if (!visible || !el) {
        return
      }
      let attached = true
      const current = () => attached && el.isConnected
      const scroll = () => {
        if (paused || position.current === 'reviewing' || !current()) {
          return
        }
        const height = el.clientHeight
        if (!height) {
          return
        }
        position.current = 'following'
        const end = el.scrollHeight
        if (el.scrollTop + height < end) {
          el.scrollTop = end
        }
      }
      view.current = { el, scroll }
      // Keep the selected text node intact until the reader releases the selection.
      const changed = () => {
        if (!current()) {
          return
        }
        const snapshot = selectionInside(el) ? committed.current : undefined
        setReading((held) => (snapshot ? (held ?? snapshot) : undefined))
      }
      el.ownerDocument.addEventListener('selectionchange', changed)
      const observer = paused ? null : new ResizeObserver(scroll)
      observer?.observe(el)
      if (el.firstElementChild) {
        observer?.observe(el.firstElementChild)
      }
      scroll()
      return () => {
        attached = false
        if (view.current?.scroll === scroll) {
          view.current = null
        }
        observer?.disconnect()
        el.ownerDocument.removeEventListener('selectionchange', changed)
      }
    },
    [visible, paused]
  )

  function onScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget
    if (view.current?.el !== el || !el.isConnected) {
      return
    }
    const height = el.clientHeight
    if (!height) {
      return
    }
    const gap = el.scrollHeight - el.scrollTop - height
    position.current = gap >= 40 ? 'reviewing' : gap > 1 ? 'near' : 'following'
    setReviewing(position.current === 'reviewing')
  }

  function jump() {
    const current = view.current
    if (current?.el.isConnected) {
      selectionInside(current.el)?.removeAllRanges()
    }
    setReading(undefined)
    setReviewing(false)
    position.current = 'following'
    current?.scroll()
  }

  return { viewport, onScroll, reviewing: reviewing || paused, jump, page }
}
