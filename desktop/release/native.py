"""Assemble a private, native Build Point app from authenticated build inputs."""
from __future__ import annotations

import hashlib
import json
import os
import platform
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

PRODUCT = "Build Point"
APP_ID = "io.github.kapilnchauhan77.buildpoint"
REPOSITORY = "kapilnchauhan77/build-point"
SOURCE = "aebefc7b95df37c9c22fa4e3618775224de6b0dc"
ELECTRON = "45.8.2"
COMPANION = "1.4.327"
ELECTRON_URL = f"https://github.com/electron/electron/releases/download/v{ELECTRON}"
COMPANION_URL = f"https://github.com/stablyai/orca/releases/download/v{COMPANION}"
MAC = sys.platform == "darwin"
BUNDLE = "Build Point.app" if MAC else "build-point"
ASSETS = Path("Contents/Resources" if MAC else "resources")
EXECUTABLE = Path("Contents/MacOS/Build Point" if MAC else "build-point")
ALIAS = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
REVISION = re.compile(r"[a-f0-9]{40}")
# Native helpers come from the upstream release. Never trust an installed app's writable tree.
SOURCES = {
    "linux": (
        (ELECTRON_URL, f"electron-v{ELECTRON}-linux-x64.zip",
         "fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3"),
        (COMPANION_URL, "orca-linux.AppImage",
         "c5b5323b294d79e96aa4caf37d8a66051a874134f21b9900cbb950f993b02128"),
    ),
    "darwin": (
        (ELECTRON_URL, f"electron-v{ELECTRON}-darwin-arm64.zip",
         "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e"),
        (COMPANION_URL, f"Orca-{COMPANION}-arm64-mac.zip",
         "c9d136e08f01c492c7cd44b40cfca52fdec43487ee7faee6d12b5e516d53d1c3"),
    ),
}


def run(*args, **kwargs):
    kwargs.setdefault("timeout", 180)
    return subprocess.run([str(arg) for arg in args], check=True, **kwargs)


def require(condition, explanation):
    if not condition:
        raise ValueError(explanation)


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def fetch(folder, base, name, expected):
    target = folder / name
    if not target.exists() and not target.is_symlink():
        # A manually populated cache on the destination avoids relaying native
        # bundles over slow SSH connections. Never execute a cached file in place.
        parent = "Library/Caches/BuildPoint" if MAC else ".cache/build-point-installer"
        cache = Path.home() / parent / "archives"
        cached = cache / name
        if not cache.is_symlink() and not cached.is_symlink() and cached.is_file():
            require(digest(cached) == expected, "Replace or remove invalid cached input " + name)
            shutil.copyfile(cached, target)
    if not target.exists() and not target.is_symlink():
        print("Fetching", name, flush=True)
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            part = Path(temp) / "archive"
            run("curl", "-fsSL", "--proto", "=https", "--max-time", "720",
                "--retry", "2", f"{base}/{name}", "-o", part, timeout=2250)
            require(digest(part) == expected, "Wrong download digest for " + name)
            part.rename(target)
    require(not target.is_symlink() and target.is_file() and digest(target) == expected,
            "Rejected corrupt or unexpected archive " + name)
    return target


def unpack(archive, folder, expected):
    require(archive.is_file() and not archive.is_symlink() and digest(archive) == expected, "Payload digest mismatch")
    folder.mkdir(mode=0o700)
    # Allow only ordinary files and directories, including on Python 3.9 without tar filters.
    with tarfile.open(archive, "r:gz") as package:
        for entry in package:
            name = Path(entry.name)
            require(not name.is_absolute() and ".." not in name.parts and
                    (entry.isdir() or entry.isreg()), "Unsafe payload member")
            path = folder / name
            if entry.isdir():
                path.mkdir(parents=True, exist_ok=True)
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                with package.extractfile(entry) as src, path.open("xb") as dest:
                    shutil.copyfileobj(src, dest)
                path.chmod(0o700 if entry.mode & 0o111 else 0o600)


