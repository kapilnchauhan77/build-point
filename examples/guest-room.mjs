// A synthetic room record in the host's backward-compatible storage format.
// Run after npm test. No desktop, user database or agent service is needed.
import { readFileSync } from "node:fs";
import { compileRoom } from "../runtime/room.mjs";

const room = compileRoom(readFileSync(new URL("../dist/room.wasm", import.meta.url)));
const record = JSON.stringify({
  id: "request-7",
  groupId: "release",
  author: { kind: "bot", id: "guest:g1", name: "Guest · Mira" },
  text: "Can we ship the release?",
  createdAt: 1000,
  turns: [
    {
      operationId: "op-1", botId: "scout", botName: "Scout", avatar: null,
      agent: "codex", sessionId: "s1", reply: "The migration checks pass.", outcome: "success",
    },
    {
      operationId: "op-2", botId: "forge", botName: "Forge", avatar: null,
      agent: "pi", sessionId: "s2", reply: null, outcome: "interruption",
    },
  ],
  guestAuthor: { kind: "guest", id: "g1", name: "Mira", targets: ["scout", "forge"] },
  fromChat: true,
});

const message = room.decode(record, 7);
if (!message || message.author.kind !== "guest" || "fromChat" in message || "guestAuthor" in message) {
  throw new Error("The guest identity was not restored");
}
console.log("#%d  %s (%s)  %s", message.sequence, message.author.name, message.author.kind, message.text);
for (const turn of message.turns) {
  console.log("    %s (%s)  %s", turn.botName, turn.outcome, turn.reply ?? "No reply recorded.");
}
