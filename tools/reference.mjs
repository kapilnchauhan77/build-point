// Build a read-only compatibility oracle from the exact Kapil Code TypeScript sources.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const revision = "374d6ec20f99d31fa998c1b15df45f8460bf9ad4";
const expected = "b3edd6e53422f1f58493fdb07327716d8269a772d656a3f62827fc8bbd75ca37";
assert(process.argv.length === 3, "Usage: node tools/reference.mjs /path/to/orca");
const root = realpathSync(process.argv[2]);
const project = fileURLToPath(new URL("../", import.meta.url));
const out = join(project, ".work/reference");
const deps = [project, out, root].find((dir) =>
  ["esbuild", "zod"].every((name) => existsSync(join(dir, "node_modules", name, "package.json"))),
);
assert(deps, "Install the two reference dependencies. See docs/benchmark.md.");
const load = createRequire(join(deps, "package.json"));
const esbuild = load("esbuild");
const zod = load("zod/package.json");
assert.equal(esbuild.version, "0.28.2");
assert.equal(zod.version, "4.6.7");
const groups = "src/main/bots/groups/";
const db = "src/main/runtime/orchestration/db/bot-groups/";
const sources = new Map();

function read(file) {
  const code = readFileSync(join(root, file), "utf8").replaceAll("\r\n", "\n");
  sources.set(file, code);
  return code;
}

function before(code, end) {
  const index = code.indexOf(end);
  assert(index > 0, end);
  return code.slice(0, index);
}

function section(code, first, end) {
  const index = code.indexOf(first);
  assert(index >= 0, first);
  return before(code.slice(index), end);
}

const sql = read(db + "bot-group-store-db.ts");
const ddl = [
  "CREATE TABLE IF NOT EXISTS bot_group_messages (",
  "CREATE INDEX IF NOT EXISTS bot_group_messages_room ",
  "CREATE INDEX IF NOT EXISTS bot_group_messages_thread",
]
  .map((prefix) => section(sql, prefix, ";") + ";")
  .join("\n");

// Export internal functions in memory and omit Electron-only dependencies.
const excerpts = {
  [groups + "bot-group-sharing.ts"]: (s) =>
    before(s, "const hash =") +
    section(s, "function replyStatus(", "export async function visitRoom(") +
    "\nexport { presentPage };",
  [groups + "bot-group-member-chat-names.ts"]: (s) =>
    section(s, "export function botGroupRoomTitle(", "/** Names every member"),
  [groups + "bot-group-turn-rows.ts"]: (s) => before(s, "/** One turn's journal rows"),
  "src/renderer/src/web/room/RoomText.tsx": (s) =>
    section(s, "function splitFences(", "function MessageBlock(") + "\nexport { splitFences };",
  [db + "bot-group-messages-db.ts"]: (s) =>
    before(s, "export class BotGroupMessageStore") + "\nexport { encodeMessage };",
};

const result = await esbuild.build({
  absWorkingDir: root,
  platform: "node",
  target: "node22",
  format: "cjs",
  bundle: true,
  treeShaking: true,
  write: false,
  alias: {
    zod: join(dirname(load.resolve("zod/package.json")), "index.js"),
    "#shared": join(root, "src/shared"),
  },
  stdin: {
    loader: "ts",
    sourcefile: "room-exports.ts",
    resolveDir: root,
    contents: [
      'export { presentPage } from "./' + groups + 'bot-group-sharing";',
      'export { decodeBotGroupMessageRow, encodeMessage } from "./' +
        db +
        'bot-group-messages-db";',
      'export { BOT_GROUP_ROOM_READ } from "./' + db + 'bot-group-room-read";',
      'export { RoomVisit } from "./src/shared/bots/groups/bot-group-sharing";',
      'export { BOT_AGENTS } from "./src/shared/bots/core/bot-agents";',
      'export { splitFences } from "./src/renderer/src/web/room/RoomText";',
      "export const ddl = " + JSON.stringify(ddl) + ";",
      "export const revision = " + JSON.stringify(revision) + ";",
    ].join("\n"),
  },
  plugins: [
    {
      name: "room-reference",
      setup(build) {
        build.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
          const file = relative(root, path).split(sep).join("/");
          assert(file.startsWith("src/"), "Unexpected TypeScript source " + file);
          const code = read(file);
          const contents = Object.hasOwn(excerpts, file) ? excerpts[file](code) : code;
          return {
            contents,
            loader: file.endsWith("tsx") ? "tsx" : "ts",
            resolveDir: dirname(path),
          };
        });
      },
    },
  ],
});

const files = [...sources.keys()].sort();
const hash = createHash("sha256");
for (const file of files) hash.update(file).update("\0").update(sources.get(file)).update("\0");
const digest = hash.digest("hex");
assert.equal(digest, expected, "Reference sources differ from " + revision);
const manifest = { revision, digest, esbuild: esbuild.version, zod: zod.version, files };
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "sources.json"), JSON.stringify(manifest, null, 2) + "\n");
const temporary = join(out, "room-" + process.pid + ".cjs");
writeFileSync(temporary, result.outputFiles[0].contents);
renameSync(temporary, join(out, "room-exports.cjs"));
console.log("Built the reference from", files.length, "files at", revision);
