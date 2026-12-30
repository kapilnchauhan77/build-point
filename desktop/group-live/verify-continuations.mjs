// Render the patched controls with real turn eligibility and synthetic session snapshots.
// Collect only the rendered buttons, without a desktop or a runtime connection.
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'

export async function verifyContinuations(execute, imports) {
  const calls = []
  const buttons = []
  const element = (type, props) => {
    if (type === 'button') {
      buttons.push({ ...props, label: props.children.join('') })
    }
  }
  Object.assign(imports, {
    'jsx-runtime': { jsx: element, jsxs: element },
    react: { useState: () => [undefined, () => {}], useMemo: (read) => read() },
    'lucide-react': { RotateCcw: 'icon' },
    button: { Button: 'button' },
    sonner: { toast: { error: assert.fail } },
    'use-translate': {
      useTranslate: () => (_, fallback, values) => fallback.replace('{{name}}', values?.name ?? '')
    },
    'bot-hosts': { callBotRpc: async (...args) => calls.push(args) }
  })
  execute('src/shared/bots/groups/bot-group-turn-takeovers.ts')
  execute('src/shared/bots/groups/bot-group-turn-end.ts')
  const { BotGroupContinuations } = execute(
    'src/renderer/src/components/bots/groups/BotGroupContinuations.tsx'
  )

  const localBots = [
    { hostId: 'local', id: 'a', name: 'Linnet' },
    { hostId: 'local', id: 'b', name: 'Swift' }
  ]
  const members = localBots.map(({ id }) => ({ botId: id, sessionId: 'bot-group-member-' + id }))
  const group = { id: 'room', hostId: 'local', members, revision: 17 }
  const interrupted = {
    ...members[0], botName: 'Former name', operationId: 'original', outcome: 'interruption',
    reply: 'Kept partial'
  }
  const post = (turn) => ({ author: { kind: 'owner' }, turns: [turn] })
  const ready = {
    status: 'ready', readCurrent: true, isWorking: false,
    queuedMessages: { cards: [], pause: null, queueCapable: true, queuePending: null }
  }
  const held = {
    ...ready,
    queuedMessages: {
      ...ready.queuedMessages,
      cards: [{}], pause: { reason: 'restarted' },
      resume: async () => { calls.push('resume-b'); return true }
    }
  }
  const render = (first, second, messages = [post(interrupted)], roster = localBots) => {
    buttons.length = 0
    const sessions = new Map()
    if (first) sessions.set(members[0].sessionId, first)
    if (second) sessions.set(members[1].sessionId, second)
    BotGroupContinuations({ group, messages, sessions, threadId: 'topic', localBots: roster })
    return buttons.map(({ label }) => label)
  }

  // An absent or stale reader is not an idle seat. Its neighbour need not wait for it
  // or for the older page containing the neighbour's queued request.
  const resume = 'Resume Swift’s queue'
  for (const delayed of [
    undefined, { ...ready, status: 'loading' }, { ...ready, status: 'error' },
    { ...ready, readCurrent: false }
  ]) {
    assert.deepEqual(render(delayed, held), [resume])
  }
  assert.deepEqual(render(ready, { ...held, readCurrent: false }, []), [])
  assert.deepEqual(render(ready, { ...held, status: 'loading' }, []), [])
  assert.deepEqual(render({ ...ready, isWorking: true }, held), [resume])
  assert.deepEqual(render(null, { ...held, isWorking: true }, []), [resume])
  assert.deepEqual(render(null, {
    ...held, queuedMessages: { ...held.queuedMessages, queuePending: 'resume' }
  }, []), [resume])
  assert.equal(buttons[0].disabled, true)
  assert.deepEqual(render(ready, held, []), [resume])
  assert.equal(buttons[0].disabled, false)
  assert.deepEqual(calls, [])
  buttons[0].onClick()
  await tick()
  assert.deepEqual(calls, ['resume-b'])

  const newer = post({ ...interrupted, operationId: 'later', outcome: undefined })
  assert.deepEqual(render(ready, null, [post(interrupted), newer]), [])
  assert.deepEqual(render({ ...ready, queuedMessages: { ...ready.queuedMessages, cards: [{}] } }), [])
  assert.deepEqual(render(ready, null, [post(interrupted)], [{ ...localBots[0], hostId: 'other' }]), [])
  const other = post({ ...interrupted, ...members[1], operationId: 'second', botName: 'Former B' })
  assert.deepEqual(render(ready, held, [post(interrupted), other]), ['Continue with Linnet', resume])
  assert.equal(buttons[0].disabled, false)
  buttons[0].onClick()
  await tick()
  assert.deepEqual(calls, ['resume-b', [group, 'bots.groups.resume', {
    groupId: 'room', threadId: 'topic', operationId: 'original', revision: 17
  }]])
  assert.deepEqual(render(ready, null, [post({ ...interrupted, outcome: 'unconfirmed' })]),
    ['Continue with Linnet'])
}
