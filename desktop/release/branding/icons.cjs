"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// The same focal point is used in the tray, title bar, app, web client and share cards.
function mark(stroke, nodes = stroke, jsx = false, native = false) {
  const line = native ? "Path" : "path";
  const circle = native ? "Circle" : "circle";
  const attr = (value) => (value === "{color}" ? value : '"' + value + '"');
  const width = jsx
    ? 'strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round"'
    : 'stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"';
  return (
    "<" + line + ' d="M10.7 18H17a4.8 4.8 0 0 0 0-9.6h-6.3v19.2h9.6a4.8 4.8 0 0 0 0-9.6H17" fill="none" stroke=' +
    attr(stroke) + " " + width + "/>" +
    "<" + circle + ' cx="26.7" cy="8.7" r="2.45" fill=' + attr(nodes) + "/>"
  );
}
function svg(inner, box = "0 0 36 36") {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + box + '">' + inner + "</svg>";
}
function tile(style = "classic", mac = false, fullBleed = false) {
  const blue = style === "blue";
  const wash = style === "watercolor";
  const [a, b, c, dot] = blue
    ? ["#4268eb", "#2046b0", "#132b7c", "#a7efff"]
    : wash
      ? ["#62bdbc", "#296ca2", "#623b91", "#ffe1be"]
      : ["#7e56e3", "#5135bc", "#291d77", "#ffba59"];
  const defs =
    '<defs><linearGradient id="tile" x1="0" y1="0" x2=".8" y2="1">' +
    '<stop stop-color="' +
    a +
    '"/><stop offset=".54" stop-color="' +
    b +
    '"/><stop offset="1" stop-color="' +
    c +
    '"/></linearGradient>' +
    '<clipPath id="cut"><rect width="36" height="36" rx="8.25"/></clipPath>' +
    '<radialGradient id="pool"><stop stop-color="#ff9589" stop-opacity=".8"/><stop offset="1" stop-color="#ffa19e" stop-opacity="0"/></radialGradient></defs>';
  const background =
    '<rect width="36" height="36" rx="' + (fullBleed ? "0" : "8.25") + '" fill="url(#tile)"/>';
  const color = wash
    ? '<g clip-path="url(#cut)"><circle cx="2" cy="34" r="26" fill="url(#pool)"/><circle cx="36" cy="4" r="16" fill="url(#pool)"/></g>'
    : "";
  const line = fullBleed
    ? ""
    : '<rect x=".28" y=".28" width="35.44" height="35.44" rx="8" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width=".56"/>';
  const shadow = mac
    ? '<rect x="0" y=".55" width="36" height="36" rx="8.25" fill="#000" opacity=".1"/>'
    : "";
  return svg(
    defs + shadow + background + color + line + mark("#fff", dot),
    mac ? "-4.37 -4.37 44.74 44.74" : undefined,
  );
}
function render(input, width, height = width) {
  const side = Math.min(width, height);
  const options = ["-w", String(side), "-h", String(side)];
  if (width !== height)
    options.push(
      "--page-width",
      String(width),
      "--page-height",
      String(height),
      "--left",
      String((width - side) / 2),
      "--top",
      String((height - side) / 2),
    );
  return execFileSync("rsvg-convert", options, {
    input,
    timeout: 20000,
    maxBuffer: 8 * 1024 * 1024,
  });
}
function chunk(type, body) {
  const header = Buffer.alloc(8);
  header.write(type, 0, 4, "ascii");
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}
function icns() {
  const sizes = {
    icp4: 16,
    icp5: 32,
    icp6: 64,
    ic07: 128,
    ic08: 256,
    ic09: 512,
    ic10: 1024,
    ic11: 32,
    ic12: 64,
    ic13: 256,
    ic14: 512,
  };
  const layers = Object.entries(sizes).map(([type, size]) =>
    chunk(type, render(tile("classic", true), size)),
  );
  return chunk("icns", Buffer.concat(layers));
}
function change(file, regexp, next) {
  const source = fs.readFileSync(file, "utf8");
  const modified = source.replace(regexp, next);
  assert.notEqual(modified, source, "Review changed icon integration in " + file);
  fs.writeFileSync(file, modified);
}
function install() {
  assert.equal(path.resolve(process.env.BUILD_POINT_STAGE, "source"), process.cwd());
  const write = (name, buf) => {
    const info = fs.lstatSync(name);
    assert(info.isFile() && !info.isSymbolicLink(), name);
    fs.writeFileSync(name, buf);
  };
  const glyph = svg(mark("white"), "5 5 26 26");
  for (const file of ["resources/logo.svg", "resources/icon-source/icon.icon/Assets/logo.svg"])
    write(file, glyph);
  for (const file of ["icon.png", "icon-dev.png", "icon-dev-mac.png"])
    write("resources/" + file, render(tile("classic", file.endsWith("-mac.png")), 256));
  for (const style of ["blue", "watercolor"]) {
    write("resources/app-icons/orca-" + style + ".png", render(tile(style), 1024));
    write(
      "src/renderer/src/assets/app-icons/orca-" + style + "-preview.webp",
      execFileSync(
        "magick",
        ["-limit", "thread", "2", "png:-", "-define", "webp:lossless=true", "webp:-"],
        { input: render(tile(style), 256), timeout: 20000 },
      ),
    );
  }
  write("resources/app-icons/orca-watercolor-mac.png", render(tile("watercolor", true), 1024));
  write("resources/build/icon.icns", icns());
  write("resources/build/icon.png", render(tile(), 1024));
  for (const n of [1, 2])
    write(
      "resources/tray/orca-menu-barTemplate" + (n === 2 ? "@2x" : "") + ".png",
      render(svg(mark("#000"), "5 5 26 26"), 22 * n, 14 * n),
    );
  write("mobile/assets/icon.png", render(tile("classic", false, true), 1024));
  write(
    "mobile/assets/adaptive-icon.png",
    render(svg(mark("white", "#ffba59"), "-2 -2 40 40"), 1024),
  );
  write("mobile/assets/favicon.png", render(tile(), 48));
  write("mobile/assets/notification-icon.png", render(glyph, 56));
  write("mobile/assets/splash-icon.png", render(tile("classic", true), 400, 255));
  change(
    "src/renderer/web-index.html",
    'type="image/webp" href="./src/assets/app-icons/orca-blue-preview.webp"',
    'type="image/png" href="../../resources/icon.png"',
  );
  const landing = "src/renderer/src/components/onboarding/landing/landing-layout.tsx";
  change(landing, "resources/logo.svg", "resources/icon.png");
  change(
    landing,
    /<div\s+className="flex [^"]*size-20[^"]*"\s+style=\{\{ backgroundColor: '#12181e' \}\}\s+>\s+(<img[\s\S]*?)className="size-12 @max-xs:size-7"\s*\/>\s*<\/div>/,
    '$1className="size-20 rounded-[23%] shadow-lg shadow-black/25 @max-xs:size-12" />',
  );
  for (const [file, ink] of [
    ["stats/share-card-utils.tsx", "#fff"],
    ["mobile/slides/HomeSlide.tsx", "currentColor"],
  ]) {
    change(
      "src/renderer/src/components/" + file,
      /viewBox="0 0 318\.60232 202\.66667"([^>]*>)\s*<g [\s\S]*?177\.81311[\s\S]*?<\/g>/,
      'viewBox="5 5 26 26"$1\n      ' + mark(ink, ink, true),
    );
  }
  change(
    "src/renderer/src/assets/mobile-page.css",
    /(\.mp-app-brand \.mp-orca-logo \{\s*width: )28px/,
    (_, prefix) => prefix + "18px",
  );
  const native = "mobile/src/components/icons/OrcaLogo.tsx";
  change(native, "{ G, Path, Defs }", "{ Circle, Path }");
  change(
    native,
    /  const aspectRatio = 318[\s\S]*?<\/Svg>/,
    '  return (\n    <Svg width={size} height={size} viewBox="5 5 26 26">\n      ' +
      mark("{color}", "{color}", true, true) +
      "\n    </Svg>",
  );
  console.log(
    "Installed Build Point icons, native tray, web favicon, mobile, onboarding and sharing artwork",
  );
}
module.exports = { install, render, tile, mark, svg, icns };