def validate_metadata(assets, revision):
    meta = json.loads((assets / "build-point.json").read_text())
    expected = dict(name=PRODUCT, appId=APP_ID, repository=REPOSITORY, source=SOURCE,
                    revision=revision, electron=ELECTRON)
    require(REVISION.fullmatch(revision) and all(meta.get(k) == v for k, v in expected.items()),
            "This is not the requested Build Point release")
    cli = json.loads((assets / "app.asar.unpacked/out/package.json").read_text())
    require(cli["commit"] == SOURCE and cli["version"] == meta["version"], "Mismatched CLI")
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", meta["version"]), "Bad version")
    require(re.fullmatch(r"[0-9a-f]{64}", meta["roomSha256"]), "Bad room module digest")
    return meta


def runtime(stage, target, electron, companion):
    if MAC:
        print("Extracting and authenticating Mac native helpers", flush=True)
        run("/usr/bin/ditto", "-x", "-k", companion, stage, timeout=1800)
        stock = stage / "Orca.app"
        # A leading '=' tells codesign this is an inline requirement, not a filename.
        run("/usr/bin/codesign", "--verify", "--strict", "-R",
            '=anchor apple generic and identifier "com.stablyai.orca" and '
            'certificate leaf[subject.OU] = "6CX3WHS9HZ"', stock, timeout=1200)
        print("Extracting Electron on the Mac", flush=True)
        run("/usr/bin/ditto", "-x", "-k", electron, stage, timeout=900)
        (stage / "Electron.app").rename(target)
        (target / "Contents/MacOS/Electron").rename(target / EXECUTABLE)
        framework = target / "Contents/Frameworks/Electron Framework.framework"
        version = plistlib.loads((framework / "Resources/Info.plist").read_bytes())["CFBundleVersion"]
        stock = stock / "Contents/Resources"
    else:
        # Only the verified AppImage extraction runtime executes. No FUSE mount or root access.
        companion.chmod(0o700)
        run(companion, "--appimage-extract", "resources/*", cwd=stage)
        stock = stage / "squashfs-root/resources"
        target.mkdir()
        run("unzip", "-q", electron, "-d", target)
        (target / "electron").rename(target / EXECUTABLE)
        version = (target / "version").read_text().strip().lstrip("v")
    require(version == ELECTRON, "Unexpected Electron framework version")
    (target / ASSETS / "default_app.asar").unlink(missing_ok=True)
    return stock


def copy_item(source, destination):
    require(not source.is_symlink() and not destination.is_symlink() and not destination.exists(),
            "Unexpected linked or occupied path " + str(destination))
    if source.is_dir():
        shutil.copytree(source, destination, symlinks=True)
    else:
        shutil.copy2(source, destination)


def install_remote_template(stock, payload, assets, metadata):
    """Rebuild the shared server files and retain the authenticated native slots."""
    template = assets / "orcad-template"
    copy_item(stock / "orcad-template", template)
    index = template / "orcad-template.json"
    manifest = json.loads(index.read_text())
    require(manifest.get("schemaVersion") == 5, "Unsupported remote server template")
    common = manifest["commonSha256"]
    packaged = manifest["packagedCommonPaths"]
    bundle = payload / "build-point-server"
    overlay = json.loads((bundle / "manifest.json").read_text())
    code = overlay["hashes"]
    expected = {name for name in common
                if ("/" not in name and name.endswith(".js")) or name in {"out/cli/index.js", "out/package.json"}}
    require({"out/package.json", "orcad.js", "orcad-server.js", "daemon-entry.js"} <= expected
            and set(code) == expected, "Incomplete remote server build")
    for name, checksum in code.items():
        destination = template / name
        source = bundle / "code" / name
        require(name not in packaged and destination.is_file() and not destination.is_symlink()
                and digest(destination) == common[name], "Unrecognized server file " + name)
        require(digest(source) == checksum, "Unexpected server code " + name)
        mode = destination.stat().st_mode & 0o777
        destination.unlink()
        source.rename(destination)
        destination.chmod(mode)
        common[name] = checksum
    cli = json.loads((template / "out/package.json").read_text())
    require(cli["commit"] == metadata["source"] and cli["version"] == metadata["version"],
            "Remote and desktop builds differ")

    # The branded web client has different filenames. Share the installed files.
    prefix = "out/mobile-web/"
    for name in list(common):
        if name.startswith(prefix):
            require(packaged.pop(name, None) == "app.asar.unpacked/" + name,
                    "Expected shared remote web assets")
            del common[name]
    mobile = overlay["mobile"]
    require(prefix + "index.html" in mobile, "Missing remote web entry point")
    for name, checksum in mobile.items():
        require(name.startswith(prefix) and ".." not in Path(name).parts, "Unexpected mobile asset")
        relative = "app.asar.unpacked/" + name
        require(digest(assets / relative) == checksum, "Desktop and remote web assets differ")
        common[name] = checksum
        packaged[name] = relative
    index.write_text(json.dumps(manifest, separators=(",", ":")) + "\n")

    if not MAC:
        # Linux includes a Node partner for local serve outside an AppImage.
        copy_item(stock / "node-runtime", assets / "node-runtime")
        marker = template / "targets/linux-x64-glibc/.runtime-node"
        node = assets / "node-runtime/bin/node"
        require(node.is_file() and not node.is_symlink() and os.access(node, os.X_OK)
                and digest(node) == marker.read_text().strip(), "Unexpected Linux server runtime")


