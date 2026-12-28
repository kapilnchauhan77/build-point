"""Construct small, deterministic Git-format buffers without Git or a real repository."""

import hashlib
from pathlib import Path
import struct
import zlib


class Fixture:
    def __init__(self, root, *, algorithm="sha1", linked=False):
        self.root = root
        self.algorithm = algorithm
        self.objects = {}
        self.common = root / (".git-common" if linked else ".git")
        self.local = self.common / "worktrees" / "demo" if linked else self.common
        for directory in [self.local, self.common / "objects", self.common / "refs/heads"]:
            directory.mkdir(parents=True, exist_ok=True)
        if linked:
            (root / ".git").write_text(f"gitdir: {self.local}\n")
            (self.local / "commondir").write_text("../..\n")
            (self.local / "gitdir").write_text(f"{root}/.git\n")
        (self.local / "HEAD").write_text("ref: refs/heads/main\n")

    def digest(self, data):
        return hashlib.new(self.algorithm, data).digest()

    def obj(self, kind, body):
        data = f"{kind} {len(body)}\0".encode() + body
        oid = self.digest(data)
        self.objects[oid] = (kind, body, data)
        return oid

    def object_file(self, oid):
        return self.common / "objects" / oid.hex()[:2] / oid.hex()[2:]

    def write_loose(self):
        for oid, (_, _, data) in self.objects.items():
            file = self.object_file(oid)
            file.parent.mkdir(exist_ok=True)
            file.write_bytes(zlib.compress(data))

    def tree(self, files):
        dirs = {}
        parts = {}
        for name, body in files.items():
            base, sep, rel = name.partition("/")
            if sep:
                dirs.setdefault(base, {})[rel] = body
            else:
                parts[name] = b"100644 " + name.encode() + b"\0" + self.obj("blob", body)
        for name, contents in dirs.items():
            parts[name + "/"] = b"40000 " + name.encode() + b"\0" + self.tree(contents)
        return self.obj("tree", b"".join(parts[key] for key in sorted(parts)))

    def commit(self, files, *, packed_refs=False):
        tree = self.tree(files)
        signature = "Fixture <fixture@invalid> 1700000000 +0000"
        content = f"tree {tree.hex()}\nauthor {signature}\ncommitter {signature}\n\nSynthetic\n"
        self.tip = self.obj("commit", content.encode())
        if packed_refs:
            (self.common / "packed-refs").write_text(f"# pack-refs with: sorted\n{self.tip.hex()} refs/heads/main\n")
        else:
            (self.common / "refs/heads/main").write_text(f"{self.tip.hex()}\n")

    def index(self, files, *, version=2):
        body = bytearray(struct.pack(">4sII", b"DIRC", version, len(files)))
        prev = b""
        for name in sorted(files):
            raw = name.encode()
            value = files[name]
            row = struct.pack(">10I", 0, 0, 0, 0, 0, 0, 0o100644, 0, 0, len(value))
            row += self.obj("blob", value) + struct.pack(">H", len(raw))
            if version == 4:
                keep = 0
                while keep < min(len(prev), len(raw)) and prev[keep] == raw[keep]:
                    keep += 1
                row += bytes([len(prev) - keep]) + raw[keep:] + b"\0"
                prev = raw
            else:
                row += raw + b"\0"
                row += b"\0" * (-len(row) % 8)
            body += row
        (self.local / "index").write_bytes(body + self.digest(body))

    def work(self, files):
        for path, content in files.items():
            name = self.root / path
            name.parent.mkdir(exist_ok=True, parents=True)
            name.write_bytes(content)

    def pack(self, *, delta_pair=None):
        directory = self.common / "objects/pack"
        directory.mkdir(exist_ok=True)
        pack = bytearray(struct.pack(">4sII", b"PACK", 2, len(self.objects)))
        records = {}
        for oid, (kind, body, _) in self.objects.items():
            code = {"commit": 1, "tree": 2, "blob": 3}[kind]
            base = b""
            if delta_pair and oid == delta_pair[1]:
                code = 7
                base = delta_pair[0]
                src = self.objects[base][1]
                assert len(body) < 128 and len(src) < 128
                body = bytes([len(src), len(body), len(body)]) + body
            size = len(body)
            hdr = bytearray([(code << 4) | (size & 15)])
            size >>= 4
            while size:
                hdr[-1] |= 128
                hdr.append(size & 127)
                size >>= 7
            record = hdr + base + zlib.compress(body)
            records[oid] = (zlib.crc32(record), len(pack))
            pack += record
        trailer = self.digest(pack)
        self.pack_path = directory / f"pack-{trailer.hex()}.pack"
        self.pack_path.write_bytes(pack + trailer)
        keys = sorted(records)
        fanout = [sum(k[0] <= i for k in keys) for i in range(256)]
        index = struct.pack(">II256I", 0xFF744F63, 2, *fanout)
        index += b"".join(keys)
        for item in [0, 1]:
            index += b"".join(struct.pack(">I", records[k][item]) for k in keys)
        index += trailer
        self.pack_path.with_suffix(".idx").write_bytes(index + self.digest(index))
