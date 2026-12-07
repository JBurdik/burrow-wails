# Burrow (Go + Wails v3) — task runner.  Install `just`:  brew install just
# Run `just` with no args to list recipes.

set shell := ["bash", "-uc"]

# `wails3` lives in GOBIN, which a non-login shell (an agent's Bash tool, a hook)
# does not have on PATH — `just build` then dies with "wails3: command not found"
# halfway through a release, after the version bump has already happened.
export PATH := env_var('HOME') + "/go/bin:" + env_var('PATH')

# Apple notarization identity (NOT secret — the app-specific password lives in
# the login Keychain item BURROW_NOTARY_PWD, never here).
export APPLE_ID      := "bc.jakubgal@email.cz"
export APPLE_TEAM_ID := "9QY36KZ8JP"
profile := "BURROW_NOTARY"

# `codesign --sign "Developer ID Application: <name> (<team>)"` can fail with
# "no identity found" even though `security find-identity` lists the exact
# same string — a name-lookup/encoding mismatch inside the Security framework
# that shows up on some keychains when the name has non-ASCII characters.
# Signing by the certificate's SHA-1 hash sidesteps the name lookup entirely.
# Team id spelled out: just 1.58 evaluates backticks without the exports
# above, so "$APPLE_TEAM_ID" was unbound and sign_id came out empty.
sign_id := `security find-identity -v -p codesigning | grep "Developer ID Application" | grep "9QY36KZ8JP" | head -1 | awk '{print $2}'`
# The local beta is signed with a personal Apple Development identity: enough
# for macOS to grant notifications / login items (an ad-hoc bundle is refused
# outright), no notarization. BURROW_BETA_SIGN overrides (a SHA-1 or a name).
beta_sign_id := env_var_or_default("BURROW_BETA_SIGN", `security find-identity -v -p codesigning | grep "Apple Development: jiri.burdych@icloud.com" | head -1 | awk '{print $2}'`)

# GitHub repo hosting releases + the updater manifest (latest.json).
# Must match updateRepo in src-wails/updater.go.
repo := "JBurdik/burrow-wails"

# Current app version, read live from src-wails/build/config.yml (`info.version`,
# single source of truth; `just bump` rewrites package.json + version.go to match).
version := `sed -n 's/^  version: "\(.*\)".*/\1/p' src-wails/build/config.yml 2>/dev/null || echo 0.0.0`

app     := "src-wails/build/bin/Burrow.app"
tarball := "src-wails/build/bin/Burrow.app.tar.gz"
dmg     := "src-wails/build/bin/Burrow_" + version + "_aarch64.dmg"

# List recipes
default:
    @just --list

# Print the current version
version:
    @echo "{{version}}"

# Show where the built artifacts are
where:
    @echo "app: {{app}}"
    @echo "dmg: {{dmg}}"
    @echo "tar: {{tarball}}"

# ── dev ───────────────────────────────────────────────────────────────────────

# Native SwiftUI iOS app (ios/): development-signed IPA, served by the core at https://<mac>.ts.net/ios
ios-native:
    ios/release.sh

# Native dev window (hot-reload)
dev:
    cd src-wails && BURROW_DATA_SUFFIX="${BURROW_DATA_SUFFIX:-dev}" wails3 task dev

# Native dev window with Wails' built-in MCP server (127.0.0.1:9099/mcp) so an
# agent can drive the running app: windows, DOM, JS eval, clicks, keys.
# `claude mcp add --transport http burrow-app http://127.0.0.1:9099/mcp`
dev-mcp:
    WAILS_MCP=1 just dev

