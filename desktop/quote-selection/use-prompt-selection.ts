import { useMemo, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { NativeChatComposerFieldProps } from '../native-chat-composer-field-props'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import { capturePromptSelection, hasPromptPeer } from './editor-quote'

let wordFinder: Intl.Segmenter | undefined
function selectedWords(input: NativeChatComposerInput): number | undefined {
  // The editor excludes attachment pills. Bound the extra work during a drag.
  const length = input.selectionEnd - input.selectionStart
  if (length < 1 || length > 4096) {
    return undefined
  }
  const text = input.selectedPlainText?.()
  if (!text || text.length > 4096) {
    return undefined
  }
  wordFinder ??= new Intl.Segmenter(undefined, { granularity: 'word' })
  let words = 0
  for (const item of wordFinder.segment(text)) {
    if (item.isWordLike) {
      words++
    }
  }
  return words || undefined
}

// Keep drag selection and typing cheap. Resolve the workspace only once a
// range appears, and check the active tab and selection again at copy time.
export function usePromptSelection({
  draftScopeKey,
  draft,
  textareaRef,
  onTextareaSelect,
  imeEnterGesture,
  disabled,
  launchPrompt,
  editSession,
  isWorking,
  sendPending,
  isDictating,
  goalMode,
  autocomplete
}: NativeChatComposerFieldProps) {
  // A replacement of equal length must also invalidate the previous count.
  const version = useMemo(() => ({ length: draft.length }), [draft])
  const [selection, setSelection] = useState<{
    scope: string
    offer: boolean
    version: typeof version
    words?: number
  } | null>(null)
  const allowed =
    !disabled &&
    !launchPrompt &&
    !editSession &&
    !isWorking &&
    !sendPending &&
    !isDictating &&
    !goalMode?.active &&
    autocomplete.mode === 'none'
  const editorSelect = useLatestHandler((input: NativeChatComposerInput) => {
    onTextareaSelect(input)
    if (!allowed || input.selectionStart === input.selectionEnd || imeEnterGesture.isComposing()) {
      if (selection) {
        setSelection(null)
      }
    } else {
      const words = window.buildPointRooms ? selectedWords(input) : undefined
      if (selection?.scope !== draftScopeKey || selection.version !== version) {
        setSelection({ scope: draftScopeKey, offer: hasPromptPeer(draftScopeKey), version, words })
      } else if (words !== selection.words) {
        setSelection({ ...selection, words })
      }
    }
  })
  const read = useLatestHandler((button: HTMLElement) => {
    const input = textareaRef.current
    return input && allowed && !imeEnterGesture.isComposing()
      ? capturePromptSelection(draftScopeKey, input, button)
      : null
  })
  const current = allowed && selection?.scope === draftScopeKey && selection.version === version
  return {
    editorSelect,
    selectionWords: current ? selection.words : undefined,
    readSelection: current && selection.offer ? read : undefined
  }
}
