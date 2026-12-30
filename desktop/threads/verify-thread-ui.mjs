// Run the staged JSX handlers with synthetic state. No DOM, real timers, agent or user profile.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { compileFunction } from "node:vm";

function renderer(stage) {
  const repo = join(import.meta.dirname, "../..");
  const deps = existsSync(join(repo, "node_modules/esbuild/package.json")) ? repo : stage;
  const require = createRequire(join(deps, "package.json"));
  const esbuild = require("esbuild");
  const code = esbuild.buildSync({
    absWorkingDir: stage, nodePaths: [join(deps, "node_modules")],
    stdin: {
      resolveDir: join(stage, "src/shared"), loader: "ts",
      contents: `
        export { chatPaneKey, chatPaneKeySessionId } from "./agent-session/view/chat-pane-address"
        export { toHostSessionPaneKey } from "./workspace-layout/terminal-surface-id"
        export { folderWorkspaceKey } from "./workspace/identity/workspace-scope"
        export { getWorktreeExecutionHostId, LOCAL_EXECUTION_HOST_ID } from "./execution-host/execution-host"
        export { roomWebOrigin } from "./bots/groups/bot-group-sharing"
        export { isBotGroupMemberSession } from "./bots/groups/bot-group"
        export { isProgramStatusRow } from "./program-status/program-status-row"
      `,
    },
    bundle: true, write: false, platform: "node", target: "node22", format: "cjs",
  }).outputFiles[0].text;
  const shared = {};
  compileFunction(code, ["module", "require"])(shared, require);
  const jsx = (type, props) => ({ type, props });
  const api = {
    ...shared.exports, jsx, jsxs: jsx, createContext: () => ({ Provider: "Provider" }),
    preloads: 0, lazyWithPreload: () => ({ name: "RoomLinks", preload: () => { api.preloads++; } }),
    useCallback: fn => fn, useId: () => "input",
    useEffect: fn => fn(), useTranslate: () => (_, label) => label, useIntlLocale: () => "en",
    refreshRoomWhileOpen: fn => { api.refresh = fn; },
  };
  const mocks = new Proxy(api, { get: (obj, key) => obj[key] ?? key });
  function load(file) {
    const src = readFileSync(join(stage, "src/renderer/src/components", `${file}.tsx`), "utf8");
    const code = esbuild.transformSync(src, {
      loader: "tsx", jsx: "automatic", format: "cjs", target: "node22",
    }).code;
    const mod = {};
    compileFunction(code, ["module", "require", "window"])(mod, () => mocks, { buildPointRooms: api });
    Object.assign(api, mod.exports);
  }
  load("sidebar/threads/ThreadSharing");
  load("sidebar/threads/ThreadShareControls");
  load("bots/groups/BotGroupShareDialog");
  // A separate hook array per mount. Explicit render and refresh make in-flight races repeatable.
  api.mount = render => {
    let index;
    const slots = [];
    return () => {
      index = 0;
      api.useState = initial => {
        const i = index++;
        if (!(i in slots)) { slots[i] = initial; }
        return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }];
      };
      api.useRef = initial => (slots[index++] ??= { current: initial });
      return render();
    };
  };
  return api;
}

function find(node, type, value) {
  if (Array.isArray(node)) { return node.map(child => find(child, type, value)).find(Boolean); }
  if (!node?.props) { return; }
  if ((node.type === type || node.type.name === type) && (value === undefined || node.props.value === value)) {
    return typeof node.type === "function" ? node.type(node.props) : node.props;
  }
  return find(node.props.children, type, value);
}

