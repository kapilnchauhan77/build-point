"""Smoke-test installed Blood binaries with a disposable profile and real loopback HTTP."""
import argparse
import http.client
import json
import os
from html.parser import HTMLParser
from http.cookies import SimpleCookie
from pathlib import Path
import secrets
import selectors
import shutil
import subprocess
import tempfile
import time
from urllib.parse import urlencode

HOST = "127.0.0.1"
PORT = 6779
ORIGIN = f"http://{HOST}:{PORT}"
ROOT = "/mobile/"


def check(ok, description):
    if not ok:
        raise RuntimeError(description)


class Forms(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.forms = {}
        self.action = ""
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "form":
            self.action = attrs["action"]
            self.forms[self.action] = {}
        if tag == "input" and attrs.get("type") == "hidden":
            self.forms[self.action][attrs["name"]] = attrs["value"]


class Browser:
    def __init__(self, server):
        self.server = server
        self.cookie = ""

    def send(self, path=ROOT, fields=None, status=200, origin=ORIGIN, redirect=ROOT):
        check(self.server.poll() is None, "mobile server stopped")
        conn = http.client.HTTPConnection(HOST, PORT, timeout=8)
        try:
            headers = {"Cookie": self.cookie} if self.cookie else {}
            data = None
            if fields is not None:
                headers.update({"Origin": origin, "Content-Type": "application/x-www-form-urlencoded"})
                data = urlencode(fields).encode("ascii")
            conn.request("GET" if fields is None else "POST", path, data, headers)
            response = conn.getresponse()
            text = response.read().decode("utf-8")
            check(response.status == status, f"{path} returned {response.status} instead of {status}")
            check(response.getheader("Cache-Control") == "no-store", "cacheable response")
            if status == 303:
                check(response.getheader("Location") == redirect, "unexpected redirect")
            if response.getheader("Set-Cookie"):
                item = SimpleCookie(response.getheader("Set-Cookie"))["bp_mobile"]
                check(item["httponly"] and item["samesite"] == "Strict", "cookie policy")
                self.cookie = f"bp_mobile={item.value}" if item.value else ""
            return text
        finally:
            conn.close()

    def join(self, token):
        login = self.send()
        check("Share → Copy link" in login and "SSH tunnel" in login and 'maxlength="256"' in login,
              "desktop invitation support is missing")
        fields = Forms(login).forms[ROOT + "join"]
        before = self.cookie
        redirect = self.send(ROOT + "join", dict(fields, token=token), 303)
        check(self.cookie and self.cookie != before, "login did not rotate the session")
        feed = self.send()
        credential = token.strip().rsplit("/", 1)[-1]
        check(all(credential not in part for part in (redirect, feed, self.cookie)),
              "the invitation was returned to the browser")
        return feed

    def reject_invitation(self, value):
        fields = Forms(self.send()).forms[ROOT + "join"]
        before = self.cookie
        denied = self.send(ROOT + "join", dict(fields, token=value), 403)
        check(self.cookie == before and ROOT + "join" in Forms(denied).forms, "invalid invitation opened a session")
        credential = value.strip().rsplit("/", 1)[-1].split("?", 1)[0]
        check(credential[-64:] not in denied, "rejected invitation echoed to browser")

    def draft(self, text, **agents):
        fields = Forms(self.send(ROOT + "compose")).forms[ROOT + "post"]
        return dict(fields, body=text, **agents)


def run(binaries, temp):
    profile = temp / "profile"
    repo = temp / "project"
    repo.mkdir()
    env = {"BUILD_POINT_HOME": str(profile), "HOME": str(temp), "PATH": "/usr/bin:/bin"}

    def owner(op, **params):
        result = subprocess.run(
            [binaries / "build-point-core"], input=json.dumps(dict(op=op, **params)) + "\n",
            capture_output=True, text=True, timeout=10, cwd=temp, env=env, check=True,
        )
        reply = json.loads(result.stdout)
        check(reply["ok"], f"core operation failed during {op}")
        return reply

    project = owner("project", path=str(repo), title="Private project")["project"]
    thread = owner("thread", project=project, title="Private title")["thread"]
    owner("post", thread=thread, client="first", body="Host <message> & reply")
    viewer = owner("grant", thread=thread, name="Reader", role="viewer")
    writer = owner("grant", thread=thread, name="Writer", role="contributor", agents=["review", "navigator"])
    server = subprocess.Popen(
        [binaries / "build-point-mobile"], stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, cwd=temp,
    )
    try:
        # Never send an invitation to a listener that was running before this test.
        with selectors.DefaultSelector() as selector:
            selector.register(server.stderr, selectors.EVENT_READ)
            check(selector.select(8), "mobile server did not start")
        ready = server.stderr.readline()
        check(ready.startswith(b"Build Point mobile at "), "start failed, check that port 6779 is free")
        read, write = Browser(server), Browser(server)
        check(read.send("/health") == "ok\n", "health endpoint")
        token = viewer["token"]
        for wrong in (f"buildpoint://bad@host/{token}", f"buildpoint://desk/{token}?x=1",
                      f"https://desk/{token}", f"buildpoint://-option/{token}"):
            read.reject_invitation(wrong)
        alias = "Test_Mac-1." + "x" * 52
        first = read.join(f"\t buildpoint://{alias}/{token}\r\n")
        check(alias not in first and "active task" not in first, "unexpected guest activity or alias")
        check("View only" in first and "Host &lt;message&gt; &amp; reply" in first, "viewer feed")
        check("<bdi>Host</bdi>" in first, "guest host label")
        check(str(repo) not in first and "Private project" not in first and "Private title" not in first, "project metadata in guest feed")
        read.send(ROOT + "compose", status=403)
        csrf = Forms(first).forms[ROOT + "leave"]["csrf"]
        read.send(ROOT + "post", dict(csrf=csrf, client=secrets.token_hex(32), body="denied"), 403)

        check("Write a message" in write.join("  " + writer["token"] + "\n"), "composer link")
        draft = write.draft("From the phone ★")
        write.send(ROOT + "post", draft, 403, "http://127.0.0.1:6780")
        write.send(ROOT + "post", draft, 303)
        write.send(ROOT + "post", draft, 403)
        replay = write.draft(draft["body"])
        replay["client"] = draft["client"]
        write.send(ROOT + "post", replay, 303)
        check("From the phone ★" in read.send(), "second browser did not see the post")
        task = write.draft("Check the project", review=1, navigator=1)
        write.send(ROOT + "post", task, 303)
        deadline = time.monotonic() + 20
        while True:
            result = owner("read", thread=thread)
            if len(result["jobs"]) == 2 and all(job["state"] == "complete" for job in result["jobs"]):
                break
            check(time.monotonic() < deadline, "offline worker did not finish")
            time.sleep(0.1)
        lines = result["lines"]
        check([line["kind"] for line in lines] == ["user", "guest", "guest", "assistant", "assistant"],
              "unexpected or repeated messages")
        check({line["author"] for line in lines[-2:]} == {"review", "navigator"}, "offline agent replies")
        check(all(not job["write"] for job in result["jobs"]), "unexpected write access")
        replies = read.send()
        check("Found " in replies and "<bdi>Review</bdi>" in replies and "<bdi>Navigator</bdi>" in replies,
              "viewer did not see labeled agent replies")

        stale = write.draft("after revocation")
        owner("revoke", grant=writer["grants"][0]["id"])
        denied = write.send(ROOT + "post", stale)
        check("Invitation link" in denied and "From the phone" not in denied, "revocation did not end access")
        write.send(ROOT + "post", stale, 403)
        check(len(owner("read", thread=thread)["lines"]) == len(lines), "post landed after revocation")
        logout = Forms(read.send()).forms[ROOT + "leave"]
        read.send(ROOT + "leave", logout, 303)
        check(not read.cookie and "Invitation link" in read.send(), "sign out did not clear the session")
    finally:
        server.terminate()
        try:
            output, errors = server.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.communicate()
            raise RuntimeError("mobile server did not stop") from None
        check(not output and not errors, "unexpected mobile logging")


def paired(binaries, temp):
    # Exercise the dispatcher deterministically. This private installation has
    # no worker or provider CLI. The test acts as a worker only through the
    # core's normal lease protocol, with no credential files or shell commands.
    fixture = temp / "private-bin"
    fixture.mkdir()
    for name in ("build-point-mobile", "build-point-core"):
        shutil.copy(binaries / name, fixture / name)
    mobile = fixture / "build-point-mobile"
    profile = temp / "owner"
    env = {"BUILD_POINT_HOME": str(profile), "HOME": str(temp), "PATH": str(fixture)}
    common = dict(env=env, cwd=temp, timeout=10, capture_output=True, text=True, check=True)

    def control(*args, ok=True):
        proc = subprocess.run([mobile, *args], stdin=subprocess.DEVNULL, **common)
        reply = json.loads(proc.stdout)
        check(not proc.stderr and reply["ok"] == ok, "unexpected owner control result")
        check(bool(reply["error"]) != ok, "unexpected pairing error")
        if not ok or args[0] == "--unpair":
            check(not reply["token"], "a failed or cleared pairing returned a code")
        return reply["token"]

    def core(op, ok=True, **params):
        q = json.dumps(dict(op=op, **params)) + "\n"
        response = subprocess.run([fixture / "build-point-core"], input=q, **common)
        answer = json.loads(response.stdout)
        check(answer["ok"] == ok, f"unexpected fixture core response to {op}")
        return answer

    project = temp / "owner-project"
    project.mkdir()
    p = core("project", path=str(project), title="Owner test", write=True)["project"]
    thread = core("thread", project=p, title="Only <this> thread")["thread"]
    sibling = core("thread", project=p, title="Sibling private")["thread"]
    core("post", thread=sibling, body="Outside the pairing", client="a", agent="review")
    sibling_job = core("read", thread=sibling)["jobs"][0]
    guest = core("grant", thread=thread, role="contributor", name="Phone guest")
    args = ("--pair", str(thread), "--claude-account", "blue", "--codex-account", "red")
    control(*args, ok=False)
    server = subprocess.Popen([mobile], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, env=env, cwd=temp)
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(server.stderr, selectors.EVENT_READ)
            check(selector.select(8), "owner server did not start")
        check(server.stderr.readline().startswith(b"Build Point mobile at "), "owner service unavailable")
        check((profile / "phone.sock").stat().st_mode & 0o777 == 0o600, "control socket permissions")
        visitor, owner, another = Browser(server), Browser(server), Browser(server)
        initial = visitor.join("buildpoint://other.invalid/" + guest["token"])
        check("active task" not in initial and "other.invalid" not in initial, "guest saw a sibling task or alias")
        message = "Check <first> & keep this\nline exactly ★  "
        visitor.send(ROOT + "post", visitor.draft(message), 303)
        line = core("read", thread=thread)["lines"][0]["id"]
        control("--pair", "0", ok=False)
        control("--pair", "999999", ok=False)
        control("--pair", str(thread), "--codex-account", "../bad", ok=False)
        old = control(*args)
        token = control(*args)
        check(old != token and len(token) == 70 and token.startswith("owner-"), "owner code format")
        for entry in profile.rglob("*"):
            if entry.is_file():
                contents = entry.read_bytes()
                check(token.encode() not in contents and old.encode() not in contents, "owner code persisted")
        for route in ("tasks", "tasks/paused", "live", "ask-claude", "ask-codex"):
            visitor.send(ROOT + route, status=403)
        visitor_feed = visitor.send()
        hidden = Forms(visitor_feed).forms[ROOT + "leave"]
        check("Only &lt;this&gt;" not in visitor_feed and token not in visitor_feed, "owner details in guest feed")
        for route, changes in (
            ("review", dict(line=line, codex=1)),
            ("cancel", dict(job=sibling_job["id"])),
            ("send", dict(client=secrets.token_hex(32), body="attempt", claude=1)),
            ("ask-claude", dict(client=secrets.token_hex(32), body="attempt")),
            ("ask-codex", dict(client=secrets.token_hex(32), body="attempt")),
            ("reply", dict(line=line)),
            ("revise", dict(action=secrets.token_hex(32))),
            ("confirm", dict(action=secrets.token_hex(32), confirm=1, write=1)),
            ("join", dict(token=token)),
        ):
            visitor.send(ROOT + route, dict(hidden, **changes), 403)
        invalid = Forms(another.send()).forms[ROOT + "join"]
        another.send(ROOT + "join", dict(invalid, token=old), 403)
        another.reject_invitation("buildpoint://desk/" + token)
        view = owner.join(" \t" + token + "\n")
        check("Paired owner" in view and "Only &lt;this&gt;" in view and "Outside the pairing" not in view,
              "pairing escaped the selected thread")
        invalid = Forms(another.send()).forms[ROOT + "join"]
        another.send(ROOT + "join", dict(invalid, token=token), 403)
        review = Forms(view).forms[ROOT + "review"]
        check(int(review["line"]) == line, "wrong guest line")
        owner.send(ROOT + "review", dict(review, line=sibling_job["line"], codex=1), 403)
        owner.send(ROOT + "cancel", dict(Forms(owner.send()).forms[ROOT + "leave"], job=sibling_job["id"]), 403)

        def plan():
            form = Forms(owner.send()).forms[ROOT + "review"]
            choose = owner.send(ROOT + "review", form)
            check("blue" in choose and "red" in choose and "http-equiv" not in choose, "paired providers")
            dispatch = Forms(choose).forms[ROOT + "review"]
            preview = owner.send(ROOT + "review", dict(dispatch, claude=1, codex=1))
            check("Check &lt;first&gt; &amp; keep this\nline exactly ★  " in preview and
                  'name="write"' in preview and "http-equiv" not in preview, "exact review and consent")
            check(ROOT + "revise" not in Forms(preview).forms, "guest approval may not be rewritten")
            return Forms(preview).forms[ROOT + "confirm"]

        first = plan()
        for changes in (dict(account="red"), dict(body="rewritten"), dict(thread=sibling),
                        dict(codex=1), dict(job=1), dict(line=1), dict(op="retry")):
            owner.send(ROOT + "confirm", dict(first, confirm=1, write=1, **changes), 400)
        owner.send(ROOT + "confirm", dict(first, confirm=1), 403)
        owner.send(ROOT + "confirm", dict(first, confirm=1, write=1), 403)
        check(not core("read", thread=thread)["jobs"], "unconfirmed work was queued")
        approved = dict(plan(), confirm=1, write=1)
        owner.send(ROOT + "confirm", approved, 303)
        owner.send(ROOT + "confirm", approved, 403)
        jobs = core("read", thread=thread)
        check(len(jobs["lines"]) == 1 and len(jobs["jobs"]) == 2, "guest approval duplicated work")
        check(all(j["line"] == line for j in jobs["jobs"]), "jobs refer to the wrong message")
        activity = visitor.send()
        check("2 active tasks" in activity and "http-equiv" in activity, "guest activity excluded queued work")
        for value in ("Claude", "Codex", "blue", "queued", "/mobile/tasks", "/mobile/cancel", "Sibling private"):
            check(value not in activity, "guest activity leaked job details")
        tasks = owner.send(ROOT + "tasks")
        check("2 active tasks" in tasks and "2 active tasks" in owner.send(), "owner queued count")
        check("queued" in tasks and "blue" in tasks and "red" in tasks and "http-equiv" in tasks,
              "task monitoring")
        check("http-equiv" not in owner.send(ROOT + "tasks/paused"), "paused tasks refresh")
        # Remove the unrelated earlier job with local authority only.
        check(core("read", thread=sibling)["jobs"][0]["state"] == "queued", "cross-thread cancellation")
        core("cancel", thread=sibling, job=sibling_job["id"])
        read = core("claim")["job"]
        check(read["agent"] == "claude" and read["body"] == message and read["account"] == "blue"
              and not read["write"], "Claude did not receive the reviewed message and bound account")
        session = "01234567-89ab-4def-8123-456789abcdef"
        core("complete", job=read["id"], lease=read["lease"], body="Synthetic read", session=session)
        active = core("claim")["job"]
        check(active["agent"] == "codex" and active["body"] == message and active["account"] == "red"
              and active["write"], "Codex write confirmation or bound login was lost")
        tasks = owner.send(ROOT + "tasks")
        check("running" in tasks and "complete" in tasks and "1 active task<" in tasks, "active jobs are missing")
        activity = visitor.send(ROOT + "paused")
        check("1 active task<" in activity and "http-equiv" not in activity, "paused guest activity count")
        check("<bdi>Claude</bdi>" in activity, "guest assistant label")
        for value in (session, active["lease"], token, str(project), "Sibling private"):
            check(value not in tasks and value not in activity, "task metadata leaked")
        cancel = Forms(tasks).forms[ROOT + "cancel"]
        confirm = Forms(owner.send(ROOT + "cancel", cancel)).forms[ROOT + "confirm"]
        check(core("read", thread=thread)["jobs"][0]["state"] == "running", "cancelled before confirmation")
        owner.send(ROOT + "confirm", dict(confirm, confirm=1), 303, redirect=ROOT + "tasks")
        core("heartbeat", ok=False, job=active["id"], lease=active["lease"])
        tasks = owner.send(ROOT + "tasks")
        check("Task cancelled." in tasks and "active task" not in tasks, "cancellation was not recorded")
        check("Task cancelled." not in owner.send(ROOT + "tasks"), "stale cancellation notice")
        check("active task" not in visitor.send(), "guest activity persisted after cancellation")
        posted = Forms(owner.send(ROOT + "compose")).forms[ROOT + "send"]
        prior_lines = core("read", thread=thread)["lines"]
        outgoing = owner.send(ROOT + "send", dict(posted, body="Initial <draft> ★", claude=1))
        first_review = Forms(outgoing).forms
        revision = first_review[ROOT + "revise"]
        for extra in (dict(body="replacement"), dict(write=1), dict(confirm=1), dict(codex=1)):
            owner.send(ROOT + "revise", dict(revision, **extra), 400)
        revised = owner.send(ROOT + "revise", revision)
        restored = Forms(revised).forms[ROOT + "send"]
        check("Initial &lt;draft&gt; ★</textarea>" in revised and 'name="claude" value="1" checked' in revised
              and restored["client"] != posted["client"] and restored["csrf"] != revision["csrf"],
              "revision lost the original text, target or fresh request id")
        owner.send(ROOT + "confirm", dict(first_review[ROOT + "confirm"], confirm=1), 403)
        owner.send(ROOT + "revise", revision, 403)
        check(core("read", thread=thread)["lines"] == prior_lines, "draft escaped before confirmation")
        outgoing = owner.send(ROOT + "send", dict(restored, body="Owner task", claude=1))
        consent = Forms(outgoing).forms[ROOT + "confirm"]
        owner.send(ROOT + "confirm", dict(consent, confirm=1), 303)
        check("<bdi>You</bdi>" in owner.send() and "<bdi>Host</bdi>" in visitor.send(), "owner speaker labels")
        tasks = owner.send(ROOT + "tasks")
        queued = Forms(tasks).forms[ROOT + "cancel"]
        cancelling = Forms(owner.send(ROOT + "cancel", queued)).forms
        check(ROOT + "revise" not in cancelling, "a cancellation cannot be edited into a question")
        confirm = cancelling[ROOT + "confirm"]
        owner.send(ROOT + "confirm", dict(confirm, confirm=1), 303, redirect=ROOT + "tasks")
        check(core("read", thread=thread)["jobs"][0]["state"] == "cancelled", "queued cancel failed")
        pending = dict(plan(), confirm=1, write=1)
        prior = owner.cookie
        owner.send(ROOT + "leave", {"csrf": pending["csrf"]}, 303)
        owner.cookie = prior
        owner.send(ROOT + "confirm", pending, 403)
        owner.join(control(*args))
        pending = dict(plan(), confirm=1, write=1)
        control("--unpair")
        owner.send(ROOT + "confirm", pending, 403)
        check("Invitation link" in owner.send() and "Synthetic read" in visitor.send(), "selective unpair")
        check(len(core("read", thread=thread)["jobs"]) == 3, "stale action changed a job")
        owner.join(control(*args))
        # A paired question uses the same provider login and session but
        # cannot inherit write access or dispatch a second target.
        owner_feed = owner.send()
        check("Ask Claude" in owner_feed and "/mobile/reply" not in visitor.send(), "owner follow-up link")
        watch = owner.send(ROOT + "live")
        check("http-equiv" in watch and "<textarea" not in watch, "live watch is not read-only")
        reference = Forms(watch).forms[ROOT + "reply"]
        owner.send(ROOT + "reply", dict(reference, line=line), 403)
        owner.send(ROOT + "reply", dict(reference, line=sibling_job["line"]), 403)
        owner.send(ROOT + "reply", dict(reference, agent="codex"), 400)
        anchor = owner.send(ROOT + "reply", reference)
        check("Synthetic read" in anchor and "Ask Claude" in anchor and "http-equiv" not in anchor,
              "last answer missing from the editor")
        question = Forms(anchor).forms[ROOT + "ask-claude"]
        check(question["line"] == reference["line"], "reply anchor missing")
        owner.send(ROOT + "ask-codex", dict(question, body="wrong agent"), 403)
        for agent, alias in (("claude", "blue"), ("codex", "red")):
            path = ROOT + "ask-" + agent
            form = owner.send(path)
            check("http-equiv" not in form and alias + " · Read only" in form, "unsafe follow-up form")
            ask = dict(Forms(form).forms[path], body="Where is <lunch>?")
            for extra in [dict(write=1), dict(claude=1), dict(codex=1), dict(account="alt"), dict(thread=sibling)]:
                owner.send(path, dict(ask, **extra), 400)
            page = owner.send(path, ask)
            check("Where is &lt;lunch&gt;?" in page and 'name="write"' not in page and "http-equiv" not in page,
                  "question review")
            consent = dict(Forms(page).forms[ROOT + "confirm"], confirm=1)
            owner.send(ROOT + "confirm", dict(consent, write=1), 403)
            owner.send(ROOT + "confirm", consent, 403)
            check(not core("claim")["job"]["id"], "unconfirmed question ran")
            prior_question = dict(Forms(owner.send(path)).forms[path], body="\nWhere is <lunch>?")
            revise_page = Forms(owner.send(path, prior_question)).forms
            editing = owner.send(ROOT + "revise", revise_page[ROOT + "revise"])
            check(">\n\nWhere is &lt;lunch&gt;?</textarea>" in editing and alias + " · Read only" in editing
                  and 'name="write"' not in editing and "http-equiv" not in editing, "lost question on edit")
            owner.send(ROOT + "confirm", dict(revise_page[ROOT + "confirm"], confirm=1), 403)
            check(not core("claim")["job"]["id"], "old question issued on edit")
            ask = dict(Forms(editing).forms[path], body="Which day?")
            page = owner.send(path, ask)
            consent = dict(Forms(page).forms[ROOT + "confirm"], confirm=1)
            owner.send(ROOT + "confirm", consent, 303)
            owner.send(ROOT + "confirm", consent, 403)
            for _ in range(2):
                check("Start the worker from your desktop." in owner.send(), "worker notice lost after a reload")
            active = core("claim")["job"]
            check("Start the worker" not in owner.send(), "worker notice persisted after job start")
            check(active["agent"] == agent and active["account"] == alias and not active["write"]
                  and active["body"] == "Which day?", "wrong question job")
            if agent == "claude":
                check(active["session"] == session, "follow-up did not resume")
            sid = session if agent == "claude" else "01234567-89ab-4def-8123-456789abcdee"
            core("complete", job=active["id"], lease=active["lease"], body="Thursday", session=sid)
            check("Thursday" in owner.send() and not core("claim")["job"]["id"], "question duplicated or missing")
        check(len(core("read", thread=thread)["jobs"]) == 5, "unexpected follow-up count")
        core("revoke", grant=guest["grants"][0]["id"])
        core("archive", thread=thread, project=p)
        paused = owner.send(ROOT + "tasks")
        check(all(label in paused for label in ("Thread archived", "Check again", "Sign out")),
              "missing archive recovery controls")
        check("Synthetic read" not in paused and "http-equiv" not in paused, "archived page still active")
        core("restore", thread=thread, project=p)
        check("Synthetic read" in owner.send() and "Invitation link" in visitor.send(), "archive recovery")
    finally:
        server.terminate()
        output, errors = server.communicate(timeout=5)
        check(not output and not errors, "unexpected output from pairing server")
    control(*args, ok=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binaries", type=Path)
    binaries = parser.parse_args().binaries.resolve(strict=True)
    for name in ("core", "worker", "mobile"):
        check(os.access(binaries / f"build-point-{name}", os.X_OK), f"missing executable for {name}")
    with tempfile.TemporaryDirectory(prefix="bp-mobile-", dir="/tmp") as temporary:
        run(binaries, Path(temporary).resolve())
        paired(binaries, Path(temporary).resolve())
    print("Mobile smoke passed for guest links, activity counts, owner pairing, approvals, task controls and revocation.")


if __name__ == "__main__":
    main()
