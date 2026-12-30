import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function folder(path) {
  mkdirSync(path, { mode: 0o700, recursive: true })
  return path
}

function namespace(...parts) {
  const probe = join(...parts, 'orca-retirement-probe')
  if (process.platform === 'win32') return 'local:windows:' + probe.toLowerCase()
  const path = process.platform === 'darwin' ? probe.replace(/^\/private\/tmp\//, '/tmp/') : probe
  return 'local:posix:' + path
}

function catalog(api, work) {
  const path = folder(join(work, 'north', 'Pier.git'))
  const peer = folder(join(work, 'south', 'Pier'))
  const bay = folder(join(work, 'Bay'))
  const current = join(work, 'current')
  const first = { id: 'first', kind: 'git', path }
  const input = {
    settings: { workspaceDir: join(work, 'SOURCE-ONLY'), nestWorkspaces: true },
    repos: [
      first,
      { ...first, id: 'alias' },
      { id: 'peer', path: peer },
      { id: 'bay', path: bay, kind: 'git', worktreeBasePath: '../SOURCE-OVERRIDE' },
      { id: 'missing', path: join(work, 'not-present') },
      { id: 'remote', path, connectionId: 'other' },
      { id: 'shared', path, sharedFrom: 'other' },
      { id: 'runtime', path, runtimeOwnerEnvironmentId: 'other' },
      { id: 'foreign', path, sourceHostId: 'ssh:other' },
      { id: 'notes', path: folder(join(work, 'notes')), kind: 'folder' },
      { id: 'twice', path: folder(join(work, 'twice')) },
      { id: 'twice', path: peer, executionHostId: 'ssh:other' }
    ],
    retiredWorktreeNamesByRepo: {
      first: [' NAUTILUS ', 'Coral-4', 'CORAL-4', 'coral-1', 'coral-0002', 3, 'SOURCE-ONLY'],
      alias: { exhaustedTiers: 2, names: ['Nautilus-3', 'coral-4', 'coral-2', '../seahorse'], extra: 'SOURCE-ONLY' },
      peer: { exhaustedTiers: 1.5, names: ['Starfish-6', null, {}, 'otter-1000000'] },
      twice: ['Hammerhead-9'],
      remote: ['Dolphin-8'],
      shared: ['Dolphin-9'],
      runtime: ['Dolphin-10'],
      foreign: ['Dolphin-11'],
      missing: ['Sawfish-7'],
      notes: ['Otter-5'],
      unknown: ['Octopus-5']
    },
    retiredWorktreeNamesByNamespace: {
      [namespace(work, 'SOURCE-OVERRIDE', 'Bay')]: ['Manatee-7'],
      [namespace(work, 'SOURCE-ONLY', 'unused')]: ['Sawfish-8'],
      'ssh:SOURCE-ONLY': ['Otter-8']
    }
  }
  function assign(raw) {
    const state = {
      settings: { workspaceDir: current, nestWorkspaces: true },
      repos: [], projectGroups: [], folderWorkspaces: [], worktreeMeta: {}
    }
    const report = { otherProjects: 0, unavailable: [] }
    api.assignCatalog(state, new Map(Object.entries(raw)), report, [])
    return state
  }
  const before = JSON.stringify(input)
  const saved = assign(input)
  assert.equal(JSON.stringify(input), before)
  const find = path => saved.repos.find(repo => repo.path === path).id
  assert.deepEqual(saved.retiredWorktreeNamesByRepo, {
    [find(path)]: { exhaustedTiers: 2, names: ['coral-4', 'nautilus-3'] },
    [find(peer)]: { exhaustedTiers: 0, names: ['starfish-6'] },
    [find(bay)]: { exhaustedTiers: 0, names: ['manatee-7'] }
  })
  assert.deepEqual(saved.retiredWorktreeNamesByNamespace, {
    [namespace(current, 'Pier')]: { exhaustedTiers: 2, names: ['coral-4', 'nautilus-3', 'starfish-6'] },
    [namespace(current, 'Bay')]: { exhaustedTiers: 0, names: ['manatee-7'] }
  })
  assert.ok(!JSON.stringify(saved).includes('SOURCE-'))
  const flat = assign({
    settings: { workspaceDir: join(work, 'SOURCE-ONLY'), nestWorkspaces: false },
    repos: [first, { id: 'peer', path: peer }, { id: 'bay', path: bay, worktreeBasePath: {} }],
    retiredWorktreeNamesByNamespace: {
      [namespace(work, 'SOURCE-ONLY')]: { exhaustedTiers: 1_000_000, names: ['Manatee-2'] }
    }
  })
  const capped = { exhaustedTiers: 999_999, names: [] }
  assert.deepEqual(flat.retiredWorktreeNamesByRepo, {
    [flat.repos[0].id]: capped,
    [flat.repos[1].id]: capped
  })
  assert.deepEqual(flat.retiredWorktreeNamesByNamespace, { [namespace(current, 'Pier')]: capped })
  const broken = assign({
    ...input, retiredWorktreeNamesByNamespace: [], retiredWorktreeNamesByRepo: {
      first: { exhaustedTiers: '20', names: { id: 'dolphin' } },
      alias: { exhaustedTiers: -1, names: ['private', 'otter-1', 'otter-3-4'] }
    }
  })
  assert.deepEqual(broken.retiredWorktreeNamesByRepo, {})
  assert.deepEqual(broken.retiredWorktreeNamesByNamespace, {})
}

function roundTrip(api, work, format) {
  const root = folder(join(work, 'profile-' + format))
  const target = folder(join(work, 'destination-' + format))
  const stage = folder(join(target, 'preview'))
  const { id } = api.createDefaultLocalOrcaProfile(Date.now())
  const dir = folder(join(root, 'profiles', id))
  const dataFile = join(dir, 'orca-data.json')
  const databaseFile = join(dir, 'profile-state.db')
  const settings = { workspaceDir: join(work, 'SOURCE-ONLY'), nestWorkspaces: false }
  const path = folder(join(work, 'local-' + format))
  const serializedState = JSON.stringify({
    schemaVersion: 1,
    settings,
    repos: [{ id: 'prior', path, kind: 'git' }],
    retiredWorktreeNamesByRepo: { prior: { exhaustedTiers: 3, names: ['Coral-2', 'Otter-8'] } },
    retiredWorktreeNamesByNamespace: { [namespace(settings.workspaceDir)]: ['Seahorse-6'] }
  })
  writeFileSync(join(root, 'orca-profile-index.json'), JSON.stringify({
    schemaVersion: 1, activeProfileId: id, profiles: [{ id, kind: 'local', name: 'Fixture' }]
  }))
  if (format === 'json') {
    writeFileSync(dataFile, serializedState)
  } else {
    api.migrateProfileStateToSqlite({
      profileId: id, dataFile, databaseFile, expectedLegacyJson: undefined, serializedState
    }).authority.close()
  }
  const preview = api.prepareImport({ action: 'preview', root, target, stage, known: [] })
  api.verifyInput(preview.fence)
  const profile = preview.receipts[0].profile
  const result = api.readProfileStateDomains(join(stage, profile.id, 'profile-state.db'), profile.id, [
    'repos', 'retiredWorktreeNamesByRepo', 'retiredWorktreeNamesByNamespace'
  ])
  assert.equal(result.kind, 'values')
  const mapped = result.values.get('repos')[0].id
  assert.notEqual(mapped, 'prior')
  const kept = { exhaustedTiers: 3, names: ['otter-8', 'seahorse-6'] }
  assert.deepEqual(result.values.get('retiredWorktreeNamesByRepo'), { [mapped]: kept })
  const spaces = result.values.get('retiredWorktreeNamesByNamespace')
  assert.deepEqual(Object.values(spaces), [kept])
  assert.ok(!JSON.stringify(spaces).includes('SOURCE-ONLY'))
}

export function verifyCatalogRetirements(api, work) {
  const root = mkdtempSync(join(work, 'retirements-'))
  try {
    catalog(api, root)
    for (const format of ['json', 'sqlite']) roundTrip(api, root, format)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
