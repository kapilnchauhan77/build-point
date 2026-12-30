// Run against a clean pinned checkout (in-memory overlay) or a production
// stage (--staged). The actual planner and CLI write only in a disposable home.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { prepareDesktopSkills } from "./overlay.mjs";

export async function verifyDesktopSkills(directory, { staged = true } = {}) {
  const stage = realpathSync(directory);
  const project = join(import.meta.dirname, "../..");
  const deps = existsSync(join(project, "node_modules/esbuild/package.json")) ? project : stage;
  const require = createRequire(join(deps, "package.json"));
  const edits = new Map();
  const read = (file) => edits.get(file) ?? readFileSync(join(stage, file), "utf8");
  const write = (file, value) => edits.set(file, value);
  if (!staged) {
    prepareDesktopSkills({
      read, write,
      edit(file, pairs) {
        let text = read(file);
        for (const [before, after] of pairs) {
          assert.equal(text.split(before).length, 2, "Review " + file);
          text = text.replace(before, () => after);
        }
        write(file, text);
      },
    });
  }

  // Compare against stock generation rules, including normalised text vs
  // raw bytes and package identity. The generator's CLI is never invoked.
  const generator = "config/scripts/skills/bundle-generation/generate-skill-bundle-manifest.mjs";
  const { describeFile, packageDigest } = await import(pathToFileURL(join(stage, generator)));
  const manifest = JSON.parse(read("resources/skills/current-manifest.json"));
  const ledger = JSON.parse(read("resources/skills/released-digests.json"));
  assert.equal(manifest.schemaVersion, 3);
  assert.equal(ledger.schemaVersion, 1);
  assert.deepEqual(ledger, JSON.parse(readFileSync(new URL("./released-digests.json", import.meta.url), "utf8")));
  const checked = {};
  for (const { name, sourcePath, files, packageDigest: expected } of manifest.skills) {
    assert.match(name, /^build-point-[a-z-]+$/);
    assert.equal(sourcePath, "skills/" + name);
    const text = read(sourcePath + "/SKILL.md");
    const file = describeFile("SKILL.md", Buffer.from(text), false);
    assert.deepEqual(files, [file]);
    assert.equal(expected, packageDigest(files));
    assert.ok(ledger.skills[name].includes(file.textNormalizedSha256));
    checked[name] = { text, digest: file.textNormalizedSha256, releases: ledger.skills[name] };
  }
  assert.deepEqual(Object.keys(checked).sort(), Object.keys(ledger.skills).sort());

  // smoke.mjs runs before the desktop's package install. Use the source
  // workspace exports and only the two dependencies in this project.
  const runtime = "src/packages/process-host";
  const pkg = JSON.parse(read(runtime + "/package.json"));
  const alias = {
    "#shared": join(stage, "src/shared"),
    zod: require.resolve("zod"),
  };
  for (const [key, value] of Object.entries(pkg.exports)) {
    alias[key.replace(".", pkg.name)] = join(stage, runtime, value["orca-source"]);
  }
  const fixture = mkdtempSync(join(tmpdir(), "build-point skills "));
  try {
    const { build } = require("esbuild");
    await build({
      absWorkingDir: stage,
      stdin: {
        resolveDir: stage,
        loader: "ts",
        contents: [
          "export { SKILL_HANDLERS } from './src/cli/skills/skills'",
          "export { BUNDLED_SKILL_SOURCES } from './src/main/skills/bundled-skill-install/bundled-skill-sources'",
          "export * from './src/main/skills/bundled-skill-install/bundled-skill-installation'",
          "export * as featureNames from './src/renderer/src/lib/skills/installation/agent-feature-skill-names'",
        ].join("\n"),
      },
      alias,
      tsconfigRaw: { compilerOptions: {} },
      platform: "node",
      target: "node24",
      format: "cjs",
      bundle: true,
      outfile: join(fixture, "skills.cjs"),
      plugins: [{
        name: "build-point-skills",
        setup(builder) {
          builder.onLoad({ filter: /\.ts$/ }, ({ path }) => {
            const contents = edits.get(relative(stage, path));
            if (contents) return { contents, loader: "ts" };
          });
        },
      }],
    });
    writeFileSync(join(fixture, "catalog.json"), JSON.stringify(checked));
    writeFileSync(join(fixture, "stock.md"), read("skills/orca-cli/SKILL.md"));
    execFileSync(process.execPath, [join(import.meta.dirname, "exercise.mjs")], {
      cwd: fixture,
      env: {
        PATH: "", HOME: fixture, TMPDIR: fixture, ORCA_BACKGROUND_LAUNCH: "1",
        ORCA_USER_DATA_PATH: join(fixture, "profile"), XDG_CONFIG_HOME: join(fixture, ".config"),
      },
      timeout: 25_000,
      stdio: ["ignore", "inherit", "inherit"],
    });
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [directory, mode] = process.argv.slice(2);
  if (!directory || (mode && mode !== "--staged")) {
    throw new Error("Usage: node desktop/skills/verify.mjs PINNED_SOURCE_OR_STAGE [--staged]");
  }
  await verifyDesktopSkills(directory, { staged: mode === "--staged" });
}
