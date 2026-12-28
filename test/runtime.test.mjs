import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compileRoom, createRoomDecoder, reuseValidatedRows } from "../runtime/room.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const bytes = read("../dist/room.wasm");
const cli = fileURLToPath(new URL("../blood/room/target/room", import.meta.url));
const cases = read("../blood/room/cases/cases.jsonl").toString().trim().split("\n").map(JSON.parse);
const example = {
  id: "m", groupId: "r", author: { kind: "owner" }, text: "hello", createdAt: 1, turns: [],
};
const row = (updates = {}, sequence = 1) => ({ record: JSON.stringify({ ...example, ...updates }), sequence });
function unexpected() { assert.fail("The validated fast path should have handled this row"); }

// Replace individual exports while keeping the actual module, memory and allocator.
function overrideExports(context, overrides) {
  const Instance = WebAssembly.Instance;
  context.mock.method(WebAssembly, "Instance", function (...args) {
    const { exports } = new Instance(...args);
    return { exports: { ...exports, ...overrides(exports) } };
  });
}

test("the compiled module has no ambient capabilities", () => {
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
});

test("native CLI matches the original decoder byte for byte", {
  skip: process.env.BP_WASM_ONLY === "1" && "explicit WebAssembly-only run",
}, () => {
  assert.ok(cases.length >= 20);
  for (const { id, input, expected, exit_code } of cases) {
    const result = spawnSync(cli, [], { input, encoding: "utf8", timeout: 3000 });
    assert.ifError(result.error);
    assert.equal(result.status, exit_code, id + " " + result.stderr);
    assert.equal(result.stdout, expected, id);
  }
  const oversized = spawnSync(cli, [], {
    input: " ".repeat((1 << 20) + 129), encoding: "utf8", timeout: 5000,
  });
  assert.ifError(oversized.error);
  assert.equal(oversized.status, 1);
  assert.equal(oversized.stdout, "");
});

test("both WebAssembly entry points match recorded rows", () => {
  const room = compileRoom(bytes);
  const decode = createRoomDecoder(bytes, () => null, unexpected);
  for (const { id, input, expected } of cases) {
    let pair;
    try { pair = JSON.parse(input); } catch { continue; }
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [sequence, value] = pair;
    const record = JSON.stringify(value);
    const want = JSON.parse(expected);
    assert.deepEqual(room.decode(record, sequence), want, id);
    assert.deepEqual(decode({ record, sequence }), want, id);
    if (want) assert.equal(room.plan(record), value.guestAuthor ? 2 : 1, id);
  }
});

test("a missing or damaged module falls back once and preserves the original error", () => {
  const marker = new Error("reference failure");
  let diagnoses = 0;
  const decode = createRoomDecoder(new Uint8Array(), () => { throw marker; }, () => { diagnoses++; });
  assert.throws(() => decode(row()), (error) => error === marker);
  assert.throws(() => decode(row()), (error) => error === marker);
  assert.equal(diagnoses, 1);
});

test("a failed diagnostic cannot replace the original decoder or its error", async () => {
  const input = row();
  const marker = new Error("original failure");
  for (const report of [
    () => { throw new Error("logger failed"); },
    async () => { throw new Error("async logger failed"); },
  ]) {
    const decode = createRoomDecoder(new Uint8Array(), (value) => {
      assert.equal(value, input);
      throw marker;
    }, report);
    assert.throws(() => decode(input), (error) => error === marker);
  }
  // Give unhandled promise rejections a chance to surface in the test runner.
  await new Promise((resolve) => setImmediate(resolve));
});

test("a trap retires the module and drops previously reused rows", (context) => {
  const trap = new WebAssembly.RuntimeError("trap");
  let calls = 0;
  overrideExports(context, (wasm) => ({
    bp_plan(...args) {
      if (++calls === 3) throw trap;
      return wasm.bp_plan(...args);
    },
  }));
  const reports = [];
  const decode = createRoomDecoder(bytes, (input) => input, (error) => {
    reports.push(error);
    throw new Error("logging failed");
  }, { reuse: true });
  const first = row();
  for (let i = 0; i < 3; i++) assert.equal(decode(first).text, example.text);
  const second = row({ text: "next" }, 2);
  assert.equal(decode(second), second);
  assert.equal(decode(first), first);
  assert.deepEqual(reports, [trap]);
  assert.equal(calls, 3);
});

test("inconsistent plans and invalid scratch allocations disable the module", (context) => {
  let broken;
  overrideExports(context, (wasm) => broken(wasm));
  for (broken of [
    () => ({ bp_plan: () => -1 }),
    () => ({ bp_plan: () => 2 }), // This row has no stored guest.
    (wasm) => ({ blood_alloc: () => wasm.memory.buffer.byteLength - 16 }),
    () => ({ blood_alloc: () => 0 }),
  ]) {
    const reports = [];
    const decode = createRoomDecoder(bytes, (input) => input, (error) => reports.push(error));
    const input = row();
    assert.equal(decode(input), input);
    assert.equal(decode(input), input);
    assert.equal(reports.length, 1);
    assert(reports[0] instanceof Error);
  }
});

