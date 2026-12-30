// Exercise actual launch arguments. The old loader could show Ask while
// injecting a bypass flag into terminal arguments on sparse profiles.
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { prepareLegacyApproval } from "./legacy-approval.mjs";

async function load(stage, staged) {
  const project = join(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const require = createRequire(join(deps, "package.json"));
  const edits = new Map();
  const read = (file) => edits.get(file) ?? readFileSync(join(stage, file), "utf8");
  if (!staged) {
    prepareLegacyApproval({
      edit(file, pairs) {
        let text = read(file);
        for (const [before, after] of pairs) {
          assert.equal(text.split(before).length, 2, "Review " + file);
          text = text.replace(before, () => after);
        }
        edits.set(file, text);
      },
    });
  }

  // Keep profile I/O, the Electron bridge and actual RPC out of these probes.
  const section = (file, start, end) => {
    const text = read(file);
    const i = text.indexOf(start);
    const j = end ? text.indexOf(end, i) : text.length;
    assert(i >= 0 && i < j, "Review " + file);
    return text.slice(i, j);
  };
  const lift = section("src/main/persistence/loading-store/profile-loading/prepare-loaded-profile-settings.ts",
    "const migratedAgentYoloDefaults =", "const migratedWindowsRuntimeDefault =");
  const legacy = section("src/main/persistence/applying-settings/terminal-settings-migrations.ts",
    "export function migrateAgentYoloDefaults(");
  const browser = section("src/renderer/src/web/preload-api/preferences/web-preference-normalization.ts",
    "function migrateBrowserSavedAgentPermission(", "export function mergeSettings(");
  const paired = section("src/renderer/src/runtime/agent-launch-settings/agent-launch-settings-transport.ts",
    "export function hostAgentLaunchSettingsSource(", "export async function readHostAgentStartupSettings(");
  const code = await require("esbuild").build({
    absWorkingDir: stage,
    alias: { "#shared": join(stage, "src/shared"), zod: require.resolve("zod") },
    stdin: {
      resolveDir: join(stage, "src"), loader: "ts",
      contents: `
        import { DEFAULT_TUI_AGENT_ARGS, DEFAULT_TUI_AGENT_ENV, normalizeTuiAgentArgsRecord,
          normalizeTuiAgentEnvRecord } from './shared/agent-launch/choices/tui-agent-launch-defaults'
        import { hasTypedAgentPermission } from './shared/agent-launch/permissions/tui-agent-permission-choice'
        import { normalizeDefaultTuiAgent } from './shared/agent-launch/catalog/tui-agent-selection'
        import { migrateAgentPermissionChoice } from './shared/agent-launch/permissions/tui-agent-permission-lift'
        export * from './shared/agent-launch/choices/tui-agent-launch-defaults'
        export * from './shared/agent-launch/permissions/agent-workspace-trust-decision'
        export * from './main/persistence/tracking-repos/agent-workspace-trust-existing-repos-migration'
        export { projectAgentLaunchSettings } from './shared/agent-launch/choices/agent-launch-settings'
        export { newChatPermissionModeForSettings } from './shared/agent-launch/permissions/agent-chat-permission-mode'
        ${legacy}
        export ${browser}
        ${paired}
        export function migrate(settings) {
          ${lift}
          return {...settings, ...migratedAgentYoloDefaults, ...migratedAgentPermission}
        }
      `,
    },
    platform: "node", target: "node24", format: "cjs", bundle: true, write: false,
    plugins: [{
      name: "legacy-approval",
      setup(builder) {
        builder.onLoad({ filter: /\.ts$/ }, ({ path }) => {
          const contents = edits.get(relative(stage, path));
          if (contents) return { contents, loader: "ts" };
        });
      },
    }],
  });
  const mod = { exports: {} };
  compileFunction(code.outputFiles[0].text, ["module", "exports", "require"])(mod, mod.exports, require);
  return mod.exports;
}

export async function verifyLegacyApproval(directory, { staged = true } = {}) {
  const api = await load(realpathSync(directory), staged);
  const args = api.resolveTuiAgentLaunchArgs;
  const env = api.resolveTuiAgentLaunchEnv;
  const mode = api.newChatPermissionModeForSettings;
  const roundTrip = (settings) => api.hostAgentLaunchSettingsSource(api.projectAgentLaunchSettings(settings, "linux"), "linux");

  for (const settings of [null, {}, { agentDefaultArgs: {} }, { agentPermissionDefault: "own" }]) {
    assert.equal(args("codex", settings), "");
    assert.equal(args("claude", settings), "");
    assert.deepEqual(env("goose", settings), {});
  }
  for (const sparse of [{}, { telemetry: {} }, { agentYoloDefaultsMigrated: true },
    { agentCmdOverrides: { codex: "team-codex" } }, { agentPermissionDefault: "own" }]) {
    const next = api.migrate(Object.freeze(sparse));
    assert.equal(next.agentPermissionDefault, "own");
    for (const state of [next, api.migrate(next), roundTrip(next)]) {
      for (const agent of ["codex", "claude"]) {
        assert.equal(mode(agent, state), "own");
        assert.equal(args(agent, state), "");
      }
      assert.deepEqual(env("goose", state), {});
      assert.deepEqual(env("dsh", state), {});
    }
  }
  const ask = api.migrate({ agentPermissionDefault: "ask", agentLaunchChoices: {} });
  assert.equal(mode("codex", ask), "ask");
  assert.equal(api.resolvedTuiAgentArgsBypassPermissions("codex", ask, "linux"), false);
  assert.equal(api.resolvedTuiAgentArgsBypassPermissions("claude", ask, "darwin"), false);
  assert.deepEqual(env("goose", ask), {});

  const mixed = api.migrate({
    agentPermissionDefault: "own", agentPermissionOverrides: { claude: "full-access" },
    agentLaunchChoices: {}, agentDefaultEnv: { goose: { REGION: "example" } },
    agentDefaultArgs: { codex: "--custom-argument", devin: "--permission-mode bypass" },
  });
  assert.equal(args("codex", mixed), "--custom-argument");
  assert.equal(args("devin", mixed), "--permission-mode bypass");
  assert.deepEqual(env("goose", mixed), { REGION: "example" });
  assert.equal(args("claude", roundTrip(mixed)), "--dangerously-skip-permissions");
  const explicit = api.migrate({ agentPermissionDefault: "full-access", agentLaunchChoices: {} });
  assert.equal(args("codex", explicit), "--dangerously-bypass-approvals-and-sandbox");
  assert.deepEqual(env("goose", explicit), { GOOSE_MODE: "auto" });

  // A legacy grant on one agent must not spill into others or the host default.
  const old = { agentDefaultArgs: { claude: "--dangerously-skip-permissions" } };
  for (const next of [api.migrate(old), api.migrateBrowserSavedAgentPermission(old)]) {
    assert.equal(mode("claude", next), "full-access");
    assert.equal(mode("codex", next), "own");
    assert.deepEqual(env("goose", next), {});
  }
  for (const enabled of [undefined, false, true]) {
    const repos = [{ id: "a" }, { id: "b", agentWorkspaceTrust: "agent-asks" }];
    const migrated = api.migrateExistingReposAgentWorkspaceTrust(repos, { agentWorkspaceTrustEnabled: enabled }, () => {});
    assert.equal(migrated[0].agentWorkspaceTrust, enabled ? "pre-trust" : undefined);
    assert.equal(migrated[1].agentWorkspaceTrust, "agent-asks");
    assert.equal(api.shouldPreTrustAgentWorkspace(enabled, "agent-asks"), false);
    assert.equal(api.shouldPreTrustAgentWorkspace(enabled, "pre-trust"), enabled === true);
    assert.equal(api.shouldPreTrustAgentWorkspace(enabled, undefined), enabled === true);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [directory, mode] = process.argv.slice(2);
  if (!directory || (mode && mode !== "--staged")) {
    throw new Error("Usage: node desktop/hooks/verify-legacy-approval.mjs PINNED_SOURCE_OR_STAGE [--staged]");
  }
  await verifyLegacyApproval(directory, { staged: mode === "--staged" });
  console.log("Sparse profiles, saved choices, host projections and workspace trust verified");
}
