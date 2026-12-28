import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import reference from "../.work/reference/room-exports.cjs";
import { compileRoom, createRoomDecoder } from "../runtime/room.mjs";
import { bot, cliCases, guest, image, message, stored, turn, unicode } from "./fixtures.mjs";
import { decode as cliOracle } from "./reference.mjs";

const bytes = readFileSync(new URL("../dist/room.wasm", import.meta.url));
const blood = compileRoom(bytes);
let fallbackCalls = 0;
function fallback(row) {
  fallbackCalls++;
  return reference.decodeBotGroupMessageRow(row);
}
const failures = [];
function unavailable(error) { failures.push(error); }
const fresh = createRoomDecoder(bytes, fallback, unavailable);
const reusable = createRoomDecoder(bytes, fallback, unavailable, { reuse: true });
const paths = [["fresh", fresh], ["reuse", reusable], ["reread", reusable]];
const totals = { preserved: 0, restored: 0, delegated: 0, referenceErrors: 0 };

// Preserve distinctions like absent vs undefined vs null. JSON round-tripping an
// expected answer here would hide the app's recovery of malformed optional fields.
function observe(decode, row) {
  try {
    return { value: decode(row) };
  } catch (error) {
    if (error instanceof SyntaxError) return { syntaxError: error.message };
    if (error.name === "ZodError") return { schemaErrors: error.issues };
    throw error;
  }
}

function compare(label, input, expectedPlan, sequence = 17) {
  const record = typeof input === "string" ? input : JSON.stringify(input);
  const row = Object.freeze({ record, sequence });
  const expected = observe(reference.decodeBotGroupMessageRow, row);
  const plan = blood.plan(record);
  if (expectedPlan !== undefined) assert.equal(plan, expectedPlan, label);
  if (!("value" in expected)) {
    totals.referenceErrors++;
    assert.equal(plan, 0, label + " must delegate rejected records");
  }
  const direct = blood.decode(record, sequence);
  assert.deepEqual(direct, plan ? expected.value : null, label + " full Blood decode");
  let last;
  for (const [path, decoder] of paths) {
    const before = fallbackCalls;
    const actual = observe(decoder, row);
    assert.equal(fallbackCalls - before, plan ? 0 : 1, label + " fallback calls on " + path);
    assert.deepEqual(actual, expected, label + " integrated decode on " + path);
    last = actual.value;
  }
  if (plan === 2) totals.restored++;
  if (plan === 1) totals.preserved++;
  if (plan === 0) totals.delegated++;
  return last;
}

after((context) => {
  assert.deepEqual(failures, [], "No decoder should have failed during replay");
  const count = totals.preserved + totals.restored + totals.delegated;
  context.diagnostic(count + " differential rows " + JSON.stringify(totals));
});

test("committed CLI cases match both the generator and the real TypeScript oracle", () => {
  const path = new URL("../blood/room/cases/cases.jsonl", import.meta.url);
  const records = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(records.map(({ id, input }) => ({ id, input })), cliCases());
  for (const { id, input, expected, exit_code } of records) {
    assert.equal(exit_code, 0, id);
    assert.equal(JSON.stringify(cliOracle(input)), expected, id);
  }
});

test("changing the author, reply or sequence cannot reuse stale state", () => {
  const pending = stored({ author: guest, turns: [turn()] });
  const first = compare("pending", pending, 2, 0);
  assert.deepEqual(first.author, guest);
  assert(!("fromChat" in first || "guestAuthor" in first));
  first.author.targets.length = 0;
  first.turns[0].reply = "changed by a reader";
  compare("another reader", pending, 2, 0);
  compare("restored backup", pending, 2, Number.MAX_SAFE_INTEGER);
  compare("new turn result", { ...pending, turns: [turn({ reply: null, outcome: "interruption" })] }, 2);
  compare("new author", message({ author: bot, fromChat: true }), 1);
  compare("guest without proxy", message({ author: guest, fromChat: true }), 1);
  compare("guest without fromChat", message({ guestAuthor: guest }), 2);
  compare("unusable proxy", { ...pending, author: { kind: "bot" } }, 0);
  compare("missing target list", { ...pending, guestAuthor: { ...guest, targets: undefined } }, 0);
  compare("forged guest role", { ...pending, guestAuthor: bot }, 0);
});

