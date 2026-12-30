"""Prove upgrade, rollback, interrupted updates and launcher ownership using private fixtures."""
import errno
import json
import subprocess
from pathlib import Path
import shutil
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path]):
    import activate
    import install
    import native


def synthetic_release(folder, revision):
    assets = folder / native.ASSETS
    meta = dict(name=native.PRODUCT, appId=native.APP_ID, repository=native.REPOSITORY,
                revision=revision, source=native.SOURCE, electron=native.ELECTRON,
                roomSha256="d" * 64, version="0.2.0")
    cli = assets / "app.asar.unpacked/out/package.json"
    cli.parent.mkdir(parents=True)
    cli.write_text(json.dumps(dict(commit=native.SOURCE, version=meta["version"])))
    (assets / "build-point.json").write_text(json.dumps(meta))
    binary = folder / native.EXECUTABLE
    binary.write_text("#!/bin/sh\nexit 0\n")
    binary.chmod(0o700)
    (folder / "checksums.json").write_text(json.dumps(activate.fingerprints(folder)))


@unittest.skipUnless(sys.platform == "linux", "Linux release host")
class Activation(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name) / "home with spaces"
        self.home.mkdir()
        self.profile = self.home / ".config/Build Point/rooms.sqlite"
        self.profile.parent.mkdir(parents=True)
        self.profile.write_bytes(b"synthetic durable room")
        for method in (patch.object(activate, "probe"),
                       patch.object(activate.Installation, "refresh"),
                       patch.object(activate, "running", return_value=False)):
            method.start()
            self.addCleanup(method.stop)
        self.next_stage()

    def test_build_uses_short_private_socket_path_on_long_mount(self):
        stage = self.home / ("mount-name-" * 10) / "stage"
        stage.mkdir(parents=True)
        project = stage / "project"
        args = SimpleNamespace(source=None, archives=None)
        with patch.object(install, "run") as run:
            def check(*_command, env, timeout):
                tmp = Path(env["BUILD_POINT_TOOL_TMP"])
                self.assertLess(len(bytes(tmp / "tsx-1234567890/12345678.pipe")), 108)
                self.assertEqual(tmp.resolve(), tmp)
                self.assertEqual(tmp.stat().st_mode & 0o077, 0)
                (tmp / "build-output").touch()
            run.side_effect = check
            install.build(stage, project, args, "a" * 40)
            tmp = Path(run.call_args.kwargs["env"]["BUILD_POINT_TOOL_TMP"])
        self.assertFalse(tmp.exists())

    def next_stage(self):
        self.stage = Path(tempfile.mkdtemp(dir=self.home))
        self.app = activate.Installation(self.home, self.stage)

    def update(self, char):
        revision = char * 40
        synthetic_release(self.app.incoming, revision)
        self.app.activate(self.app.status(), revision, False)
        self.assertEqual(activate.revision(self.app.current), revision)
        self.next_stage()

    def test_external_cache_requires_an_owner_private_directory(self):
        store = self.home / "large drive"
        store.mkdir(mode=0o700)
        cache = self.home / ".cache/build-point-installer"
        cache.parent.mkdir()
        cache.symlink_to(store)
        self.assertEqual(install.private_cache(self.home), store.resolve())
        store.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "private directory"):
            install.private_cache(self.home)

    def test_cross_device_install_is_verified_before_local_swap(self):
        self.update("a")
        candidate = self.home / "external stage/app"
        synthetic_release(candidate, "b" * 40)
        # A bind mount can also fail the rename, even with a matching device ID.
        with patch.object(Path, "rename", side_effect=OSError(errno.EXDEV, "other drive")):
            install.stage_linux_bundle(candidate, self.app.incoming)
        self.assertEqual(activate.revision(self.app.current), "a" * 40)
        self.assertEqual(activate.revision(self.app.incoming), "b" * 40)
        self.assertTrue(candidate.is_dir())
        with self.assertRaisesRegex(ValueError, "Unexpected incoming"):
            install.stage_linux_bundle(candidate, self.app.incoming)
        self.app.activate(self.app.status(), "b" * 40, False)
        self.assertEqual(activate.revision(self.app.previous), "a" * 40)
        self.app.undo()
        self.assertEqual(activate.revision(self.app.current), "a" * 40)
        self.assertEqual(self.profile.read_bytes(), b"synthetic durable room")

    def test_rollback_and_undo_restore_both_slots_without_touching_the_room(self):
        self.update("a")
        self.update("b")
        before = self.app.status()
        incoming = self.app
        self.update("c")
        self.assertEqual(self.app.status(), {"current": "c" * 40, "previous": "b" * 40})
        incoming.undo()
        self.assertEqual(self.app.status(), before)
        self.app.activate(before, "a" * 40, True)
        self.assertEqual(self.app.status(), {"current": "a" * 40, "previous": "b" * 40})
        self.app.undo()
        self.assertEqual(self.app.status(), before)
        self.assertEqual(self.profile.read_bytes(), b"synthetic durable room")

    def test_pairing_same_commit_replaces_old_launcher_and_can_be_undone(self):
        self.update("a")
        single = install.pairing_id("", "")
        paired = install.pairing_id("example-mac", "example-linux")
        self.assertNotEqual(single, paired)
        for folder, value in [(self.app.current, single), (self.app.incoming, paired)]:
            if folder == self.app.incoming:
                synthetic_release(folder, "a" * 40)
            (folder / native.ASSETS / "build-point-pairing").write_text(value + "\n")
            (folder / "launch").write_text(value)
            (folder / "checksums.json").write_text(json.dumps(activate.fingerprints(folder)))
        before = self.app.status()
        self.assertFalse(install.matches(before, "a" * 40, paired))
        self.app.activate(before, "a" * 40, False)
        self.assertTrue(install.matches(self.app.status(), "a" * 40, paired))
        self.assertEqual((self.app.current / "launch").read_text(), paired)
        self.app.undo()
        self.assertEqual(self.app.status(), before)
        self.assertEqual((self.app.current / "launch").read_text(), single)

    def test_latest_runs_the_pinned_target_installer_with_its_own_native_code(self):
        # Host a disposable release locally, so no Internet access or real updater is needed.
        repo = self.home / "repo"
        files = repo / "desktop/release"
        files.mkdir(parents=True)
        (files / "native.py").write_text('PIN = "release-99"\n')
        result = self.home / "built"
        (files / "install.py").write_text(
            'import pathlib, sys\n'
            'sys.path.insert(0, str(pathlib.Path(__file__).parent))\n'
            'import native\n'
            'pathlib.Path(sys.argv[1]).write_text(native.PIN)\n'
        )
        env = {"HOME": str(self.home), "GIT_CONFIG_NOSYSTEM": "1"}
        with patch.dict("os.environ", env), patch.object(install, "ORIGIN", repo.as_uri()):
            def git(*args):
                subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True)
            git("init", "-q", "-b", "main")
            git("add", "desktop")
            git("-c", "user.name=Example", "-c", "user.email=example@example.invalid",
                "commit", "-m", "fixture")
            install.run_latest(self.home, ["--latest", str(result)])
        self.assertEqual(result.read_text(), "release-99")
        self.assertFalse(list(self.home.glob("source-*")))

    def test_failed_first_install_does_not_leave_launchers(self):
        synthetic_release(self.app.incoming, "a" * 40)
        with patch.object(activate, "run", side_effect=OSError("desktop validator stopped")):
            with self.assertRaisesRegex(OSError, "validator"):
                self.app.activate(self.app.status(), "a" * 40, False)
        self.assertIsNone(self.app.status()["current"])
        self.assertTrue(all(not path.exists() for path in self.app.entries))
        self.assertTrue(self.app.incoming.is_dir())

    def test_refuses_damaged_app_competing_update_and_open_desktop(self):
        before = self.app.status()
        self.update("a")
        synthetic_release(self.app.incoming, "b" * 40)
        with self.assertRaisesRegex(ValueError, "Another update"):
            self.app.activate(before, "b" * 40, False)
        with patch.object(activate, "running", return_value=True):
            with self.assertRaisesRegex(ValueError, "still open"):
                self.app.activate(self.app.status(), "b" * 40, False)
        (self.app.incoming / native.EXECUTABLE).write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            self.app.activate(self.app.status(), "b" * 40, False)
        self.assertEqual(self.app.status()["current"], "a" * 40)

    def test_protects_symlink_and_unrelated_command(self):
        other = self.home / "other"
        other.write_text("my launcher")
        entry = next(iter(self.app.entries))
        entry.parent.mkdir(parents=True)
        entry.symlink_to(other)
        synthetic_release(self.app.incoming, "a" * 40)
        for attempt in range(2):
            with self.assertRaisesRegex(ValueError, "another launcher"):
                self.app.activate(self.app.status(), "a" * 40, False)
            self.assertEqual(entry.read_text(), "my launcher")
            if attempt == 0:
                entry.unlink()
                shutil.copyfile(other, entry)
        self.assertEqual(other.read_text(), "my launcher")
        self.assertIsNone(self.app.status()["current"])

    def test_recover_both_hosts_if_second_connection_interrupted_after_switch(self):
        class Host:
            def __init__(host, label):
                home = self.home / label
                host.stage = home / "stage"
                host.stage.mkdir(parents=True)
                host.app = activate.Installation(home, host.stage)
                host.label = label
                synthetic_release(host.app.current, "a" * 40)
                synthetic_release(host.app.incoming, "b" * 40)

            def status(host):
                return host.app.status()

            def invoke(host, command, *args):
                if command == "undo":
                    return host.app.undo()
                before, revision, _ = args
                getattr(host.app, command)(json.loads(before), revision, False)
                if command == "activate" and host.label == "remote":
                    raise ConnectionError("lost response")

        hosts = [Host("local"), Host("remote")]
        states = {h: h.status() for h in hosts}
        with self.assertRaisesRegex(ConnectionError, "lost response"):
            install.switch(hosts, states, "b" * 40)
        for host in hosts:
            self.assertEqual(host.status(), states[host])
            self.assertFalse((host.stage / "preserve").exists())