# Build the pinned libghostty-vt static lib for burrow-daemon's `vt` tag
# (docs/plans/010-server-side-vt.md) into src-wails/third_party/ (gitignored).
# Needs zig 0.17+ (ZIG=/path/to/zig to override) and cmake. Once per bump.
libghostty:
    #!/usr/bin/env bash
    set -euo pipefail
    zig="${ZIG:-zig}"
    "$zig" version | grep -qE '^0\.(1[7-9]|[2-9][0-9])' || { echo "need zig >= 0.17 (got $("$zig" version)); set ZIG=" >&2; exit 1; }
    src="${XDG_CACHE_HOME:-$HOME/.cache}/burrow-vt/go-libghostty"
    [ -d "$src" ] || git clone -q https://tangled.org/mitchellh.com/go-libghostty "$src"
    # Pin = the go.mod pseudo-version's commit; bump both together.
    git -C "$src" fetch -q origin && git -C "$src" checkout -q df1957cbff56
    PATH="$(dirname "$(command -v "$zig")"):$PATH" cmake -S "$src" -B "$src/build" -DCMAKE_BUILD_TYPE=Release >/dev/null
    PATH="$(dirname "$(command -v "$zig")"):$PATH" cmake --build "$src/build"
    out="$PWD/src-wails/third_party/libghostty-vt/aarch64-macos"
    rm -rf "$out" && mkdir -p "$out"
    cp -R "$src/build/_deps/ghostty-src/zig-out/"{include,lib,share} "$out/"
    rm -f "$out"/lib/*.dylib
    sed -i '' "s|^prefix=.*|prefix=$out|" "$out"/share/pkgconfig/*.pc
    echo "libghostty-vt → $out"

# Frontend only, in the browser (no Wails backend)
web:
    pnpm dev

# Type-check frontend + backend, run tests. No bundle.
#
# `pnpm test` belongs here, not only in a habit: there is no CI workflow in
# this repo, so a vitest that nobody runs guards nothing — and one of them,
# src/lib/wailsCompat/commandSurface.test.ts, is the only thing stopping an
# invoke("…") for a command the backend does not know from shipping as a
# runtime rejection in whatever corner of the UI calls it.
check:
    pnpm vue-tsc --noEmit
    pnpm test
    cd src-wails && go vet ./... && go build ./... && go test ./...

# Probe a running core's chat wire: subscribe, send one probe message to chat
# ID, print splice / tail / rev timings. `just probe-chat 42 --suffix dev`.
[positional-arguments]
probe-chat *ARGS:
    node scripts/probe-chat.mjs "$@"

# End-to-end smoke of the phone's remote path over loopback: pair → ticket →
# /v2/ws → calls → events + resume → revoke.
smoke-remote:
    cd src-wails && go test -race -count=1 -run '^TestRemoteSmoke$' .

# ── beta (local-only, never signed/notarized/released) ─────────────────────────

# Build a local beta bundle: purple title bar + purple icon, own bundle id so
# it can sit next to the real Burrow.app in /Applications without colliding.
# Signed with beta_sign_id (Apple Development), never notarized, tagged or
# pushed — this Mac only.
build-beta:
    #!/usr/bin/env bash
    set -euo pipefail
    ROOT="$(pwd)"
    git diff --quiet -- src-wails/build/appicon.png || { echo "❌ src-wails/build/appicon.png has uncommitted changes — commit or stash first"; exit 1; }
    cp src-wails/build/appicon-beta.png src-wails/build/appicon.png
    trap 'git -C "$ROOT" checkout -- src-wails/build/appicon.png' EXIT
    VITE_APP_CHANNEL=beta just build-web
    just build-mobile
    cd src-wails
    wails3 task package CHANNEL=beta
    rm -rf "build/bin/Burrow Beta.app"
    mv build/bin/Burrow.app "build/bin/Burrow Beta.app"
    /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.agenticide.wails.beta" "build/bin/Burrow Beta.app/Contents/Info.plist"
    /usr/libexec/PlistBuddy -c "Set :CFBundleName Burrow Beta" "build/bin/Burrow Beta.app/Contents/Info.plist"
    ID="{{beta_sign_id}}"
    if [ -n "$ID" ]; then
      # Inner binaries first, then the bundle (it seals the Info.plist edits above).
      for bin in burrow-daemon burrow-mcp burrow-fm Burrow; do
        codesign --force --sign "$ID" "build/bin/Burrow Beta.app/Contents/MacOS/$bin"
      done
      codesign --force --sign "$ID" "build/bin/Burrow Beta.app"
      codesign --verify --deep --strict "build/bin/Burrow Beta.app"
      echo "signed with: $(codesign -dv "build/bin/Burrow Beta.app" 2>&1 | sed -n 's/^Authority=//p' | head -1)"
    else
      echo "⚠️  no Apple Development identity found: beta stays ad-hoc (no notifications / login item)"
    fi
    echo "built: src-wails/build/bin/Burrow Beta.app"

# Build + install the beta locally on this Mac (personal signature, not released).
beta: build-beta
    #!/usr/bin/env bash
    set -euo pipefail
    # Stop the running beta (UI, then core) before swapping the bundle: a core
    # that sees its binary change restarts itself while the new UI starts its
    # own, and the two race over the tray panel. Same as tray → Quit.
    osascript -e 'quit app id "com.agenticide.wails.beta"' 2>/dev/null || true
    core="Burrow Beta.app/Contents/MacOS/Burrow --core"
    pkill -TERM -f "$core" || true
    for _ in $(seq 50); do pgrep -f "$core" >/dev/null || break; sleep 0.2; done
    rm -rf "/Applications/Burrow Beta.app"
    cp -R "src-wails/build/bin/Burrow Beta.app" /Applications/
    open "/Applications/Burrow Beta.app"
    echo "installed: /Applications/Burrow Beta.app"

# ── build ─────────────────────────────────────────────────────────────────────

# Frontend production build, copied into src-wails/frontend/dist for the embed.
build-web:
    pnpm build
    rm -rf src-wails/frontend/dist
    cp -R dist src-wails/frontend/dist

# Mobile remote/PWA bundle -> src-wails/dist-mobile/app, //go:embed-ed by
# httpserver.go and served at / when remote access is on.
build-mobile:
    pnpm build:mobile

# Headless remote server for an SSH-accessible development machine. It still
# binds only to remote loopback; reach it through an SSH tunnel, never a LAN
# listener or public port.
build-server:
    cd src-wails && go build -tags headless -o build/bin/burrow-server .

# Full unsigned build: frontend + app bundle + the sidecar binaries inside it
# (burrow-daemon holds the PTYs; burrow-mcp serves the control verbs to agent
# clients that speak MCP).
# Compile + bundle is src-wails/Taskfile.yml's `package` task.
build: build-web build-mobile
    cd src-wails && wails3 task package
    @echo "built: {{app}}"

# Codesign the bundle with the Developer ID identity + hardened runtime.
# Inner binaries first, then the bundle (deep signing alone leaves the nested
# daemon unsigned in a way notarization rejects).
sign:
    #!/usr/bin/env bash
    set -euo pipefail
    ID="{{sign_id}}"
    ENT="src-wails/build/darwin/entitlements.plist"
    for bin in burrow-daemon burrow-mcp burrow-fm Burrow; do
      codesign --force --timestamp --options runtime --entitlements "$ENT" \
               --sign "$ID" "{{app}}/Contents/MacOS/$bin"
    done
    codesign --force --timestamp --options runtime --entitlements "$ENT" \
             --sign "$ID" "{{app}}"
    codesign --verify --deep --strict --verbose=2 "{{app}}"
    echo "signed: $ID"

# Fail loudly unless every Mach-O in the bundle carries a Developer ID
# signature with a hardened runtime. A running `wails3 dev` writes its own
# adhoc-signed binary over build/bin, so a bundle that passed `just sign`
# minutes ago can silently regress — Apple rejects it 5 minutes later with
# "not signed with a valid Developer ID certificate".
assert-signed:
    #!/usr/bin/env bash
    set -euo pipefail
    for bin in Burrow burrow-daemon burrow-mcp burrow-fm; do
      out="$(codesign -dv "{{app}}/Contents/MacOS/$bin" 2>&1)"
      grep -q "TeamIdentifier={{APPLE_TEAM_ID}}" <<<"$out" \
        || { echo "❌ $bin is not signed by team {{APPLE_TEAM_ID}} (is 'wails3 dev' running and overwriting build/bin?) — run 'just sign'"; exit 1; }
      grep -q "flags=.*runtime" <<<"$out" \
        || { echo "❌ $bin has no hardened runtime — run 'just sign'"; exit 1; }
    done
    codesign --verify --deep --strict "{{app}}"
    echo "signature check: ✓ Developer ID + hardened runtime"

# Notarize + staple the .app (submits a zip; the ticket is stapled to the app).
notarize-app: assert-signed
    #!/usr/bin/env bash
    set -euo pipefail
    ZIP="src-wails/build/bin/Burrow-notarize.zip"
    ditto -c -k --keepParent "{{app}}" "$ZIP"
    xcrun notarytool submit "$ZIP" --keychain-profile "{{profile}}" --wait
    xcrun stapler staple "{{app}}"
    rm -f "$ZIP"

# Build the .dmg from the (already signed + stapled) app.
dmg:
    #!/usr/bin/env bash
    set -euo pipefail
    STAGE="src-wails/build/bin/dmg-staging"
    rm -rf "$STAGE" "{{dmg}}"
    mkdir -p "$STAGE"
    cp -R "{{app}}" "$STAGE/"
    ln -s /Applications "$STAGE/Applications"
    hdiutil create -volname "Burrow" -srcfolder "$STAGE" -ov -format UDZO "{{dmg}}"
    rm -rf "$STAGE"
    # The dmg needs its own Developer ID signature, not just a notarization
    # ticket: Gatekeeper checks the disk image itself on download, and an
    # unsigned one is rejected with "no usable signature" even when stapled.
    codesign --force --timestamp --sign "{{sign_id}}" "{{dmg}}"
    echo "dmg: {{dmg}} (signed)"

# Notarize + staple the .dmg (Gatekeeper checks the dmg itself on download,
# so it needs its own ticket even though the app inside is already stapled).
notarize-dmg:
    xcrun notarytool submit "{{dmg}}" --keychain-profile "{{profile}}" --wait
    xcrun stapler staple "{{dmg}}"

# Pack the updater artifacts: Burrow.app.tar.gz + latest.json (with the sha256
# the in-app updater checks before installing — see src-wails/updater.go).
pack notes="": assert-signed
    #!/usr/bin/env bash
    set -euo pipefail
    [ -d "{{app}}" ] || { echo "❌ {{app}} missing — run 'just build' first"; exit 1; }
    rm -f "{{tarball}}"
    tar -czf "{{tarball}}" -C "$(dirname "{{app}}")" "$(basename "{{app}}")"
    VERIFY_DIR="$(mktemp -d)"
    trap 'rm -rf "$VERIFY_DIR"' EXIT
    tar -xzf "{{tarball}}" -C "$VERIFY_DIR"
    codesign --verify --deep --strict "$VERIFY_DIR/Burrow.app"
    SUM="$(shasum -a 256 "{{tarball}}" | awk '{print $1}')"
    NOTES={{quote(notes)}}
    [ -n "$NOTES" ] || NOTES="$(git log --pretty=format:'- %s' "$(git describe --tags --abbrev=0 2>/dev/null || git rev-list --max-parents=0 HEAD)..HEAD" 2>/dev/null | grep -v '^- release v' | head -30 || echo '- Maintenance release')"
    node -e '
      const fs = require("fs");
      const [version, sum, repo, notes] = process.argv.slice(1);
      fs.writeFileSync("src-wails/build/bin/latest.json", JSON.stringify({
        version,
        notes,
        pub_date: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
        platforms: {
          "darwin-aarch64": {
            url: `https://github.com/${repo}/releases/download/v${version}/Burrow.app.tar.gz`,
            sha256: sum,
          },
        },
      }, null, 2) + "\n");
    ' "{{version}}" "$SUM" "{{repo}}" "$NOTES"
    echo "packed: {{tarball}} (sha256 $SUM) + latest.json"

# ── release ───────────────────────────────────────────────────────────────────

# Bump the version in lockstep across build/config.yml, package.json and
# src-wails/version.go.  Usage:  just bump [patch|minor|major]
# Prints the new version on stdout (consumed by `release`).
bump level="patch":
    #!/usr/bin/env bash
    set -euo pipefail
    node -e '
      const fs = require("fs");
      const lvl = process.argv[1] || "patch";
      const confPath = "src-wails/build/config.yml";
      const conf = fs.readFileSync(confPath, "utf8");
      const re = /^(  version: ")([^"]*)(")/m;
      let [a, b, c] = conf.match(re)[2].split(".").map(Number);
      if (lvl === "major") { a++; b = 0; c = 0; }
      else if (lvl === "minor") { b++; c = 0; }
      else { c++; }
      const v = `${a}.${b}.${c}`;
      fs.writeFileSync(confPath, conf.replace(re, `$1${v}$3`));
      const pkgPath = "package.json";
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      pkg.version = v;
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
      const goPath = "src-wails/version.go";
      const go = fs.readFileSync(goPath, "utf8")
        .replace(/const appVersion = "[^"]*"/, `const appVersion = "${v}"`);
      fs.writeFileSync(goPath, go);
      console.error(`bumped ${lvl}: ${v}`);
      process.stdout.write(v);
    ' {{level}}

# Cut a full release: bump → build → sign → notarize app → dmg → pack updater
# artifacts → commit + tag + push → publish the GitHub release. The updater
# endpoint (releases/latest/download/latest.json) always serves the newest one.
# Usage:  just release           (patch bump)
#         just release minor
release level="patch":
    #!/usr/bin/env bash
    set -euo pipefail
    command -v gh >/dev/null || { echo "❌ gh CLI not found (brew install gh)"; exit 1; }
    security find-generic-password -s BURROW_NOTARY_PWD >/dev/null 2>&1 \
      || { echo "❌ BURROW_NOTARY_PWD missing from the Keychain — run 'just notary-creds <pwd>'"; exit 1; }
    git diff --quiet || { echo "❌ working tree dirty — commit or stash first"; exit 1; }

    NEW="$(just bump {{level}})"
    TAG="v$NEW"
    echo "▶ releasing $TAG"

    NOTES="$(git log --pretty=format:'- %s' "$(git describe --tags --abbrev=0 2>/dev/null || git rev-list --max-parents=0 HEAD)..HEAD" 2>/dev/null | grep -v '^- release v' | head -30 || echo '- Maintenance release')"

    just build
    just sign
    just notarize-app
    just dmg
    just notarize-dmg
    just pack "$NOTES"

    DMG="src-wails/build/bin/Burrow_${NEW}_aarch64.dmg"
    [ -f "$DMG" ] || { echo "❌ dmg not found: $DMG"; exit 1; }

    git add package.json src-wails/build/config.yml src-wails/version.go
    git commit -m "release $TAG"
    git tag "$TAG"
    git push origin HEAD
    git push origin "$TAG"

    gh release create "$TAG" \
        "$DMG" "{{tarball}}" src-wails/build/bin/latest.json \
        --repo "{{repo}}" --title "$TAG" --notes "$NOTES" --latest

    just brew-cask "$NEW" "$DMG" || echo "⚠️  Homebrew cask not updated — rerun: just brew-cask $NEW"

    echo "✅ released $TAG → https://github.com/{{repo}}/releases/tag/$TAG"
    echo "   in-app updater will pick it up on the next check."

# Write Casks/burrow-ide.rb in the Homebrew tap for a published release (no clone:
# GitHub contents API). Without a local dmg it downloads the release's one for the sha.
# Install: brew install --cask jburdik/tap/burrow-ide
brew-cask ver=version dmg_path="":
    #!/usr/bin/env bash
    set -euo pipefail
    TAP="JBurdik/homebrew-tap"; FILE="Casks/burrow-ide.rb"
    DMG="{{dmg_path}}"
    if [ -z "$DMG" ]; then
        TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
        gh release download "v{{ver}}" --repo "{{repo}}" --pattern "Burrow_{{ver}}_aarch64.dmg" --dir "$TMP"
        DMG="$TMP/Burrow_{{ver}}_aarch64.dmg"
    fi
    SHA="$(shasum -a 256 "$DMG" | awk '{print $1}')"
    BODY="$(cat <<EOF
    cask "burrow-ide" do
      version "{{ver}}"
      sha256 "$SHA"

      url "https://github.com/{{repo}}/releases/download/v#{version}/Burrow_#{version}_aarch64.dmg"
      name "Burrow"
      desc "Multi-workspace IDE shell for running AI coding agents side by side"
      homepage "https://github.com/{{repo}}"

      # The app updates itself (src-wails/updater.go); brew must not fight it.
      auto_updates true
      depends_on arch: :arm64
      depends_on macos: ">= :monterey"

      app "Burrow.app"
    end
    EOF
    )"
    OLD_SHA="$(gh api "repos/$TAP/contents/$FILE" --jq .sha 2>/dev/null || true)"
    gh api -X PUT "repos/$TAP/contents/$FILE" \
        -f message="burrow-ide {{ver}}" \
        -f content="$(printf '%s\n' "$BODY" | sed 's/^    //' | base64)" \
        ${OLD_SHA:+-f sha="$OLD_SHA"} --jq .commit.html_url
    echo "🍺 cask burrow-ide {{ver}} → $TAP"

# ── verification ──────────────────────────────────────────────────────────────

# Full signing/notarization/Gatekeeper check on the .app and .dmg.
verify:
    #!/usr/bin/env bash
    set -uo pipefail
    hr(){ printf '\n==== %s ====\n' "$1"; }
    hr "codesign --verify (deep, strict)"
    codesign --verify --deep --strict --verbose=2 "{{app}}" 2>&1 | tail -2
    hr "signature + hardened runtime"
    codesign -dvvv "{{app}}" 2>&1 | grep -E "Authority=|TeamIdentifier=|flags=|Runtime Version" | head
    hr "nested binaries"
    for b in Burrow burrow-daemon burrow-mcp burrow-fm; do
      printf '%-14s ' "$b"; codesign --verify --strict "{{app}}/Contents/MacOS/$b" && echo ok
    done
    hr "Gatekeeper — app (exec)"
    spctl -a -vvv -t exec "{{app}}" 2>&1 | head -3
    hr "Gatekeeper — dmg (install)"
    spctl -a -vvv -t install "{{dmg}}" 2>&1 | head -2
    hr "staple tickets"
    xcrun stapler validate "{{app}}" 2>&1 | tail -1
    xcrun stapler validate "{{dmg}}" 2>&1 | tail -1
    hr "quarantine-sim (a downloaded copy)"
    T=$(mktemp -d); cp -R "{{app}}" "$T/"; xattr -w com.apple.quarantine "0083;0;Safari;" "$T/Burrow.app"
    spctl -a -vvv -t exec "$T/Burrow.app" 2>&1 | head -2; rm -rf "$T"

# One-time: store the app-specific password in the Keychain + notarytool profile.
#   just notary-creds 'xxxx-xxxx-xxxx-xxxx'
notary-creds password:
    security add-generic-password -s BURROW_NOTARY_PWD -a "{{APPLE_ID}}" -w "{{password}}" -U
    xcrun notarytool store-credentials "{{profile}}" \
        --apple-id "{{APPLE_ID}}" --team-id "{{APPLE_TEAM_ID}}" --password "{{password}}"

# Native iOS shell (src-ios/, Wails v3): the phone bundle in a WebView, signed
# with the team's wildcard dev profile and installed on the iPhone (wireless ok).
# Override: just ios IOS_DEVICE=<udid> (xcrun devicectl list devices).
ios_identity := "DF4CCBA4F69D30AC9FB6A092DB5AB32217DEFDF7"
ios_profile := env_var('HOME') + "/Library/Developer/Xcode/UserData/Provisioning Profiles/676ff5a2-9942-40d8-95ed-5dcfbdb5f1d4.mobileprovision"
IOS_DEVICE := "00008140-000E253124A2201C"
ios:
    # The shell embeds its own copy of the phone bundle (src-ios/frontend/dist,
    # gitignored): rebuild it first, or the app ships whatever was copied last.
    just build-mobile
    rm -rf src-ios/frontend/dist
    cp -R src-wails/dist-mobile/app src-ios/frontend/dist
    cp src-ios/frontend/dist/mobile.html src-ios/frontend/dist/index.html
    cd src-ios && PATH="$HOME/go/bin:$PATH" wails3 task ios:package IOS_PLATFORM=device CODESIGN_IDENTITY={{ios_identity}} PROVISIONING_PROFILE="{{ios_profile}}"
    xcrun devicectl device install app --device {{IOS_DEVICE}} src-ios/bin/burrow-ios.app
    xcrun devicectl device process launch --device {{IOS_DEVICE}} com.jburdik.burrow.ios
