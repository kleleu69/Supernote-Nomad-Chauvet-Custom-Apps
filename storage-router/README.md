# Storage Router — Supernote Nomad

Standalone, minimal Kotlin Android application for **Nomad Android 11**.
It does not replace or redirect any native menu. No root, formatting, file
migration, app/system relocation, background service, or network permission.
All source/build configuration is confined to this folder.

## Behavior

- **New Note (Auto)** accepts an editable name, without `.note`, previews the
  destination and free space, then asks for explicit confirmation.
- Production policy: choose `/storage/emulated/0/Note` when internal available
  bytes are **at least 2 GiB + 1 MiB**. Otherwise choose the single mounted,
  writable removable volume's `/Note`, discovered via Android `StorageManager`.
  There is no hardcoded card UUID. Mounted read-only cards are detected too.
- SD must have at least **1 MiB** available when selected. Missing, full or
  nonwritable SD blocks a low-internal-space launch with an actionable error:
  no silent fallback. Unknown internal space, unreadable folders and ambiguous
  multiple mounted removable volumes also block.
- Name validation rejects path separators, control/unsafe filename characters,
  whitespace at the ends, trailing dots, `.note` suffix and names exceeding
  200 UTF-8 bytes. Case-insensitive `name.note` or bare-name entry collisions
  are checked in **both** available Note folders, even when internal is selected.
  An unreadable mounted SD cannot bypass that collision check.
- Preview and browsing never create folders. Creation only makes the **chosen**
  `/Note` folder if absent, performs a unique temporary write/delete probe there,
  and rechecks routing/collision/free space immediately before native launch.
  No empty `.note` placeholder is made. `/Document` is never created by this app.
- **SD folders** is the app's own read-only browser, initially showing `Note` and
  `Document`. Missing/empty folders have helpful states and are not prerequisites.
  It supports subfolders, existing `.note` and `.pdf` opens, and reports missing,
  disabled or unexported native activities. No native FileManager activity is used.
  The browser itself never edits files, but an opened native editor may do so.

### Native contracts

New note: `ACTION_VIEW`, component
`com.ratta.supernote.note/com.ratta.supernote.note.view.NoteInsidePagesActivity`,
`file_path` = **existing destination directory**, `note_name` = name **without
extension**, `note_mode` = integer `0`, `note_direction` = boolean `false`,
`FLAG_ACTIVITY_NEW_TASK`.

Existing note: same activity and mode/direction, but `file_path` = existing file
and **no `note_name`**. Existing PDF: `ACTION_VIEW`, component
`com.supernote.document/com.supernote.document.MainActivity`, `file_path` =
existing file, `FLAG_ACTIVITY_NEW_TASK`. These contracts are firmware-specific.
The reported target is Chauvet.E103.2610191001.2559_release. The parent reports
successful deployment and storage/permission checks on that device; actual
end-to-end creation and saving through this app are not yet verified.

## Package and permission setup

- Application ID (debug and release): **`com.supernote.storagerouter`**
- Launcher: **`com.supernote.storagerouter.MainActivity`**
- Minimum API 30 (Android 11); compile/target API 34.
- Manifest declares `MANAGE_EXTERNAL_STORAGE`, `READ_EXTERNAL_STORAGE` and
  `WRITE_EXTERNAL_STORAGE`. On Android 11 the operative grant is **All files
  access**, checked with `Environment.isExternalStorageManager()` on every
  operation. Ordinary storage permission alone is not accepted as success.
- Tap **Grant storage access**, enable All files access for Storage Router in
  Android Settings, return and refresh. If the firmware does not expose either
  supported settings screen, the app explains the administrator grant requirement
  and remains blocked; it does not pretend permission was granted.
- No Internet permission, device administrator privileges, root or file URI
  sharing. Native apps receive the vendor's string-path extras, not `file://` URIs.

### Install and first launch

1. Build the debug APK as described below. It is a regular sideloaded Android
   application, not a SuperDashboard plugin.
2. Install `app/build/outputs/apk/debug/app-debug.apk` using the device's approved
   APK/ADB installation workflow. The root install helper is not documented here
   as supporting this new app. No root, formatting or system relocation is needed.
3. Launch **Storage Router** (package/activity above). If blocked for permission,
   tap **Grant storage access** and enable All files access for this package.
4. Return from Settings to **Storage Router**, then tap **Refresh destination /
   space**. Verify the foreground screen and displayed destination before each
   click; do not continue automation against an unexpected Settings screen.
5. For a creation check, use a unique test name, tap **New Note (Auto)**, inspect
   the confirmation destination, then confirm. Separately verify the native save
   and resulting file. Installation or a successful activity start alone is not
   proof of note creation.

The permission button intentionally opens Settings even if access is already
granted; once the destination/space display works, it is not necessary to tap it
again. SD Note/Document folders need not exist before launch or browsing.

## Safe debug-only headroom simulation