def verify_remote_template(target, payload):
    # The verifier is bundled from the pinned source by the Linux builder.
    with tempfile.TemporaryDirectory() as directory:
        env = {"ELECTRON_RUN_AS_NODE": "1", "ORCA_BACKGROUND_LAUNCH": "1", "HOME": directory,
               "PATH": "/usr/bin:/bin", "LC_ALL": "C"}
        run(target / EXECUTABLE, payload / "build-point-server/verify.cjs", target / ASSETS,
            cwd=directory, env=env, timeout=360)
    print("Verified remote server template, native targets and mobile page", flush=True)


def browser_driver_name():
    return "agent-browser-darwin-arm64" if MAC else "agent-browser-linux-x64"


def verify_workspace_assets(assets):
    """Check platform-specific features that a working Electron shell can still lack."""
    driver = browser_driver_name()
    executables = [driver, "bin/orca-terminal-host", "bin/orca-worktree-cow-clone",
                   "bin/journal-file-lock", "bin/orca-sidecar"]
    for name in executables:
        path = assets / name
        require(path.is_file() and not path.is_symlink() and os.access(path, os.X_OK),
                "Missing packaged executable " + name)
    with tempfile.TemporaryDirectory() as home:
        result = run(assets / driver, "--version", cwd=home, capture_output=True, text=True,
                     env={"PATH": "/usr/bin:/bin", "HOME": home, "XDG_CONFIG_HOME": home},
                     timeout=120 if MAC else 30)
        require(result.stdout.strip() == "agent-browser 0.45.0", "Unexpected browser driver version")
    speech = "darwin-arm64-metal" if MAC else "linux-x64-cpu-vulkan"
    library = "libtranscribe.dylib" if MAC else "libtranscribe.so"
    files = ["plugins/launch/bundled-plugins.json", "plugins/launch/orca-marketplace.json",
             "plugins/types/orca-frame.d.ts", "plugins/types/orca-worker.d.ts",
             "plugins/declarative/orca.d.ts", "node_modules/transcribe-cpp/package.json",
             f"node_modules/@transcribe-cpp/{speech}/contract.json",
             f"node_modules/@transcribe-cpp/{speech}/{library}"]
    if MAC:
        files.append("node_modules/serve-sim/dist/native/serve-sim-native.node")
    for name in files:
        path = assets / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size,
                "Missing packaged resource " + name)
        if name.endswith(".json"):
            json.loads(path.read_text())
    print("Verified browser driver and required terminal, worktree, plugin and speech resources", flush=True)


def install_skill_catalog(stock, payload, assets):
    """Only agent-browser comes from the donor. Installer records match the local CLI."""
    source = payload / "skills"
    manifest = json.loads((source / "current-manifest.json").read_text())
    ledger = json.loads((source / "released-digests.json").read_text())
    require(manifest["schemaVersion"] == 3 and ledger["schemaVersion"] == 1,
            "Unsupported skill catalog")
    current = {entry["name"]: entry["files"][0]["textNormalizedSha256"] for entry in manifest["skills"]}
    require(len(current) == 11 == len(manifest["skills"]) and
            all(re.fullmatch(r"build-point-[a-z0-9-]+", name) and re.fullmatch(r"[0-9a-f]{64}", sha)
                for name, sha in current.items()) and current.keys() == ledger["skills"].keys() and
            all(sha in ledger["skills"][name] for name, sha in current.items()),
            "Bundled skill metadata mismatch")
    dest = assets / "skills"
    dest.mkdir()
    copy_item(stock / "skills/agent-browser", dest / "agent-browser")
    for item in ["current-manifest.json", "released-digests.json"]:
        copy_item(source / item, dest / item)


