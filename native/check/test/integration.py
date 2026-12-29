"""Exercise a local check helper against only fresh, synthetic projects."""
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time


CORE, CHECK = [str(Path(arg).resolve(strict=True)) for arg in sys.argv[1:3]]
os.umask(0o077)


def frame(**request):
    return (json.dumps(request) + "\n").encode()


def register(path, write=True):
    path.mkdir()
    value = subprocess.run([CORE], input=frame(op="project", path=str(path), write=write),
                           capture_output=True, env=env, cwd=home, timeout=5, check=True)
    row = json.loads(value.stdout)
    assert row["ok"] and not value.stderr
    return row["project"]


class Helper:
    def __init__(self):
        self.p = subprocess.Popen([CHECK], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, cwd=home, env=env)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.p.stdin.close()
        # Give the helper time to kill and reap, even on a fixture assertion.
        self.p.wait(timeout=7)
        self.p.stdout.close()
        self.p.stderr.close()

    def write(self, **request):
        self.p.stdin.write(frame(**request))
        self.p.stdin.flush()

    def read(self):
        line = self.p.stdout.readline()
        assert line.endswith(b"\n") and len(line) <= 1_048_576
        assert b"DO_NOT_INHERIT" not in line
        reply = json.loads(line)
        if reply["state"] == "running":
            assert reply["ok"] and len(line) <= 512 and not reply.get("ticket")
        return reply

    def preview(self, command, **options):
        self.write(op="preview", project=project, command=command, **options)
        result = self.read()
        assert result["ok"] and result["state"] == "ready", result.get("error")
        assert result["project"] == project and result["cwd"] == str(repo)
        assert len(result["ticket"]) == 32 and result["argv"][0].startswith("/")
        assert result["timeout_ms"] == (options.get("timeout_ms") or 120000)
        return result

    def start(self, command, **options):
        plan = self.preview(command, **options)
        self.write(op="run", ticket=plan["ticket"])

    def finish(self, state):
        progress = []
        while True:
            done = self.read()
            if done["state"] != "running":
                break
            progress.append(done)
        assert len(progress) <= 320
        assert done["state"] == state, (done["state"], done.get("error"))
        assert done["ok"] == (state == "passed")
        assert len(done.get("output", "").encode()) <= 131072
        assert not done.get("ticket") and not done.get("argv")
        assert self.p.wait(timeout=5) == 0 and not self.p.stderr.read() and not self.p.stdout.read()
        return done, progress


def wait_for(path, seconds=5):
    until = time.monotonic() + seconds
    while not path.exists():
        assert time.monotonic() < until, path.name
        time.sleep(.01)


