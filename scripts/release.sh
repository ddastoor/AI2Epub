#!/usr/bin/env bash
set -euo pipefail

# Unified Release Script:
#   Usage: bash scripts/release.sh <new-semver> [release-notes-summary]
#   Example: bash scripts/release.sh 1.0.0 "Initial production release of AI-to-EPUB"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${SCRIPT_DIR}/env.sh"

NEW_VERSION="${1:-}"
NOTES_SUMMARY="${2:-Release update for AI-to-EPUB}"

if [ -z "${NEW_VERSION}" ]; then
  echo "Usage: $0 <MAJOR.MINOR.PATCH> [release-summary]"
  exit 1
fi

if ! [[ "${NEW_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Invalid SemVer: ${NEW_VERSION}"
  exit 1
fi

cd "${REPO_ROOT}"

echo "[release] Setting unified version to v${NEW_VERSION}..."
node -e "
const fs = require('fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
pkg.version = '${NEW_VERSION}';
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
"
npm run version:sync

echo "[release] Running full automated test & build verification gate..."
npm run test
npm run test:epub
npm run build:web
npm run test:e2e:headless
npm run build:android

APK_PATH="${REPO_ROOT}/artifacts/AI-to-EPUB-v${NEW_VERSION}.apk"
SHA_PATH="${APK_PATH}.sha256"

if [ ! -f "${APK_PATH}" ]; then
  echo "[release] ERROR: Expected signed APK not found at ${APK_PATH}"
  exit 1
fi

echo "[release] Committing and pushing unified release v${NEW_VERSION} directly to main..."
git add -A
git commit -m "release: AI-to-EPUB v${NEW_VERSION}" || true
git push origin main

TAG="v${NEW_VERSION}"
if git rev-parse "${TAG}" >/dev/null 2>&1; then
  git tag -f "${TAG}"
else
  git tag -a "${TAG}" -m "AI-to-EPUB ${TAG}"
fi
git push origin "${TAG}" --force

CHECKSUM="$(cut -d' ' -f1 "${SHA_PATH}")"
RELEASE_NOTES=$(cat <<EOF
## AI-to-EPUB ${TAG}

${NOTES_SUMMARY}

### Unified Deliverables (Matching Version \`${TAG}\`)
- **Web Application (GitHub Pages):** https://ddastoor.github.io/AI2Epub/
- **Android APK:** Attached \`AI-to-EPUB-${TAG}.apk\` (signed for seamless in-place upgrades preserving local SQLite history and EPUB Library)
- **APK SHA-256:** \`${CHECKSUM}\`

### Automated Verification Completed
- Unit & integration tests (\`npm run test\`)
- Universal EPUB 3 validation via W3C EPUBCheck, Calibre CLI, and multi-engine headless rendering (\`npm run test:epub\`)
- Headless Playwright browser E2E suite under \`/AI2Epub/\` subpath (\`npm run test:e2e:headless\`)
- Signed Android release APK build matching \`versionName=${NEW_VERSION}\`
EOF
)

if gh release view "${TAG}" >/dev/null 2>&1; then
  gh release edit "${TAG}" --title "AI-to-EPUB ${TAG}" --notes "${RELEASE_NOTES}"
  gh release upload "${TAG}" "${APK_PATH}" "${SHA_PATH}" --clobber
else
  gh release create "${TAG}" "${APK_PATH}" "${SHA_PATH}" \
    --title "AI-to-EPUB ${TAG}" \
    --notes "${RELEASE_NOTES}"
fi

echo "[release] Published GitHub Release ${TAG} with matching APK!"