def install_resources(stock, payload, target, meta):
    assets = target / ASSETS
    for name, version in meta["nativeDependencies"].items():
        if name == "serve-sim" and not MAC:
            continue
        module = stock / "node_modules" / name / "package.json"
        require(json.loads(module.read_text())["version"] == version,
                "Pinned native dependency mismatch for " + name)
    for name in ["app.asar", "app.asar.unpacked", "build-point.json", "room_guest.py", "invitation_peer.py"]:
        (payload / name).rename(assets / name)
    install_skill_catalog(stock, payload, assets)
    for name in ["bin", "node_modules", "ripgrep", "skill-data", "plugins",
                 "native-chat-visuals", "relay"]:
        copy_item(stock / name, assets / name)
    driver = browser_driver_name()
    copy_item(stock / driver, assets / driver)
    if MAC:
        for name in ["orca-provider-exec", "orca-keyboard-layout",
                     "orca-process-footprint", "orca-process-query", "orca-socket-owner"]:
            helper = target / "Contents/MacOS" / name
            copy_item(stock.parent / "MacOS" / name, helper)
            require(os.access(helper, os.X_OK), "Missing executable bit for " + name)
            run("/usr/bin/codesign", "--verify", "--strict", helper)
        for item in stock.glob("orca_*.node"):
            copy_item(item, assets / item.name)
    else:
        for name in ["computer-use-linux", "linux-launcher-badge"]:
            copy_item(stock / name, assets / name)
    modules = assets / "node_modules"
    for name in ["@orca/process-host", "tweetnacl"]:
        dest = modules / name
        require(dest.is_dir() and not dest.is_symlink(), "Expected bundled " + name)
        if name == "tweetnacl" and json.loads((dest / "package.json").read_text())["version"] == "0.14.5":
            legacy = modules / "bcrypt-pbkdf/node_modules/tweetnacl"
            legacy.parent.mkdir(parents=True, exist_ok=True)
            if not legacy.exists():
                dest.rename(legacy)
        if dest.exists():
            dest.rename(payload / ("old-" + dest.name))
        (payload / dest.name).rename(dest)
    # Resolve the CLI and profile against this bundle, even inside a different editor's terminal.
    launcher = assets / "bin" / ("orca" if MAC else "orca-ide")
    require(launcher.is_file() and not launcher.is_symlink(), "Unexpected internal CLI path")
    profile = "$HOME/Library/Application Support/Build Point" if MAC else "$" + "{XDG_CONFIG_HOME:-$HOME/.config}/Build Point"
    body = (payload / ("mac-cli" if MAC else "linux-cli")).read_text()
    before = 'ELECTRON="$CONTENTS/MacOS/Orca"' if MAC else "for candidate in orca-ide orca Orca; do"
    after = 'ELECTRON="$CONTENTS/MacOS/Build Point"' if MAC else "for candidate in build-point; do"
    require(body.count(before) == 1, "Review CLI launcher for new upstream layout")
    body = body.replace(before, after).replace("Unable to determine Orca.app", "Unable to determine Build Point.app")
    if not MAC:
        # A complete release never needs an Electron from PATH or a parent editor.
        start = body.index('if [ -z "$ELECTRON" ] && [[ ')
        end = body.index("# The unpacked entrypoint", start)
        body = (body[:start] + 'if [ -z "$ELECTRON" ]; then\n'
                '  echo "Build Point is incomplete. Reinstall the desktop." >&2\n  exit 1\nfi\n\n'
                + body[end:])
    first, rest = body.split("\n", 1)
    launcher.write_text(first + "\nunset ORCA_CLI_COMMAND ORCA_CLI_HANDOFF ORCA_APP_EXECUTABLE\n"
                        "unset ORCA_CLI_APP_ROOT ORCA_CLI_ELECTRON_EXECUTABLE ORCA_APP_RESOURCES_PATH\n"
                        "unset ORCA_DEV_USER_DATA_PATH ORCA_E2E_USER_DATA_DIR ORCA_DEV_CLI_INVOCATION\n"
                        "export ORCA_DISABLE_BUN_AOT_RUNTIME=1\n"
                        'export ORCA_USER_DATA_PATH="' + profile + '"\n' + rest)
    launcher.chmod(0o755)
    # Keep the provider-compatible internal name. Managed terminals may only
    # have the bundle on PATH, without the standalone user launcher.
    copy_item(launcher, launcher.with_name("build-point-cli"))