test("all pinned providers, optional fields, legacy handoffs and nested metadata", () => {
  assert(reference.BOT_AGENTS.length > 0);
  for (const agent of reference.BOT_AGENTS) {
    compare(agent, message({ turns: [turn({ agent })] }), 1);
  }
  const metadata = {
    threadId: "t", followUps: "queue", images: [image], rootRequestId: "", rootSequence: 5,
    serves: { id: "m", text: "?", from: { id: "a", name: "Atlas", operationId: "op-a" } },
    answersPerson: true, parentOperationIds: ["op-a"], requester: { id: "a", name: "Atlas", told: true },
    answeredBy: { id: "b", name: "Bridge" }, handoffs: 1, mentioned: true, pausedAfter: 2,
    fromItems: true, fromReports: true, fromChat: true, mailFollowUp: true, memorySource: "report",
    triggeredBy: { source: "job", event: "finish", actor: "test", actorId: "a", place: "room" },
    turns: [turn({
      avatarColor: "#c0ffee", avatarOutfit: "blue-2", mailbox: true, placed: true,
      workerDispatchIds: ["w"], error: "offline", failure: { code: "offline" }, revoked: true,
      reply: null, outcome: "failure", durationMs: 8, endedAt: 1008, continuedBy: "op-b",
      openerKeepsTurn: true, answer: "", handedOff: ["b"], mailed: ["b"],
    })],
  };
  compare("full row", message(metadata), 1);
  compare("guest, full row", stored({ ...metadata, author: guest }), 2);
  compare("empty strings allowed here", message({
    author: { kind: "guest", id: "", name: "", targets: [""] },
    turns: [turn({ botId: "", botName: "", sessionId: "", operationId: "", avatar: "" })],
  }), 1);
});

test("the application keeps its rich schemas and recovery rules", () => {
  const remote = {
    environmentId: "west", botId: "b", chatSessionId: "s", computer: "west", joinedAfter: 1,
    name: "Bridge", avatar: null, agent: "pi", requestId: "q", state: "sent",
    reply: { kind: "answer", text: "Arrived" },
  };
  const rich = {
    command: { name: "compact", instructions: "retain context", idle: true },
    remoteAsks: [remote],
    automationRun: { runId: "r", automation: { id: "a", name: "Launch" }, trigger: "manual", instructionsLength: 4 },
  };
  for (const [field, value] of Object.entries(rich)) {
    const actual = compare(field, stored({ author: guest, [field]: value }), 0);
    assert.deepEqual(actual[field], value);
  }
  for (const extra of [
    { frozenItems: [] }, { wokenMailed: { op: ["b"] } }, { failure: { code: "retry", params: { tries: 2 } } },
    { placed: false }, { outcome: "retired" }, { durationMs: 0.5 }, { durationMs: -1 }, { endedAt: -1 },
    { avatarColor: "#ABCDEF" }, { avatarOutfit: "" }, { avatarOutfit: "x".repeat(41) }, { mailbox: false },
    { agent: "future" }, { avatar: 0 }, { reply: false }, { botName: null }, { workerDispatchIds: [0] },
    { hidden: "new" },
  ]) {
    compare("turn " + JSON.stringify(extra), message({ turns: [turn(extra)] }), 0);
  }
  for (const extra of [
    { sequence: 5 }, { laterField: true }, { followUps: "new-mode" }, { memorySource: "" },
    { serves: { id: "m", from: { id: "a", name: "A" } } }, { requester: { id: "a" } },
    { answeredBy: { id: "b", name: "B", told: true } }, { remoteAsks: [null] }, { triggeredBy: {} },
    { handoffs: -1 }, { pausedAfter: 0 }, { images: [{ ...image, path: "" }] }, { images: [{ ...image, bytes: -1 }] },
    { createdAt: -1 }, { createdAt: 1.5 }, { rootSequence: Number.MAX_SAFE_INTEGER + 1 },
    { id: "" }, { groupId: "" }, { threadId: "" }, { author: { kind: "owner", name: "unexpected" } },
    { author: { kind: "visitor" } }, { text: null }, { turns: [{}] }, { turns: [null] },
  ]) {
    compare("message " + JSON.stringify(extra), message(extra), 0);
  }
  for (const key of Object.keys(message())) {
    compare("missing " + key, message({ [key]: undefined }), 0);
  }
  for (const key of Object.keys(turn())) {
    compare("missing turn " + key, message({ turns: [turn({ [key]: undefined })] }), 0);
  }
});

test("misspelled optional keys are sanitized only by the app reference", () => {
  // Two fresh inputs found by Blood Anything, seed 42.
  const failed = compare("typo inside a turn", message({ turns: [turn({
    errZor: "Unavailable", failure: { code: "offline" }, outcome: "failure",
  })] }), 0, 8);
  assert.equal(failed.turns[0].failure.code, "offline");
  assert(!("errZor" in failed.turns[0]));
  const note = compare("typo in guest metadata", message({
    uestAuthor: { kind: "guMira", targets: [false] },
  }), 0, 12);
  assert.deepEqual(note.author, { kind: "owner" });
  assert(!("uestAuthor" in note));
});

test("legacy authors keep the serialized identity used for handoff deduplication", () => {
  const legacy = { name: bot.name, kind: bot.kind, id: bot.id };
  const current = compare("legacy bot key order", message({ author: legacy }), 0);
  assert.equal(JSON.stringify(current.author), JSON.stringify(bot));
  const reordered = { id: guest.id, kind: guest.kind, name: guest.name, targets: guest.targets };
  const recovered = compare("legacy guest key order", message({ guestAuthor: reordered }), 0);
  assert.equal(JSON.stringify(recovered.author), JSON.stringify(guest));
});

