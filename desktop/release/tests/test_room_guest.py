"""Exercise the isolated guest process against disposable local Unix sockets, without SSH."""
import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "room_guest.py"
AUTH = {"room": "a1234567-1234-4abc-9191-abcdef012345", "secret": "q" * 43}
READ = {"kind": "read", "version": "last", "waitForChange": True}
POST = {"kind": "post", "messageId": "f1234567-1234-4abc-9191-abcdef012345",
        "text": "Question • 雪 🌒", "targets": ["review"]}
# Redirect the account database lookup, since the client must ignore HOME and XDG overrides.
BOOT = """
import asyncio, http.client, pwd, runpy, sys, types
home, platform = sys.argv[1:3]
pwd.getpwuid = lambda uid: types.SimpleNamespace(pw_dir=home)
sys.platform = platform
sys.argv = sys.argv[3:]
runpy.run_path(sys.argv[0], run_name="__main__")
"""


async def soon(awaitable):
    return await asyncio.wait_for(awaitable, timeout=5)


def send(process, *frames):
    for frame in frames:
        process.stdin.write(json.dumps(frame).encode() + b"\n")


async def receive(process):
    return json.loads(await soon(process.stdout.readline()))


class GuestTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # Release staging paths can already exceed the Unix socket address limit.
        base = os.path.realpath(tempfile.gettempdir())
        folder = tempfile.TemporaryDirectory(dir=base if len(os.fsencode(base)) < 40 else "/tmp")
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()

    async def client(self, platform="linux", isolated=False, auth=AUTH):
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-I", "-B", "-u", "-c", BOOT, str(self.home), platform, str(SCRIPT),
            *(["--isolated"] if isolated else []),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        self.addAsyncCleanup(self.finish, process)
        self.assertEqual(await receive(process), {"ready": 1})
        send(process, auth)
        return process

    async def finish(self, process):
        process.stdin.close()
        try:
            await soon(process.wait())
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()
        self.assertEqual(await process.stderr.read(), b"")

    async def listen(self, platform="linux", isolated=False):
        folder = self.home / ("Library/Caches/BuildPoint" if platform == "darwin" else ".cache/build-point")
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = folder / ("guest-test-v1.sock" if isolated else "guest-v1.sock")
        self.incoming = asyncio.Queue()

        def connected(reader, writer):
            self.addCleanup(writer.close)
            self.incoming.put_nowait((reader, writer))

        server = await asyncio.start_unix_server(connected, path)
        path.chmod(0o600)
        self.addCleanup(server.close)
        return path

    async def request(self, visit, port=6772):
        reader, writer = await soon(self.incoming.get())
        header = await soon(reader.readuntil(b"\r\n\r\n"))
        method, *fields = header.decode().strip().split("\r\n")
        self.assertEqual(method, "POST /api/room HTTP/1.1")
        headers = dict(field.split(": ", 1) for field in fields)
        self.assertEqual(headers["Host"], f"127.0.0.1:{port}")
        self.assertEqual(headers["Origin"], f"http://127.0.0.1:{port}")
        self.assertEqual(headers["X-Orca-Room"], AUTH["room"])
        self.assertEqual(headers["Authorization"], "Bearer " + AUTH["secret"])
        self.assertEqual(headers["Content-Type"], "application/json")
        body = await soon(reader.readexactly(int(headers["Content-Length"])))
        self.assertEqual(json.loads(body), visit)
        return reader, writer

    async def test_both_origins_and_test_sockets_are_fixed(self):
        for platform, port in [("linux", 6772), ("darwin", 6773)]:
            for isolated in [False, True]:
                with self.subTest(platform=platform, isolated=isolated):
                    await self.listen(platform, isolated)
                    client = await self.client(platform, isolated)
                    send(client, {"id": 1, "visit": POST})
                    _, writer = await self.request(POST, port + (10000 if isolated else 0))
                    writer.write(b'HTTP/1.1 200 OK\r\nContent-Length: 13\r\n\r\n{"online":[]}')
                    self.assertEqual(await receive(client), {"id": 1, "status": 200, "body": {"online": []}})
                    client.stdin.close()
                    self.assertEqual(await soon(client.wait()), 0)

    async def test_post_overtakes_long_read_and_cancel_disconnects_only_that_read(self):
        await self.listen()
        client = await self.client()
        send(client, {"id": 1, "visit": READ})
        poll, _ = await self.request(READ)
        send(client, {"id": 2, "visit": POST})
        _, writer = await self.request(POST)
        writer.write(b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'
                     b'5\r\n{"v":\r\n2\r\n2}\r\n0\r\n\r\n')
        self.assertEqual(await receive(client), {"id": 2, "status": 200, "body": {"v": 2}})
        send(client, {"cancel": 1})
        self.assertEqual(await soon(poll.read()), b"")
        send(client, {"id": 3, "visit": READ})
        _, writer = await self.request(READ)
        writer.write(b"HTTP/1.1 429 Busy\r\nX-Orca-Retry-Ms: 321\r\n\r\n")
        self.assertEqual(await receive(client), {"id": 3, "status": 429, "retryMs": 321})

    async def test_saturated_reads_have_no_queue_and_eof_disconnects_all(self):
        await self.listen()
        client = await self.client()
        polls = []
        for key in range(1, 5):
            send(client, {"id": key, "visit": READ})
            polls.append((await self.request(READ))[0])
        send(client, {"id": 5, "visit": READ})
        self.assertEqual(await receive(client), {"id": 5, "status": 429, "retryMs": 500})
        client.stdin.close()
        self.assertEqual(await soon(client.wait()), 0)
        self.assertEqual(await client.stdout.read(), b"")
        for poll in polls:
            self.assertEqual(await soon(poll.read()), b"")

    async def test_missing_public_and_linked_sockets_recover_when_private(self):
        client = await self.client()
        async def unavailable():
            send(client, {"id": 1, "visit": READ})
            self.assertEqual(await receive(client), {"id": 1, "status": 503})

        await unavailable()
        path = await self.listen()
        path.chmod(0o660)
        await unavailable()
        path.chmod(0o600)
        path.parent.chmod(0o770)
        await unavailable()
        path.parent.chmod(0o700)
        for item in [path, path.parent]:
            moved = item.with_suffix(".original")
            item.rename(moved)
            item.symlink_to(moved)
            await unavailable()
            item.unlink()
            moved.rename(item)
        self.assertTrue(self.incoming.empty())
        send(client, {"id": 2, "visit": READ})
        _, writer = await self.request(READ)
        writer.write(b"HTTP/1.1 403 Forbidden\r\n\r\nprivate error text")
        self.assertEqual(await receive(client), {"id": 2, "status": 403})

    async def test_only_one_well_formed_invitation_and_typed_visits(self):
        await self.listen()
        for auth in [{**AUTH, "room": AUTH["room"].replace("4abc", "1abc")},
                     {**AUTH, "secret": "x" * 42 + "\n"}, {**AUTH, "path": "/other"}]:
            client = await self.client(auth=auth)
            self.assertEqual(await soon(client.stdout.read()), b"")
        client = await self.client()
        for index, visit in enumerate([
            {"kind": "rpc"}, {**READ, "path": "/rpc"}, {**READ, "before": True},
            {**POST, "text": "🌒" * 4001}, {**POST, "targets": ["bot"] * 33},
            {**POST, "messageId": "not a uuid"}, {**POST, "url": "http://example.invalid"},
        ], 1):
            send(client, {"id": index, "visit": visit})
            self.assertEqual(await receive(client), {"id": index, "status": 400})
        send(client, AUTH)
        self.assertEqual(await soon(client.stdout.read()), b"")
        self.assertTrue(self.incoming.empty())

    async def test_oversized_or_truncated_frames_and_invalid_ids_do_not_reach_the_app(self):
        await self.listen()
        for payload in (b'{"id":1,"visit":{"kind":"read"}}', b"x" * 70000 + b"\n",
                        b'{"id":true,"visit":{"kind":"read"}}\n',
                        b'{"id":0,"visit":{"kind":"read"}}\n'):
            client = await self.client()
            client.stdin.write(payload)
            client.stdin.close()
            self.assertEqual(await soon(client.stdout.read()), b"")
        self.assertTrue(self.incoming.empty())

    async def test_errors_never_forward_content_or_follow_redirects(self):
        await self.listen()
        client = await self.client()
        for status in (400, 409, 503, 302, 500):
            send(client, {"id": status, "visit": READ})
            _, writer = await self.request(READ)
            writer.write(f"HTTP/1.1 {status} Error\r\nLocation: /other\r\n\r\nignored".encode())
            self.assertEqual(await receive(client), {"id": status, "status": status if status in (400, 409) else 503})
        for bad in [b"Content-Length: 2\r\n\r\n[]", b"Content-Length: 9000000\r\n\r\n",
                    b'Content-Length: 9\r\n\r\n{"x":NaN}',
                    b"Transfer-Encoding: chunked\r\n\r\nnot-hex\r\n"]:
            send(client, {"id": 1, "visit": READ})
            _, writer = await self.request(READ)
            writer.write(b"HTTP/1.1 200 OK\r\n" + bad)
            self.assertEqual(await receive(client), {"id": 1, "status": 503})
