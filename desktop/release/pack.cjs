"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const root = process.cwd();
const project = path.resolve(__dirname, "../..");
const revision = process.env.BUILD_POINT_REVISION;
assert.match(revision, /^[a-f0-9]{40}$/);
const wasm = fs.readFileSync(path.join(project, "dist/room.wasm"));
const stage = process.env.BUILD_POINT_STAGE;
const req = require("node:module").createRequire(path.join(root, "package.json"));
const asar = req("@electron/asar");
const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const pkg = req("./package.json");
assert.equal(req("./out/package.json").commit, sha);
assert.equal(req("./out/package.json").version, pkg.version);
assert.equal(pkg.name, "build-point");
assert.equal(pkg.version, require(path.join(project, "package.json")).version);
assert.equal(sha, "aebefc7b95df37c9c22fa4e3618775224de6b0dc");
assert.equal(req("./node_modules/electron/package.json").version, pkg.devDependencies.electron);
assert.equal(root, path.join(stage, "source"));
const payload = path.join(stage, "payload");
const app = path.join(stage, "app-source");
const validate = [
  "out/preload/index.js",
  "out/main/index.js",
  "out/main/orchestration-reader-entry.js",
  "out/main/daemon-entry.js",
  "out/main/bots-db-worker-entry.js",
  "out/main/build-point-import-entry.js",
  "out/cli/index.js",
  "out/renderer/index.html",
  "out/renderer/.orca-web-client-files.json",
  "out/renderer/web-index.html",
  "out/package.json",
];
for (const file of validate) assert.ok(fs.existsSync(file), file);
const sdk = [
  "@anthropic-ai/claude-agent-sdk",
  "@parcel/watcher",
  "i18next",
  "jsonc-parser",
  "node-pty",
  "serve-sim",
  "smol-toml",
  "ssh2",
  "undici",
  "ws",
  "yaml",
  "zod",
];
const metadata = {
  name: "Build Point",
  revision,
  roomSha256: createHash("sha256").update(wasm).digest("hex"),
  repository: "kapilnchauhan77/build-point",
  appId: "io.github.kapilnchauhan77.buildpoint",
  version: pkg.version,
  source: sha,
  electron: req("./node_modules/electron/package.json").version,
  nativeDependencies: Object.fromEntries(
    sdk.map((name) => [name, req("./node_modules/" + name + "/package.json").version]),
  ),
};
function copy(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (file) =>
      !file.endsWith(".map") && !file.endsWith(".test.js") && path.basename(file) !== ".vite",
  });
}
async function pack() {
  fs.mkdirSync(app);
  fs.mkdirSync(payload);
  const manifest = {
    name: "build-point",
    productName: "Build Point",
    version: pkg.version,
    main: pkg.main,
    description: "Build Point shared rooms and durable agents",
    license: "MIT",
    desktopName: "build-point.desktop",
    author: pkg.author,
    homepage: "https://github.com/kapilnchauhan77/build-point",
    commit: sha,
    buildPointRevision: revision,
  };
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  copy(path.join(project, "LICENSE"), path.join(app, "LICENSE"));
  copy("LICENSE", path.join(app, "LICENSE.desktop"));
  const compiler = path.join(project, ".tools/blood-0.0.25-linux-x86_64");
  for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md", "UNICODE-LICENSE.txt"]) {
    copy(path.join(compiler, name), path.join(app, "licenses/blood", name));
  }
  for (const child of [
    "main",
    "preload",
    "renderer",
    "shared",
    "cli",
    "mobile-web",
    "package.json",
  ]) {
    copy("out/" + child, path.join(app, "out", child));
  }
  for (const item of [
    "app-icons",
    "gwindows_logo.svg",
    "icon-dev-mac.png",
    "icon-dev.png",
    "icon.png",
    "licenses",
    "logo.svg",
    "minimax-icon.svg",
    "notebook",
    "notification-sounds",
    "plugins/declarative",
    "tray",
  ]) {
    copy("resources/" + item, path.join(app, "resources", item));
  }
  for (const item of ["dist", "package.json"]) {
    copy("src/packages/process-host/" + item, path.join(payload, "process-host", item));
  }
  for (const item of ["package.json", "nacl-fast.js", "nacl.js", "LICENSE"]) {
    copy("node_modules/tweetnacl/" + item, path.join(payload, "tweetnacl", item));
  }
  copy("out/build-point-server", path.join(payload, "build-point-server"));
  copy("resources/skills", path.join(payload, "skills"));
  for (const part of ["Package.swift", "Sources", "Tests"]) {
    copy("native/computer-use-macos/" + part, path.join(payload, "computer-use-macos", part));
  }
  copy("native/notification-status-macos/main.swift", path.join(payload, "notification.swift"));
  const archive = path.join(payload, "app.asar");
  copy(path.join(project, "desktop/room_guest.py"), path.join(payload, "room_guest.py"));
  copy(path.join(project, "desktop/paired-invite/invitation_peer.py"), path.join(payload, "invitation_peer.py"));
  for (const [from, name] of Object.entries({
    "resources/linux/bin/orca-ide": "linux-cli",
    "resources/darwin/bin/orca": "mac-cli",
    "resources/build/icon.png": "linux-icon.png",
    "resources/build/icon.icns": "mac-icon.icns",
  }))
    copy(from, path.join(payload, name));
  await asar.createPackageWithOptions(app, archive, { unpackDir: "{out,resources}", dot: true });
  req("./config/packaged-runtime-node-modules.cjs").prunePackagedUnusedSharedFiles(payload);
  for (const file of validate) {
    assert.ok(fs.existsSync(path.join(archive + ".unpacked", file)), "Missing " + file);
  }
  assert.deepEqual(JSON.parse(asar.extractFile(archive, "package.json")), manifest);
  const main = path.join(archive + ".unpacked", "out", "main");
  const renderer = path.join(archive + ".unpacked", "out", "renderer", "assets");
  const cmd = (needle, dir) =>
    execFileSync("rg", ["--threads=2", "--no-ignore", "-a", "-l", "-F", needle, dir], {
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean).length;
  // Check the shipped chunks after packaging and pruning. A passing check
  // proves inclusion, not that a device, provider or service is available.
  const required = [
    "NativeChatComposer", "BotGroupChat", "AccountSwitchPromptDialog", "AutomationsPage",
    "EditorPanel", "MonacoEditor", "CombinedDiffViewer", "Terminal", "BrowserPaneOverlayLayer",
    "EmulatorPaneOverlayLayer", "MobilePage", "TaskPage", "WorkerDockProviderDetailsDialog",
    "PluginPanel", "SkillsPage", "DictationController", "AddRemoteHostDialogSurface",
    "ThreadShareControls", "BotGroupShareDialog", "ThreadDock", "RoomGuest",
  ];
  const files = fs.readdirSync(renderer);
  for (const name of required) {
    const chunk = files.find((file) => file.startsWith(name + "-") && file.endsWith(".js"));
    assert.ok(chunk && fs.statSync(path.join(renderer, chunk)).size > 0, "Missing workspace module " + name);
  }
  console.log("Verified", required.length, "workspace and collaboration modules in the packaged renderer");
  assert.ok(cmd("build-point:profile-import", main) > 0);
  assert.ok(cmd("build-point:profile-import", path.join(main, "../preload")) > 0);
  assert.ok(cmd("Import from Orca", renderer) > 0);
  assert.ok(cmd("build-point:dock-pending", main) > 0);
  assert.ok(cmd("build-point:dock-pending", path.join(main, "../preload")) > 0);
  assert.ok(cmd("window.buildPointDock", renderer) > 0);
  assert.ok(cmd("build-point-join-room", main) > 0);
  for (const name of [
    "Build Point Menu Bar.app", "build-point-menu-bar",
    "Build Point Computer Use.app", "build-point-computer-use",
    "orca-notification-status",
  ]) {
    assert.ok(cmd(name, main) > 0, "Missing packaged Mac helper lookup " + name);
  }
  assert.ok(cmd("guest-v1.sock", main) > 0);
  assert.ok(cmd("room_guest.py", main) > 0);
  assert.ok(cmd("invitation_peer.py", main) > 0);
  assert.ok(cmd("build-point:invite-send", main) > 0);
  assert.ok(cmd("build-point:invite-send", path.join(main, "../preload")) > 0);
  for (const text of [
    "data-build-point-access", "data-build-point-chat-picker", "data-build-point-compact-desktop",
    "Quote in open draft", "Delivery unconfirmed."
  ]) {
    assert.ok(cmd(text, renderer) > 0, "Missing workspace control " + text);
  }
  assert.ok(cmd("Build Point", main) > 0);
  assert.ok(cmd("BUILD_POINT_BLOOD", main) > 0);
  const chunks = fs.readdirSync(main, { recursive: true }).filter(f => f.endsWith(".js"));
  const encoded = wasm.toString("base64");
  assert.ok(chunks.some(f => fs.readFileSync(path.join(main, f), "utf8").includes(encoded)),
    "Bundled room module differs from the tested build");
  assert.ok(cmd("bots.room.share", renderer) > 0);
  assert.ok(cmd("Share this room", renderer) > 0);
  assert.ok(cmd("Build Point Web address", renderer) > 0);
  assert.ok(cmd("Welcome to Build Point", renderer) > 0);
  for (const html of fs
    .readdirSync(path.dirname(renderer))
    .filter((name) => name.endsWith(".html"))) {
    const page = fs.readFileSync(path.join(path.dirname(renderer), html), "utf8");
    assert(!/<title>Orca/i.test(page), html);
    if (html === "index.html" || html === "web-index.html") assert.match(page, /<title>Build Point/);
  }
  assert.ok(
    cmd("<title>Build Point</title>", path.join(archive + ".unpacked", "out", "mobile-web")) > 0,
  );
  fs.writeFileSync(path.join(payload, "build-point.json"), JSON.stringify(metadata, null, 2) + "\n");
  console.log("Verified desktop, web, mobile, worker and CLI payload for", revision);
}
pack().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
