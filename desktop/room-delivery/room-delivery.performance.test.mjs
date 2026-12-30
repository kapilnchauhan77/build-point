// Guard a missed fresh room while other bot notices are cooling down, and needless history
// redraws on every keystroke in a shared draft. No app, provider, socket, or profile is opened.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'

const [mode, sourceRoot, productRoot] = process.argv.slice(2)
assert(['baseline', 'candidate', 'staged'].includes(mode) && sourceRoot)
assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
const root = resolve(sourceRoot)
const require = createRequire(join(root, 'package.json'))
const ts = require('typescript-api')
const notices = 'src/main/bots/core/bot-change-notices.ts'
const view = 'src/renderer/src/web/room/RoomGuest.tsx'
const recipients = 'src/renderer/src/web/room/room-recipients.ts'
const transcript = 'src/renderer/src/components/bots/groups/use-bot-group-transcript.ts'
const roomNotices = 'src/renderer/src/components/bots/groups/use-bot-group-composer-room.tsx'
const groupChat = 'src/renderer/src/components/bots/groups/BotGroupChat.tsx'
const groupList = 'src/renderer/src/lib/bot-group-list.ts'
const refreshPath = 'src/renderer/src/lib/build-point-room-refresh.ts'
const files = new Map()
const read = name => files.get(name) ?? readFileSync(join(root, name), 'utf8')
const edit = (name, pairs) => {
  if (![view, notices, transcript, groupList, roomNotices, groupChat].includes(name)) return
  let result = read(name)
  for (const [before, after] of pairs) {
    assert.equal(result.split(before).length, 2, 'Review overlay anchor in ' + name + ' ' + before)
    result = result.replace(before, () => after)
  }
  files.set(name, result)
}
if (mode !== 'staged') {
  const path = resolve(productRoot, 'desktop/threads/overlay.mjs')
  const { prepareThreadSharing } = await import(pathToFileURL(path))
  prepareThreadSharing({ edit, write: (name, text) => { if (name === recipients) files.set(name, text) } })
}
if (mode === 'candidate') {
  const { prepareRoomDelivery } = await import('./overlay.mjs')
  prepareRoomDelivery({ edit, write: (name, content) => files.set(name, content) })
}
function load(file, imports = {}, bindings = {}) {
  const { outputText, diagnostics } = ts.transpileModule(read(file), {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX
    }
  })
  assert.equal(diagnostics.length, 0)
  const out = {}
  compileFunction(outputText, ['exports', 'require', ...Object.keys(bindings)], { filename: file })(
    out, name => {
      assert(Object.hasOwn(imports, name), 'Unexpected dependency ' + name)
      return imports[name]
    }, ...Object.values(bindings)
  )
  return out
}

function virtualClock() {
  let now = 0
  const queue = new Map()
  return {
    timers: {
      setTimeout(callback, ms) {
        const token = {}
        queue.set(token, { at: now + ms, callback })
        return token
      },
      clearTimeout: token => queue.delete(token)
    },
    time: () => now,
    advance(to) {
      assert(to >= now)
      for (let n = 0; n < 1000; n++) {
        const next = [...queue.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > to) {
          now = to
          return
        }
        queue.delete(next[0])
        now = next[1].at
        next[1].callback()
      }
      assert.fail('Unbounded refresh loop')
    }
  }
}

