export type ShortcutHint = {
  title: string
  binding: string
  open: () => void
  action: string
  duration: number
}

type Listener = (hint: ShortcutHint) => void
let current: Listener | undefined

// One in-window status bar on desktop. Hidden bars and popouts retain the toast.
export function registerShortcutHint(listener: Listener): () => void {
  current = listener
  return () => {
    if (current === listener) current = undefined
  }
}

export function announceShortcutHint(hint: ShortcutHint): boolean {
  if (!current) return false
  current(hint)
  return true
}
