import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const catalog = "src/main/skills/bundled-skill-install/bundled-skill-sources.ts";
const renderer = "src/renderer/src/";
const cli = "src/cli/skills/";
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const installedName = (topic) => "build-point-" + topic.replace(/^orca-/, "");

// A session can pin a different executable (including a relay). Treat it as
// a single path. Never auto-discover a sibling editing the same repository.
const resolver = [
  "## Find the Build Point CLI",
  "",
  "Choose one executable for this session. Use the first applicable rule.",
  "",
  "1. If `ORCA_CLI_COMMAND` is set, use `\"$ORCA_CLI_COMMAND\"` exactly as supplied.",
  "   Treat the value as one executable path. Never evaluate it as shell code.",
  "2. On Linux, use `\"$HOME/.local/bin/build-point-cli\"`.",
  "3. On macOS, use `\"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli\"`.",
  "",
  "If the chosen path is empty, unavailable or denied, or no rule applies, stop and",
  "report the issue. Do not search PATH, start another desktop or change permissions.",
  "Substitute this same quoted path for the `ORCA` command in all guide examples,",
  "including lowercase forms. Keep skill topics and other arguments as written.",
].join("\n");

const guidance = [
  "Read the guide as plain text. Prefer `--json` for other commands. Use the selected",
  "executable’s `--help` to check unfamiliar commands and flags. Stop on access denial.",
  "Before retrying a write, check its outcome and reuse its request ID. Never open",
  "or restart the app to recover from a failed command.",
].join("\n");

function labels(text) {
  return text
    .replaceAll("Run work in separate Orca worker agents and get their results back.", "Run Orca workers and collect results.")
    .replaceAll("with nothing expected back", "without a reply")
    .replaceAll("/orca-linear", "/build-point-linear")
    .replaceAll("/orchestration", "/build-point-orchestration")
    .replaceAll("$orca-cli", "$build-point-cli")
    .replaceAll("orca-per-workspace-env skill", "build-point-per-workspace-env skill")
    .replaceAll("`orca-cli`", "`build-point-cli`")
    .replaceAll("`orca-linear`", "`build-point-linear`")
    .replaceAll("`linear-tickets`", "`build-point-linear-tickets`");
}

function discoveryText(source, shared) {
  const [header, body, ...rest] = source.text.split(shared);
  assert.ok(header && body && !rest.length, "Review the CLI resolver in " + source.name);
  const end = source.name === "orchestration"
    ? "Use the selected executable's `--help`"
    : "Run `skills get` as shown";
  const halves = body.split(end);
  assert.equal(halves.length, 2, "Review skill recovery guidance in " + source.name);
  const topic = source.name;
  const intro = labels(header)
    .replace("\nname: " + topic + "\n", "\nname: " + installedName(topic) + "\n")
    .replaceAll("`orca` CLI", "Build Point CLI")
    .replaceAll("`orca ", "`ORCA ")
    .replaceAll("an Orca", "a Build Point")
    .replaceAll("Orca", "Build Point");
  const guide = halves[0].replaceAll("Orca", "Build Point")
    .replace("ORCA skills get computer-use", "ORCA skills get orca-computer-use");
  assert.ok(guide.includes("\nORCA skills get " + topic + "\n"), "Review guide lookup for " + topic);
  return intro + resolver + guide + guidance + "\n";
}

