import { readFileSync } from "node:fs";

const renderer = "src/renderer/src/";
const guest = renderer + "web/room/";

export function prepareRoomDock({ edit, write }) {
  const copy = (root, file) => write(root + file, readFileSync(new URL(file, import.meta.url), "utf8"));
  copy("src/shared/build-point/", "room-dock.ts");
  copy("src/main/menu/", "room-dock-host.ts");
  copy(guest, "use-guest-viewport.ts");
  copy(guest, "RoomCode.tsx");
  copy(guest, "RoomPrompt.tsx");
  copy(guest, "room-recipients.ts");
  for (const file of ["ThreadDockMount.tsx", "ThreadDock.tsx", "dock-client.ts"]) {
    copy(renderer + "components/sidebar/threads/", file);
  }
  edit("src/main/menu/register-app-menu.ts", [
    ["import { joinSharedRoom } from './share-room'", `import { joinSharedRoom } from './share-room'
import { joinDockedRoom } from './room-dock-host'`],
    ["label: 'Join Shared Room from Clipboard'", "label: 'Join Shared Thread from Clipboard'"],
    ["click: () => { void joinSharedRoom() }", `click: () => { void joinDockedRoom() }
        },
        {
          id: 'build-point-join-room-window',
          label: 'Join in Separate Window from Clipboard',
          click: () => { void joinSharedRoom() }`],
    ["use Rooms → Join Shared Room from Clipboard.", "use Rooms → Join Shared Thread from Clipboard. The dock opens next to your selected workspace."],
  ]);
  edit("src/preload/index.ts", [
    ["    contextBridge.exposeInMainWorld('api', api)", `    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('buildPointDock', {
      subscribe: (listener: (room: unknown) => void) => {
        const open = (_event: Electron.IpcRendererEvent, room: unknown) => listener(room)
        ipcRenderer.on('build-point:dock-open', open)
        return () => { ipcRenderer.removeListener('build-point:dock-open', open) }
      },
      pending: () => ipcRenderer.invoke('build-point:dock-pending'),
      visit: (handle: string, id: number, input: unknown) =>
        ipcRenderer.invoke('build-point:dock-visit', handle, id, input),
      cancel: (handle: string, id: number) => ipcRenderer.send('build-point:dock-cancel', handle, id),
      leave: (handle: string) => ipcRenderer.send('build-point:dock-leave', handle)
    })`],
  ]);
  edit(renderer + "app-shell/AppWorkspaceShell.tsx", [
    ["import { AppShellLeftColumn }", `import { ThreadDockMount } from '@/components/sidebar/threads/ThreadDockMount'
import { AppShellLeftColumn }`],
    ["                    <SharedBotPendingPageHost />\n                  </div>",
      "                    <SharedBotPendingPageHost />\n                  </div>\n                  {window.buildPointDock && <ThreadDockMount />}"],
  ]);
  // Keep the terminal transcript and the composer readable when a shortcut opens Files.
  copy(renderer + "lib/notifications/", "build-point-shortcut-hint.ts");
  copy(renderer + "components/status-bar/", "ShortcutStatusSegment.tsx");
  edit(renderer + "components/status-bar/StatusBarSurface.tsx", [
    ["import { StatusBarUsageArea }", `import { ShortcutStatusSegment } from './ShortcutStatusSegment'
import { StatusBarUsageArea }`],
    ["      <StatusBarUsageArea view={controller} menu={controller} />", `      <ShortcutStatusSegment />
      <StatusBarUsageArea view={controller} menu={controller} />`],
  ]);
  edit(renderer + "lib/notifications/terminal-shortcut-capture-notification.tsx", [
    ["const NOTICE_DURATION_MS = 20_000", "const NOTICE_DURATION_MS = 6_000"],
    ["import { toast } from 'sonner'", `import { toast } from 'sonner'
import { announceShortcutHint } from './build-point-shortcut-hint'`],
    [`  // Keep this longer-lived toast compact while showing shortcut and edit path.
  toast.message(
    translate(
      'auto.lib.terminal.shortcut.capture.notification.141ad6c004',
      'Terminal shortcut handled'
    ),`, `  const title = translate(
    'auto.lib.terminal.shortcut.capture.notification.141ad6c004',
    'Terminal shortcut handled'
  )
  const action = translate(
    'auto.lib.terminal.shortcut.capture.notification.b0536028c9',
    'Open Shortcuts'
  )
  if (announceShortcutHint({
    title,
    binding: description,
    action,
    open: openShortcutSettings,
    duration: NOTICE_DURATION_MS
  })) return
  // A separate terminal window or a hidden status bar still needs feedback.
  toast.message(
    title,`],
    [`        label: translate(
          'auto.lib.terminal.shortcut.capture.notification.b0536028c9',
          'Open Shortcuts'
        ),`, "        label: action,"],
    ["      // Allow reading time for one-time shortcut rebinding without making the toast persistent.", `      id: 'build-point-shortcut-hint',
      position: 'top-center',
      style: { marginTop: 'var(--app-header-height, 36px)' },`],
    ["content: 'min-w-0 flex-1 !gap-0.5'", "content: 'min-w-0 flex-1 !basis-0 !gap-0.5'"],
    ["actionButton: '!h-7 !shrink-0", "actionButton: '!m-0 !self-center !h-7 !shrink-0"],
  ]);
  prepareGuestView(edit);
}

