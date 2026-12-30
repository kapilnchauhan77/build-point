#!/usr/bin/env python3
"""Exercise the installed optional renderer via the real Build Point helper."""

import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import struct
import subprocess
import sys
import threading
import time


class Page(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.requests.append((self.path, self.headers))
        origin = f"http://127.0.0.1:{self.server.server_port}"
        html = f"""<!doctype html><meta charset="utf-8"><title>Before</title>
<style>body {{ background: #f2e04e }}</style>
<p id="test">Waiting</p>
<script>
document.title="Classroom";
document.getElementById("test").textContent="Ready "+window.innerWidth;
</script>
<img src="{origin}/extra"><script src="{origin}/external.js"></script>""".encode()
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", origin + "/extra")
        else:
            self.send_response(200)
        if self.path == "/large":
            html = b"x" * 524289
        if self.path == "/long":
            html = b"<p>" + ("é" * 2400).encode() + b"</p>"
        if self.path == "/binary":
            html = b"<p>not UTF-8 \xff</p>"
        self.send_header("Content-Type", "text/plain" if self.path == "/plain" else "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(html)))
        self.end_headers()
        try:
            self.wfile.write(html)
        except (BrokenPipeError, ConnectionResetError):
            pass


def run(helper, server):
    origin = f"http://localhost:{server.server_port}"

    def render(path, size="390x700", error=None):
        before = len(server.requests)
        start = time.monotonic()
        raw = json.dumps({"url": origin + path, "viewport": size}).encode() + b"\n"
        result = subprocess.run([helper, "--quick-stdin"], input=raw, capture_output=True,
                                check=True, timeout=12)
        delta = time.monotonic() - start
        assert not result.stderr and result.stdout.count(b"\n") == 1
        reply = json.loads(result.stdout)
        assert reply.get("ok") == (error is None), (path, size, reply.get("error"))
        expected = [] if error == "address" else [path]
        assert [p for p, _ in server.requests[before:]] == expected, (path, server.requests)
        for _, headers in server.requests[before:]:
            for key in ("Cookie", "Authorization", "Referer"):
                assert key not in headers
        if error:
            assert reply["error"] == error and not any(reply.get(k) for k in ("body", "image", "url"))
            return
        assert reply["url"] == origin.replace("localhost", "127.0.0.1") + path
        assert reply["viewport"] == size
        png = base64.b64decode(reply["image"], validate=True)
        assert png[:8] == b"\x89PNG\r\n\x1a\n"
        width, height = struct.unpack(">II", png[16:24])
        assert f"{width}x{height}" == size
        if path == "/long":
            assert reply["clipped"] and 4000 <= len(reply["body"].encode()) <= 4096
        else:
            assert reply["title"] == "Classroom" and f"Ready {width}" in reply["body"], reply["body"][:80]
        print(f"PASS {path} {size}  {delta * 1000:.1f} ms  {len(png)} PNG bytes", flush=True)

    for size in ["390x700", "768x640", "960x600"]:
        render("/test", size)
    render("/long")
    for path in ["/redirect", "/large", "/plain", "/binary"]:
        render(path, error="fetch")
    for path in ["/.private", "/report?code=avoid", "/a//b", "/a%20b"]:
        render(path, error="address")
    render("/test", "999x999", error="address")
    assert len(server.requests) == 8
    print("PASS guarded request, rejection, clipping, offline script and subresource checks")


if __name__ == "__main__":
    if len(sys.argv) != 2 or not __debug__:
        sys.exit("Usage: python3 check-blood-browser.py /path/to/build-point-snapshot")
    with ThreadingHTTPServer(("127.0.0.1", 0), Page) as server:
        server.requests = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(str(Path(sys.argv[1]).resolve(strict=True)), server)
        finally:
            server.shutdown()
