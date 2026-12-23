# ProducteeV — verification and improvement backlog

Per repo policy, runtime behavior is validated live on the Supernote Nomad.
Tick an item only after testing on a physical device, and note the plugin
version and Digest/To-Do app versions used.

## Verified on device (regression test bench)

Re-run these after any change to indexing, geometry or digest code:

- [ ] Eight normalized hash marks become clean native hash geometry
- [ ] Empty and checked task squares are equal-sized (48x48 page pixels)
- [ ] A handwritten check completes the corresponding tracked To-Do task
- [ ] Reference labels are indexed and searchable after ink becomes geometry
- [ ] Boxed dates link to the preceding page's headline
- [ ] Generated native Digest shows the complete saved overview
- [ ] Pre-existing manual Digest entries keep their audit fingerprints

## Needs on-device verification

Behavior currently implemented but not confirmed on the Nomad:

- [ ] 2.0 incremental indexing: after editing one page by hand, only that page (plus pages
      whose own metadata changed) is rescanned; Recent, References and headlines of
      other pages stay identical (compare the `reusedPages` count in the diagnostic log).
      Reuse after merely navigating between pages was observed on 2.0.0 (79 pages reused)
- [ ] 2.0 after a page is inserted, moved or erased, the shifted pages are rescanned
      and no stale entries remain
- [ ] 2.0 after Supernote cloud sync of the note, indexing either reuses pages or
      falls back to a complete scan without errors
- [ ] Event-driven To-Do synchronization on provider changes
- [ ] Task refresh when opening the panel
- [ ] Note context and reminders checked while writing (no background polling)
- [ ] Automatic return-only wakeup after switching apps (depends on host
      foreground lifecycle events); otherwise document the manual reopen flow
- [ ] Quick-lift versus hold distinction for Snap (currently disabled in code)
- [ ] Snap and ProducteeV acting on the same stroke (known overlap)
- [ ] Foreground-task notification behavior when leaving Notes or screen off
- [ ] Display-over-other-apps permission flow on the actual plugin host

## Improvement track (requires device re-test after each change)

- [ ] Split `App.tsx` (~33 KB) into per-feature panel components
- [ ] Split `src/digests.js` (~33 KB) into scheduler / references / summary modules
- [ ] Move stop-word lists and month names from `digests.js`/`dates.js` into data files
- [ ] Convert core logic modules (`geometry`, `dates`, `digests`, `symbols`) from JS to TS
- [ ] Name the two-digit-year pivot constant in `dates.js` (currently `< 70 -> 2000`)
      and add boundary tests (2069/2070)
- [ ] Update dev toolchain (TypeScript 5.0.4, Prettier 2.8.8, ESLint 8)
- [ ] Make `buildPlugin.ps1` self-check fail closed instead of skipping on error
- [ ] Cut a Git tag per release (currently 0 tags) aligned with `package.json` version

## Repo-level (outside ProducteeV)

- [ ] Storage Router: end-to-end note creation and saving through the app
- [ ] Storage Router: add a CI workflow (Gradle build)
