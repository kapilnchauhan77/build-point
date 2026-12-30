// Use the same source, web assets and CLI for the desktop and managed SSH hosts.
// Only native target files and unmodified dependencies come from the pinned release.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, copyFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const stage = process.env.BUILD_POINT_STAGE;
assert.equal(root, join(stage, "source"));
const require = createRequire(join(root, "package.json"));
const file = (name) => pathToFileURL(resolve(name)).href;
const scripts = "config/scripts/orcad-distribution/";
const { buildOrcadNodeJavaScript } = await import(file(scripts + "server-bundle/orcad-node-javascript.mjs"));
const { readOrcadMobileWebAssetFilenames } = await import(file(scripts + "server-bundle/orcad-mobile-web-bundle.mjs"));
const { orcadTemplateCommonFilenames, ORCAD_MOBILE_WEB_DIR } = await import(
  file("src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts")
);
const output = join(root, "out/build-point-server");
const js = join(stage, "server-build");
assert(!existsSync(output) && !existsSync(js), "Expected a clean server build");
mkdirSync(join(js, "out/cli"), { recursive: true });
await buildOrcadNodeJavaScript(js);
const common = orcadTemplateCommonFilenames(readOrcadMobileWebAssetFilenames(root));
const serverFiles = common.filter((name) =>
  /^[\w.-]+\.js$/.test(name) || name === "out/cli/index.js" || name === "out/package.json"
);
for (const required of ["orcad-server.js", "orcad-boot.js", "orcad.js", "daemon-entry.js",
                         "out/package.json", "out/cli/index.js"]) assert(serverFiles.includes(required));
const meta = require("./out/package.json");
const server = JSON.parse(readFileSync(join(js, "out/package.json"), "utf8"));
assert.equal(server.version, meta.version);
assert.equal(server.commit, meta.commit);
const digest = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const hashes = {};
for (const name of serverFiles) {
  const destination = join(output, "code", name);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(js, name), destination);
  hashes[name] = digest(destination);
}
const mobile = {};
for (const name of common.filter((name) => name.startsWith(ORCAD_MOBILE_WEB_DIR + "/"))) {
  mobile[name] = digest(join(root, name));
}
assert(mobile["out/mobile-web/index.html"]);
writeFileSync(join(output, "manifest.json"), JSON.stringify({ hashes, mobile }) + "\n");

// Run the pinned verifier on each final installation, including compacted files
// that share the application's libraries, mobile web page or browser executable.
const verifier = scripts + "template/verify-packaged-orcad-template.cjs";
await require("esbuild").build({
  stdin: {
    contents: 'const {verifyPackagedOrcadTemplate} = require("./' + verifier +
      '"); verifyPackagedOrcadTemplate(process.argv[2]);',
    resolveDir: root,
  },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: join(output, "verify.cjs"),
});
console.log("Built", serverFiles.length, "remote server files and verified", Object.keys(mobile).length, "mobile files");
