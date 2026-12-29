#!/usr/bin/env python3
"""Exercise real mobile pages using isolated loopback binaries and headless Chromium."""

import argparse
import base64
import json
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import tempfile
import time
from contextlib import contextmanager


def check(passed, message):
    if not passed:
        raise RuntimeError(message)


@contextmanager
def running(command, **kwargs):
    proc = subprocess.Popen(command, **kwargs)
    try:
        yield proc
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


class Browser:
    """Use Chrome's private DevTools pipe. No debugging port or external package."""

    def __init__(self, proc):
        self.proc = proc
        self.buffer = b""
        self.serial = 0
        self.session = None
        self.loaded = 0
        target = self.call("Target.createTarget", url="about:blank")["targetId"]
        self.session = self.call("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
        self.call("Page.enable")
        self.call("Network.enable")
        self.call("Network.setBlockedURLs", urls=["https://*", "http://*.invalid/*"])
        self.call("Runtime.enable")
        self.call("Emulation.setTouchEmulationEnabled", enabled=True)

    def call(self, method, **params):
        self.serial += 1
        packet = dict(id=self.serial, method=method, params=params)
        if self.session:
            packet["sessionId"] = self.session
        self.proc.stdin.write(json.dumps(packet).encode() + b"\0")
        self.proc.stdin.flush()
        deadline = time.monotonic() + 12
        while True:
            while b"\0" not in self.buffer:
                with selectors.DefaultSelector() as poll:
                    poll.register(self.proc.stdout, selectors.EVENT_READ)
                    check(poll.select(max(0, deadline - time.monotonic())), f"Chromium timeout during {method}")
                chunk = os.read(self.proc.stdout.fileno(), 65536)
                check(chunk, f"Chromium exited during {method}")
                self.buffer += chunk
            raw, _, self.buffer = self.buffer.partition(b"\0")
            result = json.loads(raw)
            if result.get("method") == "Page.loadEventFired" and result.get("sessionId") == self.session:
                self.loaded += 1
            if result.get("method") == "Network.requestWillBeSent":
                url = result["params"]["request"]["url"]
                check(url.startswith("http://127.0.0.1:6779/"), "unexpected non-fixture request")
            if result.get("id") == self.serial:
                check("error" not in result, f"Chromium refused {method}")
                return result["result"]

    def evaluate(self, expression):
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True)
        check("exceptionDetails" not in result, "unexpected page state")
        return result["result"].get("value")

    def tap(self, selector, *, reveal=True):
        # Dispatch a real touch at the center, so overlapping controls and
        # inaccessible actions fail the test instead of bypassing hit testing.
        element = f"document.querySelector({json.dumps(selector)})"
        check(self.evaluate(f"!!{element}"), f"missing {selector}")
        if reveal:
            self.evaluate(f"{element}.scrollIntoView({{block:'center',behavior:'instant'}})")
        point = self.evaluate("(() => { const node = " + element + "; const r = node.getBoundingClientRect();"
                              "const x = r.left + r.width/2, y = r.top + r.height/2;"
                              "return node.contains(document.elementFromPoint(x,y)) ? {x,y} : null })()")
        check(point, f"obscured control {selector}")
        self.tap_point(point)

    def bounds(self, selector):
        return self.evaluate(f"document.querySelector({json.dumps(selector)}).getBoundingClientRect().toJSON()")

    def tap_point(self, point):
        self.call("Input.dispatchTouchEvent", type="touchStart", touchPoints=[point])
        self.call("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[])

    def navigate(self, selector=None, keyboard=False):
        baseline = self.loaded
        if keyboard:
            self.key("Enter", 13)
        elif selector:
            self.tap(selector)
        else:
            self.call("Page.navigate", url="http://127.0.0.1:6779/mobile/")
        deadline = time.monotonic() + 8
        while self.loaded == baseline:
            time.sleep(.03)
            self.call("Page.getFrameTree")
            check(time.monotonic() < deadline, "navigation stalled")

    def size(self, width, height):
        self.call("Emulation.setDeviceMetricsOverride", width=width, height=height, mobile=True, deviceScaleFactor=1)
        time.sleep(.08)

    def expect_autofocus(self):
        # Page.loadEventFired can precede the browser's autofocus step. Never
        # set focus in the test or send simulated keystrokes to the document.
        deadline = time.monotonic() + 1
        while self.evaluate("document.activeElement.id") != "message":
            check(time.monotonic() < deadline, "the question field did not receive keyboard focus")
            time.sleep(.016)

    def key(self, name, code):
        for action in ("keyDown", "keyUp"):
            self.call("Input.dispatchKeyEvent", type=action, key=name, code=name, windowsVirtualKeyCode=code,
                      text="\r" if action == "keyDown" and name == "Enter" else "")

    def snapshot(self, folder, label):
        if folder:
            data = self.call("Page.captureScreenshot", format="png")["data"]
            (folder / f"{label}.png").write_bytes(base64.b64decode(data))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binaries", type=Path)
    parser.add_argument("--chromium", default=shutil.which("chromium"))
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--direct-only", action="store_true", help="Run just the in-conversation question flow")
    args = parser.parse_args()
    check(args.chromium, "install Chromium or use --chromium PATH")
    if args.screenshots:
        args.screenshots.mkdir(mode=0o700, parents=True, exist_ok=True)
        check(not any(args.screenshots.iterdir()), "choose an empty screenshot directory")
    with tempfile.TemporaryDirectory(prefix="bp-conversation-", dir="/tmp") as temporary:
        run(Path(temporary).resolve(), args.binaries.resolve(strict=True),
            Path(args.chromium).resolve(strict=True), args.screenshots, args.direct_only)
    if args.direct_only:
        print("Direct owner follow-up passed with one reviewed, read-only job.")
    else:
        print("Mobile conversation tests passed in portrait and landscape with headless Chromium.")


def run(temp, binaries, chrome, shots, direct_only=False):
    install, repo = temp / "bin", temp / "project"
    install.mkdir()
    repo.mkdir()
    # No worker, CLI, inherited project profile, or credentials. Completion
    # below goes through the local core's test lease, never through a provider.
    for name in ("build-point-mobile", "build-point-core"):
        shutil.copy(binaries / name, install / name)
    env = {"HOME": str(temp), "BUILD_POINT_HOME": str(temp / "profile"), "PATH": str(install)}
    mobile = install / "build-point-mobile"

    def request(binary, args, payload=""):
        result = subprocess.run([binary, *args], input=payload, env=env, cwd=temp,
                                capture_output=True, text=True, check=True, timeout=10)
        response = json.loads(result.stdout)
        check(response["ok"] and not result.stderr, "fixture request rejected")
        return response

    def core(op, **args):
        return request(install / "build-point-core", [], json.dumps(dict(op=op, **args)) + "\n")

    project = core("project", path=str(repo), title="Phone test", write=True)["project"]
    thread = core("thread", project=project, title="Review the retry policy")["thread"]

    def reply(agent, account, prompt, answer, client):
        core("post", thread=thread, client=client, body=prompt, agents=[agent], **{f"{agent}_account": account})
        job = core("claim")["job"]
        check(job["agent"] == agent, "fixture claim mismatch")
        core("complete", job=job["id"], lease=job["lease"], body=answer,
             session="01234567-89ab-4def-8123-456789abcdef")
        return core("read", thread=thread)["lines"][-1]["id"]

    core("post", thread=thread, client="escaped", body=(
        "<script>throw 1</script><img src='https://sample.invalid/i'>\n[open](https://sample.invalid/)\n"
        "```<svg/onload=x>\n</code></pre><form>\n```"))
    for index, note in enumerate(("Budget two retries.", "Keep the original request ID.",
                                  "Use one timeout per attempt.", "Handle the 503 response.",
                                  "We use Python 3.12.", "Cap the delay at one minute.")):
        core("post", thread=thread, client=f"note{index}", body=note)
    sample = ("### Retry policy\n- **Retry** a temporary `503`.\n- Stop on *invalid credentials*.\n\n"
              "```python\n    delay = min(60, 2 ** attempts)  # cap the delay at one minute\n```\n"
              "Handle the first failure before trying again.")
    first = reply("codex", "desk", "How do we handle errors?", sample, "one")
    latest = reply("claude", "blue", "How would you test this?",
                   "Set `attempts = 0`.\n1. Force a **timeout**.\n2. Check the next delay.", "two")
    with running([mobile], env=env, cwd=temp, stdin=subprocess.DEVNULL,
                 stdout=subprocess.PIPE, stderr=subprocess.PIPE) as server:
        with selectors.DefaultSelector() as selector:
            selector.register(server.stderr, selectors.EVENT_READ)
            check(selector.select(8), "server startup timed out")
        check(server.stderr.readline().startswith(b"Build Point mobile at "), "port 6779 must be free")
        paired = "blue-" + "q" * 43  # Longest alias. Differs from the login for the visible answer.
        code = request(mobile, ["--pair", str(thread), "--codex-account", "red", "--claude-account", paired])["token"]
        # Chromium expects the private debugging pipes on file descriptors 3 and 4.
        args = ["/bin/sh", "-c", 'exec "$@" 3<&0 4>&1 </dev/null >/dev/null', "chromium", chrome,
                "--remote-debugging-pipe", "--headless", "--disable-gpu", "--no-first-run",
                "--disable-extensions", "--no-default-browser-check", "--disable-background-networking",
                "--disable-component-update", "--disable-sync", "--no-proxy-server",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                f"--user-data-dir={temp}/browser", "about:blank"]
        chrome_env = dict(HOME=str(temp), PATH="/usr/local/bin:/usr/bin:/bin", LANG="C.UTF-8")
        with running(args, env=chrome_env, cwd=temp, stdin=subprocess.PIPE,
                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            check(server.poll() is None, "server exited before login")
            browser = Browser(proc)
            try:
                browser.size(390, 844)
                browser.navigate()
                browser.tap("#token")
                browser.call("Input.insertText", text=code)
                browser.navigate("form[action='/mobile/join'] button")
                direct_question(browser, shots, latest, core, thread, reply, paired)
                if not direct_only:
                    latest = compare_replies(browser, shots, core, thread, reply, paired)
                    exercise(browser, shots, first, latest, core, thread)
            finally:
                # Let the browser finish flushing its disposable profile
                # before the fixture removes it, including on assertion errors.
                if proc.poll() is None:
                    browser.call("Browser.close")
                    proc.wait(5)


def direct_question(browser, shots, latest, core, thread, reply, paired):
    see = browser.evaluate
    check(see("document.activeElement.id") == "message", "missing keyboard focus on arrival")
    check(see("!document.querySelector('meta[http-equiv],script,input[name=write]') && "
              "document.querySelector('.reading').textContent.includes('Updates paused')"),
          "stationary editor is not clearly paused")
    check(see("document.querySelector('.follow [name=line]').value") == str(latest), "wrong inline target")
    check(paired in see("document.querySelector('#account').textContent"), "paired account was truncated")
    browser.snapshot(shots, "inline-390")
    # Hit the visible field directly without scrolling, opening another page
    # or relying on incidental autofocus. Enter must insert a line break.
    loaded = browser.loaded
    see("document.activeElement.blur()")
    browser.tap("#message", reveal=False)
    check(see("document.activeElement.id") == "message" and browser.loaded == loaded, "first tap missed input")
    browser.call("Input.insertText", text="Next delay?")
    browser.key("Enter", 13)
    browser.call("Input.insertText", text="Show <two> cases. 猫")
    body = "Next delay?\nShow <two> cases. 猫"
    # The desktop may change its login and another agent may reply. Neither
    # operation changes the previously paired phone or the selected answer.
    core("select_login", project=core("read", thread=thread)["project"], thread=thread,
         agent="claude", account="new-desktop-login")
    reply("codex", "desk", "An unrelated question", "Newer answer", "during-draft")
    sizes = ((320, 568), (360, 740), (390, 462), (568, 320), (640, 320), (844, 390), (390, 844))
    targets = {}
    answer = see("document.querySelector('article[aria-current] .prose').innerHTML")
    for width, height in sizes:
        browser.size(width, height)
        targets[width, height] = browser.bounds(".follow button")
        check(see("document.documentElement.scrollWidth <= innerWidth && "
                  "document.querySelector('#account').scrollWidth <= document.querySelector('#account').clientWidth && "
                  "document.querySelector('.follow button').getBoundingClientRect().bottom <= innerHeight && "
                  "document.querySelector('#message').getBoundingClientRect().height >= 44"),
              f"inline composer outside {width} by {height}")
        check(see("document.querySelector('#message').value") == body, "lost inline question")
        if width >= 320 and height >= 411:
            check(see("""(() => {
                const box = s => document.querySelector(s).getBoundingClientRect();
                const answer = box('article[aria-current]'), input = box('#message');
                const recipient = box('.target'), note = box('#sharing'), review = box('.follow button');
                return answer.bottom < input.top && input.top - answer.bottom <= 16 &&
                    input.bottom <= recipient.top && recipient.bottom <= note.top &&
                    note.right <= review.left && review.height >= 44 &&
                    review.top < note.bottom && note.top < review.bottom &&
                    document.querySelector('.follow button').innerText.trim() === 'Review question';
            })()"""), f"reading and review controls separated at {width} by {height}")
        check(see("""(() => {
            const box = s => document.querySelector(s).getBoundingClientRect();
            const reply = box('article[aria-current]'), view = box('.conversation');
            return box('.topic a').bottom <= view.top && reply.bottom <= view.bottom && reply.bottom - view.top >= 72 &&
                view.bottom < box('#message').top && reply.bottom <= innerHeight;
        })()"""), "the composer obscures the latest reply")
        browser.snapshot(shots, f"inline-{width}x{height}")
    browser.tap(".focus-question", reveal=False)
    check(browser.loaded == loaded and see("document.activeElement.id") == "message" and
          see("document.querySelector('#message').value") == body, "follow-up shortcut replaced a draft")
    browser.key("Tab", 9)
    check(see("document.activeElement.matches('.follow button')"), "Tab did not reach review")
    old_target = see("document.activeElement.getBoundingClientRect().top")
    title_top = browser.bounds(".topic h1")["top"]
    browser.navigate(keyboard=True)
    check(see("document.querySelector('.review .text').textContent") == body and
          f"reply #{latest}." in see("document.body.textContent") and
          paired in see("document.querySelector('.selection').textContent") and
          see("!document.querySelector('input[name=write],meta[http-equiv]')"), "review changed target or permissions")
    check(see("document.querySelector('button[name=confirm]').getBoundingClientRect().bottom") <= old_target,
          "the next tap on Review could send the question")
    check(abs(browser.bounds(".topic h1")["top"] - title_top) < 6, "review moved away from the thread")
    check(see("document.querySelector('.reply-context .prose').innerHTML") == answer and
          see("document.querySelector('.reply-context strong').textContent") == "Claude" and
          not see("document.body.textContent.includes('Newer answer')"), "reply changed during approval")
    check(see("!document.querySelector(':is(.previous-context,.reply-context) :is(a,form,button,input,script,iframe,svg,img,style)') && "
              "!document.querySelector('input:is([name=body],[name=account],[name=line])')"),
          "active content or untrusted fields on review")
    review_load = browser.loaded
    for width, height in sizes:
        browser.size(width, height)
        # Repeat the previous tap at its original coordinates. The browser must
        # keep the review open in every orientation until a deliberate Send.
        old = targets[width, height]
        confirm = browser.bounds("button[name=confirm]")
        gap = max(old["top"] - confirm["bottom"], old["left"] - confirm["right"])
        check(gap >= 0, f"Send overlaps Review at {width} by {height}")
        if width == 390 and height == 844:
            check(gap < 32, "Send is unnecessarily far from the original touch target")
        browser.tap_point(dict(x=old["left"] + old["width"]/2, y=old["top"] + old["height"]/2))
        browser.call("Page.getFrameTree")
        check(browser.loaded == review_load, "second tap navigated away from the review")
        check(see("""(() => {
            if (document.documentElement.scrollWidth > innerWidth) return false;
            const account = document.querySelector('.selection span');
            if (account.scrollWidth > account.clientWidth) return false;
            const target = document.querySelector('button[name=confirm]').getBoundingClientRect();
            if (target.top < document.querySelector('.review .text').getBoundingClientRect().bottom) return false;
            const history = document.querySelector('.review-pair').getBoundingClientRect();
            const answer = document.querySelector('.reply-context').getBoundingClientRect();
            const prior = document.querySelector('.previous-context').getBoundingClientRect();
            if (innerHeight >= 568 && (prior.top < history.top - 1 || prior.bottom > answer.top)) return false;
            if (answer.top < history.top - 1 || answer.bottom > history.bottom + 1 || answer.height < 44 ||
                history.bottom > document.querySelector('.selection').getBoundingClientRect().top + 1) return false;
            for (const s of ['.revisit button', '.discard button', 'button[name=confirm]']) {
                const e = document.querySelector(s), r = e.getBoundingClientRect();
                if (r.height < 44 || r.left < 0 || r.right > innerWidth) return false;
                if (r.top < 0 || r.bottom > innerHeight ||
                    !e.contains(document.elementFromPoint(r.left+r.width/2, r.top+r.height/2))) return false;
            }
            return true;
        })()"""), f"review clipped its recipient or actions at {width} by {height}")
        check(see("document.querySelector('.review .text').textContent") == body and
              paired in see("document.querySelector('.selection').textContent"), "rotation changed review")
        browser.snapshot(shots, f"confirm-{width}x{height}")
    check(not core("claim")["job"]["id"], "review started work")
    finish_question(browser, core, thread, paired, body, "Use a short backoff.")
    check(see("document.querySelector('article[aria-current]').innerText.includes('Use a short backoff.') && "
              "document.querySelector('.turns').innerText.includes('Newer answer')"), "background message lost")
    browser.snapshot(shots, "inline-after-reply")


def finish_question(browser, core, thread, paired, body, answer):
    see = browser.evaluate
    browser.navigate("button[name=confirm]")
    check(see("!!document.querySelector('meta[http-equiv=refresh]') && !document.querySelector('textarea')"),
          "sending did not resume live updates")
    job = core("claim")["job"]
    check(job["thread"] == thread and job["agent"] == "claude" and not job["write"] and
          job["account"] == paired and job["body"] == body, "wrong inline job")
    core("complete", job=job["id"], lease=job["lease"], body=answer,
         session="a1000000-0000-4000-8000-000000000011")
    lines = core("read", thread=thread)["lines"]
    check(sum(row["body"] == body for row in lines) == 1 and not core("claim")["job"]["id"], "duplicate job or post")
    deadline = time.monotonic() + 8
    # Wait for the browser's own timer. Asking for the frame tree pumps
    # navigation events without touching a disappearing execution context.
    current = browser.loaded
    while True:
        check(time.monotonic() < deadline, "automatic refresh did not return to the conversation")
        time.sleep(.05)
        browser.call("Page.getFrameTree")
        if current != browser.loaded:
            current = browser.loaded
            if see("!!document.querySelector('.reading')"):
                break
    check(see("document.querySelector('.follow [name=line]').value") == str(lines[-1]["id"]) and
          see("document.querySelector('#message').value === ''"), "answer or updated context missing")
    return lines[-1]["id"]


def compare_replies(browser, shots, core, thread, reply, paired):
    # A quoted result, the first answer, the question and its reply should
    # fit together at phone size, including when the paired login wraps.
    see = browser.evaluate
    first = reply("claude", "blue", "Retry test in staging.\nThe first trace shows a wait of\n750 ms before retrying.",
                  "**West** · .claude\n\nThe second trace shows a wait of\n450 ms before retrying.", "compare")
    browser.navigate()
    browser.expect_autofocus()
    check(see("document.querySelector('.follow [name=line]').value") == str(first), "wrong comparison target")
    body = "Which wait was longer,\nand by how much?"
    browser.call("Input.insertText", text=body)
    check(browser.bounds("article:nth-last-child(2)")["top"] >= browser.bounds(".conversation")["top"],
          "typing the comparison obscured its context")
    browser.snapshot(shots, "comparison-compose-390")
    browser.navigate(".follow button")
    check(see("document.querySelector('.review .text').textContent") == body and
          paired in see("document.querySelector('.selection').textContent") and
          f"reply #{first}." in see("document.querySelector('.reply-context').textContent"),
          "review changed the comparison question, target or login")
    check(see("""(() => {
        const prior = document.querySelector('.previous-context');
        const reply = document.querySelector('.reply-context');
        const history = document.querySelector('.review-pair').getBoundingClientRect();
        const earlier = prior.getBoundingClientRect(), selected = reply.getBoundingClientRect();
        return prior.innerText.includes('750 ms') && !prior.innerText.includes('450 ms') &&
            reply.innerText.includes('450 ms') && !reply.innerText.includes('750 ms') &&
            prior.scrollHeight <= prior.clientHeight + 1 && reply.scrollHeight <= reply.clientHeight + 1 &&
            earlier.top >= history.top - 1 && earlier.bottom <= selected.top &&
            selected.bottom <= history.bottom + 1 && history.top >= 0 &&
            history.bottom <= document.querySelector('.selection').getBoundingClientRect().top &&
            document.querySelector('button[name=confirm]').getBoundingClientRect().bottom <= innerHeight &&
            !document.querySelector('form .review-pair,.review-pair :is(input,form,button,a,script),input[name=write]');
    })()"""), "previous message and distinct selected reply must both be readable before sending")
    browser.snapshot(shots, "comparison-review-390")
    check(not core("claim")["job"]["id"], "comparison review started work")
    answer = "**West** · .claude\n\nThe first trace waited 300 ms longer\nbefore retrying."
    latest = finish_question(browser, core, thread, paired, body, answer)
    browser.snapshot(shots, "comparison-390")
    check(see("""(() => {
        const view = document.querySelector('.conversation').getBoundingClientRect();
        const rows = [...document.querySelectorAll('.turns article')].slice(-4);
        const expected = ['750 ms', '450 ms', 'Which wait', '300 ms'];
        return rows.length === 4 && rows[3].matches('[aria-current]') && rows.every((row, i) => {
            const r = row.getBoundingClientRect();
            return row.innerText.includes(expected[i]) && r.top >= view.top && r.bottom <= view.bottom &&
                r.left >= 0 && r.right <= innerWidth && row.scrollHeight <= row.clientHeight;
        });
    })()"""), "the original quote, direct answer, sent question and comparison must all be visible")
    for width, height in ((320, 568), (390, 462), (568, 320), (390, 844)):
        browser.size(width, height)
        check(see("""(() => {
            const view = document.querySelector('.conversation');
            const rows = view.querySelectorAll('article');
            const box = view.getBoundingClientRect();
            for (const row of [rows[rows.length-3], rows[rows.length-1]]) {
                const a = row.querySelector('button,.focus-question');
                a.scrollIntoView({block:'center',behavior:'instant'});
                const r = a.getBoundingClientRect();
                if (r.height < 44 || r.top < box.top || r.bottom > box.bottom ||
                    !a.contains(document.elementFromPoint(r.left+r.width/2, r.top+r.height/2))) return false;
            }
            view.scrollTop = 0;
            return box.bottom < document.querySelector('#message').getBoundingClientRect().top &&
                document.querySelector('.follow button').getBoundingClientRect().bottom <= innerHeight &&
                document.documentElement.scrollWidth <= innerWidth;
        })()"""), f"comparison controls obscured at {width} by {height}")
    return latest


def exercise(browser, shots, first, latest, core, thread):
    see = browser.evaluate
    browser.navigate("a[href='/mobile/live']")
    check(see("!!document.querySelector('meta[http-equiv=refresh]') && !document.querySelector('textarea')"),
          "live feed must not contain an editor")
    check(see("document.querySelector('.turns').innerText.indexOf('Budget two retries.') < "
              "document.querySelector('.turns').innerText.indexOf('Retry policy')"), "incorrect message order")
    check(see("document.querySelector('.reply .ask').innerText.includes('Claude')"), "latest shortcut mismatch")
    check(see("!document.querySelector('.prose :is(a,script,img,svg,form,iframe,style)') && "
              "document.querySelector('.turns').textContent.includes('<script>throw 1</script>')"),
          "markup in a message created active page elements")
    check(see("document.querySelector('.turns article:last-child').getBoundingClientRect().bottom <= innerHeight"),
          "latest message must be visible when opening a long history")
    browser.snapshot(shots, "feed-390")
    browser.navigate(".reply .ask")
    check(see("document.querySelector('input[name=line]').value") == str(latest), "latest reply missing")
    check(see("document.querySelector('.target').innerText.includes('blue')"), "wrong paired Claude account")
    browser.navigate(".follow a[href='/mobile/']")
    browser.navigate("a[href='/mobile/live']")
    browser.navigate("a[href='/mobile/paused']")
    check(see("!document.querySelector('meta[http-equiv]') && !!document.querySelector('#message')"),
          "pausing did not reveal the editor")
    browser.navigate(f"button[aria-label*='reply #{first},']")
    browser.expect_autofocus()
    check(see("!!document.querySelector('#conversation .prose pre code') && "
              "!!document.querySelector('#conversation ul li strong') && !!document.querySelector('#conversation em')"),
          "Markdown was not formatted")
    check(see("document.querySelector('input[name=line]').value") == str(first), "wrong reply reference")
    check(see("document.querySelector('.target').innerText.includes('red')"), "wrong paired Codex account")
    check(see("!document.querySelector('meta[http-equiv],script,.conversation a,.conversation form,input[name=write]')"),
          "editor must remain paused with passive context")
    check(not see("document.querySelector('.turns').innerText.includes('Force a')"), "reply moved forward")
    draft = "Would jitter help?"
    browser.call("Input.insertText", text=draft)
    browser.key("Enter", 13)
    browser.call("Input.insertText", text="Show **two** cases <only>.")
    draft += "\nShow **two** cases <only>."
    core("post", thread=thread, client="another", body="Another arrival")
    for width, height in ((320, 568), (360, 740), (390, 844), (430, 932)):
        browser.size(width, height)
        check(see("document.documentElement.scrollWidth <= innerWidth"), f"horizontal overflow at {width}")
        check(see("document.querySelector('.conversation').clientHeight >= 130"), f"missing context at {width}")
        check(see("document.querySelector('[aria-current] pre').scrollWidth > document.querySelector('[aria-current] pre').clientWidth"),
              f"long code must scroll locally at {width}")
        check(see("document.querySelector('#message').value") == draft, f"lost question at {width}")
        check(see("document.querySelector('.follow button').getBoundingClientRect().height >= 44"),
              "small touch target")
        browser.snapshot(shots, f"question-{width}")
    # Approximate the in-page space left by a software keyboard. This
    # exercises the resized layout, without claiming a hardware-device test.
    browser.size(390, 462)
    check(see("document.querySelector('#message').getBoundingClientRect().bottom <= innerHeight"),
          "small viewport hides editor")
    check(see("document.querySelector('#message').value") == draft, "resizing lost in-progress question")
    check(see("document.querySelector('.follow button').getBoundingClientRect().bottom <= innerHeight"),
          "short viewport hides review")
    browser.snapshot(shots, "short-390")
    browser.size(844, 390)
    check(see("document.querySelector('.follow button').getBoundingClientRect().bottom <= innerHeight"),
          "landscape hides review")
    check(see("document.querySelector('#message').value") == draft, "rotation lost the question")
    check(see("document.querySelector('.conversation').clientHeight >= 76"), "rotation hides the reply")
    browser.snapshot(shots, "landscape-844")
    browser.size(430, 932)
    # A local fragment must move focus without re-requesting the POST page.
    browser.tap(".topic a")
    check(see("document.activeElement.id") == "message" and see("document.querySelector('#message').value") == draft,
          "the keyboard shortcut lost focus or draft text")
    browser.key("Tab", 9)
    check(see("document.activeElement.matches('.follow button')"), "Tab should reach Review question")
    browser.navigate(keyboard=True)
    check(see("document.querySelector('.review .text').textContent") == draft, "review text changed")
    check(see("!document.querySelector('input[name=write],meta[http-equiv]')"), "unexpected permissions")
    check(not core("claim")["job"]["id"], "review started a job")
    check(see("!!document.querySelector('.reply-context pre code') && "
              "!!document.querySelector('.reply-context ul li strong') && "
              "!document.querySelector('.review .text :is(code,strong)')"),
          "reply formatting was lost or applied to the outgoing question")
    browser.snapshot(shots, "review-430")
    browser.navigate(".revisit button")
    check(see("document.querySelector('#message').value") == draft, "edit lost draft")
    check(see("document.querySelector('input[name=line]').value") == str(first), "edit changed reference")
    browser.expect_autofocus()
    start, end = see("[document.activeElement.selectionStart,document.activeElement.selectionEnd]")
    check(start == end, "edit unexpectedly selected part of the draft")
    browser.call("Input.insertText", text="Please ")
    revised = see("document.querySelector('#message').value")
    check(revised == draft[:start] + "Please " + draft[end:], "editing lost text or inserted at the wrong position")
    browser.navigate(".follow button")
    check(see("document.querySelector('.review .text').textContent") == revised, "revised text changed")
    # A long outgoing question must scroll past the complete text to Send.
    # The previous Review tap must remain safe after scrolling, too.
    browser.navigate(".revisit button")
    browser.expect_autofocus()
    check(see("document.querySelector('#message').value") == revised, "edit lost the revision")
    more = "Check **Δ** and `<value>` 猫.\n" * 40
    browser.call("Input.insertText", text=more)
    revised = see("document.querySelector('#message').value")
    check(more in revised, "long question truncated")
    old = browser.bounds(".follow button")
    browser.navigate(".follow button")
    check(see("document.querySelector('.review .text').textContent") == revised, "long question changed")
    check(browser.bounds("button[name=confirm]")["top"] >= browser.bounds(".review .text")["bottom"],
          "Send covers the outgoing text")
    check(browser.bounds("button[name=confirm]")["top"] > 932, "long question was clipped")
    see("document.querySelector('button[name=confirm]').scrollIntoView({block:'end',behavior:'instant'})")
    check(browser.bounds("button[name=confirm]")["bottom"] <= old["top"], "scrolled Send covers Review")
    browser.tap_point(dict(x=old["left"] + old["width"]/2, y=old["top"] + old["height"]/2))
    check(not core("claim")["job"]["id"], "repeated tap confirmed a long question")
    browser.snapshot(shots, "review-long-430")
    browser.navigate("button[name=confirm]")
    job = core("claim")["job"]
    check(job["thread"] == thread and job["agent"] == "codex" and not job["write"] and
          job["account"] == "red" and job["body"] == revised, "wrong thread, question, or provider permissions")
    check(not core("claim")["job"]["id"], "duplicate job")


if __name__ == "__main__":
    main()
