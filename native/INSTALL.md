# Install Build Point Native

Build on the machine that will run the app. Use Linux x86-64 with a Wayland session or an Apple silicon Mac with macOS 15 or newer. The native edition has its own profile at `~/.local/share/build-point-native` by default. It leaves existing desktop editions in place.

## Build and verify

Start from the repository root. On macOS, install the Xcode Command Line Tools. On Linux, install Clang 19+, pkg-config, unzip, a Vulkan driver and the development packages for Wayland, XKBCommon, XCB, HarfBuzz, Fontconfig, FreeType, GTK 4.10+, WebKitGTK 6, SQLite and OpenSSL. Both platforms need Git, curl and tar for a fresh build.

```sh
bash native/tools/build.sh --tests
dist/native/build-point-worker-smoke
dist/native/build-point-extensions-smoke
bash native/tools/install.sh
```

The two smoke tests use isolated fixtures. Omit `--tests` and both smoke commands for an ordinary build. The installer includes the application, its helpers and resources. It skips both smoke binaries.

The build bootstraps Blood 0.0.25 into the checkout, fetches dependencies pinned by `native/package.lock`, then compiles every target with `--frozen --release`. Set `BLOOD_BIN` to the absolute executable in an extracted official compiler archive to reuse it. Blood honors `BLOOD_PKG_CACHE` and `BLOOD_PKG_OFFICIAL_REPO`. The Linux script verifies its pinned wgpu-native SDK. For offline setup, supply `BP_WGPU_ARCHIVE` and `BP_WGPU_LICENSE` as paths to the matching zip and MIT license.

## Open or update

Keep the font assets, the file reader and editor (`build-point-project`) and the private [project checks](check/README.md) helper (`build-point-check`) alongside the desktop executable. The checks helper runs commands reviewed by a local owner. Use it only with trusted projects because programs can change files and use the network. On Linux, install Noto Sans CJK for Chinese, Japanese and Korean text. See [font licenses and sources](assets/FONTS.md).

Upgrade both computers before testing a shared thread. Reopen the app after updating. Windows already running use their previous release. Never use two versions to edit the same thread concurrently. Owner drafts now persist by thread in the private workspace database. Older releases cannot display these drafts.

Launch **Build Point Native** from the app menu or run `~/.local/bin/build-point-native`. The same bin directory contains `build-point-core`, `build-point-worker`, `build-point-browser`, `build-point-accessory`, `build-point-mobile`, `build-point-autopilot`, `build-point-extensions` and `build-point-profiles`. The installer refuses conflicting commands. Install as your own user. For a disposable packaging check, set `DESTDIR` to a private absolute directory to stage a copy under `$DESTDIR$HOME`.

Repeat the build and install commands to update. Installation uses the local build and verifies its checksums. The release name combines `native/VERSION` with a digest of those files. There is no background updater.

**Event bots in preview 8.** Stop any running bot watcher and privately back up your profile before switching releases. The new watcher reads earlier checkpoints and can save up to 256 task outcomes per rule in `autopilot.json`. Earlier watchers reject checkpoints with more than 80. To roll back, run the previous release with a separate copy of your pre-upgrade profile. Keep your newer profile for subsequent work.

**Upgrading from previews 1 through 5.** Let jobs finish and close the app and its background tools on the host. Make a private backup of your profile before switching versions. The first owner request [upgrades the database](engine/README.md) to preserve the selected login for each provider in each thread. Check **Accounts** before sending work. Previous versions refuse the upgraded database. For rollback, keep the upgraded profile intact and point `BUILD_POINT_HOME` at a separate copy of the pre-upgrade backup when starting the old version.

- **Linux** installs under `~/.local/opt/build-point-native/releases/` and switches `current` atomically. Restart running windows to switch releases. Prior releases remain available there.
- **macOS** installs a locally ad hoc signed `~/Applications/Build Point Native.app`. Quit the app and its helpers before updating. The previous bundle is saved under `~/Library/Application Support/BuildPointNative/Releases/`. To roll back, quit, move the current bundle aside and restore the saved bundle to the same Applications path.

## Optional tools

### Blood Browser

Use [Quick preview](browser/README.md#quick-preview-with-blood-browser) for self-contained pages on a local development server. The live WebKit window works independently. This optional install downloads [Blood Browser 0.1.12](https://github.com/context-dot-dev/blood-browser/releases/tag/v0.1.12) and verifies both the archive and the executable. The project’s [license](https://github.com/context-dot-dev/blood-browser/blob/v0.1.12/LICENSE) and [security notes](https://github.com/context-dot-dev/blood-browser/blob/v0.1.12/SECURITY.md) apply.

Use Apple silicon macOS with `sandbox-exec` or x86-64 Linux with AVX2, user namespaces, `prlimit` and bubblewrap with `--disable-userns`. Both need system curl 7.83 or newer. From the repository root, after building, run

```sh
bash native/tools/install-blood-browser.sh
python3 -IB native/tools/check-blood-browser.py dist/native/build-point-snapshot
```

The check starts a temporary loopback server, verifies all three screenshots and checks that linked resources and redirects stay unloaded. Set `BP_BROWSER_ARCHIVE` to the matching upstream `.gz` for an offline installation. The helper looks only for `~/.local/share/build-point-native/engines/blood-browser-0.1.12`. To uninstall the engine, remove that one file. If the helper is unavailable, use **Open browser**.

### Other tools

When joining a thread on a nearby computer or checking its fleet, macOS may ask for Local Network access. Grant it to Build Point Native only if you intend to use those features. If terminal SSH works and the app cannot connect, check **System Settings → Privacy & Security → Local Network**, then try **Join shared thread → Check access** again. [Apple explains how to manage this setting](https://support.apple.com/guide/mac-help/mchla4f49138/mac). [Phone access](mobile/README.md) also requires an SSH server that permits local port forwarding to the mobile service.

Wayland actions use `slurp` and `grim` for region capture, `wtype` for typing and `espeak-ng` or `espeak` for speech. macOS uses system tools and may require Screen Recording, microphone or Accessibility access. The project shortcuts launch a system terminal or file manager in the selected folder. These actions require a local owner click.

For offline dictation install `whisper-cli`, a local model specified by the absolute path in `BUILD_POINT_WHISPER_MODEL`, and `arecord` on Linux or `ffmpeg` on macOS. The model must be available in the environment that starts the app. The recorder captures eight seconds per request. Review the draft before sending, especially names, code and mixed-language speech.

As an alternative, the helper can use the multilingual Whisper tiny Q5_1 model in `voice/models/ggml-tiny-q5_1.bin` and the matching CLI in `voice/bin/whisper-cli` beneath the private profile. Use mode `0700` for the directories and binary, `0600` for the model, and regular files without links. Verify trusted upstream checksums before installing. The model is 32,152,673 bytes and its SHA-256 is `818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7`. The source build includes no speech models and makes no automatic provider or model downloads.

For provider installation use the provider's official tools. **Accounts → Check CLIs** checks for executables without starting them. A detected executable may still need a valid login. To keep an optional provider private to the default profile, install the verified binary in `~/.local/share/build-point-native/providers/bin/` as `claude` or `codex`. System tools take precedence. An explicit `BUILD_POINT_HOME` uses only the supplied `PATH` for provider discovery.
