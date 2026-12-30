import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export function verifyProjectRelationships(api, path) {
  const root = mkdtempSync(join(path, 'project-links-'))
  try {
    const direct = join(root, 'design')
    const other = join(root, 'extension')
    mkdirSync(direct)
    mkdirSync(other)
    const repos = [
      {
        id: 'primary',
        displayName: 'Maple',
        path,
        kind: 'git',
        badgeColor: '#00cc99',
        addedAt: 10
      },
      { id: 'extra', path: other, kind: 'git', displayName: 'Extension' }
    ]
    const projectId = 'github:old/maple'
    const member = {
      id: 'disk',
      sourcePath: direct,
      sourceHostId: 'local',
      kind: 'folder',
      displayName: 'Design'
    }
    const registered = {
      id: 'registered',
      repoId: 'extra',
      kind: 'git',
      displayName: 'Extension',
      sourcePath: other
    }
    const project = {
      id: projectId,
      sourceRepoIds: ['primary'],
      shortCode: 'map',
      updatedAt: 30,
      members: [
        { id: 'main', repoId: 'primary', displayName: 'Maple', sourcePath: path, kind: 'git' },
        registered,
        { ...member, relativePath: '../EXCLUDE', defaultRemote: 'EXCLUDE' }
      ],
      config: { envVars: { EXCLUDE: 'EXCLUDE' } },
      cloudTarget: { id: 'EXCLUDE' }
    }
    const standalone = {
      id: 'multi',
      isStandalone: true,
      displayName: 'Mix',
      members: [registered],
      shortCode: 'M2'
    }
    const anchor = {
      id: 'primary',
      projectId,
      repoId: 'primary',
      path,
      kind: 'git',
      hostId: 'local',
      setupState: 'ready'
    }
    const independent = {
      id: 'local-design',
      projectId,
      repoId: '',
      hostId: 'local',
      setupState: 'ready',
      kind: 'folder',
      memberId: 'disk',
      path: direct,
      displayName: 'Design here',
      hookSettings: { setup: 'EXCLUDE' },
      gitUsername: 'EXCLUDE',
      worktreeBasePath: 'EXCLUDE'
    }
    const workspace = {
      projectId,
      projectHostSetupId: 'primary',
      taskFolderRoot: 'EXCLUDE',
      hostId: 'local'
    }
    const folder = {
      id: 'files',
      projectId,
      folderPath: path,
      projectGroupId: 'team',
      executionHostId: 'local'
    }
    const worktree = `primary::${path}`
    function read(overrides = {}, blocked = []) {
      const fields = new Map(
        Object.entries({
          repos,
          projects: [project, standalone],
          projectHostSetups: [anchor, independent],
          folderWorkspaces: [folder],
          projectGroups: [{ id: 'team', name: 'Team' }],
          worktreeMeta: { [worktree]: workspace },
          ...overrides
        })
      )
      const state = { repos: [], projectGroups: [], folderWorkspaces: [], worktreeMeta: {} }
      const report = { unavailable: [], otherProjects: 0 }
      api.assignCatalog(state, fields, report, blocked)
      const restarted = api.mergeProjectHostSetupCompatibilityState(state, state.repos)
      assert.ok(!JSON.stringify([state, restarted]).includes('EXCLUDE'))
      const metadata = state.worktreeMeta[`${state.repos[0].id}::${path}`]
      return {
        state,
        report,
        metadata,
        folderProject: state.folderWorkspaces[0]?.projectId,
        derived: restarted.projects[0],
        mixed: restarted.projects.find((p) => p.isStandalone),
        setups: restarted.projectHostSetups
      }
    }
    const first = read()
    const { derived, mixed, state, setups, report } = first
    assert.equal(derived.shortCode, 'MAP', 'Repo-backed project lost its short code')
    assert.equal(derived.displayName, 'Maple')
    assert.equal(derived.badgeColor, '#00cc99')
    assert.equal(derived.updatedAt, 30)
    assert.notEqual(derived.id, projectId)
    assert.equal(report.projects, 3)
    assert.equal(report.otherProjects, 0)
    assert.deepEqual(report.paths, [path, other, direct])
    assert.equal(first.folderProject, derived.id)
    assert.equal(first.metadata.projectId, derived.id)
    assert.equal(first.metadata.projectHostSetupId, setups[0].id)
    assert.equal(setups[0].id, state.repos[0].id)
    assert.equal(derived.members.length, 3)
    assert.deepEqual(
      derived.members.slice(0, 2).map((m) => m.repoId),
      state.repos.map((r) => r.id)
    )
    assert.equal(derived.members[1].sourcePath, undefined)
    assert.notEqual(derived.members[2].id, member.id)
    assert.equal(derived.members[2].sourcePath, direct)
    assert.equal(derived.members[2].sourceHostId, 'local')
    assert.equal(mixed.shortCode, 'M2')
    assert.deepEqual(mixed.sourceRepoIds, [state.repos[1].id])
    assert.equal(setups.length, 3)
    assert.equal(setups[2].memberId, derived.members[2].id)
    assert.equal(setups[2].projectId, derived.id)
    assert.notEqual(setups[2].id, independent.id)
    assert.equal(setups[2].path, direct)
    assert.equal(setups[2].setupMethod, 'imported-existing-folder')

    // Use the actual host projection. Orca can persist one project over
    // several registrations, even when the local checkout was added last.
    const upstream = { owner: 'old', repo: 'maple' }
    const local = { ...repos[0], upstream }
    const ssh = {
      ...local,
      id: 'EXCLUDE-ssh',
      displayName: 'EXCLUDE',
      path: direct,
      connectionId: 'EXCLUDE host',
      hookSettings: { setup: 'EXCLUDE' }
    }
    const runtime = {
      ...ssh,
      id: 'EXCLUDE-runtime',
      executionHostId: 'runtime:EXCLUDE%3Atest',
      connectionId: null
    }
    const crossHost = (sources) => {
      const snapshot = api.mergeProjectHostSetupCompatibilityState(
        { projects: [], projectHostSetups: [] },
        sources
      )
      assert.equal(snapshot.projects.length, 1)
      const shared = snapshot.projects[0]
      assert.equal(shared.id, projectId)
      assert.deepEqual(shared.sourceRepoIds, sources.map((r) => r.id))
      return {
        repos: [...sources, repos[1]],
        projects: [
          {
            ...shared,
            shortCode: 'map',
            members: [
              ...project.members,
              { ...registered, id: 'ssh', repoId: ssh.id, displayName: 'EXCLUDE', sourcePath: direct },
              { ...member, id: 'runtime', sourceHostId: runtime.executionHostId, displayName: 'EXCLUDE' }
            ]
          }
        ],
        projectHostSetups: [...snapshot.projectHostSetups, independent]
      }
    }
    for (const sources of [
      [ssh, local],
      [local, { ...ssh, connectionId: null, executionHostId: 'ssh:EXCLUDE%20host' }],
      [local, runtime],
      [{ ...runtime, connectionId: 'EXCLUDE nested SSH' }, ssh, local]
    ]) {
      const accepted = read(crossHost(sources))
      const row = accepted.derived
      assert.equal(row.shortCode, 'MAP', 'Single local source in a mixed-host projection')
      assert.equal(row.displayName, 'Maple')
      assert.deepEqual(row.sourceRepoIds, [accepted.state.repos[0].id])
      assert.equal(row.providerIdentity, undefined)
      assert.equal(row.gitRemoteIdentity, undefined)
      assert.deepEqual(row.members.map((m) => m.displayName), ['Maple', 'Extension', 'Design'])
      assert.deepEqual(accepted.report.paths, [path, other, direct])
      assert.equal(accepted.folderProject, row.id)
      assert.equal(accepted.metadata.projectId, row.id)
      assert.equal(accepted.metadata.projectHostSetupId, accepted.setups[0].id)
      assert.equal(accepted.setups[2].memberId, row.members[2].id)
      assert.ok(accepted.setups.every((s) => s.hostId === 'local'))
    }

    const pair = crossHost([local, ssh])
    const [here, away] = pair.projectHostSetups
    const [joined] = pair.projects
    const second = { ...ssh, id: 'second-local', connectionId: null, displayName: 'Second local' }
    for (const bad of [
      crossHost([local, second]),
      crossHost([ssh, second, local]),
      { repos: [local, repos[1]] },
      { repos: [...pair.repos, ssh] },
      { repos: [local, { ...ssh, connectionId: null, displayName: 'Second local' }, repos[1]] },
      { repos: [local, { ...ssh, connectionId: 'other' }, repos[1]] },
      { repos: [local, { ...ssh, executionHostId: 'local' }, repos[1]] },
      { repos: [local, { ...ssh, upstream: { ...upstream, repo: 'another' } }, repos[1]] },
      { repos: [local, { ...ssh, upstream: { ...upstream, host: 4 } }, repos[1]] },
      { repos: [local, { ...ssh, path: '', connectionId: null }, repos[1]] },
      { projects: [{ ...joined, sourceRepoIds: ['primary', ssh.id, ssh.id] }] },
      { projects: [joined, { ...joined, id: 'other', sourceRepoIds: [ssh.id] }] },
      { projectHostSetups: [away] },
      { projectHostSetups: [here] },
      { projectHostSetups: [here, away, away] },
      { projectHostSetups: [here, { ...away, hostId: 'local' }] },
      { projectHostSetups: [here, { ...away, projectId: 'wrong' }] },
      { projectHostSetups: [here, { ...away, setupState: 'error' }] },
      { projectHostSetups: [here, { ...away, memberId: 'disk' }] },
      { projectHostSetups: [here, { ...away, path: other }] },
      { projectHostSetups: [{ ...here, path: other }, away] }
    ]) {
      const dropped = read({ ...pair, ...bad })
      for (const project of dropped.state.projects) {
        assert.equal(project.shortCode, undefined)
        assert.equal(project.members, undefined)
      }
      assert.equal(dropped.folderProject, undefined)
      assert.equal(dropped.metadata?.projectId, undefined)
    }

    const legacy = read({ projects: [{ ...project, id: 'repo:primary' }], projectHostSetups: [] })
    assert.equal(legacy.derived.shortCode, 'MAP')
    const linked = read({
      folderWorkspaces: [{ ...folder, projectId: standalone.id }],
      projectHostSetups: [
        anchor,
        { ...independent, memberId: undefined, projectId: standalone.id, path: other, kind: 'git' }
      ]
    })
    assert.equal(linked.folderProject, linked.mixed.id)
    assert.equal(linked.setups[2].projectId, linked.mixed.id)

    for (const overrides of [
      { projects: [project, { ...project, id: 'another' }] },
      { projects: [project, { ...project, id: 'overlap', sourceRepoIds: ['primary', 'extra'] }] },
      { projectHostSetups: [anchor, { ...anchor, id: 'collision', repoId: '' }] },
      { projects: [project, { ...standalone, id: projectId }] },
      { projects: [{ ...project, sourceRepoIds: ['primary', 'extra'] }] },
      { repos: [...repos, { ...repos[0], id: 'duplicate-root' }] },
      { repos: [...repos, { ...repos[0], connectionId: 'remote' }] },
      { projectHostSetups: [anchor, anchor] },
      { projectHostSetups: [{ ...anchor, hostId: 'ssh:remote' }] },
      { projectHostSetups: [{ ...anchor, path: other }] },
      { projectHostSetups: [{ ...anchor, projectId: 'another' }] }
    ]) {
      const bad = read(overrides)
      assert.equal(bad.derived.shortCode, undefined)
      assert.equal(bad.folderProject, undefined)
      assert.equal(bad.metadata?.projectId, undefined)
      assert.ok(!bad.report.paths.includes(direct))
    }
    const remote = { id: 'remote', path: direct, connectionId: 'other' }
    for (const members of [
      [member, member],
      [member, { ...member, id: 'again' }],
      [{ ...member, sourceHostId: undefined }],
      [{ ...member, sourceHostId: 'ssh:other' }],
      [{ ...member, repoId: remote.id }],
      [{ ...member, repoId: 'missing' }],
      [{ ...member, runtimeOwnerEnvironmentId: 'other' }],
      [{ ...member, displayName: '../sibling' }],
      [{ ...registered, sourcePath: direct }]
    ]) {
      const bad = read({ repos: [...repos, remote], projects: [{ ...project, members }] })
      assert.equal(bad.derived.shortCode, 'MAP')
      assert.equal(bad.derived.members, undefined)
      assert.ok(!bad.report.paths.includes(direct))
      assert.equal(bad.setups.length, 2)
    }
    assert.equal(read({}, [direct]).derived.members.length, 2)
    assert.equal(read({}, [join(direct, 'protected')]).derived.members.length, 2)
    const simple = read({
      projects: [{ ...project, shortCode: 'bad/path' }],
      worktreeMeta: { [worktree]: { projectId } }
    })
    assert.equal(simple.derived.shortCode, undefined)
    assert.equal(simple.metadata.projectId, simple.derived.id)
    assert.equal(simple.metadata.projectHostSetupId, undefined)
    for (const invalid of [
      [independent, { ...independent, id: 'collision' }],
      [{ ...independent, setupState: 'error' }],
      [{ ...independent, hostId: 'ssh:remote' }],
      [{ ...independent, path: other }],
      [{ ...independent, memberId: 'missing' }]
    ]) {
      assert.equal(read({ projectHostSetups: [anchor, ...invalid] }).setups.length, 2)
    }
    for (const mismatch of [
      { projectHostSetupId: independent.id },
      { projectId: standalone.id },
      { projectHostSetupId: 'missing' },
      { repoId: 'extra' }
    ]) {
      const bad = read({ worktreeMeta: { [worktree]: { ...workspace, ...mismatch } } })
      assert.equal(bad.metadata.projectId, undefined)
      assert.equal(bad.metadata.projectHostSetupId, undefined)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
