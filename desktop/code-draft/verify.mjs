// Pure policy checks against the actual native-chat text parser. No desktop or provider process.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { prepareCodeDraft } from "./overlay.mjs";

function source(directory, staged) {
  const root = realpathSync(directory);
  const files = new Map();
  const read = (file) => files.get(file) ?? readFileSync(join(root, file), "utf8");
  const write = (file, text) => files.set(file, text);
  if (!staged) {
    prepareCodeDraft({
      read, write,
      edit(file, changes) {
        let text = read(file);
        for (const [before, after] of changes) {
          assert.equal(text.split(before).length, 2, "Review " + file);
          text = text.replace(before, () => after);
        }
        write(file, text);
      },
    });
  }
  return read;
}

// Skip the UI, i18n and host imports. These are the production chip constructors and edits.
function policy(read) {
  const renderer = "src/renderer/src/";
  const drafts = renderer + "store/native-chat/drafts/";
  const menu = renderer + "components/native-chat/pane/actions/";
  const shared = "src/shared/";
  const bot = shared + "bots/turns/bot-mention-context.ts";
  const dom = shared + "native-chat/input/composer/dom/bot-mention.ts";
  const document = drafts + "native-chat-prompt-document-text.ts";
  const slice = (file, start, stop) => {
    const text = read(file);
    const from = text.indexOf(start);
    const to = stop ? text.indexOf(stop, from) : text.length;
    assert(from >= 0 && to > from, "Review " + file);
    return text.slice(from, to);
  };
  const text = [
    read(shared + "text/prompt-hidden-characters.ts"),
    read(shared + "native-chat/input/composer/native-chat-markdown-lines.ts"),
    read(shared + "native-chat/attachments/native-chat-image-reference.ts"),
    slice(renderer + "lib/clipboard/clipboard-line-endings.ts", "export function withoutRenderedCodeNewline"),
    slice(bot, "const MENTION =", "const escapeName"),
    slice(bot, "export function botMentionsAt", "export function mentionedServerBots"),
    slice(dom, "export const BOT_MENTION_NODE", "export function botMentionText"),
    slice(dom, "export function botMentionContent"),
    slice(drafts + "native-chat-pasted-text-reference.ts", "export const NATIVE_CHAT_PASTED_TEXT_TOKEN"),
    slice(document, "export const IMAGE_REFERENCE_NODE", "export const SIDE_CHAT_NODE"),
    slice(document, "export function promptTextContent", "export function promptParagraphLines"),
    slice(menu + "reply-code-edit.ts", "export function finishedReply"),
    slice(menu + "reply-code-action.ts", "function sameReplyCode"),
  ].join("\n").replace(/^export /gm, "");
  return compileFunction(stripTypeScriptTypes(text) + "\nreturn { replyCodeEdit, finishedReply, sameReplyCode, fencedLines }")();
}

export async function verifyCodeDraft(directory, { staged = true } = {}) {
  const { replyCodeEdit, finishedReply, sameReplyCode, fencedLines } = policy(source(directory, staged));
  const success = { kind: "turn", state: "completed", outcome: "success" };
  const row = {
    itemId: "m", revision: 5, turnScope: { kind: "turn", turnItemId: "t" },
    body: { kind: "message", role: "assistant", state: "completed" },
  };
  const turn = { itemId: "t", body: success };
  const revision = (message, item = turn) => finishedReply([message, item], "m", "t");
  assert.equal(revision(row), 5);
  for (const patch of [
    { kind: "message" }, { state: "running" }, { state: "interrupted" }, { state: "unverifiable" },
    { outcome: undefined }, { outcome: "failure" }, { outcome: "superseded" },
    { outcome: "cancellation" }, { endInferred: true }, { steered: true },
  ]) assert.equal(revision(row, { ...turn, body: { ...success, ...patch } }), null);
  for (const patch of [
    { role: "user" }, { kind: "question" }, { kind: "tool" }, { state: "running" },
    { command: { name: "clear" } },
  ]) assert.equal(revision({ ...row, body: { ...row.body, ...patch } }), null);
  assert.equal(revision({ ...row, shortened: true }), null);
  assert.equal(revision({ ...row, agentId: "" }), null);
  assert.equal(revision({ ...row, turnScope: { kind: "turn", turnItemId: "other" } }), null);
  assert.equal(revision(row, { ...turn, agentId: "worker" }), null);
  assert.equal(finishedReply([row], "m", "t"), null);
  assert.equal(finishedReply([turn], "m", "t"), null);

  const original = {
    root: {}, owner: "tab-session", scopeKey: "scope", composer: {}, source: {},
    messageId: "row", turnId: "turn", revision: 5, rendered: "code", language: "js",
  };
  assert(sameReplyCode({ ...original }, original));
  for (const key of Object.keys(original)) {
    assert(!sameReplyCode({ ...original, [key]: {} }, original), "Stale " + key);
  }

  const ticks = String.fromCharCode(96).repeat(3);
  const code = "a()  \n" + ticks + "\n// comment\n" + "b()";
  const block = ticks + String.fromCharCode(96);
  for (const draft of ["", "  ", "Explain   ", "🗒️\n", "Why?\n\n", "@\"/tmp/example\"\n", "note\n" + ticks + "\nold\n" + ticks]) {
    const edit = replyCodeEdit(draft, code + "\n", "ts");
    assert(edit);
    const gap = !draft || draft.endsWith("\n\n") ? "" : draft.endsWith("\n") ? "\n" : "\n\n";
    const text = gap + block + "ts\n" + code + "\n" + block + "\n";
    assert.deepEqual(edit.changes, [{ from: draft.length, to: draft.length, text }]);
    const end = draft.length + text.length;
    assert.deepEqual(edit.selection, { start: end, end });
    const lines = [...fencedLines(draft + text)];
    assert(lines.some(({ line, block, closes }) => line.text === "// comment" && block && !closes));
    assert.equal(lines.at(-1).block, null);
  }
  assert.equal(replyCodeEdit("", "line\r\n\r\n", "x\n/clear").changes[0].text,
    ticks + "\nline\n\n" + ticks + "\n");
  for (const draft of [" /clear", "!echo", "$skill", "draft\n" + ticks, "@\"/pending", "@'open", "X".repeat(65537)]) {
    assert.equal(replyCodeEdit(draft, "ok", "js"), null);
  }
  for (const raw of [
    "", "  \n", "message\u202e", "\u001b[31m", "a\u200bb", "a\rnext", "x\u2028y",
    "x\n/clear", " !whoami", "$skill", "x /review", "[Image #1]",
    "@file", "@\"/file\"", "@everyone", "[Image](orca-image:x)",
    "[Pasted text](orca-paste:11111111-1111-1111-1111-111111111111)",
    "[Bot: test](bot:one)", "[Bot: test](bot-chat:one/two)",
    "x".repeat(32769), "x\n".repeat(513), ticks.repeat(22),
  ]) assert.equal(replyCodeEdit("draft", raw, "ts"), null);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [directory, mode] = process.argv.slice(2);
  if (!directory || (mode && mode !== "--staged")) {
    throw new Error("Usage: node desktop/code-draft/verify.mjs PINNED_SOURCE_OR_STAGE [--staged]");
  }
  await verifyCodeDraft(directory, { staged: mode === "--staged" });
  console.log("Native chat code draft safety verified");
}
