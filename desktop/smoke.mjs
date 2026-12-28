// Run the actual staged SQLite store on synthetic rows across a close and reopen.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { compileFunction } from "node:vm";

if (process.argv.length !== 3) throw new Error("Usage: node desktop/smoke.mjs STAGED_DIRECTORY");
const stage = realpathSync(process.argv[2]);
const require = createRequire(join(stage, "package.json"));
const app = require("./package.json");
assert.equal(app.name, "build-point", "Expected a staged Build Point checkout");
assert.equal(app.productName, "Build Point");
assert.equal(app.private, true);
for (const key of ["start", "dev:fresh", "dev:seed-profile", "dev-stable-name"]) {
  assert(!Object.hasOwn(app.scripts, key), "Unexpected entry point " + key);
}
const dev = join(stage, "config/scripts/development");
const { prepareLaunch } = await import(pathToFileURL(join(dev, "launch/build-point-policy.mjs")));
const { resolveDevProfile } = await import(pathToFileURL(join(dev, "instance-isolation/dev-instance-isolation.mjs")));
const env = {
  XDG_CONFIG_HOME: "synthetic-root", ORCA_DEV_USER_DATA_PATH: "other-profile",
  ORCA_USER_DATA_PATH: "other-profile", ORCA_DEV_SEED_PROFILE: "1", ORCA_CLI_COMMAND: "other-cli",
  ORCA_BACKGROUND_LAUNCH: "1", BUILD_POINT_BLOOD: "1", BUILD_POINT_REUSE: "1",
};
assert.throws(() => prepareLaunch({}, ["--seed-profile"]), /no profile/);
prepareLaunch(env, []);
assert.deepEqual(env, {
  XDG_CONFIG_HOME: "synthetic-root", ORCA_BACKGROUND_LAUNCH: "1", ORCA_DEV_DOCK_TITLE: "Build Point",
  ORCA_DEV_INSTANCE_LABEL: "Build Point", BUILD_POINT_BLOOD: "1", BUILD_POINT_REUSE: "1",
});
assert.equal(resolveDevProfile({ repoRoot: stage, env, platform: "linux" }).userDataPath,
  join("synthetic-root", "build-point-dev"));

const project = join(import.meta.dirname, "..");
const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
const esbuild = createRequire(join(deps, "package.json"))("esbuild");
const dbPath = "./src/main/runtime/orchestration/db/bot-groups/";
const code = esbuild.buildSync({
  nodePaths: [join(deps, "node_modules")],
  absWorkingDir: stage,
  stdin: {
    resolveDir: stage,
    loader: "ts",
    contents: [
      `export { BotGroupDb } from "${dbPath}bot-group-store-db"`,
      `export { decodeBotGroupMessageRow } from "${dbPath}bot-group-messages-db"`,
    ].join("\n"),
  },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  write: false,
}).outputFiles[0].text;

// Observe real Wasm calls. Equal results alone would also pass if every row fell back.
const counts = [0, 0, 0];
const observed = Object.create(WebAssembly);
observed.Instance = class {
  constructor(...args) {
    const exports = new WebAssembly.Instance(...args).exports;
    this.exports = {
      ...exports,
      bp_plan(...params) {
        const plan = exports.bp_plan(...params);
        counts[plan]++;
        return plan;
      },
    };
  }
};

const evaluate = compileFunction(code, ["module", "exports", "require", "WebAssembly"]);
function load(mode, reuse = "0") {
  process.env.BUILD_POINT_BLOOD = mode;
  process.env.BUILD_POINT_REUSE = reuse;
  const mod = { exports: {} };
  evaluate(mod, mod.exports, require, observed);
  return mod.exports;
}

