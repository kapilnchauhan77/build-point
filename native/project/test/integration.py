"""Black-box checks with disposable paths, a fresh profile and synthetic objects only."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures import Fixture
CORE, VIEWER = (str(Path(p).resolve(strict=True)) for p in sys.argv[1:3])
os.umask(0o077)


def invoke(exe, data):
    payload = data if isinstance(data, bytes) else (json.dumps(data) + "\n").encode()
    out = subprocess.run([exe], input=payload, cwd=home, env=env, capture_output=True, timeout=8)
    assert out.returncode == 0 and not out.stderr and out.stdout.count(b"\n") == 1, out
    assert b"SUPPRESSED_CANARY" not in out.stdout, "Excluded content was disclosed"
    return json.loads(out.stdout)


def register(root):
    reply = invoke(CORE, dict(op="project", path=str(root), title="Synthetic review"))
    assert reply["ok"], reply
    return reply["project"]


def view(op, **args):
    return invoke(VIEWER, dict(op=op, project=project, **args))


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
    denied(path="readme.txt")
    (root / "readme.txt").unlink()
    root.rmdir()
    root.symlink_to(parked)
    denied(path="readme.txt")
    root.unlink()
    parked.rename(root)
    print("Project tree, paging, owner identity, text, ignored and excluded paths passed.")

    plain = view("status")
    assert plain["ok"] and not plain["git"] and not plain["partial"], plain
    denied("diff", path="readme.txt")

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
