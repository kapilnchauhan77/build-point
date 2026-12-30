// Exercise the real React hook with a controlled log and no app, service or browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { compileFunction } from 'node:vm'

const [source, mode = 'staged', baseline] = process.argv.slice(2)
assert(source && ['staged', 'candidate', 'baseline'].includes(mode))
assert.equal(Boolean(baseline), mode === 'baseline')
const root = resolve(source)
const require = createRequire(join(root, 'package.json'))
const ts = require('typescript-api')
const { Window } = require('happy-dom')
const dock = baseline ? join(resolve(baseline), 'desktop/dock') : import.meta.dirname
const file = mode === 'staged'
  ? join(root, 'src/renderer/src/web/room/use-guest-viewport.ts')
  : join(dock, 'use-guest-viewport.ts')
const { outputText, diagnostics } = ts.transpileModule(readFileSync(file, 'utf8'), {
  fileName: file,
  reportDiagnostics: true,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
})
assert.deepEqual(diagnostics, [])

const window = new Window({
  settings: {
    disableJavaScriptEvaluation: true,
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
    disableIframePageLoading: true
  }
})
const { document } = window
Object.assign(globalThis, { window, document, HTMLElement: window.HTMLElement, Node: window.Node })
const react = require('react')
const { createRoot } = require('react-dom/client')
const { flushSync } = require('react-dom')
const hooks = {}
compileFunction(outputText, ['exports', 'require'], { filename: file })(hooks, name => {
  assert.equal(name, 'react')
  return react
})

const container = document.body.appendChild(document.createElement('div'))
const rootView = createRoot(container)
const observers = []
globalThis.ResizeObserver = class {
  constructor(deliver) {
    this.deliver = deliver
    this.nodes = new Set()
    observers.push(this)
  }
  observe(node) { this.nodes.add(node) }
  disconnect() { this.nodes.clear() }
}
const current = () => {
  const live = observers.filter(observer => observer.nodes.size)
  assert.equal(live.length, 1)
  assert.deepEqual([...live[0].nodes], [element(), element().firstElementChild])
  return live[0]
}
const noLive = () => assert(observers.every(observer => !observer.nodes.size))

let viewport
function Sample({ page, active, identity }) {
  viewport = hooks.useGuestViewport(page, active)
  return viewport.page
    ? react.createElement('div', { key: identity, ref: viewport.viewport, onScroll: viewport.onScroll },
        react.createElement('div', null, viewport.page.title))
    : null
}
const draw = (title, active = true, identity = 'first') => flushSync(() => {
  const page = title == null ? undefined : { title, lines: [] }
  rootView.render(react.createElement(Sample, { page, active, identity }))
})
const element = () => container.firstElementChild
const jump = () => flushSync(() => viewport.jump())
const reading = () => flushSync(() => document.dispatchEvent(new window.Event('selectionchange')))
const watch = el => {
  const metrics = { height: 200, end: 800, top: 0, reads: 0, writes: 0 }
  Object.defineProperties(el, {
    clientHeight: { get() { metrics.reads++; return metrics.height } },
    scrollHeight: { get() { metrics.reads++; return metrics.end } },
    scrollTop: {
      get() { metrics.reads++; return metrics.top },
      set(top) { metrics.writes++; metrics.top = Math.min(top, metrics.end - metrics.height) }
    }
  })
  return metrics
}
function steadySize() {
  draw('Joining')
  const metrics = watch(element())
  current().deliver()
  assert.equal(metrics.top, 600)
  const start = observers.length
  metrics.reads = metrics.writes = 0
  for (let i = 0; i < 32; i++) draw('Streaming ' + i)
  assert.equal(element().textContent, 'Streaming 31')
  const created = observers.length - start
  const { reads, writes } = metrics
  console.log('32 same-height snapshots', { created, reads, writes })
  if (mode === 'baseline') {
    assert(created > 0 && reads > 0)
    return
  }
  assert.deepEqual([created, reads, writes], [0, 0, 0])
  const live = current()
  metrics.end = 880
  live.deliver()
  assert.equal(metrics.top, 680)
  metrics.height = 160
  live.deliver()
  assert.equal(metrics.top, 720)
  live.deliver()
  assert.equal(metrics.writes, 2, 'Already following the latest reply')
  metrics.height = 0
  live.deliver()
  assert.equal(metrics.writes, 2, 'Collapsed geometry')
  metrics.height = 160
  metrics.top = 681
  flushSync(() => viewport.onScroll({ currentTarget: element() }))
  draw('Within threshold')
  assert.equal(metrics.top, 720)
  assert.equal(viewport.reviewing, false)
  metrics.top = 680
  flushSync(() => viewport.onScroll({ currentTarget: element() }))
  draw('At threshold')
  assert.equal(metrics.top, 680)
  assert(viewport.reviewing)
  metrics.top = 90
  flushSync(() => viewport.onScroll({ currentTarget: element() }))
  assert(viewport.reviewing)
  metrics.reads = metrics.writes = 0
  draw('Reviewing')
  metrics.end = 1030
  live.deliver()
  assert.equal(metrics.top, 90)
  assert.deepEqual([metrics.reads, metrics.writes], [0, 0], 'Do not measure a paused log')
  jump()
  assert.equal(metrics.top, 870)
  assert.equal(viewport.reviewing, false)
}

