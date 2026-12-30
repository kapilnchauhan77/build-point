"""Offline checks for the release archive and the native app's identity."""
import hashlib
import io
import json
import plistlib
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path]):
    import native


class NativeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_mac_companions_have_local_identity_and_executables(self):
        target, stock, payload = [self.root / name for name in ("app", "stock", "payload")]
        payload.mkdir()
        (payload / "mac-icon.icns").write_bytes(b"local icon")
        for name, old, _, suffix in native.MAC_COMPANIONS:
            contents = stock / ("Orca " + name + ".app") / "Contents"
            (contents / "MacOS").mkdir(parents=True)
            (contents / "Info.plist").write_bytes(plistlib.dumps(dict(
                CFBundleIdentifier="com.stablyai.orca" + suffix, CFBundleExecutable=old,
                NSCameraUsageDescription="Use camera with Orca")))
            (contents / "MacOS" / old).write_text("from donor")

        def compile_or_sign(*args, **kwargs):
            if args[:2] == ("/usr/bin/xcrun", "swift"):
                self.assertIn("--disable-automatic-resolution", args)
                self.assertNotIn("SSH_AUTH_SOCK", kwargs["env"])
                exe = payload / "swift-build/artifacts/release/orca-computer-use-macos"
                exe.parent.mkdir(parents=True)
                exe.write_text("from local build")
                exe.chmod(0o700)

        with patch.object(native, "run", side_effect=compile_or_sign) as run:
            native.build_mac_helpers(target, stock, payload, "0.7.0")
        requirements = [cmd.args[-2] for cmd in run.call_args_list if "-R" in cmd.args]
        self.assertIn(f'=identifier "{native.APP_ID}"', requirements)
        notice = plistlib.loads((payload / "swift-build/notification.plist").read_bytes())
        self.assertEqual(notice["CFBundleIdentifier"], native.APP_ID)
        for name, _, exe, suffix in native.MAC_COMPANIONS:
            contents = target / native.ASSETS / ("Build Point " + name + ".app") / "Contents"
            info = plistlib.loads((contents / "Info.plist").read_bytes())
            self.assertEqual(info["CFBundleIdentifier"], native.APP_ID + suffix)
            self.assertIn(f'=identifier "{native.APP_ID + suffix}"', requirements)
            self.assertEqual(info["CFBundleExecutable"], exe)
            self.assertEqual(info["NSCameraUsageDescription"], "Use camera with Build Point")
            self.assertEqual((contents / "Resources" / info["CFBundleIconFile"]).read_bytes(), b"local icon")
            self.assertEqual((contents / "MacOS" / exe).read_text(),
                             "from local build" if suffix == ".computer-use" else "from donor")

    def test_workspace_assets_fail_closed_if_browser_unavailable_or_wrong_version(self):
        (self.root / "bin").mkdir()
        for mac, expected in [(True, "agent-browser-darwin-arm64"), (False, "agent-browser-linux-x64")]:
            with patch.object(native, "MAC", mac):
                self.assertEqual(native.browser_driver_name(), expected)
                for helper in ["bin/orca-terminal-host", "bin/orca-worktree-cow-clone",
                               "bin/journal-file-lock", "bin/orca-sidecar"]:
                    (self.root / helper).touch(mode=0o700)
                path = self.root / expected
                with self.assertRaisesRegex(ValueError, expected):
                    native.verify_workspace_assets(self.root)
                path.write_text("#!/bin/sh\necho 'agent-browser 0.1.0'\n")
                with self.assertRaisesRegex(ValueError, expected):
                    native.verify_workspace_assets(self.root)
                path.chmod(0o700)
                with self.assertRaisesRegex(ValueError, "driver version"):
                    native.verify_workspace_assets(self.root)
                path.write_text("#!/bin/sh\necho 'agent-browser 0.45.0'\n")
                with self.assertRaisesRegex(ValueError, "bundled-plugins.json"):
                    native.verify_workspace_assets(self.root)

    def test_skills_select_local_catalog_and_keep_the_donor_browser(self):
        stock, payload, assets = [self.root / name for name in ("stock", "payload", "assets")]
        (stock / "skills/agent-browser").mkdir(parents=True)
        (stock / "skills/agent-browser/SKILL.md").write_text("browser")
        (stock / "skills/current-manifest.json").write_text("old")
        (stock / "skills/released-digests.json").write_text("old")
        (payload / "skills").mkdir(parents=True)
        assets.mkdir()
        skills = {"build-point-skill-" + str(i): [f"{i:064x}"] for i in range(11)}
        manifest = [{"name": name, "files": [{"textNormalizedSha256": values[0]}]}
                    for name, values in skills.items()]
        catalog = payload / "skills/current-manifest.json"
        ledger = payload / "skills/released-digests.json"
        catalog.write_text(json.dumps({"schemaVersion": 3, "skills": manifest}))
        ledger.write_text(json.dumps({"schemaVersion": 1, "skills": {}}))
        with self.assertRaisesRegex(ValueError, "metadata mismatch"):
            native.install_skill_catalog(stock, payload, assets)
        self.assertFalse((assets / "skills").exists())
        ledger.write_text(json.dumps({"schemaVersion": 1, "skills": skills}))
        native.install_skill_catalog(stock, payload, assets)
        self.assertEqual((assets / "skills/agent-browser/SKILL.md").read_text(), "browser")
        for source in [catalog, ledger]:
            self.assertEqual(native.digest(source), native.digest(assets / "skills" / source.name))
        self.assertEqual((stock / "skills/current-manifest.json").read_text(), "old")

    def remote_fixture(self):
        stock, payload, assets = [self.root / name for name in ("stock", "payload", "assets")]
        stage = stock / "orcad-template"
        bundle = payload / "build-point-server"
        code = {}
        base = {}
        meta = dict(source=native.SOURCE, version="0.7.0")
        for name in ["orcad-server.js", "daemon-entry.js", "orcad.js", "out/package.json"]:
            old = stage / name
            old.parent.mkdir(parents=True, exist_ok=True)
            old.write_text("donor")
            old.chmod(0o700)
            base[name] = native.digest(old)
            new = bundle / "code" / name
            new.parent.mkdir(parents=True, exist_ok=True)
            new.write_text(json.dumps(dict(commit=native.SOURCE, version=meta["version"]))
                           if name == "out/package.json" else "local")
            code[name] = native.digest(new)
        base["out/mobile-web/retired.js"] = "0" * 64
        manifest = dict(schemaVersion=5, commonSha256=base, targets={"darwin-arm64": {"kept": True}},
                        packagedCommonPaths={"out/mobile-web/retired.js": "app.asar.unpacked/out/mobile-web/retired.js"})
        (stage / "orcad-template.json").write_text(json.dumps(manifest))
        mobile = assets / "app.asar.unpacked/out/mobile-web/index.html"
        mobile.parent.mkdir(parents=True)
        mobile.write_text("Mobile")
        (bundle / "manifest.json").write_text(json.dumps(
            dict(hashes=code, mobile={"out/mobile-web/index.html": native.digest(mobile)})))
        node = stock / "node-runtime/bin/node"
        node.parent.mkdir(parents=True)
        node.write_text("node")
        node.chmod(0o700)
        runtime = stage / "targets/linux-x64-glibc/.runtime-node"
        runtime.parent.mkdir(parents=True)
        runtime.write_text(native.digest(node) + "\n")
        return stock, payload, assets, meta

    @patch.object(native, "MAC", False)
    def test_remote_template_uses_our_code_and_mobile_assets_with_verified_runtime(self):
        fixture = self.remote_fixture()
        native.install_remote_template(*fixture)
        stock, _, assets, _ = fixture
        server = assets / "orcad-template/orcad-server.js"
        self.assertEqual(server.read_text(), "local")
        self.assertEqual((stock / "orcad-template/orcad-server.js").read_text(), "donor")
        self.assertEqual(server.stat().st_mode & 0o777, 0o700)
        manifest = json.loads((server.parent / "orcad-template.json").read_text())
        self.assertEqual(manifest["targets"], {"darwin-arm64": {"kept": True}})
        self.assertNotIn("out/mobile-web/retired.js", manifest["commonSha256"])
        self.assertEqual(manifest["commonSha256"]["orcad-server.js"], native.digest(server))
        self.assertEqual(manifest["packagedCommonPaths"],
                         {"out/mobile-web/index.html": "app.asar.unpacked/out/mobile-web/index.html"})
        self.assertEqual((assets / "node-runtime/bin/node").read_text(), "node")

    def test_remote_template_rejects_corrupt_build(self):
        fixture = self.remote_fixture()
        (fixture[1] / "build-point-server/code/orcad-server.js").write_text("damaged")
        with self.assertRaisesRegex(ValueError, "Unexpected server code"):
            native.install_remote_template(*fixture)

    @patch.object(native, "MAC", False)
    def test_remote_template_refuses_an_unmatched_node_runtime(self):
        fixture = self.remote_fixture()
        (fixture[0] / "node-runtime/bin/node").write_text("wrong version")
        with self.assertRaisesRegex(ValueError, "Unexpected Linux server runtime"):
            native.install_remote_template(*fixture)

    @patch.object(native, "run")
    @patch("sys.stdout", new=io.StringIO())
    def test_fetch_verifies_download_and_rechecks_cached_bytes(self, run):
        # The differing byte is beyond the first digest block.
        data = b"a" * (1024 * 1024) + b"b"
        wrong = data[:-1] + b"c"
        expected = hashlib.sha256(data).hexdigest()
        args = (self.root, "https://example.invalid", "runtime.zip", expected)
        target = self.root / "runtime.zip"

        def download(*command, **kwargs):
            Path(command[command.index("-o") + 1]).write_bytes(content)

        run.side_effect = download
        content = wrong
        with self.assertRaisesRegex(ValueError, "digest"):
            native.fetch(*args)
        self.assertEqual(list(self.root.iterdir()), [])
        content = data
        self.assertEqual(native.fetch(*args), target)
        self.assertEqual(target.read_bytes(), data)
        run.reset_mock()
        self.assertEqual(native.fetch(*args), target)
        target.write_bytes(wrong)
        with self.assertRaises(ValueError):
            native.fetch(*args)
        target.unlink()
        linked = self.root / "linked.zip"
        linked.write_bytes(data)
        target.symlink_to(linked)
        with self.assertRaises(ValueError):
            native.fetch(*args)
        run.assert_not_called()

    def archive(self, *members):
        archive = self.root / "payload.tar.gz"
        with tarfile.open(archive, "w:gz") as package:
            for name, kind, mode in members:
                entry = tarfile.TarInfo(name)
                entry.type = kind
                entry.mode = mode
                if entry.issym() or entry.islnk():
                    entry.linkname = "../outside"
                data = b"payload" if entry.isreg() else b""
                entry.size = len(data)
                package.addfile(entry, io.BytesIO(data))
        return archive, hashlib.sha256(archive.read_bytes()).hexdigest()

    @patch.object(native, "run")
    def test_destination_cache_is_verified_and_copied_privately(self, run):
        content = b"pinned native package"
        digest = hashlib.sha256(content).hexdigest()
        for mac, parent in [(True, "Library/Caches/BuildPoint"),
                            (False, ".cache/build-point-installer")]:
            with self.subTest(mac=mac), patch.object(native, "MAC", mac), \
                    patch.object(Path, "home", return_value=self.root):
                directory = self.root / parent
                cached = directory / "archives/runtime.zip"
                cached.parent.mkdir(parents=True)
                stage = directory / "private"
                stage.mkdir()
                args = (stage, "https://example.invalid", cached.name, digest)
                cached.write_bytes(b"corrupt")
                with self.assertRaisesRegex(ValueError, "cached input"):
                    native.fetch(*args)
                cached.write_bytes(content)
                target = native.fetch(*args)
                self.assertEqual(target.read_bytes(), content)
                target.write_bytes(b"new")
                self.assertEqual(cached.read_bytes(), content)
        run.assert_not_called()

    def test_cli_checks_the_actual_bundled_identity(self):
        for mac, name in [(True, "build-point-cli"), (False, "orca-ide")]:
            with self.subTest(mac=mac), patch.object(native, "MAC", mac):
                binary = self.root / native.ASSETS / "bin" / name
                binary.parent.mkdir(parents=True, exist_ok=True)
                binary.write_text('#!/bin/sh\ncase "$1" in\n--version) echo 2.3.4;;\n'
                                  '--help) echo "Build Point CLI build-point-cli";;\nesac\n')
                binary.chmod(0o700)
                native.probe_cli(self.root, "2.3.4")
                with self.assertRaisesRegex(ValueError, "version"):
                    native.probe_cli(self.root, "2.3.5")
                binary.write_text('#!/bin/sh\necho 2.3.4\n')
                with self.assertRaisesRegex(ValueError, "commands"):
                    native.probe_cli(self.root, "2.3.4")
                binary.write_text('#!/bin/sh\nexit 1\n')
                with self.assertRaises(subprocess.CalledProcessError):
                    native.probe_cli(self.root, "2.3.4")

    @patch.object(native, "MAC", True)
    @patch.object(native, "run")
    def test_mac_donor_uses_inline_identity_and_stops_at_invalid_signature(self, run):
        def verify(*args, **kwargs):
            if args[0] != "/usr/bin/codesign":
                return
            self.assertIn("--verify", args)
            self.assertIn("--strict", args)
            expression = args[args.index("-R") + 1]
            self.assertEqual(expression,
                             '=anchor apple generic and identifier "com.stablyai.orca" and '
                             'certificate leaf[subject.OU] = "6CX3WHS9HZ"')
            self.assertEqual(args[-1], self.root / "Orca.app")
            raise subprocess.CalledProcessError(1, args)

        run.side_effect = verify
        with self.assertRaises(subprocess.CalledProcessError):
            native.runtime(self.root, self.root / "Build Point.app", "electron.zip", "donor.zip")
        self.assertEqual(run.call_count, 2)

    @patch.object(native, "run")
    def test_mac_frameworks_are_signed_inside_out_and_new_components_fail_closed(self, run):
        frameworks = self.root.resolve() / "Build Point.app/Contents/Frameworks"
        for name in ["Electron Framework", "Mantle", "ReactiveObjC", "Squirrel"]:
            (frameworks / (name + ".framework/Versions/A")).mkdir(parents=True)
        for relative in ["Libraries/libffmpeg.dylib", "Libraries/libvk_swiftshader.dylib",
                         "Helpers/app_shim_loader", "Helpers/chrome_crashpad_handler",
                         "Resources/ShipIt"]:
            name = "Squirrel" if "ShipIt" in relative else "Electron Framework"
            leaf = frameworks / (name + ".framework/Versions/A") / relative
            leaf.parent.mkdir(exist_ok=True)
            leaf.touch()
        native.sign_mac_frameworks(frameworks)
        signed = [call.args[-1] for call in run.call_args_list]
        self.assertEqual(len(signed), 9)
        for item in signed[:5]:
            parent = next(p for p in item.parents if p.suffix == ".framework")
            self.assertGreater(signed.index(parent), signed.index(item))
        (frameworks / "New.framework").mkdir()
        with self.assertRaisesRegex(ValueError, "framework list"):
            native.sign_mac_frameworks(frameworks)

    def test_unpack_checks_digest_and_rejects_linked_archive_before_writing(self):
        archive, expected = self.archive(("app.asar", tarfile.REGTYPE, 0o644))
        target = self.root / "assets"
        with self.assertRaisesRegex(ValueError, "digest"):
            native.unpack(archive, target, "0" * 64)
        self.assertFalse(target.exists())
        linked = self.root / "linked.tar.gz"
        linked.symlink_to(archive)
        with self.assertRaises(ValueError):
            native.unpack(linked, target, expected)
        self.assertFalse(target.exists())

    def test_unpack_restricts_file_permissions_and_preserves_executability(self):
        archive, expected = self.archive(
            ("./bin", tarfile.DIRTYPE, 0o777),
            ("./bin/cli", tarfile.REGTYPE, 0o6755),
            ("./app.asar", tarfile.REGTYPE, 0o666),
        )
        target = self.root / "assets"
        native.unpack(archive, target, expected)
        for name, mode in [("bin/cli", 0o700), ("app.asar", 0o600)]:
            self.assertEqual((target / name).read_bytes(), b"payload")
            self.assertEqual(stat.S_IMODE((target / name).stat().st_mode), mode)

    def test_unpack_rejects_traversal_links_and_special_files(self):
        outside = self.root / "outside"
        members = [
            (str(outside), tarfile.REGTYPE),
            ("../outside", tarfile.REGTYPE),
            ("nested/../../outside", tarfile.DIRTYPE),
            ("link", tarfile.SYMTYPE),
            ("link", tarfile.LNKTYPE),
            ("pipe", tarfile.FIFOTYPE),
            ("device", tarfile.CHRTYPE),
            ("device", tarfile.BLKTYPE),
        ]
        for index, (name, kind) in enumerate(members):
            with self.subTest(name=name, kind=kind):
                archive, expected = self.archive((name, kind, 0o700))
                target = self.root / str(index)
                with self.assertRaisesRegex(ValueError, "Unsafe payload member"):
                    native.unpack(archive, target, expected)
                self.assertFalse(outside.exists())
                if target.exists():
                    self.assertEqual(list(target.iterdir()), [])

    def test_unpack_cannot_overwrite_an_earlier_member(self):
        archive, expected = self.archive(
            ("app.asar", tarfile.REGTYPE, 0o600),
            ("./app.asar", tarfile.REGTYPE, 0o700),
        )
        with self.assertRaises((FileExistsError, ValueError)):
            native.unpack(archive, self.root / "assets", expected)

    def test_metadata_requires_the_requested_app_and_matching_cli(self):
        revision = "1" * 40
        app = dict(name=native.PRODUCT, appId=native.APP_ID, repository=native.REPOSITORY,
                   revision=revision, source=native.SOURCE, electron=native.ELECTRON,
                   version="2.3.4", roomSha256="a" * 64)
        cli = dict(commit=native.SOURCE, version=app["version"])
        manifest = self.root / "build-point.json"
        package = self.root / "app.asar.unpacked/out/package.json"
        package.parent.mkdir(parents=True)
        manifest.write_text(json.dumps(app))
        package.write_text(json.dumps(cli))
        self.assertEqual(native.validate_metadata(self.root, revision), app)
        for key, value in [
            ("name", "Another app"), ("appId", "example.other"),
            ("repository", "example/other"), ("revision", "2" * 40),
            ("source", "3" * 40), ("electron", "0.0.0"),
            ("roomSha256", "a" * 63), ("roomSha256", "z" * 64),
        ]:
            with self.subTest(app_field=key, value=value):
                manifest.write_text(json.dumps({**app, key: value}))
                with self.assertRaises(ValueError):
                    native.validate_metadata(self.root, revision)
        manifest.write_text(json.dumps(app))
        for key, value in [("commit", "4" * 40), ("version", "2.3.5")]:
            with self.subTest(cli_field=key):
                package.write_text(json.dumps({**cli, key: value}))
                with self.assertRaisesRegex(ValueError, "Mismatched CLI"):
                    native.validate_metadata(self.root, revision)
        # Agreement between the files cannot make an invalid release version valid.
        for path, data in [(manifest, app), (package, cli)]:
            path.write_text(json.dumps({**data, "version": "2.3.4-dev"}))
        with self.assertRaisesRegex(ValueError, "Bad version"):
            native.validate_metadata(self.root, revision)
