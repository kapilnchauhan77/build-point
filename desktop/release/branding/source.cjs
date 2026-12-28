"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const ts = createRequire(path.resolve("package.json"))("typescript-api");
const sourceFile = (name, text) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
const ignore =
  /(?:^|\/)(?:__tests__|fixtures|test-fixtures|tests|test-support|__mocks__|__fixtures__|e2e|dist|vendor)(?:\/|$)|\.(?:fixture|stories|test|spec|benchmark|integration|e2e|performance|generated|d)\.|-test-fixtures?\./;
function sources() {
  const files = execFileSync(
    "git",
    [
      "-c",
      "grep.threads=2",
      "grep",
      "--threads=2",
      "-IlzE",
      "Orca|ORCA([^_A-Z0-9]|$)|stablyai/orca|on orca[.]dev|app[.]orca[.]dev/.*…",
      "--",
      "src/main",
      "src/preload",
      "src/renderer",
      "src/shared",
      "src/cli",
      "mobile/src",
      "mobile/app",
      "mobile/web-entry",
      "config/scripts/build/mobile-web-app",
    ],
    { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  ).split("\0");
  return files.filter((name) => name && /\.(?:[jt]sx?|[cm]js)$/.test(name) && !ignore.test(name));
}
function forText(file, source, callback) {
  const ast = sourceFile(file, source);
  const walk = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isJsxText(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (!/Orca|ORCA|stablyai\/orca|on orca\.dev|app\.orca\.dev\/.*…/.test(node.text)) return;
      const start = ts.isJsxText(node) ? node.pos : node.getStart(ast);
      const raw = source.slice(start, node.end);
      const p = node.parent;
      if (
        p.name === node ||
        ts.isLiteralTypeNode(p) ||
        ts.isImportDeclaration(p) ||
        ts.isExportDeclaration(p) ||
        ts.isModuleDeclaration(p)
      )
        return;
      const line = ast.getLineAndCharacterOfPosition(start).line + 1;
      const context = source
        .slice(Math.max(0, start - 110), start)
        .trimEnd()
        .slice(-84);
      callback({ file, raw, p, node, line, context, start, end: node.end });
      return;
    }
    ts.forEachChild(node, walk);
  };
  walk(ast);
}
if (require.main === module) {
  for (const file of sources()) {
    const source = fs.readFileSync(file, "utf8");
    forText(file, source, ({ raw, line, node, p, context }) => {
      if (!/(?<![a-zA-Z0-9_])(?:Orca|ORCA)(?![a-zA-Z0-9_])|stablyai\/orca/.test(raw)) return;
      const kind = ts.SyntaxKind[p.kind];
      console.log(JSON.stringify({ file, line, kind, context, value: node.text.slice(0, 360) }));
    });
  }
}
module.exports = { ts, sources, forText, sourceFile };