function installSources({ read, write }) {
  const original = read(catalog);
  const table = "export const BUNDLED_SKILL_SOURCES: readonly BundledSkillSource[] = ";
  const [prefix, entries] = original.split(table);
  const sources = JSON.parse(entries).sort((a, b) => {
    const left = installedName(a.name);
    const right = installedName(b.name);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const shared = read(cli + "stubs/_shared/cli-resolution.md")
    .split("<!-- block: resolver -->")[1].split("<!-- block: no-guessing -->")[0].trim();
  const topics = sources.map((source) => source.name);
  const names = new Set(topics.map(installedName));
  assert.equal(names.size, 11, "Review bundled skill names");
  assert.equal(names.size, topics.length, "Conflicting Build Point skill names");

  // A former-name alias tells Orca's planner to migrate or retire its folder.
  // Keep guide aliases in the CLI only. Never claim a stock digest as our own.
  const skills = [];
  const releases = JSON.parse(readFileSync(new URL("./released-digests.json", import.meta.url), "utf8"));
  assert.equal(releases.schemaVersion, 1);
  const ledger = releases.skills;
  assert.deepEqual(new Set(Object.keys(ledger)), names);
  const installed = sources.map((source) => {
    assert.match(source.name, /^[a-z][a-z0-9-]*$/);
    assert.equal(read("skills/" + source.name + "/SKILL.md").replace(/\r\n?/g, "\n"), source.text);
    const name = installedName(source.name);
    const text = discoveryText(source, shared);
    const sha = digest(text);
    const sourcePath = "skills/" + name;
    write(sourcePath + "/SKILL.md", text);
    const identity = { path: "SKILL.md", executable: false, classification: "text", identitySha256: sha };
    skills.push({
      name, sourcePath, packageDigest: digest(JSON.stringify([identity])),
      files: [{ ...identity, size: Buffer.byteLength(text), exactSha256: sha, textNormalizedSha256: sha }],
    });
    // Never claim an upstream skill as managed. Persist prior releases so an
    // upgrade recognizes our unmodified copies and protects local edits.
    assert.ok(ledger[name].every((value) => /^[0-9a-f]{64}$/.test(value)));
    assert.equal(new Set(ledger[name]).size, ledger[name].length);
    assert.ok(ledger[name].includes(sha), "Review the new Build Point skill digest for " + name + " " + sha);
    return { name, text, releasedDigests: ledger[name] };
  });
  write(catalog, prefix + table + "[\n" + installed.map((item) => "  " + JSON.stringify(item)).join(",\n") + "\n]\n");
  write("resources/skills/current-manifest.json", json({ schemaVersion: 3, skills }));
  write("resources/skills/released-digests.json", json({ schemaVersion: 1, skills: ledger }));
  return topics;
}

export function prepareDesktopSkills({ edit, read, write }) {
  const topics = installSources({ read, write });
  // The public guide registry, including the historical computer-use topic,
  // stays intact. Only install requests and their resulting plans use disk names.
  edit(cli + "bundled-skill-guide-table.ts", [
    ["export function requireTopic(", `export function installedSkillName(topic: string): string {
  return 'build-point-' + topic.replace(/^orca-/, '')
}

export function requireTopic(`],
    ["[guide.name, ...guide.aliases]", "[guide.name, installedSkillName(guide.name), ...guide.aliases]"],
  ]);
  edit(cli + "bundled-skill-install-command.ts", [
    ["import { loadCanonicalGuides, type BundledSkillGuide }",
      "import { installedSkillName, loadCanonicalGuides, type BundledSkillGuide }"],
    ["    const guides = await loadCanonicalGuides()", `    const guides = (await loadCanonicalGuides()).map((guide) => ({
      ...guide,
      name: installedSkillName(guide.name),
      aliases: [guide.name, ...guide.aliases]
    }))`],
  ]);
  // Keep paths out of command output. Print literal shell substitutions,
  // never expand the developer's executable or home into diagnostic text.
  const mutation = cli + "bundled-skill-install-command.ts";
  edit(mutation, [["const SHARED_FOLDER_ONLY = 'universal'", `const SHARED_FOLDER_ONLY = 'universal'
const skillLauncher = process.env.ORCA_CLI_COMMAND !== undefined
  ? '"$ORCA_CLI_COMMAND"'
  : process.platform === 'darwin'
    ? '"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli"'
    : '"$HOME/.local/bin/build-point-cli"'`]]);
  const commands = read(mutation);
  assert.equal(commands.split("orca skills ").length, 8);
  write(mutation, commands.replaceAll("orca skills ", "${skillLauncher} skills "));

  // The desktop discovers the new frontmatter names and requests these same
  // names from the host. A stock installation must not satisfy its setup card.
  const settings = renderer + "lib/skills/installation/agent-feature-skill-names.ts";
  const picker = renderer + "components/native-chat/composer/pickers/native-chat-description-catalog.ts";
  const keys = topics.map((key) => ["'" + key + "'", "'" + installedName(key) + "'"]);
  const declarations = read(settings);
  const features = keys.filter(([key]) => declarations.includes(key));
  assert.equal(features.length, 6);
  edit(settings, features);
  edit(picker, keys.map(([from, to]) => ["    " + from + ",", "    " + to + ","]));
  edit(renderer + "components/orchestration/setup/orchestration-usage-examples.ts", [[
    'If the skill is missing, run "orca skills get ${ORCA_CLI_SKILL_NAME}".',
    'If unavailable, use the session’s Build Point CLI to run "skills get orca-cli".',
  ]]);

  for (const file of [
    "native-chat/composer/pickers/native-chat-description-catalog.ts",
    "orchestration/setup/orchestration-usage-examples.ts",
    "settings/skills/linear/LinearAgentSkillGuide.tsx",
    "settings/skills/linear/LinearAgentSkillPane.tsx",
    "settings/skills/linear/linear-agent-skill-guide-content.ts",
    "settings/tasks/TaskSourceLinearSetup.tsx",
    "settings/virtual-machines/recipes/EphemeralVmsPane.tsx",
  ]) {
    const path = renderer + "components/" + file;
    write(path, labels(read(path)));
  }
  for (const locale of ["de", "en", "es", "fr", "ja", "ko", "pt", "ru", "tr", "zh-Hant", "zh"]) {
    const path = renderer + "i18n/locales/" + locale + ".json";
    write(path, labels(read(path)));
  }
}
