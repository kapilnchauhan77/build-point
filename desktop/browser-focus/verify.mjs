// Reproduce the address prefix loss without a browser process or a wall clock.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'

const root = 'src/renderer/src/'
const pane = root + 'components/browser-pane/'
const chrome = pane + 'assemble-chrome/'
const lifecycle = pane + 'host-guest/lifecycle/browser-page-webview-'

export async function verifyBrowserFocus(
  directory,
  product = resolve(import.meta.dirname, '../..'),
  staged = true
) {
  assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
  const changes = new Map()
  const read = (file) => changes.get(file) ?? readFileSync(join(directory, file), 'utf8')
  if (!staged) {
    const { prepareBrowserFocus } = await import('./overlay.mjs')
    prepareBrowserFocus({
      read,
      edit(file, pairs) {
        let text = read(file)
        for (const [old, replacement] of pairs) {
          assert.equal(text.split(old).length, 2, 'Review ' + file + ' near ' + old.slice(0, 64))
          text = text.replace(old, () => replacement)
        }
        changes.set(file, text)
      }
    })
  }
  const require = createRequire(join(directory, 'package.json'))
  const ts = require('typescript-api')
  const { withRendererWindow } = await import(
    pathToFileURL(join(product, 'desktop/verify-window.mjs'))
  )
  await withRendererWindow(require, async (win) => {
    const react = require('react')
    const { renderHook } = require('@testing-library/react/pure')
    const frames = new Map()
    let sequence = 0
    win.requestAnimationFrame = (run) => {
      frames.set(++sequence, run)
      return sequence
    }
    win.cancelAnimationFrame = (id) => frames.delete(id)
    function frame() {
      const queued = [...frames.values()]
      frames.clear()
      for (const run of queued) run()
    }
    let focusFromGuest
    win.api = {
      ui: {
        onFocusBrowserAddressBar(fn) {
          focusFromGuest = fn
          return () => {
            focusFromGuest = null
          }
        }
      }
    }
    const noop = () => {}
    const identity = (value) => value
    let focusShortcut
    let newTab = true
    const page = 'test'
    const guest = document.createElement('webview')
    guest.tabIndex = 0
    const bar = document.createElement('input')
    // BrowserAddressBar.handleFocus applies select-all before the focus hook restores the caret.
    bar.onfocus = () => bar.select()
    const other = document.createElement('button')
    document.body.append(guest, bar, other)
    const addressBarInputRef = { current: bar }
    const webviewRef = { current: guest }
    let url = 'data:text/html,'
    const imports = {
      react,
      'browser-guest-metadata-cache': {
        cachedBrowserGuestMetadata: () => ({ url }),
        readBrowserGuestId: () => 17
      },
      'browser-page-guest-recovery': {
        BROWSER_GUEST_RECOVERY_ERROR_CODE: -7,
        createBrowserPageGuestRecovery: () => ({ finish: noop })
      },
      'webview-registry': {
        registeredWebContentsIds: new Map([[page, 17]]),
        webviewRegistry: new Map([[page, guest]])
      },
      'browser-page-mount-admission': { releaseBrowserPageMount: noop },
      'browser-page-viewport-load-reapply': { reapplyBrowserPageViewportOnLoad: noop },
      'browser-url': { normalizeBrowserNavigationUrl: identity, redactKagiSessionToken: identity },
      'live-browser-url-registry': { rememberLiveBrowserUrl: noop },
      'browser-page-url-display': {
        isChromiumErrorPage: () => false,
        getBrowserDisplayTitle: () => '',
        toDisplayUrl: (url) => (url === 'data:text/html,' ? '' : url)
      },
      'browser-client-page-retained-elements': { hasBrowserClientPageAttachedGuest: () => true },
      'use-browser-history-shortcut': { useBrowserHistoryShortcut: noop },
      'use-browser-address-bar-shortcut': {
        useBrowserAddressBarShortcut: (options) => {
          focusShortcut = options.focusAddressBarNow
        }
      },
      'use-webview-drag-passthrough-active': { useWebviewDragPassthroughActive: () => false },
      actions: {
        appStoreActions: {
          consumeAddressBarFocusRequest: () => {
            const request = newTab
            newTab = false
            return request
          }
        }
      }
    }
    function load(file) {
      const exports = {}
      const result = ts.transpileModule(read(file), {
        fileName: file,
        reportDiagnostics: true,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
      })
      assert.deepEqual(result.diagnostics, [])
      compileFunction(result.outputText, ['exports', 'require'])(
        exports,
        (id) => imports[id.split('/').at(-1)] ?? {}
      )
      return exports
    }
    imports['browser-blank-page'] = load('src/shared/browser/browser-blank-page.ts')
    imports['browser-focus'] = load(root + 'lib/browser/navigation/browser-focus.ts')
    const { useBrowserPageChromeFocus } = load(chrome + 'focus/use-browser-page-chrome-focus.ts')
    const { useWebviewGuestFocus, useElementGuestFocus } = load(
      chrome + 'focus/browser-page-guest-focus.ts'
    )
    const { useBrowserAddressBarClickSelect } = load(
      chrome + 'address-bar/use-browser-address-bar-click-select.ts'
    )
    const { createBrowserPageWebviewGuestSession } = load(lifecycle + 'guest-session.ts')
    const { createBrowserPageWebviewLoadingHandlers } = load(lifecycle + 'loading-handlers.ts')
    const mounted = renderHook(
      ({ isActive, streamed }) => {
        const local = useWebviewGuestFocus(webviewRef)
        const remote = useElementGuestFocus(webviewRef)
        const focus = useBrowserPageChromeFocus({
          browserTabId: page,
          workspaceId: 'fixture',
          isActive,
          chromeShortcutScope: 'focused',
          addressBarInputRef,
          guestFocus: streamed ? remote : local
        })
        return { ...focus, ...useBrowserAddressBarClickSelect() }
      },
      { initialProps: { isActive: true, streamed: false } }
    )
    const barFocus = mounted.result.current
    const args = {
      ...barFocus,
      webview: guest,
      webviewRef,
      browserTabId: page,
      addressBarInputRef,
      viewportPresetIdRef: { current: null },
      recoveryNavigationValidationRef: { current: null },
      activeLoadFailureRef: { current: null },
      lastKnownWebviewUrlRef: { current: null },
      faviconUrlRef: { current: null },
      syncBrowserAnnotationViewportBridge: noop,
      onSetUrlRef: { current: noop },
      setAddressBarValue: (value) => {
        bar.value = value
      }
    }
    const { handleDomReady } = createBrowserPageWebviewGuestSession(args)
    const { handleDidStopLoading } = createBrowserPageWebviewLoadingHandlers(args)
    const type = (text) => {
      assert(document.activeElement === bar, 'The address bar lost focus')
      // Simulate native insertion at the current range. The in-memory DOM's
      // setRangeText('end') otherwise moves to the end of the entire field.
      for (const letter of text) {
        const next = bar.selectionStart + letter.length
        bar.setRangeText(letter, bar.selectionStart, bar.selectionEnd)
        bar.setSelectionRange(next, next)
      }
    }
    const range = () => [bar.selectionStart, bar.selectionEnd, bar.selectionDirection]
    const expected = 'http://127.0.0.1:8453/'
    const click = { currentTarget: bar, button: 0, detail: 1 }
    assert(document.activeElement === bar, 'New tabs focus the address bar')
    barFocus.onMouseDown(click)
    barFocus.onClick(click)
    const results = {}
    for (const settle of [handleDomReady, handleDidStopLoading]) {
      bar.select()
      type('ht')
      settle()
      type('tp://127.0.0.1:8453/')
      results[settle.name] = bar.value
    }
    assert.deepEqual(results, { handleDomReady: expected, handleDidStopLoading: expected })
    // A click on an already focused field places the caret. A later ready event must not move it.
    barFocus.onMouseDown(click)
    bar.setSelectionRange(6, 6)
    barFocus.onClick(click)
    handleDomReady()
    assert.deepEqual(range().slice(0, 2), [6, 6])
    // The guest can steal focus between characters. Recover the live caret, not an old resume range.
    const cancel = barFocus.startAddressBarFocusGrab({ start: 2, end: 5, direction: 'backward' })
    handleDomReady()
    assert.deepEqual(range(), [2, 5, 'backward'])
    type('XYZ')
    guest.focus()
    frame()
    type('!')
    assert.equal(bar.value, 'htXYZ!//127.0.0.1:8453/')
    bar.setSelectionRange(4, 8, 'backward')
    guest.focus()
    handleDomReady()
    assert.deepEqual(range(), [4, 8, 'backward'])
    args.lastKnownWebviewUrlRef.current = null
    guest.focus()
    handleDidStopLoading()
    assert.equal(bar.value, 'htXYZ!//127.0.0.1:8453/')
    assert.deepEqual(range(), [4, 8, 'backward'])
    focusShortcut()
    cancel()
    assert.deepEqual(range().slice(0, 2), [0, bar.value.length])
    type('new')
    frame()
    handleDomReady()
    type(' page')
    assert.equal(bar.value, 'new page')
    focusFromGuest({ browserPageId: page })
    assert.deepEqual(range().slice(0, 2), [0, 8])
    other.focus()
    handleDomReady()
    frame()
    assert(document.activeElement === other, 'A different control took priority')
    const otherGuest = document.createElement('webview')
    otherGuest.tabIndex = 0
    document.body.append(otherGuest)
    focusShortcut()
    otherGuest.focus()
    frame()
    assert(document.activeElement === otherGuest, 'Never pull focus back from an adjoining browser')
    focusShortcut()
    barFocus.keepAddressBarFocusRef.current = false
    guest.focus()
    frame()
    assert(document.activeElement === guest, 'Submit ends the grab')
    focusShortcut()
    imports['browser-focus'].requestBrowserFocus({ pageId: page, target: 'webview' })
    frame()
    assert(document.activeElement === guest, 'Explicit page focus ends the grab')
    focusShortcut()
    url = 'https://example.invalid/'
    handleDidStopLoading()
    guest.focus()
    frame()
    assert(document.activeElement === guest, 'A real navigation ends the grab')
    mounted.rerender({ isActive: true, streamed: true })
    const resumed = mounted.result.current
    resumed.startAddressBarFocusGrab({ start: 1, end: 4, direction: 'backward' })
    guest.focus()
    frame()
    assert.deepEqual(range(), [1, 4, 'backward'])
    for (let i = 0; i < 10; i++) frame()
    guest.focus()
    frame()
    assert(document.activeElement === guest, 'Expired grabs never retake focus')
    focusShortcut()
    mounted.rerender({ isActive: false, streamed: true })
    guest.focus()
    frame()
    assert(document.activeElement === guest, 'Leaving a tab ends retries')
    // A remount may already have resumed an edit before the passive blank-tab request.
    newTab = true
    bar.focus()
    bar.setSelectionRange(3, 5, 'backward')
    mounted.rerender({ isActive: true, streamed: true })
    frame()
    assert.deepEqual(range(), [3, 5, 'backward'])
    imports['browser-focus'].requestBrowserFocus({ pageId: page, target: 'address-bar' })
    assert.deepEqual(range().slice(0, 2), [0, 8])
    addressBarInputRef.current = null
    other.focus()
    mounted.result.current.startAddressBarFocusGrab({ start: 2, end: 6, direction: 'forward' })
    addressBarInputRef.current = bar
    frame()
    assert.deepEqual(range(), [2, 6, 'forward'])
    mounted.unmount()
    other.focus()
    frame()
    assert(document.activeElement === other, 'Unmounting cancels the last grab')
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyBrowserFocus(
    resolve(process.argv[2]),
    resolve(process.argv[3] ?? '.'),
    process.argv.includes('--staged')
  )
  console.log('Browser address, late guest events, caret recovery and focus handoff passed')
}
