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
The [InkHub submission listing](ProducteeV/INKHUB.md) includes release details,
artwork links, privacy information and upload instructions.

The original plugin identity, task state and companion link protocol are retained
for compatibility with BoxTodo installations. To-Do provider changes trigger
event-driven synchronization; opening the panel also refreshes tasks. Note
context and reminders are checked while writing rather than polled in the
background. These behaviors need verification on a device.

ProducteeV **1.4.20** runs only while the Notes editor is in the foreground.
Tasks, totals, references, dates and Summary belong to the active note;
tasks from other notes are retained but are not displayed or synchronized here.
It builds indexes for the current note when it is opened in
the panel or after 15 seconds without pen activity, at most once per five
minutes after a successful automatic index. Pen/context interruptions can retry.
Fatal failures do not automatically repeat against the same note revision;
editing the note, recovering foreground Notes context, or choosing
**Refresh index** permits another attempt.
It saves the active note before reading and stops a scan if pen activity,
the active note, or the on-disk revision changes during indexing.
Completed pages are checkpointed atomically per note, including OCR, headlines,
references, boxed dates and warnings. Reopening ProducteeV on an unchanged note resumes
at the next unfinished page, even after a plugin restart. Changed revisions or
page counts restart safely; **Refresh index** also discards saved progress.
After switching apps, reopen ProducteeV to resume retained progress; an automatic
return-only wakeup depends on the host delivering foreground lifecycle events.
Completed-page checkpoints refresh the visible dates and references while the
rest of the note is still being indexed. Unscanned pages retain the last saved
index, explicitly labelled as cached, until their new detection replaces it.
Out-of-range pages are never retained after pages are deleted.
The renewed detection rules require a one-time rebuild of older checkpoints;
task data is not reset. Native Digest exports use the whole
note's saved OCR, not partial detection text. Refresh work is event-driven and ordered:
Tasks synchronize first; each page processes tracked squares, Recent,
then References; Summary gathers saved Supernote OCR after the first completed
checkpoint, without waiting for the remaining pages. Features refresh
without selecting their tabs. Leaving Notes still cancels SDK work.
Unchanged, successfully indexed notes reuse their persisted index without any
page reads or OCR. Within a scan, identical handwriting selections are recognized
only once; date OCR is limited to isolated box contents rather than recognizing
every header again. Changes to a note trigger a new scan; **Refresh index**
always bypasses the cache (also use it after changing recognition language).
Progress updates after every page, and pen activity cancels further recognition.
Strokes without readable sample points are left untouched and reported in the
incomplete-page warnings, rather than aborting the entire note. Later pages are
still indexed. Completed indexes with warnings are cached too; use **Refresh
index** to retry recognition or detection for an unchanged note.

The right-hand sidebar keeps Tasks, Recent, References and Summary
available from every feature. Task actions and source-page links sit on the
right in larger thin circles, with thin black dividers and no animations or ripples.
The main menu explains each feature without displaying a version number.
Source links use Supernote Notes' native folded-page icon. The task-opening
control uses the installed To-Do application's icon; the plain check mark still
completes a task. Icons are loaded from installed app resources at runtime,
not bundled copies of Supernote artwork.
The panel opens on Tasks every time, regardless of the previously selected feature.
Existing feature preferences remain separate from tasks and indexes.
The ProducteeV icon is enclosed in a thin square border and fixed to the
bottom-right of the display. Its square button matches the Notes toolbar button
height scaled to 80% (about 82 pixels on the Nomad); tap it to unfold or fold the panel. It cannot be dragged,
and its enabled state survives restarts.
The gear immediately to the left of the ProducteeV icon appears only while
the plugin panel is displayed in Notes and opens **Main menu**. Folding the
panel leaves only the smaller ProducteeV shortcut visible while writing a note.
**Floating icon** is now inside that menu, not the feature sidebar, and toggles
both shortcuts. When hidden, the panel still offers a gear for Main menu.
There is no Close button; when the
shortcut is hidden, open the panel from the Notes toolbar and use its small
minus icon to fold it. That fallback disappears when the floating shortcut is on.
If needed, grant display-over-other-apps
permission to the actual plugin host, then return to the note and enable it.
No background service or polling is used. Foreground-task notifications from the
privileged Nomad plugin host hide the launcher and cancel note work when leaving
the Notes editor or turning the screen off. Returning to the editor restores it
if enabled. Cached SDK file paths cannot activate the plugin over another app.
Unsupported foreground monitoring fails closed, with an explicit error.
References accept text followed by `#`, such as `AA7892-5 #`.
Ordinary text to its right does not discard the reference. Multiple markers
on a handwritten line each use only the label between the previous marker and themselves.
Numbered markers still work: `Project specification #007` indexes the label
under `#007`, preserving leading zeros, occurrence counts and source-page links.
Ordinary numbers and standalone markers with no text to their left are ignored.
During indexing, four-stroke handwritten hash marks become clean native hash
geometry in the same position. Their reference labels remain searchable after
the ink has become geometry.
Separated, end-of-line task outlines become consistent 48-by-48-page-pixel
squares. A handwritten check becomes a clean check inside the same-sized square.
Only the outline and check are replaced; the handwritten label is preserved.
Tracked box coordinates are updated, and a checked tracked task is completed
even when its checkmark extends above the box. Existing untracked boxes are
tidied without retroactively creating To-Do items. Native title/link strokes
and square-looking letters within words are not converted.

