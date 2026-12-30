// Exercise the real pinned deployer and server modules without starting SSH,
// accessing a home directory, invoking a shell, or writing a staged checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { applyRemoteOverlay } from "./overlay.mjs";

const [source, staged] = process.argv.slice(2);
assert(source && (!staged || staged === "--staged"), "Expected ORCA_SOURCE [--staged]");
const files = new Map();
const read = (file) => files.get(file) ?? execFileSync(
  "git", ["-C", source, "show", "HEAD:" + file], {
    encoding: "utf8", timeout: 3000, env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });
const compile = (content) => transformSync(content, {
  loader: "ts", format: "cjs", target: "node22", supported: { "dynamic-import": false },
}).code;
applyRemoteOverlay({
  edit(file, replacements) {
    let content = read(file);
    for (const [before, after] of replacements) {
      assert.equal(content.split(before).length, 2, "Review SSH overlay in " + file);
      content = content.replace(before, () => after);
      if (staged) assert(readFileSync(path.join(source, file), "utf8").includes(after), file);
    }
    compile(content);
    files.set(file, content);
  },
});

const home = "/test user/private";
const proc = { platform: "linux", env: {}, execPath: "/verified/node" };
const imports = {
  "node:crypto": { createHash, randomUUID: () => "test-claim" },
  "node:os": { homedir: () => home },
  "node:path": path.posix,
  "node:process": proc,
  "profile-state-access-identity": { parseDarwinPlatformUuid: () => "a".repeat(32) },
};
function load(file, mocks = {}) {
  const module = { exports: {} };
  runInNewContext(compile(read("src/" + file + ".ts")), {
    module, process: proc,
    require: (name) => mocks[name] ?? mocks[path.basename(name)] ?? imports[path.basename(name)] ?? {},
  }, { filename: file, timeout: 1000 });
  imports[path.basename(file)] = module.exports;
  return module.exports;
}

