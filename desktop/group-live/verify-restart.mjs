// Execute the actual launch dependency, drain, and outcome handlers with
// controlled journal writes. No desktop profile or provider is needed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { compileFunction } from 'node:vm'
import { verifyContinuations } from './verify-continuations.mjs'
import { prepareGroupRestart } from './restart.mjs'

const original = resolve(process.argv[2])
const root = process.argv[3] ? resolve(process.argv[3]) : original
const ts = createRequire(resolve(root, 'package.json'))('typescript-api')
const patched = new Map()
prepareGroupRestart({
  edit(file, replacements) {
    let text = readFileSync(resolve(original, file), 'utf8')
    for (const [before, after] of replacements) {
      assert.equal(text.split(before).length, 2, file)
      text = text.replace(before, () => after)
    }
    if (process.argv[3]) {
      const staged = readFileSync(resolve(root, file), 'utf8')
      if (file.endsWith('/BotGroupChat.tsx')) {
        // The thread-sharing and delivery overlays also edit this file.
        for (const [, after] of replacements) assert.equal(staged.split(after).length, 2, file)
      } else {
        assert.equal(staged, text, file)
      }
    }
    patched.set(file, text)
  }
})

const wire = 'src/main/native-chat/agent-session-wire/'
const imports = {
  'bot-chat-reads': { botChatJournal: () => ({}) },
  'structured-agent-session-account-move-transition': { moving: new Set() },
  'structured-agent-session-logger': { deferredStructuredAgentSessionLogger: (read) => read() },
  'structured-agent-session-queued-edit': { republish: () => {} },
  'structured-agent-session-provider-child': { structuredAgentSessionConversationFence: () => 17 },
  'structured-agent-session-queued-mail': { hasQueuedAgentMail: () => false },
  'structured-agent-session-mutation': { createStructuredAgentSessionOperationId: () => 'sample' }
}
function execute(file) {
  const source = patched.get(file) ?? readFileSync(resolve(root, file), 'utf8')
  const compiled = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX
    }
  })
  assert.deepEqual(compiled.diagnostics, [], file)
  const output = {}
  compileFunction(compiled.outputText, ['require', 'exports'], { filename: file })(
    (name) => imports[basename(name)] ?? {},
    output
  )
  imports[basename(file, '.ts')] = output
  return output
}
execute('src/shared/bots/groups/bot-group.ts')
execute('src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation.ts')
execute(wire + 'delivery/structured-agent-session-queued-pause.ts')
execute(wire + 'delivery/structured-agent-session-queued-messages.ts')
const { wireStructuredAgentSessionQueuedMessages } = execute(
  wire + 'delivery/structured-agent-session-queued-wiring.ts'
)
execute('src/shared/validation/plain-record.ts')
execute('src/shared/agent-session/failures/agent-session-failure.ts')
execute(wire + 'recovery/structured-agent-session-restart-retry-wave.ts')
const { noteContinuationOutcome, settledVerdict, verdictOf } = execute(
  wire + 'recovery/structured-agent-session-continuation-verdict.ts'
)
const { botChatHostDeps } = execute('src/main/runtime/session-tabs/chat/bot-chat-host-deps.ts')
const member = 'bot-group-member-a'
const other = 'bot-group-member-b'
const single = 'chat-ordinary'

