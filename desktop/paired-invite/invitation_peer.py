"""Relay one invitation from SSH stdin to the current login's desktop inbox."""

import os
import pwd
import re
import signal
import socket
import stat
import sys
from pathlib import Path


READY = re.compile(rb"BP1 ready (1?677[23]) ([a-f0-9]{32})\n")
LINK = re.compile(
    rb"http://127\.0\.0\.1:(1?677[23])/web-index\.html\?room="
    rb"[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}#[\w-]{43}"
)


def inbox(isolated):
    uid = os.getuid()
    home = Path(pwd.getpwuid(uid).pw_dir)
    if not home.is_absolute() or home.resolve(strict=True) != home:
        raise PermissionError
    parts = ("Library", "Caches", "BuildPoint") if sys.platform == "darwin" else (".cache", "build-point")
    parent = home
    for part in ("", *parts):
        parent /= part
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or info.st_mode & 0o022:
            raise PermissionError
    path = parent / ("invite-test-v1.sock" if isolated else "invite-v1.sock")
    info = path.lstat()
    if (len(os.fsencode(path)) >= 104 or not stat.S_ISSOCK(info.st_mode)
            or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o600):
        raise PermissionError
    return str(path), info.st_dev, info.st_ino


def relay(peer, source, target, port):
    # The actual inbox supplies a fresh challenge. Never ask for the link
    # until the receiver is listening on the expected side of the pair.
    with peer.makefile("rb") as reader:
        greeting = reader.readline(65)
        ready = READY.fullmatch(greeting)
        if not ready or ready[1] != port:
            return False
        target.write(greeting)
        target.flush()
        frame = source.read(209)
        prefix = b"BP1 invite " + ready[2] + b" "
        if not frame.startswith(prefix) or not frame.endswith(b"\n"):
            return False
        link = LINK.fullmatch(frame[len(prefix):-1])
        if not link or link[1] != port:
            return False
        peer.sendall(frame)
        peer.shutdown(socket.SHUT_WR)
        queued = b"BP1 queued " + ready[2] + b"\n"
        if reader.read(len(queued) + 1) != queued:
            return False
        target.write(queued)
        target.flush()
        return True


def main():
    if sys.platform not in ("darwin", "linux") or sys.argv[1:] not in ([], ["--isolated"]):
        return False
    isolated = bool(sys.argv[1:])
    port = (6772 if sys.platform == "darwin" else 6773) + (10000 if isolated else 0)
    signal.alarm(15)
    endpoint = inbox(isolated)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
        peer.settimeout(8)
        peer.connect(endpoint[0])
        if inbox(isolated) != endpoint:
            return False
        return relay(peer, sys.stdin.buffer, sys.stdout.buffer, str(port).encode("ascii"))


if __name__ == "__main__":
    try:
        ok = main()
    except Exception:
        ok = False
    sys.exit(0 if ok else 1)
