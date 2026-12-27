#!/usr/bin/env bash
# Build the macOS disk image with hdiutil (no Finder scripting needed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/src-tauri/target/release/bundle/macos/DOEsmith.app"
VERSION="$(node -p "require('$ROOT/package.json').version")"
ARCH="$(uname -m)"
OUT="$ROOT/src-tauri/target/release/bundle/dmg/DOEsmith_${VERSION}_${ARCH}.dmg"
[ -d "$APP" ] || { echo "Missing $APP. Run: npx tauri build --bundles app"; exit 1; }
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -R "$APP" "$STAGE/"
# Seal the whole app with an ad hoc signature. Without it macOS calls a downloaded app "damaged" and offers no way to open it.
SEALED="$STAGE/$(basename "$APP")"
codesign --force --sign - "$SEALED"
codesign --verify --deep --strict "$SEALED"
ln -s /Applications "$STAGE/Applications"
mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
# hdiutil sometimes fails with "Resource busy" on build machines: try again
for i in 1 2 3 4 5; do
  if hdiutil create -volname "DOEsmith" -srcfolder "$STAGE" -ov -format UDZO "$OUT"; then break; fi
  [ "$i" = 5 ] && exit 1
  sleep $((i * 5))
done
echo "$OUT"
