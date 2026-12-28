"use strict";
// A spelling change must not expose worker boilerplate in a task title or
// lose a task's identity when an owner resumes a session on a different host.
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(process.env.BUILD_POINT_STAGE, "source");
assert.equal(root, process.cwd());
const load = (file) => require(path.join(root, "src", file + ".ts"));
const { buildDispatchPreamble, dispatchPreambleSendOptions } = load(
  "main/runtime/orchestration/workers/launch/worker-dispatch-preamble",
);
const { buildWindowsDispatchBriefPointer, getOrcaDispatchBriefPointerDispatchId } = load(
  "shared/orchestration/workers/dispatch-brief-pointer",
);
const { compactDispatchPromptForStatus, orcaDispatchTaskBodyOffset } = load(
  "shared/orchestration/workers/orca-dispatch-status-prompt",
);
const { getAgentRowPrimaryText, getOrcaDispatchTaskId, isOrcaDispatchPrompt } = load(
  "shared/agent-status/presentation/agent-row-primary-text",
);

const taskId = "task_example";
const dispatchId = "ctx_work";
const line = "Review the open file.";
const taskSpec = line + "\nKeep Orca and Build Point unchanged in my notes.";
const normalize = (text, limit) => text.trim().replace(/\s+/g, " ").slice(0, limit);
let cases = 0;
for (const workerHandle of ["orca_session_id:guest", "term_scout"]) {
  const header = buildDispatchPreamble({
    taskId,
    dispatchId,
    taskSpec,
    coordinatorHandle: "orca_session_id:host",
    workerHandle,
    canDispatchSubWorkers: true,
  });
  assert(header.startsWith("You are working inside Build Point,"));
  assert(header.endsWith(taskSpec));
  const lead = dispatchPreambleSendOptions("req_example").leadLine;
  assert(lead.includes("Build Point"));
  for (const name of ["Build Point", "Orca"]) {
    const original = header.slice(0, -taskSpec.length).replaceAll("Build Point", name) + taskSpec;
    const typed = lead.replaceAll("Build Point", name);
    for (const prompt of [
      original,
      typed + '\n<pasted_content id="42">\n' + original + "\n</pasted_content>",
    ]) {
      assert.equal(isOrcaDispatchPrompt(prompt), true);
      assert.equal(getOrcaDispatchTaskId(prompt), taskId);
      const offset = orcaDispatchTaskBodyOffset(prompt);
      assert.equal(prompt.slice(offset, offset + taskSpec.length), taskSpec);
      assert.equal(getAgentRowPrimaryText({ prompt }), line);
      const compact = compactDispatchPromptForStatus(prompt, 200, normalize);
      assert.equal(getOrcaDispatchTaskId(compact), taskId);
      assert.equal(getAgentRowPrimaryText({ prompt: compact }), line);
      assert.equal(compactDispatchPromptForStatus(compact, 200, normalize), compact);
      cases++;
    }
  }
}
for (const cli of ["orca", "orca-dev", "orca-ide"]) {
  const pointer = buildWindowsDispatchBriefPointer(dispatchId, cli);
  assert(pointer.includes("Build Point"));
  for (const name of ["Orca", "Build Point"]) {
    const prompt = pointer.replaceAll("Build Point", name);
    assert.equal(getOrcaDispatchBriefPointerDispatchId(prompt), dispatchId);
    assert.equal(getOrcaDispatchBriefPointerDispatchId("User notes about " + prompt), null);
    cases++;
  }
}
assert(!isOrcaDispatchPrompt(taskSpec));
const { remoteRuntimeConnectFailureMessage, WS_HANDSHAKE_TIMEOUT_MESSAGE } = load(
  "shared/remote-runtime/remote-runtime-connect-bound",
);
const { isRecoverableRemoteRuntimeConnectionError } = load(
  "shared/remote-runtime/remote-runtime-client-error-classification",
);
const { withRemoteRuntimeConnectionHint } = load(
  "shared/remote-runtime/remote-runtime-connection-hint",
);
const { hostAccountsManagedByDesktopMessage, isHostAccountsManagedByDesktopMessage } = load(
  "shared/agent-launch/startup/host-account-launch-env",
);
const origin = "ws://192.168.0.10:8080";
const failure = remoteRuntimeConnectFailureMessage(new Error(WS_HANDSHAKE_TIMEOUT_MESSAGE), origin);
assert(failure.includes("Build Point"));
for (const name of ["Build Point", "Orca"]) {
  const first = failure.replaceAll("Build Point", name);
  for (const message of [
    first,
    "Remote " + name + " runtime closed the connection",
    "Timed out waiting for the remote " + name + " runtime",
  ]) {
    assert(isRecoverableRemoteRuntimeConnectionError({ message }));
    const hint = withRemoteRuntimeConnectionHint(message, origin);
    assert(hint.includes("local network address"));
    assert.equal(hint.split(origin).length, 2);
    assert.equal(withRemoteRuntimeConnectionHint(hint, origin), hint);
    assert(!isRecoverableRemoteRuntimeConnectionError({ code: "unauthorized", message }));
  }
  const account = hostAccountsManagedByDesktopMessage("Example");
  assert(account.includes("Build Point"));
  assert(isHostAccountsManagedByDesktopMessage(account.replaceAll("Build Point", name)));
}
assert(!isRecoverableRemoteRuntimeConnectionError({ message: "Authentication required" }));
console.log("Verified connection recovery and account guidance with new and legacy host messages");
console.log(
  "Verified",
  cases,
  "worker handoffs across both product names, including saved task IDs and titles",
);
