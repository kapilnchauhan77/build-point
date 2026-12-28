"""One Build Point invitation per SSH session. Only the app's local guest socket is reachable."""
import asyncio
import io
import json
import math
import os
import pwd
import re
import stat
import sys
from http.client import HTTPException, parse_headers
from pathlib import Path

MAX_BODY = 64 * 1024
MAX_RESULT = 4 * 1024 * 1024
MAX_ACTIVE = 4
MAX_FRAME = MAX_BODY + 1024
MAC = sys.platform == "darwin"
ROOM = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
MESSAGE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
                     r"|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff", re.I)
SECRET = re.compile(r"[A-Za-z0-9_-]{43}")


def guest_socket(isolated):
    # Check on every connection. The app recreates this socket after a restart.
    uid = os.getuid()
    parent = Path(pwd.getpwuid(uid).pw_dir) / ("Library/Caches/BuildPoint" if MAC else ".cache/build-point")
    path = parent / ("guest-test-v1.sock" if isolated else "guest-v1.sock")
    directory, endpoint = parent.lstat(), path.lstat()
    if (directory.st_uid != uid or not stat.S_ISDIR(directory.st_mode) or directory.st_mode & 0o022
            or endpoint.st_uid != uid or not stat.S_ISSOCK(endpoint.st_mode) or endpoint.st_mode & 0o077
            or any(folder.is_symlink() for folder in parent.parents)):
        raise PermissionError
    return path


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode(
        "utf-8", "backslashreplace")


