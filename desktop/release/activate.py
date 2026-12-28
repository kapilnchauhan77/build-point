"""Validate, switch or restore this user's desktop without rewriting any profile."""
from __future__ import annotations

import ctypes
import fcntl
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from native import (APP_ID, ASSETS, BUNDLE, EXECUTABLE, MAC, PRODUCT, REPOSITORY, REVISION,
                    digest, probe, require, run, validate_metadata)


def exchange(left, right):
    """Atomically exchange two existing apps without a gap in the launch path."""
    lib = ctypes.CDLL(None, use_errno=True)
    a, b = os.fsencode(left), os.fsencode(right)
    status = lib.renamex_np(a, b, 2) if MAC else lib.renameat2(-100, a, -100, b, 2)
    if status:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), str(left))


def revision(folder):
    require(not folder.is_symlink(), "Refusing a symlinked installation")
    if not folder.exists():
        return None
    marker = folder / ASSETS / "build-point.json"
    require(marker.is_file() and not marker.is_symlink(), "Unrecognized app at " + str(folder))
    meta = json.loads(marker.read_text())
    require(meta.get("name") == PRODUCT and meta.get("repository") == REPOSITORY
            and meta.get("appId") == APP_ID and REVISION.fullmatch(meta.get("revision", "")),
            "Unrecognized Build Point metadata")
    executable = folder / EXECUTABLE
    require(executable.is_file() and not executable.is_symlink() and os.access(executable, os.X_OK),
            "Missing application executable")
    out = json.loads((folder / ASSETS / "app.asar.unpacked/out/package.json").read_text())
    require(out["commit"] == meta["source"] and out["version"] == meta["version"],
            "Different desktop and CLI builds")
    return meta["revision"]


def pairing(folder):
    marker = folder / ASSETS / "build-point-pairing"
    require(not marker.is_symlink(), "Unexpected pairing link")
    if not marker.exists():
        return None
    value = marker.read_text().strip()
    require(re.fullmatch(r"[0-9a-f]{64}", value), "Damaged pairing record")
    return value


def fingerprints(folder):
    result = {}
    for path in sorted(folder.rglob("*")):
        relative = path.relative_to(folder).as_posix()
        if relative == "checksums.json":
            continue
        if path.is_symlink():
            result[relative] = "link:" + os.readlink(path)
        elif path.is_file():
            result[relative] = digest(path)
    return result


def verify(folder, expected):
    require(expected and revision(folder) == expected, "Unexpected app revision")
    if MAC:
        info = plistlib.loads((folder / "Contents/Info.plist").read_bytes())
        require(info["CFBundleIdentifier"] == APP_ID, "Unexpected Mac identity")
        run("/usr/bin/codesign", "--verify", "--strict", "--deep", folder, timeout=720)
    else:
        require(json.loads((folder / "checksums.json").read_text()) == fingerprints(folder),
                "Installed release checksum mismatch")
    probe(folder)


def running(folder):
    executable = str(folder / EXECUTABLE)
    # The independent terminal daemon can survive a normal desktop quit.
    lines = run("ps", "-Aww", "-o", "command=", capture_output=True,
                text=True, errors="replace", timeout=30).stdout.splitlines()
    for line in lines:
        line = line.lstrip()
        if line != executable and not line.startswith(executable + " "):
            continue
        args = line[len(executable):].lstrip()
        if args.startswith("--type=") or re.search(
            r"/app\.asar\.unpacked/out/main/daemon-(?:relay-)?entry\.js(?: |$)", args
        ):
            continue
        return True
    return False


def shortcuts(home):
    if MAC:
        return {}
    commands = home / ".local/bin"
    launch = commands / "build-point"
    require(not any(ch in str(home) for ch in '"\n\r%$' + chr(92) + chr(96)),
            "Unsupported desktop entry home path")
    desktop = "\n".join([
        "[Desktop Entry]", "Type=Application", "Version=1.0", "Name=Build Point",
        "Comment=Creative coding with shared sessions and durable agents",
        f'Exec="{launch}"', f"Icon={home}/.local/opt/build-point/current/build-point.png",
        "Terminal=false", "StartupNotify=true", "StartupWMClass=build-point",
        "Categories=Development;IDE;", "Keywords=Bots;Shared rooms;Agents;Code editor;", "",
    ])
    def script(name):
        return ('#!/bin/sh\n# Managed by Build Point\n'
                'exec "$HOME/.local/opt/build-point/current/' + name + '" "$@"\n')
    return {
        launch: (script("launch"), 0o755),
        commands / "build-point-cli": (script("resources/bin/orca-ide"), 0o755),
        commands / "build-point-update": (script("update"), 0o755),
        home / ".local/share/applications/build-point.desktop": (desktop, 0o644),
    }


def check_shortcut(path, content):
    require(not path.is_symlink() and (not path.exists() or
            (path.is_file() and path.read_text() == content)),
            "Refusing to overwrite another launcher at " + str(path))


