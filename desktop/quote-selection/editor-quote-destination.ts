import {
  nativeChatPrimaryComposerDestinationIn,
  observeNativeChatPrimaryComposerIn
} from '@/store/native-chat/mounted-composers/native-chat-composer-destination'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { destination } from '../pane/actions/reply-code-action'

type Identity = {
  tabId: string
  groupId: string
  sessionId: string
  worktreeId: string
  agent: string
}

type Mounted = Omit<Identity, 'groupId' | 'worktreeId'> & {
  groupId?: string
  worktreeId?: string | null
  root: HTMLElement | null
  state: 'loading' | 'ready' | 'blocked'
}

// A native pane can mount after activation. Only trust the pane's own committed
// identity and its registered primary editor, never an element found by selector.
const mounted = new Set<Mounted>()
let pending: { check: () => void; cancel: () => void } | null = null

export function registerEditorQuoteDestination(pane: Mounted): () => void {
  mounted.add(pane)
  if (pending) {
    queueMicrotask(pending.check)
  }
  return () => {
    mounted.delete(pane)
  }
}

/** The selection must come from the same registered primary box as the menu. */
export function ownsPromptSelection(target: Identity, scopeKey: string, button: HTMLElement) {
  const matches = [...mounted].filter((pane) => pane.tabId === target.tabId)
  const pane = matches[0]
  return (
    matches.length === 1 &&
    !!pane?.root &&
    pane.state === 'ready' &&
    pane.sessionId === target.sessionId &&
    pane.agent === target.agent &&
    pane.groupId === target.groupId &&
    pane.worktreeId === target.worktreeId &&
    destination(pane.root, scopeKey, 'text')?.element.contains(button) === true
  )
}

export function appendToEditorQuoteDestination(
  target: Identity,
  scopeKey: string,
  quote: string,
  current: () => boolean,
  mode: 'quote' | 'copy' = 'quote'
): Promise<boolean> {
  pending?.cancel()
  return new Promise((resolve) => {
    const events = new AbortController()
    let stopObserving: (() => void) | undefined
    const release = () => {
      events.abort()
      clearTimeout(timer)
      stopObserving?.()
      unsubscribe()
      pending = null
    }
    const cancel = () => {
      if (!events.signal.aborted) {
        release()
        resolve(false)
      }
    }
    const check = () => {
      if (events.signal.aborted) {
        return
      }
      if (!current()) {
        cancel()
        return
      }
      const matches = [...mounted].filter((pane) => pane.tabId === target.tabId)
      const pane = matches[0]
      if (!pane) {
        return
      }
      if (
        matches.length !== 1 ||
        pane.sessionId !== target.sessionId ||
        pane.groupId !== target.groupId ||
        pane.worktreeId !== target.worktreeId ||
        pane.agent !== target.agent ||
        pane.state === 'blocked'
      ) {
        cancel()
        return
      }
      if (pane.state === 'loading') {
        return
      }
      const root = pane.root
      if (root && !nativeChatPrimaryComposerDestinationIn(root)) {
        stopObserving?.()
        stopObserving = observeNativeChatPrimaryComposerIn(root, () => queueMicrotask(check))
        return
      }
      const handle = root && destination(root, scopeKey, 'text')?.handle
      // Unsubscribe before applying the transaction. The edit itself changes the draft.
      release()
      let added = false
      try {
        if (handle && handle.editReplyCode?.(scopeKey, quote, '', mode)) {
          added = true
          handle.focus({ caretAtEnd: true, glow: true })
        }
      } finally {
        resolve(added)
      }
    }
    const timer = setTimeout(cancel, 5000)
    const unsubscribe = subscribeAppStoreKeys(
      [
        'activeOrcaProfileId',
        'orcaProfileSwitching',
        'activeView',
        'activeModal',
        'activeWorktreeId',
        'activeWorkspaceExecutionHostId',
        'activePendingCreationId',
        'activeGroupIdByWorktree',
        'groupsByWorktree',
        'unifiedTabsByWorktree',
        'openFiles'
      ],
      () => {
        if (!current()) {
          cancel()
        }
      }
    )
    for (const type of ['keydown', 'pointerdown', 'beforeinput', 'blur']) {
      window.addEventListener(type, cancel, { capture: type !== 'blur', signal: events.signal })
    }
    pending = { check, cancel }
    queueMicrotask(check)
  })
}
