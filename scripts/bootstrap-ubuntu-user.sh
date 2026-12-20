#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${SCRIPT_DIR}/env.sh"

mkdir -p "${AI2EPUB_LOCAL_ROOT}/bin" "${ANDROID_HOME}/cmdline-tools" "${HOME}/.config/ai2epub" "${HOME}/.android/avd"
TMP_DL="$(mktemp -d)"
cleanup() { rm -rf "${TMP_DL}"; }
trap cleanup EXIT

log() { printf '\n[bootstrap] %s\n' "$*"; }

# 1. Node.js 22 LTS (linux-x64)
if [ ! -x "${NODE_HOME}/bin/node" ]; then
  log "Installing Node.js 22 LTS into ${NODE_HOME}..."
  NODE_VERSION="$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c '
import json, sys
for entry in json.load(sys.stdin):
    if entry["version"].startswith("v22."):
        print(entry["version"])
        break
')"
  NODE_TAR="node-${NODE_VERSION}-linux-x64.tar.xz"
  curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/${NODE_TAR}" -o "${TMP_DL}/${NODE_TAR}"
  rm -rf "${NODE_HOME}"
  mkdir -p "${NODE_HOME}"
  tar -xJf "${TMP_DL}/${NODE_TAR}" -C "${NODE_HOME}" --strip-components=1
fi
log "Node version: $("${NODE_HOME}/bin/node" -v), npm: $("${NODE_HOME}/bin/npm" -v)"

# 2. Eclipse Temurin OpenJDK 21 (linux-x64)
if [ ! -x "${JAVA_HOME}/bin/java" ]; then
  log "Installing Eclipse Temurin OpenJDK 21 into ${JAVA_HOME}..."
  curl -fsSL "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse" -o "${TMP_DL}/jdk21.tar.gz"
  rm -rf "${JAVA_HOME}"
  mkdir -p "${JAVA_HOME}"
  tar -xzf "${TMP_DL}/jdk21.tar.gz" -C "${JAVA_HOME}" --strip-components=1
fi
log "Java version: $("${JAVA_HOME}/bin/java" -version 2>&1 | head -n 1)"

# 3. W3C EPUBCheck (latest 5.x release)
if [ ! -f "${EPUBCHECK_HOME}/epubcheck.jar" ]; then
  log "Installing W3C EPUBCheck into ${EPUBCHECK_HOME}..."
  EPUBCHECK_URL="$(curl -fsSL https://api.github.com/repos/w3c/epubcheck/releases/latest | python3 -c '
import json, sys
data = json.load(sys.stdin)
for asset in data.get("assets", []):
    if asset["name"].endswith(".zip"):
        print(asset["browser_download_url"])
        break
')"
  curl -fsSL "${EPUBCHECK_URL}" -o "${TMP_DL}/epubcheck.zip"
  unzip -q "${TMP_DL}/epubcheck.zip" -d "${TMP_DL}/epubcheck_extract"
  rm -rf "${EPUBCHECK_HOME}"
  INNER_DIR="$(find "${TMP_DL}/epubcheck_extract" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  mv "${INNER_DIR}" "${EPUBCHECK_HOME}"
fi
cat > "${AI2EPUB_LOCAL_ROOT}/bin/epubcheck" <<'EOF'
#!/usr/bin/env bash
exec "${JAVA_HOME:-$HOME/.local/jdk-21}/bin/java" -jar "${EPUBCHECK_HOME:-$HOME/.local/epubcheck}/epubcheck.jar" "$@"
EOF
chmod +x "${AI2EPUB_LOCAL_ROOT}/bin/epubcheck"
log "EPUBCheck version: $("${AI2EPUB_LOCAL_ROOT}/bin/epubcheck" --version 2>&1 | head -n 1)"

# 4. Android SDK Command-Line Tools + Platform Tools + Emulator + System Image
if [ ! -x "${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager" ]; then
  log "Installing Android SDK Command-Line Tools into ${ANDROID_HOME}..."
  CMDLINE_ZIP_URL="$(curl -fsSL https://developer.android.com/studio | python3 -c '