test("UTF-8, escaped keys, duplicate fields and malformed input", () => {
  const raw = JSON.stringify(stored({ author: guest, turns: [turn()], text: unicode }));
  compare("whitespace", " \r\n" + JSON.stringify(JSON.parse(raw), null, 2) + "\t", 2);
  compare("escaped keys", raw.replace('"id"', '"\\u0069d"').replace('"kind"', '"k\\u0069nd"'), 2);
  compare("escaped emoji", raw.replace("🌒", "\\ud83c\\udf12"), 2);
  compare("escaped lone surrogate", raw.replace("🌒", "\\ud800"));
  compare("literal lone surrogate", raw.replace("🌒", "\ud800"), 0);
  for (const [id, invalid] of Object.entries({
    duplicate: raw.replace('"id":"m"', '"id":"m","id":"n"'),
    alias: raw.replace('"id":"m"', '"id":"m","\\u0069d":"n"'),
    proxyKind: raw.replace('"kind":"bot"', '"kind":"owner","kind":"bot"'),
    targets: raw.replace('"targets":', '"targets":[],"targets":'),
    turn: raw.replace('"agent":', '"agent":"pi","agent":'),
    integerOverflow: raw.replace("1000", "18446744073709551616"),
    exponent: raw.replace("1000", "1e3"),
    negativeZero: raw.replace("1000", "-0"),
    leadingZero: raw.replace("1000", "00"),
    invalidEscape: raw.replace("雪", "\\x01"),
    literalControl: raw.replace("雪", "\x01"),
    extraDocument: raw + " {}",
    trailingComma: raw.slice(0, -1) + ",}",
    nonObject: "[true]",
    absent: "null",
  })) compare(id, invalid, 0);
  for (let index = 0; index < raw.length; index++) {
    compare("truncated at UTF-16 offset " + index, raw.slice(0, index), 0);
  }
  compare("valid after refusals", raw, 2);
});

test("byte and turn boundaries do not truncate a reply or lose the next row", () => {
  const base = stored({ author: guest, text: "" });
  const available = 2 ** 20 - Buffer.byteLength(JSON.stringify(base));
  const text = "雪".repeat(Math.floor(available / 3)) + "x".repeat(available % 3);
  compare("exactly 1 MiB", { ...base, text }, 2);
  compare("one byte over", { ...base, text: text + "!" }, 0);
  compare("too many code units", { ...base, text: "x".repeat(2 ** 20) }, 0);
  const turns = Array.from({ length: 32 }, (_, i) => turn({ operationId: "op-" + i }));
  compare("32 turns", message({ turns }), 1);
  compare("33 turns", message({ turns: [...turns, turn()] }), 0);
  compare("small after large", base, 2);
});

test("seeded synthetic histories and single-character edits agree with the oracle", () => {
  const stress = process.env.BP_PARITY_STRESS === "1";
  const rounds = stress ? 16384 : 512;
  let seed = stress ? 0x872acca9 : 0xbee5;
  function pick(list) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return list[Math.floor((seed / 2 ** 32) * list.length)];
  }
  const reversed = object => Object.fromEntries(Object.entries(object).reverse());
  const texts = ["", "line one\nline two", unicode, '"}]}', " ".repeat(77), "x".repeat(1024)];
  const outcomes = ["success", "failure", "cancellation", "superseded", "interruption", "unconfirmed"];
  for (let sequence = 1; sequence <= rounds; sequence++) {
    const author = pick([{ kind: "owner" }, bot, guest]);
    const turns = Array.from({ length: pick([0, 1, 2, 3]) }, (_, i) => {
      const entry = turn({
        operationId: "op-" + sequence + "-" + i, agent: pick(reference.BOT_AGENTS),
        avatar: pick([null, "a"]), avatarOutfit: pick([undefined, "amber-1", null]),
        reply: pick([undefined, null, pick(texts)]), outcome: pick([...outcomes, undefined]),
        workerDispatchIds: pick([undefined, [], ["job"]]),
      });
      return pick([entry, reversed(entry)]);
    });
    const data = stored({
      id: "message-" + (sequence % 7), author, text: pick(texts), turns,
      images: pick([undefined, [], [image]]), threadId: pick([undefined, "review"]),
      followUps: pick([undefined, "queue", "steer"]), createdAt: sequence,
    });
    const record = JSON.stringify(pick([data, reversed(data)]), null, pick([0, 2]));
    compare("generated " + sequence, record, author.kind === "guest" ? 2 : 1, sequence);
    // Deleting a character can keep a row valid, change its meaning or break it.
    // Let the actual app decide which happened.
    const index = pick([0, record.length - 1, Math.floor(record.length / 2), sequence % record.length]);
    compare("edited " + sequence, record.slice(0, index) + record.slice(index + 1), undefined, sequence);
  }
});
