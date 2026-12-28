// Exercise the real application socket, stdio client and desktop connection
// without reading an SSH configuration, clipboard, login profile or room.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const client = fileURLToPath(new URL("./room_guest.py", import.meta.url));
const boot = [
  "import asyncio, http.client, pwd, runpy, sys, types",
  "home, sys.platform = sys.argv[1:3]",
  "pwd.getpwuid = lambda uid: types.SimpleNamespace(pw_dir=home)",
  "sys.argv = sys.argv[3:]",
  "runpy.run_path(sys.argv[0], run_name='__main__')",
].join("\n");

async function verify(platform, isolatedModule) {
  const home = fs.mkdtempSync("/tmp/build-point-ipc-");
  const mac = platform === "darwin";
  const origin = "http://127.0.0.1:" + (mac ? "16773" : "16772");
  const socket = join(home, mac ? "Library/Caches/BuildPoint" : ".cache/build-point", "guest-test-v1.sock");
  const room = "12345678-1234-4234-a456-123456789012";
  const token = "x".repeat(43);
  const address = new URL(origin + "/web-index.html?room=" + room + "#" + token);
  let stop, link, peer;
  let holdGreeting = false;
  try {
    const { startRoomHost } = isolatedModule("runtime/rpc/server/build-point-room-host.ts", platform,
      { ORCA_BACKGROUND_LAUNCH: "1", BUILD_POINT_ISOLATED_ROOMS: "1" }, {
        "node:fs": fs, "node:os": { userInfo: () => ({ homedir: home }) },
        "node:net": net, "node:path": { join }, "node:http": http,
      }, console, process.getuid());
    const { createRoomConnection } = isolatedModule("menu/room-connection.ts",
      mac ? "linux" : "darwin", {}, {
        "node:child_process": {
          spawn(file, args) {
            assert.equal(file, "/usr/bin/ssh");
            assert.equal(args.at(-2), "paired");
            assert(args.at(-1).endsWith('room_guest.py" --isolated'));
            peer = spawn("python3", ["-I", "-B", "-u", "-c", boot, home, platform, client, "--isolated"]);
            if (holdGreeting) peer.stdout.pause();
            return peer;
          },
        },
      });
    let calls = 0;
    const start = async () => {
      stop = startRoomHost(origin, async (request, response) => {
        calls++;
        assert.equal(request.socket.remoteAddress, undefined);
        assert.equal(request.headers.origin, origin);
        assert.equal(request.headers["x-orca-room"], room);
        assert.equal(request.headers.authorization, "Bearer " + token);
        let text = "";
        for await (const chunk of request) text += chunk;
        if (JSON.parse(text).kind === "post") return response.writeHead(403).end();
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ viewer: { id: room }, title: "Guest 🐾" }));
      });
      for (let i = 0; i < 100 && !fs.existsSync(socket); i++) await delay(10);
      await delay(5);
      assert.equal(fs.statSync(socket).mode & 0o777, 0o600);
    };
    await start();
    assert.throws(() => createRoomConnection("-untrusted", address, true));
    link = createRoomConnection("paired", address, true);
    await link.ready;
    const visit = (data = { kind: "read" }) =>
      link.visit(JSON.stringify(data), new AbortController().signal);
    assert.equal((await (await visit()).json()).title, "Guest 🐾");
    assert.equal((await visit({ kind: "post", messageId: room, text: "viewer", targets: [] })).status, 403);
    assert.equal((await visit({ kind: "unrelated" })).status, 400);
    assert.equal(calls, 2);
    stop();
    assert.equal((await visit()).status, 503);
    await start();
    assert.equal((await visit()).status, 200);
    assert.equal(calls, 3);
    const original = peer;
    const exit = new Promise(resolve => original.once("exit", resolve));
    original.kill();
    await exit;
    assert.equal((await visit()).status, 503);
    assert.equal(peer, original, "Respect the reconnect cooldown");
    await delay(1550);
    holdGreeting = true;
    const controller = new AbortController();
    const message = { kind: "post", messageId: room, text: "canceled", targets: [] };
    let canceled;
    const pending = link.visit(JSON.stringify(message), controller.signal)
      .then(response => { canceled = response.status; });
    assert.notEqual(peer, original);
    controller.abort();
    await new Promise(setImmediate);
    assert.equal(canceled, 503, "An aborted post must not wait for a slow SSH greeting");
    await pending;
    const resumed = visit();
    peer.stdout.resume();
    assert.equal((await resumed).status, 200);
    assert.equal(calls, 4, "Never replay a post across a restart");
    link.close();
    assert.equal((await visit()).status, 503);
  } finally {
    link?.close();
    stop?.();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

export async function verifyRoomService(isolatedModule) {
  for (const platform of ["linux", "darwin"]) await verify(platform, isolatedModule);
  console.log("Paired room stdio, private socket, host restart and reconnect passed");
}
