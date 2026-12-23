# Supernote-Nomad-Chauvet-Custom-Apps

## Chauvet OS base (main branch)

This repository tracks the Chauvet OS foundation work from:

- Supernote firmware package: <https://download-firmware.supernote.com/694655/update.zip>
- Reference reverse-engineering/dev base: <https://github.com/dwongdev/sugoi-supernote.git>

The main branch is intended to host shared Supernote Nomad platform notes, extraction findings, and common codes used to build and implement all custom apps.

## Apps in this repo

| App | Folder | Branch | CI |
|---|---|---|---|
| ClassWiz Calculator | `classwiz-calculator/` | `feature/supernote-ClassWizCalculator` | `build-apk.yml` |
| Casio CFX-9960GTe | `cfx9960gt-calculator/` | `feature/supernote-cfx9960gt` | `build-cfx9960gt.yml` |
| EinkBro iCloud | `einkbro/` | `feature/supernote-einkbro` | `build-einkbro.yml` |
| Storage Router | `storage-router/` | Local development | Local Gradle build |
| ProducteeV and ProducteeV Link | `ProducteeV/` | Local development | `producteev.yml` (lint, tests, JS bundle); local packaging |

Apps have dedicated folders so changes can be reviewed independently; branch and CI availability are listed above.

### Storage Router

Storage Router selects internal storage or a writable SD card for new notes.
See [setup, build instructions and limitations](storage-router/README.md).
End-to-end note creation and saving through the app remain unverified.

### ProducteeV

ProducteeV creates To-Do tasks from handwritten checkboxes; a check mark inside
the tracked box completes the corresponding native task. The panel shares or
exports the task list, links tasks back to their note, indexes references,
boxed dates and an offline Summary, and can publish the Summary to Supernote's
native Digest app. It runs only while the Notes editor is in the foreground and
uses no background service or polling.

Build with `ProducteeV/buildPlugin.ps1` (or `buildPlugin.sh`), companion with
`ProducteeV/companion/build.ps1`, tests with `npm test` from `ProducteeV/`.
CI (`.github/workflows/producteev.yml`) runs lint, Jest and the JS bundle on
changes to `ProducteeV/`; full plugin packaging stays local.

- Full behavior reference (indexing, checkpoints, Summary, Digest, dates):
  [ProducteeV/README.md](ProducteeV/README.md)
- Open device-verification items and improvement backlog:
  [ProducteeV/TODO.md](ProducteeV/TODO.md)
- InkHub submission listing, artwork and privacy info:
  [ProducteeV/INKHUB.md](ProducteeV/INKHUB.md)


## Other app development branches

Additional app tracks (APK-only unless an app module is listed):

1. `feature/supernote-ganttproject`
   - Upstream base: <https://github.com/bardsoftware/ganttproject.git>
   - Goal: Build GanttProject app.

2. `feature/supernote-Apple-Books`
   - Goal: Build Apple Books app.

3. `feature/supernote-iCloud-Drive`
  - Goal: Build iCloud Drive feature based on supernote NetVirtualDisk app and feature for tunneling with Apple iCloud, and a download/upload feature between iCloud Drive feature and supernote INBOX folder.

4. `feature/supernote-Github`
   - App module: `github-client/`
   - Goal: Build GitHub mobile client for Supernote Nomad.
     Wraps `github.com` in an e-ink-optimised WebView with GitHub icon, persistent
     login, and full access to issues, PRs, notifications, and Copilot cloud agent.
     No background polling — minimum energy consumption when idle.

## Release output convention

For each branch, publish signed APK artifacts through the branch CI/release process and keep release notes aligned with Supernote Nomad compatibility constraints.

## ADB install helper (repo root)

Use `adb-install.ps1` to build and install apps to a connected Supernote (or any Android device) with robust ADB path detection.

### Examples

Install ClassWiz debug build:

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App classwiz -Variant debug
```

Install CFX-9960GT debug build:

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App cfx9960gt -Variant debug
```

Install all supported apps:

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App all -Variant debug
```

Skip build and install an already-built APK variant:

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App classwiz -Variant debug -Build false
```

## iCloud Drive browser app

The Android app is now the primary path: it opens iCloud Drive directly in the Supernote browser shell and keeps the authenticated session in the app itself.

There is no longer a PC-side sync bridge in this repository.