def sign_mac_frameworks(frameworks):
    # The standalone ARM64 Electron zip can contain partially signed frameworks.
    # Seal their nested code in order before signing each framework and the app.
    expected = ["Electron Framework", "Mantle", "ReactiveObjC", "Squirrel"]
    bundles = [frameworks / (name + ".framework") for name in expected]
    require(set(frameworks.glob("*.framework")) == set(bundles),
            "Review the framework list for this Electron release")
    electron = bundles[0] / "Versions/A"
    leaves = [
        electron / "Libraries/libffmpeg.dylib",
        electron / "Libraries/libvk_swiftshader.dylib",
        electron / "Helpers/app_shim_loader",
        electron / "Helpers/chrome_crashpad_handler",
        frameworks / "Squirrel.framework/Versions/A/Resources/ShipIt",
    ]
    for item in [*leaves, *bundles]:
        require(not item.is_symlink() and item.resolve(strict=True) == item.absolute(),
                "Unexpected link inside Electron frameworks")
        run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", item, timeout=720)


MAC_COMPANIONS = (
    ("Computer Use", "orca-computer-use-macos", "build-point-computer-use", ".computer-use"),
    ("Menu Bar", "orca-menu-bar", "build-point-menu-bar", ".menu-bar"),
)


def build_mac_helpers(target, stock, payload, version):
    """Build against this application's identity, preserving macOS consent and peer checks."""
    print("Building the Mac permission and notification helpers", flush=True)
    package = payload / "computer-use-macos"
    work = payload / "swift-build"
    work.mkdir()
    tools = dict(HOME=str(Path.home()), PATH="/usr/bin:/bin:/usr/sbin:/sbin", LANG="en_US.UTF-8",
                 TMPDIR=str(work), SWIFTPM_MAX_CONCURRENT_OPERATIONS="2",
                 CLANG_MODULE_CACHE_PATH=str(work / "modules"))
    # The pinned Swift package only uses Apple frameworks and its own targets.
    run("/usr/bin/xcrun", "swift", "build", "--package-path", package, "--scratch-path", work / "artifacts",
        "-c", "release", "--product", "orca-computer-use-macos", "--jobs", "2",
        "--disable-automatic-resolution", env=tools, timeout=3000)
    computer = work / "artifacts/release/orca-computer-use-macos"
    require(computer.is_file() and os.access(computer, os.X_OK), "Computer Use did not build")
    # Check the policy without opening a GUI or requesting permissions.
    policy = package / "Sources/OrcaComputerUseMacOSCore/TrustedOrcaApplication.swift"
    main = work / "main.swift"
    main.write_text(
        f'precondition(TrustedOrcaApplication.isTrusted(bundleId: "{APP_ID}"))\n'
        f'for other in ["{APP_ID}.other", "com.stablyai.orca", "com.github.Electron", ""] {{\n'
        '  precondition(!TrustedOrcaApplication.isTrusted(bundleId: other))\n}\n'
        'precondition(AgentPeerSigningPolicy.requiredPeerTeamIdentifier('
        'helperTeamIdentifier: "TEAM", helperHasHardenedRuntime: true) == "TEAM")\n')
    run("/usr/bin/xcrun", "swiftc", policy, main, "-o", work / "policy-test", env=tools, timeout=720)
    run(work / "policy-test", env=tools, timeout=60)
    plist = work / "notification.plist"
    plist.write_bytes(plistlib.dumps(dict(CFBundleIdentifier=APP_ID, CFBundleName=PRODUCT)))
    notice = target / "Contents/MacOS/orca-notification-status"
    run("/usr/bin/xcrun", "swiftc", "-O", payload / "notification.swift", "-target",
        "arm64-apple-macosx11.0", "-o", notice, "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT",
        "-Xlinker", "__info_plist", "-Xlinker", plist, env=tools, timeout=720)
    run("/usr/bin/codesign", "--force", "--sign", "-", "--identifier", APP_ID, "--timestamp=none", notice)
    run("/usr/bin/codesign", "--verify", "--strict", "-R", f'=identifier "{APP_ID}"', notice)

    for name, old, exe, suffix in MAC_COMPANIONS:
        title = PRODUCT + " " + name
        source = stock / ("Orca " + name + ".app") / "Contents"
        bundle = target / ASSETS / (title + ".app")
        contents = bundle / "Contents"
        info = plistlib.loads((source / "Info.plist").read_bytes())
        require(info["CFBundleIdentifier"] == "com.stablyai.orca" + suffix
                and info["CFBundleExecutable"] == old, "Unexpected Mac helper " + name)
        identifier = APP_ID + suffix
        (contents / "MacOS").mkdir(parents=True)
        binary = computer if suffix == ".computer-use" else source / "MacOS" / old
        copy_item(binary, contents / "MacOS" / exe)
        (contents / "Resources").mkdir()
        copy_item(payload / "mac-icon.icns", contents / "Resources/BuildPoint.icns")
        info.update(CFBundleIdentifier=identifier, CFBundleName=title, CFBundleDisplayName=title,
                    CFBundleExecutable=exe, CFBundleVersion=version, CFBundleShortVersionString=version,
                    CFBundleIconFile="BuildPoint.icns")
        for key, value in info.items():
            if key.startswith("NS") and isinstance(value, str):
                info[key] = value.replace("Orca", PRODUCT)
        path = contents / "Info.plist"
        path.write_bytes(plistlib.dumps(info))
        run("/usr/bin/plutil", "-lint", path)
        run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", bundle, timeout=720)
        run("/usr/bin/codesign", "--verify", "--strict", "-R", f'=identifier "{identifier}"', bundle)
    print("Verified the Mac computer-use, menu-bar and notification helpers", flush=True)


