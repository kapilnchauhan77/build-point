// A completed launch is not evidence that every group member resumed. Bind the
// queue to the host's per-session result, including successful restoration retries.
export function prepareGroupRestart({ edit }) {
  const wire = 'src/main/native-chat/agent-session-wire/'
  edit('src/main/runtime/session-tabs/chat/bot-chat-host-deps.ts', [
    ['restartContinued: () => chats().structuredAgentSessionLaunchContinuation.done,',
      'restartContinued: () => chats().structuredAgentSessionLaunchContinuation.continued,']
  ])
  edit(wire + 'host/structured-agent-session-host-types.ts', [
    [`  /** Settles once this start has carried on what the last run cut; groups go on from there. */
  restartContinued?: () => Promise<unknown>`,
      `  /** Only accepted automatic continuations can release a group member's restart hold. */
  restartContinued?: () => Promise<{ automatic: boolean; continued: ReadonlySet<string> }>`]
  ])
  edit(wire + 'delivery/structured-agent-session-queued-wiring.ts', [
    ['let restartContinued = false', 'let restartContinued: ReadonlySet<string> | undefined'],
    ['restartContinued: () => restartContinued,',
      'restartContinued: (sessionId) => restartContinued?.has(sessionId) === true,'],
    [`      await settled
      restartContinued = true`,
      `      const result = await settled
      restartContinued = result.automatic ? result.continued : undefined`]
  ])
  edit(wire + 'delivery/structured-agent-session-queued-messages.ts', [
    ['Whether this start has carried on what a restart cut, so a group\'s waiting posts may go on.',
      'Whether this group member accepted a continuation at launch.'],
    ['restartContinued?: () => boolean', 'restartContinued?: (sessionId: string) => boolean'],
    ['this.deps.restartContinued?.()', 'this.deps.restartContinued?.(sessionId)']
  ])
  edit(wire + 'recovery/structured-agent-session-continuation-verdict.ts', [
    ['import { AGENT_JOURNAL_THREAD_SCOPE }',
      `import { isBotGroupMemberSession } from '../../../../shared/bots/groups/bot-group'
import { AGENT_JOURNAL_THREAD_SCOPE }`],
    ['    await deps.liftRestartHold(sessionId)',
      `    if (result.outcome === 'continued' || !isBotGroupMemberSession(sessionId)) {
      await deps.liftRestartHold(sessionId)
    }`]
  ])

  const groups = 'src/renderer/src/components/bots/groups/'
  edit(groups + 'BotGroupChat.tsx', [
    [`<BotGroupContinuations
              group={group}
              threadId={threadId}`,
      `<BotGroupContinuations
              group={group}
              localBots={localBots}
              threadId={threadId}`]
  ])
  edit(groups + 'BotGroupContinuations.tsx', [
    ["import type { BotGroup,", "import type { Bot } from '#shared/bot-types'\nimport type { BotGroup,"],
    ['  group,\n  threadId,', '  group,\n  localBots,\n  threadId,'],
    ['  group: BotGroup\n', '  group: BotGroup\n  localBots: readonly Bot[]\n'],
    [`    const queue = session?.queuedMessages
    if (queue?.pause && queue.queueCapable) {
      const name =
        messages
          .findLast((entry) => entry.turns.some((turn) => turn.sessionId === sessionId))
          ?.turns.find((turn) => turn.sessionId === sessionId)?.botName ?? botId`,
      `    // A saved interruption can arrive before the live queue on a cold read.
    // Check each seat separately. Its paused queue can predate the loaded page.
    if (!session?.readCurrent || session.status !== 'ready') {
      return []
    }
    const bot = localBots.find((entry) => entry.id === botId && entry.hostId === group.hostId)
    if (!bot) {
      return []
    }
    const { name } = bot
    const queue = session.queuedMessages
    if (queue.pause && queue.queueCapable) {`],
    ['session?.isWorking || queue?.cards.length', 'session.isWorking || queue.cards.length'],
    ['{ name: turn.botName }', '{ name }']
  ])
}
