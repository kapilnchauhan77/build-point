// Invoked by verify.mjs after replacing the entire environment and cwd.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const home = process.cwd();
assert.ok(basename(home).startsWith("build-point skills "));
assert.equal(home, homedir());
assert.equal(process.env.ORCA_USER_DATA_PATH, join(home, "profile"));
const require = createRequire(join(home, "skills.cjs"));
const {
  SKILL_HANDLERS, BUNDLED_SKILL_SOURCES, featureNames, autoUpdateInstalledBundledSkills,
  installBundledSkills, previewBundledSkillInstall,
} = require("./skills.cjs");
const catalog = require("./catalog.json");
const topics = {
  "jira-tickets": "build-point-jira-tickets",
  "linear-tickets": "build-point-linear-tickets",
  "orca-cli": "build-point-cli",
  "orca-computer-use": "build-point-computer-use",
  "orca-emulator": "build-point-emulator",
  "orca-emulator-android": "build-point-emulator-android",
  "orca-jira": "build-point-jira",
  "orca-linear": "build-point-linear",
  "orca-per-workspace-env": "build-point-per-workspace-env",
  "orca-plugin-authoring": "build-point-plugin-authoring",
  orchestration: "build-point-orchestration",
};
const names = Object.values(topics).sort();
assert.deepEqual(Object.keys(catalog).sort(), names);
assert.deepEqual(BUNDLED_SKILL_SOURCES.map((v) => v.name).sort(), names);

async function command(verb, opts = {}, json = true) {
  const original = process.stdout.write;
  let output = "";
  process.stdout.write = (text) => { output += text; return true; };
  try {
    await SKILL_HANDLERS["skills " + verb]({
      flags: new Map(Object.entries(opts)), json,
      client: {
        isRemote: false,
        async call(method) {
          assert.equal(method, "settings.get");
          return { result: { settings: {} } };
        },
      },
    });
  } finally {
    process.stdout.write = original;
  }
  return json ? JSON.parse(output) : output;
}

// These are the stock release probe's canonical topics and headings. New
// install names must also resolve the same references and full guides.
const { topics: listed } = await command("list");
assert.deepEqual(listed.map((v) => v.name).sort(), Object.keys(topics).sort());
assert.match(await command("get", { topic: "orca-cli" }, false), /^# Orca CLI/m);
assert.match(await command("get", { topic: "orca-computer-use" }, false), /^# Orca Computer Use/m);
for (const [topic, name] of Object.entries(topics)) {
  const source = BUNDLED_SKILL_SOURCES.find((value) => value.name === name);
  assert.equal(source.text, catalog[name].text);
  assert.deepEqual(source.releasedDigests, catalog[name].releases);
  assert.ok(source.releasedDigests.includes(catalog[name].digest));
  assert.equal(source.aliases, undefined);
  const description = source.text.split("description: >-\n")[1].split("\n---\n")[0];
  assert.ok(description.replace(/\s+/g, " ").trim().length <= 1024, name);
  assert.ok(source.text.startsWith("---\nname: " + name + "\n"));
  assert.ok(source.text.includes("\nORCA skills get " + topic + "\n"));
  const paths = [
    '"$ORCA_CLI_COMMAND"', '"$HOME/.local/bin/build-point-cli"',
    '"$HOME/Applications/Build Point.app/Contents/Resources/bin/build-point-cli"',
  ].map((value) => source.text.indexOf(value));
  assert.ok(paths[0] > 0 && paths[0] < paths[1] && paths[1] < paths[2]);
  assert.doesNotMatch(source.text, /orca-ide|orca-dev|`orca`|\/usr\/bin\/orca|escalated permissions/);
  const full = await command("get", { topic, full: true });
  assert.equal(full.name, topic);
  assert.ok(full.markdown.length > 300);
  assert.deepEqual(await command("get", { topic: name, full: true }), full);
  if (topic === "orca-cli") assert.match(full.markdown, /<!-- bundled-reference: /);
}
assert.equal((await command("get", { topic: "computer-use" })).name, "orca-computer-use");

const file = (name) => join(home, ".agents/skills", name, "SKILL.md");
const write = (name, text) => {
  mkdirSync(join(home, ".agents/skills", name), { recursive: true });
  writeFileSync(file(name), text);
};
const existing = {
  "orca-cli": readFileSync("stock.md", "utf8"),
  "computer-use": "independent legacy skill\n",
  "orca-computer-use": "stock name in use\n",
  "build-point-jira": "---\nname: build-point-jira\n---\nlocal edits\n",
  "build-point-linear": "a different custom skill\n",
};
for (const [key, text] of Object.entries(existing)) write(key, text);
const preview = { "dry-run": true, agent: "universal" };
const before = await command("update", { ...preview, skill: "orca-cli" });
assert.deepEqual(before.notInstalled, ["build-point-cli"]);
const codex = await command("install", { ...preview, agent: "codex", skill: "orca-cli" });
assert.equal(codex.executed, false);
assert.deepEqual(codex.plan.skills.map((v) => v.name), ["build-point-cli"]);
const legacy = await command("install", { ...preview, skill: "computer-use" });
assert.deepEqual(legacy.plan.skills.map((v) => v.name), ["build-point-computer-use"]);
assert.equal(legacy.plan.skills[0].ops.length, 1);
assert.deepEqual(legacy.plan.skills[0].ops[0].previous ?? [], []);
const { plan } = await command("install", { ...preview, all: true });
assert.deepEqual(plan.skills.map((v) => v.name).sort(), names);
for (const entry of plan.skills) {
  assert.equal(entry.ops.length, 1);
  assert.equal(entry.ops[0].path, join(home, ".agents/skills", entry.name));
  assert.equal(entry.ops[0].kind, existing[entry.name] ? "leave" : "write");
}
const applied = await command("install", { agent: "universal", skill: "orca-cli" });
assert.equal(applied.executed, true);
assert.equal(readFileSync(file("build-point-cli"), "utf8"), catalog["build-point-cli"].text);
const update = await command("update", { ...preview, skill: "build-point-cli" });
assert.deepEqual(update.notInstalled, []);
assert.equal(update.plan.skills[0].ops[0].kind, "keep");
assert.deepEqual(await command("update", { ...preview, skill: "orca-cli" }), update);

// Exercise the same planner used for desktop requests, including a stale
// preview and silent update. User and stock files survive both operations.
const input = {
  destination: { scope: "global", homeDirectory: home }, agents: [],
  stateDirectory: join(home, "profile/skill-installs"),
};
const settings = Object.values(featureNames).flat();
assert.ok(settings.includes("build-point-cli") && settings.includes("build-point-orchestration"));
const desktop = await previewBundledSkillInstall({ ...input, names: settings });
assert.deepEqual(desktop.skills.map((v) => v.name).sort(), [...new Set(settings)].sort());
const request = { ...input, names: ["build-point-emulator"] };
const proposed = await previewBundledSkillInstall(request);
existing["build-point-emulator"] = "another tool wrote this after preview";
write("build-point-emulator", existing["build-point-emulator"]);
const changed = await installBundledSkills(request, proposed.planDigest);
assert.notEqual(changed.skills[0].status, "ran");
await autoUpdateInstalledBundledSkills({ ...input, names });
for (const [key, text] of Object.entries(existing)) assert.equal(readFileSync(file(key), "utf8"), text);
console.log("Verified 11 Build Point skills, full CLI guides, isolated installs and protected edits.");
