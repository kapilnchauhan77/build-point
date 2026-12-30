import { readFileSync } from "node:fs";
import { prepareRoomDock } from "../dock/overlay.mjs";

const renderer = "src/renderer/src/";
const components = `${renderer}components/`;
const controls = "@/components/sidebar/threads/ThreadShareControls";

export function prepareThreadUI({ edit, write }) {
  for (const name of ["ThreadSharing", "ThreadShareControls"]) {
    const file = `${name}.tsx`;
    write(`${components}sidebar/threads/${file}`, readFileSync(new URL(file, import.meta.url), "utf8"));
  }
  edit(`${renderer}App.tsx`, [
    ["import { TooltipProvider }", `import { ThreadSharing } from '@/components/sidebar/threads/ThreadSharing'
import { TooltipProvider }`],
    ["<ConfirmationDialogProvider>", "<ThreadSharing><ConfirmationDialogProvider>"],
    ["</ConfirmationDialogProvider>", "</ConfirmationDialogProvider></ThreadSharing>"],
  ]);
  const add = (path, component, anchor, changes) =>
    edit(`${components}${path}.tsx`, [
      [anchor, `import { ${component} } from '${controls}'\n${anchor}`],
      ...changes,
    ]);
  add("native-chat/pane/actions/NativeChatPaneHeader", "ChatShare", "import { NativeChatPaneSplitButton }", [
    ["        {continueInTerminalShown &&", `        <ChatShare tabId={tabId} workspace={worktreeId} sessionId={nativeChat.sessionId} focused={focused} />
        {continueInTerminalShown &&`],
  ]);
  add("terminal-pane/titles/TerminalPaneHeaderOverlay", "TerminalShare", "import { TerminalPaneSplitButton }", [
    ["                {canContinueAgentSessionInNewSession &&", `                <TerminalShare
                  workspace={worktreeId}
                  tabId={tabId}
                  pane={makePaneKey(tabId, pane.leafId)}
                  paneId={pane.id}
                  title={title}
                  leafAgent={tabSources.leafAgentTypes[pane.leafId]}
                  single={paneCount === 1}
                  focused={isActivePane}
                />
                {canContinueAgentSessionInNewSession &&`],
  ]);
  add("sidebar/threads/ThreadCard", "ListedThreadShare", "import { useThreadDisplay }", [
    ["            {action}", `            <ListedThreadShare thread={thread} place="thread" />
            {action}`],
  ]);
  add("activity/thread-list/activity-thread-row", "ListedThreadShare", "import { AgentTypeIcon }", [
    ["              <TooltipProvider delayDuration={800}", `              <ListedThreadShare thread={thread} place="activity" />
              <TooltipProvider delayDuration={800}`],
  ]);
  add("activity/inbox/activity-inbox-entries", "ListedThreadShare", "import { ThreadAgentMark,", [
    ["      avatar={bot ? botAvatar(bot) : <ThreadProjectMark", `      actions={entry.gone ? controls.actions : (
        <>
          <ListedThreadShare thread={thread} place="activity" />
          {controls.actions}
        </>
      )}
      avatar={bot ? botAvatar(bot) : <ThreadProjectMark`],
  ]);
  add("sidebar/workspace-card/activity/worktree-card-compact-agent-row", "ProjectAgentShare", "import { AgentTypeIcon }", [
    ["      {hasChildDisclosure ? (", `      {!sendTargetStatus && <ProjectAgentShare row={agent} title={primary} />}
      {hasChildDisclosure ? (`],
  ]);
  add("dashboard/DashboardAgentRow", "ProjectAgentShare", "import { useAgentRowMenuTrigger }", [
    ["        <DashboardAgentRowTrailingControls", `        {!sendTargetStatus && <ProjectAgentShare row={agent} title={displayLabel} />}
        <DashboardAgentRowTrailingControls`],
  ]);
  add("bots/sidebar/rows/BotSidebarChats", "BotChatShare", "import { BotChatStatusSlot }", [
    ["      <BotChatContextMenu bot=", `      <div className="group/bot-thread flex min-w-0 items-center">
      <BotChatContextMenu bot=`],
    ["'group/bot-chat flex h-6", "'group/bot-chat flex flex-1 h-6"],
    ["      </BotChatContextMenu>", `      </BotChatContextMenu>
      <BotChatShare host={bot.hostId} folderId={bot.folderWorkspaceId} row={chat} title={title} />
      </div>`],
  ]);
  add("bots/chat-tree/BotChatTreeGroup", "BotChatShare", "import { BotChatPaging,", [
    ["              <BotChatRowEnd", `              <BotChatShare host={bot.hostId} folderId={bot.folderWorkspaceId} workspace={workspaceId} row={chat} title={title} />
              <BotChatRowEnd`],
  ]);

  // A closed CLI thread can lose its pane. Preserve the exact host ID alongside
  // provider evidence, without changing any IndexedDB key or resume behavior.
  edit(`${components}sidebar/threads/thread-record.ts`, [
    ["  provider: string | null", "  provider: string | null\n  terminalSessionId?: string"],
    ["    cwd: entry?.providerSession?.cwd,", `    ...(!chat && entry?.orcaSessionId ? { terminalSessionId: entry.orcaSessionId } : {}),
    cwd: entry?.providerSession?.cwd,`],
    ["  const cwd = row.cwd", `  const terminalSessionId = row.terminalSessionId ??
    (!newTurn && provider && provider === old?.provider ? old.terminalSessionId : undefined)
  const cwd = row.cwd`],
    ["  'provider',\n  'cwd',", "  'provider',\n  'terminalSessionId',\n  'cwd',"],
    ["    provider,\n    cwd,", "    provider,\n    terminalSessionId,\n    cwd,"],
  ]);

  // Only the focused header responds to Rooms in split layouts.
  edit(`${components}bots/groups/BotGroupChat.tsx`, [
    ["<BotGroupChatHeader group={group} threadId={threadId} title={roomName} />", `<BotGroupChatHeader
              focused={isFocusedGroup}
              group={group}
              threadId={threadId}
              title={roomName}
            />`],
  ]);
  edit(`${components}bots/groups/BotGroupChatHeader.tsx`, [
    ["  threadId,\n  title", "  threadId,\n  focused,\n  title"],
    ["  threadId?: string", "  threadId?: string\n  focused?: boolean"],
    ["<BotGroupShareDialog key={threadId ?? group.id}",
      "<BotGroupShareDialog focused={focused} key={JSON.stringify([group.hostId, group.id, threadId])}"],
  ]);
  extendRoomDialog(edit);
  prepareRoomDock({ edit, write });
}

