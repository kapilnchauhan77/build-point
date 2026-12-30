import { tuiAgentDisplayName } from '#shared/agent-launch/catalog/tui-agent-display-names'
import { isTuiAgentEnabled } from '#shared/agent-launch/catalog/tui-agent-selection'
import { defaultAgentChatLabel } from '#shared/agent-session/conversation-naming/agent-session-chat-label'
import { normalizeAgentSessionConversationName } from '#shared/agent-session/conversation-naming/agent-session-conversation-name'
import { promptDocument } from '#shared/native-chat/input/composer/dom/bot-mention'
import { sliceAtGraphemeCodeUnitLimit } from '#shared/text/surrogate-safe-text-slice'
import { hostWorktreeTarget } from '#shared/worktree/host-qualified-identity'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { publishStructuredAgentSessionCreateHydration } from '@/lib/agent-session/launch/structured-agent-session-create-hydration'
import { askHostCreateSupport } from '@/lib/agent-session/launch/structured-agent-session-host-admission'
import { createStructuredAgentSessionLaunchIntent } from '@/lib/agent-session/launch/structured-agent-session-launch-intent'
import { openStructuredAgentSessionProvisionalTab } from '@/lib/agent-session/launch/structured-agent-session-launch-surface'
import { activateStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { workspaceIsProvenLocal } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { chatProviderAgents } from '@/runtime/native-chat/agent-catalogs/chat-provider-agents'
import { supportsStructuredAgentSessionCreateMessage } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { readStructuredChatTabSavedName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import {
  findChatTabOnHost,
  resolveStructuredAgentSessionOwner
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { afterPendingTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store/index'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { selectWorkspaceByHostTarget } from '@/store/workspaces/selection/workspace-host-target'

const SELECT_LOCAL =
  'Select a workspace in a local project or open a local folder first. Then return to the archive.'
const CHAT_UNAVAILABLE =
  'Could not open a new local chat. Check your enabled agents in Settings and try again.'
const CHANGED =
  'The chat or workspace changed. No context was added. Return to the archive and try again.'

function selectedWorkspace(profileId: string | null) {
  const state = useAppStore.getState()
  const id = state.activeWorktreeId
  if (
    isWebClientLocation() ||
    !profileId ||
    state.activeOrcaProfileId !== profileId ||
    state.orcaProfileSwitching ||
    !id ||
    state.activePendingCreationId ||
    (state.activeWorkspaceExecutionHostId && state.activeWorkspaceExecutionHostId !== 'local') ||
    !workspaceIsProvenLocal(state, id) ||
    resolveStructuredAgentSessionOwner(state, id) !== 'local'
  ) {
    throw new Error(SELECT_LOCAL)
  }
  // A stale selection or the floating terminal can resolve locally without a project row.
  const workspace = selectWorkspaceByHostTarget(state, hostWorktreeTarget({ id, hostId: 'local' }))
  if (
    !workspace ||
    workspace.id !== id ||
    (workspace.hostId && workspace.hostId !== 'local') ||
    workspace.unverified ||
    workspace.runtimeOwnerEnvironmentId ||
    workspace.botOwner
  ) {
    throw new Error(SELECT_LOCAL)
  }
  return workspace
}

function enabledProviders() {
  const { settings } = useAppStore.getState()
  if (!settings) {
    throw new Error(CHAT_UNAVAILABLE)
  }
  return chatProviderAgents('local', undefined).filter(
    (agent) =>
      isTuiAgentEnabled(agent, settings.disabledTuiAgents) &&
      settings.nativeChatProviders?.[agent] !== false
  )
}

function requireEmptyDraft(scope: string): void {
  const draft = readNativeChatComposerDraft(scope)
  if (
    draft.text ||
    draft.document ||
    draft.images.length ||
    draft.pastedTextFiles ||
    draft.targetSelection
  ) {
    throw new Error(CHANGED)
  }
}

export function continuationDestination(provider: string, profileId: string | null) {
  const workspace = selectedWorkspace(profileId)
  const state = useAppStore.getState()
  const enabled = enabledProviders()
  const installed = state.readLocalAgentInventory(workspace.id).ids
  const detected = enabled.filter((agent) => installed?.includes(agent))
  const choices = detected.length ? detected : enabled
  const requested = provider.trim().toLowerCase()
  const agent =
    choices.find((name) => name === requested) ??
    choices.find((name) => name === state.settings?.defaultTuiAgent) ??
    choices[0]
  if (!agent) {
    throw new Error(CHAT_UNAVAILABLE)
  }

  return {
    profileId,
    worktreeId: workspace.id,
    name: workspace.displayName || workspace.path,
    path: workspace.path,
    instanceId: workspace.instanceId,
    agent,
    providerLabel: tuiAgentDisplayName(agent) ?? agent
  }
}

export type ContinuationDestination = ReturnType<typeof continuationDestination>

// Only the title shown in the archive is eligible for the tab strip. Never
// derive a label from the reviewed draft, a search excerpt or a message.
function importedChatLabel(title: string | undefined): string {
  const name = normalizeAgentSessionConversationName(title)
  if (!name) {
    return 'Imported chat'
  }
  const short = sliceAtGraphemeCodeUnitLimit(name, 36).trimEnd()
  return `Imported · ${short}${short.length < name.length ? '…' : ''}`
}

export async function continueChat(
  context: string,
  provider: string,
  reviewed?: ContinuationDestination,
  signal?: AbortSignal,
  archivedTitle?: string
): Promise<void> {
  const { worktreeId, path, instanceId, agent, profileId } = continuationDestination(
    provider,
    reviewed ? reviewed.profileId : useAppStore.getState().activeOrcaProfileId
  )
  if (
    signal?.aborted ||
    (reviewed &&
      (reviewed.worktreeId !== worktreeId ||
        reviewed.instanceId !== instanceId ||
        reviewed.path !== path ||
        reviewed.agent !== agent))
  ) {
    throw new Error(CHANGED)
  }
  const { read } = new TextEncoder().encodeInto(context, new Uint8Array(48 * 1024))
  const text = context.slice(0, read)
  if (!text.trim()) {
    throw new Error('Select some conversation text to continue.')
  }

  const previousTabId = useAppStore.getState().getActiveTab(worktreeId)?.id
  const target = { kind: 'local' } as const
  // No resume source or focus change. The archive never supplies a destination or launch options.
  const intent = createStructuredAgentSessionLaunchIntent(
    worktreeId,
    agent,
    'local',
    undefined,
    undefined,
    false
  )
  const { sessionId, params } = intent
  const scope = structuredAgentSessionDraftScopeKey(sessionId)
  const checkSelection = (): void => {
    const current = selectedWorkspace(profileId)
    const selected = useAppStore.getState().getActiveTab(worktreeId)
    if (
      signal?.aborted ||
      current.id !== worktreeId ||
      current.path !== path ||
      current.instanceId !== instanceId ||
      (selected?.id !== previousTabId && selected?.entityId !== sessionId) ||
      !enabledProviders().includes(agent)
    ) {
      throw new Error(CHANGED)
    }
  }

  // Require the at-rest create contract. A normal agent launch also checks for CLI updates.
  if (
    !(await supportsStructuredAgentSessionCreateMessage(target)) ||
    (await askHostCreateSupport(target, params.worktree, agent)).kind !== 'admitted'
  ) {
    throw new Error(CHAT_UNAVAILABLE)
  }
  checkSelection()
  if (findChatTabOnHost(useAppStore.getState(), worktreeId, sessionId, 'local')) {
    throw new Error(CHANGED)
  }
  requireEmptyDraft(scope)
  const created = await callStructuredAgentSession(target, 'agentSession.create', params).catch(
    () => null
  )
  if (!created?.ok) {
    throw new Error(CHAT_UNAVAILABLE)
  }
  const { value } = created
  const { page } = value
  if (
    created.replayed !== false ||
    value.sessionId !== sessionId ||
    page.sessionId !== sessionId ||
    value.firstMessage ||
    value.unconfirmedClientMessageIds.length ||
    page.items.length ||
    page.submissions.length ||
    page.hasOlder ||
    page.hasNewer ||
    page.queuedMessages?.length
  ) {
    throw new Error(CHANGED)
  }
  checkSelection()
  publishStructuredAgentSessionCreateHydration(intent, page, value.fence)
  const tab = openStructuredAgentSessionProvisionalTab({
    worktreeId,
    executionHostId: 'local',
    sessionId,
    agent,
    activate: false
  })
  const tabId = await new Promise<string | null>((resolve) => afterPendingTab(tab.id, resolve))
  checkSelection()
  if (!tabId || !activateStructuredAgentSessionTab({ worktreeId, tabId, sessionId, target })) {
    throw new Error(CHANGED)
  }
  checkSelection()
  requireEmptyDraft(scope)
  // Keep even mention, image and skill syntax as literal text in the native editor.
  updateNativeChatComposerDraft(
    scope,
    {
      text,
      document: promptDocument(text, (line) => (line ? [{ type: 'text', text: line }] : [])),
      owner: { workspaceId: worktreeId, executionHostId: 'local' }
    },
    'immediate',
    undefined,
    { at: 'end', target: tabId, pending: true }
  )
  // A host frame can refresh the default label. Use the tab's custom label
  // only for the exact settled, still-unnamed local chat with the new draft.
  const state = useAppStore.getState()
  const opened = findChatTabOnHost(state, worktreeId, sessionId, 'local')
  if (
    signal?.aborted ||
    state.orcaProfileSwitching ||
    state.activeOrcaProfileId !== profileId ||
    state.activeWorktreeId !== worktreeId ||
    (state.activeWorkspaceExecutionHostId && state.activeWorkspaceExecutionHostId !== 'local') ||
    opened?.id !== tabId ||
    opened.worktreeId !== worktreeId ||
    state.getActiveTab(worktreeId) !== opened ||
    state.getTab(tabId) !== opened
  ) {
    // The draft is already committed. Do not refocus a different selection.
    return
  }
  if (
    opened.label === defaultAgentChatLabel(agent) &&
    !opened.customLabel &&
    !readStructuredChatTabSavedName(opened, state)
  ) {
    state.setTabCustomLabel(tabId, importedChatLabel(archivedTitle), { recordInteraction: false })
  }
  appStoreActions.setActiveView('terminal')
}
