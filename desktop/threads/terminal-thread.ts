import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { ProjectThreadTarget } from '#shared/build-point/thread'
import {
  isOrcaSessionId,
  parseOrcaSessionAddress
} from '#shared/agent-session/identity/orca-session-address'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { isReverseLookupUnavailable } from '../../../../agent-hooks/identity/agent-identity-worker-protocol'
import { sameProviderKey } from '../../../../agent-hooks/identity/agent-provider-key'
import { agentProviderKeyOf } from '../../../../agent-hooks/identity/pane-agent-identities'
import { sleepingRecordOfPane } from '../../../../agent-hooks/identity/sleeping-agent-records'
import { agentHookServer } from '../../../../agent-hooks/server/agent-hook-server'
import type { TerminalAgentTranscriptSource } from '../../../../agent-hooks/server/rows/terminal-agent-directory'
import { maskStorePaths } from '../../../../bots/groups/bot-group-store-path-mask'
import { needsWslHostResolution } from '../../../../native-chat/transcript-discovery/host-readable-transcript-path'
import { isZstdTranscriptPath } from '../../../../native-chat/transcript-streaming/transcript-zstd-decompression'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import {
  readLocalTranscriptPathBoundaryCheckpoint,
  readLocalTranscriptSourceIdentity
} from '../../../orchestration/workers/transcripts/worker-transcript-local-checkpoint'
import {
  canReadWorkerTranscript,
  readWorkerTranscript,
  type WorkerTranscriptReadSuccess
} from '../../../orchestration/workers/transcripts/worker-transcript-read'
import { forThreadGuest, linearOmpScan } from './guest-decoder'
import { guestText } from './guest-text'

type Entry = { role: 'user' | 'assistant'; text: string; at?: number }
type TerminalThread = {
  fence: string
  agent: string
  read: () => Promise<{ entries: Entry[]; working: boolean; limited: boolean }>
  post?: never
}

function unavailable(): never {
  throw new Error('This terminal conversation has no verified local transcript')
}

async function terminalId({ id, provider, pane }: ProjectThreadTarget) {
  if (!id || id === pane) {
    unavailable()
  }
  // A provider UUID can look like an Orca UUID. Never guess which namespace it names.
  if (id === provider) {
    const linked = await agentHookServer.terminalAgentIdsOfProviderSession(provider)
    if (!Array.isArray(linked) || linked.length !== 1 || !linked[0]) {
      unavailable()
    }
    return linked[0]
  }
  const bare = parseOrcaSessionAddress(id) ?? id
  if (!isOrcaSessionId(bare) || !(await agentHookServer.isTerminalAgentId(bare))) {
    unavailable()
  }
  return bare
}

function inWorkspace(
  runtime: OrcaRuntimeService,
  { workspace, pane }: ProjectThreadTarget,
  id: string,
  { key, providerSession }: TerminalAgentTranscriptSource
): boolean {
  const sessions = runtime.parts.sessions
  if (sessions.layoutStreamHostIdOf(workspace) !== LOCAL_EXECUTION_HOST_ID) {
    return false
  }
  const rows = pane
    ? agentHookServer.getStatusSnapshotForPane(pane)
    : agentHookServer.getProviderSessionSourceRowsForSessionId(providerSession.id)
  const placed = rows.some((row) => {
    if (
      row.structuredHost ||
      row.executionHost === 'shared' ||
      row.worktreeId !== workspace ||
      row.orcaSessionId !== id ||
      (pane && row.paneKey !== pane)
    ) {
      return false
    }
    const current = agentProviderKeyOf({
      agent: row.agentType,
      providerSession: row.providerSession,
      connectionId: row.connectionId
    })
    return (
      current !== null &&
      sameProviderKey(key, current) &&
      (!row.providerSession?.transcriptPath ||
        row.providerSession.transcriptPath === providerSession.transcriptPath)
    )
  })
  if (placed) {
    return true
  }
  // An old sleeping record cannot vouch for the new occupant of a reused pane.
  if (pane && rows.length) {
    return false
  }
  const saved = sessions.readLocalSleepingAgentSessions()
  return (pane ? [pane] : Object.keys(saved)).some((name) => {
    const record = Object.hasOwn(saved, name) ? saved[name] : undefined
    return (
      record?.paneKey === name &&
      record.worktreeId === workspace &&
      sleepingRecordOfPane(saved, name, key, process.platform === 'win32') === record &&
      record.providerSession.transcriptPath === providerSession.transcriptPath
    )
  })
}