A **debug APK only** accepts launch intent extra **`test_reserve_bytes` of type
Long** (not String or Int). Accepted range: `0` through `1099511627776` bytes
(1 TiB), inclusive. For example, `68719476736` bytes (64 GiB) simulates internal
low headroom without allocating or filling any storage on the prepared device.

When supplied, the UI header and creation confirmation explicitly say **TEST**
and show the effective reserve. Invalid type/range blocks creation with an error.
The override is not stored in preferences or disk; launch a fresh activity without
the extra to use the default. Release builds ignore the extra entirely and always
use 2 GiB. A test SD creation still creates a **real** native note: choose a unique
test name, review the destination before confirming, and remove only that test
note using the parent's independent device workflow.

## Build and tests (no device required)

Requires JDK 17, Android SDK platform 34/build tools, and Gradle 8.4. The wrapper is
included. Set `ANDROID_HOME` to your SDK (or put `sdk.dir` in ignored
`local.properties`). This uses the repository's AGP 8.1.4 / Kotlin 1.9.10 pattern
and platform widgets, with no third-party UI or test library.

```powershell
cd storage-router
.\gradlew.bat --no-daemon :routing-core:routingTest :app:assembleDebug :app:lintDebug
```

On Unix use `sh ./gradlew` for the same tasks. Use `--offline` once the build
artifacts are cached. The dependency-free JVM assertion suite is the explicit
`routingTest` task (also wired into `:routing-core:check`), **not a JUnit suite**.
Each case prints PASS/FAIL; any failed case fails the build.

APK: **`app/build/outputs/apk/debug/app-debug.apk`** (locally debug-signed).
Release packaging, if needed, is the parent's signing/release responsibility.
The implementation agent did not run device commands or deploy, commit or push.
The parent subsequently installed the APK independently.

## Verification and limits

Local verification: `:routing-core:check` (25 routing cases passed, 0 failed),
`:app:assembleDebug`, and `:app:lintDebug` succeeded with cached artifacts in
offline mode. Lint reported 0 errors and 3 warnings: All files access Play policy,
target API 34 not being the latest, and Android 12+ backup-rule guidance.
Local APK metadata and debug signature were also checked; no device was used.

**Parent-reported status (2026-11-07):**

- Build/routing tests/lint rerun passed with `ANDROID_HOME` set to the local SDK.
- Package installation succeeded on the target Nomad.
- The user authorized `MANAGE_EXTERNAL_STORAGE`; appops was independently
  verified as `allow`.
- The app UI displayed internal **8.77 GiB** and SD **226.61 GiB** free, both
  writable, with the **internal Note destination** selected. These are observed
  readings, not reserved capacity or future headroom guarantees.
- Repeated all-files Settings screens and changing foreground UI prevented a
  guarded end-to-end creation check: the parent's click guard refused the
  unexpected target. **Actual creation/saving through this app, SD creation and
  browser/native opens remain unverified.** Prior native-intent prototype success
  is not an end-to-end verification of this application.

### Repeated Settings screen: source-level assessment

The app does **not** automatically launch permission Settings from `onCreate`,
`onNewIntent` or `onResume`; those paths render/refresh its own UI. Permission
failure reports a blocked message rather than redirecting. Only a click on
**Grant storage access** calls the Settings launch, and that handler does not
skip Settings when permission is already granted.

Therefore repeated clicks (including concurrent user interaction) can reopen the
all-files page without indicating a lost grant. Android task/foreground reuse
during repeated external starts is another possibility, but the current evidence
does not establish it or a lifecycle defect. No automatic permission-redirect
loop is evident in the reviewed source. A stable foreground/activity observation
would be needed to distinguish these possibilities; this documentation update
performs no device actions and does not assert a root cause.

Routing regression coverage includes exact internal threshold equality,
one-byte-below threshold, initial estimate equality, low-space/missing/nonwritable
SD, internal write failure, ambiguity, both-volume collisions, case-insensitive
filename collisions, invalid names/Unicode boundaries, unreadable/unknown space,
and debug override validation/release isolation.

Important limitations:

- The 1 MiB figure is only a conservative **initial estimate**, not a guaranteed
  bound on native creation or later growth. No space is reserved. The app does not
  track a growing note, stop native writes or automatically move existing files.
- Native launch does not prove creation or saving succeeded. The native editor
  owns save timing, permission behavior and final filename. Later/parallel writes,
  unmounts and the final check-to-launch race remain possible.
- `canWrite` checks both inspected volumes; an actual temporary write is performed
  only in the selected creation folder. Native app access can differ from this app.
  A failed write check can leave the newly created, empty chosen `/Note` folder.
  A failed probe cleanup is explicitly reported with its temporary path.
- Browser shows the first 200 sorted entries per folder and is English-only.
  It does not modify the native launcher/menu or open the unexported
  `FileManagerMainActivity`.
- The special storage permission is appropriate for this sideload utility;
  Google Play has a separate restrictive policy for All files access.
- Further device checks are needed for stable UI navigation, native creation/save,
  browser/native opens and real SD hot-unmount behavior. Only the partial
  parent-reported deployment/permission/storage observations above are claimed.
