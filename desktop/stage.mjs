// Create a new disposable checkout. Never overlay the installed app or a user's clone.
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { prepareProduction } from "./production.mjs";
import { applyStreamOverlay } from "./threads/stream-overlay.mjs";
import { applyRemoteOverlay } from "./remote/overlay.mjs";

const revision = "aebefc7b95df37c9c22fa4e3618775224de6b0dc";
const upstream = "https://github.com/kapilnchauhan77/orca.git";
const production = process.argv[2] === "--production";
const args = process.argv.slice(production ? 3 : 2);
const [directory, local] = args;
if (!directory || directory.startsWith("--") || args.length > 2) {
  throw new Error("Usage: node desktop/stage.mjs [--production] NEW_DIRECTORY [LOCAL_SOURCE_CHECKOUT]");
}

for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"]) {
  if (process.env[key]) throw new Error(`Run staging outside a Git hook or custom Git environment (${key})`);
}

const root = realpathSync(join(import.meta.dirname, ".."));
const source = local ? realpathSync(local) : upstream;
const dest = join(realpathSync(dirname(resolve(directory))), basename(resolve(directory)));
const inside = (parent, file) => {
  const rel = relative(parent, file);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
};
if (inside(root, dest) || (local && inside(source, dest))) {
  throw new Error("Choose a new directory outside both source trees");
}

const wasm = readFileSync(join(root, "dist/room.wasm"));
const runtime = join(root, "runtime/room.mjs");
const module = new WebAssembly.Module(wasm);
if (WebAssembly.Module.imports(module).length ||
    !WebAssembly.Module.exports(module).some(({ name }) => name === "bp_plan")) {
  throw new Error("Build the self-contained room module before staging");
}

