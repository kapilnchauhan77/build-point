// Exercise the real staged manifest reader and visit schema. No Electron,
// filesystem assets, credentials, SSH or network are needed for these requests.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, posix, resolve } from "node:path";

export async function verifyRoomPartition(isolatedModule) {
  const project = join(import.meta.dirname, "..");
  const deps = existsSync(join(project, "node_modules/zod/package.json")) ? project : resolve(process.argv[2]);
  const load = (file, mocks = {}) => isolatedModule(file, "linux", {}, mocks);
  const sharing = load("../shared/bots/groups/bot-group-sharing.ts", {
    zod: createRequire(join(deps, "package.json"))("zod"),
    "../../schema/lazy-zod-schema": load("../shared/schema/lazy-zod-schema.ts"),
  });
  const root = "/app/resources/app.asar.unpacked/out/renderer";
  const entry = "web-index.html";
  const files = [entry, "assets/guest.js", "assets/theme.css", "assets/logo.png", "assets/link.js"];
  let manifest;
  const isManifest = (path) => path === root + "/.orca-web-client-files.json";
  const bundled = load("../shared/web-client/bundled-web-client-manifest.ts", {
    "node:path": posix,
    "node:fs": {
      existsSync: (path) => isManifest(path) && manifest !== undefined,
      readFileSync: () => JSON.stringify(manifest),
    },
  });
  const reads = [], visits = [];
  const { configureRoomPartition } = load("menu/room-partition.ts", {
    electron: { app: { getAppPath: () => "/app/resources/app.asar" } },
    "node:path": posix,
    "node:fs": { realpathSync: (path) => path },
    "node:fs/promises": {
      realpath: async (path) => path.endsWith("/link.js") ? "/outside" : path,
      readFile: async (path) => { reads.push(path); return Buffer.from("bundled"); },
    },
    "../../shared/web-client/bundled-web-client-manifest": bundled,
    "../../shared/bots/groups/bot-group-sharing": sharing,
  });
  const room = "00000000-1234-4567-89ab-000000000000";
  const secret = "S".repeat(43);
  const origin = "http://127.0.0.1:16773";
  const page = origin + "/web-index.html?room=" + room;
  const address = new URL(page + "#" + secret);
  let handler, reply;
  const session = { protocol: { handle(scheme, fn) { assert.equal(scheme, "http"); handler = fn; } } };
  const visit = async (body, signal) => {
    visits.push({ body: JSON.parse(body), signal });
    return reply ?? Response.json({ ok: true });
  };
  const attach = () => configureRoomPartition(session, address, visit);
  assert.throws(attach, /manifest/);
  manifest = [entry, "assets/../outside"];
  assert.throws(attach, /manifest/);
  assert.equal(handler, undefined);
  manifest = files;
  attach();

  assert.equal(await (await handler(new Request(page))).text(), "bundled");
  assert.equal((await handler(new Request(address))).status, 200);
  for (const [name, type] of [["guest.js", "text/javascript"], ["theme.css", "text/css"], ["logo.png", "image/png"]]) {
    const result = await handler(new Request(origin + "/assets/" + name));
    assert.equal(result.headers.get("content-type"), type);
    assert.equal(result.headers.get("x-content-type-options"), "nosniff");
    assert.equal(result.headers.get("cache-control"), "no-store");
  }
  assert(reads.every((file) => file.startsWith(root + "/")));
  const approved = reads.length;
  for (const path of ["/", "/web-index.html", "/web-index.html?room=other", "/index.html", "/api/room",
    "/assets/link.js", "/assets/private.js", "/assets/guest.js.map", "/assets/%2fguest.js",
    "/assets/guest.js?other=1", "/.orca-web-client-files.json", "/../outside"]) {
    assert.equal((await handler(new Request(origin + path))).status, 404);
  }
  for (const url of ["https://example.org/assets/guest.js", "file:///assets/guest.js",
    page.replace("16773", "16772")]) {
    assert.equal((await handler(new Request(url))).status, 403);
  }
  assert.equal((await handler(new Request(page, { method: "HEAD" }))).status, 405);
  assert.equal(reads.length, approved);

  const endpoint = origin + "/api/room";
  const headers = {
    "Content-Type": "application/json", "X-Orca-Room": room,
    Authorization: "Bearer " + secret, Origin: origin,
  };
  const post = (body, options = {}) => new Request(endpoint, {
    method: "POST", body, duplex: "half", headers, ...options,
  });
  const read = JSON.stringify({ kind: "read", waitForChange: true, version: "v1" });
  for (const override of [{ Origin: "https://example.org" }, { Authorization: "Bearer wrong" },
    { "X-Orca-Room": "other" }, { "Content-Type": "text/plain" }, { "Content-Encoding": "gzip" }]) {
    assert.equal((await handler(post(read, { headers: { ...headers, ...override } }))).status, 403);
  }
  for (const body of ["{", "[]", '{"kind":"read","other":true}', '{"kind":"post"}',
    '{"kind":"open"}', " ".repeat(65536) + read, Uint8Array.of(255)]) {
    assert.equal((await handler(post(body))).status, 400);
  }
  for (const length of ["1", "65537", "bad"]) {
    assert.equal((await handler(post(read, { headers: { ...headers, "Content-Length": length } }))).status, 400);
  }
  const controller = new AbortController();
  let canceled = false;
  const streaming = new ReadableStream({ cancel() { canceled = true; } });
  const interrupted = handler(post(streaming, { signal: controller.signal }));
  controller.abort();
  assert.equal((await interrupted).status, 400);
  assert(canceled);
  assert.equal(visits.length, 0);

  const request = post(read);
  const response = await handler(request);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(visits[0].body, JSON.parse(read));
  assert.equal(visits[0].signal, request.signal);
  const message = { kind: "post", messageId: room, text: "Review this", targets: ["review"] };
  assert.equal((await handler(post(JSON.stringify(message)))).status, 200);
  assert.deepEqual(visits[1].body, message);
  reply = new Response(null, { status: 429, headers: { "X-Orca-Retry-Ms": "125", "Set-Cookie": "unexpected=1" } });
  const busy = await handler(post(read));
  assert.equal(busy.status, 429);
  assert.equal(busy.headers.get("X-Orca-Retry-Ms"), "125");
  assert.equal(busy.headers.has("Set-Cookie"), false);
  reply = Response.redirect("https://example.org/");
  assert.equal((await handler(post(read))).status, 502);
  console.log("Guest partition manifest, origin, authentication, input bounds and cancellation checks passed");
}
