const pane = 'src/renderer/src/components/browser-pane/'
const focus = pane + 'assemble-chrome/focus/'

// Guest readiness and focus retries belong to the existing request. Only a
// new explicit request may select all or restore the original edit range.
export function prepareBrowserFocus({ edit }) {
  edit(focus + 'browser-page-guest-focus.ts', [
    [
      '  blur: () => void',
      `  blur: () => void
  hasFocus: () => boolean`
    ],
    [
      '      blur: () => webviewRef.current?.blur(),',
      `      blur: () => webviewRef.current?.blur(),
      hasFocus: () => document.activeElement === webviewRef.current,`
    ],
    [
      '      blur: () => (primaryRef.current ?? fallbackRef?.current)?.blur(),',
      `      blur: () => (primaryRef.current ?? fallbackRef?.current)?.blur(),
      hasFocus: () =>
        document.activeElement === primaryRef.current ||
        document.activeElement === fallbackRef?.current,`
    ]
  ])

  edit(focus + 'use-browser-page-chrome-focus.ts', [
    [
      '  focusAddressBarNow: (selection?: BrowserAddressBarSelection) => boolean',
      `  /** Repair a pending grab without restarting the edit on a late guest event. */
  focusAddressBarNow: () => boolean`
    ],
    [
      '  const addressBarFocusGrabRef = useRef<(() => void) | null>(null)',
      `  const addressBarFocusGrabRef = useRef<{
    cancel: () => void
    input: HTMLInputElement | null
    selection: BrowserAddressBarSelection | undefined
  } | null>(null)`
    ],
    ['    addressBarFocusGrabRef.current?.()', '    addressBarFocusGrabRef.current?.cancel()'],
    [
      `  const focusAddressBarNow = useCallback(
    (selection?: BrowserAddressBarSelection) => {
      const input = addressBarInputRef.current
      if (!input) {
        return false
      }
      guestFocus.blur()
      input.focus()
      if (selection) {
        // Restore the resumed caret after focus handlers finish their select-all.
        input.setSelectionRange(selection.start, selection.end, selection.direction)
      } else {
        input.select()
      }
      return document.activeElement === input
    },
    [addressBarInputRef, guestFocus]
  )`,
      `  const focusAddressBarNow = useCallback(() => {
    const grab = addressBarFocusGrabRef.current
    const input = addressBarInputRef.current
    if (!grab || !input || !keepAddressBarFocusRef.current || !isActiveRef.current) {
      return false
    }
    let selection = grab.selection
    if (grab.input === input) {
      const active = document.activeElement
      if (active === input) {
        return true
      }
      // Repair guest focus theft, but yield to another control or split.
      if (active && active !== document.body && !guestFocus.hasFocus()) {
        grab.cancel()
        return false
      }
      // The user may have typed or moved the caret since the original request.
      selection = {
        start: input.selectionStart ?? input.value.length,
        end: input.selectionEnd ?? input.value.length,
        direction: input.selectionDirection ?? 'none'
      }
    }
    guestFocus.blur()
    input.focus()
    if (addressBarFocusGrabRef.current !== grab || document.activeElement !== input) {
      return false
    }
    grab.input = input
    if (selection) {
      // Restore after the bar's focus handler selects all.
      input.setSelectionRange(selection.start, selection.end, selection.direction)
    } else {
      input.select()
    }
    return true
  }, [addressBarInputRef, guestFocus])`
    ],
    [
      '    (selection?: BrowserAddressBarSelection): (() => void) => {',
      '    (selection?: BrowserAddressBarSelection, preserveFocused = false): (() => void) => {'
    ],
    [
      '        if (addressBarFocusGrabRef.current !== cancel) {',
      '        if (addressBarFocusGrabRef.current?.cancel !== cancel) {'
    ],
    [
      `        // Retry only after focus theft; retaking an already-focused bar would reset the caret over new typing.
        if (attempts === 0 || document.activeElement !== addressBarInputRef.current) {
          focusAddressBarNow(selection)
        }`,
      `        if (!keepAddressBarFocusRef.current) {
          cancel()
          return
        }
        focusAddressBarNow()
        if (cancelled) {
          return
        }`
    ],
    [
      '      addressBarFocusGrabRef.current = cancel',
      `      const input = addressBarInputRef.current
      addressBarFocusGrabRef.current = {
        cancel,
        input: preserveFocused && document.activeElement === input ? input : null,
        selection
      }`
    ],
    [
      `    return startAddressBarFocusGrab()
  }, [browserTabId, consumeAddressBarFocusRequest`,
      `    // A click or a resumed edit may have focused the blank tab before this passive effect.
    return startAddressBarFocusGrab(undefined, true)
  }, [browserTabId, consumeAddressBarFocusRequest`
    ]
  ])

  const settle = `    if (keepAddressBarFocusRef.current && currentUrl === ORCA_BROWSER_BLANK_URL) {
      focusAddressBarNow()
    } else {
      keepAddressBarFocusRef.current = false
    }
`
  edit(pane + 'host-guest/lifecycle/browser-page-webview-loading-handlers.ts', [
    [settle, ''],
    [
      '    // Replaying a navigation already seen while editing would erase the draft on a later blur.',
      `    // Restore the active edit before a newly attached blank guest can replace its value.
${settle}    // Replaying a navigation already seen while editing would erase the draft on a later blur.`
    ]
  ])
}
