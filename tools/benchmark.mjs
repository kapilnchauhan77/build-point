// Reuse the synthetic mixed and code-heavy workloads from the original cost estimate.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import reference from "../.work/reference/room-exports.cjs";
import { compileRoom, createRoomDecoder, reuseValidatedRows } from "../runtime/room.mjs";

const {
  BOT_GROUP_ROOM_READ,
  RoomVisit,
  ddl,
  decodeBotGroupMessageRow,
  encodeMessage,
  presentPage,
  revision,
  splitFences,
} = reference;
const args = process.argv.slice(2);
assert(
  !args.length || (args.length === 1 && args[0] === "--quick"),
  "Usage: node tools/benchmark.mjs [--quick]",
);
const quick = args.includes("--quick");
// Each set of four orders puts each arm in every position and every ordered
// pair adjacent exactly once, balancing both placement and carryover.
const engines = ["typescript", "blood", "typescriptReuse", "bloodReuse"];
const orders = [
  ["typescript", "blood", "bloodReuse", "typescriptReuse"],
  ["blood", "typescriptReuse", "typescript", "bloodReuse"],
  ["typescriptReuse", "bloodReuse", "blood", "typescript"],
  ["bloodReuse", "typescript", "typescriptReuse", "blood"],
  ["typescript", "typescriptReuse", "bloodReuse", "blood"],
  ["typescriptReuse", "blood", "typescript", "bloodReuse"],
  ["blood", "bloodReuse", "typescriptReuse", "typescript"],
  ["bloodReuse", "typescript", "blood", "typescriptReuse"],
].slice(0, quick ? 4 : 8);
const rounds = orders.length;
const period = 24;
const blockPages = 8;
const warmup = quick ? period : 5 * period;
const wasm = readFileSync(new URL("../dist/room.wasm", import.meta.url));
const groupId = "synthetic";
const historyRows = 192;
const pageSize = 41;
const actors = [
  { id: "scout", name: "Scout" },
  { id: "forge", name: "Forge" },
];
const groups = { runtime: { parts: { bots: { records: { list: () => actors } } } } };
const group = { name: "Release review", members: actors.map(({ id }) => ({ botId: id })) };
const visitor = { id: "simulated", role: "viewer", name: "Peer", online: true, expiresAt: 2e12 };
const attachment =
  "/tmp/room/agent-session-attachments/efbe9fec-5c18-4332-92b0-92c320f7759b/sample.txt";
const fence = String.fromCharCode(96).repeat(3);

function seed(db, mode, disjoint, pages) {
  const rowCount = disjoint ? (period + warmup + pages * rounds) * pageSize : historyRows;
  db.exec(ddl);
  const insert = db.prepare("INSERT INTO bot_group_messages (id,group_id,record) VALUES (?,?,?)");
  const codeBlock = [
    fence + "ts",
    ...Array.from(
      { length: mode === "code" ? 56 : 17 },
      (_, i) => "export const stage" + i + " = update(input, " + i + ")",
    ),
    fence,
  ].join("\n");
  db.exec("BEGIN");
  for (let i = 1; i <= rowCount; i++) {
    const guest = i % 2 === 0;
    const note = i % 7 === 0;
    const author = guest
      ? { kind: "guest", id: "peer", name: "Peer", targets: note ? [] : actors.map((a) => a.id) }
      : { kind: "owner" };
    const text = note
      ? "Team note " + i + " • ready for review"
      : "Check the ordering for change " +
        i +
        ". " +
        (i % 9 === 0 ? attachment : "Keep prior results.");
    const turns = note
      ? []
      : actors.map((a, j) => {
          const turn = {
            operationId: a.id + "-" + i,
            botId: a.id,
            botName: a.name,
            agent: j ? "codex" : "claude",
            sessionId: a.id + "-session",
            avatar: null,
          };
          if (i % 13 === 0 && j) return { ...turn, outcome: "interruption" };
          if (i % 19 === 0 && !j) return turn;
          const code = mode === "code" || (i + j) % 5 === 0;
          return {
            ...turn,
            reply:
              "Checked change " +
              i +
              " for " +
              a.name +
              ". The replay and its CLI agree.\n" +
              (code ? codeBlock : "All 80 dependency graphs passed.") +
              (i % 11 === 0 ? "\nSee " + attachment : ""),
          };
        });
    const inThread = disjoint ? Math.floor((i - 1) / pageSize) % 2 === 1 : i % 3 === 0;
    const row = {
      id: "m" + i,
      groupId,
      author,
      text,
      createdAt: 1.8e12 + i * 1000,
      turns,
      ...(inThread ? { threadId: "review" } : {}),
    };
    insert.run(row.id, groupId, encodeMessage(row));
  }
  db.exec("COMMIT");
  const plan = db
    .prepare("EXPLAIN QUERY PLAN " + BOT_GROUP_ROOM_READ)
    .all(groupId, Number.MAX_SAFE_INTEGER, "", pageSize)
    .map((a) => a.detail);
  assert(plan.some((s) => s.includes("bot_group_messages_")));
  return codeBlock;
}