async function checkLaunch({ automatic, continued, expected, late = false }) {
  const launch = Promise.withResolvers()
  // A failed first restoration can settle done before a host is available.
  // The final restoration must be allowed to release its own confirmed seats.
  const initial = { automatic: false, cutUnknown: true, continued: new Set() }
  const { restartContinued } = botChatHostDeps(
    {
      host: {}, bots: { pairedBotRosters: {} },
      chats: () => ({
        structuredAgentSessionLaunchContinuation: {
          done: Promise.resolve(initial),
          continued: launch.promise
        }
      })
    },
    () => ({}),
    () => ({})
  )
  const released = []
  const warnings = []
  const seen = new Set()
  const sessions = new Map()
  const open = (id) => {
    sessions.set(id, {
      child: {},
      journal: {
        queuedMessages: { waitingCount: () => 1, editLeases: { onDeadline() {} } },
        async write(operation) {
          assert.deepEqual(operation, { kind: 'queue-resume', fence: 17, onlyRestarted: true })
          released.push(id)
        },
        async claimAutomaticSubmission() {
          seen.add(id)
          return { kind: 'none' }
        }
      }
    })
  }
  const context = {
    deps: { restartContinued, store: { submissionReceipt() {} }, logger: {
      warn: (...args) => warnings.push(args)
    } },
    serialize: async (_, task) => task()
  }
  const queue = wireStructuredAgentSessionQueuedMessages(sessions, () => context)
  const openAll = () => {
    for (const id of [member, other, single]) {
      open(id)
      queue.onOpened(id)
    }
  }
  if (!late) openAll()
  await tick()
  assert.deepEqual(released, [])
  launch.resolve({ automatic, continued: new Set(continued) })
  await tick()
  if (late) openAll()
  await tick()
  assert.deepEqual(warnings, [])
  assert.deepEqual(seen, new Set([member, other, single]))
  assert.deepEqual(released, expected)
  queue.drain.dispose()
}

for (const late of [false, true]) {
  await checkLaunch({ automatic: false, continued: [], expected: [], late })
  await checkLaunch({ automatic: false, continued: [member], expected: [], late })
  await checkLaunch({ automatic: true, continued: [], expected: [], late })
  await checkLaunch({ automatic: true, continued: [other, single], expected: [other], late })
  await checkLaunch({ automatic: true, continued: [member, other], expected: [member, other], late })
}

// One provider acknowledges. The other remains pending, unconfirmed or refused.
// Exercise both seat orders and a dispatch that resolves after the first read.
execute('src/shared/concurrency/map-with-concurrency.ts')
const { continueStructuredAgentSessionsAtLaunch } = execute(
  'src/main/runtime/agent-session/lifecycle/structured-agent-session-launch-continuation.ts'
)
for (const [dispatchState, expectedVerdict] of [
  ['accepted', 'continued'], ['rejected', 'refused'], ['pending', 'pending'], ['unknown', 'unknown']
]) {
  const delayed = await settledVerdict({
    awaitSettlement: async () => ({ dispatchState: 'unknown' }),
    awaitDispatched: async () => ({ dispatchState })
  }, other, 'delayed', { dispatchState: 'pending' })
  assert.equal(delayed.outcome, expectedVerdict)
  const first = verdictOf(member, {
    dispatchState: dispatchState === 'accepted' ? 'unknown' : 'accepted'
  })
  const result = await continueStructuredAgentSessionsAtLaunch({
    store: { listHeldSessionIds: () => [] },
    startedAt: 2, previousRunStartedAt: async () => 1, resumeWorkOnRestart: () => true,
    restartResume: {
      list: async () => [], listFailures: async () => [], passOverAutomatic: async () => {},
      continueAfterRestart: async () => ({ continued: [first, delayed] })
    }
  })
  const expected = dispatchState === 'accepted' ? [other] : [member]
  await checkLaunch({ ...result, expected })
  await checkLaunch({ ...result, expected, late: true })
}

for (const sessionId of [member, single]) {
  for (const outcome of ['continued', 'refused', 'pending', 'unknown']) {
    const released = []
    const notes = []
    await noteContinuationOutcome({
      liftRestartHold: async (id) => released.push(id),
      note: async (id, text) => notes.push([id, text]),
      logger: { warn: assert.fail }
    }, sessionId, { sessionId, outcome })
    assert.deepEqual(released, outcome === 'continued' || sessionId === single ? [sessionId] : [])
    assert.equal(notes.length, 1)
    assert.equal(notes[0][0], sessionId)
    assert.ok(notes[0][1]?.length)
  }
}
await verifyContinuations(execute, imports)
console.log('Group restart checks passed for early and late queues, mixed verdicts and recovery controls.')