// Retain the pinned room's form, grant list, copy-once invitation, refresh and
// revocation logic. Only the host call, scope and grant permissions differ.
function extendRoomDialog(edit) {
  edit(`${components}bots/groups/BotGroupShareDialog.tsx`, [
    ["import type { BotGroup }", `import type { ProjectThreadLinksResult, ProjectThreadTarget } from '#shared/build-point/thread'
import type { BotGroup }`],
    ["export function BotGroupShareDialog({ group, threadId }: Props)", `type RoomSubject =
  | (Props & { project?: never })
  | { project: ProjectThreadTarget; group?: never; threadId?: never }

export function BotGroupShareDialog({ group, threadId, focused = true }: Props & { focused?: boolean })`],
    ['data-build-point-share=""', "data-build-point-share={focused ? '' : undefined}"],
    ["function useRoomLinks({ group, threadId }: Props)", "function useRoomLinks({ group, threadId, project }: RoomSubject)"],
    ["useState<RoomLinksResult>()", "useState<RoomLinksResult & Partial<ProjectThreadLinksResult>>()"],
    ["  const { id: groupId, hostId } = group", `  const writing = useRef(false)
  const groupId = group?.id
  const hostId = group?.hostId`],
    ["      const seq = ++current.current", `      if (writing.current) {
        return
      }
      const seq = ++current.current`],
    ["        setBusy(true)", "        writing.current = true\n        setBusy(true)"],
    [`      const response = await callBotRpc({ hostId }, 'bots.groups.links', {
        groupId,
        threadId,
        action
      }).catch(() => null)`, `      const response = await (
        project
          ? window.buildPointRooms.links(project, action)
          : hostId && groupId
            ? callBotRpc({ hostId }, 'bots.groups.links', { groupId, threadId, action })
            : Promise.resolve(null)
      ).catch(() => null)`],
    ["        setBusy(false)", "        writing.current = false\n        setBusy(false)"],
    ["[hostId, groupId, threadId]", "[hostId, groupId, threadId, project]"],
    ["function RoomLinks({ group, threadId }: Props) {", `export function RoomLinks(subject: RoomSubject) {
  const { group, project } = subject`],
    [`= useRoomLinks({
    group,
    threadId
  })`, "= useRoomLinks(subject)"],
    [`  const available = Boolean(
    result?.localOrigin && !group.remoteMembers?.length && group.members.length
  )`, `  const [firstRevision, setFirstRevision] = useState<number>()
  const revision = group?.revision ?? result?.revision
  if (project && revision && !firstRevision) {
    setFirstRevision(revision)
  }
  const changed = firstRevision && revision && firstRevision !== revision
  const canContribute = !project || (project.kind === 'chat' && result?.canContribute === true)
  const grantRole = canContribute ? role : 'viewer'
  const available = Boolean(
    result?.localOrigin && revision && !changed && !result.unavailable &&
    (project || (group && !group.remoteMembers?.length && group.members.length))
  )`],
    ['<DialogContent surface="security" scrollable>', '<DialogContent surface="security" scrollable busy={Boolean(project) && busy}>'],
    ["<DialogTitle>{t('bots.room.title', 'Share this room')}</DialogTitle>",
      "<DialogTitle>{project ? 'Share thread' : t('bots.room.title', 'Share this room')}</DialogTitle>"],
    ["          {t(\n            'bots.room.scope',", `          {project ? (
            <>
              <span className="mb-1 block wrap-anywhere font-medium text-foreground">{project.title}</span>
              Anyone with a link can read recent messages and new replies in this thread.
              Keep Build Point running on this computer.
            </>
          ) : t(
            'bots.room.scope',`],
    ["          {t(\n            'bots.room.unavailable',", `          {changed ? 'This thread changed. Close and reopen Share before inviting anyone.'
            : project ? result.unavailable || 'Open the thread on its host and wait for it to connect, then try again.' : t(
            'bots.room.unavailable',`],
    ["            if (origin && validName && !busy)", "            if (origin && validName && !busy && !error && revision)"],
    ["                revision: group.revision,", "                revision,"],
    ["                role,", "                role: grantRole,"],
    ["              id={nameId}", "              id={nameId}\n              autoFocus={Boolean(project)}"],
    ["              value={role}", "              value={grantRole}\n              disabled={!canContribute}"],
    ['                <SelectItem value="contributor">{contributor}</SelectItem>',
      '                {canContribute && <SelectItem value="contributor">{contributor}</SelectItem>}'],
    ["          {role === 'contributor' && (", `          {!canContribute && (
            <p className="text-xs text-muted-foreground">
              {project?.kind === 'terminal'
                ? 'Terminal threads are read-only. Guests cannot send commands or use the terminal.'
                : 'This thread is read-only for guests.'}
            </p>
          )}
          {grantRole === 'contributor' && (`],
    ['          <div className="grid gap-2">\n            <Label htmlFor={addressId}>',
      '          {!project && <div className="grid gap-2">\n            <Label htmlFor={addressId}>'],
    ['          </div>\n          <Button type="submit" disabled={!origin || !validName || busy}>',
      '          </div>}\n          <Button type="submit" disabled={!origin || !validName || busy || error}>'],
    ["      {invitation && (", "      {!changed && invitation && ("],
    ["          {t(\n            'bots.room.manageError',", `          {project ? 'Couldn’t update access. Check the thread on its host, then refresh.' : t(
            'bots.room.manageError',`],
  ]);
}
