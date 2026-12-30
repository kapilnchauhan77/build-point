import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { invalidateNativeChatDockFit } from '../../pane/dock/native-chat-dock-fit'
import './native-chat-find-row.css'

/** The title actions keep their place in the tree so Escape can return focus to them. */
export function NativeChatFindRow({
  open,
  title,
  children
}: {
  open: boolean
  title?: ReactNode
  children: ReactNode
}): React.JSX.Element | null {
  const row = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) {
      return
    }
    const root = row.current?.closest('[data-native-chat-root]')
    if (!root) {
      return
    }
    // An already compressed dock may keep the same size after Find closes.
    invalidateNativeChatDockFit(root)
    return () => invalidateNativeChatDockFit(root)
  }, [open])

  if (!open && !title) {
    return null
  }
  return (
    <div ref={row} className={open ? 'native-chat-find-row' : 'contents'}>
      {title}
      {open ? children : null}
    </div>
  )
}
