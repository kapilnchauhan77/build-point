// Keep the private helper protocol unchanged. Names visible in Finder, the
// permissions window, TCC and the process controls belong to this app alone.
import assert from "node:assert/strict";

export function prepareMacHelpers({ read, write, edit }) {
  const swift = "native/computer-use-macos/Sources/";
  const core = swift + "OrcaComputerUseMacOSCore/";
  const policy = core + "TrustedOrcaApplication.swift";
  const original = read(policy);
  const start = original.indexOf("        // Why:");
  const end = original.indexOf("\n    }", start);
  assert.ok(start > 0 && end > start && original.slice(start, end).includes('bundleId == "com.github.Electron"'));
  // The release team check in main.swift and peer command, audit-token, UID
  // and connection checks remain in place. This build trusts only its own app.
  edit(policy, [[original.slice(start, end), '        bundleId == "io.github.kapilnchauhan77.buildpoint"']]);
  for (const file of [swift + "OrcaComputerUseMacOS/main.swift", core + "PermissionWindowCopy.swift"]) {
    const body = read(file);
    assert.ok(body.includes("Orca Computer Use"));
    write(file, body.replaceAll(/\bOrca\b/g, "Build Point")
      .replaceAll("orca computer permissions", "build-point-cli computer permissions"));
  }
  edit("src/main/tray/mac-menu-bar-child.ts", [
    ["'Orca Menu Bar.app'", "'Build Point Menu Bar.app'"],
    ["'orca-menu-bar'", "'build-point-menu-bar'"],
  ]);
  for (const file of [
    "computer-provider-unavailable-message",
    "macos-native/macos-native-provider-client",
    "macos-native/macos-native-provider-paths",
    "macos-permissions/macos-computer-use-permission-status",
    "macos-permissions/macos-computer-use-permissions",
    "macos-permissions/macos-permission-status-leftover-reap",
  ]) {
    const target = "src/main/computer/" + file + ".ts";
    const original = read(target);
    const updated = original.replaceAll("Orca Computer Use", "Build Point Computer Use")
      .replaceAll("orca-computer-use-macos", "build-point-computer-use");
    assert.notEqual(original, updated, target);
    write(target, updated);
  }
}
