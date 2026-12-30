import { useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { NativeChatComposerFieldProps } from '../native-chat-composer-field-props'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import { capturePromptSelection, hasPromptPeer } from './editor-quote'

// Keep drag selection and typing cheap. Resolve the workspace only once a
// range appears, and check the active tab and selection again at copy time.
export function usePromptSelection({
  draftScopeKey,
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
  const [selection, setSelection] = useState<{ scope: string; offer: boolean } | null>(null)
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
    } else if (selection?.scope !== draftScopeKey) {
      setSelection({ scope: draftScopeKey, offer: hasPromptPeer(draftScopeKey) })
    }
  })
  const read = useLatestHandler((button: HTMLElement) => {
    const input = textareaRef.current
    return input && allowed && !imeEnterGesture.isComposing()
      ? capturePromptSelection(draftScopeKey, input, button)
      : null
  })
  return {
    editorSelect,
    readSelection:
      allowed && selection?.scope === draftScopeKey && selection.offer ? read : undefined
  }
}
