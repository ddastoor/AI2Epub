#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${SCRIPT_DIR}/env.sh"

cd "${REPO_ROOT}"

echo "[build:android] Building web bundle and syncing Capacitor Android assets..."
npm run build:web
npx cap sync android

VERSION="$(node -p "require('./package.json').version")"
mkdir -p "${REPO_ROOT}/artifacts"

echo "[build:android] Compiling signed Release APK & Debug APK for AI-to-EPUB v${VERSION}..."
cd "${REPO_ROOT}/android"
./gradlew :app:assembleRelease :app:assembleDebug :app:assembleDebugAndroidTest --no-daemon

RELEASE_APK_SIGNED="${REPO_ROOT}/android/app/build/outputs/apk/release/app-release.apk"
RELEASE_APK_UNSIGNED="${REPO_ROOT}/android/app/build/outputs/apk/release/app-release-unsigned.apk"
TARGET_APK="${REPO_ROOT}/artifacts/AI-to-EPUB-v${VERSION}.apk"

if [ -f "${RELEASE_APK_SIGNED}" ]; then
  cp "${RELEASE_APK_SIGNED}" "${TARGET_APK}"
elif [ -f "${RELEASE_APK_UNSIGNED}" ]; then
  echo "[build:android] WARNING: Release signing config not detected; unsigned APK produced."
  cp "${RELEASE_APK_UNSIGNED}" "${TARGET_APK}"
else
  echo "[build:android] ERROR: Release APK not found!"
  exit 1
fi

sha256sum "${TARGET_APK}" > "${TARGET_APK}.sha256"

# Verify APK signature if apksigner is available
APKSIGNER="${ANDROID_HOME}/build-tools/35.0.0/apksigner"
if [ -x "${APKSIGNER}" ] && [ -f "${RELEASE_APK_SIGNED}" ]; then
  "${APKSIGNER}" verify --print-certs "${TARGET_APK}" | head -n 6
fi

echo "[build:android] Built ${TARGET_APK} ($(du -h "${TARGET_APK}" | cut -f1))"
