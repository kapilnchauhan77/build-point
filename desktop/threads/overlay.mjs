import { readFileSync } from "node:fs";
import { prepareThreadUI } from "./ui.mjs";

const server = "src/main/runtime/rpc/server/";
const guest = "src/renderer/src/web/room/";

export function prepareThreadSharing({ edit, write }) {
  const copy = (name, root) =>
    write(root + name, readFileSync(new URL(`./${  name}`, import.meta.url), "utf8"));
  copy("thread.ts", "src/shared/build-point/");
  for (const name of [
    "thread-rooms.ts", "thread-store.ts", "native-thread.ts", "terminal-thread.ts",
    "guest-decoder.ts", "guest-text.ts",
  ]) {
    copy(name, `${server  }build-point/`);
  }

  // Select the guest decoder before looking up the cached first page. Owner
  // reads keep their normal decoder even when both readers open the same file.
  edit("src/main/runtime/orchestration/workers/transcripts/worker-transcript-read.ts", [
    ["}): Promise<WorkerTranscriptReadResult> {\n  const transcriptAgent",
      "}, projectDecoder?: (decode: NativeChatLineDecoder) => NativeChatLineDecoder): Promise<WorkerTranscriptReadResult> {\n  const transcriptAgent"],
    ["  const decode =\n    transcriptAgent", "  const sourceDecoder =\n    transcriptAgent"],
    ["  if (!decode) {", "  if (!sourceDecoder) {"],
    ["  let filePath: string | null", "  const decode = projectDecoder ? projectDecoder(sourceDecoder) : sourceDecoder\n  let filePath: string | null"],
  ]);

  // The trusted, registered desktop frame selects the target. A shared window
  // has no preload and can only present a grant for the exact thread selected.
  edit("src/preload/index.ts", [
    ["    contextBridge.exposeInMainWorld('api', api)", `    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('buildPointRooms', {
      links: (target: unknown, action: unknown) =>
        ipcRenderer.invoke('build-point:thread-links', target, action)
    })`],
  ]);
  edit("src/main/index.ts", [
    ["ipcMain.handle('ui:consumePendingOpenMobilePairing', (e) =>", `ipcMain.handle('build-point:thread-links', async (event, target, action) => {
  const { isFullTrustRendererSender } = await import('./ipc/renderer-requests/main-renderer-sender-trust')
  if (!isFullTrustRendererSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Only the desktop can manage thread links.')
  }
  const { threadRoomsFor } = await import('./runtime/rpc/server/build-point/thread-rooms')
  const service = state.core.runtime && threadRoomsFor(state.core.runtime)
  if (!service) throw new Error('Open the local desktop to share this thread.')
  return service.links(target, action)
})

ipcMain.handle('ui:consumePendingOpenMobilePairing', (e) =>`],
  ]);

  edit(`${server  }runtime-rpc.ts`, [
    ["import { startRoomHost }", `import { registerThreadRooms } from './build-point/thread-rooms'
import { startRoomHost }`],
    ["  private stopRoomHost?: () => void", `  private stopRoomHost?: () => void
  private readonly stopThreadRooms?: () => void`],
    ["    this.parts = createRuntimeRpcParts(options)", `    this.parts = createRuntimeRpcParts(options)
    if (options.keepLocalRpcOnPortConflict) {
      this.stopThreadRooms = registerThreadRooms(runtime, userDataPath, () => this.roomWebOrigin(),
        async (target) => {
          if (target.kind === 'terminal') {
            const { openTerminalThread } = await import('./build-point/terminal-thread')
            return openTerminalThread(runtime, target)
          }
          const { openNativeThread, newThreadOperation } = await import('./build-point/native-thread')
          return { ...await openNativeThread(runtime, target.id, target.workspace), newThreadOperation }
        })
    }`],
    ["    this.stopRoomHost?.()", "    this.stopThreadRooms?.()\n    this.stopRoomHost?.()"],
  ]);
  edit(`${server  }room-web-requests.ts`, [
    ["import { discoverStoredBotGroups }", `import { threadRoomsFor, ThreadRequestError } from './build-point/thread-rooms'
import { discoverStoredBotGroups }`],
    ["      const groups =\n        runtime.parts.bots.records.enabled() && (await discoverStoredBotGroups(runtime))", `      const service = threadRoomsFor(runtime)
      if (service?.has(linkId)) {
        try {
          const result = await service.visit(linkId, secret, origin, input, {
            signal: closed.signal, accepting, track: (work) => admission.trackRequest(work)
          })
          if (accepting()) {
            response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
          } else if (!response.destroyed) {
            refuse(response, 503)
          }
        } catch (error) {
          if (response.destroyed) return
          if (!(error instanceof ThreadRequestError) || admission.isFenced) {
            refuse(response, 503)
            return
          }
          if (error.status === 429) {
            response.setHeader('Retry-After', '1')
            response.setHeader('X-Orca-Retry-Ms', String(error.retryMs))
          }
          refuse(response, error.status)
        }
        return
      }
      const groups =
        runtime.parts.bots.records.enabled() && (await discoverStoredBotGroups(runtime))`],
  ]);

  edit("src/shared/bots/groups/bot-group-sharing.ts", [
    ["export type RoomPage = {", `export type RoomPage = {
  thread?: { agent: string; readOnly: boolean; limited: boolean; working: boolean }`],
  ]);
  edit(`${guest  }room-client.ts`, [
    ["AbortSignal.timeout(15_000)",
      "AbortSignal.timeout(globalThis.navigator?.userAgent?.includes('BuildPointRoom/1') ? 55_000 : 15_000)"],
  ]);
  edit(`${guest  }RoomGuest.tsx`, [
    [`            <time
              className="text-xs text-muted-foreground"
              dateTime={at.toISOString()}
              title={at.toLocaleString(locale)}
            >
              {at.toLocaleString(locale, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit'
              })}
            </time>`, `            {line.at > 0 && Number.isFinite(at.getTime()) && (
              <time
                className="text-xs text-muted-foreground"
                dateTime={at.toISOString()}
                title={at.toLocaleString(locale)}
              >
                {at.toLocaleString(locale, {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit'
                })}
              </time>
            )}`],
    ["          {page.lines.length === 0 && (", `          {page.thread?.limited && !page.before && (
            <p className="text-xs text-muted-foreground">Showing recent messages only.</p>
          )}
          {page.lines.length === 0 && (`],
    ["            <Post key={line.sequence} line={line} />\n          ))}", `            <Post key={line.sequence} line={line} />
          ))}
          {page.thread?.working && !before && (
            <p className="text-xs text-muted-foreground" role="status">{page.thread.agent} is working…</p>
          )}`],
    ["              <AgentPicker\n                agents={agents}", `              {page.thread ? (
                <p className="text-xs text-muted-foreground">Messages go to {page.thread.agent} in this thread.</p>
              ) : <AgentPicker
                agents={agents}`],
    ["                sending={sending}\n              />", "                sending={sending}\n              />}"],
    ["                  targets.length\n                    ? t('bots.room.prompt',", "                  page.thread ? 'Message this thread…' : targets.length\n                    ? t('bots.room.prompt',"],
    [`              {t(
                'bots.room.readOnly',
                'Read-only access. Ask the host for a contributor link to post.'
              )}`, `              {page.thread?.readOnly
                ? 'This terminal transcript is view-only.'
                : t(
                    'bots.room.readOnly',
                    'Read-only access. Ask the host for a contributor link to post.'
                  )}`],
  ]);
  prepareThreadUI({ edit, write });
}
