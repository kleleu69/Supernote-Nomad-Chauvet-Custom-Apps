# ProducteeV 2.0.1 - InkHub submission

Prepared for manual submission, not submitted or approved by InkHub.
Check the current InkHub form's field limits and requirements before uploading.

## Listing fields

- **Name:** ProducteeV
- **Version:** 2.0.1
- **Build:** 65, Release
- **Suggested category:** Productivity
- **Author:** kleleu69
- **License:** MIT; retain the included original copyright notice.
- **Device:** Supernote Nomad with plugin-enabled Chauvet firmware.
- **Source and support:** https://github.com/kleleu69/Supernote-Nomad-Chauvet-Custom-Apps
- **Plugin package:** `ProducteeV-2.0.1.snplg`
- **Icon:** [assets/icon.png](assets/icon.png)
- **Presentation cover:** [assets/inkhub-cover.png](assets/inkhub-cover.png), 1404 x 1872 pixels.

### Short description

Turn handwriting into tasks, references, boxed dates and fast summaries with optional native Digests.

### Full description

Make your notes do things.

ProducteeV brings four practical views to your Supernote Nomad:

- **Tasks:** Write a task and draw a small square to its right. ProducteeV creates
  a native To-Do task; ticking its tracked square completes it. Recognized
  empty and checked task squares are tidied to the same size.
- **References:** Follow reference text with `#`, such as `Project specification #`.
  Numbered markers such as `Project specification #007` also work. Recognized
  handwritten hash marks become neat native geometry.
- **Recent:** Enclose a date including its year in a rectangle. ProducteeV
  recognizes supported single- and multi-stroke borders and snapped lines,
  straightens them only when the contents are an exact date, and pairs dates with
  the last preceding readable headline on the same page. If none precedes the
  date, it uses the first readable headline on that page, then an earlier page
  only if the page has no readable headline. Tap a headline
  to open its source. Main menu offers common date formats, defaulting to
  DD/MM/YYYY (DD/MM/AAAA). The newest 15 dates are shown; the list scrolls
  when the available height is too small for the buttons.
- **Summary and native Digest:** An offline English/French summarizer condenses
  body material across the whole note into a back-cover-style synopsis of about 10–15 lines,
  excluding recognized headlines, tasks and references. It reads OCR already
  saved by Supernote, never running new page recognition, and uses the Tasks
  font size, without page links. Main menu's **Summary into digest: ON/OFF** controls automatic
  export (initially ON). OFF keeps Summary local and never deletes existing
  native entries. **Create digest** works in either mode: it creates or updates
  the note's managed entry and opens the native Digest app.

Inline page icons in Tasks, Recent and References return to their source pages. A square
shortcut at the bottom right folds and unfolds the panel. The gear immediately
to its left appears only while the panel is displayed in Notes and opens
Main menu, which contains the Floating icon option. The shortcut is 20% smaller.
ProducteeV opens on Tasks. Navigation follows Tasks, Recent, References,
Summary. Features refresh in that order without opening their tabs.
Unchanged notes reuse their saved index, interrupted scans resume, and edited
notes rescan only their changed pages.
The shortcut and note processing are available only in the foreground Notes
editor. Every feature, including task totals, follows the active note.

### What's new in 2.0.1

- Navigating to another page in a note no longer prevents unchanged pages from
  being reused; only real changes to shared note settings (such as the
  recognition language) force a complete rescan.
- Straightening a rectangle, hash or task square no longer aborts the scan: when
  the host saves the change immediately, ProducteeV adopts the new note revision
  only after natively proving that, among the pages already processed, only pages
  it wrote itself have changed. Any other change still stops the scan.

### What's new in 2.0.0

- Incremental indexing: after a note changes, ProducteeV verifies that all earlier
  bytes of the note file are intact, compares each page's own metadata, and rescans
  only edited, moved or added pages. Unchanged pages reuse their saved headlines,
  dates, references and warnings without page reads or handwriting recognition.
  Any unverifiable change falls back to the previous full, safe scan.
- Interrupted scans and partial checkpoints can now be combined with the last
  complete index, so progress is no longer lost when the note is edited.
- Timing diagnostics report how many pages were reused.

### What's new in 1.4.20

- Keep page reads and handwriting recognition sequential after device benchmarks showed no meaningful benefit from overlapping them.

### What's new in 1.4.17

- Skip unnecessary stroke reads for shapes that cannot be task boxes.

### What's new in 1.4.16

- Reduce repeated list refreshes during indexing while still saving every completed page.

### What's new in 1.4.15

