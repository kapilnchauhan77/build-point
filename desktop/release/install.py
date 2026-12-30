#!/usr/bin/env python3
"""Build from a committed revision and switch one or two user-local installations."""
from __future__ import annotations

import argparse
import errno
import fcntl
import hashlib
import json
import os
import platform
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# The installed updater uses Python isolated mode. Import only its sibling release modules.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from activate import fingerprints
from native import (ALIAS, BUNDLE, REPOSITORY, REVISION, SOURCES, assemble, digest, require, run)

HERE = Path(__file__).resolve().parent
ORIGIN = "https://github.com/" + REPOSITORY + ".git"
SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
               "-o", "ForwardAgent=no", "-o", "ForwardX11=no", "-o", "UpdateHostKeys=no",
               "-o", "ClearAllForwardings=yes", "-o", "ConnectTimeout=30",
               "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3"]
MODULES = ("native.py", "activate.py", "install.py")
BUILDER = "/usr/bin/python3"


def output(*cmd, **kwargs):
    return run(*cmd, stdout=subprocess.PIPE, text=True, **kwargs).stdout.strip()


def remote_tip():
    tip = output("git", "ls-remote", "--exit-code", ORIGIN, "refs/heads/main", timeout=90).split()[0]
    require(REVISION.fullmatch(tip), "Invalid GitHub branch tip")
    return tip


class Host:
    def __init__(self, stage, alias=None):
        self.alias = alias
        self.label = "Mac" if alias else "Linux"
        self.stage = stage
        require(re.fullmatch(r"release-[a-f0-9]{24}", stage.name), "Invalid temporary directory")
        self.remote = "Library/Caches/BuildPoint/" + stage.name

    def ssh(self, command, **kwargs):
        return run("ssh", "-T", *SSH_OPTIONS, self.alias, command, **kwargs)

    def send(self, files):
        run("scp", "-q", *SSH_OPTIONS, *files, self.alias + ":" + self.remote + "/", timeout=5400)

    def prepare(self):
        if self.alias:
            self.ssh("umask 077 && mkdir -p Library/Caches/BuildPoint && mkdir " + self.remote)
            self.send([HERE / name for name in MODULES])
        else:
            for name in MODULES:
                shutil.copyfile(HERE / name, self.stage / name)

    def invoke(self, *args, capture=False, timeout=900, module="activate.py"):
        cmd = [BUILDER, "-I", "-B", module, *args]
        options = dict(timeout=timeout, text=True, stdout=subprocess.PIPE if capture else None)
        if self.alias:
            result = self.ssh("cd " + self.remote + " && " + shlex.join(cmd), **options)
        else:
            result = run(*cmd, cwd=self.stage, **options)
        return result.stdout

    def status(self):
        return json.loads(self.invoke("status", capture=True))

    def cleanup(self):
        if self.alias:
            # The only remote directory removed is this operation's randomly named stage.
            self.ssh(shlex.join([BUILDER, "-I", "-c",
                                 "import shutil, sys; shutil.rmtree(sys.argv[1])", self.remote]),
                     timeout=480)


def project_source(stage, revision, latest):
    project = stage / "project"
    if latest:
        run("git", "-c", "pack.threads=2", "clone", "--depth=1", "--no-tags",
            "--single-branch", "--branch", "main", ORIGIN, project, timeout=240)
        require(output("git", "-C", project, "rev-parse", "HEAD") == revision,
                "The public branch changed during the update. Run the command again.")
    else:
        root = HERE.parents[1]
        require(output("git", "-C", root, "rev-parse", "--show-toplevel") == str(root),
                "Install from a Build Point checkout")
        require(not output("git", "-C", root, "status", "--porcelain", "--untracked-files=normal"),
                "Commit or move pending checkout changes before building a release")
        project.mkdir()
        run("git", "-C", root, "archive", "--format=tar", "-o", stage / "sources.tar", revision)
        run("tar", "-xf", stage / "sources.tar", "-C", project)
    return project


def build(stage, project, args, revision):
    env = os.environ.copy()
    # Keep pnpm's registry metadata between fresh source trees. It still
    # enforces the pinned lockfiles, release-age rules and integrity hashes.
    registry = stage.parent / "dependencies"
    require(not registry.is_symlink(), "Unexpected registry cache link")
    registry.mkdir(mode=0o700, exist_ok=True)
    env["BUILD_POINT_REGISTRY_CACHE"] = str(registry)
    # Reuse a local compiler frontend where Clang is installed privately.
    tools = HERE.parents[1] / ".tools/blood-0.0.25-linux-x86_64"
    for variable, name in [("BLOOD_CC", "clang"), ("BLOOD_WASM_LD", "wasm-ld")]:
        if variable not in env and not shutil.which(name) and (tools / name).is_file():
            env[variable] = str(tools / name)
    if args.source:
        env["BUILD_POINT_SOURCE"] = str(args.source.resolve(strict=True))
    if args.archives:
        for key, name in [("BUILD_POINT_PNPM_ARCHIVE", "pnpm-linux-x64.tgz"),
                          ("BLOOD_ARCHIVE", "blood-0.0.25-linux-x86_64.tar.gz")]:
            if (args.archives / name).exists():
                env[key] = str((args.archives / name).resolve(strict=True))
    cpus = ",".join(map(str, sorted(os.sched_getaffinity(0))[:2]))
    # tsx binds a socket under TMPDIR. A long cache mount can exceed Linux's 108-byte
    # sun_path limit. A real short directory also works for tools that canonicalize paths.
    with tempfile.TemporaryDirectory(prefix="bp-build-", dir="/tmp") as short:
        env["BUILD_POINT_TOOL_TMP"] = short
        run("taskset", "-c", cpus, "bash", project / "desktop/release/build.sh", stage, revision,
            env=env, timeout=9000)
    return {name: env[name] for name in ("BLOOD_CC", "BLOOD_WASM_LD") if name in env}


