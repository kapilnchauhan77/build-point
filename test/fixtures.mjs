// Only synthetic rows. The guest storage format comes from the pinned app.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import reference from "../.work/reference/room-exports.cjs";

export const guest = { kind: "guest", id: "g1", name: "Mira", targets: ["a", "b"] };
export const bot = { kind: "bot", id: "b", name: "Bridge" };
export const image = { path: "example/chart.png", name: "chart.png", bytes: 123 };
export const unicode = "Build ✓ • 雪 • 🌒 • e\u0301 • עברית • \u0000\n\t\\\"";

export function message(overrides = {}) {
  return {
    id: "m",
    groupId: "room",
    author: { kind: "owner" },
    text: "Review this change.",
    createdAt: 1000,
    turns: [],
    ...overrides,
  };
}

export function turn(overrides = {}) {
  return {
    operationId: "op-a",
    botId: "a",
    botName: "Atlas",
    avatar: null,
    agent: "codex",
    sessionId: "s-a",
    ...overrides,
  };
}

export function stored(overrides = {}) {
  return JSON.parse(reference.encodeMessage(message(overrides)));
}

// Keep nested properties in schema order here. The CLI comparator uses exact
// stdout bytes. parity.mjs also exercises arbitrary ordering and raw JSON.
function examples() {
  return [
    ["owner-zero", 0, message({ createdAt: 0, text: "" })],
    ["unicode", 1, message({ text: unicode, threadId: "design" })],
    ["latest-safe", Number.MAX_SAFE_INTEGER, message({ createdAt: Number.MAX_SAFE_INTEGER })],
    ["legacy-bot", 2, message({ author: bot, fromChat: true, handoffs: 0, pausedAfter: 1 })],
    ["guest-direct", 3, message({ author: guest })],
    ["guest-proxy", 4, stored({ author: guest, images: [image] })],
    ["guest-note", 5, stored({ author: { ...guest, targets: [] }, text: unicode })],
    ["queued", 17, message({ followUps: "queue" })],
    ["no-pause", 18, message({ pausedAfter: 0 })],
    ["non-guest-proxy", 19, message({ guestAuthor: bot })],
    ["pending", 6, message({ turns: [turn()] })],
    ["stopped", 7, message({ turns: [turn({ reply: null, outcome: "cancellation" })] })],
    ["agent-error", 8, message({
      turns: [turn({ error: "Unavailable", failure: { code: "offline" }, outcome: "failure" })],
    })],
    ["handoff", 9, stored({
      author: guest,
      followUps: "steer",
      turns: [
        turn({ reply: "Passing to Bridge", outcome: "success", handedOff: ["b"] }),
        turn({
          operationId: "op-b", botId: "b", botName: "Bridge", agent: "pi", sessionId: "s-b",
          outcome: "interruption", durationMs: 7, endedAt: 1007,
        }),
      ],
    })],
    ["source", 10, message({
      serves: { id: "prev", text: "Status?", from: { id: "a", name: "Atlas", operationId: "op-a" } },
      parentOperationIds: ["op-a"],
      requester: { id: "a", name: "Atlas", told: true },
      answeredBy: { id: "b", name: "Bridge" },
      mailFollowUp: true,
    })],
    ["missing", 11, {}],
    ["bad-target", 12, message({ guestAuthor: { ...guest, targets: [false] } })],
    ["unknown-provider", 13, message({ turns: [turn({ agent: "new-provider" })] })],
    ["invalid-image", 14, message({ images: [{ ...image, bytes: -1 }] })],
    ["negative-sequence", -1, message()],
  ];
}

export function cliCases() {
  const rows = examples().map(([id, sequence, record]) => ({
    id,
    input: JSON.stringify([sequence, record]),
  }));
  rows.push(
    { id: "empty-input", input: "" },
    { id: "whitespace-only", input: " \t\r\n " },
    { id: "multiline", input: "[\n  15,\n  " + JSON.stringify(message({ text: "A\nB" })) + "\n]" },
    { id: "large-message", input: JSON.stringify([16, message({ text: "Review change.\n".repeat(80) })]) },
    { id: "truncated", input: '[1,{"text":"unfinished' },
    { id: "extra", input: "[2,{},null]" },
    { id: "wrong-envelope", input: '{"sequence":2}' },
  );
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = new URL("../.work/cases/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const rows = cliCases();
  if (process.argv[2] === "--with-boundary") {
    // Keep the 1 MiB generated input out of Git. Padding *inside* the object
    // counts towards the record cap and produces a small decoded message.
    const body = JSON.stringify(message());
    const padding = " ".repeat(2 ** 20 - Buffer.byteLength(body));
    rows.push({ id: "max-record", input: "[20,{" + padding + body.slice(1) + "]" });
  }
  writeFileSync(new URL("inputs.jsonl", dir), rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  console.log("Wrote %d synthetic inputs to .work/cases/inputs.jsonl", rows.length);
}
