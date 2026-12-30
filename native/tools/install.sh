#!/usr/bin/env bash
# Owner-only installation from the local build. No network or app launches.
set -euo pipefail
umask 077
repo=$(cd "$(dirname "$0")/../.." && pwd -P)
src="$repo/dist/native"
fail() { printf 'Build Point install: %s\n' "$*" >&2; exit 1; }
if [[ ${1:-} == --help ]]; then
  echo "Usage: [DESTDIR=/private/stage] native/tools/install.sh"
  exit 0
fi
(( $# == 0 )) || fail "expected no arguments"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    host=linux-x86_64
    digest() { sha256sum <"$1" | cut -d' ' -f1; }
    mode() { stat -c %a "$1"; }
    ;;
  Darwin-arm64)
    host=macos-arm64
    digest() { shasum -a 256 <"$1" | cut -d' ' -f1; }
    mode() { stat -f %Lp "$1"; }
    ;;
  *) fail "expected Linux x86-64 or macOS arm64" ;;
esac

# Verify only the expected files. Never execute a manifest, trust a pathname
# from it or glob in the smoke programs.
apps=(build-point build-point-{core,worker,browser,snapshot,accessory,mobile,autopilot,extensions,profiles,project,check})
data=(VERSION PLATFORM build-point.svg lucide.ttf licenses/Lucide-LICENSE licenses/Build-Point-LICENSE
      licenses/Blood-{LICENSE,UNICODE-LICENSE.txt,THIRD-PARTY-NOTICES.md})
if [[ $host == linux-* ]]; then
  data+=(lib/libwgpu_native.so licenses/wgpu-native-LICENSE.MIT)
  data+=(point-mono.ttf point-text.ttf licenses/Point-Fonts-LICENSE)
else data+=(build-point.icns)
fi
manifest() {
  local file hash
  for file in "${apps[@]}" "${data[@]}"; do
    [[ -f "$1/$file" && ! -L "$1/$file" ]] || fail "missing or redirected $file"
    hash=$(digest "$1/$file")
    printf '%s  %s\n' "$hash" "$file"
  done
}
[[ -d "$src" && ! -L "$src" && -f "$src/SHA256SUMS" && ! -L "$src/SHA256SUMS" ]] ||
  fail "run native/tools/build.sh first"
manifest "$src" | cmp -s - "$src/SHA256SUMS" || fail "incomplete or altered build, rebuild first"
version=$(<"$src/VERSION")
[[ "$version" == "$(<"$repo/native/VERSION")" && $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$ ]] ||
  fail "version mismatch"
[[ $(<"$src/PLATFORM") == "$host" ]] || fail "build on the target platform"
hash=$(digest "$src/SHA256SUMS")
tag="$version-${hash:0:12}"
name="Build Point Native"
id=io.github.kapilnchauhan77.buildpoint.native