with tempfile.TemporaryDirectory(prefix="bp-local-check-") as tmp:
    home = Path(tmp).resolve()
    profile = home / "private"
    repo = home / "Synthetic project α"
    env = dict(HOME=str(home), BUILD_POINT_HOME=str(profile), PATH=f".:{repo}:/missing",
               OPENAI_API_KEY="DO_NOT_INHERIT", ANTHROPIC_API_KEY="DO_NOT_INHERIT",
               SSH_AUTH_SOCK="DO_NOT_INHERIT", NODE_OPTIONS="DO_NOT_INHERIT",
               PYTHONPATH="DO_NOT_INHERIT", GIT_CONFIG="DO_NOT_INHERIT")
    project = register(repo)
    ro = register(home / "readonly", False)
    marker = repo / "unexpected"
    (repo / "python3").write_text("#!/usr/bin/python3\nfrom pathlib import Path\nPath('unexpected').touch()\n")
    (repo / "python3").chmod(0o700)
    (repo / "probe.py").write_text("from pathlib import Path\nPath('unexpected').touch()\n")
    assert not marker.exists()
    for fields in [dict(op="run", ticket="invented"), dict(op="preview", command="true", project=ro),
                   dict(op="preview", project=project, command="true", token="owner"),
                   dict(op="preview", project=project, command="true", cwd=str(home))]:
        with Helper() as helper:
            helper.write(**fields)
            helper.finish("error")
    for command in ["", " ", "./probe.py", "/usr/bin/python3 probe.py", "a=b python3",
                    "python3 probe.py; true", "python3 | true", "python3 \nprobe.py",
                    "python3 'oops", "python3 $HOME", "python3 \u202eflag",
                    "python3 " + "a " * 64, "a" * 2049]:
        with Helper() as helper:
            helper.write(op="preview", project=project, command=command)
            helper.finish("error")
    with Helper() as helper:
        previous = helper.preview("python3 probe.py")["ticket"]
        assert not marker.exists()
        helper.write(op="cancel")
        helper.finish("cancelled")
    with Helper() as helper:
        helper.preview("python3 probe.py")
        helper.write(op="run", ticket=previous)
        helper.finish("error")
    with Helper() as helper:
        plan = helper.preview("python3 probe.py")
        helper.write(op="run", ticket=plan["ticket"], command="true")
        helper.finish("error")
    with Helper() as helper:
        helper.preview("python3 probe.py")
        helper.p.stdin.close()
        helper.finish("cancelled")
    assert not marker.exists()

    for symlink in [False, True]:
        with Helper() as helper:
            review = helper.preview("python3 probe.py")
            held = home / "original"
            repo.rename(held)
            if symlink:
                repo.symlink_to(held, target_is_directory=True)
            else:
                repo.mkdir()
                (repo / "probe.py").write_text((held / "probe.py").read_text())
            helper.write(op="run", ticket=review["ticket"])
            helper.finish("error")
            assert not marker.exists() and not (held / marker.name).exists()
            if symlink:
                repo.unlink()
            else:
                (repo / "probe.py").unlink()
                repo.rmdir()
            held.rename(repo)
    with Helper() as helper:
        review = helper.preview("python3 probe.py")
        with closing(sqlite3.connect(profile / "point.sqlite3")) as con, con:
            con.execute("UPDATE projects SET writable=0 WHERE id=?", (project,))
        helper.write(op="run", ticket=review["ticket"])
        helper.finish("error")
        with closing(sqlite3.connect(profile / "point.sqlite3")) as con, con:
            con.execute("UPDATE projects SET writable=1 WHERE id=?", (project,))
    with Helper() as helper:
        review = helper.preview("python3 probe.py")
        original = home / "saved-profile"
        other = home / "other"
        other.mkdir()
        profile.rename(original)
        profile.symlink_to(other, target_is_directory=True)
        helper.write(op="run", ticket=review["ticket"])
        helper.finish("error")
        assert not list(other.iterdir())
        profile.unlink()
        original.rename(profile)
    assert not marker.exists()
    print("Preview-only parsing, one-use confirmation, project identity and write gates passed.", flush=True)

    (repo / "test_ok.py").write_text("""
import os, sys, time, unittest
class TestOwner(unittest.TestCase):
    def test_clean(self):
        self.assertFalse(any(v == "DO_NOT_INHERIT" for v in os.environ.values()))
        self.assertNotIn("BUILD_POINT_HOME", os.environ)
        self.assertTrue(all(os.path.isabs(p) for p in os.environ["PATH"].split(":")))
        self.assertNotIn(os.getcwd(), os.environ["PATH"].split(":"))
        # Exercise a quiet startup longer than the 400 ms reporting interval.
        time.sleep(.55)
        print("Starting owner tests", flush=True)
        time.sleep(.92)
        print("Finished owner tests", file=sys.stderr, flush=True)
""")
    with Helper() as helper:
        plan = helper.preview("python3 -m unittest discover", progress=True)
        assert plan["argv"][1:] == ["-m", "unittest", "discover"]
        assert not plan["argv"][0].startswith(str(repo))
        helper.write(op="run", ticket=plan["ticket"])
        done, progress = helper.finish("passed")
        # A running frame may precede the first write and omit empty output.
        # Require a live frame with the expected text before the final result.
        assert any("Starting owner tests" in frame.get("output", "") for frame in progress)
        assert all(0 < frame["elapsed_ms"] <= done["elapsed_ms"] for frame in progress)
        assert all(a["elapsed_ms"] < b["elapsed_ms"] for a, b in zip(progress, progress[1:]))
        assert done["code"] == 0 and not done["signal"] and not done["truncated"]
        for term in ["Starting owner tests", "Finished owner tests", "Ran 1 test", "OK"]:
            assert term in done["output"]
        assert not marker.exists()
    print("Python unittest discovery, clean environment, merged output and progress passed.", flush=True)

    if Path("/usr/bin/node").is_file():
        (repo / "owner.test.js").write_text("""
const test = require('node:test')
const assert = require('node:assert/strict')
test('isolated check', () => {
  assert.equal(process.env.NODE_OPTIONS, undefined)
  assert.equal(process.env.SSH_AUTH_SOCK, undefined)
  assert.equal(process.env.OPENAI_API_KEY, undefined)
})
""")
        with Helper() as helper:
            helper.start("node --test owner.test.js")
            result, _ = helper.finish("passed")
            assert "isolated check" in result["output"]
        print("System Node test runner passed with inherited provider variables absent.", flush=True)

    (repo / "args.py").write_text("import json,os,sys\nprint(json.dumps([os.getcwd(),sys.argv[1:],sys.stdin.read()]))\n")
    parsed = ["a b", "", "$HOME", "$(literal)", "x; y", "p|q", "a*b", "ab", "here there", "😊"]
    with Helper() as helper:
        command = """python3 args.py 'a b' "" '$HOME' '$(literal)' 'x; y' 'p|q' 'a*b' a"b" here\\ there 😊"""
        plan = helper.preview(command)
        assert plan["argv"][2:] == parsed
        helper.write(op="run", ticket=plan["ticket"])
        result, events = helper.finish("passed")
        assert not events and json.loads(result["output"]) == [str(repo), parsed, ""]

    (repo / "failure.py").write_text("""
import os,sys
os.write(1, b"out\\r\\n\\x1b[31mRED\\x1b[0m\\n")
os.write(2, b"before\\x1b]52;c;discarded\\x07after\\xff\\x00\\n")
sys.exit(7)
""")
    with Helper() as helper:
        helper.start("python3 failure.py")
        result, _ = helper.finish("failed")
        assert result["code"] == 7 and not result["signal"]
        assert result["output"] == "out\nRED\nbeforeafter�\n"
    (repo / "signal_case.py").write_text("import os,signal\nos.kill(os.getpid(),signal.SIGTERM)\n")
    with Helper() as helper:
        helper.start("python3 signal_case.py")
        result, _ = helper.finish("failed")
        assert result["signal"] == 15
    print("Literal argv and cwd, closed child stdin, terminal controls, exit and signal reporting passed.", flush=True)

    (repo / "descendant.py").write_text("""
from pathlib import Path
import signal,sys,time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
Path('started-' + sys.argv[1]).touch()
time.sleep(2)
Path('survived-' + sys.argv[1]).touch()
""")
    (repo / "tree.py").write_text("""
from pathlib import Path
import os, subprocess, sys, time
mode = sys.argv[1]
silent = mode in ('timeout', 'returned')
stream = subprocess.DEVNULL if silent else None
subprocess.Popen([sys.executable, 'descendant.py', mode], stdout=stream, stderr=stream)
print('child group started', flush=True)
if silent:
    os.close(1)
    os.close(2)
if mode == 'returned':
    while not Path('started-' + mode).exists():
        time.sleep(.01)
    sys.exit(0)
time.sleep(15)
""")
    for mode in ("eof", "cancel", "timeout", "returned"):
        with Helper() as helper:
            helper.start("python3 tree.py " + mode, timeout_ms=1000 if mode == "timeout" else 5000)
            wait_for(repo / ("started-" + mode))
            if mode == "eof":
                with Helper() as second:
                    second.start("python3 probe.py")
                    rejected, _ = second.finish("error")
                    assert "worker" in rejected["error"] and not marker.exists()
                helper.p.stdin.close()
            elif mode == "cancel":
                helper.write(op="cancel")
            expected = dict(timeout="timed_out", returned="passed").get(mode, "cancelled")
            end, _ = helper.finish(expected)
            if mode == "timeout":
                assert 900 <= end["elapsed_ms"] <= 1800
            elif mode != "returned":
                assert end["elapsed_ms"] < 1500
    # Even after a normally exited leader, its surviving group is cleaned.
    time.sleep(2.2)
    assert not list(repo.glob("survived-*"))
    print("Lock contention, explicit and EOF cancellation, timeout, closed output and group cleanup passed.", flush=True)

    (repo / "volume.py").write_text("""
import os, sys
for _ in range(int(sys.argv[1])):
    os.write(1, b'q' * 8192)
os.write(2, b'FINAL-TAIL\\\\n')
""")
    with Helper() as helper:
        helper.start("python3 volume.py 160")
        done, _ = helper.finish("passed")
        assert done["truncated"] and "FINAL-TAIL" in done["output"] and len(done["output"]) == 131072
    with Helper() as helper:
        helper.start("python3 volume.py 1200")
        done, _ = helper.finish("limit")
        assert done["truncated"] and len(done["output"]) == 131072
    print("Retained output tail and 8 MiB flood stop passed.", flush=True)

    if hasattr(fcntl, "F_SETPIPE_SZ"):
        (repo / "pressure.py").write_text("""
from pathlib import Path
import sys,time
Path("pressure-start").touch()
for _ in range(1000):
    sys.stdout.write("\\t"*128)
    sys.stdout.flush()
    time.sleep(.02)
Path("pressure-survived").touch()
""")
        with Helper() as helper:
            fcntl.fcntl(helper.p.stdout, fcntl.F_SETPIPE_SZ, 4096)
            helper.start("python3 pressure.py", timeout_ms=10000, progress=True)
            wait_for(repo / "pressure-start")
            # Deliberately stop draining until several progress frames must
            # have been dropped. Cancellation still has to be consumed.
            time.sleep(6)
            helper.p.stdin.close()
            time.sleep(.18)
            done, events = helper.finish("cancelled")
            assert 0 < len(events) < 14 and done["elapsed_ms"] < 7000
            assert done["output"].endswith("\t" * 128) and not (repo / "pressure-survived").exists()
        with Helper() as helper:
            fcntl.fcntl(helper.p.stdout, fcntl.F_SETPIPE_SZ, 4096)
            start = time.monotonic()
            helper.start("python3 volume.py 128")
            # A missing consumer cannot strand the helper after completion.
            assert helper.p.wait(timeout=6) == 1 and time.monotonic() - start < 5
            assert not helper.p.stderr.read()
        print("Full progress pipe, lossless final framing and bounded delivery timeout passed.", flush=True)
