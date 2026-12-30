// Run the actual staged SQLite store on synthetic rows across a close and reopen.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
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
  if (mode === undefined) delete process.env.BUILD_POINT_BLOOD;
  else process.env.BUILD_POINT_BLOOD = mode;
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

  const defaults = load();
  const row = { record: JSON.stringify(owner), sequence: 2 };
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(defaults.decodeBotGroupMessageRow(row), baseline.decodeBotGroupMessageRow(row));
  }
  assert.deepEqual(counts, app.buildPointProduction ? [0, 3, 0] : [0, 0, 0]);
  counts.fill(0);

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

// Evaluate the staged source with a synthetic Electron boundary. Never read the
// host clipboard, contact an SSH host, create a window or touch a real profile.
function isolatedModule(file, platform, env, mocks, log = console, uid = 1000, argv = []) {
  const source = readFileSync(join(stage, "src/main", file), "utf8");
  const { code } = esbuild.transformSync(source, { loader: "ts", format: "cjs", target: "node22" });
  const run = compileFunction(code, ["module", "exports", "require", "process", "console"]);
  const mod = { exports: {} };
  run(mod, mod.exports, (name) => {
    assert(Object.hasOwn(mocks, name), "Unmocked dependency " + name);
    return mocks[name];
  }, { platform, argv, env, getuid: () => uid }, log);
  return mod.exports;
}

function verifyLockTemp() {
  const includes = require("./config/tsconfig.tc.web.json").include;
  assert(includes.includes("../src/main/startup/profile-startup/build-point-lock-temp.ts"));
  const long = "/" + "界".repeat(29);
  const env = { TMPDIR: long, XDG_RUNTIME_DIR: "/runtime" };
  const paths = {};
  const directory = (uid, mode) => ({ uid, mode, isDirectory: () => true });
  const getLock = (platform) => isolatedModule("startup/profile-startup/build-point-lock-temp.ts",
    platform, env, {
      "node:path": require("node:path").posix,
      "node:fs": { lstatSync(path) {
        if (!Object.hasOwn(paths, path)) throw new Error("unavailable");
        return paths[path];
      } },
    }).withLockTemp;
  const lock = getLock("linux");
  const current = () => env.TMPDIR;
  assert.equal(getLock("darwin")(current), long);
  assert.throws(() => lock(current), /shorter TMPDIR/);
  paths["/runtime"] = directory(1000, 0o700);
  assert.equal(lock(current), "/runtime");
  assert.equal(current(), long);
  assert.throws(() => lock(() => { throw new Error("lock failed"); }), /lock failed/);
  assert.equal(current(), long);
  paths["/runtime"] = { isDirectory: () => false }; // A symlink
  paths["/run/user/1000"] = directory(1234, 0o700);
  paths["/tmp"] = directory(0, 0o777);
  assert.throws(() => lock(current), /shorter TMPDIR/);
  paths["/tmp"] = directory(0, 0o1777);
  assert.equal(lock(current), "/tmp");
  paths["/run/user/1000"] = directory(1000, 0o700);
  assert.equal(lock(current), "/run/user/1000");
  assert.equal(lock(() => false), false);
  env.TMPDIR = "/ordinary";
  assert.equal(lock(current), "/ordinary");
  delete env.TMPDIR;
  assert.equal(lock(current), undefined);
}

