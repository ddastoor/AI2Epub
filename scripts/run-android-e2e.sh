#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${SCRIPT_DIR}/env.sh"

AVD_NAME="${ANDROID_AVD_NAME:-ai2epub_headless_api35}"
EMULATOR_PORT="${ANDROID_EMULATOR_PORT:-5554}"
SERIAL="emulator-${EMULATOR_PORT}"
EMULATOR_PID=""
LOG_DIR="${REPO_ROOT}/test-results/android"
mkdir -p "${LOG_DIR}"

cleanup() {
  echo "[android:e2e] Cleaning up headless Android emulator (${SERIAL})..."
  adb -s "${SERIAL}" emu kill >/dev/null 2>&1 || true
  if [ -n "${EMULATOR_PID}" ] && kill -0 "${EMULATOR_PID}" 2>/dev/null; then
    kill "${EMULATOR_PID}" >/dev/null 2>&1 || true
    sleep 2
    kill -9 "${EMULATOR_PID}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

cd "${REPO_ROOT}"

# Build web + sync Android assets + build APKs first
npm run build:android

# Verify KVM status cleanly
ACCEL_ARGS=()
if [ -r /dev/kvm ] && [ -w /dev/kvm ]; then
  echo "[android:e2e] KVM hardware acceleration available (/dev/kvm rw)."
else
  echo "[android:e2e] WARNING: /dev/kvm not writable; falling back to software emulation."
  ACCEL_ARGS+=(-accel off)
fi

# Start headless Android emulator (no desktop GUI required)
echo "[android:e2e] Booting headless AVD '${AVD_NAME}' on ${SERIAL}..."
adb start-server >/dev/null 2>&1 || true
emulator -avd "${AVD_NAME}" \
  -port "${EMULATOR_PORT}" \
  -no-window \
  -no-audio \
  -no-boot-anim \
  -no-snapshot-save \
  -gpu swiftshader_indirect \
  "${ACCEL_ARGS[@]}" \
  > "${LOG_DIR}/emulator.log" 2>&1 &
EMULATOR_PID=$!

# Wait for boot completion (max 180s)
echo "[android:e2e] Waiting for Android boot completion..."
adb -s "${SERIAL}" wait-for-device
BOOT_TIMEOUT=180
ELAPSED=0
until [ "$(adb -s "${SERIAL}" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
  if ! kill -0 "${EMULATOR_PID}" 2>/dev/null; then
    echo "[android:e2e] ERROR: Emulator exited unexpectedly. Last 40 log lines:"
    tail -n 40 "${LOG_DIR}/emulator.log" || true
    exit 1
  fi
  if [ "${ELAPSED}" -ge "${BOOT_TIMEOUT}" ]; then
    echo "[android:e2e] ERROR: Timed out waiting for emulator boot."
    exit 1
  fi
  sleep 2
  ELAPSED=$((ELAPSED + 2))
done

# Disable animations for deterministic UI testing
adb -s "${SERIAL}" shell settings put global window_animation_scale 0 || true
adb -s "${SERIAL}" shell settings put global transition_animation_scale 0 || true
adb -s "${SERIAL}" shell settings put global animator_duration_scale 0 || true
adb -s "${SERIAL}" logcat -c || true

echo "[android:e2e] Emulator booted in ${ELAPSED}s. Installing Release APK to verify installability and unified version..."
adb -s "${SERIAL}" uninstall com.ddastoor.ai2epub >/dev/null 2>&1 || true
adb -s "${SERIAL}" uninstall com.ddastoor.ai2epub.test >/dev/null 2>&1 || true
VERSION="$(node -p "require('./package.json').version")"
adb -s "${SERIAL}" install -r "${REPO_ROOT}/artifacts/AI-to-EPUB-v${VERSION}.apk"
INSTALLED_VER="$(adb -s "${SERIAL}" shell dumpsys package com.ddastoor.ai2epub | grep -m1 'versionName=' | tr -d '\r ')"
echo "[android:e2e] Installed APK metadata: ${INSTALLED_VER}"
if [[ "${INSTALLED_VER}" != *"versionName=${VERSION}"* ]]; then
  echo "[android:e2e] ERROR: Installed APK version mismatch! Expected versionName=${VERSION}, got ${INSTALLED_VER}"
  exit 1
fi
adb -s "${SERIAL}" shell am start -n com.ddastoor.ai2epub/.MainActivity
sleep 3
adb -s "${SERIAL}" shell am force-stop com.ddastoor.ai2epub
adb -s "${SERIAL}" uninstall com.ddastoor.ai2epub >/dev/null 2>&1 || true

echo "[android:e2e] Installing Debug + AndroidTest APKs and executing instrumentation & UI Automator E2E suite..."
adb -s "${SERIAL}" install -r "${REPO_ROOT}/android/app/build/outputs/apk/debug/app-debug.apk"
adb -s "${SERIAL}" install -r "${REPO_ROOT}/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"

INSTR_OUTPUT="$(adb -s "${SERIAL}" shell am instrument -w -e class com.ddastoor.ai2epub.Ai2EpubAndroidE2ETest com.ddastoor.ai2epub.test/androidx.test.runner.AndroidJUnitRunner 2>&1)"
echo "${INSTR_OUTPUT}" | tee "${LOG_DIR}/instrumentation.txt"

adb -s "${SERIAL}" uninstall com.ddastoor.ai2epub >/dev/null 2>&1 || true
adb -s "${SERIAL}" uninstall com.ddastoor.ai2epub.test >/dev/null 2>&1 || true

if ! echo "${INSTR_OUTPUT}" | grep -q "OK (4 tests)"; then
  echo "[android:e2e] ERROR: Android instrumentation E2E suite did not pass all 4 tests!"
  adb -s "${SERIAL}" logcat -d > "${LOG_DIR}/logcat.txt" || true
  exit 1
fi

# Check logcat for fatal crashes in our package
adb -s "${SERIAL}" logcat -d > "${LOG_DIR}/logcat.txt" || true
if grep -q "FATAL EXCEPTION.*com.ddastoor.ai2epub" "${LOG_DIR}/logcat.txt"; then
  echo "[android:e2e] ERROR: Fatal Android crash detected in logcat!"
  grep -A 25 "FATAL EXCEPTION" "${LOG_DIR}/logcat.txt"
  exit 1
fi

echo "[android:e2e] All headless Android emulator E2E checks passed cleanly!"
