import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

export async function verifyTerminalConsent(isolated) {
  const folder = fs.mkdtempSync(join(tmpdir(), "build-point-terminal-"));
  const profile = join(folder, ".config", "Build Point");
  const marker = join(profile, "terminal-integration-v1");
  const uid = process.getuid();
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  try {
    const env = {};
    const load = (config = env, args = [], user = uid) =>
      isolated("startup/terminal-hook-consent.ts", "linux", config,
        { "node:fs": fs, "node:path": posix }, console, user, args);
    const consent = load();
    assert.equal(consent.canConfigureHooks(), true);
    for (const key of ["BUILD_POINT_ISOLATED_ROOMS", "ORCA_ORCAD_SIDECAR", "ORCA_BACKGROUND_LAUNCH", "ORCA_E2E_HEADLESS"]) {
      assert.equal(load({ [key]: "1" }).canConfigureHooks(), false);
    }
    assert.equal(load({}, ["--serve"]).canConfigureHooks(), false);
    const start = (overrides = {}) => {
      const config = { BUILD_POINT_MANAGED_HOOKS_ACTIVE: "1", ...overrides };
      isolated("startup/build-point-environment.ts", "linux", config, {
        electron: { app: { isPackaged: true, setPath() {} } },
        "node:fs": fs, "node:os": { homedir: () => folder }, "node:path": posix,
        "./terminal-hook-consent": load(config),
      });
      return config;
    };
    assert.equal(start().ORCA_AGENT_HOOKS_DISABLED, "1");
    const owned = { mainFrame: {} };
    const event = { sender: owned, senderFrame: owned.mainFrame };
    const calls = new Map();
    let owner = true, focus = owned, response = 0, count = 0, path = profile;
    let after = () => {};
    isolated("menu/terminal-hook-settings.ts", "linux", env, {
      electron: {
        app: { isPackaged: true, getPath: () => path },
        ipcMain: { handle: (name, fn) => calls.set(name, fn) },
        dialog: {
          async showMessageBox(parent, opts) {
            assert.equal(parent.webContents, owned);
            assert.equal(opts.cancelId, 0);
            assert.equal(opts.defaultId, 0);
            count++;
            after();
            return { response };
          },
        },
      },
      "../window/app-window-registry": {
        focusedFullWindow: () => ({ window: { webContents: focus } }),
        isFullTrustWindowSender: (sender) => owner && sender === owned,
      },
      "../startup/terminal-hook-consent": consent,
    });
    const read = calls.get("build-point:terminal-mode");
    const change = calls.get("build-point:terminal-change");
    assert.deepEqual(read(event), { active: false, next: false });
    owner = false;
    assert.equal(read(event), null);
    assert.equal(await change(event, true), null);
    owner = true;
    assert.equal(await change({ ...event, senderFrame: {} }, true), null);
    assert.equal(await change(event, "true"), null);
    focus = {};
    assert.equal(await change(event, true), null);
    focus = owned;
    assert.equal(count, 0);
    assert.deepEqual(await change(event, true), { active: false, next: false });
    assert.equal(fs.existsSync(marker), false);
    response = 1;
    after = () => { path = folder; };
    assert.equal(await change(event, true), null);
    assert.equal(fs.existsSync(marker), false);
    after = () => {};
    path = profile;
    const pending = change(event, true);
    assert.equal(await change(event, true), null);
    assert.deepEqual(await pending, { active: false, next: true });
    assert.equal(consent.approved(profile), true);
    assert.equal(load({}, [], uid + 1).approved(profile), false);
    assert.equal(start().BUILD_POINT_MANAGED_HOOKS_ACTIVE, "1");
    assert.equal(start().ORCA_AGENT_HOOKS_DISABLED, undefined);
    assert.equal(start({ ORCA_BACKGROUND_LAUNCH: "1" }).ORCA_AGENT_HOOKS_DISABLED, "1");
    assert.equal(start({ ORCA_ORCAD_SIDECAR: "1" }).BUILD_POINT_MANAGED_HOOKS_ACTIVE, undefined);
    fs.chmodSync(marker, 0o644);
    assert.equal(consent.approved(profile), false);
    fs.chmodSync(marker, 0o600);
    const other = join(folder, "other");
    fs.linkSync(marker, other);
    assert.equal(consent.approved(profile), false);
    fs.unlinkSync(other);
    fs.renameSync(marker, other);
    fs.symlinkSync(other, marker);
    assert.equal(consent.approved(profile), false);
    assert.throws(() => consent.saveApproval(profile, true));
    fs.unlinkSync(marker);
    fs.renameSync(other, marker);
    env.BUILD_POINT_MANAGED_HOOKS_ACTIVE = "1";
    assert.deepEqual(await change(event, false), { active: true, next: false });
    assert.equal(fs.existsSync(marker), false);
    assert.equal(start().ORCA_AGENT_HOOKS_DISABLED, "1");
    console.log("Terminal integration opt-in, profile ownership, cancel and restart checks passed");
  } finally {
    fs.rmSync(folder, { force: true, recursive: true });
  }
}