function verifyProfile(platform, xdg, expected) {
  const env = {
    ORCA_CLI_COMMAND: "sibling", ORCA_USER_DATA_PATH: "sibling", ORCA_DEV_USER_DATA_PATH: "sibling",
    APPIMAGE: "sibling", ORCA_E2E_USER_DATA_DIR: "sibling", ORCA_TELEMETRY_DISABLED: "0",
    XDG_CONFIG_HOME: xdg, ORCA_BACKGROUND_LAUNCH: "1", BUILD_POINT_ISOLATED_ROOMS: "1",
    ORCA_DISABLE_GPU: "1", ORCA_ORCAD_SIDECAR: "1", ORCA_DISABLE_BUN_AOT_RUNTIME: "0",
  };
  const paths = {};
  const directories = [];
  isolatedModule("startup/build-point-environment.ts", platform, env, {
    electron: { app: { isPackaged: true, setPath: (key, value) => { paths[key] = value; } } },
    "./terminal-hook-consent": { approved: () => true, canConfigureHooks: () => false },
    "node:fs": { mkdirSync: (path) => directories.push(path) },
    "node:os": { homedir: () => "/disposable" },
    "node:path": require("node:path").posix,
  });
  assert.equal(paths.home, "/disposable");
  assert.equal(paths.appData, expected);
  assert.equal(paths.userData, expected + "/Build Point");
  assert.equal(paths.sessionData, paths.userData);
  assert.equal(paths.crashDumps, paths.userData + "/Crashpad");
  assert(directories.includes(paths.crashDumps));
  assert.equal(env.ORCA_USER_DATA_PATH, paths.userData);
  assert(!Object.values(env).includes("sibling"));
  assert.equal(env.ORCA_TELEMETRY_DISABLED, "1");
  assert.equal(env.ORCA_DISABLE_BUN_AOT_RUNTIME, "1");
  assert.equal(env.ORCA_AGENT_HOOKS_DISABLED, "1");
  assert.equal(env.ORCA_DISABLE_GPU, "1");
  assert.equal(env.ORCA_ORCAD_SIDECAR, "1");
  assert.equal(env.ORCA_BACKGROUND_LAUNCH, "1");
}

