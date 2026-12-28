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

    def send(self, path=ROOT, fields=None, status=200, origin=ORIGIN):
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
                check(response.getheader("Location") == ROOT, "unexpected redirect")
            if response.getheader("Set-Cookie"):
                item = SimpleCookie(response.getheader("Set-Cookie"))["bp_mobile"]
                check(item["httponly"] and item["samesite"] == "Strict", "cookie policy")
                self.cookie = f"bp_mobile={item.value}" if item.value else ""
            return text
        finally:
            conn.close()

    def join(self, token):
        fields = Forms(self.send()).forms[ROOT + "join"]
        before = self.cookie
        self.send(ROOT + "join", dict(fields, token=token), 303)
        check(self.cookie and self.cookie != before, "login did not rotate the session")
        feed = self.send()
        check(token not in feed, "the invitation was returned to the browser")
        return feed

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
        first = read.join(viewer["token"])
        check("View only" in first and "Host &lt;message&gt; &amp; reply" in first, "viewer feed")
        check(str(repo) not in first and "Private project" not in first and "Private title" not in first, "project metadata in guest feed")
        read.send(ROOT + "compose", status=403)
        csrf = Forms(first).forms[ROOT + "leave"]["csrf"]
        read.send(ROOT + "post", dict(csrf=csrf, client=secrets.token_hex(32), body="denied"), 403)

        check("Write a message" in write.join(writer["token"]), "composer link")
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
        check("Found " in read.send(), "viewer did not see agent replies")

        stale = write.draft("after revocation")
        owner("revoke", grant=writer["grants"][0]["id"])
        denied = write.send(ROOT + "post", stale)
        check("Invitation token" in denied and "From the phone" not in denied, "revocation did not end access")
        write.send(ROOT + "post", stale, 403)
        check(len(owner("read", thread=thread)["lines"]) == len(lines), "post landed after revocation")
        logout = Forms(read.send()).forms[ROOT + "leave"]
        read.send(ROOT + "leave", logout, 303)
        check(not read.cookie and "Invitation token" in read.send(), "sign out did not clear the session")
    finally:
        server.terminate()
        try:
            output, errors = server.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.communicate()
            raise RuntimeError("mobile server did not stop") from None
        check(not output and not errors, "unexpected mobile logging")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binaries", type=Path)
    binaries = parser.parse_args().binaries.resolve(strict=True)
    for name in ("core", "worker", "mobile"):
        check(os.access(binaries / f"build-point-{name}", os.X_OK), f"missing executable for {name}")
    with tempfile.TemporaryDirectory(prefix="bp-mobile-") as temporary:
        run(binaries, Path(temporary).resolve())
    print("Mobile smoke passed with two real grants, two local replies, replay protection and revocation.")


if __name__ == "__main__":
    main()