def configure_linux(stage, project, args, compiler):
    app = stage / BUNDLE
    updater = app / "installer"
    updater.mkdir()
    for name in MODULES:
        shutil.copyfile(project / "desktop/release" / name, updater / name)
    launch = ["#!/bin/sh", "set -eu", "export ORCA_DISABLE_BUN_AOT_RUNTIME=1"]
    update = ["#!/bin/sh", "set -eu"]
    config = ["--latest"]
    if args.mac:
        config += ["--mac", args.mac, "--linux-peer", args.linux_peer]
        launch.append("export BUILD_POINT_SSH_HOST=" + shlex.quote(args.mac))
    for key, value in compiler.items():
        update.append("export " + key + "=" + shlex.quote(value))
    launch.append('exec "$HOME/.local/opt/build-point/current/build-point" "$@"')
    update.append('exec /usr/bin/python3 -I -B "$HOME/.local/opt/build-point/current/installer/install.py" '
                  + shlex.join(config) + ' "$@"')
    for name, text in [("launch", launch), ("update", update)]:
        path = app / name
        path.write_text("\n".join(text) + "\n")
        path.chmod(0o700)
    (app / "checksums.json").write_text(json.dumps(fingerprints(app), sort_keys=True))


def pairing_id(mac, linux_peer):
    # Alias changes are real upgrades even if both executables come from the same commit.
    return hashlib.sha256(json.dumps([mac, linux_peer]).encode("ascii")).hexdigest()


def stage_apps(stage, project, hosts, args, revision, pairing):
    compilers = build(stage, project, args, revision)
    payload = stage / "build-point.tar.gz"
    payload_hash = digest(payload)
    for host in hosts:
        platform_key = "darwin" if host.alias else "linux"
        print("Assembling", host.label, flush=True)
        files = [payload]
        if args.archives:
            for _, name, expected in SOURCES[platform_key]:
                cached = args.archives / name
                if cached.is_file():
                    require(not cached.is_symlink() and digest(cached) == expected,
                            "Archive checksum mismatch for " + name)
                    if host.alias:
                        files.append(cached)
                    else:
                        shutil.copyfile(cached, stage / name)
        if host.alias:
            host.send(files)
            host.invoke(revision, payload_hash, args.linux_peer, pairing, module="native.py", timeout=12000)
        else:
            assemble(stage, revision, payload_hash, args.mac, pairing)
            configure_linux(stage, project, args, compilers)
            stage_linux_bundle(stage / BUNDLE, host.stage / BUNDLE)


def matches(status, revision, pairing):
    return status["current"] == revision and status.get("pairing") == pairing


def switch(hosts, states, revision, *, pairing=None, rollback=False):
    changed = [h for h in hosts if not matches(states[h], revision, pairing)]
    def command(host, action):
        host.invoke(action, json.dumps(states[host]), revision, "rollback" if rollback else "upgrade")
    for host in changed:
        command(host, "preflight")
    attempted = []
    try:
        for host in changed:
            attempted.append(host)
            command(host, "activate")
        for host in hosts:
            require(matches(host.status(), revision, pairing), host.label + " did not switch releases")
            host.invoke("verify", revision)
    except BaseException:
        for host in reversed(attempted):
            try:
                host.invoke("undo")
            except Exception as error:
                print(f"Could not confirm restoration on {host.label}: {error}", file=sys.stderr)
                # An interrupted activation can still need its older copy and journal.
                (host.stage / "preserve").touch()
        raise


def deploy(stage, hosts, args):
    states = {h: h.status() for h in hosts}
    pairing = pairing_id(args.mac, args.linux_peer)
    for host, status in states.items():
        print(host.label, status["current"] or "not installed",
              "· previous", status["previous"] or "none", flush=True)
    if args.verify:
        for host, status in states.items():
            require(status["current"], "Missing installation on " + host.label)
            host.invoke("verify", status["current"])
        require(len({(s["current"], s.get("pairing")) for s in states.values()}) == 1,
                "Installed versions or pairings differ")
        print("Build Point installations match and passed verification.")
        return
    if args.rollback:
        releases = {(s["previous"], s.get("previousPairing")) for s in states.values()}
        require(len(releases) == 1 and all(s["previous"] for s in states.values()),
                "No shared previous release to restore")
        revision, pairing = releases.pop()
    else:
        revision = remote_tip() if args.check else output("git", "-C", HERE, "rev-parse", "HEAD")
        require(REVISION.fullmatch(revision), "Invalid target revision")
        print("Target", revision, flush=True)
        if args.check:
            print("Up to date." if all(matches(s, revision, pairing) for s in states.values())
                  else "An update is available. Quit Build Point before installing.")
            return
    if any(not matches(s, revision, pairing) for s in states.values()):
        for host in hosts:
            host.invoke("idle")
        if not args.rollback:
            source = project_source(stage, revision, False)
            stage_apps(stage, source, hosts, args, revision, pairing)
    switch(hosts, states, revision, pairing=pairing, rollback=args.rollback)
    print("Build Point is ready on", " and ".join(h.label for h in hosts), "at", revision)