- Read candidate date-border strokes in bounded batches.

### What's new in 1.4.14

- Avoid repeatedly straightening task squares and checkmarks for one-pixel native rounding differences.

### What's new in 1.4.13

- Retry interrupted scans after note activity settles, including events with no
  stroke data.
- Straighten detected rough native polygons around exact dates.
- Avoid repeated SDK reads for unavailable stroke samples.

### What's new in 1.4.12

- Experimental cross-revision prefix reuse is disabled pending validation with
  real edits, page moves, and synchronization.
- Revision-conflict retries continue only when additional pages are completed.

### What's new in 1.4.9

- A revision conflict gets one automatic retry after the note is idle; repeated
  conflicts stop and are reported. Changed revisions still restart safely.

### What's new in 1.4.8

- Dates above a page's first headline now use that same-page headline rather
  than one from an earlier page. Existing indexes can be reused.

### What's new in 1.4.7

- Detects supported separated and loosely open date borders as well as snapped
  lines, and straightens only borders containing an exactly recognized date.
- Better small handwritten hash and task-square detection. Detection proceeds
  in Tasks, Recent, References order before each completed page is published.
- Recent uses the preceding headline and larger circular page buttons. It
  scrolls on shorter screens instead of clipping the buttons.
- Rebuilds older detection caches once while retaining tasks and preferences.

### What's new in 1.4.6

- Persistent common date-format choices, defaulting to day/month/year.
- Calendar-value sorting and links to the preceding readable headline.
- Typed headline support and bare-hash references retained despite ordinary text
  to their right; multiple markers do not reuse earlier labels.
- Partial refresh retains explicitly labelled cached entries from unscanned pages.
- One continuous whole-note synopsis with a thematic opening, without source links.
- Stricter prose selection omits imperatives, arrow-led actions, missing-subject
  or late-predicate OCR fragments and trivial modal phrases. Auxiliary verbs
  cannot become synopsis topics; recurring body concepts supply a thematic opening.
- Private indexes, checkpoints and diagnostic logs avoid repeated Supernote
  uploads during indexing. The legacy MyStyle index migrates once and is kept
  untouched; a later cloud copy cannot overwrite a private checkpoint.
- Supernote sync remains enabled and note-write safety checks are unchanged.
  Actual note saves still sync normally; no supported SDK sync-pause API exists.
- Older detection caches are rebuilt once; existing tasks and preferences are retained.

### What's new in 1.4.5

- Faster indexing: concurrent independent metadata reads, shared stroke samples,
  one index snapshot read, and one geometry save per changed page.
- Whole-note English/French prose summaries target 10–15 lines; short notes are
  never padded. Recognized headlines, open/completed tasks and references are
  excluded, including multi-sentence feature labels.
- Wrapped OCR clauses are reconstructed before ranking. Verb-bearing body prose
  is preferred to isolated labels, and oversized sentences are not silently cut.
- Cached Summary skips OCR reads and index writes when its source and exclusions
  are unchanged.
- Persisted **Summary into digest: ON/OFF** in Main menu; initially ON.
- **Create digest** in Summary creates/updates the native entry and opens Digest,
  even with automatic export OFF. It does not open a specific editing screen.
- Upgrade retains existing tasks, indexes, preferences and native Digest ownership.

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
- Boxed dates associated with page headlines, limited to the newest 15.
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
- Recognized symbol/date borders are replaced in the original note. Detection is
  conservative and may miss ambiguous or incomplete outlines. Keep
  backups and review detections. Indexing tidies existing untracked task boxes
  without retroactively creating To-Do items.
- Multi-stroke date-border rectification has been checked by local replay, but
  has not yet been verified on handwritten notes on the device.
- The native Digest source label identifies the note but is not a clickable
  backlink. Use ProducteeV's page icons to open source pages.
- Native Digest integration depends on the installed provider. Failures and
  identity/readback conflicts are reported without discarding the plugin index.
  The plugin-managed entry's body is replaced on refresh; edits to that generated
  body may be overwritten. Unrelated manual entries are never edited or deleted.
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
- Upload `ProducteeV-2.0.1.snplg`; use the included listing and artwork.
- Confirm InkHub's current compatibility, policy and any signing requirements;
  this kit does not assert store acceptance or a production signing identity.
- If linking source, publish the corresponding local source changes first;
  preparing this kit does not commit, push or create a GitHub Release.
- Submit manually after reviewing the listing. Nothing is published automatically.

To rebuild from this source, run from the ProducteeV directory:

```powershell
.\buildPlugin.ps1 -BuildVariant Release
```
