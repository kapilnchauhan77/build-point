"""Project task notices must survive a backlog larger than the Fleet view."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def scenario(directory):
    with tempfile.TemporaryDirectory(prefix="build-point-backlog-") as scratch:
        home = Path(scratch).resolve()
        project = home / "project"
        project.mkdir()
        # Omit the worker so that only the two explicit claims below can run.
        core = Path(shutil.copy(directory / "build-point-core", home))
        bot = Path(shutil.copy(directory / "build-point-autopilot", home))
        env = dict(HOME=str(home), BUILD_POINT_HOME=str(home / "private"), PATH=str(home), TMPDIR=str(home))
        options = dict(cwd=home, env=env, capture_output=True, text=True, timeout=15, check=True)

        def call(op, *, binary=core, guest=False, **fields):
            command = [binary] + (["--guest"] if guest else [])
            result = subprocess.run(command, input=json.dumps(dict(op=op, **fields)) + "\n", **options)
            reply = json.loads(result.stdout)
            require(reply["ok"], f"Unexpected failure for {op}")
            return reply

        pid = call("project", path=str(project))["project"]
        watch = call("thread", project=pid, title="Activity")["thread"]
        work = call("thread", project=pid, title="Private jobs")["thread"]
        token = call("grant", thread=watch, name="Alex", role="viewer")["token"]
        call("configure", binary=bot, thread=watch, enabled=True, events=["completed", "failed"])

        posts = "".join(json.dumps(dict(op="post", thread=work, client=f"job-{n}", agent="review",
                                        body=f"Private request {n} in {project}")) + "\n" for n in range(104))
        replies = subprocess.run([core, "--serve"], input=posts, **options).stdout.splitlines()
        require(len(replies) == 104 and all(json.loads(row)["ok"] for row in replies), "Failed to queue jobs")
        require(call("fleet")["active_tasks"] == 104, "Unexpected starting queue")
        require(call("run", binary=bot)["posted"] == 0, "Queued work produced a notice")

        for op, fields in [("complete", dict(body="Private reply")), ("fail", dict(error="Private failure"))]:
            job = call("claim")["job"]
            require(job["id"] and job["thread"] == work, "Expected a private job")
            call(op, job=job["id"], lease=job["lease"], **fields)
        fleet = call("fleet")
        require(fleet["active_tasks"] == 102 and len(fleet["jobs"]) == 80 and
                all(job["state"] == "queued" for job in fleet["jobs"]), "Unexpected Fleet window")

        require(call("run", binary=bot)["posted"] == 1, "Fleet backlog hid the project task notice")
        lines = call("read", thread=watch)["lines"]
        # Match the entire note so no prompt, reply, error or project path can follow it.
        expected = "Project update · One task finished. One task failed or expired."
        require([line["body"] for line in lines] == [expected], "Expected a single counts-only note")
        require(call("run", binary=bot)["posted"] == 0, "Restart duplicated the notice")
        guest = call("read", guest=True, token=token)
        require(guest["lines"] == lines and not guest["jobs"] and not guest["active_tasks"],
                "The viewer should see only the same project notice")


if __name__ == "__main__":
    os.umask(0o077)
    scenario(Path(sys.argv[1]).resolve(strict=True))
    print("Passed project notices behind the Fleet backlog, guest visibility and restart.")