function readPage({ db, disjoint }, step, decode) {
  const start = performance.now();
  const before = disjoint ? (step + 1) * pageSize + 1 : historyRows - (step % period) + 1;
  const req = RoomVisit.parse({ kind: "read", before });
  const threadId = step % 2 ? "review" : undefined;
  const rows = db
    .prepare(BOT_GROUP_ROOM_READ)
    .all(groupId, req.before, threadId ?? "", pageSize)
    .toReversed();
  const beforeDecode = performance.now();
  const messages = rows.map(decode);
  const afterDecode = performance.now();
  const page = presentPage(groups, group, { threadId }, messages);
  const version = createHash("sha256").update(JSON.stringify(page)).digest("hex");
  const response = JSON.stringify({ viewer: visitor, online: ["Peer"], version, page });
  const parsed = JSON.parse(response);
  let blocks = 0;
  for (const line of parsed.page.lines) {
    blocks += splitFences(line.text).length;
    for (const reply of line.replies) if (reply.text) blocks += splitFences(reply.text).length;
  }
  const end = performance.now();
  return {
    decodeMs: afterDecode - beforeDecode,
    replayMs: end - start,
    rows,
    messages,
    threadId,
    req,
    response,
    parsed,
    blocks,
  };
}

function checkPages(context, codeBlock, decoders) {
  const room = compileRoom(wasm);
  const all = context.db
    .prepare("SELECT sequence,record FROM bot_group_messages ORDER BY sequence LIMIT ?")
    .all(historyRows);
  assert.equal(all.length, historyRows);
  for (const row of all) {
    const expected = decodeBotGroupMessageRow(row);
    assert.equal(room.plan(row.record), expected.author.kind === "guest" ? 2 : 1);
    assert.deepEqual(room.decode(row.record, row.sequence), expected);
    for (const name of engines.slice(1)) assert.deepEqual(decoders[name](row), expected);
  }
  // No caller may change a later reader's identity, targets or replies.
  const guest = all[1];
  for (const decode of [decoders.typescriptReuse, decoders.bloodReuse]) {
    decode(guest);
    const copy = decode(guest);
    copy.author.targets.length = 0;
    copy.turns[0].botName = "changed by caller";
    assert.deepEqual(decode(guest), decodeBotGroupMessageRow(guest));
  }
  for (let step = 0; step < period; step++) {
    const baseline = readPage(context, step, decodeBotGroupMessageRow);
    for (const name of engines.slice(1)) {
      const candidate = readPage(context, step, decoders[name]);
      assert.equal(candidate.response, baseline.response);
      assert.equal(candidate.blocks, baseline.blocks);
      assert.deepEqual(candidate.messages, baseline.messages);
    }
    const {
      rows,
      messages,
      threadId,
      req,
      parsed: { page },
      response,
    } = baseline;
    assert.equal(rows.length, pageSize);
    assert.equal(page.lines.length, 40);
    assert.equal(page.before, rows[1].sequence);
    assert.equal(page.agents.length, 2);
    assert(messages.every((m) => m.threadId === threadId && m.sequence < req.before));
    assert(!response.includes("agent-session-attachments/"));
    assert(!response.includes("operationId") && !response.includes("sessionId"));
    assert(response.includes("[attachment]") && response.includes('"interrupted"'));
    for (const [index, line] of page.lines.entries()) {
      const record = messages[index + 1];
      assert.equal(line.sequence, record.sequence);
      assert.equal(line.speaker, record.author.kind === "owner" ? "host" : "guest");
      assert.equal(line.text, record.text.replace(attachment, "[attachment]"));
      assert.equal(line.replies.length, record.turns.length);
      for (const [j, reply] of line.replies.entries()) {
        const turn = record.turns[j];
        assert.equal(reply.name, turn.botName);
        assert.equal(
          reply.status,
          turn.outcome === "interruption" ? "interrupted" : turn.reply ? "completed" : "pending",
        );
        assert.equal(reply.text, turn.reply?.replace(attachment, "[attachment]") ?? null);
        if (turn.reply?.includes(fence)) {
          const pieces = splitFences(reply.text);
          assert.equal(pieces[1].text, codeBlock.split("\n").slice(1, -1).join("\n"));
        }
      }
    }
  }
}

