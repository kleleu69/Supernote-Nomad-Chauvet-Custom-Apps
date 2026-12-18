# ProducteeV 1.4.4 - InkHub submission

Prepared for manual submission, not submitted or approved by InkHub.
Check the current InkHub form's field limits and requirements before uploading.

## Listing fields

- **Name:** ProducteeV
- **Version:** 1.4.4
- **Build:** 31, Release
- **Suggested category:** Productivity
- **Author:** kleleu69
- **License:** MIT; retain the included original copyright notice.
- **Device:** Supernote Nomad with plugin-enabled Chauvet firmware.
- **Source and support:** https://github.com/kleleu69/Supernote-Nomad-Chauvet-Custom-Apps
- **Plugin package:** `ProducteeV-1.4.4.snplg`
- **Icon:** [assets/icon.png](assets/icon.png)
- **Presentation cover:** [assets/inkhub-cover.png](assets/inkhub-cover.png), 1404 x 1872 pixels.

### Short description

Turn handwriting into tasks, references, boxed-date indexes and a native Digest, offline.

### Full description

Make your notes do things.

ProducteeV brings four practical views to your Supernote Nomad:

- **Tasks:** Write a task and draw a small square to its right. ProducteeV creates
  a native To-Do task; ticking its tracked square completes it. Recognized
  empty and checked task squares are tidied to the same size.
- **References:** Follow reference text with `#`, such as `Project specification #`.
  Numbered markers such as `Project specification #007` also work. Recognized
  handwritten hash marks become neat native geometry.
- **Recent dates:** Enclose a date including its year in a rectangle. ProducteeV
  straightens recognized date borders and pairs dates with the latest preceding
  Supernote headline, including headlines on earlier pages. Up to 15 newest
  dates fit on one screen.
- **Summary and native Digest:** An offline extractive summarizer selects
  up to 30 lines from OCR already saved by Supernote, without running new page
  recognition. Summary uses the Tasks font size. Each note with a nonempty
  Summary gets one automatically updated entry in Supernote's Digest app,
  rather than another duplicate each time.

Inline page icons return to the original pages from the plugin. A square
shortcut at the bottom right folds and unfolds the panel. The gear immediately
to its left appears only while the panel is displayed in Notes and opens
Main menu, which contains the Floating icon option. The shortcut is 20% smaller.
ProducteeV opens on Tasks. Navigation follows Tasks, Recent dates, References,
Summary. Features refresh in that order without opening their tabs.
Unchanged notes reuse their saved index and interrupted scans resume.
The shortcut and note processing are available only in the foreground Notes
editor. Every feature, including task totals, follows the active note.

### What's new in 1.4.4

- References use compact Tasks-style rows with inline source-page icons.
- Note overview is renamed Summary, with the same readable font size as Tasks.
- Summary reads saved Supernote OCR only, separately from detection; no full-page
  OCR requests and no loss of indexing results when Summary generation fails.
- Event-driven refresh order: Tasks, Recent dates, References, Summary.
- Completed-page dates and references update while indexing continues.
- Gear shortcut beside ProducteeV opens Main menu; Floating icon moves there.
- Gear is hidden while the panel is folded; the floating shortcut is 20% smaller.
- Every panel opening starts on Tasks.
- Foreground recovery clears failed-revision blocks after delayed notifications.
  Reopening ProducteeV resumes retained checkpoints without resetting the index.

### What's new in 1.4.3

- Completed-page checkpoints retain recognition and index metadata per note.
- Reopening the plugin after switching apps or restarting it resumes unchanged
  notes at the next unfinished page, without repeating earlier OCR.
- Changed notes restart safely; Refresh index intentionally starts from scratch.
- Partial scans are not published as native Digests.
- SDK failures caused by leaving Notes do not block the next resume attempt.

### What's new in 1.4.2

- Unreadable symbol/date-border point data produces a page warning, not a
  fatal failure that restarts indexing from the beginning. The ink is preserved.
