// This module is shared by Node, Electron and the standalone replay tests.
// Only instantiate a trusted, locally built room.wasm. Room data is untrusted.
const MAX_RECORD = 1 << 20;
const CACHE_LIFETIME_MS = 60_000;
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
      if (!next || next % 16 || next + size > wasm.memory.buffer.byteLength) {
        throw new RangeError("Invalid Blood scratch allocation");
      }
      ptr = next;
      capacity = size;
      view = null;
    }
    if (view?.buffer !== wasm.memory.buffer) {
      view = new Uint8Array(wasm.memory.buffer, ptr, Math.min(capacity, MAX_RECORD));
    }
    const { read, written } = encoder.encodeInto(record, view);
    if (read === record.length) return written;
    view.fill(0, 0, written);
    return 0;
  }

  // Clear the used bytes before reusing this allocation. Growth can detach
  // the input view, and decoded output can extend beyond that view.
  function erase(length) {
    if (view.buffer === wasm.memory.buffer && length <= view.byteLength) {
      view.fill(0, 0, length);
    } else {
      new Uint8Array(wasm.memory.buffer, ptr, length).fill(0);
    }
  }

  return {
    plan(record) {
      const length = write(record, false);
      if (!length) return 0;
      try {
        const status = wasm.bp_plan(ptr, length);
        if (status !== 0 && status !== 1 && status !== 2) {
          throw new TypeError("Invalid Blood room plan");
        }
        return status;
      } finally {
        erase(length);
      }
    },
    decode(record, sequence) {
      if (!validSequence(sequence)) return null;
      const length = write(record, true);
      if (!length) return null;
      const offset = ptr + length;
      const size = capacity - length;
      // If the module traps mid-write there is no trustworthy output length.
      let used = capacity;
      try {
        const count = wasm.bp_decode(ptr, length, BigInt(sequence), offset, size);
        if (!Number.isInteger(count) || count < 0 || count > size) return null;
        used = length + count;
        if (!count) return null;
        return JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, offset, count)));
      } finally {
        erase(used);
      }
    },
  };
}

// Only used with the finite-depth, closed JSON shapes accepted by Blood.
// A caller can mutate any returned object, including arrays nested in turns.
function freshCopy(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(freshCopy);
  const copy = { ...value };
  for (const key of Object.keys(value)) {
    if (typeof value[key] === "object" && value[key] !== null) copy[key] = freshCopy(value[key]);
  }
  return copy;
}

/**
 * Optional private cache for validated room data. Pass a pure decoder of
 * { record, sequence } returning a new plain message or null for ineligible
 * rows. Exported so the benchmark can give the reference the same treatment.
 * Keep access decisions, current worker links and guest projection outside.
 */
export function reuseValidatedRows(decode) {
  const slots = Array(128).fill(null);
  let expiry;
  let deadline;
  function clearPlans() {
    slots.fill(null);
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = undefined;
  }

  function read(row) {
    // A synchronous replay can delay timer delivery. Never renew a batch
    // on access, or busy rooms could keep old entries alive indefinitely.
    if (expiry !== undefined && Date.now() >= deadline) clearPlans();
    const { record, sequence } = row;
    if (typeof record !== "string" || !validSequence(sequence) || record.length > 32768) {
      return decode(row);
    }
    // Replies can change at the same sequence. Check both columns.
    const index = sequence & 127;
    const prior = slots[index];
    const hit = prior && prior.sequence === sequence && prior.record === record;
    if (hit && prior.snapshot) return freshCopy(prior.snapshot);

    // The first result belongs to the caller. A second read proves reuse
    // and creates a new, private snapshot that no caller can ever mutate.
    const result = decode({ record, sequence });
    if (result === null) return null;
    if (hit) {
      prior.snapshot = result;
      return freshCopy(result);
    }
    if (expiry === undefined) {
      deadline = Date.now() + CACHE_LIFETIME_MS;
      expiry = setTimeout(clearPlans, CACHE_LIFETIME_MS);
      expiry.unref?.();
    }
    slots[index] = { record, sequence, snapshot: null };
    return result;
  }
  read.clearPlans = clearPlans;
  return read;
}

/**
 * Wrap the application's original decoder. Its exceptions and recovery rules
 * stay authoritative. A broken module is retired for this wrapper's lifetime.
 * Reuse is off by default. Use one wrapper per context and clear it on close.
 */
export function createRoomDecoder(wasmBytes, original, onUnavailable = () => {}, { reuse = false } = {}) {
  if (typeof original !== "function") throw new TypeError("Expected an original decoder");
  async function report(error) {
    try {
      await onUnavailable(error);
    } catch {
      // A diagnostic must never interrupt the host's recovery path.
    }
  }
  let room;
  try {
    room = compileRoom(wasmBytes);
  } catch (error) {
    room = null;
    void report(error);
  }

  function fromBlood({ record, sequence }) {
    const plan = room.plan(record);
    if (!plan) return null;
    // Blood validates the complete record. V8 can construct JS objects
    // from the original string without a second UTF-8 round trip.
    const message = JSON.parse(record);
    if (Object.hasOwn(message, "guestAuthor") !== (plan === 2)) {
      throw new TypeError("Inconsistent Blood guest plan");
    }
    if (plan === 2) {
      const { guestAuthor, fromChat, ...rest } = message;
      rest.author = guestAuthor;
      rest.sequence = sequence;
      return rest;
    }
    message.sequence = sequence;
    return message;
  }

  const read = reuse ? reuseValidatedRows(fromBlood) : fromBlood;
  function decodeRow(row) {
    if (!room || !row) return original(row);
    const { record, sequence } = row;
    if (typeof record !== "string" || !validSequence(sequence)) return original(row);
    try {
      const result = read({ record, sequence });
      if (result !== null) return result;
    } catch (error) {
      room = null;
      read.clearPlans?.();
      void report(error);
    }
    return original(row);
  }
  decodeRow.clearPlans = () => read.clearPlans?.();
  return decodeRow;
}
