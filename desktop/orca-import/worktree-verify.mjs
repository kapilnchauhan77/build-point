import assert from 'node:assert/strict'

export function verifyWorktrees(api, path) {
  const workspace = `repo::${path}`
  const alias = `local|${workspace}`
  const id = 'wt2:local:checkout%3A1'
  const meta = {
    hostId: 'local',
    instanceId: 'checkout:1',
    displayName: 'Current checkout',
    displayNameIsPinned: true,
    isPinned: true,
    linkedIssue: 42,
    comment: 'Keep this note'
  }
  const legacy = { ...meta, displayName: 'Earlier locator' }
  const saved = {
    paneKey: 'pane',
    worktreeId: workspace,
    agent: 'codex',
    providerSession: { key: 'session_id', id: 'terminal', cwd: path },
    state: 'done',
    origin: 'quit',
    capturedAt: 1,
    updatedAt: 2,
    prompt: 'Saved question'
  }
  function read(overrides = {}) {
    const fields = new Map(
      Object.entries({
        repos: [{ id: 'repo', path, displayName: 'Local' }],
        worktreeIdentityAliases: { [alias]: [id] },
        worktreeMetaByIdentity: { [id]: meta },
        workspaceSession: { sleepingAgentSessionsByPaneKey: { pane: saved } },
        ...overrides
      })
    )
    const state = { repos: [], projectGroups: [], folderWorkspaces: [], worktreeMeta: {} }
    const report = { unavailable: [], otherProjects: 0 }
    api.assignCatalog(state, fields, report, [])
    const previews = new Map()
    api.collectTerminalPreviews(previews, fields, 'profile', report.paths)
    const result = state.worktreeMeta[`${state.repos[0].id}::${path}`]
    assert.equal(Object.keys(state.worktreeMeta).length, result ? 1 : 0)
    return { result, preview: previews.get('terminal') }
  }

  const first = read({ worktreeMeta: { [workspace]: legacy } })
  assert.equal(first.preview?.lines[0].text, saved.prompt)
  assert.equal(first.result.displayName, meta.displayName)
  assert.equal(first.result.isPinned, true)
  assert.equal(first.result.comment, meta.comment)
  assert.equal(first.result.linkedIssue, null)
  assert.equal(first.result.instanceId, undefined)
  assert.equal(first.result.hostId, undefined)
  assert.equal(read().result.displayName, meta.displayName)
  const projected = read({ worktreeMeta: { [workspace]: legacy }, worktreeMetaByIdentity: {} })
  assert.equal(projected.result.displayName, legacy.displayName)
  assert.ok(projected.preview)
  const plain = { displayName: 'Unmigrated' }
  for (const data of [
    { worktreeMeta: { [workspace]: plain }, worktreeMetaByIdentity: {} },
    { worktreeMetaByIdentity: { [alias]: plain } }
  ]) {
    const old = read({ ...data, worktreeIdentityAliases: undefined })
    assert.equal(old.result.displayName, plain.displayName)
    assert.ok(old.preview)
  }
  for (const invalid of [
    { worktreeIdentityAliases: { [alias]: [id, 'wt2:local:another'] } },
    { worktreeIdentityAliases: { [alias]: [id, id] } },
    { worktreeIdentityAliases: { [alias]: [id], [`${alias}-different`]: [id] } },
    { worktreeIdentityAliases: { [alias]: ['wt2:runtime%3Aremote:checkout%3A1'] } },
    { worktreeIdentityAliases: { [alias]: id } },
    { worktreeMetaByIdentity: { [id]: null } },
    { worktreeMetaByIdentity: { [id]: { ...meta, instanceId: 'other' } } },
    { worktreeMetaByIdentity: { [id]: { ...meta, hostId: 'ssh:remote' } } },
    { worktreeMetaByIdentity: { [id]: { ...meta, sharedFrom: 'teammate' } } },
    { worktreeMetaByIdentity: { [id]: { ...meta, botOwner: { botId: 'bot' } } } }
  ]) {
    const attempt = read({ worktreeMeta: { [workspace]: legacy }, ...invalid })
    assert.equal(attempt.result, undefined)
    assert.equal(attempt.preview, null)
  }
  const malformed = read({ worktreeIdentityAliases: { 'local|repo::relative': [id] } })
  assert.equal(malformed.result, undefined)
  for (const fields of [
    { worktreeIdentityAliases: null },
    { worktreeMeta: { [alias]: { botOwner: {} } } },
    { worktreeMetaByIdentity: { [id]: meta, [workspace]: { botOwner: {} } } },
    {
      repos: [
        { id: 'repo', path },
        { id: 'repo', path: `${path}/missing` }
      ]
    },
    { worktreeIdentityAliases: { [alias]: [id], [`runtime:other|${workspace}`]: ['remote'] } }
  ]) {
    assert.equal(read(fields).preview, null)
  }
  const twin = read({
    worktreeMeta: { [workspace]: { ...legacy, hostId: 'ssh:remote' } },
    worktreeIdentityAliases: { [alias]: [id], [`ssh:remote|${workspace}`]: ['wt2:ssh%3Aremote:x'] }
  })
  assert.equal(twin.result.displayName, meta.displayName)
  assert.equal(twin.preview, null)
  assert.equal(read({ worktreeIdentityAliases: { [alias]: ['wt2:local:missing'] } }).preview, null)
  assert.equal(read({ worktreeMeta: { [workspace]: { botOwner: {} } } }).preview, null)
}