Summary uses a small offline grounded AI/NLP summarizer: bilingual
English/French word-frequency and novelty ranking selects representative body
passages across the whole note, excluding recognized headlines, tasks (including
completed tasks), and references. Short, heading-like fragments are omitted;
substantive fragments are phrased as prose without inventing facts. Wrapped
English/French clauses are reconstructed before ranking, with preference for
verb-bearing body prose; incomplete endings and over-budget sentences are omitted
rather than disguised as complete sentences.
Selected material is composed into one back-cover-style synopsis, with a thematic
opening and neutral prose, rather than a list of excerpts. It covers the whole
note at once, not the currently open page. Substantial notes are condensed into
about 10–15 lines, using the same 20-point font as Tasks. Summary has no source-page
links, including in incomplete-page warnings. Other features retain their links.
The synopsis is grounded in saved OCR, not a generative language model; OCR errors
and unsupported subject matter can still limit coherence.
Short notes are not padded with fabricated text. It reads only Supernote's
already-saved `RECOGNTEXT` blocks; it never launches page OCR. Recognize pages
in Notes first. Pages without saved OCR contribute no text, and the panel
explicitly explains an empty Summary. Detection still uses targeted recognition
for boxed dates, titles and reference labels, not whole-page handwriting.
Summary generation and storage are separate from detection checkpoints: a
detection failure cannot prevent reading saved OCR, and a Summary failure cannot
discard a successful index. No note content
is sent to an external AI service. Unchanged note revisions and exclusions reuse
the saved Summary without rereading OCR or rewriting the index. Indexing reads
independent page metadata concurrently, shares stroke samples across detections,
loads the saved index/checkpoint/Summary together, and saves geometry once per
changed page while preserving completed-page checkpoints.
Review OCR has been removed. Existing saved corrections are retained for
compatibility. Recognized text, indexes and completed-page checkpoints now use
the plugin host's private ProducteeV storage, separate from task state.
The old `MyStyle/producteev-digests.json` is copied exactly once when no private
index exists, then retained untouched as a legacy backup. Later cloud copies
cannot replace the private index. Diagnostic logs also use private storage.
This avoids syncing generated checkpoints and temporary files on every page;
it does not disable Supernote sync or bypass note-change checks. Actual note
saves still trigger normal sync. The SDK provides no supported sync-pause API.
Private caches survive plugin restarts, but may need rebuilding after host data
is cleared. Refresh older indexes to use the new detection rules.
If Supernote cannot recognize a reference label, boxed date, or title, indexing
continues and the panel shows an incomplete count; select **Show incomplete
pages** for details.
Recent indexes dates enclosed in approximately closed single-stroke rectangles,
recognizable separated border strokes, or snapped rectangular geometry. The
border is excluded from OCR. When the box contains only a valid date, supported
borders are straightened into thin, black native geometry on their original
layer; the date handwriting is not changed. Recognition is conservative and
may miss incomplete or ambiguous borders. Other boxes and
ambiguous OCR numbers are left untouched. Indexing now makes these targeted
shape edits to the current note, saving them before reading the next page.
Each date is paired with the last readable headline before it on the same page.
If there is none, the first readable headline on that page is used, even below
the date. Only pages without a readable headline fall back to an earlier page.
Tap a headline to open its page; the separate page icon opens the boxed date's page.
Up to 15 newest dates have single-line, ellipsized headlines and source-page
icons; the list scrolls when the available height cannot fit the buttons.
Unboxed dates and separate OCR suggestion rows are no
longer displayed. Existing correction data is preserved for compatibility.
Dates must include a year. Main menu's **Date format** defaults to **DD/MM/YYYY**
(DD/MM/AAAA) and offers **MM/DD/YYYY**, **YYYY-MM-DD**, **DD.MM.YYYY** and **DD-MM-YYYY**.
The saved choice controls numeric interpretation and display. ISO dates and
English/French month names remain unambiguous. Dates are always sorted by their
normalized calendar value, newest first, never by the formatted string.
Changing format reinterprets saved date text without running OCR again.
Use the floating icon or the note's plugin toolbar to return to the indexes.

