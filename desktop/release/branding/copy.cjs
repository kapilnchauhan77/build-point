"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ts, sources, forText, sourceFile } = require("./source.cjs");
const fork = "https://github.com/kapilnchauhan77/build-point";

const product = "Build Point";
const folderFiles = (dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => path.join(dir, name));

// Change product copy at build time. Live translations and interpolated values can
// contain repository, terminal, account and chat text and must never be filtered.
const word =
  /(?<![a-zA-Z0-9_@/\\])(?<!X-)Orca(?![a-zA-Z0-9_]|\.([a-zA-Z0-9]+)| (?:Nerd Font Symbols|Terminal Symbols)|-(?:Checkpoint|Agent-Hook|Hook-|Retry-))/g;
function label(value, locale = "en") {
  value = exampleUrls(value);
  if (value === "github.com/stablyai/orca") return "Build Point";
  if (value === "ORCA") return product;
  if (locale === "ko") value = value.replace(/\bORCA\b/g, product);
  if (value.includes("orca.dev"))
    value = value
      .replace(/https:\/\/app\.orca\.dev\/(?:bots|skills)\/share\/…/g, "https://…")
      .replace("View on orca.dev", "View online")
      .replace("Browse community translations on orca.dev", "Browse community translations")
      .replace(/(?<![./])orca\.dev/g, product);
  if (!value.includes("Orca")) return value;
  if (locale === "fr")
    value = value
      .replace(/\b([Dd])['’]Orca\b/g, "$1e Orca")
      .replace(/\b([Ll])['’]Orca\b/g, "$1e Orca");
  if (locale === "de") value = value.replace(/\bOrcas\b/g, "Build Points");
  if (locale === "tr") {
    const endings = {
      nın: "un",
      yı: "u",
      ya: "a",
      da: "da",
      dan: "dan",
      daki: "daki",
      sı: "u",
      sında: "unda",
      nızın: "unuzun",
    };
    value = value.replace(
      /(?<!@)Orca(['’])([a-zçüışğö]+)/g,
      (_, quote, suffix) => product + quote + (endings[suffix] ?? suffix),
    );
  }
  if (locale === "en" || locale === "en-runtime-required")
    value = value.replace(/\b([Aa])n Orca\b/g, "$1 Orca");
  return value.replace(/(?<![\w@])Orca IDE\b/g, product).replace(word, product);
}
function exampleUrls(value) {
  return value
    .replaceAll("https://github.com/acme/orca-notes", "https://github.com/acme/build-point-notes")
    .replaceAll("https://example.com/orca", "https://example.com/build-point");
}
function update(file, edit) {
  const before = fs.readFileSync(file, "utf8");
  const after = edit(before);
  assert.notEqual(before, after, "Review the Build Point branding for " + file);
  fs.writeFileSync(file, after);
}
function customize() {
  // These strings are demonstrations, not actual commands, paths or endpoints.
  for (const file of [
    "src/renderer/src/components/settings/terminal/appearance/terminal-preview-content.ts",
    "mobile/src/terminal/preferences/settings/terminal-font-preview-html.ts",
  ])
    update(file, (src) => src.replaceAll("~/orca", "~/build-point"));
  for (const file of [
    "mobile/NetworkInterfacePicker.tsx",
    "plugins/dialogs/PluginInstallDialog.tsx",
  ])
    update("src/renderer/src/components/" + file, exampleUrls);
  for (const file of [
    "appearance/appearance-system-presence-search.ts",
    "appearance/appearance-search.ts",
    "appearance/appearance-app-icon-search.ts",
    "shortcuts/shortcuts-search.ts",
  ])
    update("src/renderer/src/components/settings/" + file, (src) =>
      src.replace(/((?:1f2880a9d5|afda131738)', ')orca/g, "$1build point"),
    );
  // Only the defaults for new projects and new profiles change. Never rewrite
  // a saved directory or turn the previous worktree root into a project parent.
  update("src/shared/orca-profiles/constants.ts", (src) =>
    src.replace(
      "[trimmedHomeDir, 'orca', 'workspaces']",
      "[trimmedHomeDir, 'build-point', 'workspaces']",
    ),
  );
  update("src/main/runtime/repositories/default-create-project-parent.ts", (src) =>
    src
      .replace(
        "return join(home, 'orca', 'projects')",
        "return join(home, 'build-point', 'projects')",
      )
      .replace(
        "normalizeRuntimePathForComparison(getDefaultWorkspaceDir(home))",
        "normalizeRuntimePathForComparison(getDefaultWorkspaceDir(home)) ||\n    normalizeRuntimePathForComparison(configured) ===\n    normalizeRuntimePathForComparison(join(home, 'orca', 'workspaces'))",
      ),
  );
  update(
    "src/renderer/src/components/sidebar/project-admission/create/create-project-defaults.ts",
    (src) =>
      src
        .replace("trimmedHomeDir, 'orca'", "trimmedHomeDir, 'build-point'")
        .replace("~/orca/projects", "~/build-point/projects")
        .replace("]orca[", "]build-point["),
  );
  update("src/main/persistence/loading-store/profile-loading/initial-home-workspace.ts", (src) =>
    src.replace("~/Orca Home", "~/Build Point Home"),
  );
  const settings = "mobile/src/settings/about-screen.tsx";
  update(settings, (src) =>
    src
      .replace("import { Globe } from 'lucide-react-native'\n", "")
      .replace(/function XIcon\([\s\S]*?(?=export default function AboutScreen)/, "")
      .replace(/  const colors = useMobileColors\(\)\n  const styles/, "  const styles")
      .replace(
        /<ListRow\s+key="website"[\s\S]*?(?=<\/SettingsSection>)/,
        "<ListRow\n          key=\"source\"\n          title=\"Build Point · GitHub\"\n          leading={<GithubIcon size={18} />}\n          accessibilityLabel={t('settings.aboutScreen.sourceCode', 'Build Point source code')}\n          onPress={() => openLink('" +
          fork +
          "')}\n        />\n      ",
      ),
  );
  const sidebar = "src/renderer/src/components/sidebar/chrome/HelpMenuItems.tsx";
  update(sidebar, (src) =>
    src
      .replace("const X_URL = 'https://x.com/orca_build'\n", "")
      .replace(/function XIcon\(\)[\s\S]*?(?=function ExternalMenuItem\()/, "")
      .replace(
        /      <ExternalMenuItem\n        label=\{t\('auto\.components\.sidebar\.SidebarSettingsHelpMenu\.c4f8e1b72a'[\s\S]*?icon=\{<XIcon \/>\}\n      \/>\n/,
        "",
      )
      .replace(
        "const GITHUB_URL = 'https://github.com/stablyai/orca'",
        "const GITHUB_URL = '" + fork + "'",
      )
      .replace(
        "const CHANGELOG_URL = 'https://orca.dev/changelog'",
        "const CHANGELOG_URL = '" + fork + "/commits/main'",
      ),
  );
  for (const file of [
    "onboarding/landing/Landing.tsx",
    "settings/general/GeneralSupportSection.tsx",
    "star-nag/StarNagCard.tsx",
  ]) {
    update("src/renderer/src/components/" + file, (src) =>
      src.replace("https://github.com/stablyai/orca", fork),
    );
  }
  update("src/main/github/client/fetch/orca-star.ts", (src) =>
    src.replace("'stablyai/orca'", "'kapilnchauhan77/build-point'"),
  );
  update("src/renderer/src/components/stats/ShareUsageButton.tsx", (src) =>
    src
      .replace("via @orca_build", "via Build Point")
      .replace("'github.com/stablyai/orca'", "'" + fork + "'"),
  );
  update("src/renderer/src/components/link-actions/link-routing-preference-dialog.tsx", (src) =>
    src.replace(
      "https://github.com/stablyai/orca/pull/1234",
      "https://github.com/example/project/pull/1234",
    ),
  );
}
function catalogs() {
  let changed = 0,
    files = 0;
  for (const base of [
    "src/renderer/src/i18n",
    "mobile/src/i18n",
    "mobile/locales",
    "mobile/app.json",
  ]) {
    const selected = base.endsWith("i18n")
      ? [...folderFiles(base + "/locales"), base + "/en-runtime-required.json"]
      : base.endsWith("json")
        ? [base]
        : folderFiles(base);
    for (const file of selected) {
      const locale = path.basename(file, ".json");
      const before = fs.readFileSync(file, "utf8");
      let count = 0;
      const visit = (value, key) => {
        if (typeof value === "string") {
          const translated = label(value, locale);
          const next =
            key === "1f2880a9d5" || key === "afda131738"
              ? translated.replace(/\borca\b/g, "build point")
              : translated;
          if (next !== value) {
            assert.deepEqual(next.match(/\{\{[^}]*\}\}/g), value.match(/\{\{[^}]*\}\}/g), file);
            count++;
          }
          return next;
        }
        if (Array.isArray(value)) return value.map(visit);
        if (value && typeof value === "object")
          return Object.fromEntries(
            Object.entries(value).map(([key, val]) => [key, visit(val, key)]),
          );
        return value;
      };
      const after = visit(JSON.parse(before));
      if (file === "mobile/app.json") after.expo.android.adaptiveIcon.backgroundColor = "#5135bc";
      if (file.includes("/i18n/locales/")) {
        assert(count > 50, "Check translated app identity in " + file);
        if (file.startsWith("src/renderer/")) {
          assert(after.menu.about.includes(product), file);
          assert.equal(after.auto.components.Landing["6ca6ff404e"], product);
        }
      }
      if (count > 0) {
        fs.writeFileSync(file, JSON.stringify(after, null, 2) + "\n");
        files++;
        changed += count;
      }
    }
  }
  console.log("Updated", changed, "translated strings across", files, "catalogs and manifests");
}
const fixedIds =
  /(?:^|\/)(?:linux-browser-kwallet|macos-daemon-bundle|macos-stable-daemon-launch|profile-state-root|managed-policy-(?:reader|paths)|orca-root-trace-read|orca-context-title|windows-mobile-firewall|shared-link-excludes|serve-service-unit|serve-readiness|git-checkpoint-commit-metadata|serve-bundle-coordination|daemon-host-relocation|marine-creature-names-primary|orcad-app-paths|orca-install-identity|orcad-browser-provider|logs-directory|model-cache-path|update-blocked-marker|journal-sql-reader-host-name|heavy-worker-host-name|backend-service-constants|stt-worker-process|claude-code-theme(?:-sync)?|git-process-env|wsl-cli-scripts|monospace-font-family|terminal-font-face-css|terminal-font-style)\.[cm]?[jt]sx?$/;
const displayOnlyName =
  /(?:\/(?:window|tray|menu|push)\/|(?:bot-items-mail-text|bot-memory-journal|profile-cloud-callback-page|mobile-attention|bot-item-actor-name|connector-failure-copy|queued-message-edit|teammate-view-browser-host|local-connector-replies|slack-mirror-cloud|lark-host-service|telegram-reply-drain|bot-tool-oauth-sign-in)\.ts$)/;
function editable({ file, p, node, context, raw }) {
  const value = node.text;
  // The one-time importer names the source app. Never translate the data folder or source label.
  if (file.includes("/build-point-import/") || /^Import from Orca(?:…)?$/.test(value)) return false;
  if (
    /\/(?:__fixtures__|bundled-skill-sources\.ts|cli\/skills\/|test-fixtures|fixture-data)|(?:^|[-.])fixture[s]?[.-]|-fixture\./.test(
      file,
    )
  )
    return false;
  if (
    /(?:journal-sql-reader-host-name|heavy-worker-host-name|backend-service-constants|stt-worker-process)\.ts$/.test(
      file,
    )
  )
    return true;
  if (
    /(?:bot-created-kickoff|agent-session-continuation-source-title|orchestration-agent-reference|connector-asker-prompt|daemon-zsh-shell-ready-wrapper|distro-worktree-move-git)\.ts$/.test(
      file,
    )
  )
    return false;
  if (
    /\[Orca(?:[: \]])|Managed by Orca\. Do not edit|Orca daemon zsh shell-ready wrapper|Continue work from the prior Orca session|(?:^|\s)Orca rules update/.test(
      value,
    )
  )
    return false;
  if (
    /(?:_LINE_PREFIX|_MARKER|_DELIMITER|_SENTINEL|_FAILURE_PHRASE|_HOST_ID|_APP_ID|_KEY|_TOKEN|_PROTOCOL)\s*=\s*$/i.test(
      context,
    )
  )
    return false;
  // Preserve existing host/renderer error discriminants. The translated
  // labels for these cases still use the new name.
  if (
    !file.startsWith("src/renderer/") &&
    !file.startsWith("mobile/") &&
    /(?:Orca couldn't create the branch\. Check this repository|This host cannot open text attachments yet\. Update Orca|Update Orca on this host to (?:send to this agent|link folder projects)|Orca disconnected|Could not read Orca runtime metadata|only available in the Orca desktop app| Restart Orca and try again\.)/.test(
      value,
    )
  )
    return false;
  if (fixedIds.test(file)) return false;
  if (
    /(?:X-Orca-|Orca-Checkpoint|Orca (?:Agents|Computer Use)\.app|Orca\.MobilePairing|^# (?:>>>|<<<|Orca managed|Orca-generated)|^\/\/ Written by Orca|^<!-- Orca|^;Orca;|^\[Orca[: \]]|^\[\/Orca|^[A-Z_]+_PROGRAM|^ORCA-|# BEGIN ORCA|# END ORCA)/.test(
      value,
    )
  )
    return false;
  if (
    /(?:^|\s)(?:join|joinPath|resolve|path\.join|path\.resolve|hasWindowsSubkey)\([^()\n]*$/.test(
      context,
    )
  )
    return false;
  if (
    ts.isCallExpression(p) &&
    /(?:\.(?:startsWith|endsWith|includes|replaceAll|replace|indexOf|match|split|test|endsWith|lastIndexOf|search)|^(?:RegExp|require|resolve|join|joinPath))$/.test(
      p.expression.getText(),
    )
  )
    return false;
  if (
    ts.isBinaryExpression(p) &&
    [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(
      p.operatorToken.kind,
    )
  )
    return false;
  if (
    ts.isElementAccessExpression(p) ||
    ts.isCaseClause(p) ||
    ts.isTaggedTemplateExpression(p) ||
    ts.isRegularExpressionLiteral(p)
  )
    return false;
  if (
    /(?:TERM_PROGRAM:|GIT_(?:AUTHOR|COMMITTER)_NAME:|['"]?User-Agent['"]?:|(?:APP_ID|ROOT_NAME|_PREFIX|_SUFFIX|_EXECUTABLE|_BUNDLE_NAME|_HEADER)\s*=)\s*$/i.test(
      context,
    )
  )
    return false;
  if (
    value === "Orca" &&
    !file.startsWith("src/renderer/") &&
    !file.startsWith("mobile/") &&
    !displayOnlyName.test(file) &&
    !/\btitle:$/.test(context)
  )
    return false;
  if (
    value.includes("Orca") &&
    /(?:\bOrca\.app\b|Orca\.exe|\/opt\/Orca|\/Applications\/Orca|\.config\/Orca|^Orca Agents$|^Orca Dev$|^\[Orca|^Orca server ready$|^Orca\.|DevToolsActivePort|\/Orca\/|^Orca (?:Nerd Font Symbols|Terminal Symbols)|^Orca-)/.test(
      value,
    ) &&
    !/^(?:src\/renderer|mobile)\//.test(file)
  )
    return false;
  if (
    raw.includes("\x60") &&
    /(?:^#!|function\s+[\w$]+\(|\$\{?ORCA_|#!\/bin|(?:\n|^)\s*(?:export |set -[ae]|exec |if \[|case "))/m.test(
      value,
    )
  )
    return false;
  return true;
}
function translate() {
  let changed = 0,
    total = 0;
  for (const file of sources()) {
    const source = fs.readFileSync(file, "utf8");
    const replacements = [];
    forText(file, source, (rec) => {
      if (!editable(rec)) return;
      const { start, end, raw, node } = rec;
      const next =
        node.text === "ORCA"
          ? raw.replace("ORCA", product)
          : node.text === "github.com/stablyai/orca"
            ? raw.replace(node.text, product)
            : label(raw);
      if (next !== raw) replacements.push({ start, end, next });
    });
    if (!replacements.length) continue;
    let after = source;
    for (const { start, end, next } of replacements.reverse())
      after = after.slice(0, start) + next + after.slice(end);
    const diagnostics = sourceFile(file, after).parseDiagnostics;
    assert(!diagnostics.length, file + " " + diagnostics[0]?.messageText);
    fs.writeFileSync(file, after);
    total += replacements.length;
    changed++;
  }
  console.log("Updated", total, "product literals in", changed, "files");
}
function install() {
  assert.equal(path.resolve(process.env.BUILD_POINT_STAGE, "source"), process.cwd());
  customize();
  catalogs();
  translate();
  for (const file of fs.readdirSync("src/renderer").filter((name) => name.endsWith(".html"))) {
    const target = "src/renderer/" + file;
    if (fs.readFileSync(target, "utf8").includes("<title>Orca"))
      update(target, (source) => source.replace("<title>Orca", "<title>Build Point"));
  }
}
module.exports = { install, word, label, editable };
