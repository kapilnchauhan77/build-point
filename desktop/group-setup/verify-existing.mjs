import assert from 'node:assert/strict'
import { existingGroup, reopenReviewedGroup } from './existing-group.ts'

export async function verifyExistingGroup({ read, bots, pair }) {
  const [a, b] = pair.members
  const seat = (id) => ({ botId: id, sessionId: 'bot-group-member-' + id })
  const group = {
    id: 'group-a',
    name: 'North wind',
    hostId: 'local',
    revision: 3,
    createdAt: 111,
    folder: 'group-north',
    folderWorkspaceId: 'north',
    members: [seat('b'), seat('a')],
    replyMode: { kind: 'bot', botId: 'b' },
    threads: [{ id: 'bot-group-thread-other', members: [seat('a2'), seat('b2')] }]
  }
  const homes = [group, a, b].map((owner) => ({
    id: owner.folderWorkspaceId,
    folderPath: '/disposable/bots/' + owner.folder,
    projectGroupId: 'hidden',
    isArchived: false
  }))
  const before = structuredClone({ bots, group, homes })
  const candidate = (changes = {}, others = [], folders = homes, roster = bots) =>
    existingGroup(pair, [{ ...group, ...changes }, ...others], folders, roster)
  const expected = candidate()
  assert.equal(expected.group.id, 'group-a')
  assert.equal(expected.group.replyMode.botId, b.id)
  assert.equal(candidate({ latest: { at: 90 }, sidebarOrder: 4 }).identity, expected.identity)
  assert.equal(candidate({ members: [seat('a'), seat('b')] }).group.id, group.id)
  assert.equal(candidate({ replyMode: { kind: 'mentions' } }).group.id, group.id)
  assert.equal(candidate({ replyMode: { kind: 'all' } }).group.id, group.id)
  assert.ok(candidate({}, [{ ...group, id: 'other', hostId: 'runtime:another' }]))

  for (const changes of [
    { hostId: 'runtime:elsewhere' },
    { name: '  ' },
    { id: '' },
    { revision: 0 },
    { members: [] },
    { formerSessionIds: [seat('a').sessionId] },
    { members: [seat('a')] },
    { members: [seat('a'), seat('a')] },
    { members: [seat('a'), seat('c')] },
    { members: [seat('a'), seat('b'), seat('c')] },
    { members: [{ ...seat('a'), sessionId: seat('b').sessionId }, seat('b')] },
    { members: [{ ...seat('a'), sessionId: 'home' }, seat('b')] },
    { remoteMembers: [{ botId: 'extra', environmentId: 'paired' }] },
    { replyMode: { kind: 'bot', botId: 'c' } },
    { replyMode: { kind: 'unknown' } },
    { folder: undefined },
    { folderWorkspaceId: 'gone' },
    { folderWorkspaceId: a.folderWorkspaceId },
    { threads: [{ id: group.id }] }
  ])
    assert.equal(candidate(changes), null)

  const second = { ...group, id: 'other', folderWorkspaceId: 'south', folder: 'group-south' }
  assert.equal(candidate({}, [second]), null)
  assert.equal(candidate({}, [{ ...second, members: [seat('c')], id: group.id }]), null)
  assert.equal(candidate({}, [{ ...second, members: [], threads: [{ id: group.id }] }]), null)
  assert.equal(candidate({}, [], homes, [...bots, { ...a, projectId: 'other' }]), null)
  assert.equal(candidate({}, [], homes, [a, { ...b, projectId: 'other' }]), null)
  for (const index of [0, 1, 2]) {
    for (const update of [
      { projectId: 'other' },
      { projectGroupId: 'other' },
      { isArchived: true },
      { isArchived: undefined },
      { executionHostId: 'runtime:paired' },
      { orcadRetained: {} },
      { connectionId: 'ssh' },
      { folderPath: undefined },
      { folderPath: '/unknown' }
    ]) {
      const folders = homes.map((row, i) => (i === index ? { ...row, ...update } : row))
      assert.equal(candidate({}, [], folders), null)
    }
    assert.equal(candidate({}, [], [...homes, homes[index]]), null)
    assert.equal(
      candidate(
        {},
        [],
        homes.filter((_, i) => index !== i)
      ),
      null
    )
  }

  const opened = []
  const open = async (room) => {
    opened.push(room)
    return true
  }
  const confirm = (fresh, current = () => true) =>
    reopenReviewedGroup(expected.identity, current, async () => fresh, open)
  for (const invalidated of [
    null,
    candidate({ name: 'South' }),
    candidate({ id: 'replacement' }),
    candidate({ revision: 4 }),
    candidate({ replyMode: { kind: 'all' } }),
    candidate({ members: [seat('b'), { ...seat('a'), sessionId: 'bot-group-member-new' }] }),
    existingGroup(read(bots, { activeOrcaProfileId: 'new' }), [group], homes, bots),
    existingGroup(read([a, { ...b, permissionMode: 'full-access' }]), [group], homes, bots)
  ])
    assert.equal(await confirm(invalidated), false)
  let active = true
  const pending = confirm(expected, () => active)
  active = false
  assert.equal(await pending, false)
  assert.equal(await reopenReviewedGroup(expected.identity, () => false, assert.fail, open), false)
  await assert.rejects(
    reopenReviewedGroup(
      expected.identity,
      () => true,
      async () => {
        throw Error('local list unavailable')
      },
      open
    )
  )
  assert.deepEqual(opened, [])
  assert.equal(await confirm(expected), true)
  assert.deepEqual(opened, [group])
  assert.deepEqual({ bots, group, homes }, before)
  console.log(
    'Passed local original-room matching, host and archive guards, cancellation and fresh review.'
  )
  return { group, homes }
}
