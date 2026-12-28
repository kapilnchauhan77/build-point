"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const stage = fs.realpathSync(process.env.BUILD_POINT_STAGE);
assert.equal(process.cwd(), path.join(stage, "source"));
assert(fs.lstatSync(path.join(stage, "source", ".git")).isDirectory());
require("./icons.cjs").install();
require("./copy.cjs").install();
require("./handoff.cjs").install();
require("node:child_process").execFileSync(
  process.execPath,
  ["--require", "tsx/cjs", path.join(__dirname, "verify-handoff.cjs")],
  { timeout: 30000, stdio: "inherit" },
);

const read = (file) => fs.readFileSync(file, "utf8");
for (const [file, needle] of Object.entries({
  "src/main/runtime/repositories/default-create-project-parent.ts":
    "join(home, 'build-point', 'projects')",
  "src/renderer/src/components/sidebar/project-admission/create/create-project-defaults.ts":
    "~/build-point/projects",
  "src/shared/orca-profiles/constants.ts": "[trimmedHomeDir, 'build-point', 'workspaces']",
  "src/main/window/window-title-status.ts": "{{title}} — Build Point",
  "src/main/menu/register-app-menu.ts": "About Build Point",
  "src/main/tray/system-tray.ts": "Build Point - activity waiting",
  "src/renderer/src/components/onboarding/OnboardingFlow.tsx": "Welcome to Build Point",
  "src/renderer/src/components/bots/groups/BotGroupShareDialog.tsx": "Build Point Web address",
  "src/renderer/src/components/onboarding/landing/landing-layout.tsx": "Build Point logo",
  "src/renderer/src/components/plugins/dialogs/PluginInstallDialog.tsx": "/acme/build-point-notes",
  "src/renderer/src/components/mobile/NetworkInterfacePicker.tsx": "https://example.com/build-point",
  "src/renderer/src/components/settings/terminal/appearance/terminal-preview-content.ts":
    "~/build-point",
  "mobile/src/terminal/preferences/settings/terminal-font-preview-html.ts": "~/build-point/mobile",
  "src/renderer/src/components/stats/share-card-utils.tsx": "Build Point",
  "src/renderer/web-index.html": "<title>Build Point Web</title>",
  "src/renderer/index.html": "<title>Build Point</title>",
  "src/shared/app-lifecycle/identity/app-icon.ts": "Classic Build Point",
  "src/shared/native-chat/input/queued-messages/queued-message-edit.ts":
    "ORCA_SENDER = 'Build Point'",
  "mobile/src/settings/about-screen.tsx": "Build Point · GitHub",
  "config/scripts/build/mobile-web-app/build-mobile-web-app-bundle.mjs":
    "<title>Build Point</title>",
  "src/main/amp/agent-status-plugin-source.ts": "Managed by Orca. Do not edit",
  "src/main/hermes/hermes-managed-plugin-source.ts": "Managed by Orca. Do not edit",
  "src/main/browser/cookies/sources/linux-browser-kwallet.ts": "KWALLET_APP_ID = 'Orca'",
}))
  assert(read(file).includes(needle), "Check app identity in " + file);
const names = ["src/renderer/src/i18n", "mobile/src/i18n"];
for (const dir of names) {
  for (const file of fs.readdirSync(dir + "/locales").filter((f) => f.endsWith(".json"))) {
    const visit = (value, key) => {
      if (typeof value === "string") {
        assert(!/example\.com\/orca|acme\/orca-notes|~\/orca\b/.test(value), file + " " + key);
        if (/\.(1f2880a9d5|afda131738)$/.test(key))
          assert(value.toLowerCase().includes("build point"), file + " " + key);
        // Handles, protocol tokens and file names are exact third-party identifiers.
        const clean = value.replace(/@Orca\b|Orca\.yaml|\bORCA_[A-Z0-9_]+\b/g, "");
        assert(
          !/(?<![a-zA-Z0-9_])(?:Orca|ORCA)(?![a-zA-Z0-9_])|Build Point (?:IDE|Build Point)/.test(
            clean,
          ),
          file + " " + key,
        );
        if (file === "en.json") assert(!/\ban Build Point\b/.test(clean), file + " " + key);
      } else if (value && typeof value === "object")
        for (const [k, v] of Object.entries(value)) visit(v, key + "." + k);
    };
    visit(JSON.parse(read(dir + "/locales/" + file)), dir);
  }
}
console.log("Verified product labels, localized copy and compatibility markers");