async function verifyRooms(platform, isolated) {
  const prefix = isolated ? "1" : "";
  const remotePort = prefix + (platform === "darwin" ? "6772" : "6773");
  const localPort = prefix + (platform === "darwin" ? "6773" : "6772");
  const link = (port) => "http://127.0.0.1:" + port + "/web-index.html?room=" +
    "00000000-1234-4321-9456-000000000000#" + "A".repeat(43);
  const env = { ORCA_BACKGROUND_LAUNCH: "1", BUILD_POINT_ISOLATED_ROOMS: isolated ? "1" : "0" };
  const children = [], rooms = [], partitions = [], logs = [];
  const lifecycle = new EventEmitter();
  let clipboard = link(remotePort);
  let background = true;
  const spawn = (file, args, options) => {
    assert.equal(file, "/usr/bin/ssh");
    assert(args.includes("StrictHostKeyChecking=yes") && args.includes("ClearAllForwardings=yes"));
    assert.equal(args.at(-2), "trusted-peer");
    assert(args.at(-1).includes(platform === "linux" ? "Build Point.app" : ".local/opt/build-point"));
    assert.equal(args.at(-1).endsWith(" --isolated"), isolated);
    assert(!args.some(arg => ["-L", "-R", "-D", "-W"].includes(arg)));
    assert.equal(options.env.SSH_ASKPASS_REQUIRE, "never");
    assert(!JSON.stringify(args).includes("A".repeat(43)));
    const child = Object.assign(new EventEmitter(), {
      exitCode: null, killed: false, kill() { this.killed = true; },
      frames: [],
      stdin: Object.assign(new EventEmitter(), {
        write(text) { child.frames.push(JSON.parse(text)); }, end() {},
      }),
      stdout: Object.assign(new EventEmitter(), { setEncoding() {} }),
      stderr: Object.assign(new EventEmitter(), { resume() {} }),
    });
    children.push(child);
    return child;
  };
  const session = {
    fromPartition(id, options) {
      assert(!id.startsWith("persist:") && !partitions.includes(id));
      assert.equal(options.cache, false);
      partitions.push(id);
      return Object.assign(new EventEmitter(), {
        async setProxy(proxy) { assert.equal(proxy.mode, "direct"); },
        getUserAgent() { return "Desktop/1"; },
        setUserAgent(value) { this.userAgent = value; },
        setPermissionCheckHandler(check) { assert.equal(check(), false); },
        setPermissionRequestHandler(send) { send(null, "camera", (value) => assert.equal(value, false)); },
        webRequest: { onBeforeRequest(handle) { this.handle = handle; } },
        protocol: { unhandle(scheme) { assert.equal(scheme, "http"); this.released = true; } },
        async clearStorageData() { this.cleared = true; },
        async closeAllConnections() { this.disconnected = true; },
      });
    },
  };
  class BrowserWindow extends EventEmitter {
    constructor({ show, webPreferences: prefs }) {
      super();
      assert.equal(show, !background);
      assert(prefs.sandbox && prefs.contextIsolation && prefs.webSecurity);
      assert(!prefs.preload && !prefs.nodeIntegration && !prefs.webviewTag && !prefs.devTools);
      this.session = prefs.session;
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler(check) { assert.equal(check().action, "deny"); },
      });
      rooms.push(this);
    }
    async loadURL(url) {
      const request = { url, method: "GET", resourceType: "mainFrame" };
      this.session.webRequest.handle(request, ({ cancel }) => assert(!cancel));
      this.url = url;
    }
    isDestroyed() { return Boolean(this.destroyed); }
    destroy() { this.destroyed = true; this.emit("closed"); }
  }
  let localOrigin = null;
  const runtimeRpc = { roomWebOrigin: () => localOrigin };
  const { joinSharedRoom } = isolatedModule("menu/share-room.ts", platform, env, {
    "../startup/main-process-state": { mainProcessState: { core: { runtimeRpc } } },
    electron: { app: lifecycle, BrowserWindow, session, clipboard: { readText: async () => clipboard } },
    "./native-handoff": { handleNativeInvitation: async () => false },
    "./room-connection": isolatedModule("menu/room-connection.ts", platform, env, {
      "node:child_process": { spawn },
    }),
    "./room-partition": { configureRoomPartition(guest, address, visit) {
      assert.equal(address.href, clipboard);
      guest.visit = visit;
    } },
    "node:crypto": require("node:crypto"),
    "../window/activation/foreground-activation-policy": { isBackgroundLaunch: () => background },
  }, { warn: (...args) => logs.push(args) });

  await joinSharedRoom(); // Missing SSH alias.
  env.BUILD_POINT_SSH_HOST = "-oUntrusted";
  await joinSharedRoom();
  env.BUILD_POINT_SSH_HOST = "trusted-peer";
  for (const invalid of [link("9999"), link(remotePort).replace("127.0.0.1", "example.org"),
    link(remotePort).slice(0, -1), link(remotePort) + "&redirect=1", link(isolated ? "6772" : "16772")]) {
    clipboard = invalid;
    await joinSharedRoom();
  }
  assert.equal(children.length, 0);
  assert.equal(rooms.length, 0);
  clipboard = link(localPort);
  await joinSharedRoom();
  assert.equal(rooms.length, 0, "A different process occupies the port");
  localOrigin = new URL(link(remotePort)).origin;
  await joinSharedRoom();
  assert.equal(rooms.length, 0, "A stale fallback must not receive the invitation");
  localOrigin = new URL(clipboard).origin;
  await joinSharedRoom();
  assert.equal(children.length, 0);
  assert.equal(rooms[0].url, clipboard);
  assert.equal(rooms[0].session.userAgent, undefined);

  clipboard = link(remotePort);
  background = false;
  const joins = Promise.all([joinSharedRoom(), joinSharedRoom()]);
  await new Promise(setImmediate);
  assert.equal(children.length, 2);
  assert.equal(rooms.length, 3, "Show a window immediately, even during a slow sign-in");
  const opening = rooms[1].url;
  for (const room of rooms.slice(1)) {
    assert(room.url.startsWith("data:text/html"));
    assert(decodeURIComponent(room.url).includes("Opening room…"));
    assert(!room.url.includes("A".repeat(43)) && !room.url.includes("trusted-peer"));
    assert.equal(room.session.userAgent, "Desktop/1 BuildPointRoom/1");
    assert.equal(room.session.visit, undefined);
    for (const [url, method, resourceType] of [
      [clipboard, "GET", "mainFrame"], [new URL(clipboard).origin + "/api/room", "POST", "xhr"],
      [room.url + "extra", "GET", "mainFrame"],
    ]) {
      room.session.webRequest.handle({ url, method, resourceType }, ({ cancel }) => assert(cancel));
    }
  }
  const [first, second] = children;
  for (const child of children) {
    assert.deepEqual(child.frames, [], "Never send an invitation before the helper is ready");
    child.stdout.emit("data", '{"rea');
    child.stdout.emit("data", 'dy":1}\n');
    assert.deepEqual(child.frames, [
      { room: new URL(clipboard).searchParams.get("room"), secret: "A".repeat(43) },
    ]);
  }
  await joins;
  background = true;
  assert.equal(rooms.length, 3);
  assert.equal(partitions.length, 3);
  assert.equal(rooms[1].url, clipboard);
  const filter = rooms[1].session.webRequest.handle;
  const allowed = (url, method, resourceType) => {
    let value;
    filter({ url, method, resourceType }, ({ cancel }) => { value = !cancel; });
    return value;
  };
  const origin = new URL(clipboard).origin;
  assert(allowed(clipboard, "GET", "mainFrame"));
  assert(!allowed(opening, "GET", "mainFrame"));
  assert(allowed(origin + "/api/room", "POST", "xhr"));
  assert(!allowed(origin + "/api/unrelated", "POST", "xhr"));
  assert(!allowed(origin + "/other", "GET", "mainFrame"));
  assert(!allowed("https://example.org/", "GET", "image"));
  const { visit } = rooms[1].session;
  const controller = new AbortController();
  const watch = visit('{"kind":"read","waitForChange":true}', controller.signal);
  const write = visit('{"kind":"post"}', new AbortController().signal);
  await new Promise(setImmediate);
  assert.deepEqual(first.frames[1], { id: 1, visit: { kind: "read", waitForChange: true } });
  assert.equal(first.frames[2].visit.kind, "post");
  first.stdout.emit("data", '{"id":2,"status":429,"retryMs":80}\n');
  const busy = await write;
  assert.equal(busy.status, 429);
  assert.equal(busy.headers.get("X-Orca-Retry-Ms"), "80");
  controller.abort();
  assert.equal((await watch).status, 503);
  assert.deepEqual(first.frames[3], { cancel: 1 });
  const read = visit('{"kind":"read"}', new AbortController().signal);
  await new Promise(setImmediate);
  const viewer = { id: first.frames[0].room };
  first.stdout.emit("data", '{"id":1,"status":503}\n' +
    JSON.stringify({ id: 3, status: 200, body: { viewer } }) + "\n");
  assert.deepEqual(await (await read).json(), { viewer });
  rooms[1].destroy();
  assert(rooms[1].session.cleared && rooms[1].session.disconnected);
  assert(rooms[1].session.protocol.released);
  assert(first.killed && !second.killed);
  assert.equal((await visit("{}", controller.signal)).status, 503);
  rooms[2].destroy();
  assert(second.killed);
  assert(!rooms[0].isDestroyed());
  assert(!allowed(clipboard, "GET", "mainFrame"));
  const failure = joinSharedRoom();
  await new Promise(setImmediate);
  children[2].emit("error", new Error("simulated login failure"));
  await failure;
  assert.equal(rooms.length, 4);
  assert(rooms[3].isDestroyed() && rooms[3].session.cleared && rooms[3].session.disconnected);
  assert.equal(rooms[3].session.protocol.released, undefined);
  assert.deepEqual(children[2].frames, []);
  const recovery = joinSharedRoom();
  await new Promise(setImmediate);
  children[3].stdout.emit("data", '{"ready":1}\n');
  await recovery;
  first.emit("exit");
  assert(!rooms[4].isDestroyed(), "A late exit cannot close the replacement");
  const reader = rooms[4].session.visit('{"kind":"read"}', new AbortController().signal);
  await new Promise(setImmediate);
  children[3].emit("exit");
  assert.equal((await reader).status, 503);
  assert(!rooms[4].isDestroyed(), "Keep the room open for reconnect");
  rooms[4].destroy();
  const notices = logs.length;
  const canceled = joinSharedRoom();
  await new Promise(setImmediate);
  assert.equal(rooms[5].url, opening);
  rooms[5].destroy();
  assert(children[4].killed && rooms[5].session.disconnected && rooms[5].session.cleared);
  children[4].stdout.emit("data", '{"ready":1}\n');
  await canceled;
  assert.deepEqual(children[4].frames, []);
  assert.equal(rooms[5].url, opening);
  assert.equal(logs.length, notices, "Closing the opening window is not a login failure");
  assert(!rooms[0].isDestroyed());
  rooms[0].destroy();
  lifecycle.emit("before-quit");
  clipboard = link(localPort);
  await joinSharedRoom();
  assert.equal(rooms.length, 7, "Join must still work after a canceled quit");
  rooms[6].destroy();
  clipboard = link(remotePort);
  const quitting = joinSharedRoom();
  await new Promise(setImmediate);
  lifecycle.emit("will-quit");
  await quitting;
  assert(children[5].killed && rooms[7].isDestroyed());
  await joinSharedRoom();
  assert.equal(rooms.length, 8);
  assert(!JSON.stringify(logs).includes("A".repeat(43)));
}

