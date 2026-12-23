# AGENTS.md — Supernote Nomad Chauvet Custom Apps

Guidelines for AI coding agents (GitHub Copilot, etc.) working in this repository.

---

## Repository overview

This repository contains custom Android apps and plugins for the **Ratta Supernote Nomad** running **Chauvet OS**.
Each app lives in its own subdirectory and is developed on a dedicated feature branch or locally.

| App | Folder | Branch | CI workflow | Stack |
|---|---|---|---|---|
| ClassWiz Calculator | `classwiz-calculator/` | `feature/supernote-ClassWizCalculator` | `build-apk.yml` | Kotlin/Gradle |
| Casio CFX-9960GTe | `cfx9960gt-calculator/` | `feature/supernote-cfx9960gt` | `build-cfx9960gt.yml` | Kotlin/Gradle |
| GitHub Client | `github-client/` | `feature/supernote-Github` | `build-github-apk.yml` | Kotlin/Gradle |
| EinkBro iCloud | `einkbro/` | `feature/supernote-einkbro` | `build-einkbro.yml` | Kotlin/Gradle |
| Storage Router | `storage-router/` | Local development | none | Kotlin/Gradle |
| ProducteeV + ProducteeV Link | `ProducteeV/` | Local development | `producteev.yml` (lint, Jest, JS bundle) | React Native 0.79 / React 19, JS + TS |

CI workflows for the Kotlin apps also trigger on `copilot/**` branches, so agent branches are built automatically.

---

## Tech stack

### Kotlin apps (classwiz-calculator, cfx9960gt-calculator, github-client, einkbro, storage-router)

- **Language:** Kotlin (Android)
- **Build system:** Gradle; wrapper scripts included in each module
- **Android Gradle Plugin:** `com.android.application` 8.1.4
- **Kotlin plugin:** `org.jetbrains.kotlin.android` 1.9.10
- **JDK:** 17 (Temurin) — required by CI and recommended locally
- **Min SDK:** varies per app; target SDK 34

### ProducteeV (ProducteeV/)

- **Framework:** React Native 0.79.2 with React 19.0.0, plugin host library `sn-plugin-lib`
- **Language:** mixed JavaScript (`src/*.js`, `App.tsx` logic) and TypeScript (`src/*.ts`, `App.tsx`)
- **Tests:** Jest (`npm test` from `ProducteeV/`), test files in `ProducteeV/__tests__/`
- **Lint:** ESLint (`npm run lint`)
- **Build:** `ProducteeV/buildPlugin.ps1` (Windows) or `ProducteeV/buildPlugin.sh` (Linux/macOS); companion app via `ProducteeV/companion/build.ps1`
- The build script generates `PluginConfig.json`, creates the RN JS bundle with `npx react-native bundle`, and runs a Gradle task when native packages exist. It requires Node.js, jq or python3, and JDK/Android SDK for the APK steps.

---

## Building

### Kotlin apps

Run commands **inside the app subdirectory**:

```bash
cd classwiz-calculator   # or cfx9960gt-calculator, github-client, einkbro, storage-router
./gradlew assembleDebug --no-daemon
# APK: app/build/outputs/apk/debug/app-debug.apk
```

On Windows, use `gradlew.bat` instead of `./gradlew`.

### ProducteeV

```bash
cd ProducteeV
npm ci
npm test          # Jest unit tests
npm run lint      # ESLint
./buildPlugin.sh  # or buildPlugin.ps1 on Windows: full plugin package
```

---

## Testing

**ProducteeV** has automated Jest tests covering the modules in `src/` (geometry, dates, digests, tasks, store, symbols, preferences, navigation, note context, pen timing, native digests). Run them before committing:

```bash
cd ProducteeV && npm test
```

**Kotlin apps** have no automated unit or instrumentation tests. Validation is verifying the APK **builds successfully**:

```bash
./gradlew assembleDebug --no-daemon
```

### On-device verification policy (applies to every app)

All development in this repo is validated live on the Supernote Nomad. Therefore:

- CI and unit tests are a **regression net, not a release gate**. A green build never substitutes for on-device verification.
- Any change to **runtime behavior** (geometry detection, OCR handling, indexing/checkpointing, task sync, panel UI, lifecycle handling) must be tested on a physical Nomad before release, and the test notes should be recorded (see `ProducteeV/TODO.md` for the open verification list).
- Changes that cannot affect runtime behavior (CI workflows, documentation, comments, test-only additions) do not require device re-testing.
- When refactoring device-tested code, keep behavior identical and re-run the on-device test bench afterwards; do not combine refactors with behavior changes.

---

## CI

Dedicated GitHub Actions workflows live in `.github/workflows/`:

| Workflow | Trigger paths | What it does |
|---|---|---|
| `build-apk.yml` | `classwiz-calculator/**` | Builds debug APK, uploads artifact, optional release |
| `build-cfx9960gt.yml` | `cfx9960gt-calculator/**` | Builds debug APK, uploads artifact, optional release |
| `build-github-apk.yml` | `github-client/**` | Builds debug APK, uploads artifact, optional release |
| `build-einkbro.yml` | `einkbro/**` | Builds debug APK, uploads artifact, optional release |
| `producteev.yml` | `ProducteeV/**` | `npm ci`, lint, Jest tests, RN JS bundle; no APK packaging |

Kotlin workflows run on `ubuntu-latest` with JDK 17 (Temurin), upload the debug APK as an artifact (`retention-days: 30`) and support `workflow_dispatch` with an optional `create_release` input.

---

## Branching conventions

- `main` — shared platform notes and integration points; hosts apps that are ready for cross-branch use
- `feature/supernote-<AppName>` — one branch per app; keep app-specific changes here
- `copilot/**` — agent working branches; CI runs on these branches automatically
- ProducteeV and Storage Router currently develop locally; when pushing ProducteeV work, `producteev.yml` runs on `main` and `copilot/**`

When working as an agent, target `copilot/<descriptive-name>` as your working branch so CI is triggered.

---

## Code conventions

### Kotlin apps

- **Language:** Kotlin only (no Java)
- APK package names follow the pattern `com.supernote.<appname>`

### All apps, including the ProducteeV panel UI

E-ink constraints for Supernote Nomad compatibility:

- No hardware acceleration where the app controls it (`android:hardwareAccelerated="false"` in `AndroidManifest.xml`)
- All window animations disabled; no animations or ripples in UI components
- Pure black/white colour palette — no gradients, no transparency
- No background services or polling; work is event-driven and foreground-scoped

### ProducteeV specifics

- Keep each app's logic self-contained within its subdirectory; do not create cross-module dependencies
- ProducteeV source mixes `.js` and `.ts`; match the existing module's language when editing, and do not convert languages as part of a behavior change
- Plugin identity, task state and the companion link protocol must remain compatible with BoxTodo installations
- Icons are loaded from installed app resources at runtime, not bundled copies of Supernote artwork

---

## Sideloading onto Supernote Nomad

### PowerShell helper (Windows)

From the repo root:

```powershell
# Build and install ClassWiz
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App classwiz -Variant debug

# Build and install CFX-9960GT
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App cfx9960gt -Variant debug

# Build and install GitHub Client
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App github -Variant debug

# Install all apps at once
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App all -Variant debug

# Skip build (install pre-built APK)
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App classwiz -Variant debug -Build false
```

### Manual ADB

```bash
adb install app/build/outputs/apk/debug/app-debug.apk
```

Prerequisite on the device: **Settings → Security & Privacy → Allow Sideloading** (or equivalent path in Chauvet OS).

ProducteeV is a plugin, not a sideloaded APK: build it with `buildPlugin.ps1`/`buildPlugin.sh` and follow the host installation procedure; the companion uses `ProducteeV/companion/build.ps1`.

---

## Adding a new app

1. Create a new subdirectory at the repo root (e.g., `myapp/`).
2. Scaffold the project there (Gradle for a native app, React Native for a plugin) with a working local build.
3. Apply the e-ink optimisations listed above.
4. Add automated tests where the stack allows, and a CI workflow in `.github/workflows/` following the existing patterns.
5. Update `README.md` to list the new app in the Apps table, and this file's app table.
6. For native APK apps, add an entry to `adb-install.ps1` in the `$apps` hashtable.
7. Work on a `feature/supernote-<MyApp>` branch.
8. Plan on-device verification on the Nomad before any release; record what was verified.