export async function verifyThreadUI(stage) {
  const api = renderer(stage);
  const workspace = "project";
  const tab = { id: "slot", contentType: "agent-session", entityId: "chat", label: "Fix", executionHostId: "local" };
  const shell = { id: "terminal-slot", contentType: "terminal", entityId: "term", executionHostId: "local" };
  const state = { unifiedTabsByWorktree: { project: [tab, shell] }, agentConversationsByPaneKey: {} };
  api.useAppStore = { getState: () => state };
  api.resolveStructuredChatTabName = t => ({ owner: t.executionHostId });
  api.getAgentPaneExecutionHost = (...args) => args.at(-1);
  api.useAppStoreEntry = () => undefined;
  // Warm only the component. Never resolve a thread, call the host or open a dialog on hover.
  const idle = { place: "thread", resolve: () => assert.fail("premature target resolution") };
  api.links = () => assert.fail("premature room access");
  api.useContext = () => null;
  assert.equal(api.ThreadShareButton(idle), null);
  api.useContext = () => () => assert.fail("premature dialog");
  const trigger = find(api.ThreadShareButton(idle), "Button");
  assert.equal(api.preloads, 0);
  let stopped = 0;
  const event = { stopPropagation() { stopped++; } };
  trigger.onFocus(event);
  trigger.onPointerEnter(event);
  trigger.onPointerDown(event);
  assert.equal(api.preloads, 3);
  assert.equal(stopped, 1);
  trigger.onMouseDown(event);
  trigger.onKeyDown(event);
  assert.equal(stopped, 3);
  let opened;
  api.useContext = () => target => { opened = target; };
  function press(element, place, active = false) {
    const button = find(element.type(element.props), "Button");
    assert.equal(button["data-build-point-thread-share"], place);
    assert.equal(button["data-build-point-share"], active ? "" : undefined);
    opened = null;
    button.onClick({ stopPropagation() {} });
    return opened;
  }
  const header = api.ChatShare({ workspace, tabId: tab.id, sessionId: "chat", focused: true });
  const chat = press(header, "chat", true);
  assert.equal(chat.id, "chat");
  tab.entityId = "replacement";
  assert.match(press(header, "chat", true), /Reopen/);
  tab.entityId = "chat";
  tab.executionHostId = "ssh:other";
  assert.match(press(header, "chat", true), /computer/);
  tab.executionHostId = "local";
  const thread = { worktree: { id: workspace }, paneKey: api.chatPaneKey(chat.id), tab, paneTitle: "Fix", agentType: "codex" };
  assert.equal(press(api.ListedThreadShare({ thread, place: "activity" }), "activity").id, chat.id);
  const bot = { host: "local", folderId: "home", row: { origin: "side", chatId: "direct" }, title: "DM" };
  assert.equal(press(api.BotChatShare(bot), "bot").workspace, "folder:home");
  assert.match(press(api.BotChatShare({ ...bot, workspace: "other" }), "bot"), /computer/);
  assert.equal(api.BotChatShare({ ...bot, row: { ...bot.row, run: {} } }), null);
  const row = {
    tab: { worktreeId: workspace, id: "term" }, paneKey: "term:1", agentType: "codex",
    entry: { worktreeId: workspace, orcaSessionId: "durable", providerSession: { id: "provider" } },
  };
  const term = press(api.ProjectAgentShare({ row, title: "Task" }), "project");
  assert.equal(term.id, "durable");
  assert.equal(term.provider, "provider");
  assert.equal(api.ProjectAgentShare({ row: { ...row, rowSource: "subagent" } }), null);
  const pane = { workspace, pane: row.paneKey, paneId: 1, tabId: "term", focused: false };
  api.useWorktreeAgentRow = () => undefined;
  assert.equal(api.TerminalShare(pane), null);
  api.useWorktreeAgentRow = () => row;
  assert.equal(press(api.TerminalShare(pane), "terminal").id, term.id);
  row.entry = {};
  assert.match(press(api.TerminalShare(pane), "terminal"), /conversation ID/);
  const saved = { workspace, host: "local", title: "Closed", pane: "term:1", provider: "old", agent: "codex" };
  const closed = () => press(api.ListedThreadShare({ thread: { saved }, place: "thread" }), "thread");
  assert.equal(closed().id, "old");
  saved.terminalSessionId = "prior";
  assert.equal(closed().id, "prior");
  saved.chat = "history";
  assert.equal(closed().id, "history");

  let profile = "owner";
  api.useAppStoreKey = () => profile;
  const sharing = api.mount(() => api.ThreadSharing({ children: null }));
  sharing().props.value(chat);
  sharing().props.value(term);
  assert.equal(find(sharing(), "RoomLinks").project, chat);
  profile = "someone else";
  assert.equal(find(sharing(), "RoomLinks"), undefined);
  profile = "owner";
  assert.equal(find(sharing(), "RoomLinks"), undefined);

  let settings = { agentPermissionDefault: "full-access" };
  api.useAppStoreKey = (key, select) => key === "settings" ? select(settings) : profile;
  const origin = "http://127.0.0.1:16772";
  for (const project of [chat, term]) {
    const calls = [];
    const result = { localOrigin: origin, links: [], revision: 7, canContribute: true };
    api.links = async (target, action) => {
      assert.equal(target, project);
      calls.push(action);
      return { ...result };
    };
    const render = api.mount(() => api.RoomLinks({ project }));
    render();
    await api.refresh();
    const form = render();
    const role = project === chat ? "contributor" : "viewer";
    const choose = find(form, "Select", "viewer");
    assert.equal(choose.disabled, project === term);
    assert(!JSON.stringify(form).includes("Full access is enabled"));
    choose.onValueChange("contributor"); // Even a forged change cannot elevate a terminal viewer.
    assert.equal(JSON.stringify(render()).includes("Check each agent’s permissions on its host"), project === chat);
    const warns = () => JSON.stringify(render()).includes("Full access is enabled for local agents");
    assert.equal(warns(), project === chat);
    settings = { agentPermissionDefault: "own" };
    assert.equal(warns(), false);
    settings = { ...settings, agentPermissionOverrides: { claude: "full-access" } };
    assert.equal(warns(), project === chat);
    find(form, "Select", "24").onValueChange("1");
    find(form, "Input").onChange({ target: { value: "Guest" } });
    result.invitation = `${origin}/web-index.html?room=guest#synthetic`;
    result.links = [{ name: "Guest", id: "guest", role, expiresAt: 0 }];
    find(render(), "form").onSubmit({ preventDefault() {} });
    await api.refresh(); // The automatic poll must not supersede an in-flight create.
    await Promise.resolve(); // Settle the host response queued by the synchronous submit handler.
    assert.deepEqual(calls, [{ kind: "list" }, { kind: "create", revision: 7, name: "Guest", role, hours: 1, origin }]);
    assert.equal(find(render(), "ShareLinkCopyButton").url, result.invitation);
    assert.equal(find(render(), "SendInvitation").url, result.invitation);
    assert.equal(find(render(), "Select", "viewer").value, "viewer");
    assert.equal(find(render(), "bdi").children, "Guest");
    assert.equal(JSON.stringify(render()).includes('"data-build-point-access":"' + role + '"'), true);
    const active = result.links;
    result.links = [{ ...active[0], id: "other" }];
    await api.refresh();
    assert.equal(find(render(), "SendInvitation"), undefined);
    assert.equal(find(render(), "ShareLinkCopyButton"), undefined);
    result.links = active;
    await api.refresh();
    delete result.invitation;
    result.revision = 8;
    await api.refresh();
    assert.equal(find(render(), "form"), undefined);
    assert.equal(find(render(), "SendInvitation"), undefined);
    result.unavailable = "Offline";
    result.revision = 0;
    await api.refresh();
    find(find(render(), "GuestList"), "Button").onClick();
    assert.deepEqual(calls.at(-1), { kind: "revoke", id: "guest" });
  }
  const group = { id: "group", hostId: "local", revision: 2, members: [{}] };
  let rpc;
  api.callBotRpc = async (...args) => { rpc = args; return { links: [], localOrigin: origin }; };
  api.mount(() => api.RoomLinks({ group, threadId: "specific" }))();
  await api.refresh();
  assert.deepEqual(rpc, [{ hostId: "local" }, "bots.groups.links", {
    groupId: group.id, threadId: "specific", action: { kind: "list" },
  }]);
}