mkdirSync(dest, { mode: 0o700 });
function git(...args) {
  return execFileSync("git", ["-c", "core.autocrlf=false", "-c", "pack.threads=2", ...args], {
    cwd: dest, encoding: "utf8", timeout: 300_000, stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}
git("init", "--quiet");
git("fetch", "--no-tags", "--depth=1", "--", source, revision);
if (git("rev-parse", "FETCH_HEAD") !== revision) throw new Error("Unexpected source revision");
git("checkout", "--quiet", "--detach", revision);

const read = (file) => readFileSync(join(dest, file), "utf8");
const write = (file, text) => {
  const path = join(dest, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
function edit(file, replacements) {
  let text = read(file);
  for (const [before, after] of replacements) {
    if (text.split(before).length !== 2) throw new Error(`Review change in ${file}: ${before}`);
    text = text.replace(before, () => after);
  }
  write(file, text);
}

const db = "src/main/runtime/orchestration/db/bot-groups/";
copyFileSync(runtime, join(dest, db, "build-point-room.mjs"), constants.COPYFILE_EXCL);
copyFileSync(join(import.meta.dirname, "room.d.mts"), join(dest, db, "build-point-room.d.mts"),
  constants.COPYFILE_EXCL);
write(db + "build-point-wasm.ts", `export const roomBase64 = '${wasm.toString("base64")}'\n`);
edit(db + "bot-group-messages-db.ts", [
  ["import type Database", `import { createRoomDecoder } from './build-point-room.mjs'
import { roomBase64 } from './build-point-wasm'
import type Database`],
  ["export function decodeBotGroupMessageRow(", "function decodeOriginalRow("],
  ["export class BotGroupMessageStore", `// The worker-backed reader and the direct SQLite store share this boundary.
export const decodeBotGroupMessageRow =
  process.env.BUILD_POINT_BLOOD ${production ? "!== '0'" : "=== '1'"}
    ? createRoomDecoder(
        Buffer.from(roomBase64, 'base64'),
        decodeOriginalRow,
        () => console.warn('[Build Point] Room module unavailable. Using the TypeScript decoder.'),
        { reuse: process.env.BUILD_POINT_REUSE === '1' }
      )
    : decodeOriginalRow

export class BotGroupMessageStore`],
]);

const app = JSON.parse(read("package.json"));
Object.assign(app, {
  name: "build-point",
  productName: "Build Point",
  private: true,
  description: "The focal point for creative building",
  homepage: "https://github.com/kapilnchauhan77/build-point",
  author: "Build Point contributors",
});
if (production) {
  app.version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  app.buildPointProduction = true;
}
for (const name of Object.keys(app.scripts)) {
  if (/^(start$|dev[:-]|prepare$|install:release|publish|build:(mac|linux|win|unpack|release))/.test(name)) {
    delete app.scripts[name];
  }
}
app.scripts["prepare:cli-output"] = "node config/scripts/cli-build/verify-cli-bin.mjs --fix-executable --fix-package-json";
write("package.json", JSON.stringify(app, null, 2) + "\n");
write("config/electron-builder.config.cjs", "throw new Error('Use the Build Point packaging tools')\n");

const main = "src/main/";
const dev = "config/scripts/development/";
edit(main + "startup/profile-startup/dev-instance-identity.ts", [
  ["const BASE_APP_NAME = 'Orca'", "const BASE_APP_NAME = 'Build Point'"],
  ["'com.stablyai.orca'", "'io.github.kapilnchauhan77.buildpoint'"],
]);
edit(dev + "electron-bundle-cache/dev-electron-bundle-identity.mjs", [
  ["'com.stablyai.orca.dev'", "'io.github.kapilnchauhan77.buildpoint.dev'"],
  ["'Orca Dev'", "'Build Point Dev'"],
]);
edit(dev + "instance-isolation/dev-instance-isolation.mjs", [
  ["'orca-dev'", "'build-point-dev'"],
  ["'orca-dev-wt'", "'build-point-dev-wt'"],
]);
copyFileSync(join(import.meta.dirname, "launch-policy.mjs"),
  join(dest, dev, "launch/build-point-policy.mjs"), constants.COPYFILE_EXCL);
edit(dev + "launch/run-electron-vite-dev.mjs", [
  ["import { startDevStorageReclaim } from '../../worktree-storage/dev-storage-reclaim.mjs'",
    "import { prepareLaunch } from './build-point-policy.mjs'"],
  ["delete process.env.ELECTRON_RUN_AS_NODE",
    "prepareLaunch(process.env, process.argv.slice(2))\ndelete process.env.ELECTRON_RUN_AS_NODE"],
  ["  if (!isHelpOrVersion) {\n    startDevStorageReclaim({ repoRoot })\n  }\n", ""],
]);

// The dev runner imports these symbols, but this edition never seeds or resets a profile.
write(dev + "profile-seeding/dev-profile-seed.mjs", `function unsupported() {
  throw new Error('Build Point cannot import or overwrite other profiles.')
}
export { unsupported as getDefaultSeedSource, unsupported as profileHasState, unsupported as seedDevProfile }
`);
for (const file of ["profile-seeding/dev-fresh-profile.mjs", "launch/run-electron-vite-preview.mjs", "setup/install-dev-cli.mjs"]) {
  write(dev + file, "throw new Error('Unsupported Build Point entry point. Use pnpm dev.')\n");
}

const configure = main + "startup/configure-process.ts";
const profile = read(configure).match(/  const overrideUserDataPath = [\s\S]+?\n(?=})/);
if (!profile) throw new Error("Review the desktop profile setup");
edit(configure, [
  [profile[0], "  app.setPath('userData', join(app.getPath('appData'), 'build-point-dev'))\n"],
  ["  void isDev\n  // Codex hooks now target Orca-owned homes; retain installation until every agent has its own seam.\n  return true",
    "  void isDev\n  return false"],
]);
edit(main + "startup/runtime-startup/main-process-runtime-launch.ts", [
  ["!isE2E ? 6769 : undefined", "!isE2E ? 16774 : undefined"],
]);

// Preserve local CLI wrappers, never register/unregister global commands.
edit(main + "cli/cli-installer.ts", [
  ["  async remove(): Promise<CliInstallStatus> {",
    "  async remove(): Promise<CliInstallStatus> {\n    if (!this.environment.isPackaged) return this.getStatus()"],
  ["return resolveCliLauncherPath(this.environment, this.appImage)",
    "if (!this.environment.isPackaged) return Promise.resolve(null)\n    return resolveCliLauncherPath(this.environment, this.appImage)"],
]);
edit(main + "startup/serve-launch/serve-cli-registration.ts", [
  ["export async function registerCliForHeadlessServe(): Promise<void> {",
    "export async function registerCliForHeadlessServe(): Promise<void> {\n  if (!app.isPackaged) return"],
]);

// Preserve the desktop's lazy module boundaries and turn off upstream updates in this dev build.
edit(main + "updater/lifecycle/main-window-updater.ts", [
  ["  const [\n    updaterService,", "  if (!app.isPackaged) return\n  const [\n    updaterService,"],
]);
edit(main + "updater/updater-service-slot.ts", [
  ["import { createListenerSet }", "import { app } from 'electron'\nimport { createListenerSet }"],
  ["memoizeSuccessfulLoad(() => import('./updater-service'))",
    `memoizeSuccessfulLoad(async () => {
  if (!app.isPackaged) throw new Error('Rebuild Build Point from source to update this development copy.')
  return import('./updater-service')
})`],
]);
applyRemoteOverlay({ edit, write });
if (production) prepareProduction({ edit, read, write });
applyStreamOverlay(dest);
console.log(`Staged Build Point${production ? " production" : ""} at ${dest} from ${revision}`);
