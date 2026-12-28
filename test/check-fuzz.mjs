// The native CLI has no Zod dependency. Unlike the desktop decoder it
// cannot repair optional fields. Keep raw mismatches visible and replay
// every refusal through the actual desktop adapter and pinned reference.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRoomDecoder } from "../runtime/room.mjs";
import reference from "../.work/reference/room-exports.cjs";

const result = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert.equal(result.unit, "room");
assert.equal(result.seed, 42);
assert.equal(result.checked, 100);
assert.equal(result.failed, result.failures.length);
assert.equal(result.matched + result.failed, result.checked);
assert.equal(result.passed, result.failed === 0);
assert.equal(Number(process.argv[3]), result.passed ? 0 : 1);
console.log("Native fuzz matched %d/%d with %d raw differences.", result.matched, result.checked, result.failed);

const bytes = readFileSync(new URL("../dist/room.wasm", import.meta.url));
let delegations = 0;
const decode = createRoomDecoder(bytes, (row) => {
  delegations++;
  return reference.decodeBotGroupMessageRow(row);
}, (error) => { throw error; });

for (const difference of result.failures) {
  assert.equal(difference.original_exit_code, 0);
  assert.equal(difference.port_exit_code, 0);
  assert.equal(difference.port_output, "null", "A different non-null message is always a failure");
  const pair = JSON.parse(difference.input);
  assert(Array.isArray(pair) && pair.length === 2);
  const [sequence, record] = pair;
  const row = { sequence, record: JSON.stringify(record) };
  const expected = reference.decodeBotGroupMessageRow(row);
  assert.equal(difference.original_output, JSON.stringify(expected));
  const plain = { ...record, sequence };
  if (plain.guestAuthor) {
    plain.author = plain.guestAuthor;
    delete plain.guestAuthor;
    delete plain.fromChat;
  }
  // A refusal on an unchanged in-scope message must not pass this check.
  assert.notDeepEqual(plain, expected, "Unexpected refusal on a lossless message");
  const before = delegations;
  assert.deepEqual(decode(row), expected);
  assert.equal(delegations, before + 1, "Desktop did not delegate this refusal");
}
console.log("Verified %d schema repairs through the original fallback.", delegations);