def sign_mac(target, payload, version, peer):
    def stamp(bundle, title, identifier):
        path = bundle / "Contents/Info.plist"
        info = plistlib.loads(path.read_bytes())
        info.update(CFBundleIdentifier=identifier, CFBundleName=title, CFBundleDisplayName=title,
                    CFBundleExecutable=title, CFBundleVersion=version, CFBundleShortVersionString=version)
        for key in ["CFBundleURLTypes", "CFBundleDocumentTypes", "UTExportedTypeDeclarations"]:
            info.pop(key, None)
        if bundle == target:
            info["CFBundleIconFile"] = "build-point.icns"
            info.pop("CFBundleIconName", None)
            env = info.setdefault("LSEnvironment", {})
            env["ORCA_DISABLE_BUN_AOT_RUNTIME"] = "1"
            if peer:
                env["BUILD_POINT_SSH_HOST"] = peer
            info["NSHumanReadableCopyright"] = "Build Point contributors and Lovecast Inc. · MIT"
            info["NSMicrophoneUsageDescription"] = "Build Point uses the microphone when you start dictation."
            info["NSCameraUsageDescription"] = "Build Point uses the camera when you request it."
            info["NSAppleEventsUsageDescription"] = "Build Point can open tools you choose on your Mac."
            info["NSLocalNetworkUsageDescription"] = "Connect to devices you choose for shared sessions."
        path.write_bytes(plistlib.dumps(info))
        run("/usr/bin/plutil", "-lint", path)
        run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", bundle, timeout=720)

    copy_item(payload / "mac-icon.icns", target / ASSETS / "build-point.icns")
    for helper in sorted((target / "Contents/Frameworks").glob("Electron Helper*.app")):
        old = helper.stem
        title = old.replace("Electron", PRODUCT, 1)
        suffix = {"Electron Helper": "", "Electron Helper (Renderer)": ".Renderer",
                  "Electron Helper (GPU)": ".GPU", "Electron Helper (Plugin)": ".Plugin"}[old]
        (helper / "Contents/MacOS" / old).rename(helper / "Contents/MacOS" / title)
        dest = helper.with_name(title + ".app")
        helper.rename(dest)
        stamp(dest, title, APP_ID + ".helper" + suffix)
    sign_mac_frameworks(target / "Contents/Frameworks")
    stamp(target, PRODUCT, APP_ID)
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", target, timeout=720)


