# Headless Testing & QA Guide (Ubuntu Server & CI)

All automated tests for **AI-to-EPUB** are designed to run 100% from the command line on a headless Ubuntu Server (no desktop GUI required) as well as inside GitHub Actions CI.

## 1. Ubuntu Server Toolchain Setup

### One-Time System Dependencies (`sudo`)
```bash
sudo apt-get update && sudo apt-get install -y \
  acl unzip zip xvfb calibre \
  libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 \
  libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
  libgbm1 libasound2t64 libpango-1.0-0 libcairo2 libpulse0 libxcursor1 \
  libxi6 libxtst6 libgtk-3-0t64 libglu1-mesa libx11-6 libx11-xcb1 \
  libxcb1 libxext6 libxrender1 libfontconfig1 \
  fonts-liberation fonts-dejavu-core fonts-noto-core && \
sudo usermod -aG kvm "$USER" && \
sudo setfacl -m "u:${USER}:rw" /dev/kvm
```

### User-Space Toolchains (No `sudo` Required)
```bash
bash scripts/bootstrap-ubuntu-user.sh
source scripts/env.sh
npm install
npx playwright install chromium
```

This installs and configures:
- **Node.js 22 LTS** (`~/.local/node`)
- **Eclipse Temurin OpenJDK 21** (`~/.local/jdk-21`)
- **W3C EPUBCheck 5.x** (`~/.local/epubcheck` + `~/.local/bin/epubcheck`)
- **Android SDK Command-Line Tools**, Platform-Tools (`adb`), Android 35 SDK & Build-Tools, Android Emulator, and headless KVM AVD `ai2epub_headless_api35` (`~/Android/Sdk`)
- Persistent Android Release Signing Keystore (`~/.config/ai2epub/release-keystore.jks`, excluded from Git)

---

## 2. Running Test Suites

```bash
source scripts/env.sh

# 1. Unit & integration tests (Vitest)
npm run test

# 2. Universal EPUB 3 validation & cross-reader rendering (EPUBCheck + Calibre + Playwright E-Ink & epub.js)
npm run test:epub

# 3. Headless Browser E2E (22 scenarios under /AI2Epub/ subpath + Pixel 7 mobile responsive suite)
npm run build:web
npm run test:e2e:headless

# 4. Headless KVM Android Emulator E2E (APK install, WebView launch, Keystore AES-GCM, SQLite persistence, FileProvider URI & Kindle/Kobo intents)
npm run test:android:e2e

# 5. Optional live-provider smoke test (disabled by default to protect API credits)
AI2EPUB_LIVE_SMOKE=1 GEMINI_TEST_API_KEY="your-key" npm run test:live-smoke
```

## 3. Emulator vs. Physical Android Device Verification

- **Verified Automatically on Headless KVM Emulator (`npm run test:android:e2e`):**
  - Signed Release APK installability & launch on Android 15 (API 35)
  - Capacitor WebView boot, unified version alignment, and native platform detection
  - Multi-key `AndroidKeyStore` AES-256-GCM encryption/decryption (zero plaintext leakage)
  - Native SQLite WAL conversation/message persistence across process restart & full-text search
  - Multi-edition EPUB binary storage with byte-for-byte Edition 1 immutability
  - `FileProvider` `content://` URI creation, `application/epub+zip` MIME type resolution, `ContentResolver` binary readback, `FLAG_GRANT_READ_URI_PERMISSION`, and intent construction/fallback behavior when third-party reader apps are absent
  - Clean `logcat` audit (zero fatal exceptions) and guaranteed emulator teardown via `trap`
- **Requires Physical Android Device with Installed Reader Apps:**
  - Confirming that the proprietary **Amazon Kindle Android app** (`com.amazon.kindle`) and **Kobo Android app** (`com.kobobooks.android`) complete final library import and cloud sync on your device, plus inspecting rendering directly on physical **Kindle Paperwhite** and **Kobo** e-ink hardware.