def finite(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError
    return number


def positive(value):
    return type(value) is int and 0 < value <= 2**53 - 1


def units(text):
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def visit_body(visit):
    # Check the two strict RoomVisit shapes here. The app validates and authorizes each visit.
    if not isinstance(visit, dict):
        return None
    if visit.get("kind") == "read":
        if (visit.keys() - {"kind", "before", "version", "waitForChange"}
                or not positive(visit.get("before", 1))
                or not isinstance(visit.get("waitForChange", False), bool)
                or not isinstance(visit.get("version", ""), str)
                or units(visit.get("version", "")) > 100):
            return None
    elif visit.get("kind") == "post":
        if (visit.keys() != {"kind", "messageId", "text", "targets"}
                or not isinstance(visit["messageId"], str) or not MESSAGE.fullmatch(visit["messageId"])
                or not isinstance(visit["text"], str) or not 1 <= units(visit["text"].strip()) <= 8000
                or not isinstance(visit["targets"], list) or len(visit["targets"]) > 32
                or any(not isinstance(t, str) or not 1 <= units(t) <= 128 for t in visit["targets"])):
            return None
    else:
        return None
    data = encode(visit)
    return data if len(data) <= MAX_BODY else None


async def read_result(reader, headers):
    # Node may stream the room page in chunks or send a single fixed-length body.
    if headers.get("Transfer-Encoding", "").lower() == "chunked":
        data = bytearray()
        while True:
            line = await reader.readuntil(b"\r\n")
            if not re.fullmatch(rb"[0-9A-Fa-f]{1,8}\r\n", line):
                raise ValueError
            size = int(line, 16)
            if len(data) + size > MAX_RESULT:
                raise ValueError
            data.extend(await reader.readexactly(size))
            if await reader.readexactly(2) != b"\r\n":
                raise ValueError
            if not size:
                break
    else:
        size = int(headers.get("Content-Length", "-1"))
        if not 0 < size <= MAX_RESULT:
            raise ValueError
        data = await reader.readexactly(size)
    body = json.loads(data.decode("utf-8"), parse_float=finite, parse_constant=finite)
    if not isinstance(body, dict):
        raise ValueError
    return body


async def exchange(auth, data, isolated):
    reader, writer = await asyncio.open_unix_connection(guest_socket(isolated), limit=16 * 1024)
    try:
        port = 6773 if MAC else 6772
        host = f"127.0.0.1:{port + 10000 if isolated else port}"
        writer.write((
            f"POST /api/room HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\n"
            f"X-Orca-Room: {auth['room']}\r\nAuthorization: Bearer {auth['secret']}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n"
        ).encode("ascii") + data)
        await writer.drain()
        head = io.BytesIO(await reader.readuntil(b"\r\n\r\n"))
        status_line = head.readline()
        if not re.fullmatch(rb"HTTP/1\.[01] [0-9]{3}(?: [^\r\n]*)?\r\n", status_line):
            raise ValueError
        status = int(status_line.split()[1])
        headers = parse_headers(head)
        if status == 200:
            return {"status": 200, "body": await read_result(reader, headers)}
        if status == 429:
            retry = headers.get("X-Orca-Retry-Ms", "")
            if re.fullmatch("[0-9]{1,4}", retry):
                return {"status": 429, "retryMs": min(1000, int(retry))}
        return {"status": status if status in (400, 403, 409, 429) else 503}
    finally:
        writer.close()


async def request(auth, data, isolated):
    try:
        return await asyncio.wait_for(exchange(auth, data, isolated), timeout=12)
    except (OSError, ValueError, LookupError, RecursionError, HTTPException, asyncio.LimitOverrunError,
            asyncio.IncompleteReadError, asyncio.TimeoutError):
        return {"status": 503}


async def frame(reader):
    line = await reader.readline()
    if not line.endswith(b"\n") or len(line) > MAX_FRAME:
        return None
    value = json.loads(line.decode("utf-8"), parse_float=finite, parse_constant=finite)
    return value if isinstance(value, dict) else None


async def session(reader, writer, isolated):
    async def send(value):
        writer.write(encode(value) + b"\n")
        await asyncio.wait_for(writer.drain(), timeout=15)

    await send({"ready": 1})
    auth = await frame(reader)
    if (not auth or auth.keys() != {"room", "secret"}
            or not isinstance(auth["room"], str) or not ROOM.fullmatch(auth["room"])
            or not isinstance(auth["secret"], str) or not SECRET.fullmatch(auth["secret"])):
        return
    # A pending long poll must not block posting or cancellation. There is no waiting queue.
    pending = {}
    incoming = asyncio.create_task(frame(reader))
    try:
        while True:
            done, _ = await asyncio.wait([incoming, *pending.values()], return_when=asyncio.FIRST_COMPLETED)
            if incoming in done:
                item = incoming.result()
                if not item:
                    return
                if item.keys() == {"cancel"} and positive(item["cancel"]):
                    task = pending.pop(item["cancel"], None)
                    if task:
                        task.cancel()
                        await asyncio.gather(task, return_exceptions=True)
                elif item.keys() == {"id", "visit"} and positive(item["id"]) and item["id"] not in pending:
                    key = item["id"]
                    data = visit_body(item["visit"])
                    if data is None:
                        await send({"id": key, "status": 400})
                    elif len(pending) >= MAX_ACTIVE:
                        await send({"id": key, "status": 429, "retryMs": 500})
                    else:
                        pending[key] = asyncio.create_task(request(auth, data, isolated))
                else:
                    return
                incoming = asyncio.create_task(frame(reader))
            for key, task in list(pending.items()):
                if task in done:
                    del pending[key]
                    await send({"id": key, **task.result()})
    finally:
        tasks = [incoming, *pending.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def main(isolated):
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=MAX_FRAME)
    source, _ = await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer)
    sink, protocol = await loop.connect_write_pipe(asyncio.streams.FlowControlMixin, sys.stdout.buffer)
    writer = asyncio.StreamWriter(sink, protocol, None, loop)
    try:
        await session(reader, writer, isolated)
    finally:
        source.close()
        writer.close()


if __name__ == "__main__":
    if sys.platform not in ("darwin", "linux") or sys.argv[1:] not in ([], ["--isolated"]):
        sys.exit(2)
    try:
        asyncio.run(main(bool(sys.argv[1:])))
    except (OSError, ValueError, RecursionError, asyncio.TimeoutError, KeyboardInterrupt):
        sys.exit(1)