def probe(target):
    # Exercise the actual Electron ABI. A zero exit before onExit is not a passing PTY check.
    script = """
const p = require("node:path"), assert = require("node:assert/strict")
const root = process.argv[1], meta = require(p.join(root, "build-point.json"))
assert.equal(process.versions.electron, meta.electron)
const load = id => require(p.join(root, "node_modules", id))
for (const id of ["@parcel/watcher","ws","tweetnacl","@orca/process-host","zod"]) load(id)
const term = load("node-pty").spawn("/bin/sh", ["-c", "printf build-point-pty"], {
  cwd: root, env: { PATH: "/usr/bin:/bin" }
})
let text = ""
process.exitCode = 1
term.onData(data => { text += data })
term.onExit(({ exitCode }) => {
  assert.equal(exitCode, 0)
  assert.match(text, /build-point-pty/)
  process.exitCode = 0
  console.log(process.platform, "native terminal and Electron verified", meta.revision)
})
"""
    with tempfile.TemporaryDirectory() as directory:
        env = {"ELECTRON_RUN_AS_NODE": "1", "ORCA_BACKGROUND_LAUNCH": "1",
               "HOME": directory, "XDG_CONFIG_HOME": directory, "PATH": "/usr/bin:/bin"}
        run(target / EXECUTABLE, "-e", script, target / ASSETS, cwd=directory,
            env=env, timeout=240 if MAC else 60)


def probe_cli(target, version):
    cli = target / ASSETS / "bin" / "build-point-cli"
    with tempfile.TemporaryDirectory() as directory:
        env = {"HOME": directory, "PATH": "/usr/bin:/bin", "ORCA_BACKGROUND_LAUNCH": "1",
               "XDG_CONFIG_HOME": directory, "ORCA_CLI_COMMAND": "/usr/bin/false"}
        def read(flag):
            return run(cli, flag, cwd=directory, env=env, timeout=240 if MAC else 45,
                       capture_output=True, text=True).stdout.strip()
        require(read("--version") == version, "Wrong desktop CLI version")
        help_text = read("--help")
        require("Build Point CLI" in help_text and "build-point-cli" in help_text,
                "Incorrect desktop CLI commands")


def assemble(stage, revision, payload_hash, peer, pairing):
    require((sys.platform, platform.machine()) in {("darwin", "arm64"), ("linux", "x86_64")},
            "Unsupported platform")
    require(not peer or ALIAS.fullmatch(peer), "Invalid SSH alias")
    require(re.fullmatch(r"[a-f0-9]{64}", pairing), "Bad pairing fingerprint")
    target = stage / BUNDLE
    require(not target.is_symlink() and not target.exists(), "Expected a fresh build directory")
    payload = stage / "release-files"
    print("Checking the desktop archive and unpacking", revision, flush=True)
    unpack(stage / "build-point.tar.gz", payload, payload_hash)
    metadata = validate_metadata(payload, revision)
    electron, companion = [fetch(stage, *item) for item in SOURCES[sys.platform]]
    stock = runtime(stage, target, electron, companion)
    print("Preparing the application bundle", flush=True)
    install_resources(stock, payload, target, metadata)
    install_remote_template(stock, payload, target / ASSETS, metadata)
    (target / ASSETS / "build-point-pairing").write_text(pairing + "\n")
    if MAC:
        build_mac_helpers(target, stock, payload, metadata["version"])
        print("Signing and verifying the local Mac application", flush=True)
        sign_mac(target, payload, metadata["version"], peer)
    else:
        copy_item(payload / "linux-icon.png", target / "build-point.png")
    verify_workspace_assets(target / ASSETS)
    verify_remote_template(target, payload)
    probe(target)
    probe_cli(target, metadata["version"])


if __name__ == "__main__":
    os.umask(0o077)
    assemble(Path.cwd(), *sys.argv[1:])