Main menu contains **Summary into digest: ON/OFF**, initially ON for upgrade
compatibility. ON gives each note with a nonempty saved-OCR Summary one
ProducteeV-managed entry in Supernote's native **Digest** app. OFF stops
automatic writes without deleting existing entries; Summary stays available
inside ProducteeV. The **Create digest** button in Summary works in either
mode: it refreshes the saved-OCR Summary, creates or updates the managed native
entry, and opens the installed Digest app. It does not select a particular
native editing screen. Subsequent
Summary refreshes update that entry using the note's stable file identity instead of
creating another entry. Ownership is stored separately from the plugin index,
so resetting the index does not delete or duplicate native digests. Existing
manual Digest entries are not edited or deleted. The plugin-managed entry's
body is replaced on refresh, so edits to that generated body may be overwritten.
Identity/readback conflicts and native synchronization failures leave the plugin index available
and are reported explicitly.

Open the generated overview in Digest to read it using Supernote's native text
layout. Native note-source navigation requires a visible Digest anchor in the
note; ProducteeV does not insert extra text over handwriting to create one.
The native source label is attribution only, not a clickable backlink.
Use the page icons in the ProducteeV panel to return to individual source pages.
The native integration uses the installed Digest provider and was tested with
Digest 1.00.154 on the Nomad.

The handwritten Nomad test bench verified eight normalized hash marks,
equal-sized empty and checked task squares, completion of a tracked task,
reference labels, and boxed dates linked to the preceding page's headline.
The generated native Digest displayed the complete saved overview, while all
six pre-existing manual entries retained their audit fingerprints.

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

### Install over Wi-Fi

Wi-Fi is an alternative to USB for APK installation. Both laptop and Supernote
must be on the same trusted network, with ADB connections allowed between
them. Install [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools)
on the laptop and allow sideloading on the Supernote. Bluetooth is not an ADB
transport supported by this helper.

If the device exposes **Wireless debugging** in Android Developer options,
enable it and pair once using the pairing address and code shown on the device:

```powershell
adb pair PAIRING_IP:PAIRING_PORT
```

Then use the **IP address and port for connecting** shown on the Wireless
debugging screen (the connection port can differ from the pairing port):

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App classwiz -Build false -WifiAddress 192.168.1.42:37001
```

If that menu is unavailable, a USB connection can enable legacy ADB over
Wi-Fi. **This is not a secure pairing mechanism:** traffic is unencrypted,
and other devices on the network may be able to access the Supernote without
authorization. A Wi-Fi password does not protect against other users of the
same network. Prefer USB or paired Wireless debugging.

To proceed on a trusted network, connect USB, enable USB debugging and accept
the authorization prompt if one appears. Find the Supernote's Wi-Fi IP address
in its network settings. Substitute that address below; port 5555 is used when
no port is specified. The helper displays a warning and requires you to type
`YES` before enabling legacy Wi-Fi ADB.

```powershell
powershell -ExecutionPolicy Bypass -File .\adb-install.ps1 -App classwiz -Build false -WifiAddress 192.168.1.42 -EnableWifi
```

For unattended use only, add `-AcceptInsecureWifi` to acknowledge the same risk
without the prompt. This does not secure the connection.

The install is directed to Wi-Fi even while the USB cable remains connected.
After setup, unplug USB and omit `-EnableWifi` on subsequent installs while
TCP/IP debugging remains enabled. If multiple USB devices are connected, add
`-Device USB_SERIAL` to select one; find serials with `adb devices -l` before
enabling TCP/IP. A restart or network change may require reconnecting or
repeating setup.

USB-assisted TCP/IP debugging exposes a legacy ADB listener on the network.
When finished,
connect the USB cable and run `adb -s 192.168.1.42:5555 usb` with the actual
Wi-Fi address to return ADB to USB mode; USB ADB may not be available while
TCP/IP mode is active. If the Wi-Fi connection is unavailable, restart the device
and check that USB debugging is working. For paired wireless debugging, disable
Wireless debugging in the device settings when finished. Do not expose ADB to
the internet. See the [Android ADB Wi-Fi instructions](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi)
for connection troubleshooting.

## iCloud Drive browser app

The Android app is now the primary path: it opens iCloud Drive directly in the Supernote browser shell and keeps the authenticated session in the app itself.

There is no longer a PC-side sync bridge in this repository.
