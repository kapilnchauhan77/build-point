import type { Selection, editor } from 'monaco-editor'
import { formatAgentTypeLabel } from '#shared/agent-status/presentation/agent-type-label'
import { stripHiddenPromptCharacters } from '#shared/text/prompt-hidden-characters'
import { hostWorktreeTarget } from '#shared/worktree/host-qualified-identity'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { getContextualCopyLineRange } from '@/components/editor/contextual-copy/selection-copy'
import {
  getStructuredAgentSessionLaunchLifecycle,
  getStructuredAgentSessionLaunchOwner
} from '@/lib/agent-session/launch/structured-agent-session-launch-registry'
import { activateStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import {
  assertEditorFileOperationCurrent,
  resolveEditorOwnerRoute
} from '@/lib/editor/file-operations/editor-file-operation-provenance'
import {
  getEditorModelOwnerKey,
  resolveEditorModelOwner
} from '@/lib/editor/monaco/editor-model-owner'
import { toEditorModelUri } from '@/lib/editor/monaco/editor-model-uri'
import { workspaceIsProvenLocal } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { readStructuredChatTabName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import { currentDraftScope } from '@/store/native-chat/drafts/native-chat-launch-draft-source'
import { areNativeChatComposerDraftsLoaded } from '@/store/native-chat/drafts/native-chat-composer-draft-listing'
import { readNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { selectWorkspaceByHostTarget } from '@/store/workspaces/selection/workspace-host-target'
import { replyCodeEdit } from '../pane/actions/reply-code-edit'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import { draftLabels, localTabs } from './draft-tabs'
import { appendToEditorQuoteDestination, ownsPromptSelection } from './editor-quote-destination'

type Source = {
  worktreeId: string
  fileId: string
  relativePath: string
  model: editor.ITextModel
  editorInstance: editor.IStandaloneCodeEditor
  readOnly: boolean
  selections: Selection[]
  reference: string
  quote: string
}

export type EditorQuote = {
  preview: string
  current: () => boolean
  safe: boolean
  choices: {
    id: string
    title: string
    provider: string
    chatNumber?: number
    add: () => Promise<boolean>
  }[]
}

// The label must be the exact relative path of this open editor, including for
// a dirty file. Neither resolve a path from selected text nor open a file.
function localPath(root: string, path: string, relative: string): boolean {
  const windows = /^[a-z]:[\\/]/i.test(root)
  const normalized = (value: string) => (windows ? value.replaceAll('\\', '/') : value)
  const base = normalized(root).replace(/\/$/, '')
  const name = normalized(relative)
  return (
    (windows || (base.startsWith('/') && !base.startsWith('//') && !name.includes('\\'))) &&
    !/(?:^|\/)\.{1,2}(?:\/|$)/.test(base) &&
    name.length > 0 &&
    name.length <= 1024 &&
    normalized(path) === `${base}/${name}` &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>`:@]/u.test(name) &&
    name
      .split('/')
      .every(
        (part) =>
          part &&
          part.trim() === part &&
          part !== '.' &&
          part !== '..' &&
          !/^(?:\.env(?:\..*)?|\.git|\.ssh|\.aws|\.npmrc|\.netrc|id_(?:rsa|dsa|ed25519|ecdsa)|.*\.(?:pem|key|p12|pfx))$/i.test(
            part
          )
      )
  )
}

function sourceFile(fileId: string) {
  const matches = useAppStore.getState().openFiles.filter((item) => item.id === fileId)
  return matches.length === 1 ? matches[0] : null
}

// Keep the host's own target list only for an explicitly remote editor.
// A failed local identity or path check must never fall back to that writer.
function remoteEditor({ worktreeId, fileId, relativePath, model }: Source): boolean {
  const state = useAppStore.getState()
  const file = sourceFile(fileId)
  if (
    !file ||
    file.worktreeId !== worktreeId ||
    file.relativePath !== relativePath ||
    state.activeWorktreeId !== worktreeId ||
    state.orcaProfileSwitching ||
    file.pendingOwnerMigration ||
    model.isDisposed()
  ) {
    return false
  }
  const host = state.activeWorkspaceExecutionHostId
  const route = resolveEditorOwnerRoute(state, worktreeId, host)
  if (
    route.kind !== 'resolved' ||
    route.route.executionHostId === 'local' ||
    (host && host !== route.route.executionHostId)
  ) {
    return false
  }
  try {
    const ownerId = file.operationProvenance
      ? assertEditorFileOperationCurrent(state, worktreeId, file.operationProvenance)
          .executionHostId
      : resolveEditorModelOwner(file, state).hostId
    return (
      ownerId === route.route.executionHostId &&
      model.uri.toString() === toEditorModelUri(file.filePath, getEditorModelOwnerKey(file, state))
    )
  } catch {
    return false
  }
}

function localWorkspace(worktreeId: string) {
  const state = useAppStore.getState()
  if (
    isWebClientLocation() ||
    !state.activeOrcaProfileId ||
    state.orcaProfileSwitching ||
    state.activeWorktreeId !== worktreeId ||
    state.activePendingCreationId ||
    state.activeView !== 'terminal' ||
    state.activeModal !== 'none' ||
    (state.activeWorkspaceExecutionHostId && state.activeWorkspaceExecutionHostId !== 'local') ||
    !workspaceIsProvenLocal(state, worktreeId) ||
    resolveStructuredAgentSessionOwner(state, worktreeId) !== 'local'
  ) {
    return null
  }
  const workspace = selectWorkspaceByHostTarget(
    state,
    hostWorktreeTarget({ id: worktreeId, hostId: 'local' })
  )
  if (
    !workspace ||
    workspace.id !== worktreeId ||
    (workspace.hostId && workspace.hostId !== 'local') ||
    workspace.unverified ||
    workspace.runtimeOwnerEnvironmentId ||
    workspace.botOwner
  ) {
    return null
  }
  return workspace
}

function owner(source: Source) {
  const { fileId, worktreeId, model, relativePath } = source
  const state = useAppStore.getState()
  const workspace = localWorkspace(worktreeId)
  const file = sourceFile(fileId)
  if (
    !workspace ||
    !file ||
    file.worktreeId !== worktreeId ||
    file.mode !== 'edit' ||
    file.readOnly ||
    file.isUntitled ||
    file.externalMutation ||
    file.pendingOwnerMigration ||
    file.pendingSelfMoveEcho ||
    file.externalSshTargetId ||
    file.runtimeEnvironmentId ||
    file.terminalArtifactGrantId ||
    (file.sourceControlOwnerHostId && file.sourceControlOwnerHostId !== 'local') ||
    file.relativePath !== relativePath ||
    !localPath(workspace.path, file.filePath, relativePath) ||
    getEditorModelOwnerKey(file, state) !== '' ||
    model.isDisposed() ||
    model.uri.toString() !== toEditorModelUri(file.filePath)
  ) {
    return null
  }
  if (file.operationProvenance) {
    try {
      if (
        assertEditorFileOperationCurrent(state, worktreeId, file.operationProvenance)
          .executionHostId !== 'local'
      ) {
        return null
      }
    } catch {
      return null
    }
  }
  return JSON.stringify([
    state.activeOrcaProfileId,
    workspace.path,
    workspace.instanceId,
    model.getVersionId()
  ])
}

function selected(source: Source) {
  const { editorInstance, worktreeId, fileId, model, selections } = source
  const active = useAppStore.getState().getActiveTab(worktreeId)
  if (
    active?.contentType !== 'editor' ||
    active.entityId !== fileId ||
    (active.executionHostId && active.executionHostId !== 'local') ||
    editorInstance.getModel() !== model
  ) {
    return false
  }
  const ranges = (editorInstance.getSelections() ?? [])
    .filter((range) => !range.isEmpty())
    .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn)
  return (
    selections.length === ranges.length &&
    selections.every((range, index) => range.equalsRange(ranges[index]!))
  )
}

/** Undefined keeps the web or remote menu. Null refuses a stale or unsafe local source. */
export function captureEditorQuote(source: Source): EditorQuote | null | undefined {
  if (isWebClientLocation()) {
    return undefined
  }
  const original = owner(source)
  if (!original) {
    return remoteEditor(source) ? undefined : null
  }
  if (source.readOnly || !selected(source)) {
    return null
  }
  const { worktreeId, relativePath, selections, quote } = source
  const ranges = selections.map((selection) => {
    const { startLine, endLine } = getContextualCopyLineRange(selection)
    return endLine === startLine ? String(startLine) : `${startLine}-${endLine}`
  })
  const preview = `${relativePath}:${ranges.join(', ')}`
  const current = () => owner(source) === original && selected(source)
  const safe =
    quote.length <= 32 * 1024 &&
    !/[\u2028\u2029]|\r(?!\n)/u.test(source.reference) &&
    quote.startsWith(`> ${relativePath}:${ranges[0]}\n`) &&
    !!replyCodeEdit('', quote, '', true)
  const choices = draftChoices(worktreeId, quote, current, () => owner(source) === original, safe)
  return { preview, current, safe, choices }
}

function draftChoices(
  worktreeId: string,
  quote: string,
  current: () => boolean,
  sourceOwned: () => boolean,
  safe: boolean,
  copyFrom?: string
) {
  const mode = copyFrom ? 'copy' : 'quote'
  const choices: EditorQuote['choices'] = []
  const label = draftLabels(worktreeId)
  let used = false
  for (const tab of localTabs(worktreeId)) {
    const { id, groupId, entityId: sessionId, agentSessionAgent: agent, createdAt } = tab
    if (sessionId === copyFrom) {
      continue
    }
    const { title, chatNumber } = label(id) ?? {}
    if (!agent || !title || stripHiddenPromptCharacters(title).text !== title) {
      continue
    }
    const target = { worktreeId, tabId: id, groupId, sessionId, agent }
    const scope = structuredAgentSessionDraftScopeKey(sessionId)
    const draft = readNativeChatComposerDraft(scope)
    const idle = () =>
      !copyFrom || (currentDraftScope(scope) === scope && idleChat(worktreeId, sessionId, agent))
    if (copyFrom && (!idle() || !localDraft(draft, worktreeId, agent))) {
      continue
    }
    const sameTarget = () => {
      const state = useAppStore.getState()
      const match = localTabs(worktreeId).find((item) => item.id === id)
      const lifecycle = getStructuredAgentSessionLaunchLifecycle(worktreeId, sessionId)
      const host = getStructuredAgentSessionLaunchOwner(sessionId)
      return (
        (lifecycle === null || lifecycle === 'published') &&
        (host === undefined || host === 'local') &&
        idle() &&
        !!match &&
        match.entityId === sessionId &&
        match.groupId === groupId &&
        match.createdAt === createdAt &&
        match.agentSessionAgent === agent &&
        readStructuredChatTabName(match, state).trim() === title &&
        areNativeChatComposerDraftsLoaded() &&
        draft === readNativeChatComposerDraft(scope) &&
        localDraft(draft, worktreeId, agent)
      )
    }
    const ready = () => {
      const active = useAppStore.getState().getActiveTab(worktreeId)
      return (
        active?.id === id &&
        active.entityId === sessionId &&
        active.groupId === groupId &&
        sourceOwned() &&
        sameTarget()
      )
    }
    choices.push({
      id,
      title,
      provider: formatAgentTypeLabel(agent),
      chatNumber,
      add: async () => {
        if (
          used ||
          !safe ||
          !current() ||
          !sameTarget() ||
          draftLabels(worktreeId)(id)?.chatNumber !== chatNumber ||
          !replyCodeEdit(draft.text, quote, '', copyFrom ? 'copy' : true)
        ) {
          return false
        }
        used = true
        if (
          !activateStructuredAgentSessionTab({
            worktreeId,
            tabId: id,
            sessionId,
            target: { kind: 'local' }
          }) ||
          !ready()
        ) {
          return false
        }
        return appendToEditorQuoteDestination(target, scope, quote, ready, mode)
      }
    })
  }
  return choices
}

function localDraft(
  draft: ReturnType<typeof readNativeChatComposerDraft>,
  worktreeId: string,
  agent: string
) {
  const pick = draft.targetSelection
  return (
    !draft.skillOrigin &&
    (!draft.owner ||
      (draft.owner.executionHostId === 'local' && draft.owner.workspaceId === worktreeId)) &&
    (!pick || (pick.agent === agent && (!pick.pickedOnHost || pick.pickedOnHost === 'local')))
  )
}

function idleChat(worktreeId: string, sessionId: string, agent: string) {
  const feed = getStructuredAgentSessionStatusFeed({ kind: 'local' })
  const chat = feed.getSnapshot().get(sessionId)
  return (
    feed.getSessionObservation(sessionId) === 'live' &&
    !!chat &&
    chat.workspaceId === worktreeId &&
    chat.sessionId === sessionId &&
    chat.agent === agent &&
    (chat.status === 'idle' || chat.status === null) &&
    !chat.stopping &&
    !chat.compacting &&
    !chat.awaitsAnswer &&
    !chat.pendingPromptIds?.length &&
    !chat.awaitsApproval &&
    !chat.awaitsBlockingQuestion &&
    chat.botLatestRequest === undefined &&
    !chat.keepRunningOnClose &&
    !chat.launchDirectory &&
    !chat.sleptAt &&
    chat.hostExecutionPhase !== 'starting' &&
    (!chat.stagedTargetSelection || chat.stagedTargetSelection.agent === agent)
  )
}

function promptOwner(worktreeId: string) {
  const workspace = localWorkspace(worktreeId)
  return (
    workspace &&
    JSON.stringify([
      useAppStore.getState().activeOrcaProfileId,
      workspace.path,
      workspace.instanceId
    ])
  )
}

/** Only run when a selection first appears or the user opens the menu. */
export function hasPromptPeer(scopeKey: string) {
  const state = useAppStore.getState()
  const worktreeId = state.activeWorktreeId
  if (!worktreeId || !localWorkspace(worktreeId)) {
    return false
  }
  const active = state.getActiveTab(worktreeId)
  const chats = localTabs(worktreeId)
  return (
    chats.length > 1 &&
    chats.some(
      (tab) =>
        tab.id === active?.id && structuredAgentSessionDraftScopeKey(tab.entityId) === scopeKey
    )
  )
}

export function capturePromptSelection(
  scopeKey: string,
  input: NativeChatComposerInput,
  button: HTMLElement
) {
  const state = useAppStore.getState()
  const worktreeId = state.activeWorktreeId
  if (!worktreeId || !areNativeChatComposerDraftsLoaded()) {
    return null
  }
  const original = promptOwner(worktreeId)
  const active = state.getActiveTab(worktreeId)
  const tab = localTabs(worktreeId).find((item) => item.id === active?.id)
  const agent = tab?.agentSessionAgent
  if (
    !original ||
    !tab ||
    !agent ||
    structuredAgentSessionDraftScopeKey(tab.entityId) !== scopeKey
  ) {
    return null
  }
  const { id: tabId, groupId, entityId: sessionId, createdAt } = tab
  const source = { worktreeId, tabId, groupId, sessionId, agent }
  const draft = readNativeChatComposerDraft(scopeKey)
  const text = input.selectedPlainText?.()
  if (!text || input.disabled) {
    return null
  }
  const start = input.selectionStart
  const end = input.selectionEnd
  if (
    draft.text.slice(start, end) !== text ||
    !replyCodeEdit('', text, '', 'copy') ||
    !localDraft(draft, worktreeId, agent)
  ) {
    return null
  }
  const sourceOwned = () => {
    const match = localTabs(worktreeId).find((item) => item.id === tabId)
    const host = getStructuredAgentSessionLaunchOwner(sessionId)
    const launch = getStructuredAgentSessionLaunchLifecycle(worktreeId, sessionId)
    return (
      promptOwner(worktreeId) === original &&
      match?.entityId === sessionId &&
      match.groupId === groupId &&
      match.createdAt === createdAt &&
      match.agentSessionAgent === agent &&
      (host === undefined || host === 'local') &&
      (launch === null || launch === 'published') &&
      idleChat(worktreeId, sessionId, agent) &&
      currentDraftScope(scopeKey) === scopeKey &&
      readNativeChatComposerDraft(scopeKey) === draft
    )
  }
  const current = () =>
    sourceOwned() &&
    useAppStore.getState().getActiveTab(worktreeId)?.id === tabId &&
    ownsPromptSelection(source, scopeKey, button) &&
    !input.disabled &&
    input.value === draft.text &&
    input.selectionStart === start &&
    input.selectionEnd === end &&
    input.selectedPlainText?.() === text
  return current() ? draftChoices(worktreeId, text, current, sourceOwned, true, sessionId) : null
}
