// Exercise the staged JSX with an isolated renderer and API stub. Smoke also
// runs before installing React or a DOM in a fresh desktop source checkout.
import assert from "node:assert/strict";
import { compileFunction } from "node:vm";

export async function verifyAgentUpdateNotice(read, esbuild) {
  const renderer = (name) => read("src/renderer/src/" + name);
  const root = renderer("app-shell/AppRootSurfaces.tsx");
  const cards = renderer("app-shell/root-surfaces/AppNotificationCards.tsx");

  const notice = renderer("components/agent-cli-update/AgentCliAutoUpdateCard.tsx");

  // No floating ancestor. The shell is the shrinking sibling in the same column.
  assert.match(renderer("assets/main.css"), /\.app-layout \{\s+display: flex;\s+flex-direction: column;/);
  assert.match(renderer("App.tsx"), /<AppWorkspaceShell [^>]+\/>[\s\S]*?<AppRootSurfaces/);
  assert.match(renderer("app-shell/AppWorkspaceShell.tsx"), /app-shell-frame flex flex-row flex-1 min-h-0/);
  assert.match(root, /<AppNotificationCards[^<]*\/>\s+\{statusBarVisible && supportsStatusBar/);
  const [before, stack] = cards.split("<NotificationCardStack>");
  assert.match(before, /isMainWindow\(\) && !isPairedWebClientWindow\(\)/);
  assert.match(before, /available && onboardingClosed && !answered/);
  assert.match(before, /isAgentCliAutoUpdateByDefault\(s.settings\)/);
  assert.match(before, /agentCliPolicy\(s.orcaProfileAuthStatus\) === 'member'/);
  assert.match(before, /AUTO_UPDATE_CARD_DELAY_MS = 15_000/);
  assert.match(before, /autoUpdate.due && autoUpdate.ready[\s\S]*<AgentCliAutoUpdateCard onClose=\{autoUpdate.close\}/);
  assert.doesNotMatch(stack, /<AgentCliAutoUpdateCard/);
  for (const name of ["ChatUiHereCornerCard", "AgentCliUpdateCard", "UpdateCard",
    "UnexpectedSignoutCard", "WorkspaceCleanupRunCard", "StarNagCard",
    "CodexSharedSettingsNoticeCard", "BotWorkIntroHost"]) {
    assert.ok(stack.includes("<" + name), name + " must stay in the shared card stack");
  }
  assert.match(before, /!autoUpdate.due \|\| agentCliUpdateRunning\(s\)/);
  assert.match(stack, /noticeDue=\{chatUiHereCornerCardOpen \|\| autoUpdate.due\}/);
  for (const source of [cards, root]) {
    esbuild.transformSync(source, { loader: "tsx", target: "node22" });
  }

  const { code } = esbuild.transformSync(notice, {
    loader: "tsx", target: "node22", format: "cjs", jsx: "automatic",
  });
  const load = compileFunction(code, ["module", "require", "window"]);
  const jsx = (type, props) => ({ type, ...props });
  for (const [trigger, mode] of [["Got it", "auto"], ["Close", "auto"],
    ["Escape", "auto"], ["Turn off auto-update", "remind"]]) {
    const events = [];
    let state = "idle", settle;
    const modules = {
      react: {
        useState: () => [state, (value) => { state = value; }],
      },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "@/components/ui/button": { Button: "button" },
      "@/components/ui/notice-close-button": { NoticeCloseButton: "close" },
      "@/i18n/use-translate": { useTranslate: () => (_, fallback) => fallback },
      "@/store/actions": { appStoreActions: {
        openSettingsTarget: (value) => events.push(value),
        openSettingsPage: () => events.push("settings"),
      } },
      sonner: { toast: (_, { action }) => events.push(action) },
    };
    const api = { agentCliAutoUpdate: { answerCard(choice) {
      events.push(choice);
      return new Promise((resolve, reject) => { settle = { resolve, reject }; });
    } } };
    const mod = { exports: {} };
    load(mod, (key) => modules[key], { api });
    const render = () => mod.exports.AgentCliAutoUpdateCard({ onClose: () => events.push("closed") });
    const buttons = (tree) => tree.children[1].children;
    const tree = render();
    assert.equal(tree.role, "complementary");
    assert.equal(tree.children[0].children[0].role, "status");
    assert.equal(tree["aria-label"], "Get the latest models sooner");
    assert.equal(tree["data-agent-cli-update-notice"], "");
    assert.match(tree.className, /shrink-0 flex-wrap/);
    assert.doesNotMatch(tree.className, /fixed|absolute|sticky/);
    assert.deepEqual(buttons(tree).map((b) => b.label ?? b.children), ["Got it", "Turn off auto-update", "Close"]);
    assert.match(buttons(tree)[2].className, /static/);
    tree.onKeyDown({ key: "Tab" });
    assert.deepEqual(events, []);
    const press = (current) => {
      if (trigger === "Escape") {
        let prevented = false;
        current.onKeyDown({ key: trigger, preventDefault() { prevented = true; } });
        assert.equal(prevented, true);
      } else {
        buttons(current).find((button) => (button.label ?? button.children) === trigger).onClick();
      }
    };
    press(tree);
    const pending = render();
    assert.ok(buttons(pending).every((button) => button.disabled));
    press(pending);
    assert.deepEqual(events, [mode]);
    settle.reject(new Error("synthetic write failure"));
    await Promise.resolve();
    const retry = render();
    assert.equal(retry.children[0].children[1].role, "alert");
    assert.ok(buttons(retry).every((button) => !button.disabled));
    assert.deepEqual(events, [mode]);
    press(retry);
    settle.resolve({ saved: true });
    await Promise.resolve();
    if (mode === "remind") {
      const [action] = events.splice(2, 1);
      assert.equal(action.label, "Settings");
      assert.deepEqual(events, [mode, mode, "closed"]);
      action.onClick();
      assert.deepEqual(events.slice(3), [{ pane: "agents", repoId: null }, "settings"]);
    } else {
      assert.deepEqual(events, [mode, mode, "closed"]);
    }
  }
}
