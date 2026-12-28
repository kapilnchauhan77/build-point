// Use the pinned decoder, identity rules and file checkpoints on a synthetic transcript.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { compileFunction } from "node:vm";

function helpers(stage) {
  const project = resolve(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const require = createRequire(join(deps, "package.json"));
  const inputs = [
    "shared/agent-session/identity/orca-session-address",
    "main/agent-hooks/identity/agent-provider-key",
    "main/agent-hooks/identity/agent-identity-worker-protocol",
    "main/agent-hooks/identity/pane-agent-identities",
    "main/agent-hooks/identity/sleeping-agent-records",
    "main/bots/groups/bot-group-store-path-mask",
    "main/native-chat/transcript-decoding/transcript-line-decoders-codex",
    "main/native-chat/transcript-streaming/transcript-zstd-decompression",
    "main/runtime/orchestration/workers/transcripts/worker-transcript-local-checkpoint",
    "main/runtime/orchestration/workers/transcripts/worker-transcript-capability",
  ];
  const { outputFiles } = require("esbuild").buildSync({
    stdin: {
      resolveDir: join(stage, "src"),
      loader: "ts",
      contents: inputs.map((path) => 'export * from "./' + path + '"').join("\n"),
    },
    alias: { "#shared": join(stage, "src/shared") },
    bundle: true,
    packages: "external",
    platform: "node",
    target: "node22",
    format: "cjs",
    write: false,
  });
  const mod = { exports: {} };
  compileFunction(outputFiles[0].text, ["module", "exports", "require"])(
    mod,
    mod.exports,
    (name) => {
      assert(
        [
          "zod",
          "node:fs/promises",
          "node:path",
          "node:crypto",
          "node:worker_threads",
          "node:zlib",
          "node:stream",
        ].includes(name),
      );
      return require(name);
    },
  );
  return mod.exports;
}

export async function verifyTerminalThread(isolatedModule, stage = resolve(process.argv[2])) {
  const real = helpers(stage);
  const cache = join(
    homedir(),
    process.platform === "darwin" ? "Library/Caches/BuildPoint" : ".cache/build-point",
  );
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const home = await mkdtemp(join(cache, "thread-"));
  try {
    const file = join(home, "synthetic.jsonl");
    const id = "10000000-0000-4000-8000-000000000001";
    const provider = "20000000-0000-4000-8000-000000000002";
    const pane = "synthetic-pane",
      workspace = "synthetic-folder";
    const target = {
      kind: "terminal",
      id,
      agent: "codex",
      provider,
      pane,
      workspace,
      title: "Example",
    };
    const providerSession = { id: provider, key: "session_id", transcriptPath: file };
    const key = real.agentProviderKeyOf({
      agent: target.agent,
      providerSession,
      connectionId: null,
    });
    const row = {
      paneKey: pane,
      worktreeId: workspace,
      agentType: target.agent,
      orcaSessionId: id,
      providerSession,
      connectionId: null,
    };
    const saved = { ...row, agent: target.agent };
    const header = JSON.stringify({ type: "session_meta", payload: { id: provider, cwd: home } });
    const line = (payload) =>
      JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", type: "response_item", payload });
    const text = (role, content) => line({ type: "message", role, content });
    const content =
      [
        header,
        text("user", "Question"),
        text("system", "System details"),
        line({ type: "reasoning", text: "Reasoning" }),
        line({ type: "function_call", name: "command", arguments: "command" }),
        line({ type: "function_call_output", output: "Tool output" }),
        text("assistant", "Answer /test/agent-session-attachments/" + provider + "/image.jpg"),
      ].join("\n") + "\n";
    await writeFile(file, content, { mode: 0o600 });
    let rows = [row],
      linked = [id],
      authority = 1,
      host = "local",
      sleeping = {};
    let afterRead,
      pagePath = file;
    const hooks = {
      isTerminalAgentId: async (candidate) => candidate === id,
      terminalAgentIdsOfProviderSession: async (candidate) =>
        candidate === provider ? linked : [],
      terminalAgentTranscriptSource: async (candidate) =>
        candidate === id ? { key, authority, providerSession } : null,
      getStatusSnapshotForPane: (name) => (name === pane ? rows : []),
      getProviderSessionSourceRowsForSessionId: (value) => (value === provider ? rows : []),
    };
    const runtime = {
      parts: {
        sessions: {
          readLocalSleepingAgentSessions: () => sleeping,
          layoutStreamHostIdOf: () => host,
        },
      },
    };
    async function readWorkerTranscript(args) {
      assert.equal(args.sessionId, provider);
      assert.equal(args.transcriptPath, file);
      const { fingerprint, size } = await real.readLocalTranscriptSourceIdentity(file);
      const lines = (await readFile(file, "utf8")).trimEnd().split("\n");
      const messages = lines
        .map((s, i) => real.decodeCodexTranscriptLine(s, String(i)))
        .filter(Boolean);
      for (const extra of [
        { role: "user", source: "scrape" },
        { role: "assistant", source: "hook" },
        { role: "user", source: "transcript", command: { name: "clear" } },
      ])
        messages.push({ ...extra, blocks: [{ type: "text", text: "Private" }] });
      messages.push({
        role: "assistant",
        source: "transcript",
        blocks: [{ type: "text", text: "Internal", presentation: "command-output" }],
      });
      afterRead?.();
      return {
        ok: true,
        sourceFingerprint: fingerprint,
        filePath: pagePath,
        nextOffset: size,
        messages,
        turn: { state: "working" },
        limited: true,
      };
    }
    const { openTerminalThread } = isolatedModule(
      "runtime/rpc/server/build-point/terminal-thread.ts",
      process.platform,
      {},
      {
        "node:crypto": { createHash },
        "node:path": { isAbsolute },
        "#shared/agent-session/identity/orca-session-address": real,
        "#shared/execution-host/execution-host": { LOCAL_EXECUTION_HOST_ID: "local" },
        "../../../../agent-hooks/identity/agent-identity-worker-protocol": real,
        "../../../../agent-hooks/identity/agent-provider-key": real,
        "../../../../agent-hooks/identity/pane-agent-identities": real,
        "../../../../agent-hooks/identity/sleeping-agent-records": real,
        "../../../../agent-hooks/server/agent-hook-server": { agentHookServer: hooks },
        "../../../../bots/groups/bot-group-store-path-mask": real,
        "../../../../native-chat/transcript-discovery/host-readable-transcript-path": {
          needsWslHostResolution: () => false,
        },
        "../../../../native-chat/transcript-streaming/transcript-zstd-decompression": real,
        "../../../orchestration/workers/transcripts/worker-transcript-local-checkpoint": real,
        "../../../orchestration/workers/transcripts/worker-transcript-read": {
          ...real,
          readWorkerTranscript,
        },
      },
    );
    const open = (fields = {}) => openTerminalThread(runtime, { ...target, ...fields });
    const thread = await open();
    assert.deepEqual(Object.keys(thread).sort(), ["agent", "fence", "read"]);
    assert.equal(thread.post, undefined);
    assert.match(thread.fence, /^[0-9a-f]{64}$/);
    const at = Date.parse("2026-01-01T00:00:00Z");
    assert.deepEqual(await thread.read(), {
      entries: [
        { role: "user", text: "Question", at },
        { role: "assistant", text: "Answer [attachment]", at },
      ],
      working: true,
      limited: true,
    });
    await appendFile(file, text("assistant", "Update") + "\n");
    assert.equal((await thread.read()).entries.at(-1).text, "Update");
    authority++;
    await assert.rejects(thread.read);
    const reboot = await open({ id: "orca_session_id:" + id });
    assert.equal(reboot.fence, thread.fence);
    assert.equal((await open({ id: provider })).fence, thread.fence);
    for (const changed of [
      { kind: "chat" },
      { id: pane },
      { id: "term_1234567" },
      { agent: "claude" },
      { provider: "another" },
      { workspace: "another" },
      { pane: "another" },
    ])
      await assert.rejects(() => open(changed));
    linked = [id, "other"];
    await assert.rejects(() => open({ id: provider }));
    linked = [id];
    host = "ssh:another";
    await assert.rejects(reboot.read);
    host = "local";
    rows = [];
    await assert.rejects(() => open({ id: provider }));
    sleeping = { [pane]: saved };
    assert.equal((await open({ id: provider })).fence, thread.fence);
    rows = [row];
    afterRead = () => {
      rows = [{ ...row, orcaSessionId: "successor" }];
    };
    await assert.rejects(reboot.read);
    afterRead = undefined;
    await assert.rejects(() => open());
    rows = [row];
    pagePath = join(home, "unrelated.jsonl");
    await assert.rejects(reboot.read);
    pagePath = file;
    await writeFile(file, content.replace("session_meta", "replacement"));
    await assert.rejects(reboot.read);
    assert.notEqual((await open()).fence, thread.fence);
    await rename(file, file + ".old");
    await writeFile(file, content);
    await assert.rejects(reboot.read);
    assert.notEqual((await open()).fence, thread.fence);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
