"""Synthetic stdio and metadata only. Never open a real socket or look up a login."""

import importlib.util
import io
import os
import socket
import stat
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("invitation_peer", Path(__file__).with_name("invitation_peer.py"))
peer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(peer)
CHALLENGE = b"01" * 16
PORT = b"16772"
READY = b"BP1 ready " + PORT + b" " + CHALLENGE + b"\n"
PREFIX = b"BP1 invite " + CHALLENGE + b" "
LINK = b"http://127.0.0.1:16772/web-index.html?room=00000000-1234-4321-a456-000000000000#" + b"A" * 43
FRAME = PREFIX + LINK + b"\n"
QUEUED = b"BP1 queued " + CHALLENGE + b"\n"


class Pipe:
    def __init__(self, ready, reply):
        self.output = io.BytesIO(ready + reply)
        self.received = []
        self.done = False

    def makefile(self, mode):
        assert mode == "rb"
        return self.output

    def sendall(self, data):
        self.received.append(data)

    def shutdown(self, side):
        assert side == socket.SHUT_WR
        self.done = True


class TestPeer(unittest.TestCase):
    def handoff(self, frame=FRAME, ready=READY, reply=QUEUED):
        client = Pipe(ready, reply)
        output = io.BytesIO()
        result = peer.relay(client, io.BytesIO(frame), output, PORT)
        return result, client, output.getvalue()

    def test_handoff(self):
        result, client, output = self.handoff()
        self.assertTrue(result and client.done and client.received == [FRAME])
        self.assertTrue(output == READY + QUEUED)

    def test_no_invitation_until_ready(self):
        for bad in (b"", READY[:-1], b"data\n", READY.replace(PORT, b"6772"), READY.replace(CHALLENGE, b"x")):
            result, client, output = self.handoff(ready=bad)
            self.assertFalse(result or client.received or output)

    def test_only_one_matching_frame(self):
        for bad in (b"", FRAME[:-1], FRAME * 2, FRAME + b"\n", FRAME + b"x", b"B" * 8000,
                    FRAME.replace(PORT, b"16773"), FRAME.replace(PORT, b"6772"),
                    FRAME.replace(CHALLENGE, b"20" * 16), FRAME.replace(b"4321", b"7321"),
                    FRAME.replace(b"#", b"%23"), FRAME.replace(b"web-", b"\xffeb-"),
                    FRAME.replace(b"127.0.0.1", b"localhost"), FRAME.replace(b"http:", b"https:")):
            result, client, output = self.handoff(frame=bad)
            self.assertFalse(result or client.received)
            self.assertTrue(output == READY)

    def test_only_complete_queue_ack(self):
        for bad in (b"", QUEUED[:-1], QUEUED * 2, READY + QUEUED, QUEUED.replace(CHALLENGE, b"20" * 16)):
            result, client, output = self.handoff(reply=bad)
            self.assertFalse(result)
            self.assertTrue(client.done and output == READY)

    def test_private_paths_and_identity(self):
        with tempfile.TemporaryDirectory(prefix="bp-invite-", dir="/tmp") as scratch:
            home = Path(scratch).resolve()
            login = SimpleNamespace(pw_dir=str(home))
            for system, suffix in (("linux", ".cache/build-point"), ("darwin", "Library/Caches/BuildPoint")):
                folder = home / suffix
                folder.mkdir(parents=True, mode=0o700)
                with patch.object(peer, "sys", SimpleNamespace(platform=system)), \
                        patch.object(peer.pwd, "getpwuid", return_value=login):
                    for isolated in (True, False):
                        path = folder / ("invite-test-v1.sock" if isolated else "invite-v1.sock")
                        info = SimpleNamespace(st_uid=os.getuid(), st_dev=1, st_ino=10, st_mode=stat.S_IFSOCK | 0o600)
                        lstat = Path.lstat
                        with patch.object(Path, "lstat", lambda p: info if p == path else lstat(p)):
                            self.assertEqual(peer.inbox(isolated), (str(path), 1, 10))
                            info.st_uid += 1
                            with self.assertRaises(PermissionError):
                                peer.inbox(isolated)
                            info.st_uid -= 1
                            for mode in (stat.S_IFSOCK | 0o660, stat.S_IFREG | 0o600, stat.S_IFLNK | 0o600):
                                info.st_mode = mode
                                with self.assertRaises(PermissionError):
                                    peer.inbox(isolated)
                    folder.chmod(0o770)
                    with self.assertRaises(PermissionError):
                        peer.inbox(False)


if __name__ == "__main__":
    unittest.main()
