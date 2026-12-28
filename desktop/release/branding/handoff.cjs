"use strict";

// Names inside typed worker instructions are also delimiters. Change both ends
// together and still recognize saved sessions and workers on an earlier build.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

function change(file, replacements) {
  let text = fs.readFileSync(file, "utf8");
  for (const [from, to, expected = 1] of replacements) {
    assert.equal(text.split(from).length - 1, expected, "Review " + from + " in " + file);
    text = text.replaceAll(from, () => to);
  }
  fs.writeFileSync(file, text);
}

function install() {
  assert.equal(path.resolve(process.env.BUILD_POINT_STAGE, "source"), process.cwd());
  const workers = "src/shared/orchestration/workers/";
  const prefix = "You are working inside Orca, a multi-agent IDE.";
  const lead =
    "Please carry out this task from my Orca coordinator by following the brief I pasted below.";
  change(workers + "orca-dispatch-status-prompt.ts", [
    [
      "'" + prefix + "'",
      "'" +
        prefix.replace("Orca", "Build Point") +
        "'\n" +
        "const LEGACY_DISPATCH_PREFIX = '" +
        prefix +
        "'\n" +
        "const LEGACY_DISPATCH_LEAD = '" +
        lead +
        "'",
    ],
    [
      "  if (value.startsWith(ORCA_DISPATCH_PROMPT_LEAD_LINE, start)) {\n" +
        "    start = skipTrimWhitespace(value, start + ORCA_DISPATCH_PROMPT_LEAD_LINE.length, scanEnd)\n  }",
      "  for (const lead of [ORCA_DISPATCH_PROMPT_LEAD_LINE, LEGACY_DISPATCH_LEAD]) {\n" +
        "    if (value.startsWith(lead, start)) {\n" +
        "      start = skipTrimWhitespace(value, start + lead.length, scanEnd)\n" +
        "      break\n    }\n  }",
    ],
    [
      "return start + ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX.length <= scanEnd &&\n" +
        "    value.startsWith(ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX, start)",
      "return [ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX, LEGACY_DISPATCH_PREFIX].some(\n" +
        "    (prefix) => start + prefix.length <= scanEnd && value.startsWith(prefix, start)\n  )",
    ],
  ]);
  change(workers + "dispatch-brief-pointer.ts", [
    [
      "/** Single-line Windows terminal worker pointer",
      "const BUILD_POINT_BRIEF_POINTER_RE = new RegExp(BRIEF_POINTER_RE.source.replaceAll('Orca', 'Build Point'))\n\n" +
        "/** Single-line Windows terminal worker pointer",
    ],
    [
      "const match = BRIEF_POINTER_RE.exec(prompt.slice(0, BRIEF_POINTER_SCAN_LIMIT))",
      "const scan = prompt.slice(0, BRIEF_POINTER_SCAN_LIMIT)\n" +
        "  const match = BUILD_POINT_BRIEF_POINTER_RE.exec(scan) ?? BRIEF_POINTER_RE.exec(scan)",
    ],
  ]);
  // Old AI Vault rows were written by the original app. The one-time cleanup
  // still needs the exact old title prefixes even after personalization.
  change("src/main/ai-vault/parse-cache/session-parse-cache-schema.ts", [
    ...[
      "You are working inside ",
      "You are a worker started by ",
      "Please carry out this task from my ",
    ].map((s) => {
      const start = 'instr(rows.session, \'"title":"' + s;
      const suffix = s.endsWith("my ") ? " coordinator" : ",";
      const needle = start + "Build Point" + suffix + "') > 0";
      return [needle, needle + " OR " + start + "Orca" + suffix + "') > 0"];
    }),
  ]);
  // These patterns consume host status text. Preserve the path capture and
  // continue to handle responses from the original CLI and from a paired host.
  change("src/renderer/src/lib/cli/cli-user-facing-detail.ts", [
    ["exists but is not an Orca ", "exists but is not (?:an Orca|a Build Point) ", 2],
    ["contains an older Orca launcher", "contains an older (?:Orca|Build Point) launcher"],
    ["the current Orca AppImage payload", "the current (?:Orca|Build Point) AppImage payload"],
    ["\\s+to use Orca from ", "\\s+to use (?:Orca|Build Point) from ", 3],
  ]);
  change("src/shared/remote-runtime/pairing/mobile-device-label.ts", [
    ["|Orca Mobile|", "|Orca Mobile|Build Point Mobile|"],
  ]);
  change("src/cli/runtime/serve/supervision/serve-supervised-service.ts", [
    ["replace(/^Orca serve /", "replace(/^(?:Orca|Build Point) serve /"],
  ]);
  change("src/cli/runtime/serve/startup/serve-signal-exit-diagnostic.ts", [
    ["DiagnosticReports/Orca-*.ips", "DiagnosticReports/Build Point-*.ips"],
  ]);
  for (const name of ["plugin-components-template", "plugin-worker-panel-template"]) {
    change("src/cli/plugins/authoring/" + name + ".ts", [
      ["and save: Orca reloads", "and save: Build Point reloads"],
    ]);
  }
  change("src/cli/plugins/authoring/plugin-frame-templates.ts", [
    ["This Orca cannot read workspace context.", "Build Point cannot read workspace context."],
  ]);
  require("./messages.cjs")(change);
}

module.exports = { install };