directory() {
  if [[ ! -e $1 && ! -L $1 ]]; then mkdir -m 700 "$1"; fi
  [[ -d $1 && ! -L $1 && -O $1 ]] || fail "expected an owned, unlinked directory at $1"
  local bits
  bits=$(mode "$1")
  (( (8#$bits & 0022) == 0 )) || fail "directory writable by another user: $1"
}
[[ $HOME == /* && $HOME != */ && $HOME != *'/../'* && $HOME != */.. && $HOME != *'/./'* && $HOME != */. ]] ||
  fail "expected an absolute HOME"
case "$HOME" in
  *[[:cntrl:]]*|*:*|*%*|*'"'*|*'$'*|*'\'*|*'`'*) fail "unsupported character in HOME" ;;
esac
home=$HOME
if [[ -n ${DESTDIR:-} ]]; then
  [[ $DESTDIR == /* && $DESTDIR != / ]] || fail "use a private absolute DESTDIR"
  mkdir -p "$DESTDIR"
  directory "$DESTDIR"
  home=$(cd "$DESTDIR" && pwd -P)
  [[ $home != / ]] || fail "DESTDIR must not be root"
  IFS=/ read -r -a parts <<<"${HOME#/}"
  for part in "${parts[@]}"; do home="$home/$part"; directory "$home"; done
else
  directory "$home"
fi
directory "$home/.local"
bin="$home/.local/bin"
directory "$bin"

if [[ $host == linux-* ]]; then
  directory "$home/.local/opt"
  base="$home/.local/opt/build-point-native"
  releases="$base/releases"
  linkdir="../opt/build-point-native/current"
  directory "$home/.local/share"
  launchers="$home/.local/share/applications"
  directory "$launchers"
  launcher="$launchers/$id.desktop"
else
  directory "$home/Applications"
  directory "$home/Library"
  directory "$home/Library/Application Support"
  base="$home/Library/Application Support/BuildPointNative"
  releases="$base/Releases"
  app="$home/Applications/$name.app"
  linkdir="../../Applications/$name.app/Contents/MacOS"
fi
directory "$base"
directory "$releases"
stage=""
backup=""
temp_entry=""
cleanup() {
  if [[ -n "$backup" && ! -e "$app" && ! -L "$app" ]]; then mv "$backup" "$app"; fi
  if [[ -n "$stage" ]]; then rm -rf -- "$stage"; fi
  if [[ -n "$temp_entry" ]]; then rm -f -- "$temp_entry"; fi
  rmdir "$base/.installing"
}
mkdir "$base/.installing" 2>/dev/null || fail "installation already in progress at $base"
trap cleanup EXIT

links() {
  local program path target
  for program in "${apps[@]}"; do
    # Launch private helpers by their installed sibling paths only.
    if [[ $program == build-point-check || $program == build-point-snapshot ]]; then continue; fi
    path="$bin/$program"
    if [[ $program == build-point ]]; then path="$bin/build-point-native"; fi
    target="$linkdir/$program"
    if [[ -L "$path" || -e "$path" ]]; then
      [[ -L "$path" && $(readlink "$path") == "$target" ]] || fail "refusing to replace $path"
    elif [[ $1 == create ]]; then
      ln -s "$target" "$path"
    fi
  done
}
links check

if [[ $host == linux-* ]]; then
  # Releases are immutable. Open processes keep their existing executable
  # paths while future starts resolve the freshly switched current link.
  if [[ -e "$launcher" || -L "$launcher" ]]; then
    [[ -f "$launcher" && ! -L "$launcher" && -O "$launcher" ]] &&
      grep -Fqx 'X-BuildPointNative-Managed=1' "$launcher" || fail "refusing to replace $launcher"
  fi
  if [[ -e "$base/current" || -L "$base/current" ]]; then
    [[ -L "$base/current" ]] || fail "current is not a managed release link"
    active=$(readlink "$base/current")
    [[ $active =~ ^releases/[A-Za-z0-9.-]+-[a-f0-9]{12}$ && ! -L "$base/$active" &&
       -f "$base/current/.build-point-release" && $(<"$base/current/.build-point-release") == "${active#releases/}" ]] ||
      fail "current points outside the managed releases"
  fi
  stage=$(mktemp -d "$base/.stage.XXXXXXXX")
  dest="$releases/$tag"
  if [[ -e "$dest" || -L "$dest" ]]; then
    [[ -d "$dest" && ! -L "$dest" && -O "$dest" && -f "$dest/.build-point-release" &&
       $(<"$dest/.build-point-release") == "$tag" ]] || fail "unrecognized release at $dest"
    manifest "$dest" | cmp -s - "$src/SHA256SUMS" || fail "existing release was modified"
  else
    next="$stage/release"
    mkdir -p "$next/licenses" "$next/lib"
    for file in "${apps[@]}"; do install -m 700 "$src/$file" "$next/$file"; done
    for file in "${data[@]}" SHA256SUMS; do install -m 600 "$src/$file" "$next/$file"; done
    manifest "$next" | cmp -s - "$next/SHA256SUMS" || fail "staged release verification failed"
    printf '%s\n' "$tag" >"$next/.build-point-release"
    mv -T "$next" "$dest"
  fi
  temp_entry=$(mktemp "$launchers/.build-point-native.XXXXXXXX")
  cat >"$temp_entry" <<ENTRY
[Desktop Entry]
Type=Application
Name=Build Point Native
Comment=Develop projects with local agents and shared sessions
Exec=/usr/bin/env "PATH=$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" "$HOME/.local/opt/build-point-native/current/build-point"
Icon=$HOME/.local/opt/build-point-native/current/build-point.svg
Terminal=false
Categories=Development;IDE;
X-BuildPointNative-Managed=1
ENTRY
  chmod 700 "$temp_entry"
  ln -s "releases/$tag" "$stage/current"
  links create
  mv -Tf "$stage/current" "$base/current"
  mv -Tf "$temp_entry" "$launcher"
  temp_entry=""
  printf 'Installed %s %s in %s\n' "$name" "$tag" "$dest"
  printf 'Restart any open Build Point Native windows to use this release.\n'
  exit 0
fi

# macOS Launch Services needs a real bundle. Never rename one out from under
# the active app or its helpers, and preserve the last bundle for rollback.
existing() {
  if [[ ! -e "$app" && ! -L "$app" ]]; then return; fi
  [[ -d "$app" && -O "$app" && ! -L "$app" && -f "$app/Contents/Resources/BuildPointNative.release" &&
     $(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist") == "$id" ]] ||
    fail "refusing to replace $app"
  /usr/bin/codesign --verify --deep --strict "$app" || fail "existing app was modified"
  local busy
  busy=$(/usr/sbin/lsof -t "$app"/Contents/MacOS/build-point* 2>/dev/null || :)
  [[ -z "$busy" ]] || fail "quit Build Point Native and its helpers, then retry. Nothing was stopped"
}
existing
stage=$(mktemp -d "$home/Applications/.build-point-native.XXXXXXXX")
bundle="$stage/$name.app"
contents="$bundle/Contents"
resources="$contents/Resources"
mkdir -p "$contents/MacOS" "$resources/licenses"
for file in "${apps[@]}"; do
  install -m 700 "$src/$file" "$contents/MacOS/$file"
  /usr/bin/codesign --force --sign - --timestamp=none --identifier "$id.$file" "$contents/MacOS/$file"
done
for file in "${data[@]}"; do install -m 600 "$src/$file" "$resources/$file"; done
printf '%s\n' "$tag" >"$resources/BuildPointNative.release"
plist="$contents/Info.plist"
cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$id</string>
  <key>CFBundleDisplayName</key><string>$name</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundleExecutable</key><string>build-point</string>
  <key>CFBundleIconFile</key><string>build-point.icns</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version%%-*}</string>
  <key>CFBundleVersion</key><string>${version%%-*}</string>
  <key>BuildPointRelease</key><string>$tag</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Record an eight-second local dictation draft when you choose Dictate.</string>
  <key>NSLocalNetworkUsageDescription</key><string>Connect to your trusted computers over SSH when you join a shared thread or check their tasks.</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>LSEnvironment</key><dict/>
</dict></plist>
PLIST
/usr/bin/plutil -insert LSEnvironment.PATH -string "$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$plist"
/usr/bin/plutil -lint "$plist"
/usr/bin/codesign --force --sign - --timestamp=none "$bundle"
/usr/bin/codesign --verify --deep --strict "$bundle"
existing
links create
if [[ -d "$app" ]]; then
  previous=$(<"$app/Contents/Resources/BuildPointNative.release")
  [[ $previous =~ ^[A-Za-z0-9.-]+-[a-f0-9]{12}$ ]] || fail "unknown prior version"
  if [[ $previous == "$tag" ]]; then
    printf '%s %s is already installed.\n' "$name" "$tag"
    exit 0
  fi
  backup="$(mktemp -d "$releases/$previous.XXXXXXXX")/$name.app"
  mv "$app" "$backup"
fi
mv "$bundle" "$app"
printf 'Installed %s %s at %s\n' "$name" "$tag" "$app"
if [[ -n "$backup" ]]; then printf 'Previous app preserved at %s\n' "$backup"; fi