if (app.buildPointProduction) {
  assert.equal(app.version, require(join(project, "package.json")).version);
  const { verifyRoomService } = await import("./verify-room-service.mjs");
  await verifyRoomService(isolatedModule);
  const { verifyRoomPartition } = await import("./verify-room-partition.mjs");
  await verifyRoomPartition(isolatedModule);
  const { verifyNativeHandoff } = await import("./native-handoff/verify-native-handoff.mjs");
  await verifyNativeHandoff(isolatedModule, stage);
  const { verifyDockHost } = await import("./dock/verify-host.mjs");
  await verifyDockHost(stage);
  const { verifyInvitationTransport } = await import("./paired-invite/verify-transport.mjs");
  const { verifyInvitations } = await import("./paired-invite/verify-service.mjs");
  const { verifyInvitationButton } = await import("./paired-invite/verify-button.mjs");
  await verifyInvitationTransport(stage);
  await verifyInvitations(stage);
  await verifyInvitationButton(stage);
  const { verifyGroupLive } = await import("./group-live/verify-group-live.mjs");
  await verifyGroupLive(stage);
  const { verifyNativeThread } = await import("./threads/verify-native-thread.mjs");
  await verifyNativeThread(isolatedModule, stage);
  const { verifyTerminalThread } = await import("./threads/verify-terminal-thread.mjs");
  await verifyTerminalThread(isolatedModule, stage);
  const { verifyThreadRooms } = await import("./threads/verify-thread-rooms.mjs");
  await verifyThreadRooms(stage);
  const { verifyThreadUI } = await import("./threads/verify-thread-ui.mjs");
  await verifyThreadUI(stage);
  const { verifyDesktopSkills } = await import("./skills/verify.mjs");
  await verifyDesktopSkills(stage);
  const { verifyWorkspacePanels } = await import("./workspace-panels/verify.mjs");
  await verifyWorkspacePanels(stage);
  const { verifyCompactWeb } = await import("./compact-web/verify.mjs");
  await verifyCompactWeb(stage);
  const { verifyCodeDraft } = await import("./code-draft/verify.mjs");
  await verifyCodeDraft(stage);
  const { verifyTerminalConsent } = await import("./hooks/verify-consent.mjs");
  await verifyTerminalConsent(isolatedModule);
  verifyLockTemp();
  verifyProfile("linux", "/xdg", "/xdg");
  verifyProfile("linux", "relative", "/disposable/.config");
  verifyProfile("darwin", "/xdg", "/disposable/Library/Application Support");
  for (const platform of ["linux", "darwin"]) {
    for (const isolated of [false, true]) await verifyRooms(platform, isolated);
  }
  console.log("Production profile and guest-window simulations passed on both port pairs");
}
