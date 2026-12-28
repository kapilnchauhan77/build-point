// This module is shared by Node, Electron and the standalone replay tests.
// Only instantiate a trusted, locally built room.wasm. Room data is untrusted.
const MAX_RECORD = 1 << 20;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function validSequence(value) {
  return Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}

function validString(record) {
  return typeof record === "string" && record.length > 0 && record.length <= MAX_RECORD
    && record.isWellFormed();
}

/**
 * Create an isolated synchronous decoder. No host imports, filesystem or I/O.
 * plan returns 0 (delegate), 1 (preserve author), or 2 (restore guest).
 * decode materializes the full Blood result or returns null on a refusal.
 */
export function compileRoom(wasmBytes) {
  const module = new WebAssembly.Module(wasmBytes);
  const wasm = new WebAssembly.Instance(module).exports;
  if (!(wasm.memory instanceof WebAssembly.Memory) ||
      ["bp_plan", "bp_decode", "blood_alloc", "blood_free"].some(
        (name) => typeof wasm[name] !== "function"
      )) throw new TypeError("Incompatible Build Point room module");
  wasm.__wasm_call_ctors?.();

  // Reuse scratch space for repeated reads. A new view after memory.grow
  // is mandatory even when the allocation itself stayed at the same offset.
  let ptr = 0;
  let capacity = 0;
  let view;
  function write(record, withOutput) {
    if (!validString(record)) return 0;
    const bytes = Math.min(MAX_RECORD, record.length * 3);
    const required = withOutput ? bytes * 2 + 64 : bytes;
    if (capacity < required) {
      if (ptr) wasm.blood_free(ptr, capacity);
      ptr = 0;
      capacity = 0;
      const size = Math.max(4096, 2 ** Math.ceil(Math.log2(required)));
      const next = wasm.blood_alloc(size, 16) >>> 0;
      if (!next) throw new RangeError("Could not allocate Blood scratch space");
      ptr = next;
      capacity = size;
      view = null;
    }
    if (view?.buffer !== wasm.memory.buffer) {
      view = new Uint8Array(wasm.memory.buffer, ptr, Math.min(capacity, MAX_RECORD));
    }
    const { read, written } = encoder.encodeInto(record, view);
    return read === record.length ? written : 0;
  }

  return {
    plan(record) {
      const length = write(record, false);
      if (!length) return 0;
      const status = wasm.bp_plan(ptr, length);
      return status === 1 || status === 2 ? status : 0;
    },
    decode(record, sequence) {
      if (!validSequence(sequence)) return null;
      const length = write(record, true);
      if (!length) return null;
      const offset = ptr + length;
      const size = capacity - length;
      const count = wasm.bp_decode(ptr, length, BigInt(sequence), offset, size);
      if (count <= 0 || count > size) return null;
      return JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, offset, count)));
    },
  };
}

/**
 * Wrap the application's original decoder. Its exceptions and recovery rules
 * stay authoritative. A broken module is retired for this wrapper's lifetime.
 * Optional reuse holds at most 128 small records per wrapper. Only the
 * validation decision is reused. No message or permission object is shared.
 */
export function createRoomDecoder(wasmBytes, original, onUnavailable = () => {}, { reuse = false } = {}) {
  if (typeof original !== "function") throw new TypeError("Expected an original decoder");
  let room;
  try {
    room = compileRoom(wasmBytes);
  } catch (error) {
    onUnavailable(error);
    room = null;
  }

  const plans = reuse ? Array(128).fill(null) : null;

  function decodeRow(row) {
    if (!room || !row) return original(row);
    const { record, sequence } = row;
    if (typeof record !== "string" || !validSequence(sequence)) return original(row);
    try {
      // A reply may change in place. Check both columns, even on a slot hit.
      const slot = sequence & 127;
      const prior = plans?.[slot];
      const hit = prior && prior.sequence === sequence && prior.record === record;
      const plan = hit ? prior.plan : room.plan(record);
      if (plan) {
        if (plans && !hit && record.length <= 32768) plans[slot] = { record, sequence, plan };
        // Blood validates the complete record. V8 can construct JS objects
        // from the original string without a second UTF-8 round trip.
        const message = JSON.parse(record);
        if (plan === 2) {
          message.author = message.guestAuthor;
          delete message.guestAuthor;
          delete message.fromChat;
        }
        message.sequence = sequence;
        return message;
      }
    } catch (error) {
      room = null;
      plans?.fill(null);
      onUnavailable(error);
    }
    return original(row);
  }
  decodeRow.clearPlans = () => plans?.fill(null);
  return decodeRow;
}
