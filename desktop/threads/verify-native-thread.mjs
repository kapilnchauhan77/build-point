// Exercise the staged adapter, provider streams, journal helpers and send envelope.
// No profiles, agents, terminal launchers or network are opened.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { compileFunction } from "node:vm";
import * as util from "node:util";

const location = "runtime/rpc/server/build-point";
const shared = "../../../../../shared/";
const registry = "../../../../native-chat/agent-session-wire/host/structured-agent-session-registry";
const links = "../../../../external-conversations/external-conversation-links";
const terminalPreamble = "../workers/launch/worker-dispatch-preamble";

function helpers(stage) {
  const project = join(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const esbuild = createRequire(join(deps, "package.json"))("esbuild");
  const modules = [
    shared + "agent-session/agent-session-history-limits",
    shared + "agent-session/conversation-context/agent-session-context-clear",
    shared + "agent-session/journal/agent-session-journal-item-key",
    shared + "agent-session/journal/agent-session-journal-producer",
    shared + "agent-session/lifecycle/records/agent-session-turn-record",
    shared + "agent-session/requests/agent-session-queued-submission",
    shared + "agent-session/view/messages/antigravity-invented-user-turn",
    shared + "agent-session/view/structured-agent-session-item-blocks",
    shared + "execution-host/execution-host",
    "./guest-text",
    "../../../../bots/groups/bot-group-store-path-mask",
    "../../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id",
    "../../../orchestration/turn-delivery/send-agent-turn",
  ];
  const code = esbuild.buildSync({
    nodePaths: [join(deps, "node_modules")],
    absWorkingDir: stage,
    alias: { "#shared": join(stage, "src/shared") },
    external: [terminalPreamble],
    stdin: {
      resolveDir: join(stage, "src/main", location),
      loader: "ts",
      contents: [
        ...modules.map((path, i) => "export * as m" + i + " from " + JSON.stringify(path)),
        "export {createDeferredStructuredAgentSessionEventSink} from '../../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'",
        "export {createClaudeStreamedBlockRegistry} from '../../../../claude/structured/journal/claude-streamed-block-identity'",
        "export {createClaudeStreamedTextCheckpoints} from '../../../../claude/structured/journal/claude-streamed-text-checkpoints'",
        "export {claudeStreamingMessageBody} from '../../../../claude/structured/journal/claude-structured-item-translation'",
        "export {createCodexStructuredItemStreams} from '../../../../codex/structured/items/codex-structured-item-streams'",
      ].join("\n"),
    },
    bundle: true, platform: "node", target: "node22", format: "cjs", write: false,
  }).outputFiles[0].text;
  const mod = { exports: {} };
  compileFunction(code, ["module", "exports", "require"])(mod, mod.exports, name => {
    if (name === "node:util") return util;
    if (name === terminalPreamble) return { dispatchPreambleSendOptions: () => assert.fail("Unexpected terminal send") };
    assert.equal(name, "node:crypto");
    return crypto;
  });
  return {
    helpers: Object.fromEntries(modules.map((path, i) => [path, mod.exports["m" + i]])),
    providers: mod.exports,
  };
}

// Use the real provider coalescers and live sink, with no desktop subscriber.
// Only a checkpoint can replace the durable row in this synthetic journal.
function providerStream(loaded, agent, epoch, turnScope) {
  const api = loaded.providers;
  const key = loaded.helpers[shared + "agent-session/journal/agent-session-journal-item-key"];
  const deferred = api.createDeferredStructuredAgentSessionEventSink({ sessionId: "chat", logger: console });
  const journal = { cursor: () => ({ epoch }) };
  deferred.bind({ journal, liveTextReaders: () => null });
  assert.equal(deferred.threadLiveText({ ...journal }), undefined);
  const source = deferred.threadLiveText(journal);
  let saved;
  const sink = {
    bindLiveText: deferred.sink.bindLiveText,
    publishLiveText: deferred.sink.publishLiveText,
    publish: () => {},
    appendItem(identity, body, _options, committed) {
      saved = { itemId: key.agentJournalItemKey(identity), sequence: 91, observedAt: 92,
        revision: (saved?.revision ?? 0) + 1, turnScope, body };
      committed?.(saved, epoch);
    },
  };
  const windows = new Set();
  const opts = {
    sink, coalesceMs: 1, now: () => 10,
    schedule(run, delay) {
      if (delay === 1) windows.add(run);
      return () => windows.delete(run);
    },
  };
  const blocks = api.createClaudeStreamedBlockRegistry();
  const stream = agent === "claude"
    ? api.createClaudeStreamedTextCheckpoints({
      ...opts, liveBody: api.claudeStreamingMessageBody,
      persist: (identity, text, options, _end, committed) =>
        sink.appendItem(identity, api.claudeStreamingMessageBody(text), options, committed),
    })
    : api.createCodexStructuredItemStreams({
      ...opts, turnIdFor: () => "turn", attributionFor: () => ({ turnScope }),
      identityFor: () => ({ provider: "codex", threadId: "thread", turnId: "turn", ordinal: 1 }),
    });
  return {
    saved: () => saved,
    source,
    rebind: () => deferred.bind({ journal: { ...journal }, liveTextReaders: () => null }),
    append(text) {
      if (agent === "claude") {
        const part = blocks.observe({
          type: "stream_event", session_id: "session", uuid: "block",
          event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
        }, 92);
        stream.append(part.identity, part.text, part.parentToolUseId);
      } else {
        stream.handle("thread", "item/agentMessage/delta", { itemId: "reply", delta: text }, 92);
      }
      const scheduled = Array.from(windows);
      windows.clear();
      for (const run of scheduled) run();
    },
    close() { stream.dispose(); deferred.close(); },
  };
}

export async function verifyNativeThread(isolatedModule, stage) {
  const id = "chat-12345678", workspace = "project";
  const initial = {
    sessionId: id, provider: "codex", createdAt: 10, lease: { runtimeFence: 2 },
    location: { workspaceId: workspace, workspaceKind: "git-worktree", executionHostId: "local", wslDistro: null },
  };
  const pages = [];
  const sent = [];
  let record, deleted, linked, epoch, floor, observer, installed, beforeAdmission, afterRead, source;
  const store = {
    getRecord: key => key === id ? record : null,
    requireWritableRecord: key => { assert.equal(key, id); return record; },
    deletedChats: { hasSession: () => deleted },
    isSessionUnreadable: () => false,
  };
  const host = {
    deps: { store },
    reads: { threadLiveText: () => source },
    conversation: async key => {
      assert.equal(key, id);
      return { journal: { cursor: () => ({ epoch }), reads: { contextFloor: async () => floor } } };
    },
    observeConversationPublications(key, sink) {
      assert.equal(key, id);
      observer = sink;
      sink.next({ kind: "reset" });
      return () => { observer = null; };
    },
    async history(request, scope) {
      assert.equal(request.sessionId, id);
      assert.equal(scope, "own-agent");
      const page = pages.shift();
      assert.equal(request.direction, page.direction);
      if (page.direction === "before") assert.deepEqual(request.cursor, { epoch, sequence: 7 });
      afterRead?.();
      return { ok: true, page: { sessionId: id, epoch, submissions: [], ...page } };
    },
    async send(caller, request) {
      request.beforeRun();
      beforeAdmission?.();
      request.admitting();
      sent.push({ caller, request });
      return { ok: true, value: { clientMessageId: request.envelope.clientOperationId, queued: {} } };
    },
  };
  const runtime = {
    parts: {
      chatHost: { ensureStructuredAgentSessionHost: async () => {} },
      bots: { getExternalConversationSeam: () => null },
      host: { requireStore: () => ({}) },
    },
  };
  const loaded = helpers(stage);
  const { openNativeThread, newThreadOperation } = isolatedModule(location + "/native-thread.ts", "linux", {}, {
    ...loaded.helpers,
    "node:crypto": crypto,
    [registry]: { getStructuredAgentSessionHost: () => installed },
    [links]: { findLinkForSession: () => linked },
  });
  const reset = () => {
    record = structuredClone(initial);
    installed = host;
    epoch = "first";
    deleted = linked = false;
    floor = beforeAdmission = afterRead = source = null;
  };
  reset();
  const open = () => openNativeThread(runtime, id, workspace);
  const thread = await open();
  assert.equal(thread.agent, "codex");
  await assert.rejects(openNativeThread(runtime, id, "other-project"));
  await assert.rejects(openNativeThread(runtime, "missing", workspace));
  await assert.rejects(openNativeThread(runtime, "bot-group-member-hidden", workspace));
  let wakes = 0;
  const stop = thread.watch(() => wakes++);
  assert.equal(wakes, 0);
  observer.next({ kind: "commit" });
  assert.equal(wakes, 1);
  stop();
  assert.equal(observer, null);

  const op = newThreadOperation();
  assert.match(op, /^\d{13}-[0-9a-f]{32}$/);
  const attachment = "/Users/Example User/agent-session-attachments/12345678-1234-4234-a456-123456789012/private";
  const row = (sequence, role, text, fields = {}) => ({
    sequence, observedAt: 100 + sequence, itemId: "row-" + sequence,
    body: { kind: "message", role, blocks: [{ type: "text", text }] }, ...fields,
  });
  pages.push({
    direction: "tail", working: true, hasOlder: true, window: { nextCursor: { epoch, sequence: 7 } },
    submissions: [
      { clientMessageId: "handed-over", queuedMessageId: op },
      { clientMessageId: "refused", queuedMessageId: "draft", dispatchState: "rejected" },
    ],
    items: [
      row(7, "user", "Guest", { itemId: "orca:handed-over", sequenceIndex: 1 }),
      row(8, "user", "draft", { itemId: "orca:refused" }),
      row(9, "assistant", "private", { agentId: "subagent" }),
      row(10, "tool", "private"), row(11, "reasoning", "private"), row(12, "system", "private"),
      { body: { kind: "tool-call", input: "private" } },
      { body: { kind: "question", answer: "private" } },
      { body: { kind: "message", role: "user", origin: "connector", blocks: [{ type: "text", text: "private" }] } },
      { sequence: 13, observedAt: 113, itemId: "answer", body: { kind: "message", role: "assistant", blocks: [
        { type: "text", text: "Reply " + attachment }, { type: "tool-result", output: "private" },
        { type: "text", text: "private", providerFrame: {} }, { type: "image-ref", path: "private" },
      ] } },
    ],
  }, { direction: "before", items: [row(3, "user", "before clear"), row(4, "user", "Owner")] });
  floor = { epoch, sequence: 3 };
  assert.deepEqual(await thread.read(), {
    entries: [
      { role: "user", text: "Owner", at: 104, sequence: 4, sequenceIndex: 0 },
      { role: "user", text: "Guest", at: 107, sequence: 7, sequenceIndex: 1, operationId: op },
      { role: "assistant", text: "Reply [attachment]", at: 113, sequence: 13, sequenceIndex: 0 },
    ],
    working: true, limited: false,
  });
  const live = { kind: "turn", turnItemId: "orca:running" };
  const snapshot = async (reader, items, state = "running", outcome) => {
    pages.push({
      direction: "tail", items,
      latestTurn: { itemId: live.turnItemId, turn: { state, outcome, turnId: "turn" } },
    });
    return (await reader.read()).entries.map(e => [e.text, e.status]);
  };
  for (const agent of ["claude", "codex"]) {
    reset();
    record.provider = agent;
    const stream = providerStream(loaded, agent, epoch, live);
    source = stream.source;
    const reader = await open();
    let signalled = false;
    const release = reader.watch(() => { signalled = true; });
    try {
      stream.append("Hel");
      const first = stream.saved();
      assert.deepEqual(await snapshot(reader, [first]), [["Hel", "pending"]]);
      stream.append("lo");
      assert(signalled, agent + " did not publish its unsaved text");
      assert.deepEqual(source.read(new Set(["sibling"])), []);
      assert.deepEqual(await snapshot(reader, [stream.saved()]), [["Hello", "pending"]]);
      release();
      signalled = false;
      stream.append(" there");
      assert(!signalled);
      assert.equal(stream.saved().body.blocks[0].text, "Hel");
      assert.deepEqual(await snapshot(await open(), [first]), [["Hello there", "pending"]]);
      const final = row(91, "assistant", "Hello there!", { itemId: first.itemId, turnScope: live, revision: 2 });
      assert.deepEqual(await snapshot(reader, [final], "completed", "success"), [["Hello there!", "completed"]]);
      assert.deepEqual(await snapshot(reader, [first], "completed", "cancellation"), [["Hel", "stopped"]]);
      assert.deepEqual(await snapshot(reader, [first], "completed", "failure"), [["Hel", "failed"]]);
      assert.deepEqual(await snapshot(reader, [first], "interrupted"), [["Hel", "interrupted"]]);
      assert.deepEqual(await snapshot(reader, [first], "unverifiable"), [["Hel", "interrupted"]]);
      stream.rebind();
      assert.deepEqual(source.read(new Set([first.itemId])), []);
    } finally {
      release();
      stream.close();
    }
  }
  reset();
  const saved = row(30, "assistant", "Answer", { revision: 1, turnScope: live });
  const growth = row(30, "assistant", "Answer private", { revision: 1, turnScope: live });
  for (const changed of [
    { revision: 2 }, { sequence: 29 }, { sequenceIndex: 1 }, { agentId: "child" },
    { itemId: "other" }, { turnScope: { kind: "turn", turnItemId: "other" } },
    { body: { ...growth.body, role: "reasoning" } },
    { body: { ...growth.body, origin: "connector" } },
    { body: { ...growth.body, blocks: [{ type: "text", text: "Answer private", providerFrame: {} }] } },
    { body: { ...growth.body, blocks: [{ type: "text", text: "unrelated" }] } },
    { body: { kind: "tool-call", input: "private" } },
  ]) {
    source = { read: () => [{ ...growth, ...changed }] };
    assert.deepEqual(await snapshot(thread, [saved]), [["Answer", "pending"]]);
  }
  source = { read: () => [growth] };
  assert.deepEqual(await snapshot(thread, [{ ...saved, agentId: "child" }]), []);
  assert.deepEqual(await snapshot(thread, [{ ...saved, body: { ...saved.body, role: "reasoning" } }]), []);
  const prefix = text => row(30, "assistant", text, { revision: 1, turnScope: live });
  for (const partial of ["[Image: source: /private", "<heartbeat><automation_id>private", "<SYSTEM_MESSAGE>private"]) {
    source = { read: () => [prefix(partial)] };
    assert.deepEqual(await snapshot(thread, [prefix(partial.slice(0, 2))]), []);
  }
  source = { read: () => [prefix("Answer " + attachment.slice(0, -15))] };
  assert.deepEqual(await snapshot(thread, [saved]), [["Answer", "pending"]]);
  source = { read: () => [prefix("Answer " + attachment)] };
  assert.deepEqual(await snapshot(thread, [saved]), [["Answer [attachment]", "pending"]]);
  reset();
  assert.deepEqual(await snapshot(await open(), [prefix("Answer " + attachment.slice(0, -15))],
    "unverifiable"), [["Answer", "interrupted"]]);
  assert.deepEqual(await snapshot(thread, [prefix("Answer C:\\Users\\Private")],
    "completed", "cancellation"), [["Answer", "stopped"]]);
  assert.deepEqual(await snapshot(thread, [prefix("<p>Public HTML</p>")]), [["<p>Public HTML</p>", "pending"]]);
  // After restart a later turn can be working while the previous interrupted turn is off the tail.
  const prior = { kind: "turn", turnItemId: "orca:prior" };
  const priorReply = row(8, "assistant", "Incomplete", { turnScope: prior });
  pages.push({
    direction: "tail", latestTurn: { itemId: live.turnItemId, turn: { state: "running" } },
    items: [priorReply, saved], hasOlder: true, window: { nextCursor: { epoch, sequence: 7 } },
  }, {
    direction: "before", items: [
      { itemId: prior.turnItemId, sequence: 5, body: { kind: "turn", state: "interrupted", turnId: "prior" } },
    ],
  });
  assert.deepEqual((await (await open()).read()).entries.map(e => [e.text, e.status]),
    [["Incomplete", "interrupted"], ["Answer", "pending"]]);
  const imported = { kind: "thread" };
  const historical = (itemId, turnScope) => row(13, "assistant", "Private", { itemId, turnScope });
  pages.push({
    direction: "tail",
    items: [
      historical("claude:original:old", imported),
      historical("legacy:pi:history:1", imported),
      historical("legacy:omp:history:2", undefined),
      historical("legacy:codex:history:3", imported),
      { ...historical("claude:original:mixed", imported),
        body: { kind: "message", role: "assistant", blocks: [
          { type: "text", text: "Private" }, { type: "text", text: "Flattened reply" },
        ] } },
      row(14, "user", "[Image: source: /local/Private File.png]"),
      { ...row(15, "user", "Prompt"), body: { kind: "message", role: "user", blocks: [
        { type: "text", text: "[Image: source: /local/Private File.png]" },
        { type: "text", text: "Prompt" },
        { type: "text", text: " [Image: source: /local/Second.png] " },
      ] } },
      row(16, "assistant", "Claude reply", { itemId: "claude:original:new", turnScope: live }),
      row(17, "assistant", "Pi reply", { itemId: "legacy:pi:history:4", turnScope: live }),
    ],
  });
  const history = await thread.read();
  assert.equal(history.limited, true);
  assert.deepEqual(history.entries.map(e => e.text), ["Prompt", "Claude reply", "Pi reply"]);
  const automation = "<heartbeat><automation_id>test</automation_id><decision>DONT_NOTIFY</decision>";
  pages.push({
    direction: "tail",
    items: [
      row(18, "assistant", automation + "<message>Private</message></heartbeat>", {
        itemId: "codex:thread:turn:1", turnScope: live,
      }),
      row(19, "user", "<orca_context>Private</orca_context>\n\nVisible question", {
        itemId: "legacy:antigravity:session:step%3A42",
      }),
      row(20, "assistant", "Normal reply", { itemId: "codex:thread:turn:2" }),
      row(21, "user", "<cross-session-message>Private</cross-session-message>"),
      row(22, "assistant", "<USER_REQUEST>Private", {
        itemId: "legacy:antigravity:session:item%3Am%3Amsg-1%3As10",
      }),
    ],
  });
  assert.deepEqual((await thread.read()).entries.map(e => e.text), ["Visible question", "Normal reply"]);
  pages.push({ direction: "tail", items: Array.from({ length: 200 }, (_, i) => row(i, "user", String(i))) });
  const bounded = await thread.read();
  assert(bounded.limited && bounded.entries.length >= 100 && bounded.entries.length < 200);
  assert.equal(bounded.entries.at(-1).text, "199");
  reset();

  const post = (check = () => {}, text = "Guest") => thread.post(text, op, "grant", check);
  record.lease.runtimeFence++;
  assert.equal((await open()).fence, thread.fence);
  await post();
  const { caller, request } = sent[0];
  assert.equal(caller.callerKey, "build-point:grant");
  assert.equal(request.envelope.expectedRuntimeFence, 3);
  assert.equal(request.envelope.sessionId, id);
  assert.equal(request.envelope.clientOperationId, op);
  assert.equal(request.expectedEpoch, epoch);
  assert.equal(request.delivery, "queue-if-active");
  assert.equal(request.personsMessage, true);
  assert.deepEqual(request.body, { kind: "message", role: "user", blocks: [{ type: "text", text: "Guest" }] });
  await assert.rejects(post(undefined, attachment));
  await assert.rejects(post(undefined, "/clear"));
  let revoked = false;
  beforeAdmission = () => { revoked = true; };
  await assert.rejects(post(() => assert(!revoked)));
  reset();

  const clear = () => { record.providerContextBoundary = { operationId: "fresh-context" }; };
  pages.push({ direction: "tail", items: [row(10, "user", "private")] });
  afterRead = clear;
  await assert.rejects(thread.read());
  assert.notEqual((await open()).fence, thread.fence);
  reset();
  for (const invalidate of [
    clear,
    () => { record.provider = "claude"; },
    () => { record.providerSwitchedAtFence = 4; },
    () => { record.createdAt++; },
    () => { record.location.workspaceId = "other"; },
    () => { record.location.executionHostId = "ssh:other"; },
    () => { record.location.wslDistro = "guest"; },
    () => { record.conversationCommand = { command: "clear", phase: "committed", replacementSessionId: "other" }; },
    () => { deleted = true; },
    () => { record = null; },
    () => { linked = true; },
    () => { epoch = "second"; },
    () => { installed = null; },
  ]) {
    beforeAdmission = invalidate;
    await assert.rejects(post());
    await assert.rejects(thread.read());
    assert.throws(() => thread.watch(() => {}));
    reset();
  }
  assert.equal(sent.length, 1);
  console.log("Claude and Codex live replies, turn outcomes, thread privacy and admission guards passed");
}