const data = mkdtempSync(join(stage, ".build-point-smoke-"));
const file = join(data, "rooms.sqlite");
const turn = {
  operationId: "op-1", botId: "review", botName: "Review", avatar: null, agent: "codex",
  sessionId: "session-1",
};
const guest = {
  id: "m1", groupId: "room", text: "Check the draft", createdAt: 1,
  author: { kind: "guest", id: "g", name: "River", targets: ["review"] },
  turns: [turn],
};
const owner = {
  id: "m2", groupId: "room", author: { kind: "owner" }, text: "Note", createdAt: 2, turns: [],
};
function useStore(implementation, callback) {
  const db = new DatabaseSync(file);
  try {
    const group = new implementation.BotGroupDb(db);
    assert.equal(group.ensureBotGroupTables(), true);
    callback(group.messages);
  } finally {
    db.close();
  }
}

try {
  const baseline = load("0", "1");
  useStore(baseline, (store) => {
    store.appendBotGroupMessage(guest, new Map([["op-1", "saved context"]]));
    store.appendBotGroupMessage(owner);
    store.appendBotGroupMessage({ ...owner, id: "m3", threadId: "design" });
    store.bindBotGroupWorker("worker-1", "op-1");
  });
  assert.deepEqual(counts, [0, 0, 0]);

  const experiment = load("1");
  const restored = { ...guest, sequence: 1, turns: [{ ...turn, workerDispatchIds: ["worker-1"] }] };
  const finished = { ...restored, turns: [{ ...restored.turns[0], reply: "Ready", outcome: "success" }] };
  useStore(experiment, (store) => {
    assert.deepEqual(store.listBotGroupRoomMessages("room", undefined), [restored, { ...owner, sequence: 2 }]);
    assert.deepEqual(store.listBotGroupRoomMessages("room", "design").map((m) => m.id), ["m3"]);
    assert.deepEqual(store.listBotGroupRoomMessages("room", undefined, 1, 2), [restored]);
    assert.deepEqual(store.listPendingBotGroupTurns(), [{ message: restored, turn: restored.turns[0] }]);
    assert.equal(store.getBotGroupPendingContext("op-1"), "saved context");
    store.updateBotGroupMessage(finished);
    assert.deepEqual(store.getBotGroupMessage("m1"), finished);
    store.markBotGroupOperationsDelivered(["op-1"]);
  });
  assert(counts[1] > 0 && counts[2] > 0, "Expected validated owner and restored guest plans");
  useStore(baseline, (store) => {
    assert.deepEqual(store.getBotGroupMessage("m1"), finished);
    assert.deepEqual(store.listPendingBotGroupTurns(), []);
  });

  const cached = load("1", "1");
  useStore(cached, (store) => {
    const first = store.getBotGroupMessage("m1");
    assert.deepEqual(first, finished);
    first.turns[0].reply = "mutated in a view";
    const repeated = store.getBotGroupMessage("m1");
    assert.deepEqual(repeated, finished);
    const prior = counts[2];
    repeated.author.targets.push("unrelated");
    repeated.turns[0].reply = "altered in another view";
    assert.deepEqual(store.getBotGroupMessage("m1"), finished);
    assert.equal(counts[2], prior, "Expected a reusable guest snapshot");
    store.bindBotGroupWorker("worker-2", "op-1");
    assert.deepEqual(store.getBotGroupMessage("m1").turns[0].workerDispatchIds, ["worker-1", "worker-2"]);
    assert.equal(counts[2], prior, "Worker relations are fetched independently of the snapshot");
    const revised = { ...finished, text: "Updated in place" };
    store.updateBotGroupMessage(revised);
    assert.equal(store.getBotGroupMessage("m1").text, revised.text);
    assert.equal(counts[2], prior + 1, "A changed row needs a new plan");
  });

  const newer = { record: JSON.stringify({ ...owner, futureField: true }), sequence: 9 };
  assert.deepEqual(experiment.decodeBotGroupMessageRow(newer), baseline.decodeBotGroupMessageRow(newer));
  assert(counts[0] > 0, "Expected an unrecognized value to reach the original decoder");
  const malformed = { record: "{}", sequence: 10 };
  assert.throws(() => experiment.decodeBotGroupMessageRow(malformed), { name: "ZodError" });
  console.log("Desktop SQLite replay passed", { delegated: counts[0], kept: counts[1], restored: counts[2] });
} finally {
  rmSync(data, { recursive: true, force: true });
}
