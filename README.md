# AI-to-EPUB

**Multi-Model AI Chat Assistant and Universal EPUB 3 Ebook Publisher** for **Web (GitHub Pages)** and **Android**.

- **Web App (GitHub Pages):** https://ddastoor.github.io/AI2Epub/
- **Android APK Releases:** https://github.com/ddastoor/AI2Epub/releases
- **Architecture:** Shared React 19 + TypeScript + Vite core packaged for Android via Capacitor 7 with custom Kotlin native plugins (`SecureCredentialsPlugin`, `NativeDatabasePlugin`, `EpubDeliveryPlugin`). Both platforms share one unified semantic version (`package.json` → Web `version.ts` + Android `versionName` / `versionCode` + GitHub Release tag).

---

## Key Capabilities

### 1. Multi-Provider, Multi-Key AI Chat
- Supports **Google Gemini**, **Anthropic Claude**, **OpenAI**, and **OpenRouter** directly via clean CORS-verified `fetch` + streaming SSE adapters (zero mandatory backend proxy).
- **Multiple labeled API keys per provider** (e.g., *Gemini Key 1 (Personal)*, *Gemini Key 2 (Backup)*, *Claude Work*, *OpenAI Main*). Add, edit, test/discover models, set defaults, and remove keys individually.
- **4-Tier Selection Hierarchy:** `Provider → Account/API Key Profile → Model → Dynamic Thinking/Reasoning Configuration`.
- Switch providers, accounts, or models mid-conversation without losing history.

### 2. Dynamic Per-Model Thinking & Reasoning Controls
- Exposes **only** the thinking/reasoning options genuinely supported by the selected model and maps them to exact provider-specific API parameters:
  - **Gemini 3.x:** `generationConfig.thinkingConfig.thinkingLevel` (`MINIMAL`, `LOW`, `MEDIUM`, `HIGH`)
  - **Gemini 2.5 Pro / Flash:** `generationConfig.thinkingConfig.thinkingBudget` (Dynamic `-1`, explicit token budgets, and `0` Off only where supported)
  - **Claude 4.6+ Adaptive:** `thinking: { type: "adaptive" }` + `output_config: { effort }` (with `max` shown only on Opus variants)
  - **Claude 3.7 / 4.0–4.5:** `thinking: { type: "enabled", budget_tokens: N }` (automatically ensuring `max_tokens > budget_tokens`)
  - **OpenAI Reasoning (`gpt-5`, `o3`, `o4-mini`, `o1`):** `/v1/responses` `reasoning: { effort, summary: "auto" }`
  - **OpenRouter:** Dynamic `supported_parameters` discovery → normalized `reasoning` object
  - **Non-thinking models (`gemini-2.0-flash`, `claude-3-5-haiku`, `gpt-4o`, `gpt-4.1`, etc.):** Clearly labeled *"Thinking effort not configurable for this model."* and never sent unsupported parameters.
- Saves per-model default thinking preferences, supports per-conversation overrides, preserves immutable generation metadata on every past message, and includes a **Capability Override Editor** in *AI Models* for brand-new models.

### 3. Permanent Local-First History & Context Management
- **Web:** Local IndexedDB (`ai2epub_storage_v1`) + isolated Credential Vault (`ai2epub_credentials_vault_v1`) with optional **PBKDF2-SHA256 + AES-256-GCM Master Passphrase** encryption and per-key *Session-Only* mode.
- **Android:** Native **SQLite (WAL)** database + hardware-backed **Android Keystore (AES-256-GCM)** credential storage (`android:allowBackup="false"`) + app-managed EPUB binary storage.
- **Non-Destructive Long Context Manager:** Never silently truncates saved conversations; warns before sending over a model's context window with explicit choices: *(1) Sliding Window*, *(2) Non-Destructive AI Summary Checkpoint*, or *(3) Switch to Larger-Context Model*.
- **Cross-Platform Backup & Restore:** Single-conversation JSON/Markdown export plus full `.ai2epub.zip` workspace archives (API keys excluded by default; opt-in passphrase-encrypted backup supported).

