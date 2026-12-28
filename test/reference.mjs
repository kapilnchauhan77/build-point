// Blood Anything calls this isolated stdin oracle. Do not import the port here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import reference from "../.work/reference/room-exports.cjs";

export function decode(input) {
  try {
    const pair = JSON.parse(input);
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [sequence, message] = pair;
    if (!Number.isSafeInteger(sequence) || sequence < 0) return null;
    return reference.decodeBotGroupMessageRow({ sequence, record: JSON.stringify(message) });
  } catch (error) {
    if (error instanceof SyntaxError || error.name === "ZodError") return null;
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(JSON.stringify(decode(readFileSync(0, "utf8"))));
}
