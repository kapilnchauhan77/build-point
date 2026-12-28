"""Exercise real owner and guest processes in a temporary local workspace."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def scenario(directory, version):
    with tempfile.TemporaryDirectory(prefix="build-point-compat-") as scratch:
        home = Path(scratch).resolve()
        example = home / "project"
        profile = home / "private"
        db = profile / "point.sqlite3"
        example.mkdir()
        env = dict(HOME=str(home), BUILD_POINT_HOME=str(profile), PATH="/usr/bin:/bin")
        binary = directory / "build-point-core"

        def call(op, *, guest=False, ok=True, **fields):
            command = [str(binary)] + (["--guest"] if guest else [])
            run = subprocess.run(command, input=json.dumps(dict(op=op, **fields)) + "\n",
                                 capture_output=True, text=True, cwd=home, env=env, timeout=15, check=True)
            response = json.loads(run.stdout)
            require(response["ok"] == ok, f"Unexpected outcome for {op}")
            if guest:
                require("claude_account" not in response and "codex_account" not in response,
                        "The guest received a host selection")
                require(not response["jobs"] and not response["grants"] and not response["projects"],
                        "The guest received private metadata")
            return response

        project = call("project", path=str(example))["project"]
        thread = call("thread", project=project, title="Test")["thread"]
        grant = call("grant", thread=thread, role="contributor", name="Alex", agents=["review"])
        token = grant["token"]
        # Construct the two immediately preceding layouts. No deployed
        # database or provider state is read by this test.
        with closing(sqlite3.connect(db)) as cx, cx:
            cx.execute("DROP TABLE thread_logins")
            if version == 3:
                cx.execute("DROP TABLE archived_threads")
            cx.execute(f"PRAGMA user_version={version}")

        note = dict(guest=True, token=token, client="before-upgrade", body="One note")
        revision = call("post", **note)["revision"]
        blocked = call("post", guest=True, token=token, client="scan", body="Check",
                       agents=["review"], ok=False)
        require("host" in blocked["error"] and not blocked["denied"], "Expected a host upgrade hint")
        with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as cx:
            require(cx.execute("PRAGMA user_version").fetchone()[0] == version, "Guest migrated the host")
            require(cx.execute("SELECT count(*) FROM jobs").fetchone()[0] == 0, "Guest queued a worker")

        call("list")
        require(call("post", **note)["revision"] == revision, "Lost a receipt during upgrade")
        for provider, name in (("claude", "alpha"), ("codex", "beta")):
            call("select_login", thread=thread, project=project, agent=provider, account=name)
        owner = call("read", thread=thread)
        require(owner["claude_account"] == "alpha" and owner["codex_account"] == "beta",
                "Another process did not restore independent choices")
        call("select_login", guest=True, token=token, thread=thread, project=project,
             agent="claude", account="", ok=False)

        def resend(_):
            return call("post", guest=True, token=token, client="shared-id", body="नमस्ते")["revision"]

        with ThreadPoolExecutor(max_workers=4) as pool:
            receipts = list(pool.map(resend, range(8)))
        require(len(set(receipts)) == 1, "Concurrent sends produced different receipts")
        result = call("read", guest=True, token=token)
        require([line["body"] for line in result["lines"]] == ["One note", "नमस्ते"],
                "Incorrect shared transcript")
        call("revoke", thread=thread, grant=grant["grants"][0]["id"])
        call("archive", thread=thread)
        call("restore", thread=thread)
        require(call("read", guest=True, token=token, ok=False)["denied"], "Revoked access returned")
        require(call("read", thread=thread)["claude_account"] == "alpha", "Lost archived login")
        with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as cx:
            require(cx.execute("PRAGMA user_version").fetchone()[0] == 5, "Upgrade did not finish")
            require(cx.execute("PRAGMA quick_check").fetchone()[0] == "ok", "Failed SQLite integrity")
            require(cx.execute("PRAGMA foreign_key_check").fetchall() == [], "Broken foreign key")


if __name__ == "__main__":
    os.umask(0o077)
    for legacy in (3, 4):
        scenario(Path(sys.argv[1]).resolve(strict=True), legacy)
    print("Passed v3 and v4 upgrade, restart, account selection, simultaneous retries and revocation.")