import re, sys
html = sys.stdin.read()
m = re.search(r"https://dl\.google\.com/android/repository/commandlinetools-linux-[0-9]+_latest\.zip", html)
print(m.group(0) if m else "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip")
')"
  curl -fsSL "${CMDLINE_ZIP_URL}" -o "${TMP_DL}/cmdline-tools.zip"
  unzip -q "${TMP_DL}/cmdline-tools.zip" -d "${TMP_DL}/cmdline_extract"
  rm -rf "${ANDROID_HOME}/cmdline-tools/latest"
  mv "${TMP_DL}/cmdline_extract/cmdline-tools" "${ANDROID_HOME}/cmdline-tools/latest"
fi

log "Accepting Android SDK licenses and installing platform-tools, Android 35 SDK, emulator, and x86_64 image..."
yes | sdkmanager --sdk_root="${ANDROID_HOME}" --licenses >/dev/null || true
sdkmanager --sdk_root="${ANDROID_HOME}" --install \
  "platform-tools" \
  "platforms;android-35" \
  "build-tools;35.0.0" \
  "emulator" \
  "system-images;android-35;google_apis;x86_64"

# 5. Create headless AVD if missing
AVD_NAME="ai2epub_headless_api35"
if ! avdmanager list avd -c | grep -qx "${AVD_NAME}"; then
  log "Creating headless AVD ${AVD_NAME}..."
  echo "no" | avdmanager create avd \
    --name "${AVD_NAME}" \
    --package "system-images;android-35;google_apis;x86_64" \
    --device "pixel_6" \
    --force
  # Tune AVD for reliable headless SwiftShader + KVM execution
  AVD_INI="${ANDROID_AVD_HOME}/${AVD_NAME}.avd/config.ini"
  if [ -f "${AVD_INI}" ]; then
    {
      echo "hw.ramSize=3072"
      echo "vm.heapSize=512"
      echo "disk.dataPartition.size=4096M"
      echo "hw.keyboard=yes"
      echo "hw.gpu.enabled=yes"
      echo "hw.gpu.mode=swiftshader_indirect"
    } >> "${AVD_INI}"
  fi
fi

# 6. Persistent Android release signing keystore (stored strictly outside Git)
KEYSTORE_DIR="${HOME}/.config/ai2epub"
KEYSTORE_PATH="${KEYSTORE_DIR}/release-keystore.jks"
KEYSTORE_PROPS="${KEYSTORE_DIR}/keystore.properties"
if [ ! -f "${KEYSTORE_PATH}" ]; then
  log "Generating persistent Android release signing keystore at ${KEYSTORE_PATH}..."
  STORE_PASS="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
  KEY_PASS="${STORE_PASS}"
  KEY_ALIAS="ai2epub-release"
  "${JAVA_HOME}/bin/keytool" -genkeypair -v \
    -keystore "${KEYSTORE_PATH}" \
    -storetype PKCS12 \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -alias "${KEY_ALIAS}" \
    -storepass "${STORE_PASS}" \
    -keypass "${KEY_PASS}" \
    -dname "CN=AI-to-EPUB, OU=Personal, O=AI2Epub, L=Local, ST=Local, C=US"
  cat > "${KEYSTORE_PROPS}" <<EOF
storeFile=${KEYSTORE_PATH}
storePassword=${STORE_PASS}
keyAlias=${KEY_ALIAS}
keyPassword=${KEY_PASS}
EOF
  chmod 600 "${KEYSTORE_PATH}" "${KEYSTORE_PROPS}"
fi

# 7. Persist env sourcing in ~/.bashrc if not already present
if ! grep -q "AI2Epub/scripts/env.sh" "${HOME}/.bashrc" 2>/dev/null; then
  printf '\n# AI-to-EPUB user-space toolchains\n[ -f "%s/scripts/env.sh" ] && source "%s/scripts/env.sh"\n' "${REPO_ROOT}" "${REPO_ROOT}" >> "${HOME}/.bashrc"
fi

log "Bootstrap complete!"
echo "  Node:       $(node -v)"
echo "  Java:       $(java -version 2>&1 | head -n 1)"
echo "  EPUBCheck:  $(epubcheck --version 2>&1 | head -n 1)"
echo "  ADB:        $(adb --version | head -n 1)"
echo "  Emulator:   $(emulator -version | head -n 1)"
echo "  AVD:        ${AVD_NAME}"
echo "  Keystore:   ${KEYSTORE_PATH}"
