// Apply the overlays in memory against pinned sources or read the final stage directly.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileFunction } from 'node:vm'
import { exerciseTouchPicker } from './verify-touch.mjs'
import { prepareCompactWeb } from '../compact-web/overlay.mjs'
import { prepareCompactDesktop } from '../compact-desktop/overlay.mjs'
import { prepareDraftNavigation } from '../prompt/overlay.mjs'
import { prepareChatPicker } from '../chat-picker/overlay.mjs'
import { prepareMobileSelection } from './overlay.mjs'

const root = 'src/renderer/src/'
const bar = root + 'components/tab-bar/strip/'
const chrome = root + 'app-shell/chrome/'
const renderer = bar + 'MobileOpenChatPicker.tsx'

function sources(stage, require) {
  const { transformSync } = require('esbuild')
  const files = new Map()
  const read = (path) => files.get(path) ?? readFileSync(join(stage, path), 'utf8')
  const write = (path, text) => files.set(path, text)
  const edit = (path, pairs) => {
    let text = read(path)
    for (const [from, to] of pairs) {
      assert.equal(text.split(from).length, 2, path + ' ' + from)
      text = text.replace(from, () => to)
    }
    write(path, text)
  }
  if (!existsSync(join(stage, renderer))) {
    const api = { edit, read, write }
    prepareCompactWeb(api)
    prepareCompactDesktop(api)
    prepareDraftNavigation(api)
    prepareChatPicker(api)
    prepareMobileSelection(api)
  }
  const compile = (path) =>
    transformSync(read(path), {
      loader: path.endsWith('tsx') ? 'tsx' : 'ts',
      format: 'cjs',
      target: 'node22',
      jsx: 'automatic'
    }).code
  for (const path of [
    root + 'app-shell/AppWorkspaceShell.tsx',
    chrome + 'CompactWebToolbar.tsx',
    bar + 'tab-bar-surface.tsx',
    renderer,
    bar + 'OpenChatPicker.tsx'
  ])
    compile(path)
  const load = (path, deps = {}) => {
    const mod = { exports: {} }
    compileFunction(compile(path), ['module', 'exports', 'require'], { filename: path })(
      mod,
      mod.exports,
      (name) => {
        assert(Object.hasOwn(deps, name), name)
        return deps[name]
      }
    )
    return mod.exports
  }
  return load
}

export async function verifyMobileSelection(stage) {
  stage = resolve(stage)
  const require = createRequire(join(stage, 'package.json'))
  const load = sources(stage, require)
  const hosts = load('src/shared/execution-host/execution-host.ts')
  const ownership = { resolveStructuredAgentSessionOwner: (s) => s.owner }
  const helpers = load(bar + 'mobile-chat-state.ts', {
    '#shared/execution-host/execution-host': hosts,
    '#shared/folder-workspaces/folder-workspace-worktree': {
      projectGroupIdFromRepoId: (id) => (id.startsWith('folder-workspace:') ? id.slice(17) : null)
    },
    '#shared/worktree/host-qualified-identity': load(
      'src/shared/worktree/host-qualified-identity.ts',
      {
        '../execution-host/execution-host': hosts
      }
    ),
    '@/lib/workspace/ownership/resolve-owner': { isTwinWorkspace: (s) => s.twin },
    '@/lib/workspace/ownership/worktree-runtime-owner-state': { workspaceOwnerKeys: [] },
    '@/runtime/native-chat/session-ownership/structured-agent-session-owner': ownership,
    '@/store/workspaces/selection/workspace-host-target': {
      selectWorkspaceByHostTarget: (s, target) =>
        s.workspace.id === target.id && s.owner === target.hostId ? s.workspace : undefined
    }
  })
  const repo = { id: 'r', displayName: 'Side project' }
  const state = {
    persistedUIReady: true,
    activeWorktreeId: 'w',
    activeView: 'terminal',
    activeModal: 'none',
    owner: 'local',
    activeWorkspaceExecutionHostId: 'local',
    repos: [repo],
    workspace: { id: 'w', instanceId: 'first', repoId: 'r', displayName: 'Search work' },
    projectGroups: [{ id: 'g', name: 'Writing' }]
  }
  const scope = (updates) => helpers.mobileChatScope({ ...state, ...updates }, 'w')
  assert.equal(scope().label, 'Side project / Search work')
  assert.equal(
    scope({ workspace: { ...state.workspace, repoId: 'folder-workspace:g' } }).label,
    'Writing / Search work'
  )
  assert.equal(
    scope({ repos: [{ ...repo, displayName: 'New name' }] }).label,
    'New name / Search work'
  )
  assert.equal(
    scope({
      owner: 'runtime:host',
      activeWorkspaceExecutionHostId: 'runtime:host',
      repos: [repo, { ...repo, executionHostId: 'runtime:host', displayName: 'Hosted' }]
    }).label,
    'Hosted / Search work'
  )
  assert.notEqual(
    scope().key,
    scope({ workspace: { ...state.workspace, instanceId: 'second' } }).key
  )
  for (const change of [
    { twin: true },
    { owner: null },
    { orcaProfileSwitching: true },
    { activeWorktreeId: 'inactive' },
    { activeView: 'settings' },
    { activeModal: 'open' },
    { persistedUIReady: false },
    { activePendingCreationId: 'pending' },
    { activeWorkspaceExecutionHostId: 'runtime:other' },
    { repos: [repo, repo] },
    { repos: [{ ...repo, executionHostId: 'runtime:other' }] },
    { workspace: { ...state.workspace, botOwner: {} } },
    { workspace: { ...state.workspace, unverified: true } }
  ])
    assert.equal(scope(change), null)
  const tab = {
    id: 'chat',
    worktreeId: 'w',
    groupId: 'g',
    entityId: 'conversation',
    contentType: 'agent-session',
    label: 'Untitled',
    createdAt: 1,
    agentSessionAgent: 'codex'
  }
  assert(helpers.mobileTabCurrent(tab, { ...tab }))
  for (const field of Object.keys(tab).concat('executionHostId', 'customLabel')) {
    assert(!helpers.mobileTabCurrent(tab, { ...tab, [field]: 'new' }), field)
  }
  await exerciseTouchPicker({ load, require, helpers, state, ownership, tab })
  console.log('Mobile chat picker scope, touch, search and activation checks passed')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await verifyMobileSelection(process.argv[2] || '.')
}