def run_latest(cache, argv):
    # Use this release's builder, native pins and activation checks together, even after a pin change.
    with tempfile.TemporaryDirectory(prefix="source-", dir=cache) as directory:
        source = project_source(Path(directory), remote_tip(), True)
        installer = source / "desktop/release/install.py"
        require(installer.is_file() and not installer.is_symlink(), "Missing update installer")
        run(BUILDER, "-I", "-B", installer, *(arg for arg in argv if arg != "--latest"),
            timeout=21600)


def private_cache(home):
    # Sources and dependencies may live on a larger disk. Resolve the cache once
    # before running a build and never follow a writable third-party redirect.
    path = home / ".cache/build-point-installer"
    if path.is_symlink():
        require(path.lstat().st_uid == os.getuid(), "Unexpected installer cache link owner")
        path = path.resolve(strict=True)
        require(path.is_dir() and path.stat().st_uid == os.getuid()
                and not path.stat().st_mode & 0o077, "Use a private directory for the linked cache")
        for directory in path.parents:
            info = directory.stat()
            require(info.st_uid in {0, os.getuid()} and
                    (not info.st_mode & 0o022 or (info.st_mode & 0o1000 and info.st_uid == 0)),
                    "Unsafe installer cache parent")
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(path.stat().st_uid == os.getuid() and not path.stat().st_mode & 0o022,
            "Unexpected installer cache permissions")
    return path


def stage_linux_bundle(source, destination):
    # Exchange and undo must stay on the installation filesystem. Never copy
    # over a running app, merge directories, or follow a packaged symlink.
    if source == destination:
        return
    require(not destination.exists() and not destination.is_symlink(), "Unexpected incoming app")
    try:
        source.rename(destination)
    except OSError as error:
        if error.errno != errno.EXDEV:
            raise
        shutil.copytree(source, destination, symlinks=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--mac", default="", help="Trusted SSH alias of the Apple Silicon Mac")
    parser.add_argument("--linux-peer", default="", help="Trusted SSH alias of this Linux PC on the Mac")
    parser.add_argument("--source", type=Path, help="Optional local Git checkout containing the pinned desktop")
    parser.add_argument("--archives", type=Path, help="Optional folder of downloaded, checksum-pinned inputs")
    parser.add_argument("--latest", action="store_true", help="Build the current public main commit in a fresh checkout")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--check", action="store_true", help="Compare installed versions with GitHub")
    action.add_argument("--verify", action="store_true", help="Verify installed files, signature and native terminals")
    action.add_argument("--rollback", action="store_true", help="Swap back to the last shared release")
    args = parser.parse_args()
    if args.mac or args.linux_peer:
        if not (ALIAS.fullmatch(args.mac) and ALIAS.fullmatch(args.linux_peer)):
            parser.error("Provide both --mac and --linux-peer using valid SSH aliases")
    require(sys.platform == "linux" and platform.machine() == "x86_64", "Run the installer on x86-64 Linux")
    os.umask(0o077)
    os.environ["ORCA_BACKGROUND_LAUNCH"] = "1"
    cache = private_cache(Path.home())
    if args.latest and not (args.check or args.rollback or args.verify):
        run_latest(cache, sys.argv[1:])
        return
    fd = os.open(cache / "install.lock", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    # Keep both the swap journal and the old release on the app volume, even
    # when the larger dependency cache is on another drive.
    activation = Path.home() / ".local/opt/build-point"
    require(not activation.is_symlink(), "Unexpected installation link")
    activation.mkdir(mode=0o700, parents=True, exist_ok=True)
    stage = activation / ("release-" + secrets.token_hex(12))
    stage.mkdir(mode=0o700)
    hosts = [Host(stage)]
    if args.mac:
        hosts.append(Host(stage, args.mac))
    ready = []
    try:
        for host in hosts:
            host.prepare()
            ready.append(host)
        with tempfile.TemporaryDirectory(prefix="build-", dir=cache) as directory:
            deploy(Path(directory), hosts, args)
    finally:
        if (stage / "preserve").exists():
            print("Keep the staging directories for recovery:", stage, hosts[-1].remote, file=sys.stderr)
        else:
            for host in ready:
                try:
                    host.cleanup()
                except Exception as error:
                    print(f"Cleanup pending at {host.remote}: {error}", file=sys.stderr)
            shutil.rmtree(stage)
        os.close(fd)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit("Build Point installation stopped: " + str(error))
