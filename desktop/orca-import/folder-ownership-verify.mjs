import assert from 'node:assert/strict'

// Supply the existing synthetic project directory. Remote fixtures deliberately
// name the same path, so filesystem existence cannot accidentally approve them.
export function verifyFolderOwnership(api, path) {
  const folder = { id: 'files', name: 'Files', folderPath: path, projectGroupId: 'main' }
  const group = { id: 'main', name: 'Group' }
  const remote = { ...group, connectionId: 'dev/one' }
  const key = {
    sessionId: 'chat',
    workspaceId: 'folder:files',
    executionHostId: 'local',
    wslDistro: null
  }
  function read({ folders = [folder], groups = [group], repos = [], bots = [] } = {}) {
    const pane = {
      paneKey: 'pane',
      worktreeId: key.workspaceId,
      agent: 'codex',
      providerSession: { key: 'session_id', id: 'terminal', cwd: path },
      state: 'done',
      origin: 'quit',
      capturedAt: 1,
      updatedAt: 2,
      prompt: 'Saved folder prompt'
    }
    const fields = new Map([
      ['folderWorkspaces', folders],
      ['projectGroups', groups],
      ['repos', repos],
      ['bots', bots],
      ['workspaceSession', { sleepingAgentSessionsByPaneKey: { pane } }]
    ])
    const state = { repos: [], projectGroups: [], folderWorkspaces: [], worktreeMeta: {} }
    const report = { unavailable: [], otherProjects: 0 }
    api.assignCatalog(state, fields, report, [])
    const previews = new Map()
    // A separate local project could have approved the same path.
    api.collectTerminalPreviews(previews, fields, 'profile', [path])
    const destination = { owner: api.owners(fields) }
    const lookup = (executionHostId, workspaceId = key.workspaceId) =>
      api.findOwner([destination], { ...key, executionHostId, workspaceId }, true)
    return { state, report, destination, lookup, preview: previews.get('terminal') }
  }
  const ssh = read({ groups: [remote] })
  assert.equal(ssh.state.folderWorkspaces.length, 0, 'Inherited SSH became a local folder')
  assert.deepEqual(ssh.report.paths, [])
  assert.equal(ssh.report.otherProjects, 1)
  assert.equal(ssh.lookup('ssh:dev%2Fone'), ssh.destination)
  assert.equal(ssh.lookup('ssh:dev/one', 'ssh:dev%2Fone|folder:files'), ssh.destination)
  assert.equal(ssh.lookup('local'), undefined)
  assert.equal(ssh.lookup('local', 'files'), undefined)
  assert.equal(ssh.lookup('ssh:dev%2Fone', 'local|folder:files'), undefined)
  assert.equal(ssh.preview, null)

  const explicit = read({ groups: [remote], folders: [{ ...folder, executionHostId: 'local' }] })
  for (const local of [read(), explicit]) {
    assert.equal(local.state.folderWorkspaces[0].folderPath, path)
    assert.deepEqual(local.report.paths, [path])
    assert.equal(local.lookup('local'), local.destination)
    assert.equal(local.lookup('runtime:cloud'), undefined)
    assert.equal(local.preview?.lines[0].text, 'Saved folder prompt')
  }
  const pair = [ssh.destination, explicit.destination]
  assert.equal(api.findOwner(pair, key), explicit.destination)
  assert.equal(api.findOwner(pair, { ...key, executionHostId: 'ssh:dev%2Fone' }), ssh.destination)
  assert.equal(explicit.lookup('local', 'folder:removed'), explicit.destination)
  const repo = { id: 'repo', path, projectGroupId: 'child', connectionId: 'peer' }
  for (const [data, owner] of [
    [{ groups: [{ ...group, executionHostId: 'runtime:cloud' }] }, 'runtime:cloud'],
    [{ folders: [{ ...folder, connectionId: 'peer' }] }, 'ssh:peer'],
    [{ folders: [{ ...folder, executionHostId: 'ssh:peer' }] }, 'ssh:peer'],
    [{ groups: [group, { id: 'child', parentGroupId: 'main' }], repos: [repo] }, 'ssh:peer']
  ]) {
    const result = read(data)
    assert.equal(result.lookup(owner), result.destination)
    assert.equal(result.lookup('local'), undefined)
    assert.equal(result.state.folderWorkspaces.length, 0)
    assert.equal(result.preview, null)
  }
  for (const data of [
    { groups: [group, remote] },
    { groups: [{ ...group, executionHostId: 'invalid' }] },
    { groups: [{ ...group, connectionId: 42 }] },
    { groups: [{ ...group, connectionId: '\ud800' }] },
    { groups: [] },
    { folders: [folder, { ...folder, executionHostId: 'ssh:peer' }] },
    { folders: [{ ...folder, executionHostId: 'local', connectionId: 'peer' }] },
    { folders: [{ ...folder, executionHostId: 'ssh:' }] },
    { repos: [{ ...repo, connectionId: null, executionHostId: 'runtime:cloud' }] },
    {
      repos: [
        { ...repo, projectGroupId: 'main' },
        { id: 'two', path, projectGroupId: 'main' }
      ]
    }
  ]) {
    const blocked = read(data)
    assert.equal(blocked.state.folderWorkspaces.length, 0)
    assert.equal(blocked.lookup('local'), undefined)
    assert.equal(blocked.lookup('ssh:peer'), undefined)
    assert.equal(blocked.preview, null)
  }
  const bot = read({
    groups: [remote],
    bots: [{ id: 'bot', folderWorkspaceId: 'files', chatSessionId: 'chat' }]
  })
  assert.equal(bot.destination.owner.bots.size, 0)
  assert.equal(bot.lookup('local'), undefined)
}