const scope = load('src/shared/bots/core/bot-change-scope.ts')
function host(extra = {}, clock = virtualClock()) {
  const { timers, time, advance } = clock
  const { BotChangeNotices } = load(notices, {
    '../../../shared/bots/core/bot-change-scope': scope,
    '#shared/agent-status/lifecycle/agent-background-wait': {},
    '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id': {},
    '../../../shared/agent-session/view/chat-pane-address': {},
    '../../../shared/agent-session/view/structured-agent-session-tab': {},
    '../../../shared/workspace-layout/stable-pane-id': {}
  }, timers)
  const events = []
  const service = new BotChangeNotices({
    hasBots: () => true,
    ...extra,
    emit: contents => {
      events.push({ at: time(), contents })
      extra.emit?.(contents)
    }
  })
  const room = (...ids) => service.changed({ kinds: ['groups'], groupIds: ids })
  const forRoom = id => events.filter(({ contents }) =>
    scope.botGroupRoomConcerned(scope.readBotChangeScopeWithItems(contents), id)
  ).map(evt => evt.at)
  return { advance, events, service, room, forRoom }
}
async function owner() {
  // Posts, admission changes and persisted replies may land inside unrelated Activity work.
  const h = host()
  h.service.changed({ kinds: ['status'] })
  h.advance(12)
  h.room('cairn')
  h.advance(38)
  h.room('cairn', 'arch')
  h.advance(91)
  h.room('cairn')
  h.advance(363)
  h.room('cairn')
  h.advance(1100)
  console.log('Owner synthetic delivery ticks (ms)', h.forRoom('cairn'), h.forRoom('arch'))
  assert.deepEqual(h.forRoom('unrelated'), [])
  assert.deepEqual(h.forRoom('cairn'), [12, 137, 363], 'Named room waited for general bot refresh')
  assert.deepEqual(h.forRoom('arch'), [137])
  const items = host()
  const changed = uid => items.service.changed({ kinds: ['items'], botIds: ['a'], itemUids: {a:[uid]} })
  changed('original')
  items.advance(30)
  items.room('arch')
  items.advance(70)
  changed('update')
  items.advance(115)
  changed('ask')
  items.service.hurry()
  items.advance(130)
  changed('later')
  items.advance(900)
  assert.deepEqual(items.events.filter(e => e.contents.itemUids).map(e => [e.at, e.contents.itemUids.a]),
    [[0,['original']],[115,['update','ask']],[615,['later']]])
  const busy = host()
  for (let i = 0; i < 200; i++) {
    busy.advance(i * 10)
    busy.room('g' + i, 'live')
  }
  busy.advance(2500)
  assert.equal(busy.forRoom('live').length, 17, 'Bound sustained change fanout')
  for (let i = 0; i < 200; i++) assert.equal(busy.forRoom('g' + i).length, 1)
  const stopped = host()
  stopped.room('one')
  stopped.service.changed({ kinds: ['items'] })
  stopped.service.dispose()
  stopped.advance(1000)
  assert.deepEqual(stopped.events, [])
  const idle = host({ hasBots: () => false })
  idle.room('arch')
  idle.advance(1000)
  assert.deepEqual(idle.events, [])
  const broad = host()
  broad.service.changed({ kinds: ['groups'] })
  broad.advance(15)
  broad.service.changed({ kinds: ['groups', 'status'], groupIds: ['cairn'] })
  broad.advance(800)
  assert.deepEqual(broad.forRoom('cairn'), [0,500])
  assert.deepEqual(broad.forRoom('arch'), [0])
  const counts = Promise.withResolvers()
  const deferred = host({ needsYouCounts: () => counts.promise })
  deferred.service.changed({ kinds: ['items'] })
  deferred.advance(10)
  deferred.room('arch')
  deferred.advance(80)
  assert.deepEqual(deferred.events.map(e => e.contents), [{ kinds: ['groups'], groupIds: ['arch'] }])
  counts.resolve({ at: 7, counts: { a: 2 } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(deferred.events.map(e => e.contents.kinds), [['groups'], ['items']])
  assert.deepEqual(deferred.events[1].contents.needsYou, { at: 7, counts: { a: 2 } })
}

function botEvents() {
  return load(
    'src/renderer/src/lib/bots-changed-window-event.ts',
    {
      '../../../shared/execution-host/execution-host': { normalizeExecutionHostId: id => id },
      '../../../shared/bots/core/bot-change-scope': scope
    },
    { window: new EventTarget() }
  )
}

// Run the real hooks against delayed reads. A stream faster than one read
// must still advance while it's live, with only a single trailing refresh.
const settle = () => new Promise(done => setImmediate(done))
function readers(clock = virtualClock()) {
  const { timers, advance, time } = clock
  const closed = []
  const display = []
  const list = []
  const listed = new Map()
  const issues = []
  const calls = []
  const groups = []
  const offline = new Set()
  const generations = new Map()
  const registrations = new Map()
  const pairing = load('src/renderer/src/runtime/rpc/environment-revisions/runtime-target-pairing.ts', {
    '../../hosts/teammate-views/teammate-view-environment': { runtimeEnvironmentPairingId: id => id },
    './runtime-environment-pairing-refresh': {},
    './runtime-environment-revision': {
      getRuntimeEnvironmentRegistration: id => registrations.get(id),
      getRuntimeEnvironmentRevision: () => 1
    }
  })
  const { onBotsChanged: listener, emitBotsChangedWindowEvent: emit } = botEvents()
  const notify = (host = 'one', group = 'cairn') => emit(host, { kinds: ['groups'], groupIds: [group] })
  const reconnect = (host) => {
    offline.delete(host)
    generations.set(host, (generations.get(host) ?? 0) + 1)
    emit(host)
  }
  const complete = (sink, host, name) => {
    const task = Promise.withResolvers()
    sink.push({ at: time(), host, name, ...task })
    return task.promise
  }
  const refresh = files.has(refreshPath) || mode === 'staged' && read(transcript).includes('build-point-room-refresh')
    ? load(refreshPath, {
      './bot-catalog-snapshot': { readBotHostState: id => offline.has(id) ? null : 'live' },
      './bot-host-link-read': { botHostGeneration: id => generations.get(id) ?? 0 },
      './bot-hosts': {
        botHostTarget: environmentId => environmentId === 'local'
          ? { kind: 'local' } : { kind: 'environment', environmentId }
      },
      '@/runtime/rpc/environment-revisions/runtime-target-pairing': pairing
    }, timers) : {}
  const imports = {
    'react': {
      useCallback: fn => fn, useEffectEvent: fn => fn, useRef: current => ({ current }),
      useReducer: () => [null, action => display.push(action.page.value)],
      useEffect: start => { const dispose = start(); if (dispose) closed.push(dispose) }
    },
    '@/lib/bots-changed-window-event': { onBotsChanged: listener },
    '@/lib/build-point-room-refresh': refresh,
    '@/lib/bot-group-rpc': { callBotGroupRpc: (ref, method, data) => {
      assert.equal(method, 'bots.groups.read')
      return complete(calls, ref.hostId, data.threadId).then(page =>
        typeof page === 'object' ? page : { messages: [], value: page }
      )
    } },
    '../core/bot-presentation': { botErrorText: String },
    '../../../../../shared/bots/core/bot-change-scope': scope,
    '../../../../../shared/bots/groups/bot-group-transcript': load(
      'src/shared/bots/groups/bot-group-transcript.ts',
      { '../../collections/structural-value-equality': load('src/shared/collections/structural-value-equality.ts') }
    )
  }
  const { useBotGroupTranscript } = load(transcript, imports)
  const { watchBotGroups, refreshBotHostGroups, readBotGroupsForOpen } = load(groupList, {
    'react': {},
    './build-point-room-refresh': refresh,
    './bots-changed-window-event': { onBotsChanged: listener },
    './bot-hosts': { botHostTarget: id => id, forEachBotHost: async () => {} },
    './bot-group-catalog-snapshot': {
      subscribeToBotGroupChanges: () => () => {},
      publishBotGroups: (rows, host) => {
        listed.set(host, rows)
        list.push([host, rows])
      },
      readBotGroupsOnHost: host => listed.get(host)
    },
    '#shared/collections/subscribe-to-nothing': {},
    '../../../shared/concurrency/abort-signal-reason': { waitForPromiseWithSignal: v => v },
    '../../../shared/concurrency/map-with-concurrency': {},
    '@/runtime/rpc/calls/runtime-rpc-call': {
      callRuntimeRpc: (host, name) => complete(groups, host, name)
    }
  }, timers)
  return {
    advance, display, list, issues, calls, groups, emit, notify, refreshBotHostGroups, readBotGroupsForOpen, reconnect,
    drop: host => offline.add(host),
    replace: host => registrations.set(host, {}),
    watch: () => watchBotGroups(() => {}),
    open: (hostId = 'one', id = 'cairn', thread = 'first') =>
      useBotGroupTranscript({ hostId, id }, thread, true, problem => issues.push(problem)),
    close: () => closed.splice(0).forEach(stop => stop())
  }
}

async function slowTranscript() {
  const live = readers()
  live.open()
  live.notify('two')
  live.notify('one', 'other')
  await settle()
  assert.equal(live.calls.length, 1)
  live.advance(125)
  live.notify()
  live.advance(150)
  live.calls[0].resolve('first')
  await settle()
  assert.deepEqual(live.display, ['first'], 'A 150 ms read was superseded by faster updates')
  for (let n = 1; n < 8; n++) {
    live.advance(n * 150 + 75)
    for (let i = 0; i < 4; i++) live.notify()
    assert.equal(live.calls.length, n + 1)
    live.advance((n + 1) * 150)
    live.calls[n].resolve(n)
    await settle()
    assert.equal(live.display.at(-1), n)
  }
  assert.equal(live.calls.length, 9)
  live.calls[8].resolve('last')
  await settle()
  assert.equal(live.display.at(-1), 'last')
  assert.equal(live.calls.length, 9)
  live.notify()
  live.notify()
  live.calls[9].reject(new Error('stale'))
  await settle()
  assert(!live.issues.some(Boolean), 'A superseded failure surfaced over the new read')
  live.calls[10].reject(new Error('real failure'))
  await settle()
  assert.match(live.issues.at(-1), /real failure/)
  live.notify()
  live.notify()
  live.close()
  live.open('two', 'cairn', 'second')
  assert.equal(live.calls.at(-1).name, 'second')
  live.calls[12].resolve('other host')
  live.calls[11].resolve('stale page')
  await settle()
  assert.equal(live.display.at(-1), 'other host')
  assert.equal(live.calls.length, 13)
  assert.equal(live.issues.at(-1), null)
  live.close()
  live.notify()
  assert.equal(live.calls.length, 13)
  console.log('Slow host applied all nine snapshots, with no parallel reads or abandoned page')
}

async function boundedLists() {
  const r = readers()
  const off = r.watch()
  for (let i = 0; i <= 16; i++) {
    r.advance(i * 125)
    r.notify()
    await settle()
    for (const call of r.groups) call.resolve({ groups: [] })
    await settle()
  }
  r.advance(2500)
  await settle()
  assert.deepEqual(r.groups.map(g => g.at), [0, 500, 1000, 1500, 2000, 2500])
  // At exact boundaries the previous trailing read precedes the next change.
  assert.equal(r.list.length, 5)
  r.groups.at(-1).resolve({ groups: [] })
  await settle()
  assert.equal(r.list.length, 6)
  off()
  const other = readers()
  const stop = other.watch()
  other.notify()
  other.notify('two')
  await settle()
  other.advance(660)
  other.notify()
  other.notify()
  await settle()
  assert.equal(other.groups.length, 2, 'Slow full lists should have at most one pending refresh')
  other.groups[0].resolve({ groups: ['first'] })
  other.groups[1].resolve({ groups: ['separate'] })
  await settle()
  assert.deepEqual(other.list, [['one',['first']], ['two',['separate']]])
  assert.equal(other.groups.length, 3)
  const explicit = other.refreshBotHostGroups('one')
  await settle()
  assert.equal(other.groups.length, 4, 'Explicit lookup must bypass throttling')
  other.groups[3].resolve({ groups: ['fresh'] })
  await explicit
  other.groups[2].resolve({ groups: ['stale'] })
  await settle()
  assert.deepEqual(other.list.at(-1), ['one', ['fresh']])
  other.notify()
  stop()
  other.advance(3000)
  other.notify()
  await settle()
  assert.equal(other.groups.length, 4)
  const joined = readers()
  const leave = joined.watch()
  joined.notify('local')
  joined.notify('local')
  await settle()
  const opening = joined.readBotGroupsForOpen('local')
  leave()
  joined.groups[0].resolve({ groups: ['joined'] })
  await settle()
  assert.deepEqual(await opening, ['joined'], 'A joined lookup outlives the sidebar subscription')
  joined.advance(1000)
  await settle()
  assert.equal(joined.groups.length, 1)
  console.log('Host lists bounded at 500 ms with a trailing read, distinct hosts and immediate lookups')
}

// A dropped pairing may reuse its id. No old page, follow-up cursor or timer can
// enter the new connection, even when other windows keep watching the list.
async function changedHosts() {
  const r = readers()
  const off = r.watch()
  r.open()
  r.notify()
  r.notify()
  r.notify('two')
  r.notify('two')
  await settle()
  r.advance(200)
  r.reconnect('one')
  await settle()
  assert.equal(r.calls.length, 2, 'Reconnect must not wait behind an abandoned transcript')
  assert.deepEqual(r.groups.map(row => row.host), ['one', 'two', 'one'])
  r.calls[1].resolve('fresh')
  r.groups[2].resolve({ groups: ['fresh list'] })
  await settle()
  r.calls[0].resolve({ messages: [{sequence: 1}], replyCursor: 12, value: 'old' })
  r.groups[0].resolve({ groups: ['old list'] })
  r.groups[1].resolve({ groups: ['other'] })
  await settle()
  r.advance(500)
  await settle()
  assert.equal(r.calls.length, 2, 'Do not request an old reply range on the new connection')
  assert.deepEqual(r.display, ['fresh'])
  assert.deepEqual(r.list, [['one', ['fresh list']], ['two', ['other']]])
  assert.deepEqual(r.groups.map(row => row.host), ['one', 'two', 'one', 'two'])
  r.groups[3].resolve({ groups: ['other updated'] })
  await settle()

  r.notify()
  r.notify()
  await settle()
  r.drop('one')
  r.calls[2].reject(new Error('old connection'))
  r.groups[4].resolve({ groups: ['dropped'] })
  await settle()
  r.advance(1100)
  await settle()
  assert.equal(r.calls.length, 3)
  assert.equal(r.groups.length, 5, 'No trailing list request for the dropped host')
  assert.deepEqual(r.list.at(-1), ['two', ['other updated']])
  assert(!r.issues.some(Boolean))

  r.reconnect('one')
  await settle()
  r.replace('one')
  r.calls[3].resolve('wrong pairing')
  r.groups[5].resolve({ groups: ['wrong pairing'] })
  await settle()
  assert.deepEqual(r.display, ['fresh'])
  assert.deepEqual(r.list.at(-1), ['two', ['other updated']])
  r.notify()
  await settle()
  r.calls[4].resolve('new pairing')
  r.groups[6].resolve({ groups: ['new pairing'] })
  await settle()
  assert.deepEqual(r.display, ['fresh', 'new pairing'])
  assert.deepEqual(r.list.at(-1), ['one', ['new pairing']])
  r.notify('two')
  r.drop('two')
  await settle()
  assert.equal(r.groups.length, 7, 'Do not dispatch if the host disappeared in the same tick')
  off()
  r.close()
  console.log('Reconnect, drop and same-id replacement retired old pages, lists and timers')
}

// A timeout represented as a missing count changes the renderer's RPC behavior.
// Check this boundary with the real notice service, interest filter and consumer.
async function countOrder() {
  const events = botEvents()
  const published = []
  const reads = []
  const { followBotHostNotices } = load('src/renderer/src/lib/bot-host-refresh.ts', {
    '#shared/bots/settings/bot-work-intro': {},
    '../../../shared/execution-host/execution-host': { LOCAL_EXECUTION_HOST_ID: 'local' },
    '@/runtime/rpc/calls/runtime-rpc-call': {
      callRuntimeRpc: async (_, method) => { reads.push(method); return undefined }
    },
    '../../../shared/bots/core/bot-change-scope': scope,
    '../../../shared/bots/hosts/paired-host-read-limiter': { createPairedHostReadLimiter: () => ({}) },
    './bots-changed-window-event': events,
    './bot-catalog-snapshot': {
      readBotHostState: () => 'live',
      publishBotNeedsYou: (_, counts) => published.push(counts.at),
      readBotNeedsYouStaleAt: () => undefined
    },
    './bot-host-link-read': { sendBotHostLinkRead: () => 1, botHostLinkReadCurrent: () => true },
    './bot-hosts': { botHostTarget: id => id },
    './bot-read-retry': { createBotReadRetry: () => ({ reset() {} }) }
  })
  const stop = followBotHostNotices()
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const failed = Promise.withResolvers()
  let calls = 0
  const h = host({
    needsYouCounts: () => [first, second, failed][calls++].promise,
    emit: notice => events.emitBotsChangedWindowEvent('local', notice)
  })
  h.service.changed({ kinds: ['items'] })
  h.advance(0)
  h.service.changed({ kinds: ['items', 'groups'], groupIds: ['mixed'] })
  h.advance(500)
  h.room('cedar')
  h.advance(700)
  h.room('cedar', 'rose')
  h.service.changed({ kinds: ['groups'] })
  h.advance(1700)
  second.resolve({ at: 20, counts: { a: 2 } })
  await settle()
  assert.deepEqual(h.events.map(e => e.contents), [
    { kinds: ['groups'], groupIds: ['cedar'] },
    { kinds: ['groups'], groupIds: ['cedar', 'rose'] }
  ], 'Only named room notices can pass an older pending count')
  assert.deepEqual(published, [])
  assert.deepEqual(reads, [])
  first.resolve({ at: 10, counts: { a: 1 } })
  await settle()
  assert.equal(calls, 2)
  assert.deepEqual(h.events.slice(2).map(e => e.contents.kinds), [
    ['items'], ['items', 'groups'], ['groups']
  ])
  assert.deepEqual(h.events[3].contents.groupIds, ['mixed'])
  assert.deepEqual(published, [10,20])
  assert.deepEqual(reads, [], 'Ordered counts must avoid extra reads')
  h.service.changed({ kinds: ['items'] })
  h.advance(1710)
  failed.reject(new Error('Badge unavailable'))
  await settle()
  assert.deepEqual(reads, ['bots.list'], 'A missing count requires a catalog read')
  assert.deepEqual(published, [10,20])
  h.service.dispose()
  stop()
  console.log('Delayed counts remain ordered, with no catalog reads. Missing count triggered one list read')
}

// A delayed badge read must not hold a saved reply, even across overlapping room updates.
async function queuedNotices() {
  const held = Promise.withResolvers()
  const clock = virtualClock()
  const r = readers(clock)
  const off = r.watch()
  const h = host({
    needsYouCounts: () => held.promise,
    emit: notice => r.emit('local', notice)
  }, clock)
  r.open('local', 'cairn', 'live')
  r.open('local', 'other', 'unrelated')
  r.open('two', 'cairn', 'remote')
  for (const call of r.calls) call.resolve('opened')
  await settle()
  h.service.changed({ kinds: ['items'] })
  h.advance(25)
  h.room('cairn')
  h.advance(26)
  await settle()
  assert.deepEqual(r.calls.slice(3).map(c => c.name), ['live'], 'Pending badge blocked the room')
  for (let i = 1; i <= 30; i++) {
    h.advance(26 + 10 * i)
    h.room('cairn')
  }
  h.advance(400)
  await settle()
  assert.equal(r.calls.length, 4, 'Never issue parallel transcript reads for one room')
  r.calls[3].resolve('running')
  await settle()
  r.calls[4].resolve('saved')
  await settle()
  assert.deepEqual(r.display.slice(3), ['running', 'saved'])
  assert.deepEqual(r.calls.slice(3).map(c => c.name), ['live', 'live'])
  assert.equal(r.groups.length, 1, 'The sidebar still coalesces a burst')
  off()
  r.close()
  h.room('cairn')
  h.service.dispose()
  held.resolve({ at: 1, counts: { a: 0 } })
  r.groups[0].resolve({ groups: [] })
  await settle()
  h.advance(5000)
  assert.deepEqual(h.forRoom('cairn'), [25, 150, 275, 400])
  assert.equal(h.events.length, 4, 'Disposal must cancel room timers and outstanding counts')
  assert.equal(r.groups.length, 1)
  assert.equal(r.calls.length, 5)
  console.log('Live transcript progressed under delayed counts with one trailing read')
}

// The composer must keep explaining a failed post while another agent's replies arrive.
function concurrentErrors(createRoot, flushSync) {
  const react = require('react')
  let contactRegained
  const { useBotGroupRoomNotices } = load(roomNotices, {
    react,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': {},
    '@/i18n/use-translate': {},
    '@/lib/use-latest-handler': {},
    '@/lib/bot-hosts': { botTarget: () => ({ environmentId: 'one' }) },
    '@/runtime/hosts/connections/runtime-host-contact-regained': {
      subscribeRuntimeHostContactRegained: (_, callback) => { contactRegained = callback }
    },
    '@/runtime/rpc/targets/runtime-client-target': { runtimeTargetEnvironmentId: t => t.environmentId },
    '../../../../../shared/execution-host/execution-host': {},
    '../../../../../shared/bots/groups/bot-group-mentions': {},
    '@/store/native-chat/replies/native-chat-reply-target': {},
    '../../native-chat/host-access/use-native-chat-host-outage': { useNativeChatHostOutage: () => null },
    '../../native-chat/host-access/use-native-chat-host-outage-notice': { useNativeChatHostOutageNotice: () => null },
    '@/store/native-chat/drafts/native-chat-composer-draft-store': {},
    '@/store/native-chat/drafts/native-chat-draft-views': {},
    '../avatars/BotAvatar': {},
    './BotGroupReplyPicker': {}
  })
  const root = createRoot(document.createElement('div'))
  let room
  function Capture() {
    room = useBotGroupRoomNotices({ hostId: 'one' })
    return null
  }
  try {
    flushSync(() => root.render(react.createElement(Capture)))
    flushSync(() => room.setError('post refused'))
    flushSync(() => room.setReadError(null))
    assert.equal(room.notices[0].text, 'post refused')
    flushSync(() => room.setReadError('read failed'))
    assert.equal(room.notices[0].text, 'post refused')
    flushSync(() => room.setError(null))
    assert.equal(room.notices[0].text, 'read failed')
    flushSync(() => room.setReadError(null))
    assert.deepEqual(room.notices, [])
    flushSync(() => { room.setError('post'); room.setReadError('read') })
    flushSync(() => contactRegained())
    assert.deepEqual(room.notices, [])
    console.log('Transcript refreshes leave post failures visible until a successful retry or reconnection')
  } finally {
    flushSync(() => root.unmount())
  }
}

async function guest() {
  const { Window } = require('happy-dom')
  const window = new Window({ settings: {
    disableJavaScriptEvaluation: true,
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
    disableIframePageLoading: true
  } })
  Object.assign(globalThis, {
    window, document: window.document, HTMLElement: window.HTMLElement,
    Node: window.Node, ResizeObserver: window.ResizeObserver
  })
  const { createElement, createContext, useContext } = require('react')
  const { createRoot } = require('react-dom/client')
  const { flushSync } = require('react-dom')
  const locale = createContext('en-US')
  const stub = () => null
  const t = (_, text, args) => text.replace(/{{(\w+)}}/g, (_, key) => args[key])
  let update
  const started = 1700000000000
  let rows = 0
  class TrackDate extends Date {
    toLocaleString(...args) {
      if (this.valueOf() >= started && this.valueOf() < started + 100) rows++
      return super.toLocaleString(...args)
    }
  }
  const input = {
    feed: {
      viewer: { name: 'Courier', role: 'contributor', expiresAt: started + 1000000 },
      online: ['Courier'], page: {
        agents: [], title: 'Cairn', before: null,
        lines: Array.from({ length: 40 }, (_, n) => ({
          at: started + n, sequence: 1 + n, name: 'Aster', speaker: 'guest',
          text: 'Step ' + n, asked: ['Wren'],
          replies: [{ name: 'Wren', status: 'completed', text: 'Result ' + n }]
        }))
      }
    },
    ended: false, post: () => assert.fail('Unexpected send')
  }
  const { RoomGuest } = load(view, {
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: require('react'),
    'react-dom/client': { createRoot },
    '../../assets/renderer.css': {},
    'lucide-react': { ArrowRight: stub, Bot: stub, Check: stub, Users: stub },
    '@/components/ui/badge': { Badge: 'span' },
    '@/components/ui/button': { Button: 'button' },
    '@/i18n/use-translate': { useTranslate: () => t, useIntlLocale: () => useContext(locale) },
    '#shared/collections/structural-value-equality': load('src/shared/collections/structural-value-equality.ts'),
    './room-client': {},
    './room-recipients': read(view).includes("'./room-recipients'") ? load(recipients) : {},
    './use-guest-room': { useGuestRoom: () => input },
    './use-guest-viewport': { useGuestViewport: page => ({ page, viewport: null }) },
    './RoomCode': { RoomMessage: ({ text }) => text },
    './RoomPrompt': { RoomPrompt: ({ onChange, text }) => { update = onChange; return text } }
  }, { Date: TrackDate })
  const root = createRoot(window.document.body.appendChild(window.document.createElement('div')))
  const client = { retry: null }
  const render = (lang = 'en-US') => flushSync(() => root.render(
    createElement(locale.Provider, { value: lang }, createElement(RoomGuest, { client }))
  ))
  const clone = () => { input.feed = structuredClone(input.feed); return input.feed.page.lines.at(-1) }
  try {
    render()
    assert.equal(rows, 80, 'Count both time labels for all 40 human posts')
    rows = 0
    const start = performance.now()
    for (let i = 1; i <= 12; i++) flushSync(() => update('x'.repeat(i)))
    const typing = rows
    const elapsedMs = Math.round((performance.now() - start) * 10) / 10
    assert(document.body.textContent.includes('xxxxxxxxxxxx'))
    rows = 0
    const next = clone()
    next.replies[0].status = 'pending'
    next.replies[0].text = 'Streaming on Cairn'
    render()
    const streaming = rows
    assert(document.body.textContent.includes('Streaming on Cairn'))
    assert(document.body.textContent.includes('Live'))
    console.log('Guest 40 rows, 12 draft edits and 1 streamed change', { typing, streaming, elapsedMs })
    assert.equal(typing, 0, 'A keystroke re-formatted existing room rows')
    assert.equal(streaming, 2, 'Only the row carrying the new reply may need time formatting')
    rows = 0
    const completed = clone()
    completed.replies[0].status = 'completed'
    completed.replies[0].name = 'Falcon'
    completed.name = 'Another guest'
    completed.asked = ['Falcon']
    completed.replyTo = 'Courier'
    render()
    assert.equal(rows, 2)
    assert(!document.body.textContent.includes('Live'))
    for (const word of ['Another guest', 'Falcon', 'Reply to Courier']) assert(document.body.textContent.includes(word))
    rows = 0
    clone()
    render()
    assert.equal(rows, 0)
    render('fr-FR')
    assert.equal(rows, 80, 'Locale context must refresh every visible row')
    input.ended = true
    input.feed = undefined
    render()
    assert(!document.body.textContent.includes('Streaming on Cairn'))
    assert(!document.body.textContent.includes('xxxxxxxxxxxx'))
    concurrentErrors(createRoot, flushSync)
  } finally {
    flushSync(() => root.unmount())
    await window.happyDOM.close()
  }
}

for (const test of [owner, slowTranscript, boundedLists, changedHosts, queuedNotices, countOrder, guest]) {
  try { await test() }
  catch (error) { console.error(error); process.exitCode = 1 }
}