function prepareGuestView(edit) {
  edit(guest + "use-guest-room.ts", [
    ["import { EndedInvitation,", "import { roomRecipients } from './room-recipients'\nimport { EndedInvitation,"],
    ["            current.online.length === result.online.length &&", `            current.viewer.role === result.viewer.role &&
            current.viewer.expiresAt === result.viewer.expiresAt &&
            current.online.length === result.online.length &&`],
    ["  const pending = useRef(client.retry)", `  const pending = useRef(client.retry)
  const submitting = useRef(false)
  const left = useRef(false)`],
    ["    client.forget()", `    left.current = true
    pending.current = null
    client.forget()`],
    ["  }, [client])", `  }, [client])

  const expiresAt = feed?.viewer.expiresAt
  useEffect(() => {
    if (!expiresAt || ended) {
      return
    }
    const timer = window.setTimeout(leave, Math.max(0, expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expiresAt, ended, leave])`],
    ["    if (sending || ended) {", `    if (
      submitting.current ||
      sending ||
      ended ||
      left.current ||
      offline ||
      before !== undefined ||
      feed?.viewer.role !== 'contributor' ||
      feed.page.thread?.readOnly ||
      roomRecipients(
        feed.page,
        targets.map((id) => ({ id }))
      ).unavailable
    ) {`],
    ["    active.current?.abort()\n    const controller", `    submitting.current = true
    active.current?.abort()
    const controller`],
    ["      } else {\n        setFailed(true)", "      } else if (!controller.signal.aborted) {\n        setFailed(true)"],
    ["      return false\n    }\n  }\n\n  return { feed", `      return false
    } finally {
      submitting.current = false
    }
  }

  return { feed`],
  ]);
  edit(guest + "RoomGuest.tsx", [
    ["ArrowRight, Bot, Check, Users, Send", "ArrowRight, Bot, Check, Users"],
    ["import {\n  ROOM_TEXT_LIMIT,\n  type RoomLine,\n  type RoomPage\n}", "import type { RoomLine, RoomPage }"],
    ["import { Textarea } from '@/components/ui/textarea'", "import { RoomPrompt } from './RoomPrompt'\nimport { roomRecipients, type RoomPick } from './room-recipients'"],
    ["import { RoomText } from './RoomText'", "import { RoomMessage } from './RoomCode'"],
    ["<RoomText text={line.text", "<RoomMessage text={line.text"],
    ["<RoomText text={reply.text} />", "<RoomMessage text={reply.text} streaming={reply.status === 'pending'} />"],
    ["import { useGuestRoom }", `import { useGuestViewport } from './use-guest-viewport'
import { useGuestRoom }`],
    ["import { useLayoutEffect, useRef, useState }", "import { useLayoutEffect, useState }"],
    ["{line.replies.map((reply) => (", "{line.replies.map((reply, index) => ("],
    ['<div key={reply.name} className="border-l-2 border-border pl-4">',
      '<div key={JSON.stringify([reply.name, index])} className="border-l-2 border-border pl-4">'],
    ['<Bot className="size-4 text-muted-foreground" /> {reply.name}', `<Bot className="size-4 shrink-0 text-muted-foreground" /> <bdi>{reply.name}</bdi>
            {reply.status === 'pending' && reply.text && (
              <Badge data-build-point-live="" variant="secondary">
                <span className="size-1.5 rounded-full bg-current" aria-hidden="true" /> Live
              </Badge>
            )}`],
    ["(!reply.text || reply.status !== 'completed')", "(!reply.text || (reply.status !== 'completed' && reply.status !== 'pending'))"],
    ["function RoomGuest({ client }: { client: RoomClient }) {", `type RoomDock = {
  active: boolean
  titleChanged: (title: string) => void
  close: () => void
}

export function RoomGuest({ client, dock }: { client: RoomClient; dock?: RoomDock }) {`],
    [`  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const element = viewport.current
    if (element && follow.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [feed?.page])`, `  const { viewport, page, onScroll, reviewing, jump } = useGuestViewport(
    feed?.page,
    dock?.active ?? true
  )
  const titleChanged = dock?.titleChanged
  const title = page?.title
  const guest = feed?.viewer.name
  useLayoutEffect(() => {
    if (ended) {
      setText('')
      setPicks([])
      titleChanged?.('Access ended')
    } else if (title) {
      titleChanged?.(\`\${title} · \${guest}\`)
    }
  }, [title, guest, titleChanged, ended])
  const exit = () => {
    leave()
    dock?.close()
  }`],
    ["  if (!feed || ended) {", "  if (!feed || !page || ended) {"],
    ['<main className="grid min-h-dvh place-items-center bg-background p-6 text-center text-sm text-foreground">',
      `<div
        className={
          dock
            ? 'flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm'
            : 'grid min-h-dvh place-items-center bg-background p-6 text-center text-sm text-foreground'
        }
      >`],
    ["      </main>\n    )", `        {dock && (
          <Button type="button" variant="ghost" size="sm" onClick={exit}>
            {ended ? 'Close' : t('bots.room.leave', 'Leave')}
          </Button>
        )}
      </div>
    )`],
    ["  const { viewer, online, page } = feed", "  const { viewer, online } = feed"],
    ["  const [targets, setTargets] = useState<string[]>(client.retry?.targets ?? [])", `  const [picks, setPicks] = useState<RoomPick[]>(
    () => client.retry?.targets.map((id) => ({ id })) ?? []
  )`],
    [`  const contributor = viewer.role === 'contributor'
  const agents = page.agents
  const unavailable = targets.some((id) => !agents.some((agent) => agent.id === id))`, `  const contributor = viewer.role === 'contributor' && !feed.page.thread?.readOnly
  const { agents, recipients, targets, unavailable } = roomRecipients(feed.page, picks)
  const setTargets = (ids: string[]) =>
    setPicks(
      ids.map(
        (id) =>
          picks.find((pick) => pick.id === id) ?? agents.find((agent) => agent.id === id) ?? { id }
      )
    )`],
    ["    if (text.trim() && !unavailable && (await post(text.trim(), targets))) {\n      follow.current = true",
      "    if (\n      contributor &&\n      !offline &&\n      text.trim() &&\n      !unavailable &&\n      (await post(text.trim(), targets))\n    ) {\n      jump()"],
    ['<main className="flex h-dvh flex-col bg-background text-foreground">', `<section
      className={
        dock
          ? 'flex min-h-0 flex-1 flex-col bg-background text-foreground'
          : 'flex h-dvh flex-col bg-background text-foreground'
      }
    >`],
    ["    </main>\n  )", "    </section>\n  )"],
    ['<h1 className="truncate text-sm font-semibold">{page.title}</h1>',
      `<h1 className="truncate text-sm font-semibold">
              <bdi>{page.title}</bdi>
            </h1>`],
    ['<Button variant="ghost" size="sm" onClick={leave}>', '<Button variant="ghost" size="sm" onClick={exit}>'],
    [`        onScroll={(event) => {
          const el = event.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}`, '        onScroll={onScroll}'],
    ['                follow.current = true\n                setBefore(page.before ?? undefined)',
      '                jump()\n                setBefore(page.before ?? undefined)'],
    ['              size="sm"\n              onClick={() => {',
      '              size="sm"\n              disabled={sending}\n              onClick={() => {'],
    ['                follow.current = true\n                setBefore(undefined)', '                jump()\n                setBefore(undefined)'],
    [`          {page.thread?.working && !before && (
            <p className="text-xs text-muted-foreground" role="status">{page.thread.agent} is working…</p>
          )}`, `          {page.thread?.working &&
            !before &&
            !page.lines.some((line) =>
              line.replies.some((reply) => reply.status === 'pending' && reply.text)
            ) && (
              <p className="text-xs text-muted-foreground" role="status">
                {page.thread.agent} is working…
              </p>
            )}`],
    ['      <footer className="border-t border-border pb-[env(safe-area-inset-bottom)]">', `      {reviewing && !before && (
        <Button type="button" variant="outline" size="xs" className="mx-auto my-1" onClick={jump}>
          Jump to latest
        </Button>
      )}
      <footer className="scrollbar-sleek max-h-[55%] shrink-0 overflow-y-auto border-t border-border pb-[env(safe-area-inset-bottom)]">`],
    ['<div className="mx-auto grid max-w-3xl gap-2 p-4">', '<div className="mx-auto grid max-w-3xl grid-cols-1 gap-2 p-3">'],
    ['              className="grid gap-2"', '              className="grid grid-cols-1 gap-2"'],
    ['<div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">', '<div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-2">'],
    ['<div className="mx-auto max-w-3xl space-y-6 px-4 py-5">', '<div className="mx-auto max-w-3xl space-y-5 px-4 py-4">'],
    ['<span className="ml-auto truncate">', `<span
              className="ml-auto truncate"
              title={new Date(viewer.expiresAt).toLocaleString(locale)}
            >`],
    ['date: new Date(viewer.expiresAt).toLocaleString(locale)', `date: new Date(viewer.expiresAt).toLocaleString(locale, {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit'
                })`],
    [`              {page.thread ? (
                <p className="text-xs text-muted-foreground">Messages go to {page.thread.agent} in this thread.</p>
              ) : <AgentPicker
                agents={agents}
                targets={targets}
                setTargets={setTargets}
                sending={sending}
              />}
              <Textarea
                aria-label={t('bots.room.message', 'Message')}
                aria-keyshortcuts="Control+Enter Meta+Enter"
                className="max-h-36 resize-none"
                value={text}
                placeholder={
                  page.thread ? 'Message this thread…' : targets.length
                    ? t('bots.room.prompt', 'Ask the selected agents…')
                    : t('bots.room.note', 'Post a note without starting an agent…')
                }
                maxLength={ROOM_TEXT_LIMIT}
                disabled={sending}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing &&
                    !event.repeat
                  ) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
              />`, `              {unavailable ? (
                <Button
                  type="button"
                  className="justify-self-start"
                  size="xs"
                  variant="outline"
                  disabled={sending}
                  onClick={() => setPicks([])}
                >
                  {t('bots.room.clearSelection', 'Clear selection')}
                </Button>
              ) : (
                !feed.page.thread && (
                  <AgentPicker
                    agents={agents}
                    targets={targets}
                    setTargets={setTargets}
                    sending={sending}
                  />
                )
              )}
              <RoomPrompt
                text={text}
                onChange={setText}
                agent={feed.page.thread?.agent}
                recipients={recipients}
                sending={sending}
                blocked={offline}
              />`],
    ["            {name}\n          </Button>", '            <bdi title={name}>{name}</bdi>\n          </Button>'],
    [`              {unavailable && (
                <p role="alert" className="text-xs">
                  {t(
                    'bots.room.paused',
                    'An agent is unavailable. Clear your selection and choose again.'
                  )}
                </p>
              )}
`, ""],
    [`              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  {t('bots.room.context', 'Everyone here, including agents, can read your posts.')}
                </p>
                <Button size="sm" disabled={!text.trim() || sending || unavailable} type="submit">
                  <Send />
                  {sending ? t('bots.room.sending', 'Sending…') : t('bots.room.send', 'Send')}
                </Button>
              </div>
`, ""],
  ]);
}
