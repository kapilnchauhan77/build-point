import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileFunction } from 'node:vm'

// Keep the real .327 launch intent, wire params, draft key, literal document and pending-tab logic.
// State, IPC, layout and storage are isolated collaborators. Any unexpected request fails the proof.
async function load(stage) {
  const require = createRequire(join(stage, 'package.json'))
  const renderer = join(stage, 'src/renderer/src')
  const staged = join(renderer, 'components/build-point-import/continue-chat.ts')
  const source = existsSync(staged)
    ? staged
    : fileURLToPath(new URL('./continue-chat.ts', import.meta.url))
  const root = dirname(source)
  assert.match(
    readFileSync(join(root, 'ArchiveReader.tsx'), 'utf8'),
    /chat\.continueChat\(text, thread\.provider, destination, signal, thread\.title\)/
  )
  const local = new Set([
    'lib/agent-session/launch/structured-agent-session-launch-intent',
    'lib/agent-session/launch/structured-agent-session-launch-errors',
    'runtime/rpc/targets/runtime-worktree-selector',
    'runtime/workspace-layout/intents/layout-owner-pending-tabs',
    'store/native-chat/drafts/native-chat-draft-scope'
  ])
  const build = await require('esbuild').build({
    stdin: {
      contents: `export { continueChat, continuationDestination } from ${JSON.stringify(source)}
export { defaultAgentChatLabel } from '#shared/agent-session/conversation-naming/agent-session-chat-label'
export { isAgentSessionConversationName } from '#shared/agent-session/conversation-naming/agent-session-conversation-name'
export { logicalMessages, mergeHistory, readArchivePage } from ${JSON.stringify(join(root, 'ArchiveReader.tsx'))}
export { draftContext } from ${JSON.stringify(join(root, 'ArchiveMessages.tsx'))}
export { beginPendingTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
export { structuredAgentSessionDraftScopeKey as draftKey } from '@/store/native-chat/drafts/native-chat-draft-scope'`,
      resolveDir: renderer
    },
    platform: 'node',
    external: ['react', 'react/*', 'lucide-react', 'sonner'],
    format: 'cjs',
    bundle: true,
    write: false,
    alias: { '#shared': join(stage, 'src/shared') },
    plugins: [
      {
        name: 'offline-continue',
        setup(builder) {
          builder.onResolve({ filter: /^@\// }, ({ path }) =>
            local.has(path.slice(2))
              ? { path: join(renderer, `${path.slice(2)}.ts`) }
              : { path, external: true }
          )
        }
      }
    ]
  })
  return compileFunction(build.outputFiles[0].text, ['module', 'exports', 'require'])
}

const worktree = 'demo::/example'
const original = 'existing'
const plain = '[Bot: Test](bot:test)\n\n/run <x> ![pic](file:///ignored)'

function fixture(run) {
  const workspace = { id: worktree, path: '/example', instanceId: 'a' }
  const drafts = new Map()
  const requests = []
  const first = Object.freeze({
    id: 'initial',
    entityId: original,
    worktreeId: worktree,
    executionHostId: 'local',
    contentType: 'agent-session',
    label: 'Claude Chat'
  })
  const tabs = [first]
  const labels = []
  const state = {
    activeWorktreeId: worktree,
    active: first,
    getActiveTab: (id) => (id === worktree ? state.active : null),
    getTab: (id) => tabs.find((tab) => tab.id === id) ?? null,
    setTabCustomLabel: (id, label, options) => {
      assert.equal(id, state.focus.tabId)
      assert.notEqual(id, first.id)
      assert.equal(options.recordInteraction, false)
      const tab = state.getTab(id)
      assert.equal(tab, state.active)
      assert.equal(tab.entityId, state.focus.sessionId)
      assert.equal(tab.executionHostId, 'local')
      assert.ok(drafts.has(module.exports.draftKey(tab.entityId)))
      assert.ok(module.exports.isAgentSessionConversationName(label))
      assert.equal(tab.customLabel, undefined)
      tab.customLabel = label
      labels.push({ id, label })
    },
    activeOrcaProfileId: 'local-test',
    activeWorkspaceExecutionHostId: 'local',
    workspace,
    settings: { defaultTuiAgent: 'codex', disabledTuiAgents: [] },
    readLocalAgentInventory: () => ({ ids: state.installed ?? ['claude', 'codex'] })
  }
  const module = { exports: {} }
  const api = {
    useAppStore: { getState: () => state },
    appStoreActions: {
      setActiveView: (view) => {
        state.view = view
      }
    },
    isWebClientLocation: () => state.web,
    workspaceIsProvenLocal: () => !state.ambiguous,
    resolveStructuredAgentSessionOwner: () => state.owner ?? 'local',
    selectWorkspaceByHostTarget: (_, target) => {
      assert.equal(target.hostId, 'local')
      return state.workspace
    },
    structuredAgentSessionTargetForHost: (host) => ({ kind: host }),
    chatProviderAgents: (host) => {
      assert.equal(host, 'local')
      return ['claude', 'codex']
    },
    supportsStructuredAgentSessionCreateMessage: async (target) => {
      requests.push({ target, method: 'capability' })
      return !state.legacy
    },
    askHostCreateSupport: async (target, worktree, agent) => {
      requests.push({ target, method: 'support', worktree, agent })
      state.onSupport?.()
      return { kind: state.decline ? 'declined' : 'admitted' }
    },
    callStructuredAgentSession: async (target, method, params) => {
      requests.push({ target, method, params })
      if (state.refusal) {
        return { ok: false }
      }
      const sessionId = params.envelope.sessionId
      const page = { sessionId, items: [], submissions: [] }
      const value = { sessionId, page, fence: 1, unconfirmedClientMessageIds: [] }
      state.onCreate?.(value)
      return { ok: true, value, replayed: state.replayed ?? false }
    },
    findChatTabOnHost: (_, id, entity, owner) =>
      state.collision ??
      tabs.find(
        (tab) =>
          tab.contentType === 'agent-session' &&
          tab.worktreeId === id &&
          tab.entityId === entity &&
          tab.executionHostId === owner
      ),
    readStructuredChatTabSavedName: (tab) => tab.savedName ?? null,
    publishStructuredAgentSessionCreateHydration: (intent) => {
      assert.equal(intent.target.kind, 'local')
    },
    openStructuredAgentSessionProvisionalTab: (args) => {
      assert.equal(args.executionHostId, 'local')
      assert.equal(args.worktreeId, worktree)
      const settle = module.exports.beginPendingTab('slot', worktree, args.sessionId, {
        kind: 'open'
      })
      queueMicrotask(() => {
        const shown = {
          id: `shown-${tabs.length}`,
          contentType: 'agent-session',
          worktreeId: args.worktreeId,
          entityId: args.sessionId,
          executionHostId: args.executionHostId,
          label: module.exports.defaultAgentChatLabel(args.agent)
        }
        if (!state.lost) {
          tabs.push(shown)
        }
        state.beforeTab?.(args.sessionId, shown)
        settle(state.lost ? null : shown.id)
      })
      return { id: 'slot', entityId: args.sessionId }
    },
    activateStructuredAgentSessionTab: (args) => {
      const shown = state.getTab(args.tabId)
      if (!shown || shown.entityId !== args.sessionId || args.target.kind !== 'local') {
        return false
      }
      state.focus = args
      state.active = shown
      state.onActivate?.(shown)
      return true
    },
    readNativeChatComposerDraft: (scope) => drafts.get(scope) ?? { text: '', images: [] },
    updateNativeChatComposerDraft: (scope, draft, policy, _, position) => {
      assert.equal(policy, 'immediate')
      assert.equal(position.target, state.focus.tabId)
      assert.equal(scope, module.exports.draftKey(state.focus.sessionId))
      assert.equal(drafts.has(scope), false)
      drafts.set(scope, draft)
      state.afterDraft?.()
    }
  }
  run(module, module.exports, (name) =>
    name === 'react' ? { memo: (component) => component } : api
  )
  const oldKey = module.exports.draftKey(original)
  drafts.set(oldKey, { text: 'unsent', images: ['old-image'] })
  return { ...module.exports, state, requests, drafts, oldKey, labels, tabs }
}

async function verifyArchiveReads({
  mergeHistory,
  logicalMessages,
  draftContext,
  readArchivePage
}) {
  const row = (id) => ({ id, role: 'user', text: String(id), part: false, attachments: [] })
  const page = (first) => Array.from({ length: 40 }, (_, index) => row(first + index))
  const latest = [{ ...row(999), text: 'most recent question' }]
  const first = page(81)
  first[0] = { ...first[0], text: 'together', part: true }
  let window = mergeHistory(
    undefined,
    { before: 0, around: 99 },
    {
      results: first,
      more: true,
      newer: true,
      recent: latest
    }
  )
  const previous = page(41)
  previous[39] = { ...previous[39], text: 'written ', attachments: [{ id: 3 }] }
  window = mergeHistory(window, { before: 81 }, { results: previous, more: true })
  const joined = logicalMessages(window.rows)[39]
  assert.equal(joined.message.text, 'written together')
  assert.equal(joined.lastId, 81)
  assert.deepEqual(joined.message.attachments, [{ id: 3 }])
  assert.equal(previous[39].text, 'written ')
  window = mergeHistory(window, { before: 41 }, { results: page(1), more: false })
  for (const after of [120, 160, 200]) {
    window = mergeHistory(
      window,
      { before: 0, after },
      { results: page(after + 1), newer: after < 200 }
    )
  }
  assert.equal(window.rows[0].id, 121)
  assert.equal(window.rows.at(-1).id, 240)
  assert.ok(window.older && !window.newer)
  window = mergeHistory(window, { before: 121 }, { results: first, more: true })
  assert.equal(window.rows.at(-1).id, 200)
  assert.ok(window.newer)
  const context = draftContext({ title: 'Thread', firstPrompt: 'archive-only-preview' }, [
    ...window.recent,
    { role: 'tool', text: 'private tool output' }
  ])
  assert.match(context, /most recent question/)
  assert.match(context, /“Thread”/)
  assert.doesNotMatch(context, /private tool output|together|archive-only-preview/)
  const excerpt = draftContext({ title: 'Thread' }, [
    { role: 'user', author: 'Agent', text: '🌲'.repeat(7_000) },
    { role: 'user', text: 'My own question' }
  ])
  assert.match(excerpt, /<excerpt>\nAgent\n🌲+\n\nYou\nMy own question\n<\/excerpt>/u)
  assert.ok(excerpt.isWellFormed())
  assert.ok(excerpt.split('<excerpt>\n')[1].split('\n</excerpt>')[0].length <= 14_000)
  const skipped = new AbortController()
  skipped.abort()
  const offline = {
    page: () => {
      throw new Error('Abandoned read')
    }
  }
  assert.equal(await readArchivePage(offline, 'local-test', {}, skipped.signal), undefined)
}

async function verifyImportedLabels(run) {
  const chat = fixture(run)
  const destination = chat.continuationDestination('claude', 'local-test')
  const text = 'Private edited prompt that must never become a title'
  const sendToDraft = (title) => chat.continueChat(text, 'claude', destination, undefined, title)
  await sendToDraft('  Orchard\n\u202e\t\0plan \ud800🌱 ')
  assert.deepEqual(chat.labels, [{ id: 'shown-1', label: 'Imported · Orchard plan 🌱' }])
  await sendToDraft(`${'z'.repeat(34)}👩‍💻 notes`)
  assert.equal(chat.labels[1].label, `Imported · ${'z'.repeat(34)}…`)
  await sendToDraft(' \u202e \u200c\n')
  assert.equal(chat.labels[2].label, 'Imported chat')
  assert.equal(chat.tabs[0].customLabel, undefined)
  assert.equal(chat.tabs[1].customLabel, 'Imported · Orchard plan 🌱')
  assert.ok(chat.labels.every(({ label }) => label.length <= 48 && !label.includes('Private')))
  assert.equal(JSON.stringify(chat.requests).includes('Orchard'), false)
  assert.equal(JSON.stringify(chat.requests).includes('Private'), false)
  assert.deepEqual(
    chat.requests.map(({ method }) => method),
    Array.from({ length: 3 }, () => ['capability', 'support', 'agentSession.create']).flat()
  )

  for (const patch of [
    { customLabel: 'My new name' },
    { savedName: 'Named in another window' },
    { label: 'Existing display name' }
  ]) {
    const test = fixture(run)
    test.state.beforeTab = (_, shown) => Object.assign(shown, patch)
    await test.continueChat(text, 'codex', undefined, undefined, 'Archived')
    assert.equal(test.drafts.size, 2)
    assert.deepEqual(test.labels, [])
  }
  const moved = fixture(run)
  moved.state.beforeTab = () => {
    moved.state.active = { id: 'other', entityId: 'elsewhere' }
  }
  await assert.rejects(moved.continueChat(text, 'claude'), /No context/)
  assert.equal(moved.state.focus, undefined)
  assert.deepEqual(moved.labels, [])
  assert.equal(moved.drafts.size, 1)

  const switched = fixture(run)
  switched.state.onActivate = () => {
    switched.state.orcaProfileSwitching = true
  }
  await assert.rejects(switched.continueChat(text, 'claude'), /local project/)
  assert.equal(switched.drafts.size, 1)
  assert.deepEqual(switched.labels, [])
  for (const change of [
    (t) => {
      t.state.active = t.tabs[0]
    },
    (t) => {
      t.state.activeOrcaProfileId = 'other-profile'
    },
    (t) => {
      t.state.activeWorkspaceExecutionHostId = 'remote'
    },
    (t) => {
      t.state.active.executionHostId = 'remote'
    },
    (t) => {
      t.state.active.entityId = original
    },
    (t) => {
      t.state.getTab = () => t.tabs[0]
    }
  ]) {
    const stale = fixture(run)
    stale.state.afterDraft = () => change(stale)
    await stale.continueChat(text, 'claude', undefined, undefined, 'Archived')
    assert.deepEqual(stale.labels, [])
    assert.equal(stale.state.view, undefined)
  }
}

export async function verifyContinueChat(stage) {
  const run = await load(resolve(stage))
  const good = fixture(run)
  await verifyArchiveReads(good)
  await verifyImportedLabels(run)
  for (const [requested, disabled, overrides, installed, expected] of [
    ['Claude', [], {}, undefined, 'claude'],
    ['claude', ['claude'], {}, undefined, 'codex'],
    ['codex', [], { codex: false }, undefined, 'claude'],
    ['claude', [], {}, ['codex'], 'codex'],
    ['Group', [], {}, undefined, 'codex']
  ]) {
    Object.assign(good.state.settings, {
      disabledTuiAgents: disabled,
      nativeChatProviders: overrides
    })
    good.state.installed = installed
    await good.continueChat(plain, requested)
    const { params, method } = good.requests.at(-1)
    assert.equal(method, 'agentSession.create')
    assert.deepEqual(Object.keys(params).sort(), ['agent', 'envelope', 'worktree'])
    assert.equal(params.agent, expected)
    assert.equal(params.worktree, `id:${worktree}`)
    const scope = good.draftKey(params.envelope.sessionId)
    const draft = good.drafts.get(scope)
    assert.equal(draft.text, plain)
    assert.deepEqual(draft.owner, { workspaceId: worktree, executionHostId: 'local' })
    assert.deepEqual(
      draft.document.content,
      plain.split('\n').map((text) => ({
        type: 'paragraph',
        content: text ? [{ type: 'text', text }] : []
      }))
    )
    assert.equal(good.state.view, 'terminal')
  }
  assert.deepEqual(good.drafts.get(good.oldKey), { text: 'unsent', images: ['old-image'] })
  assert.equal(good.drafts.size, 6)
  assert.equal(JSON.stringify(good.requests).includes('[Bot:'), false)
  assert.ok(good.requests.every(({ target }) => target.kind === 'local'))
  const edge = 'z'.repeat(48 * 1024 - 3)
  await good.continueChat(`${edge}🌱`, 'codex')
  assert.equal(good.drafts.get(good.draftKey(good.state.focus.sessionId)).text, edge)

  for (const patch of [
    { activeWorktreeId: null },
    { orcaProfileSwitching: true },
    { activePendingCreationId: 'other' },
    { web: true },
    { activeWorkspaceExecutionHostId: 'ssh:remote' },
    { owner: 'runtime:paired' },
    { ambiguous: true },
    { workspace: null },
    { workspace: { id: worktree, unverified: true } },
    { workspace: { id: worktree, botOwner: {} } },
    { workspace: { id: worktree, runtimeOwnerEnvironmentId: 'server' } },
    { settings: null },
    { settings: { disabledTuiAgents: ['codex', 'claude'] } }
  ]) {
    const test = fixture(run)
    Object.assign(test.state, patch)
    await assert.rejects(test.continueChat(plain, 'codex'), /local project|enabled agents/)
    assert.equal(test.requests.length, 0)
  }
  for (const patch of [
    { legacy: true },
    { replayed: true },
    { decline: true },
    { refusal: true },
    { collision: true },
    { lost: true },
    {
      onCreate: (result) => {
        result.sessionId = original
      }
    },
    {
      onCreate: (result) => {
        result.page.sessionId = original
      }
    },
    {
      onCreate: (result) => {
        result.page.items.push({})
      }
    },
    {
      onCreate: (result) => {
        result.page.submissions.push({})
      }
    },
    {
      onCreate: (result) => {
        result.page.queuedMessages = [{}]
      }
    }
  ]) {
    const test = fixture(run)
    Object.assign(test.state, patch)
    await assert.rejects(test.continueChat(plain, 'codex'), /No context|enabled agents/)
    assert.equal(test.drafts.size, 1)
  }
  const preview = fixture(run)
  const selected = preview.continuationDestination('claude', 'local-test')
  assert.equal(selected.agent, 'claude')
  assert.equal(selected.path, '/example')
  preview.state.activeOrcaProfileId = 'another-profile'
  await assert.rejects(preview.continueChat(plain, 'claude', selected), /local project/)
  preview.state.activeOrcaProfileId = 'local-test'
  preview.state.settings.disabledTuiAgents = ['claude']
  await assert.rejects(preview.continueChat(plain, 'claude', selected), /No context/)
  preview.state.settings.disabledTuiAgents = []
  preview.state.workspace.path = '/moved'
  await assert.rejects(preview.continueChat(plain, 'claude', selected), /No context/)
  assert.equal(preview.requests.length, 0)
  preview.state.workspace.path = '/example'
  const abort = new AbortController()
  preview.state.beforeTab = () => abort.abort()
  await assert.rejects(preview.continueChat(plain, 'claude', selected, abort.signal), /No context/)
  assert.equal(preview.drafts.size, 1)
  const race = fixture(run)
  await assert.rejects(race.continueChat('  ', 'codex'), /conversation text/)
  race.state.onSupport = () => {
    race.state.workspace.instanceId = 'b'
  }
  await assert.rejects(race.continueChat(plain, 'codex'), /No context/)
  assert.equal(
    race.requests.some(({ method }) => method === 'agentSession.create'),
    false
  )
  race.state.onSupport = undefined
  race.state.beforeTab = () => {
    race.state.activeWorkspaceExecutionHostId = 'ssh:remote'
  }
  await assert.rejects(race.continueChat(plain, 'codex'), /local project/)
  assert.equal(race.drafts.size, 1)
  race.state.activeWorkspaceExecutionHostId = 'local'
  race.state.beforeTab = () => {
    race.state.settings.disabledTuiAgents = ['codex']
  }
  await assert.rejects(race.continueChat(plain, 'codex'), /No context/)
  assert.equal(race.drafts.size, 1)
  race.state.settings.disabledTuiAgents = []
  race.state.beforeTab = (id) => race.drafts.set(race.draftKey(id), { text: 'my edit', images: [] })
  await assert.rejects(race.continueChat(plain, 'codex'), /No context/)
  assert.equal([...race.drafts.values()].at(-1).text, 'my edit')
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await verifyContinueChat(process.argv[2])
  console.log(
    'Verified fresh local chat, imported title, provider fallback, inert text, host, selection and draft guards'
  )
}