function summary(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  const total = values.reduce((a, b) => a + b, 0);
  return {
    total,
    mean: total / values.length,
    median: (sorted[Math.floor(middle)] + sorted[Math.ceil(middle) - 1]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

function sample(context, start, count, decode) {
  const decodeMs = [];
  const replayMs = [];
  const checksum = createHash("sha256");
  let blocks = 0;
  for (let step = start; step < start + count; step++) {
    const read = readPage(context, step, decode);
    assert.equal(read.rows.length, pageSize);
    if (context.disjoint) {
      assert.equal(read.rows[0].sequence, step * pageSize + 1);
      assert.equal(read.rows.at(-1).sequence, (step + 1) * pageSize);
    }
    decodeMs.push(read.decodeMs);
    replayMs.push(read.replayMs);
    checksum.update(read.parsed.version);
    blocks += read.blocks;
  }
  return { decodeMs, replayMs, checksum: checksum.digest("hex"), blocks };
}

function compare(db, mode, disjoint) {
  const context = { db, disjoint };
  const pages = quick ? period : disjoint ? 48 : mode === "code" ? 240 : 400;
  const codeBlock = seed(db, mode, disjoint, pages);
  const fallbacks = { blood: 0, bloodReuse: 0 };
  const candidate = (name) =>
    createRoomDecoder(
      wasm,
      (row) => {
        fallbacks[name]++;
        return decodeBotGroupMessageRow(row);
      },
      (error) => {
        throw error;
      },
      { reuse: name === "bloodReuse" },
    );
  const decoders = {
    typescript: decodeBotGroupMessageRow,
    blood: candidate("blood"),
    typescriptReuse: reuseValidatedRows(decodeBotGroupMessageRow),
    bloodReuse: candidate("bloodReuse"),
  };
  checkPages(context, codeBlock, decoders);
  assert.deepEqual(fallbacks, { blood: 0, bloodReuse: 0 });
  for (const decode of Object.values(decoders))
    sample(context, disjoint ? period : 0, warmup, decode);
  fallbacks.blood = fallbacks.bloodReuse = 0;
  const trials = [];
  const times = Object.fromEntries(engines.map((name) => [name, { decodeMs: [], replayMs: [] }]));
  for (const [round, order] of orders.entries()) {
    const start = round * pages + (disjoint ? period + warmup : 0);
    // Short paired blocks damp changes in machine load within a round.
    for (let offset = 0; offset < pages; offset += blockPages) {
      const checksums = new Set();
      const blocks = new Set();
      const count = Math.min(blockPages, pages - offset);
      for (const name of order) {
        const result = sample(context, start + offset, count, decoders[name]);
        checksums.add(result.checksum);
        blocks.add(result.blocks);
        for (const key of ["decodeMs", "replayMs"]) times[name][key].push(...result[key]);
      }
      assert.equal(checksums.size, 1, "Page versions differ");
      assert.equal(blocks.size, 1, "Guest code block counts differ");
    }
    const trial = { order };
    for (const name of order) {
      trial[name] = {
        decodeMs: summary(times[name].decodeMs.slice(-pages)).mean,
        replayMs: summary(times[name].replayMs.slice(-pages)).mean,
      };
    }
    trials.push(trial);
  }
  function phase(key) {
    function paired(baseline, candidate) {
      const ratios = trials.map((t) => t[baseline][key] / t[candidate][key]);
      return { speedup: summary(ratios).median, wins: ratios.filter((x) => x > 1).length };
    }
    const stats = { typescript: summary(times.typescript[key]) };
    for (const name of engines.slice(1)) {
      const { speedup, wins } = paired("typescript", name);
      stats[name] = { ...summary(times[name][key]), pairedSpeedup: speedup, wins };
    }
    const matched = paired("typescriptReuse", "bloodReuse");
    stats.bloodReuse.matchedSpeedup = matched.speedup;
    stats.bloodReuse.matchedWins = matched.wins;
    stats.bloodReuse.reuseSpeedup = paired("blood", "bloodReuse").speedup;
    return stats;
  }
  return {
    mode,
    disjoint,
    pagesPerRound: pages,
    rowsPerEngine: pages * rounds * pageSize,
    fallbacks,
    decodeMs: phase("decodeMs"),
    replayMs: phase("replayMs"),
    trials,
  };
}

const report = {
  revision,
  node: process.version,
  v8: process.versions.v8,
  sqlite: process.versions.sqlite,
  platform: process.platform,
  arch: process.arch,
  cpu: cpus()[0]?.model,
  wasmSha256: createHash("sha256").update(wasm).digest("hex"),
  quick,
  rounds,
  blockPages,
  warmupPagesPerEngine: warmup,
  workloads: [],
};
for (const disjoint of [false, true]) {
  for (const mode of ["mixed", "code"]) {
    const db = new DatabaseSync(":memory:");
    try {
      const results = compare(db, mode, disjoint);
      report.workloads.push(results);
      const { fallbacks } = results;
      console.log(
        mode,
        disjoint ? "disjoint" : "warm overlap",
        results.rowsPerEngine,
        "rows per engine, fallbacks",
        fallbacks.blood,
        "(Blood)",
        fallbacks.bloodReuse,
        "(Blood+reuse)",
      );
      for (const key of ["decodeMs", "replayMs"]) {
        const { typescript, blood, typescriptReuse, bloodReuse } = results[key];
        console.log(
          " ",
          key,
          "mean",
          "TS",
          typescript.mean.toFixed(3),
          "Blood",
          blood.mean.toFixed(3),
          "TS+reuse",
          typescriptReuse.mean.toFixed(3),
          "Blood+reuse",
          bloodReuse.mean.toFixed(3),
        );
        console.log(
          "   Blood vs TS",
          blood.pairedSpeedup.toFixed(2) + "×",
          "with reuse on both",
          bloodReuse.matchedSpeedup.toFixed(2) + "×",
          "Blood+reuse vs plain TS",
          bloodReuse.pairedSpeedup.toFixed(2) + "×",
        );
      }
    } finally {
      db.close();
    }
  }
}
const output = new URL("../.work/benchmark/", import.meta.url);
const file = quick ? "quick.json" : "results.json";
mkdirSync(output, { recursive: true });
writeFileSync(new URL(file, output), JSON.stringify(report, null, 2) + "\n");
console.log("Results saved to .work/benchmark/" + file);