const managed = "main/managed-server/";
const server = "main/orcad/";
const platform = load("main/ssh/remote-host/ssh-remote-platform");
load("shared/shell/launch/shell-argument-quoting");
load("shared/remote-runtime/serve-supervisor/orcad-managed-launch-env");
load("shared/remote-runtime/orcad-distribution/orcad-artifacts");
const handoff = load("shared/remote-runtime/serve-supervisor/orcad-supervised-update-handoff");
const roots = load(managed + "install/remote-install-root");
assert.equal(roots.RELAY_REMOTE_DIR, ".build-point-remote");
assert.equal(handoff.ORCAD_REMOTE_DIRNAME, roots.RELAY_REMOTE_DIR);
const model = load(managed + "install/remote-install-model");
const installer = load(managed + "install/remote-versioned-install");
const store = load(managed + "install/remote-node-runtime-store-lock");
load(managed + "activation/orcad-activation-record");
const activation = load(managed + "activation/orcad-activation-record-store");
const names = load(managed + "host-state/orcad-machine-name-home");
load(managed + "host-state/orcad-machine-home");
load(managed + "host-state/orcad-machine-claim-command");
const replies = [];
const commands = [];
const deployer = load(managed + "install/orcad-remote-context", {
  "orcad-remote-runtime-control": { execOrcadRemote: async (_, command) => {
    assert.doesNotMatch(command, /\.orca(?:-remote|\/|['"])/);
    commands.push(command);
    assert(replies.length, "Unexpected remote operation");
    return replies.shift();
  } },
});
for (const name of ["linux-x64", "darwin-arm64"]) {
  const host = platform.getRemoteHostPlatform(name);
  const machineId = "a".repeat(32);
  const key = names.machineKeyOf(host.os + ":" + machineId);
  const claim = (machineKey) => JSON.stringify({ schemaVersion: 1, machineKey });
  const probe = (status) => [
    home, machineId, "synthetic", status, "", "",
    ...(host.os === "linux" ? ["", "ext4"] : [""]), "/dev/test",
  ].join("\n__ORCA_MACHINE_HOME_SECTION__\n");
  const connect = () => deployer.resolveOrcadMachineHome({ host }, true);
  commands.length = 0;
  replies.push(probe("ABSENT"), claim(key));
  const fresh = await connect();
  assert.equal(fresh.userDataDir, home + "/.build-point-server");
  assert.match(commands[0], /\.build-point-server\/\.profile-state-access/);
  assert.match(commands[0], /\[ -L "\$bp_root" \]/);
  assert.match(commands[1], /\.build-point-remote\/orcad-machine\.json/);
  assert.equal(activation.orcadActivationPath(host, fresh.orcadHome),
    home + "/.build-point-remote/orcad-active.json");
  const version = "0.1.0+abcd1234";
  assert.equal(installer.computeRemoteInstallDir(model.ORCAD_INSTALL_MODEL, fresh.orcadHome, version),
    home + "/.build-point-remote/orcad-" + version);
  assert.equal(store.remoteNodeRuntimeStoreDir(host, fresh.orcadHome),
    home + "/.build-point-remote/runtimes");
  for (const reserved of ["runtimes", "relay-" + version, "../.orca-remote/orcad-" + version]) {
    assert.equal(model.remoteInstallGcPermits(model.ORCAD_INSTALL_MODEL, reserved), false);
  }

  replies.push(probe("PRESENT\n" + claim(key)));
  assert.deepEqual(await connect(), fresh);
  assert.equal(commands.length, 3, "Reconnect should use the owned slot");
  replies.push(probe("PRESENT\n" + claim("b".repeat(16))), "");
  const other = await connect();
  assert.equal(other.orcadHome, home + "/.build-point-remote/hosts/" + key);
  assert.equal(other.userDataDir, home + "/.bp-server-" + key.slice(0, 8));
  replies.push(probe("PRESENT\ninvalid"));
  await assert.rejects(connect(), /cannot tell which machine/);
  assert.equal(replies.length, 0);
}
const windows = platform.getRemoteHostPlatform("win32-x64");
const win = await deployer.resolveOrcadMachineHome({ host: windows }, true, "C:\\Users\\Test");
assert.equal(win.userDataDir, "C:/Users/Test/.build-point-server");

const profile = load(server + "host-runtime/orcad-app-paths");
assert.equal(profile.resolveUserDataPath(), home + "/.build-point-server");
proc.env.XDG_DATA_HOME = "/data";
assert.equal(profile.resolveUserDataPath(), "/data/Build Point Server");
proc.env.ORCA_USER_DATA = home + "/.bp-server-12345678";
proc.env.ORCA_HEADLESS_SECRET_STORE = "plaintext";
const credentials = load("main/credentials/orca-user-directory");
assert.equal(credentials.orcaUserDir(), home + "/.build-point/desktop");
const noop = () => {};
const adapter = load(server + "host-runtime/orcad-host-adapters", {
  "node-system-ca": { enableOsTrustForOrcaRequests: noop },
  "app-environment": { setAppEnvironment: noop },
  "node-service-environment": { createNodeServiceEnvironment: () => ({}) },
  "secret-store": { setSecretStore: noop },
  "orcad-secret-store": { createOrcadSecretStore: () => ({ prepare: (options) => options }) },
  "speech-runtime-service": { setSpeechServiceFactories: noop },
});
adapter.installOrcadHostAdapters();
const keyPolicy = await adapter.prepareOrcadSecretStore(home + "/keys", home + "/server");
assert.equal(keyPolicy.legacyKeyring, null);
const entry = load(server + "host-runtime/orcad-entry", {
  "orcad-host-adapters": { installOrcadHostAdapters: noop },
  "runtime-source-env": { stampRuntimeSourceEnv: noop },
  "provider-relay-ownership": { trackManagedProviderRelayOwnership: noop },
  "system-boot": { readSystemBootId: noop },
  "orcad-child-process-helper": { startOrcadChildProcessHelper: noop },
  "core-runtime": { startBackendCore: (config) => config },
});
const config = await entry.startOrcad();
assert.equal(config.userDataPath, proc.env.ORCA_USER_DATA);
assert.equal(config.agentHookEndpointNamespace, "build-point");
assert.equal(credentials.orcaUserDir(), home + "/.build-point/server");
assert.equal(proc.env.ORCA_HEADLESS_SECRET_STORE, undefined);
assert.equal(proc.env.ORCA_TELEMETRY_DISABLED, "1");
const hooks = load(server + "host-runtime/orcad-managed-agent-hooks");
let enabled = true;
hooks.startOrcadManagedAgentHooks({}, (on) => { enabled = on; }, noop).readinessPublished();
assert.equal(enabled, false);

const updater = load(server + "updates/orcad-remote-updater-eligibility", {
  "remote-server-updater": { setRemoteServerUpdaterUnavailable: noop },
});
for (const managed of [true, false]) {
  const launch = { platform: "linux", arch: "x64", supervisorOwned: true, managed };
  assert.equal(await updater.configureOrcadRemoteUpdaterForLaunch(launch, {}), false);
}

for (const platform of ["linux", "darwin"]) {
  proc.platform = platform;
  const scripts = [];
  const cli = load(server + "serve-startup/orcad-cli-launcher", {
    "node:fs": { existsSync: () => true },
    "node:fs/promises": { mkdir: noop, chmod: noop, readFile: async () => null },
    "orcad-app-paths": { ...profile, resolveOrcadInstallRoot: () => "/slot", isBunCompiledExecutable: () => false },
    "bun-compiled-executable": { isBunAotExecutable: () => false },
    "orcad-compile-cache": { orcadCompileCacheEnv: () => ({}) },
    "cli-dev-launcher": { buildUnixCliLauncher: () => "private" },
    "atomic-file-publication": { writeFileAtomically: (name, script, options) => {
      assert.equal(options.mode, 0o700);
      assert.equal(path.dirname(name), config.userDataPath + "/cli/bin");
      scripts.push(path.basename(name));
    } },
  });
  await cli.prepareOrcadCliLauncher();
  assert.deepEqual(scripts, ["orca", ...(platform === "linux" ? ["orca-ide"] : []), "build-point-cli"]);
}
console.log("Build Point SSH isolation, fresh install, reconnect, private CLI and server policy passed");
