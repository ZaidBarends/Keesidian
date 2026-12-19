#!/usr/bin/env bash
# Builds the web app for Android, bundles it into the APK and writes ../dist/Keesidian.apk
# Usage: ./build-apk.sh [--skip-web]
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
WWW="$HERE/app/src/main/assets/www"

if [[ "${1:-}" != "--skip-web" ]]; then
  echo "==> Building web app (build:android)"
  (cd "$ROOT/web" && npm run build:android)
fi
[[ -f "$ROOT/web/dist-android/index.html" ]] || { echo "web/dist-android/index.html missing" >&2; exit 1; }

echo "==> Copying web build to assets/www"
rm -rf "$WWW" && mkdir -p "$WWW"
cp -r "$ROOT/web/dist-android/." "$WWW/"

echo "==> Gradle assembleDebug"
(cd "$HERE" && ./gradlew assembleDebug --no-daemon)

mkdir -p "$ROOT/dist"
cp "$HERE/app/build/outputs/apk/debug/app-debug.apk" "$ROOT/dist/Keesidian.apk"
echo "==> APK: $ROOT/dist/Keesidian.apk"
