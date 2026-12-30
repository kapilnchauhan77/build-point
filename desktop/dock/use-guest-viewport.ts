import { useCallback, useLayoutEffect, useRef, useState, type UIEvent } from 'react'
import type { RoomPage } from '#shared/bots/groups/bot-group-sharing'

export function useGuestViewport(latest: RoomPage | undefined, active: boolean) {
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [reviewing, setReviewing] = useState(false)
  const [reading, setReading] = useState<RoomPage>()
  const page = latest ? (reading ?? latest) : undefined

  // Keep the selected text node intact until the reader releases the selection.
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el || !active || !latest) {
      setReading(undefined)
      return
    }
    function selectionChanged() {
      const selection = document.getSelection()
      const inside =
        selection &&
        !selection.isCollapsed &&
        selection.rangeCount &&
        el?.contains(selection.anchorNode) &&
        el.contains(selection.focusNode)
      setReading((current) => (inside ? (current ?? latest) : undefined))
    }
    document.addEventListener('selectionchange', selectionChanged)
    return () => document.removeEventListener('selectionchange', selectionChanged)
  }, [active, latest])

  const scrollToEnd = useCallback(() => {
    const el = viewport.current
    if (el && el.clientHeight > 0 && follow.current) el.scrollTop = el.scrollHeight
  }, [])

  useLayoutEffect(() => {
    const el = viewport.current
    if (!el || !active || reading || !page) return
    scrollToEnd()
    const observer = new ResizeObserver(scrollToEnd)
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [active, page, reading, scrollToEnd])

  function onScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget
    if (!active || !el.clientHeight) return
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    setReviewing(!follow.current)
  }

  function jump() {
    const selection = document.getSelection()
    const el = viewport.current
    if (
      selection &&
      !selection.isCollapsed &&
      el?.contains(selection.anchorNode) &&
      el.contains(selection.focusNode)
    ) {
      selection.removeAllRanges()
    }
    setReading(undefined)
    setReviewing(false)
    follow.current = true
    scrollToEnd()
  }
  // A selection also pauses the visible feed, even when scrolled to the end.
  return { viewport, onScroll, reviewing: reviewing || !!reading, jump, page }
}