function selections() {
  const log = element()
  const old = current()
  const selection = document.getSelection()
  const outside = document.body.appendChild(document.createElement('div'))
  outside.textContent = 'Other pane'
  const other = document.createRange()
  other.selectNodeContents(outside)
  selection.addRange(other)
  reading()
  jump()
  assert.equal(selection.toString(), 'Other pane')
  selection.removeAllRanges()
  outside.remove()
  const range = document.createRange()
  range.selectNodeContents(log.firstElementChild)
  selection.addRange(range)
  reading()
  assert(viewport.reviewing)
  noLive()
  draw('Late reply')
  assert.equal(selection.toString(), 'Reviewing')
  assert.equal(log.textContent, 'Reviewing', 'Capture latest committed snapshot when selecting')
  selection.removeAllRanges()
  reading()
  assert.equal(log.textContent, 'Late reply')
  assert.equal(viewport.reviewing, false)
  const live = current()
  assert.notEqual(old, live)
  const selected = document.createRange()
  selected.selectNodeContents(log.firstElementChild)
  selection.addRange(selected)
  reading()
  draw('Done')
  jump()
  assert.equal(selection.rangeCount, 0)
  assert.equal(log.textContent, 'Done')
  assert.equal(viewport.reviewing, false)
}

function lifecycle() {
  const first = current()
  const prior = element()
  draw('New log', true, 'second')
  const log = element()
  assert(!prior.isConnected)
  const metrics = watch(log)
  const second = current()
  first.deliver()
  flushSync(() => viewport.onScroll({ currentTarget: prior }))
  assert.equal(metrics.reads, 0, 'Detached observer must not scroll a replacement')
  second.deliver()
  assert.equal(metrics.top, 600)
  draw('Hidden', false, 'second')
  noLive()
  metrics.reads = 0
  second.deliver()
  draw('Hidden stream', false, 'second')
  assert.equal(metrics.reads, 0)
  metrics.end = 1210
  draw('Restored', true, 'second')
  assert.equal(metrics.top, 1010)
  const restored = current()
  metrics.reads = 0
  second.deliver()
  assert.equal(metrics.reads, 0, 'Old callback must expire even when a node is reused')
  container.remove()
  restored.deliver()
  assert.equal(metrics.reads, 0, 'A detached log is inert')
  document.body.appendChild(container)
  draw(null)
  noLive()
  restored.deliver()
  assert.equal(metrics.reads, 0, 'Revoked log')
  assert.equal(container.textContent, '')
}

try {
  steadySize()
  if (mode !== 'baseline') {
    selections()
    lifecycle()
    console.log('Room viewport growth, review, selection, stale callbacks and removal passed')
  }
} finally {
  flushSync(() => rootView.unmount())
  noLive()
  await window.happyDOM.close()
}
