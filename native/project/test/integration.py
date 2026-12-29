"""Black-box checks with disposable paths, a fresh profile and synthetic objects only."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures import Fixture
CORE, VIEWER = (str(Path(p).resolve(strict=True)) for p in sys.argv[1:3])
ORIGINAL_FOLDER = "Reopen the original registered project folder."
WORKSPACE_BUSY = "The workspace is busy. Try again in a moment."
os.umask(0o077)


def invoke(exe, data):
    payload = data if isinstance(data, bytes) else (json.dumps(data) + "\n").encode()
    out = subprocess.run([exe], input=payload, cwd=home, env=env, capture_output=True, timeout=8)
    assert out.returncode == 0 and not out.stderr and out.stdout.count(b"\n") == 1, out
    assert b"SUPPRESSED_CANARY" not in out.stdout, "Excluded content was disclosed"
    return json.loads(out.stdout)


def register(root, writable=False):
    reply = invoke(CORE, dict(op="project", path=str(root), title="Synthetic review", write=writable))
    assert reply["ok"], reply
    return reply["project"]


def view(op, **args):
    return invoke(VIEWER, dict(op=op, project=project, **args))


def failed_lookup(reply, reason):
    # No partial content, write capability, version or path on either failure.
    if reason == WORKSPACE_BUSY:
        assert reply.get("busy") is True, reply
    else:
        assert "busy" not in reply, reply
    assert {k: v for k, v in reply.items() if v and k != "busy"} == {"error": reason}, reply


with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp).resolve()
    env = dict(PATH="/nonexistent", HOME=str(home), BUILD_POINT_HOME=str(home / "profile"))
    root = home / "review"
    root.mkdir()
    project = register(root)
    (root / "readme.txt").write_text("Hello\n")

    def put(name, text=b"SUPPRESSED_CANARY"):
        file = root / name
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_bytes(text if isinstance(text, bytes) else text.encode())

    def denied(op="read", **kwargs):
        reply = view(op, **kwargs)
        assert not reply["ok"] and reply["error"] and not reply["lines"] and not reply["files"], reply

    def paths(reply):
        assert reply["ok"], reply
        return [f["path"] for f in reply["files"]]

    def safe_lines(reply):
        assert reply["ok"], reply
        return [r["text"] for r in reply["lines"]]

    put("src/build one.txt", "first\r\nsecond\n\nlast")
    put("src/ää.txt", "☺")
    put("src/.gitignore", "local.txt\n")
    put("src/local.txt")
    put(".gitignore", "*.skip\nignored/\n!ok.skip\n")
    put("ok.skip", "included")
    put("no.skip")
    put("ignored/readme")
    put("nested/.git/HEAD")
    put("nested/source.txt")
    put("node_modules/foo.js")
    put(".gitconfig")
    put("my.credentials.json")
    put("src/.env.local")
    put("private-key")
    put("ID_ED25519.pub")
    put(".ssh/key")
    put("key.pem")
    put("tokens.yml")
    put("back\\slash")
    put("unsafe\nname")
    put("unsafe\u202ename")
    put("unsafe\x1bname")
    put("unsafe\x7fname")
    if sys.platform != "darwin":
        with open(os.fsencode(root) + b"/invalid\xff", "wb") as f:
            f.write(b"SUPPRESSED_CANARY")
    hidden = home / "other"
    hidden.mkdir()
    (hidden / "outside").write_text("SUPPRESSED_CANARY")
    (root / "link").symlink_to(hidden / "outside")
    (root / "parent").symlink_to(hidden)
    (root / "src/loop").symlink_to(root)
    os.link(hidden / "outside", root / "hardlink")
    os.mkfifo(root / "fifo")
    visible = ["ok.skip", "readme.txt", "src/build one.txt", "src/ää.txt"]
    tree = view("tree")
    assert paths(tree) == visible and tree["total"] == 4 and not tree["partial"], tree
    assert paths(view("tree", query="SrC")) == visible[2:]
    assert paths(view("tree", query="ÄÄ")) == visible[3:]
    first = view("tree", limit=2)
    assert first["next"] == 3 and paths(first) == visible[:2], first
    assert paths(view("tree", start=first["next"], limit=2)) == visible[2:]
    assert paths(view("tree", start=2**64-1)) == []
    assert safe_lines(view("read", path="readme.txt")) == ["Hello"]
    page = view("read", path=visible[2], start=2, limit=2)
    assert page["total"] == 4 and page["next"] == 4
    assert safe_lines(page) == ["second", ""] and [r["new"] for r in page["lines"]] == [2, 3]
    for name in ["", ".", "..", "../other/outside", "src/../readme.txt", "src//ää.txt", "src/", "src/./ää.txt",
                 str(hidden / "outside"), "link", "hardlink", "parent/outside", "fifo", "src/loop/readme.txt",
                 "nested/source.txt", ".git/HEAD", ".gitignore", "src/local.txt", "no.skip", "ignored/readme",
                 "node_modules/foo.js", ".gitconfig", "my.credentials.json", "src/.env.local", "private-key",
                 "ID_ED25519.pub", ".ssh/key", "key.pem", "tokens.yml", "back\\slash", "unsafe\nname",
                 "unsafe\u202ename", "unsafe\x1bname", "unsafe\x7fname", "a" * 2048]:
        denied(path=name)
    for raw in (b"bad", b"{}\n{}", b"x" * 17000, {"op": "tree", "root": str(hidden), "project": project},
                {"op": "tree", "project": 0}, {"op": "tree", "project": 777}):
        assert not invoke(VIEWER, raw)["ok"]
    for body in (b"\xff", b"\x00hello", b"escape\x1b[2K", b"bad\rreturn", b"x" * 524289):
        put("data.txt", body)
        denied(path="data.txt")
    for marker in ("password = ", '"aPi_kEY" : ', "https://bob:SUPPRESSED_CANARY@example.org", "ghp_",
                   "-----BEGIN OPENSSH PRIVATE KEY-----", "Bearer ", "AWS_SECRET_ACCESS_KEY=", "tokens\nToken = "):
        put("data.txt", "innocent\n" + marker + "SUPPRESSED_CANARY")
        denied(path="data.txt", limit=1)
    put("data.txt", "a" * 2047 + "€more\n")
    page = view("read", path="data.txt")
    assert page["partial"] and safe_lines(page) == ["a" * 2047 + "…"]
    put("data.txt", "\n" * 524288)
    page = view("read", path="data.txt", limit=1000)
    assert page["total"] == 524288 and page["next"] == 501 and len(page["lines"]) == 500
    put("data.txt", "")
    assert safe_lines(view("read", path="data.txt")) == []
    parked = home / "parked"
    root.rename(parked)
    root.mkdir()
    put("readme.txt")
    for _ in range(2):
        failed_lookup(view("read", path="readme.txt"), ORIGINAL_FOLDER)
    (root / "readme.txt").unlink()
    root.rmdir()
    root.symlink_to(parked)
    failed_lookup(view("read", path="readme.txt"), ORIGINAL_FOLDER)
    root.unlink()
    parked.rename(root)
    assert safe_lines(view("read", path="readme.txt")) == ["Hello"]
    print("Project tree, paging, owner identity, text, ignored and excluded paths passed.")

    plain = view("status")
    assert plain["ok"] and not plain["git"] and not plain["partial"], plain
    denied("diff", path="readme.txt")
    assert view("review") == plain

    def fresh(name, **kwargs):
        global project, root
        root = home / name
        root.mkdir()
        project = register(root)
        return Fixture(root, **kwargs)

    repo = fresh("review-git")
    head = {"src/demo.txt": b"keep\nbefore\nend\n", "old name": b"moved\n",
            "move-me": b"unstaged rename\n", "deleted": b"1\n2\n",
            "binary": b"\0old", "reverted": b"fine\n", "gone": b"was here\n",
            "same": b"equal\n", ".env": b"SUPPRESSED_CANARY"}
    index = dict(head)
    index["src/demo.txt"] = b"keep\nstage one\nend\n"
    index["renamed"] = index.pop("old name")
    index["added"] = b"newly staged\n"
    index["reverted"] = b"pending\n"
    index.pop("deleted")
    work = dict(index)
    work["src/demo.txt"] = b"keep\nfinal\nextra\nend\n"
    work["moved"] = work.pop("move-me")
    work["renamed"] += b"another line\n"
    work["reverted"] = b"fine\n"
    work["binary"] = b"\0new"
    work["untracked"] = b"no newline"
    work[".env"] = b"SUPPRESSED_CANARY with changes"
    work.pop("gone")
    repo.commit(head)
    repo.index(index)
    repo.write_loose()
    repo.work(work)
    status = view("status")
    assert status["git"] and status["branch"] == "main" and not status["partial"], status
    assert (status["total"], status["added"], status["removed"]) == (9, 5, 4), status
    assert paths(status) == sorted(["added", "binary", "deleted", "gone", "moved", "renamed", "reverted",
                                    "src/demo.txt", "untracked"])
    changes = {f["path"]: f for f in status["files"]}
    assert changes["deleted"]["staged"] and not changes["deleted"]["unstaged"]
    assert changes["gone"]["unstaged"] and not changes["gone"]["staged"]
    assert changes["binary"]["binary"] and changes["untracked"]["status"] == "untracked"
    assert changes["renamed"]["staged"] and changes["renamed"]["unstaged"]
    assert changes["renamed"]["previous"] == "old name" and changes["renamed"]["added"] == 1
    assert changes["moved"]["previous"] == "move-me" and not changes["moved"]["staged"]
    assert changes["moved"]["unstaged"] and changes["reverted"]["staged"]
    assert paths(view("status", query="OLD Name")) == ["renamed"]
    page = view("status", start=2, limit=2)
    assert paths(page) == paths(status)[1:3] and page["next"] == 4 and page["added"] == 5

    def patch(path="src/demo.txt", mode="combined", **kwargs):
        return view("diff", path=path, mode=mode, **kwargs)

    reply = patch()
    assert safe_lines(reply) == ["@@ -1,3 +1,4 @@", "keep", "before", "final", "extra", "end"]
    coords = [(r["kind"], r["old"], r["new"]) for r in reply["lines"]]
    assert coords == [("hunk", 0, 0), ("context", 1, 1), ("remove", 2, 0),
                      ("add", 0, 2), ("add", 0, 3), ("context", 3, 4)]
    assert safe_lines(patch(mode="staged"))[2:4] == ["before", "stage one"]
    assert safe_lines(patch(mode="unstaged"))[2:4] == ["stage one", "final"]
    assert not patch(mode="unstaged").get("hunks")
    denied("diff", path="src/demo.txt", mode="unstaged", hunk=1, comparison="a" * 64)
    assert safe_lines(patch("renamed", "staged")) == []
    assert safe_lines(patch("renamed", "unstaged")) == ["@@ -1,1 +1,2 @@", "moved", "another line"]
    assert safe_lines(patch("reverted")) == []
    assert safe_lines(patch("reverted", "staged")) == ["@@ -1,1 +1,1 @@", "fine", "pending"]
    assert safe_lines(patch("deleted")) == ["@@ -1,2 +0,0 @@", "1", "2"]
    assert safe_lines(patch("untracked")) == ["@@ -0,0 +1,1 @@", "no newline", "\\ No newline at end of file"]
    assert safe_lines(patch("binary")) == [] and patch("binary")["files"][0]["binary"]
    assert safe_lines(patch(start=3, limit=2)) == ["before", "final"]
    for path in (".git/HEAD", ".env", "missing", "../../other/outside"):
        denied("diff", path=path)
    denied("diff", path="src/demo.txt", mode="arbitrary")
    print("Git statuses, exact moves, binary, pagination, line numbers and three patch modes passed.")

    def review(**fields):
        page = view("review", **fields)
        assert page["ok"] and page["git"] and len(page["lines"]) <= 512, page["error"]
        assert not page.get("comparison") and not page.get("hunks") and not page.get("restore")
        assert not page["writable"] and not page["text"] and not page["version"]
        assert page["added"] == sum(f["added"] for f in page["files"])
        assert page["removed"] == sum(f["removed"] for f in page["files"])
        groups = {}
        for line in page["lines"]:
            if line["kind"] == "file":
                assert line["old"] == line["new"] == 0 and line["text"] not in groups
                group = groups[line["text"]] = []
            else:
                assert line["kind"] in ("hunk", "context", "add", "remove", "note")
                group.append(line)
        assert list(groups) == paths(page) and all(groups.values())
        return page, groups

    summary, groups = review()
    assert summary["files"] == status["files"] and not summary["partial"] and summary["total"] == 9
    assert groups["src/demo.txt"] == patch()["lines"]
    for item in ["deleted", "gone", "untracked", "renamed"]:
        assert groups[item] == patch(item)["lines"]
    for item in ["moved", "reverted", "binary"]:
        assert groups[item] == [dict(kind="note", text=patch(item)["note"], old=0, new=0)]
    assert paths(review(query="OLD naME")[0]) == ["renamed"]
    for mode in ("combined", "staged", "unstaged"):
        expected = [f["path"] for f in status["files"] if mode == "combined" or f[mode]]
        found = []
        while len(found) < len(expected):
            page, grouped = review(mode=mode, start=len(found) + 1, limit=2)
            assert page["total"] == len(expected) and 0 < len(grouped) <= 2 and not page["partial"]
            for path, lines in grouped.items():
                single = patch(path, mode)
                if single["lines"]:
                    assert lines == single["lines"]
            found.extend(grouped)
            assert page["next"] == (len(found) + 1 if len(found) < len(expected) else 0)
        assert found == expected
    tail, grouped = review(start=2**64-1)
    assert not grouped and not tail["next"] and tail["total"] == 9
    for fields in (dict(path="src/demo.txt"), dict(mode="other"), dict(version="x"), dict(text="edit"),
                   dict(snapshot="a" * 64), dict(hunk=1, comparison="b" * 64), dict(path_filter="demo"),
                   dict(case_sensitive=True), dict(query="a" * 257), dict(query="bad\nquery")):
        denied("review", **fields)
    print("Grouped change review, filtered rename paths, three comparison modes, strict scope and file cursors passed.")

    for i, (algorithm, version, packed, linked) in enumerate([
        ("sha1", 2, False, False), ("sha1", 3, True, False),
        ("sha1", 4, True, True), ("sha256", 4, True, False),
        ("sha256", 2, False, True),
    ]):
        repo = fresh(f"layout-{i}", algorithm=algorithm, linked=linked)
        baseline = {"src/demo.txt": b"alpha\n", "src/stable.txt": b"same\n"}
        stage = dict(baseline, **{"src/demo.txt": b"beta\n"})
        repo.commit(baseline, packed_refs=packed)
        repo.index(stage, version=version)
        repo.work(dict(baseline, **{"src/demo.txt": b"gamma\n"}))
        if packed:
            a = repo.obj("blob", baseline["src/demo.txt"])
            b = repo.obj("blob", stage["src/demo.txt"])
            repo.pack(delta_pair=(a, b))
        else:
            repo.write_loose()
        detail = view("status")
        assert detail["git"] and paths(detail) == ["src/demo.txt"], (i, detail)
        assert review()[1]["src/demo.txt"] == patch()["lines"]
        assert safe_lines(patch(mode="staged")) == ["@@ -1,1 +1,1 @@", "alpha", "beta"]
        assert safe_lines(patch(mode="unstaged")) == ["@@ -1,1 +1,1 @@", "beta", "gamma"]
        (repo.local / "HEAD").write_text(repo.tip.hex() + "\n")
        assert view("status")["branch"] == f"Detached {repo.tip.hex()[:8]}"
        if linked:
            (repo.local / "commondir").write_text(str(hidden))
            assert not view("status")["git"] and paths(view("tree")) == sorted(baseline)
        elif packed:
            bad = bytearray(repo.pack_path.read_bytes())
            bad[15] ^= 128
            repo.pack_path.write_bytes(bad)
            assert not view("status")["git"]
    print("Loose and packed objects, REF deltas, packed refs, SHA-1/256, index v2–4, internal worktrees and detached HEAD passed.")

    if os.environ.get("TEST_MOUNT_ROOT") == "/fixture/mounts" and home.parent == Path("/fixture"):
        project = register(Path("/fixture/mounts"))
        denied(path="dir/target")
        denied(path="file")
        assert paths(view("tree")) == []
        print("Same-device bind mounts excluded for files and parent directories.")

    def manifest(directory):
        # Verify both content and identity. Exclude access time, which ordinary
        # read-only file operations may update depending on mount options.
        result = {}
        for file in [directory, *directory.rglob("*")]:
            st = file.lstat()
            body = file.read_bytes() if not file.is_symlink() and file.is_file() else None
            result[file.relative_to(directory)] = (st.st_ino, st.st_mode, st.st_size,
                                                   st.st_mtime_ns, st.st_ctime_ns, body)
        return result

    repo = fresh("unborn")
    put("first", "one\n")
    reply = view("status")
    assert reply["branch"] == "main" and paths(reply) == ["first"], reply
    assert reply["files"][0]["status"] == "untracked"
    repo.index({"first": b"one\n"})
    repo.write_loose()
    assert paths(view("status")) == ["first"] and safe_lines(patch("first", "staged"))[1] == "one"

    repo = fresh("inert-settings")
    base = {"src/demo.txt": b"before\n", "ordinary.ini": b"password = SUPPRESSED_CANARY\n"}
    repo.commit(base)
    repo.index(dict(base, **{"ordinary.ini": b"safe\n"}))
    repo.write_loose()
    repo.work({"src/demo.txt": b"after\n", "ordinary.ini": b"safe\n", "--help": b"literal\n",
               'space "quote".txt': b"quotes\n", "long.bin": b"x" * 524289,
               "other.ini": b"ACCESS_TOKEN=SUPPRESSED_CANARY\n"})
    put(".git/config", """[core]
    fsmonitor = INVALID_NO_HELPER
    hooksPath = INVALID_NO_HELPER