### 4. Universal Reflowable EPUB 3.3 Publishing & Multi-Edition Library
- Converts the complete persisted conversation chronologically into a genuine, standards-compliant, reflowable **EPUB 3.3** ebook compatible with **Kindle Paperwhite**, **Kobo Clara / Libra / Sage**, **Thorium / Readium**, **Calibre**, and other EPUB 3 readers — one portable `.epub` file with zero proprietary lock-in.
- **3 Chapter Organization Modes:**
  - **Option A:** Continuous single chapter
  - **Option B:** Question-and-Answer chapters
  - **Option C:** Automatic logical topic chapters (offline lexical/TF-IDF segmentation + optional AI-suggested turn splits, 100% verbatim original messages)
- **E-Ink & Night-Mode Safe Rendering:** Respects reader font/size/margin overrides; neutral night-mode-safe code blocks; pure-path MathJax SVG equations; automatic vertical-next-line SVG block image fallback for complex math, Mermaid/SVG diagrams, and ultra-wide tables (> 5 columns); `1600×2400` PNG covers.
- **Mandatory Pre-Save Validation:** Every generated EPUB passes in-app OCF `mimetype`, XML/XHTML well-formedness, manifest/spine, internal-link, and message-completeness validation before being saved.
- **Independent Multi-Edition Library:** Create unlimited immutable editions from any conversation as it grows (e.g., 50-message *Original Discussion* + 70-message *Updated Discussion*), with prior editions preserved byte-for-byte unchanged.

### 5. Kindle, Kobo & Universal E-Reader Workflows
- **Web:** Portable **Download EPUB** (for Kobo USB/wireless/Calibre or any reader) + **Send to Kindle** (downloads EPUB and opens Amazon's official `https://www.amazon.com/sendtokindle`).
- **Android:** Native `FileProvider` `content://` URI (`application/epub+zip` + `FLAG_GRANT_READ_URI_PERMISSION`) supporting **Send to Kindle** (`com.amazon.kindle` direct intent with Sharesheet fallback), **Open with E-Reader** (`ACTION_VIEW` chooser for Kobo, ReadEra, PocketBook, Moon+ Reader, etc.), **Share EPUB** (Android Sharesheet), and **Save to Device** (Storage Access Framework).

---

## Development, Build & Test Commands

Source the user-space toolchain helper before running CLI commands on Ubuntu Server:

```bash
source scripts/env.sh
```

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start local Vite dev server |
| `npm run version:sync` | Sync `package.json` SemVer to Web (`src/generated/version.ts`) & Android (`android/version.properties`) |
| `npm run test` | Run Vitest unit & integration tests (thinking mapper, storage, AES-GCM vault, context manager, backup) |
| `npm run test:epub` | Run Universal EPUB 3 QA suite (in-app validator + **W3C EPUBCheck** + **Calibre CLI** + headless **E-Ink & epub.js** multi-engine rendering) |
| `npm run build:web` | Typecheck + sync version + build GitHub Pages subpath-compatible static web app (`dist/`) |
| `npm run test:e2e:headless` | Run headless Playwright E2E suite (desktop + Pixel 7 mobile under `/AI2Epub/` subpath) |
| `npm run build:android` | Sync Capacitor + compile signed Release APK (`artifacts/AI-to-EPUB-vX.Y.Z.apk`), Debug APK, and AndroidTest APK |
| `npm run test:android` | Run Android JVM unit tests via Gradle |
| `npm run test:android:e2e` | Boot headless KVM Android 35 emulator, install APK, run UI Automator / WebView / Keystore / SQLite / FileProvider instrumentation tests, verify zero crashes, and shut down cleanly |
| `bash scripts/release.sh <X.Y.Z> "<Notes>"` | Run full verification gate, bump unified version, build Web + signed APK, push to `main`, tag, and publish GitHub Release with attached APK |

See [TESTING.md](TESTING.md) for full headless Ubuntu Server setup details and troubleshooting.