function visible(page: WorkerTranscriptReadSuccess) {
  const entries: Entry[] = []
  for (const message of page.messages) {
    const { role, timestamp } = message
    if (
      message.source !== 'transcript' ||
      (role !== 'user' && role !== 'assistant') ||
      message.from ||
      message.command ||
      message.itemOwner ||
      message.orcaNotice ||
      message.restartContinuation ||
      message.automationRun ||
      message.asker
    ) {
      continue
    }
    const text = message.blocks
      .map((block) => guestText(role, block))
      .filter(Boolean)
      .join('\n')
      .trim()
    if (text) {
      entries.push({
        role,
        text: maskStorePaths(text, '[attachment]'),
        ...(timestamp !== null && Number.isFinite(timestamp) ? { at: timestamp } : {})
      })
    }
  }
  return { entries, working: page.turn?.state === 'working', limited: page.limited }
}

// A terminal handle is a reusable input surface. This adapter has no PTY or command path.
export async function openTerminalThread(
  runtime: OrcaRuntimeService,
  selected: ProjectThreadTarget
): Promise<TerminalThread> {
  const target = { ...selected }
  if (target.kind !== 'terminal' || !target.workspace) {
    unavailable()
  }
  const id = await terminalId(target)
  const locate = async (known?: TerminalAgentTranscriptSource) => {
    const source = await agentHookServer.terminalAgentTranscriptSource(
      id,
      () => runtime.parts.sessions.readLocalSleepingAgentSessions(),
      known
    )
    if (!source || isReverseLookupUnavailable(source)) {
      unavailable()
    }
    const { key, providerSession, authority } = source
    const path = providerSession.transcriptPath
    if (
      key.executionHost !== LOCAL_EXECUTION_HOST_ID ||
      key.wslDistro ||
      !canReadWorkerTranscript(key.agent) ||
      !providerSession.id ||
      key.providerSessionId !== providerSession.id ||
      (target.provider !== undefined && target.provider !== providerSession.id) ||
      (target.agent !== undefined && target.agent !== key.agent) ||
      (path && (!isAbsolute(path) || needsWslHostResolution(path))) ||
      (known &&
        (authority !== known.authority ||
          !sameProviderKey(known.key, key) ||
          providerSession.key !== known.providerSession.key ||
          path !== known.providerSession.transcriptPath)) ||
      !inWorkspace(runtime, target, id, source)
    ) {
      unavailable()
    }
    return { key: { ...key }, providerSession: { ...providerSession }, authority }
  }

  const pinned = await locate()
  const { key, providerSession } = pinned
  async function snapshot() {
    const limit = 50
    const branch = key.agent === 'omp' ? linearOmpScan(providerSession.id, limit) : null
    const page = await readWorkerTranscript(
      {
        agent: key.agent,
        sessionId: providerSession.id,
        transcriptPath: providerSession.transcriptPath,
        limit
      },
      branch?.project ?? forThreadGuest
    )
    if (
      !page.ok ||
      (branch &&
        (!branch.complete() || page.warnings.length > 0 || isZstdTranscriptPath(page.filePath))) ||
      !isAbsolute(page.filePath) ||
      needsWslHostResolution(page.filePath) ||
      (providerSession.transcriptPath && page.filePath !== providerSession.transcriptPath)
    ) {
      unavailable()
    }
    const file = await readLocalTranscriptSourceIdentity(page.filePath).catch(unavailable)
    if (
      !file ||
      file.fingerprint !== page.sourceFingerprint ||
      (branch ? file.size !== page.nextOffset : file.size < page.nextOffset)
    ) {
      unavailable()
    }
    // The opening record stays put on append. A compressed archive has only an EOF checkpoint.
    const offset = isZstdTranscriptPath(page.filePath)
      ? page.nextOffset
      : Math.min(64, page.nextOffset)
    if (!offset) {
      unavailable()
    }
    const header = await readLocalTranscriptPathBoundaryCheckpoint(
      page.filePath,
      file,
      offset
    ).catch(unavailable)
    if (!header) {
      unavailable()
    }
    await locate(pinned)
    const fence = createHash('sha256')
      .update(
        JSON.stringify([
          'terminal-v1',
          target.workspace,
          target.pane,
          id,
          key.executionHost,
          key.agent,
          key.locator,
          providerSession.key,
          providerSession.id,
          page.filePath,
          file.fingerprint,
          header
        ])
      )
      .digest('hex')
    return { fence, page: branch?.limited() ? { ...page, limited: true } : page }
  }

  const { fence } = await snapshot()
  async function read() {
    await locate(pinned)
    const next = await snapshot()
    if (next.fence !== fence) {
      unavailable()
    }
    return visible(next.page)
  }
  return { fence, agent: key.agent, read }
}
