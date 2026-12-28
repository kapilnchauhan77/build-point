"""Run with a local build-point-core. Uses an isolated synthetic profile only."""
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import time


CORE = str(Path(sys.argv[1]).resolve())
os.umask(0o077)


def manifest(path):
    return {f.name: (f.stat().st_mtime_ns, sha256(f.read_bytes()).digest()) for f in path.iterdir()
            if f.is_file()}


def clean(reply):
    assert "draft_body" not in reply and not reply["draft_version"]
    assert "claude_account" not in reply and "codex_account" not in reply
    assert not reply["draft_changed"] and not reply["token"]
    assert not reply["projects"] and not reply["job"]["lease"]
    assert not any(value in json.dumps(reply) for value in
                   ("DRAFT_CANARY", "ARCHIVED_CANARY", "PREFERENCE_CANARY", "LEASE_CANARY"))


with tempfile.TemporaryDirectory(prefix="bp-local-thread-search-") as tmp:
    home = Path(tmp).resolve()
    profile = home / "profile"
    db = profile / "point.sqlite3"
    env = dict(PATH="/nonexistent", HOME=str(home), BUILD_POINT_HOME=str(profile))

    def call(op, *, ok=True, mode="", **fields):
        command = [CORE] + ([mode] if mode else [])
        raw = (json.dumps(dict(op=op, **fields)) + "\n").encode()
        run = subprocess.run(command, input=raw, capture_output=True, cwd=home, env=env, timeout=10)
        assert run.returncode == 0 and not run.stderr and run.stdout.count(b"\n") == 1
        reply = json.loads(run.stdout)
        assert reply["ok"] == ok, (op, mode, reply["error"])
        if op in ("search_threads", "thread_context"):
            clean(reply)
            if op == "search_threads" or not ok:
                assert not any(reply[k] for k in ["lines", "jobs", "grants", "threads", "active_tasks"])
            if not ok:
                assert reply["error"] and not reply.get("matches")
        return reply

    def find(query, project=0, **fields):
        return call("search_threads", query=query, project=project, **fields).get("matches", [])

    def register(folder):
        path = home / folder
        path.mkdir()
        p = call("project", path=str(path), title=folder)["project"]
        t = call("thread", project=p, title=folder + " thread")["thread"]
        return p, t

    call("search_threads", query="entry", ok=False)
    assert not profile.exists()
    a, ta = register("First")
    b, tb = register("Second")
    old = call("thread", project=a, title="Stored")["thread"]
    call("post", thread=old, client="old", body="Straße ARCHIVED_CANARY")
    call("archive", thread=old)
    grant = call("grant", thread=ta, name="Pat", role="contributor")
    token = grant["token"]
    sample = ("first\r\n" + "😊" * 110 + " Kelvin Straße STRASSE İ ᾀ Σςσ ﬃ O'Neil %_*[] " +
              "é" * 180 + "\nEND_OF_BODY")
    line = call("post", mode="--guest", token=token, client="visitor", body=sample)["revision"]
    peer = call("post", thread=tb, client="peer", body="strasse elsewhere")["revision"]
    call("select_login", thread=ta, project=a, agent="claude", account="PREFERENCE_CANARY")
    call("save_draft", thread=ta, project=a, body="strasse DRAFT_CANARY")
    before = manifest(profile)
    for mode in ["--guest", "--serve-guest", "", "--serve"]:
        call("search_threads", query="STRASSE", token=token, mode=mode, ok=False)
        call("thread_context", project=a, thread=ta, line=line, token=token, mode=mode, ok=False)
    for mode in ["--guest", "--serve-guest"]:
        call("search_threads", query="STRASSE", mode=mode, ok=False)
        call("thread_context", project=a, thread=ta, line=line, mode=mode, ok=False)
    for query in ["", " ", "\n", "x\u202ey", "x\0y", "x" * 257]:
        call("search_threads", query=query, ok=False)
    for fields in [dict(before=2**64-1), dict(thread=ta), dict(after=peer), dict(body="posted"),
                   dict(resume_draft=True), dict(draft_version=1), dict(agent="review"), dict(project=9999)]:
        call("search_threads", query="entry", ok=False, **fields)
    for fields in [dict(line=peer), dict(after=peer), dict(before=peer), dict(line=line, resume_draft=True),
                   dict(line=line, after=peer), dict(after=line, before=peer), dict(), dict(line=line, query="x")]:
        call("thread_context", project=a, thread=ta, ok=False, **fields)
    call("thread_context", project=b, thread=ta, line=line, ok=False)
    assert call("thread_context", project=a, thread=old, line=1, ok=False)["archived"]
    for term in ["DRAFT_CANARY", "ARCHIVED_CANARY", "PREFERENCE_CANARY", "Pat", "First thread", token,
                 "x' OR 1=1 --", "[A-Z]+", "not present"]:
        assert not find(term)
    assert [h["line"] for h in find("STRASSE")] == [peer, line]
    assert [h["line"] for h in find("strasse", b)] == [peer]
    assert not find("strasse", a, case_sensitive=True)
    for query, expected in [("STRASSE", "Straße"), ("KELVIN", "Kelvin"), ("i\u0307", "İ"),
                             ("ἀι", "ᾀ"), ("ΣΣΣ", "Σςσ"), ("ffi", "ﬃ"), ("o'neil", "O'Neil"),
                             ("%_*[]", "%_*[]"), ("first", "first")]:
        hits = find(query, a, mode="--serve")
        assert len(hits) == 1
        hit = hits[0]
        assert [hit[k] for k in ("project", "thread", "line", "author", "kind")] == [a, ta, line, "Pat", "guest"]
        assert hit["thread_title"] == "First thread" and hit["project_title"] == "First" and hit["at"] > 0
        assert "body" not in hit and "END_OF_BODY" not in hit["text"] and "\n" not in hit["text"]
        start, end, offset = hit["start"], hit["end"], hit["offset"]
        snippet = hit["text"].encode()
        assert sample.encode()[start:end] == snippet[start-offset:end-offset] == expected.encode()
        assert sample.encode()[offset:offset+len(snippet)] == snippet
    focused = call("thread_context", project=a, thread=ta, line=line)
    assert focused["role"] == "owner" and focused["lines"][0]["body"] == sample
    assert len(focused["grants"]) == 1 and focused["grants"][0]["name"] == "Pat"
    assert before == manifest(profile)
    print("Owner-only transport, scoped literals, exact Unicode snippets and read-only storage passed.")

    # Populate only this private test database. Interleave unrelated IDs,
    # active jobs and maximum-size messages to trigger both history bounds.
    with closing(sqlite3.connect(db)) as con, con:
        con.execute("""INSERT INTO jobs(project,thread,line,agent,account,writable,state,updated)
                       VALUES(?,?,?,'review','',0,'queued',?)""", (a, ta, line, 1))
        rows = []
        for i in range(960):
            body = f"target {i:04}"
            if i % 31 == 0:
                body = body.ljust(65_536, "z")
            rows.append((ta, "You", "user", body, 1000 + i))
            rows.append((tb, "review", "assistant", f"other {i}", 1000 + i))
        con.executemany("INSERT INTO lines(thread,author,kind,body,at) VALUES(?,?,?,?,?)", rows)
        expected = [r[0] for r in con.execute("SELECT id FROM lines WHERE thread=? ORDER BY id", (ta,))]

    def context(**args):
        r = call("thread_context", mode="--serve", project=a, thread=ta, **args)
        assert r["project"] == a and r["thread"] == ta and r["role"] == "owner"
        assert len(r["grants"]) == len(r["jobs"]) == r["active_tasks"] == 1
        assert r["jobs"][0]["state"] == "queued"
        assert r["revision"] == expected[-1] and not r.get("matches")
        ids = [msg["id"] for msg in r["lines"]]
        assert 0 < len(ids) <= 128
        assert sum(len(msg["body"].encode()) for msg in r["lines"]) <= 327680
        assert ids == expected[expected.index(ids[0]):expected.index(ids[-1])+1]
        assert r["before"] == (ids[0] if ids[0] > expected[0] else 0)
        assert r["after"] == (ids[-1] if ids[-1] < expected[-1] else 0)
        return r, ids

    before = manifest(profile)
    for pos in [0, 1, 375, 480, 959, 960]:
        window, ordered = context(line=expected[pos])
        assert expected[pos] in ordered
        low, high = window["before"], window["after"]
        while low:
            page, ids = context(before=low)
            ordered = ids + ordered
            low = page["before"]
        while high:
            page, ids = context(after=high)
            ordered += ids
            high = page["after"]
        assert ordered == expected
    assert before == manifest(profile)
    original = expected.copy()
    page = call("search_threads", query="target", project=a)
    assert len(page["matches"]) == 80 and page["before"]
    # An append between requests must not duplicate or shift already paged hits.
    latest = call("post", thread=ta, client="append", body="target newest")["revision"]
    expected.append(latest)
    ordered = []
    while True:
        ordered.extend(hit["line"] for hit in page.get("matches", []))
        if not page["before"]:
            break
        page = call("search_threads", query="target", project=a, before=page["before"])
    assert ordered == original[:0:-1]
    assert context(after=original[-1])[1] == [latest]
    assert find("target", a)[0]["line"] == latest
    print("Bidirectional history, status, interleaved IDs and append-safe result cursors passed.")

    # Exercise the per-message byte budget, sparse project scopes and
    # exhausted page budgets with a persistent local process.
    with closing(sqlite3.connect(db)) as con, con:
        def batches():
            for i in range(300):
                body = f"large needle {i}" if i in (0, 299) else f"large entry {i}"
                yield (ta, "You", "user", body.ljust(65536, "x"), i+1)
            for i in range(50000):
                thread = ta if i < 25000 and i % 3 == 0 else tb
                marker = "κόσμε" if i % 233 == 0 else "filler"
                yield (thread, "review", "assistant", f"{i} {marker} " + "ordinary " * 15, i+1)

        con.executemany("INSERT INTO lines(thread,author,kind,body,at) VALUES(?,?,?,?,?)", batches())
        ordinal = con.execute("SELECT max(id) FROM lines").fetchone()[0]
        expected_a = [ordinal - 49999 + i for i in range(0, 25000, 3) if i % 233 == 0][::-1]
        expected_all = [ordinal - 49999 + i for i in range(0, 50000, 233)][::-1]
        total = con.execute("SELECT count(*) FROM lines").fetchone()[0]

    before = manifest(profile)
    durations = []
    with subprocess.Popen([CORE, "--serve"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, env=env, cwd=home) as proc:
        def streamed(query, **args):
            start = time.monotonic()
            proc.stdin.write((json.dumps(dict(op="search_threads", query=query, **args)) + "\n").encode())
            proc.stdin.flush()
            raw = proc.stdout.readline()
            durations.append((time.monotonic() - start) * 1000)
            assert len(raw) < 524288
            r = json.loads(raw)
            assert r["ok"] and not any(r[k] for k in ["jobs", "grants", "lines", "threads"])
            clean(r)
            assert len(r.get("matches", [])) <= 80
            return r

        def through(query, project=0, **more):
            seen = []
            partial = 0
            cursor = 0
            for _ in range(256):
                page = streamed(query, project=project, before=cursor, **more)
                seen.extend(h["line"] for h in page.get("matches", []))
                if page["partial"]:
                    assert page["before"]
                    partial += 1
                if not page["before"]:
                    assert partial > 0
                    return seen
                assert not cursor or page["before"] < cursor
                cursor = page["before"]
            raise AssertionError("No cursor progress")

        first_page = streamed("ΚΌΣΜΕ", project=a)
        assert first_page["partial"] and first_page["before"] and not first_page.get("matches")
        assert through("ΚΌΣΜΕ", a) == expected_a
        assert through("ΚΌΣΜΕ") == expected_all
        assert through("large needle", a) == [ordinal - 50000, ordinal - 50299]
        assert not through("absent-needle")
        assert not through("ΚΌΣΜΕ", case_sensitive=True)
        assert [m["line"] for m in streamed("ordinary")["matches"]] == list(range(ordinal, ordinal-80, -1))
        proc.stdin.close()
        assert proc.wait(timeout=5) == 0 and not proc.stderr.read()
    assert before == manifest(profile)
    print(f"{total:,} posted messages. {len(durations)} pages including partial and empty cursors. "
          f"Median {statistics.median(durations):.1f} ms. Max {max(durations):.1f} ms.")
