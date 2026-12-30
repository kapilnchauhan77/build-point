import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { matchesReview, projectPair, undoPair } from './project-pair.ts'
import { prepareGroupSetup } from './overlay.mjs'

const project = { id: 'forest', displayName: 'Forest', sourceRepoIds: ['repo'] }
const repo = { id: 'repo', path: '/synthetic/forest' }
const setup = { projectId: 'forest', repoId: 'repo', hostId: 'local', setupState: 'ready' }
const state = {
  activeOrcaProfileId: 'one',
  orcaProfileSwitching: false,
  settings: {},
  projects: [project],
  projectHostSetups: [setup],
  repos: [repo]
}
const agent = (id, name, agent) => ({
  agent,
  id,
  name,
  projectId: 'forest',
  hostId: 'local',
  paused: false,
  folderWorkspaceId: 'folder-' + id,
  members: []
})
const a = agent('a', 'Wren', 'claude')
const b = { ...agent('b', 'Falcon', 'codex'), permissionMode: 'ask', launchRevision: 2 }
const c = agent('c', 'Kite', 'gemini')
const bots = [b, c, a]
const before = structuredClone({ state, bots })
const read = (roster = bots, changes = {}) =>
  projectPair({ ...state, ...changes }, 'forest', roster, true)
const pair = read()
assert.deepEqual(
  pair.members.map((bot) => bot.id),
  ['a', 'b']
)
assert.deepEqual({ state, bots }, before)
assert.equal(projectPair(state, 'forest', bots, false), null)
assert.equal(projectPair(state, '', bots, true), null)

// Decline ambiguous or nonlocal projects even when both bots are labeled local.
for (const changes of [
  { orcaProfileSwitching: true },
  { activeOrcaProfileId: null },
  { teammateViewReturnTarget: {} },
  { projects: [project, { ...project, id: 'other' }] },
  { projects: [{ ...project, cloudTarget: {} }] },
  { projects: [{ ...project, members: [{ repoId: 'repo', sourceHostId: 'ssh:x' }] }] },
  { projectHostSetups: [{ ...setup, runtimeOwnerEnvironmentId: 'paired' }] },
  { projectHostSetups: [setup, { ...setup, hostId: 'runtime:x' }] },
  { projectHostSetups: [{ ...setup, setupState: 'setting-up' }] },
  { repos: [] },
  { repos: [repo, repo] },
  { repos: [{ ...repo, connectionId: 'ssh' }] },
  { repos: [{ ...repo, executionHostId: 'runtime:x' }] },
  { settings: { botsEnabled: false } },
  { settings: { disabledTuiAgents: ['claude'] } },
  { settings: { nativeChatProviders: { codex: false } } }
]) {
  assert.equal(read(bots, changes), null, JSON.stringify(changes))
}

// A paused second candidate still makes the intended recipient uncertain.
for (const roster of [
  [a],
  [a, b, { ...a, id: 'extra', paused: true }],
  [a, b, agent('d', 'Lark', 'codex')],
  [a, { ...b, projectId: 'elsewhere' }],
  [a, { ...b, hostId: 'runtime:paired' }],
  [a, { ...b, paused: true }],
  [a, { ...b, members: [{}] }],
  [a, { ...b, shares: [{}] }],
  [a, { ...b, id: 'a' }],
  [a, { ...b, name: 'wren' }],
  [a, b, { ...c, id: 'a', projectId: 'another' }],
  [a, { ...b, folderWorkspaceId: a.folderWorkspaceId }]
]) {
  assert.equal(read(roster), null, JSON.stringify(roster))
}

// A host-qualified key, profile or permission change invalidates an in-progress review.
const picked = ['local\0a', 'local\0b']
assert.equal(matchesReview(pair.identity, read([a, b]), picked, 2), true)
assert.equal(matchesReview(pair.identity, read(), picked, 1), false)
for (const latest of [
  read(bots, { activeOrcaProfileId: 'two' }),
  read(bots, { repos: [{ ...repo, path: '/synthetic/moved' }] }),
  read([a, { ...b, id: 'b2' }]),
  read([a, { ...b, name: 'Lark' }]),
  read([a, { ...b, permissionMode: 'full-access' }]),
  read([a, { ...b, launchRevision: 3 }]),
  read([a, { ...b, hostId: 'runtime:paired' }])
]) {
  assert.equal(matchesReview(pair.identity, latest, picked, 2), false)
}
assert.deepEqual(undoPair([...picked, 'local\0c'], picked), ['local\0c'])
assert.deepEqual(undoPair(['local\0b', 'local\0a', 'local\0c'], ['local\0a']), [
  'local\0b',
  'local\0c'
])
console.log('Passed local pair eligibility, identity changes and undo.')

// Optional in-memory renderer staging against the pinned source. Never start the desktop.
if (process.argv[2]) {
  const root = resolve(process.argv[2])
  const { parse } = createRequire(resolve(root, 'package.json'))('@babel/parser')
  const files = new Map()
  prepareGroupSetup({
    write: (file, text) => files.set(file, text),
    edit(file, changes) {
      if (!file.endsWith('/BotGroupMembersDialog.tsx')) return
      let source = readFileSync(resolve(root, file), 'utf8')
      for (const [find, replace] of changes) {
        assert.equal(
          source.split(find).length,
          2,
          'Unexpected .327 anchor in ' + file + '\n' + find
        )
        source = source.replace(find, () => replace)
      }
      files.set(file, source)
    }
  })
  for (const [file, source] of files) {
    parse(source, { sourceType: 'module', sourceFilename: file, plugins: ['typescript', 'jsx'] })
  }
  console.log('Parsed the .327 member dialog and staged group setup files in memory.')
}