test("unsupported rows reach the reference exactly once and unchanged", () => {
  const calls = [];
  const decode = createRoomDecoder(bytes, (input) => { calls.push(input); return input; }, unexpected);
  const rows = [
    null,
    { record: false, sequence: 1 },
    { record: "{", sequence: 1 },
    row({ transcriptV2: { kind: "NEW" } }),
    row({ author: { kind: "owner", name: "unexpected" } }),
    row({ turns: [{ frozenItems: [] }] }),
    row({}, 2n), row({}, "1"), row({}, Number.MAX_SAFE_INTEGER + 1), row({}, -0),
    { record: row().record.replace("hello", "\uD800"), sequence: 1 },
    { record: row().record.replace("hello", "🌟".repeat(262144)), sequence: 1 },
  ];
  for (const input of rows) assert.equal(decode(input), input);
  assert.deepEqual(calls, rows);
  assert.equal(decode(row()).text, "hello");
});

test("growth, interleaving and UTF-8 boundaries preserve memory across calls", () => {
  const room = compileRoom(bytes);
  const text = "🐚雪".repeat(140000);
  const big = row({ text });
  const small = row();
  const atLimit = row({ text: "x".repeat((1 << 20) - row({ text: "" }).record.length) });
  assert.equal(room.plan(atLimit.record), 1);
  assert.equal(room.plan(atLimit.record + " "), 0);
  assert.equal(room.decode(atLimit.record, 0).text.length, JSON.parse(atLimit.record).text.length);
  for (let i = 1; i <= 4; i++) {
    assert.equal(room.plan(big.record), 1);
    assert.deepEqual(room.decode(big.record, i), { ...example, text, sequence: i });
    assert.deepEqual(room.decode(small.record, i), { ...example, sequence: i });
    assert.equal(room.plan(""), 0);
  }
});

test("scratch space does not retain a row after a decode, refusal, partial write or trap", (context) => {
  let memory;
  let ptr;
  let trap = false;
  overrideExports(context, (wasm) => {
    memory = wasm.memory;
    return {
      blood_alloc(...args) {
        ptr = wasm.blood_alloc(...args);
        return ptr;
      },
      bp_plan(...args) {
        if (!trap) return wasm.bp_plan(...args);
        memory.grow(1);
        throw new WebAssembly.RuntimeError("trap after growth");
      },
      bp_decode(...args) {
        if (!trap) return wasm.bp_decode(...args);
        new Uint8Array(memory.buffer, args[3], 8).fill(0x55);
        throw new WebAssembly.RuntimeError("partial output");
      },
    };
  });
  function erased(length) {
    assert(new Uint8Array(memory.buffer, ptr, length).every((byte) => byte === 0));
  }
  const room = compileRoom(bytes);
  const { record } = row();
  const output = room.decode(record, 1);
  erased(record.length + JSON.stringify(output).length);
  assert.equal(room.plan(record), 1);
  erased(record.length);
  assert.equal(room.plan(record + "!"), 0);
  erased(record.length + 1);
  assert.equal(room.plan("雪".repeat(350_000)), 0);
  erased(1_048_575);
  trap = true;
  assert.throws(() => room.plan(record), WebAssembly.RuntimeError);
  erased(record.length);
  assert.throws(() => room.decode(record, 1), WebAssembly.RuntimeError);
  erased(record.length + 8);
});

test("repeated reads never share mutable results or stale authors, replies or sequences", () => {
  const decode = createRoomDecoder(bytes, () => "fallback", unexpected, { reuse: true });
  const guest = { kind: "guest", id: "g", name: "Mira", targets: ["a"] };
  const saved = row({
    author: { kind: "bot", id: "guest:g", name: "Guest" },
    guestAuthor: guest, fromChat: true,
  });
  const read = decode(saved);
  read.author.targets.push("tampered");
  read.turns.push({});
  assert.deepEqual(decode(saved), { ...example, author: guest, sequence: 1 });
  assert.equal(decode(row({ extra: 1 })), "fallback");
  assert.deepEqual(decode(row()), { ...example, sequence: 1 });
  assert.equal(decode(row({ text: "reply arrived" })).text, "reply arrived");
  assert.equal(decode(row({ text: "new room", groupId: "other" }, 129)).groupId, "other");
  assert.equal(decode({ ...saved, sequence: 129 }).sequence, 129);
  assert.equal(decode.clearPlans(), undefined);
  assert.deepEqual(decode(saved), { ...example, author: guest, sequence: 1 });
});

