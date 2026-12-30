// Give the local thread adapter read-only access to an already attached journal's
// live text. A guest never becomes a full session subscriber or acquires a child.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function applyStreamOverlay(dest) {
  const wire = join(dest, "src/main/native-chat/agent-session-wire");
  function patch(file, replacements) {
    const path = join(wire, file);
    let source = readFileSync(path, "utf8");
    for (const [before, after] of replacements) {
      if (source.split(before).length !== 2) throw new Error("Review live text integration in " + file);
      source = source.replace(before, () => after);
    }
    writeFileSync(path, source);
  }

  patch("journal-ingress/structured-agent-session-event-sink.ts", [
    ["  hasLiveText(): boolean", `  threadLiveText?(journal: SqlAgentSessionJournal): {
    observe(wake: () => void): () => void
    read(ids: ReadonlySet<string>): readonly AgentJournalRenderItem[]
  } | undefined
  hasLiveText(): boolean`],
    ["  const appendItem = createStructuredAgentSessionItemAppend(queue)", `  const liveObservers = new Set<() => void>()
  const appendItem = createStructuredAgentSessionItemAppend(queue)`],
    ["      publishLiveText: queue.publishLiveText,", `      publishLiveText: () => {
        const admission = queue.publishLiveText()
        // An append-only reader can be present even when no local renderer is subscribed.
        for (const wake of liveObservers) {
          try {
            wake()
          } catch {
            liveObservers.delete(wake)
          }
        }
        return admission
      },`],
    ["    liveText: queue.liveText,", `    liveText: queue.liveText,
    threadLiveText: (journal) => {
      if (queue.journalHistory() !== journal) return undefined
      return {
        observe: (wake) => {
          liveObservers.add(wake)
          return () => { liveObservers.delete(wake) }
        },
        read: (ids) => queue.journalHistory() === journal
          ? queue.liveText({ appends: true, shown: true, takes: (id) => ids.has(id) })
          : []
      }
    },`],
    ["      queue.flushLiveText()", `      liveObservers.clear()
      queue.flushLiveText()`],
  ]);

  patch("host/structured-agent-session-conversation-reads.ts", [
    ["    currentWorkAtRest: async (sessionId: string) => {", `    threadLiveText: (sessionId: string, journal: StructuredAgentSessionHostSession['journal']) => {
      const { sessions, runtimeState } = context()
      if (sessions.get(sessionId)?.journal !== journal) return undefined
      return runtimeState.currentEventSink(sessionId)?.threadLiveText?.(journal)
    },
    currentWorkAtRest: async (sessionId: string) => {`],
  ]);
}
