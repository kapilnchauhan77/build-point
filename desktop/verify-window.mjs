import { pathToFileURL } from 'node:url'

// Private in-memory DOM for a single renderer check. Restore any runtime globals on exit.
export async function withRendererWindow(require, check) {
  const { Window } = await import(pathToFileURL(require.resolve('happy-dom')).href)
  const win = new Window({
    width: 390,
    height: 844,
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true
    }
  })
  const restore = new Map()
  for (const key of [
    'window',
    'document',
    'navigator',
    'HTMLElement',
    'HTMLInputElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'CustomEvent',
    'MutationObserver',
    'ResizeObserver',
    'KeyboardEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'DocumentFragment',
    'CSS',
    'IS_REACT_ACT_ENVIRONMENT'
  ]) {
    restore.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, {
      value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : win[key],
      configurable: true,
      writable: true
    })
  }
  try {
    await check(win)
  } finally {
    await win.happyDOM.abort()
    win.close()
    for (const [key, descriptor] of restore) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
}