[include]
    path = INVALID_NO_HELPER
[diff]
    external = INVALID_NO_HELPER
[diff "example"]
    textconv = INVALID_NO_HELPER
[filter "example"]
    required = true
    clean = INVALID_NO_HELPER
    smudge = INVALID_NO_HELPER
    process = INVALID_NO_HELPER
[remote "example"]
    url = SUPPRESSED_CANARY
""")
    put(".gitattributes", "*.txt diff=example filter=example\n")
    put(".git/hooks/post-index-change", "INVALID_NO_HELPER\n")
    (repo.common / "hooks/post-index-change").chmod(0o700)
    env.update(GIT_DIR=str(hidden), GIT_WORK_TREE=str(hidden), GIT_INDEX_FILE=str(hidden / "outside"),
               GIT_ALTERNATE_OBJECT_DIRECTORIES=str(hidden), GIT_CONFIG_GLOBAL=str(hidden / "outside"),
               GIT_EXTERNAL_DIFF="INVALID_NO_HELPER")
    profile = home / "profile"
    before = manifest(root), manifest(profile)
    detail = view("status")
    assert detail["git"] and detail["partial"], detail
    rows = {f["path"]: f for f in detail["files"]}
    assert all(rows[p]["skipped"] for p in ["ordinary.ini", "other.ini", "long.bin"])
    page, groups = review()
    assert page["files"] == detail["files"] and page["partial"] and page["note"]
    for name in ["ordinary.ini", "other.ini", "long.bin"]:
        assert [line["kind"] for line in groups[name]] == ["note"]
    assert groups['space "quote".txt'][1]["text"] == "quotes" and groups["--help"][1]["text"] == "literal"
    assert safe_lines(patch()) == ["@@ -1,1 +1,1 @@", "before", "after"]
    assert safe_lines(patch("--help"))[1] == "literal"
    assert safe_lines(view("read", path='space "quote".txt')) == ["quotes"]
    assert paths(view("tree", query="demo")) == ["src/demo.txt"]
    for p in ["ordinary.ini", "other.ini", "long.bin", ".git/config", ".git/hooks/post-index-change"]:
        denied("diff", path=p)
    assert (manifest(root), manifest(profile)) == before
    print("Unborn repository, literal filenames, inert settings, sensitive and oversized content, and read-only snapshots passed.")

    def unavailable():
        reply = view("status")
        assert reply["ok"] and not reply["git"] and reply["note"] and reply["partial"], reply
        assert view("review") == reply
        denied("diff", path="src/demo.txt")
        assert safe_lines(view("read", path="src/demo.txt")) == ["after"]

    def replace(file, body):
        old = file.read_bytes() if file.exists() else None
        file.parent.mkdir(exist_ok=True, parents=True)
        if isinstance(body, Path):
            if old is not None:
                file.unlink()
            file.symlink_to(body)
        else:
            file.write_bytes(body)
        try:
            unavailable()
        finally:
            file.unlink()
            if old is not None:
                file.write_bytes(old)

    for relative in ["objects/info/alternates", "objects/info/http-alternates"]:
        replace(repo.common / relative, str(hidden).encode())
    for body in [b"ref: ../../other/outside\n", b"ref: refs/heads/main\nbad\n", b"\0broken",
                 b"ref: refs/heads/unsafe\x1bname\n", b"bad" * 2048, hidden / "outside"]:
        replace(repo.local / "HEAD", body)
    for body in [b"bad", b"DIRC" + b"\0" * 64, b"DIRC\0\0\0\4" + b"\xff" * 12,
                 b"x" * 4194305, hidden / "outside"]:
        replace(repo.local / "index", body)
    replace(repo.common / "refs/heads/main", hidden / "outside")
    replace(repo.object_file(repo.tip), hidden / "outside")
    replace(repo.object_file(repo.tip), b"malformed")
    old = repo.common / "refs/heads"
    old.rename(repo.common / "refs/parked")
    old.symlink_to(hidden)
    unavailable()
    old.unlink()
    (repo.common / "refs/parked").rename(old)
    saved_project = project
    project = register(repo.common)
    denied(path="config")
    denied("tree")
    project = saved_project
    repo.common.rename(home / "admin")
    (root / ".git").symlink_to(home / "admin")
    unavailable()
    (root / ".git").unlink()
    for location in [str(home / "admin"), "../admin", "public", "src/../.git-common"]:
        put(".git", f"gitdir: {location}\n")
        unavailable()
        assert "outside" in view("status")["note"]
    print("Alternate metadata, unsafe HEAD, damaged indexes/objects, external worktrees and symlink fallback passed.")

    root = home / "tree-only"
    root.mkdir()
    project = register(root)
    put("src/demo.txt", "safe\n")
    (root / ".gitignore").symlink_to(hidden / "outside")
    assert paths(view("tree")) == [] and view("tree")["partial"]
    denied(path="src/demo.txt")
    (root / ".gitignore").unlink()
    put("vendor/.gitconfig")
    put("bare/HEAD")
    put("bare/config")
    (root / "bare/objects").mkdir()
    (root / "bare/refs").mkdir()
    assert paths(view("tree")) == ["src/demo.txt"]
    denied(path="bare/config")
    print("Unsafe local ignores and nested administration directories excluded.")

    # Swap a directory component for an out-of-project symlink while selecting
    # a bounded safe file. A retryable refusal is valid, outside text is not.
    (hidden / "demo.txt").write_bytes(b"SUPPRESSED_CANARY")
    stop = threading.Event()
    cycles = []

    def swap_parent():
        live = root / "src"
        saved = home / "original"
        while not stop.is_set():
            live.rename(saved)
            live.symlink_to(hidden)
            time.sleep(0.0005)
            live.unlink()
            saved.rename(live)
            cycles.append(1)
            time.sleep(0.0005)

    worker = threading.Thread(target=swap_parent)
    worker.start()
    try:
        for _ in range(64):
            reply = view("read", path="src/demo.txt")
            assert not reply["ok"] or safe_lines(reply) == ["safe"], reply
    finally:
        stop.set()
        worker.join()
    assert cycles and safe_lines(view("read", path="src/demo.txt")) == ["safe"]
    print("Concurrent directory replacement passed across 64 isolated requests.")

    repo = fresh("many")
    many = {f"src/unit-{i:04}.txt": f"line {i}\n".encode() for i in range(2500)}
    repo.commit(many)
    repo.index(many)
    repo.work(many)
    repo.pack()
    last = "src/unit-2499.txt"
    put(last, "new\n")
    start = time.monotonic()
    summary = view("status")
    middle = time.monotonic()
    selected = patch(last)
    end = time.monotonic()
    assert paths(summary) == [last] and not summary["partial"], summary
    assert selected["added"] == 1 and selected["removed"] == 1, selected
    print(f"2,500 packed tracked files passed. Status {(middle - start) * 1000:.0f} ms, patch {(end - middle) * 1000:.0f} ms.")

    def opening(path="main.txt"):
        return view("open", path=path)

    root = home / "edit"
    root.mkdir()
    project = register(root, writable=True)
    original = "first\r\nsecond\nUnicode • κόσμος\nlast"
    put("main.txt", original)
    opened = opening()
    assert opened["ok"] and "busy" not in opened and opened["text"] == original, opened
    assert len(opened["version"]) == 64 and opened["writable"], opened
    print("Complete mixed-ending UTF-8 open and version creation passed.")

    def save(version, text, path="main.txt"):
        return view("save", path=path, version=version, text=text)

    # A reserved writer permits new readers. The exclusive phase of a
    # commit prevents them. Exercise both with an independent connection.
    before = manifest(root), manifest(profile)
    with closing(sqlite3.connect(profile / "point.sqlite3", isolation_level=None)) as writer:
        writer.execute("BEGIN IMMEDIATE")
        assert opening() == opened
        writer.rollback()
        writer.execute("BEGIN EXCLUSIVE")
        started = time.monotonic()
        failed_lookup(opening(), WORKSPACE_BUSY)
        assert time.monotonic() - started >= .20, "registry lookup gave up after a single 125 ms wait"
        failed_lookup(save(opened["version"], "must not be saved"), WORKSPACE_BUSY)
        writer.rollback()
        assert opening() == opened

        # Release within the second 125 ms window. Repeat only if the
        # scheduler delayed our release until the busy window had elapsed.
        with ThreadPoolExecutor(max_workers=1) as pool:
            for attempt in range(3):
                writer.execute("BEGIN EXCLUSIVE")
                started = time.monotonic()
                pending = pool.submit(opening)
                time.sleep(.160)
                writer.rollback()
                held = time.monotonic() - started
                reply = pending.result()
                if reply == opened:
                    break
                failed_lookup(reply, WORKSPACE_BUSY)
                assert held >= .250 and attempt < 2, (held, reply)
    assert (manifest(root), manifest(profile)) == before
    print("Read-only registry lookup retried short contention and safely reported a sustained lock.")

    edited = "a complete edit\r\nline 2\n"
    result = save(opened["version"], edited)
    assert result["ok"] and result["writable"] and result["version"] != opened["version"], result
    assert (root / "main.txt").read_bytes() == edited.encode()
    assert opening()["version"] == result["version"]
    assert not list(root.glob(".build-point-save-*"))
    print("Atomic save, complete replacement, current version and cleanup passed.")

    def rejected(reply):
        assert not reply["ok"] and reply["error"] and not reply["writable"], reply
        assert not reply["version"] and not reply["text"] and not reply["lines"] and not reply["files"], reply
        assert not list(root.glob(".build-point-save-*"))

    target = root / "main.txt"
    version = result["version"]
    stamp = target.stat()
    assert save(version, edited)["version"] == version and target.stat().st_ino == stamp.st_ino
    rejected(save(opened["version"], "stale"))
    rejected(view("save", path="main.txt", version=version))
    rejected(view("save", path="main.txt", text="no version"))
    rejected(view("save", path="main.txt", text=None, version=version))
    rejected(view("open", path="main.txt", start=1))
    rejected(view("save", path="main.txt", version=version, text="paged", limit=1))
    rejected(view("read", path="main.txt", version=version, text="anything"))
    for body in ["x" * 524289, "a\0b", "bad\rline", "\x1b", "password = SUPPRESSED_CANARY",
                 "-----BEGIN PRIVATE KEY-----\nSUPPRESSED_CANARY\n", "token: SUPPRESSED_CANARY"]:
        rejected(save(version, body))
    for name in ["../other/outside", ".git/config", ".env", "missing"]:
        rejected(save(version, "outside", name))
    put("copy.txt", edited)
    rejected(save(version, "different name", "copy.txt"))
    assert (root / "copy.txt").read_bytes() == edited.encode()
    with target.open("r+b") as locked_file:
        fcntl.flock(locked_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        rejected(save(version, "locked"))
    assert target.read_bytes() == edited.encode()
    result = save(version, "")
    assert result["ok"] and target.read_bytes() == b""
    assert opening()["text"] == ""
    big = "🐝" * 131072
    result = save(result["version"], big)
    assert result["ok"] and opening()["text"] == big
    assert target.stat().st_size == 524288
    put("large", b"x" * 524289)
    rejected(opening("large"))
    put("binary-data", b"bad\x00bytes")
    rejected(opening("binary-data"))
    print("Explicit empty save, 512 KiB UTF-8 boundary, contention, exclusions and paging refusal passed.")

    target.write_text("origin")
    version = opening()["version"]
    previous = target.stat()
    target.write_text("edited")
    os.utime(target, ns=(previous.st_atime_ns, previous.st_mtime_ns))
    rejected(save(version, "overwrite"))
    assert target.read_text() == "edited"
    version = opening()["version"]
    put("new-name", "edited")
    os.replace(root / "new-name", target)
    rejected(save(version, "same bytes, replaced inode"))
    assert target.read_text() == "edited"
    for mode in (0o400, 0o444, 0o622, 0o660, 0o2600):
        target.chmod(mode)
        reply = opening()
        assert reply["ok"] and not reply["version"] and not reply["writable"], (mode, reply)
        rejected(save(version, "permissions"))
    for mode in (0o600, 0o644, 0o750, 0o755):
        target.chmod(mode)
        result = save(opening()["version"], f"mode {mode}\r\n")
        assert result["ok"] and target.stat().st_mode & 0o7777 == mode, (mode, result)
        assert target.read_bytes() == f"mode {mode}\r\n".encode()
    target.chmod(0o600)
    if hasattr(os, "setxattr"):
        os.setxattr(target, "user.fixture", b"property")
        assert not opening()["writable"]
        rejected(save(version, "xattr"))
        assert os.getxattr(target, "user.fixture") == b"property"
        os.removexattr(target, "user.fixture")
    if sys.platform == "linux":
        # Confirm that replacing the file cannot silently discard nodump.
        version = opening()["version"]
        with target.open("rb") as fd:
            get_flags = lambda: struct.unpack("Q", fcntl.ioctl(fd, 0x80086601, bytes(8)))[0]
            initial = get_flags()
            try:
                fcntl.ioctl(fd, 0x40086602, struct.pack("Q", initial | 0x40))
                assert not opening()["writable"]
                rejected(save(version, "drop nodump"))
                assert get_flags() & 0x40
            finally:
                fcntl.ioctl(fd, 0x40086602, struct.pack("Q", initial))
        print("Linux inode flags preserved by refusing unsupported metadata.")
    if sys.platform == "darwin":
        # These fixed platform utilities only set metadata on the disposable
        # fixture. No helper or system utility is invoked by the viewer.
        if (root / "MAIN.txt").exists():
            rejected(opening("MAIN.txt"))
        version = opening()["version"]
        subprocess.run(["/bin/chmod", "+a", "everyone deny execute", target], check=True)
        try:
            assert not opening()["writable"]
            rejected(save(version, "acl"))
        finally:
            subprocess.run(["/bin/chmod", "-N", target], check=True)
        version = opening()["version"]
        key = "com.example.buildpoint.fixture"
        subprocess.run(["/usr/bin/xattr", "-w", key, "fixture", target], check=True)
        try:
            assert not opening()["writable"]
            rejected(save(version, "xattr"))
        finally:
            subprocess.run(["/usr/bin/xattr", "-d", key, target], check=True)
        print("macOS exact spelling, ACL and extended-attribute checks passed.")
    version = opening()["version"]
    root.chmod(0o770)
    assert not opening()["writable"]
    rejected(save(version, "group parent"))
    root.chmod(0o700)
    os.link(target, root / "alias")
    rejected(opening())
    rejected(save(version, "link"))
    (root / "alias").unlink()
    target.unlink()
    target.symlink_to(hidden / "outside")
    rejected(opening())
    rejected(save(version, "swap"))
    assert (hidden / "outside").read_text() == "SUPPRESSED_CANARY"
    target.unlink()
    print("Changed bytes, identity, extended metadata, links and mode preservation passed.")

    put("src/main.txt", "once")
    sub = root / "src"
    version = opening("src/main.txt")["version"]
    saved = root / "previous"
    sub.rename(saved)
    sub.symlink_to(hidden)
    rejected(save(version, "bypass", "src/main.txt"))
    sub.unlink()
    sub.mkdir()
    (saved / "main.txt").rename(sub / "main.txt")
    rejected(save(version, "moved parent", "src/main.txt"))
    assert (sub / "main.txt").read_text() == "once"
    version = opening("src/main.txt")["version"]
    put("src/.gitignore", "main.txt\n")
    rejected(save(version, "now ignored", "src/main.txt"))
    (sub / ".gitignore").unlink()
    put("src/.git/HEAD", "ref: refs/heads/main\n")
    rejected(save(version, "now nested", "src/main.txt"))
    assert (sub / "main.txt").read_text() == "once"

    put("main.txt", "base")
    version = opening()["version"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda value: save(version, value), ["first writer", "second writer"]))
    assert sum(o["ok"] for o in outcomes) == 1, outcomes
    winner = next(i for i, o in enumerate(outcomes) if o["ok"])
    assert target.read_text() == ["first writer", "second writer"][winner]
    assert opening()["version"] == outcomes[winner]["version"]
    assert not list(root.glob(".build-point-save-*"))
    readonly = home / "read-only"
    readonly.mkdir()
    (readonly / "main.txt").write_text("base")
    project = register(readonly)
    opened = opening()
    assert opened["ok"] and not opened["writable"] and not opened["version"] and opened["text"] == "base"
    rejected(save(version, "other project"))
    assert (readonly / "main.txt").read_text() == "base"
    print("Parent and policy changes, competing writers and registry permissions passed.")

    root = home / "tracked-edit"
    root.mkdir()
    project = register(root, writable=True)
    repo = Fixture(root)
    initial = {"src/demo.txt": b"line\n"}
    repo.commit(initial)
    repo.index(initial)
    repo.write_loose()
    repo.work(initial)
    before = manifest(repo.common), manifest(profile)
    version = opening("src/demo.txt")["version"]
    result = save(version, "next\n", "src/demo.txt")
    assert result["ok"] and safe_lines(patch()) == ["@@ -1,1 +1,1 @@", "line", "next"]
    status = view("status")
    assert paths(status) == ["src/demo.txt"] and not status["files"][0]["staged"]
    assert (manifest(repo.common), manifest(profile)) == before
    print("Only the selected working file changed. Git metadata and the private registry stayed intact.")

    # A review suggestion leaves both the index and the filesystem untouched.
    target_path = "src/demo.txt"
    current = root / target_path
    delta = patch()
    assert delta["hunks"] == [1] and len(delta["comparison"]) == 64
    preview = dict(hunk=1, comparison=delta["comparison"])
    suggestion = patch(**preview)
    assert suggestion["ok"] and suggestion["text"] == "next\n" and suggestion["writable"]
    assert suggestion["restore"] == dict(start=0, end=5, replacement="line\n")
    assert current.read_bytes() == b"next\n" and not suggestion["lines"]
    denied("diff", path=target_path, **preview, limit=1)
    denied("diff", path=target_path, **preview, mode="staged")
    denied("diff", path=target_path, hunk=2, comparison=delta["comparison"])
    denied("diff", path=target_path, hunk=1, comparison="0" * 64)
    denied("open", path=target_path, **preview)
    assert (manifest(repo.common), manifest(profile)) == before
    current.write_bytes(b"later\n")
    denied("diff", path=target_path, **preview)
    assert not save(suggestion["version"], "line\n", target_path)["ok"]
    assert current.read_bytes() == b"later\n"
    repo.index({target_path: b"staged\n"})
    repo.write_loose()
    assert not patch().get("hunks") and not patch(mode="staged").get("hunks")
    pending = patch(mode="unstaged")
    suggestion = patch(mode="unstaged", hunk=1, comparison=pending["comparison"])
    assert suggestion["ok"] and suggestion["restore"]["replacement"] == "staged\n"
    repo.index(initial)
    denied("diff", path=target_path, mode="unstaged", hunk=1, comparison=pending["comparison"])
    assert current.read_bytes() == b"later\n"
    print("Undo previews, stale index and file rejection, staged protections and save conflicts passed.")

    root = home / "save-race"
    root.mkdir()
    project = register(root, writable=True)
    target = root / "main.txt"
    before_text = "A" * 524288
    after_text = "B" * 524288
    put("main.txt", before_text)
    version = opening()["version"]
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(save, version, after_text)
        while not future.done():
            # Concurrent readers must never see a partial or absent file.
            assert target.read_bytes() in [before_text.encode(), after_text.encode()]
        assert future.result()["ok"]
    assert target.read_bytes() == after_text.encode()

    # Replace the target while the saver prepares its private directory.
    # Preserve the independent writer even if it wins on the last syscall.
    fired = False
    for attempt in range(4):
        put("main.txt", before_text)
        put("incoming", "independent")
        version = opening()["version"]
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(save, version, after_text)
            while not future.done():
                if any(root.glob(".build-point-save-*")):
                    os.replace(root / "incoming", target)
                    fired = True
                    break
            result = future.result()
        if fired:
            assert target.read_bytes() == b"independent", result
            for recovery in root.glob(".build-point-save-*"):
                assert recovery.stat().st_mode & 0o777 == 0o700
                assert (recovery / "content").read_bytes() in [before_text.encode(), after_text.encode()]
            break
    assert fired, "The fixture did not reach the exchange window"
    print("Concurrent readers saw complete files and an in-flight independent replacement survived.")

    root = home / "find"
    root.mkdir()
    project = register(root)
    sample = ("😀 Début\r\n" + "♣" * 110 + " Kelvin Straße STRASSE Äpfel ΚαληΜΈΡΑ Σςσ İst ﻻ ﬃ " +
              "é" * 160 + "\r\nliteral .*[]$ next\nlast")
    put("src/Résumé.txt", sample)
    put("plain/word.txt", "STRASSE\nstrasse\n")
    put("single.txt", "ß")
    put(".gitignore", "local.txt\n")
    put("local.txt", "Straße SUPPRESSED_CANARY")
    put("src/.env", "Straße SUPPRESSED_CANARY")
    put("access.credentials.json", "Straße SUPPRESSED_CANARY")
    put("nested/.git/HEAD", "Straße SUPPRESSED_CANARY")
    put("nested/other", "Straße SUPPRESSED_CANARY")
    put("private/token", "Straße SUPPRESSED_CANARY")
    put("auth-data", "Straße SUPPRESSED_CANARY\n" + "filler\n" * 200 + "password = hidden")
    put("image.bin", b"STRASSE SUPPRESSED_CANARY\0")
    put("bad-name\nline", "Straße SUPPRESSED_CANARY")
    (root / "pointer").symlink_to(hidden / "outside")
    os.link(hidden / "outside", root / "alias")
    os.mkfifo(root / "pipe")

    def find(query, **options):
        result = view("search", query=query, **options)
        assert result["ok"] and not result["text"] and not result["version"], result
        return result

    def checked(hit, text):
        raw = text.encode()
        start, end = hit["start"], hit["end"]
        part = raw[start:end]
        assert hit["line"] == raw[:start].count(b"\n") + 1, hit
        assert hit["column"] == start - raw[:start].rfind(b"\n"), hit
        assert "\n" not in hit["text"] and "\r" not in hit["text"], hit
        context = hit["text"].encode()
        offset = hit["offset"]
        assert offset <= start < end <= offset + len(context)
        assert raw[offset:offset + len(context)] == context
        assert part == context[start-offset:end-offset]
        assert len(hit["snapshot"]) == 64
        return part.decode()

    all_hits = find("strasse")
    assert not all_hits["partial"] and all_hits["total"] == 4, all_hits
    assert [m["path"] for m in all_hits["matches"]] == ["plain/word.txt"] * 2 + ["src/Résumé.txt"] * 2
    assert [checked(m, sample) for m in all_hits["matches"][2:]] == ["Straße", "STRASSE"]
    assert find("STRASSE", case_sensitive=True)["total"] == 2
    assert find("Straße", case_sensitive=True)["total"] == 1
    for needle, expected in [("KELVIN", "Kelvin"), ("ÄPFEL", "Äpfel"), ("καλημέρα", "ΚαληΜΈΡΑ"),
                             ("σσσ", "Σςσ"), ("i\u0307St", "İst"), ("FFI", "ﬃ"), (".*[]$", ".*[]$"),
                             ("début", "Début"), ("LAST", "last")]:
        results = find(needle, path_filter="RÉSUMÉ")
        assert results["total"] == 1, (needle, results)
        assert checked(results["matches"][0], sample) == expected
    assert find("s", path_filter="single")["total"] == 0
    assert checked(find("SS", path_filter="single")["matches"][0], "ß") == "ß"
    assert find("SUPPRESSED_CANARY")["matches"] == []
    hit = all_hits["matches"][-1]
    selected = view("open", path=hit["path"], snapshot=hit["snapshot"])
    assert selected["ok"] and selected["snapshot"] == hit["snapshot"] and selected["text"] == sample
    assert not selected["writable"] and not selected["version"]
    put(hit["path"], "new bytes\n")
    rejected(view("open", path=hit["path"], snapshot=hit["snapshot"]))
    rejected(view("open", path="plain/word.txt", snapshot=hit["snapshot"]))
    for kwargs in [dict(query=""), dict(query="\n"), dict(query="x" * 257),
                   dict(query="x", path="../"), dict(query="x", path_filter="\n")]:
        rejected(view("search", **kwargs))
    print("Literal search, original Unicode byte ranges, hidden content, snippets and stale opens passed.")

    put("pages/many.txt", "some matches here\r\n" * 620)
    put("pages/large.txt", "matches SUPPRESSED_CANARY" + "x" * 524288)
    page = find("MATCHES", path_filter="pages/", limit=128)
    rows = []
    while True:
        assert page["partial"] and page["note"] and page["total"] == 620, page["note"]
        rows.extend(page["matches"])
        if not page["next"]:
            break
        page = find("MATCHES", path_filter="pages/", limit=128, start=page["next"])
    assert [r["line"] for r in rows] == list(range(1, 621))
    assert checked(rows[-1], "some matches here\r\n" * 620) == "matches"
    assert not find("matches", path_filter="pages/many.txt")["partial"]
    put("bound.txt", "x" * 52000)
    bound = find("x", path_filter="bound.txt", start=49999, limit=2)
    assert bound["partial"] and bound["total"] == 50000 and bound["next"] == 0
    assert [m["start"] for m in bound["matches"]] == [49998, 49999]
    print("Paginated partial search and hard match limits passed.")

    root = home / "source-review"
    root.mkdir()
    project = register(root, writable=True)
    repo = Fixture(root)
    name = "src/panel.blood"
    first = 'pub token: str = ""\nlet token = next_token()\n'
    source = {name: first.encode()}
    repo.commit(source)
    repo.index(source)
    repo.write_loose()
    repo.work(source)
    opened = opening(name)
    assert opened["writable"] and opened["text"] == first
    result = find("next_token")
    assert result["total"] == 1 and checked(result["matches"][0], first) == "next_token"
    match_snapshot = result["matches"][0]["snapshot"]
    assert match_snapshot == opened["snapshot"] and match_snapshot != opened["version"]
    rejected(save(match_snapshot, "invalid edit", name))
    next_text = 'pub token: str = ""\nlet token = source.token.clone()\n'
    result = save(opened["version"], next_text, name)
    assert result["ok"] and opening(name)["text"] == next_text
    assert safe_lines(patch(name))[-2:] == [first.splitlines()[-1], next_text.splitlines()[-1]]
    rejected(view("open", path=name, snapshot=match_snapshot))
    version = opening(name)["version"]
    samples = ['let token = "SUPPRESSED_CANARY"', "x.cookie = 'SUPPRESSED_CANARY'",
               "const token = SUPPRESSED_CANARY", "payload.token = parse('SUPPRESSED_CANARY')",
               'pub token: str = "SUPPRESSED_CANARY"', 'Authorization: SUPPRESSED_CANARY',
               'row.token = "SUPPRESSED_CANARY"; row.cookie = state.cookie',
               'let token = state.token; let cookie = "SUPPRESSED_CANARY"']
    for danger in samples:
        rejected(save(version, next_text + danger + "\n", name))
    assert (root / name).read_text() == next_text
    for danger in samples:
        put(name, next_text + danger + "\n")
        rejected(opening(name))
        denied(path=name)
        rejected(patch(name))
        assert not find("CANARY")["matches"] and not find("source.token")["matches"]
    put("data.txt", next_text)
    rejected(opening("data.txt"))
    assert not find("source.token")["matches"]
    print("Source declarations, edit versions and whole-file credential exclusions passed.")

    repo = fresh("bounded-review")
    for i in range(7):
        put(f"{i}-large.txt", ('"' * 2000 + "\n") * 240)
    for i in range(72):
        put(f"small-{i:02}.txt", f"{i}\n")
    for i in range(5):
        put(f"rows-{i}.txt", "row\n" * 200)
    expected = paths(view("status"))
    assert len(expected) == 84 and len(review()[0]["files"]) == 2
    assert len(review(query="small")[0]["files"]) == 12
    assert review(query="rows")[0]["next"] == 5
    assert review(query="small", limit=500)[0]["next"] == 65
    names = []
    while len(names) < len(expected):
        page, groups = review(start=len(names) + 1, limit=500)
        assert page["total"] == len(expected) and 0 < len(groups) <= 64
        assert len(json.dumps(page).encode()) < 4_194_304
        for name, group in groups.items():
            if name.endswith("-large.txt"):
                assert page["partial"] and page["note"] and group[-1]["kind"] == "note"
        names.extend(groups)
        assert page["next"] == (len(names) + 1 if len(names) < len(expected) else 0)
    assert names == expected
    print("Grouped review stops between complete file groups under escaped output, row and file limits.")