def add_shortcut(path, content, mode):
    check_shortcut(path, content)
    if path.exists():
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False, suffix=path.suffix) as f:
        tmp = Path(f.name)
        f.write(content)
    try:
        tmp.chmod(mode)
        if path.suffix == ".desktop":
            run("desktop-file-validate", tmp, timeout=20)
        os.link(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return True


class Installation:
    def __init__(self, home, stage):
        self.stage = stage
        self.home = home
        self.state = home / ("Library/Application Support/Build Point Installer" if MAC
                             else ".local/opt/build-point")
        self.current = home / "Applications/Build Point.app" if MAC else self.state / "current"
        self.previous = self.state / ("Previous.noindex/Build Point.app" if MAC else "previous")
        self.incoming = stage / BUNDLE
        self.journal = stage / "activation.json"
        self.entries = shortcuts(home)
        require(not self.state.is_symlink() and not self.previous.parent.is_symlink(),
                "Refusing to update a linked app directory")

    def status(self):
        state = {"current": revision(self.current), "previous": revision(self.previous)}
        for name, folder in (("pairing", self.current), ("previousPairing", self.previous)):
            value = pairing(folder)
            if value:
                state[name] = value
        return state

    def ensure_idle(self):
        require(not running(self.current), "Quit Build Point on this computer first. Your work is still open.")

    def preflight(self, before, expected, rollback):
        require(self.status() == before, "Another update changed the installation")
        self.ensure_idle()
        for path, (content, _) in self.entries.items():
            check_shortcut(path, content)
        if rollback:
            require(before["current"] and before["previous"] == expected, "No previous version")
        else:
            require(revision(self.incoming) == expected, "Incorrect staged application")
            validate_metadata(self.incoming / ASSETS, expected)
            require(before["current"] != expected or before.get("pairing") != pairing(self.incoming),
                    "Release already installed with this pairing")
        verify(self.previous if rollback else self.incoming, expected)

    def activate(self, before, expected, rollback):
        self.preflight(before, expected, rollback)
        self.current.parent.mkdir(parents=True, exist_ok=True)
        self.previous.parent.mkdir(parents=True, exist_ok=True)
        require(not self.journal.exists(), "This transaction already started")
        # Keep enough state to undo activation even after a lost SSH response.
        absent = [str(p) for p in self.entries if not p.exists()]
        target = self.previous if rollback else self.incoming
        self.journal.write_text(json.dumps(dict(before=before, expected=expected,
                                                pairing=pairing(target), rollback=rollback, absent=absent)))
        self.ensure_idle()
        try:
            if rollback:
                exchange(self.current, self.previous)
            elif before["current"]:
                exchange(self.current, self.incoming)
                if before["previous"]:
                    self.previous.rename(self.stage / "retired")
                self.incoming.rename(self.previous)
            else:
                self.incoming.rename(self.current)
            for path, (content, mode) in self.entries.items():
                add_shortcut(path, content, mode)
            require(revision(self.current) == expected, "Could not activate the requested revision")
            self.refresh()
        except BaseException:
            self.undo()
            raise

    def undo(self):
        if not self.journal.exists():
            return
        record = json.loads(self.journal.read_text())
        old = record["before"]
        if (revision(self.current) == record["expected"]
                and pairing(self.current) == record["pairing"]):
            self.ensure_idle()
            if record["rollback"]:
                exchange(self.current, self.previous)
            elif not old["current"]:
                self.current.rename(self.incoming)
            else:
                if not self.incoming.exists():
                    self.previous.rename(self.incoming)
                require(revision(self.incoming) == old["current"] and
                        pairing(self.incoming) == old.get("pairing"), "Missing original release")
                exchange(self.current, self.incoming)
                if (self.stage / "retired").exists():
                    (self.stage / "retired").rename(self.previous)
        require(self.status() == old, "Unexpected rollback state, preserving the staging directory")
        for path, (content, _) in self.entries.items():
            if str(path) in record["absent"]:
                check_shortcut(path, content)
                path.unlink(missing_ok=True)
        self.journal.unlink()
        self.refresh()

    def refresh(self):
        if MAC:
            service = Path("/System/Library/Frameworks/CoreServices.framework/Frameworks/"
                           "LaunchServices.framework/Support/lsregister")
            if service.is_file() and self.current.exists():
                subprocess.run([str(service), "-f", str(self.current)], check=False, timeout=45)
        elif shutil.which("update-desktop-database"):
            subprocess.run(["update-desktop-database", str(self.home / ".local/share/applications")],
                           check=False, timeout=30)


def main():
    os.umask(0o077)
    inst = Installation(Path.home(), Path.cwd())
    action = sys.argv[1]
    if action == "status":
        print(json.dumps(inst.status()))
        return
    inst.state.mkdir(parents=True, exist_ok=True)
    fd = os.open(inst.state / "update.lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if action == "verify":
            verify(inst.current, sys.argv[2])
        elif action == "idle":
            inst.ensure_idle()
        elif action == "undo":
            inst.undo()
        elif action in ("preflight", "activate"):
            before = json.loads(sys.argv[2])
            getattr(inst, action)(before, sys.argv[3], sys.argv[4] == "rollback")
        else:
            raise ValueError("Unknown activation command")
    finally:
        os.close(fd)


if __name__ == "__main__":
    main()