test("idle and busy caches expire, and clearing cancels the old expiry", (context) => {
  // Advance timers and the wall clock independently to exercise both paths.
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 1;
  context.mock.method(Date, "now", () => now);
  let calls = 0;
  const decode = reuseValidatedRows(({ sequence }) => ({ sequence, visit: ++calls }));
  const input = row();
  assert.equal(decode(input).visit, 1);
  assert.equal(decode(input).visit, 2);
  context.mock.timers.tick(59_999);
  assert.equal(decode(input).visit, 2);
  context.mock.timers.tick(1);
  assert.equal(decode(input).visit, 3);
  context.mock.timers.tick(30_000);
  assert.equal(decode.clearPlans(), undefined);
  assert.equal(decode(input).visit, 4);
  assert.equal(decode(input).visit, 5);
  context.mock.timers.tick(30_000);
  assert.equal(decode(input).visit, 5);
  context.mock.timers.tick(30_000);
  assert.equal(decode(input).visit, 6);
  // A long synchronous read loop can postpone the timer callback.
  now += 60_000;
  assert.equal(decode(input).visit, 7);
  assert.equal(decode(input).visit, 8);
});

test("a cached snapshot stays private even across multiple modifying readers", () => {
  const decode = createRoomDecoder(bytes, unexpected, unexpected, { reuse: true });
  const saved = row({
    author: { kind: "guest", id: "g", name: "G", targets: ["a"] },
    serves: { id: "p", from: { id: "b", name: "B", operationId: "op" } },
    images: [{ name: "chart.png", path: "sample/chart.png", bytes: 8 }],
    turns: [{
      operationId: "op", botId: "a", botName: "A", agent: "pi",
      sessionId: "s", avatar: null, workerDispatchIds: ["job"], failure: { code: "timeout" },
    }],
  });
  for (let i = 0; i < 5; i++) {
    const message = decode(saved);
    assert.deepEqual(message, { ...JSON.parse(saved.record), sequence: 1 });
    message.author.targets.pop();
    message.turns[0].failure.code = "changed";
    message.turns[0].workerDispatchIds.length = 0;
    message.serves.from.id = "elsewhere";
    message.images[0].path = "redacted";
  }
});

test("only repeated validated rows are retained, with bounded slots and explicit eviction", () => {
  let calls = 0;
  const read = reuseValidatedRows(({ record, sequence }) => {
    calls++;
    return record === "unknown" ? null : { ...JSON.parse(record), sequence };
  });
  for (let i = 0; i < 5; i++) read(row());
  assert.equal(calls, 2);
  read.clearPlans();
  read(row());
  read(row());
  assert.equal(calls, 4);
  read(row({}, 129)); // Same slot with different sequence.
  read(row());
  assert.equal(calls, 6);
  for (let i = 0; i < 4; i++) {
    assert.equal(read({ record: "unknown", sequence: 1 }), null);
    read(row({ text: "x".repeat(32768) }));
  }
  assert.equal(calls, 14);
});

test("the Wasm ABI rejects short output buffers and invalid UTF-8 without partial writes", () => {
  const api = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  api.__wasm_call_ctors?.();
  const size = 4096;
  const ptr = api.blood_alloc(size, 16) >>> 0;
  const destination = ptr + size / 2;
  const input = new TextEncoder().encode(row().record);
  const expected = new TextEncoder().encode(JSON.stringify({ ...example, sequence: 1 }));
  assert(ptr > 0);
  function write(bytes) {
    new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes);
  }
  function output() {
    return new Uint8Array(api.memory.buffer, destination, expected.length);
  }
  try {
    write(input);
    output().fill(0x5a);
    assert.equal(api.bp_decode(ptr, input.length, 1n, destination, expected.length - 1), 0);
    assert(output().every((byte) => byte === 0x5a));
    const invalid = input.slice();
    invalid[row().record.indexOf("hello")] = 0xff;
    write(invalid);
    assert.equal(api.bp_plan(ptr, invalid.length), 0);
    assert.equal(api.bp_decode(ptr, invalid.length, 1n, destination, expected.length), 0);
    assert(output().every((byte) => byte === 0x5a));
    write(input);
    assert.equal(api.bp_decode(ptr, input.length, 1n, destination, expected.length), expected.length);
    assert.deepEqual(output(), expected);
  } finally {
    api.blood_free(ptr, size);
  }
});

test("repeated native projections reuse WebAssembly memory", () => {
  const api = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  api.__wasm_call_ctors?.();
  const sample = cases.find((item) => item.id === "handoff");
  const [sequence, value] = JSON.parse(sample.input);
  const input = new TextEncoder().encode(JSON.stringify(value));
  const size = input.length * 2 + 64;
  const ptr = api.blood_alloc(size, 16) >>> 0;
  assert(ptr > 0);
  try {
    new Uint8Array(api.memory.buffer, ptr, input.length).set(input);
    const count = Buffer.byteLength(sample.expected);
    function replay() {
      assert.equal(api.bp_plan(ptr, input.length), 2);
      assert.equal(api.bp_decode(ptr, input.length, BigInt(sequence),
        ptr + input.length, size - input.length), count);
    }
    for (let i = 0; i < 500; i++) replay();
    const warm = api.memory.buffer.byteLength;
    for (let i = 0; i < 20_000; i++) replay();
    assert(api.memory.buffer.byteLength <= warm + 65536, "unexpected linear memory growth");
    assert.equal(Buffer.from(api.memory.buffer, ptr + input.length, count).toString(), sample.expected);
  } finally {
    api.blood_free(ptr, size);
  }
});
