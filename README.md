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
| ProducteeV and ProducteeV Link | `ProducteeV/` | Local development | Local build scripts |

Apps have dedicated folders so changes can be reviewed independently; branch and CI availability are listed above.

### Storage Router

Storage Router selects internal storage or a writable SD card for new notes.
See [setup, build instructions and limitations](storage-router/README.md).
End-to-end note creation and saving through the app remain unverified.

### ProducteeV

ProducteeV creates To-Do tasks from handwritten checkboxes; a check mark inside
the tracked box completes the corresponding native task. The plugin panel can
share the open task list using an available Android share target, or export it to
a new text file in `MyStyle` for manual sharing. If the share dialog is
unavailable, ProducteeV exports the list instead. It does not send mail itself.
New tasks link back to their note. To open a task from a note, use the
ProducteeV panel: automatic links on the handwriting are disabled because the
device can attach them to the checkbox and prevent writing inside it. Existing
links are not changed.
An experimental quick-lift versus hold distinction for Snap is disabled until
it has been verified on the device; checkbox handling otherwise remains as
before. Snap and ProducteeV may still act on the same stroke.
Build the plugin with `ProducteeV/buildPlugin.ps1` and its companion with
`ProducteeV/companion/build.ps1`. Run tests with `npm test` from `ProducteeV/`.

The original plugin identity, task state and companion link protocol are retained
for compatibility with BoxTodo installations. To-Do provider changes trigger
event-driven synchronization; opening the panel also refreshes tasks. Note
context and reminders are checked while writing rather than polled in the
background. These behaviors need verification on a device.

ProducteeV builds read-only indexes for the current note when it is opened in
the panel or after 15 seconds without pen activity, at most once per five
minutes after a successful automatic index. An interrupted or failed index is
not subject to that five-minute delay.
It saves the active note before reading and discards a scan if pen activity,
the active note, or the on-disk revision changes during indexing.
The References tab lists recognized digit sequences of up to 20 digits, counts,
and links to their pages. Note overview selects up to five passages as an
offline extractive summary, with page links; it is not AI-written or grouped by
title. It also lists first-style titles and page excerpts. OCR can miss or
misread content. Review OCR lets you correct the recognized text per page for
ProducteeV's references and summary without changing the note or retraining
Supernote's OCR. Corrections are retained but not applied when that page's OCR
changes; review them again before saving. Recognized page text, corrections,
and indexes are stored on the device, separately from task state, in
`MyStyle/producteev-digests.json`. Refresh older indexes to enable these views.
Review OCR does not change Recent dates, retrain Supernote's OCR, or affect
other apps. If Supernote cannot recognize a page, header, or title, indexing
continues and the panel shows an incomplete count; select **Show incomplete
pages** for details.
Review OCR can be used to enter missing page text for references and overview.
Recent dates lists up to seven dated headers from the top 20% of pages, with
page links and the nearest preceding title. If OCR reads slashes as digits,
possible dates are shown separately: check the page before confirming one.
Confirmations can be undone and are not applied if the source OCR changes.
Use the note's plugin toolbar to return to the indexes.

These are plugin views, not entries in the Supernote Digest app, and they do not
add links to the original handwriting. A temporary test on the Nomad created
one disposable entry through the Digest app's undocumented provider, but its
source link reported that the target did not exist. The test entry was removed
through Digest. On the tested firmware, a separate update-by-ID test changed
one disposable entry while leaving a control and all six existing entries
unchanged. Working source links and atomic protection against concurrent user
edits remain unverified.
ProducteeV does not write or delete Digest app entries. On a disposable
Nomad note, indexing typed text, opening an indexed page, and inserting a page
with a working backlink were verified. On a disposable Nomad note, handwritten
references were recognized and a handwritten task was created and completed by
ticking its box. Title recognition and safe automatic updates to open notes
remain unverified.

## Other app development branches

Additional app tracks (no code in this repo yet — sideload APKs directly):

1. `feature/supernote-ganttproject`
   - Upstream base: <https://github.com/bardsoftware/ganttproject.git>
   - Goal: Build GanttProject app.

2. `feature/supernote-Apple-Books`
   - Goal: Build Apple Books app.

3. `feature/supernote-iCloud-Drive`
  - Goal: Build iCloud Drive feature based on supernote NetVirtualDisk app and feature for tunneling with Apple iCloud, and a download/upload feature between iCloud Drive feature and supernote INBOX folder.960GTe app.

4. `feature/supernote-cfx9960GTe`
  - Goal: Build Casio CFX9960GTe app.

5. `feature/supernote-Github`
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