- Completed indexes with warnings are reused for unchanged notes.
- Fatal failures do not auto-retry the same revision; edit the note or use
  Refresh index to try again.

### What's new in 1.4.1

- Notes-only launcher: hidden in other apps and restored on returning to Notes.
- Active-note task lists and totals, without changing tasks from other notes.
- Foreground and note-context guards stop stale indexing and task actions.

### What's new in 1.4.0

- Automatic, per-note native Digest overviews; existing manual Digest entries
  are preserved.
- Neat native hash marks and equal-sized empty/ticked task squares.
- Trailing-hash references and completion of checked tracked tasks during indexing.
- Boxed dates associated with preceding headlines, limited to the newest 15.
- Faster cached indexing, inline native action icons and thin separators.
- Fixed square floating shortcut, last-feature memory and clearer feature descriptions.
- Removed Review OCR and the redundant Close button.

## Compatibility and important limitations

- Functional testing was performed on a Supernote Nomad running
  `Chauvet.E103.2612031001.2605_release`, with native Digest 1.00.154.
  Other devices and firmware versions are not certified. The publication
  package uses the Release build configuration.
- Uses the device's configured English or French recognition language; it
  does not force both recognition languages simultaneously.
- OCR can be wrong. The first index of a large note can take time.
  Notes are indexed when used, not bulk-processed across the library.
- Recognized symbol/date borders are replaced in the original note. Keep
  backups and review detections. Indexing tidies existing untracked task boxes
  without retroactively creating To-Do items.
- The native Digest source label identifies the note but is not a clickable
  backlink. Use ProducteeV's page icons to open source pages.
- Native Digest integration depends on the installed provider. Failures are
  reported without discarding the plugin index. Generated entries found to
  have been edited outside ProducteeV are reported as conflicts.
- Foreground monitoring uses the privileged Nomad plugin host's task-stack API.
  Unsupported hosts report an error and keep the shortcut and note work
  disabled rather than showing an unscoped overlay. No polling service is used.

## Privacy and permissions

ProducteeV performs recognition and summarization locally and does not upload
notes to an external AI service. Indexes and preferences stay on the device.
Tasks and generated Digests are stored in the native Supernote apps; any sync
configured for those apps remains governed by the user's Supernote settings.

The plugin requests note file read/write access. Its floating shortcut may
require display-over-other-apps permission for the plugin host.
The native payload declares installed-package queries for Supernote app icons
and SDK storage permissions (`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`,
`MANAGE_EXTERNAL_STORAGE`, and `MOUNT_UNMOUNT_FILESYSTEMS`).
These declarations remain subject to the host's granted permissions.
The upload kit includes no personal notes, task database or device screenshots.

## Installation and upgrades

Upload the `.snplg` file to InkHub, not the surrounding submission-kit ZIP.
Attach the cover and icon in their corresponding fields, if requested.

For manual installation, copy the `.snplg` file to `MyStyle`, then select it in
**Settings > Apps > Plugins > Select Plugin Package** and enable ProducteeV.
Open a note and choose ProducteeV from the Notes plugin toolbar.

This update retains the existing plugin identity
`bx7t0d0plg4k9m2q` / `BoxTodo`; install it as an update, not a second plugin.
Do not delete existing task state, preferences or native Digest ownership data.
The normal package does not reset users' indexes or tasks.

## Maintainer checklist

- Verify `SHA256SUMS.txt` against the extracted upload-kit files.
- Upload `ProducteeV-1.4.4.snplg`; use the included listing and artwork.
- Confirm InkHub's current compatibility, policy and any signing requirements;
  this kit does not assert store acceptance or a production signing identity.
- If linking source, publish the corresponding local source changes first;
  preparing this kit does not commit, push or create a GitHub Release.
- Submit manually after reviewing the listing. Nothing is published automatically.

To rebuild from this source, run from the ProducteeV directory:

```powershell
.\buildPlugin.ps1 -BuildVariant Release
```
