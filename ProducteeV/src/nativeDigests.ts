import {NativeModules} from 'react-native';

/**
 * Call AFTER a successful index save:
 *   const result = await syncNativeDigest(path, digest.summary.lines);
 * Summary may instead be a string. Body text is not trimmed or truncated.
 *
 * Native code serializes writers, journals a per-note ID/token/fingerprint in
 * host-private preferences, re-discovers owned entries on restart, verifies
 * identity before updating, and reads back after CRUD. Index reset does not
 * remove native entries or ownership. Native manual entries are never adopted.
 * Collection and ID-query source paths are normalized to the same absolute
 * namespace before native ownership/fingerprint checks; raw audits stay intact.
 * An interrupted first insert is recovered by its existing identity/token,
 * including when the journal still has no confirmed row ID/fingerprint.
 * OUR generated entry's body/managed source fields are REPLACED on refresh;
 * concurrent manual changes to that generated body need not be preserved.
 *
 * Errors (permission/schema/ownership/duplicates/readback/persistence) reject
 * unchanged. error.userInfo.stage and mayHaveWritten distinguish a preflight
 * failure from an ambiguous write. Inspect before retrying; NEVER clear ownership
 * or delete provider rows to recover. No global transaction with other processes.
 *
 * IMPORTANT: native Digest has deliberately NON-CLICKABLE source attribution.
 * We omit ONLY metadata.note_pageId: native setSourceInfo then clears the source
 * click listener while retaining the source note name/page label. Note source
 * type/path, note_fileId, note_page and unique_identifier are preserved.
 * No visible anchor is inserted and no note is changed. Source-page navigation
 * remains available in ProducteeV, NOT native Digest. sourceAssociationVerified
 * is false; sourceAttributionVerified means attribution fields passed readback.
 * Top-level pageId is evidence read from the note; row.pageId is null after sync.
 * Inspection reports the ACTUAL existing state, including legacy clickable rows;
 * capabilities.sourceLinkPolicy describes the desired policy, not current rows.
 *
 * Device checks (CRUD does not launch UI; openNativeDigestApp does):
 * 1. getNativeDigestCapabilities(), inspectNativeDigest(syntheticNotePath).
 * 2. sync twice => created, unchanged; change text => updated, same row.id.
 * 3. Reload plugin/reset only JS index; inspect/sync => same owned row.
 * 4. In native Digest, select the note's entry and verify exact overview text.
 * 5. Verify native source attribution is NOT clickable (no delete-link error).
 *    Existing entries migrate in place: first sync => updated, same row.id;
 *    next identical sync => unchanged. Check row.pageId=null,
 *    nativeSourceClickable=false, sourceLinkStatus=disabled-no-embedded-anchor.
 * 6. Confirm all pre-existing manual native entries remain unchanged.
 *    capabilities.audit / inspection.audit contain each active native row ID,
 *    content SHA-256 and full provider-visible row SHA-256 (no manual contents).
 *    Compare BEFORE/AFTER by ID, excluding the returned auto-managed row ID.
 *    Hidden fields, deleted rows, tags and handwriting-file bytes are not audited.
 *
 * Installed-schema/consumer evidence is documented in NativeDigestsModule.kt.
 */
export type NativeDigestAudit = {
  algorithm: 'SHA-256';
  scope: string;
  capturedAt: number;
  columns: string[];
  rows: {id: string; contentFingerprint: string; rowFingerprint: string}[];
};

type ProviderCapabilities = {
  crudImplemented: true;
  writePermissionVerified: false;
  openabilityVerified: false;
  crossProcessAtomic: false;
  sourceLinkPolicy: 'disabled-no-embedded-anchor';
  providerUri: string;
  insertUri: string;
  updateUri: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  matchesInspectedVersion: boolean;
  columns: string[];
  ownershipStorage: string;
};

export type NativeDigestCapabilities = ProviderCapabilities & {audit: NativeDigestAudit};

export type NativeDigestRow = {
  id: string;
  rowUri: string;
  content: string;
  fingerprint: string;
  sourcePath: string;
  sourceType: 2;
  sourcePage: '1';
  fileId: string;
  pageId: string | null;
  nativeSourceClickable: boolean;
  nativeDigestIdentifier: string;
  owner: string;
  lastModifiedTime: number;
};

type SourceEvidence = {
  identity: string;
  sourcePath: string;
  sourceType: 2;
  sourcePage: '1';
  fileId: string;
  pageId: string; // Actual source note evidence, not the native row association.
  openabilityVerified: false;
  sourceLinkStatus: 'disabled-no-embedded-anchor' | 'requires-embedded-digest-anchor' | 'not-synced';
  nativeSourceClickable: boolean | null;
};

export type NativeDigestInspection = SourceEvidence & {
  capabilities: ProviderCapabilities;
  audit: NativeDigestAudit;
  ownershipRecordPresent: boolean;
  persistedId: string | null;
  persistedFingerprint: string | null;
  ownedDigestCount: 0 | 1;
  row: NativeDigestRow | null;
};

export type NativeDigestSyncResult = SourceEvidence & {
  status: 'created' | 'updated' | 'unchanged';
  readbackVerified: true;
  sourceAssociationVerified: false;
  sourceAttributionVerified: true;
  sourceLinkStatus: 'disabled-no-embedded-anchor';
  nativeSourceClickable: false;
  recoveredOwnership: boolean;
  row: NativeDigestRow & {pageId: null; nativeSourceClickable: false};
};

type Bridge = {
  getNativeDigestCapabilities(): Promise<NativeDigestCapabilities>;
  inspectNativeDigest(path: string): Promise<NativeDigestInspection>;
  syncNativeDigest(path: string, text: string): Promise<NativeDigestSyncResult>;
  openDigestApp(): Promise<boolean>;
};

function bridge(): Bridge {
  const native = NativeModules.NativeDigests;
  if (!native) {
    throw new Error('Native Digest bridge is unavailable. Rebuild/deploy the plugin before checking native Digest support.');
  }
  return native;
}

function validatePath(path: string): void {
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0') || !/\.note$/i.test(path)) {
    throw new Error('Native Digest requires an absolute .note path.');
  }
}

export async function getNativeDigestCapabilities(): Promise<NativeDigestCapabilities> {
  return bridge().getNativeDigestCapabilities();
}

export async function inspectNativeDigest(path: string): Promise<NativeDigestInspection> {
  validatePath(path);
  return bridge().inspectNativeDigest(path);
}

export async function openNativeDigestApp(): Promise<void> {
  if (await bridge().openDigestApp() !== true) {
    throw new Error('The native Digest app did not open.');
  }
}

export async function syncNativeDigest(path: string, summary: string | readonly string[]): Promise<NativeDigestSyncResult> {
  validatePath(path);
  if (typeof summary !== 'string' && (!Array.isArray(summary) ||
      Array.from(summary).some(line => typeof line !== 'string'))) {
    throw new Error('Native Digest summary must be text or an array of text lines.');
  }
  const text = typeof summary === 'string' ? summary : summary.join('\n');
  if (!text.trim() || text.length > 15000) {
    throw new Error('Native Digest summary must contain 1..15000 UTF-16 units; it will not be silently truncated.');
  }
  const result = await bridge().syncNativeDigest(path, text);
  // An old/stale module or incomplete result must not look like native success.
  if (!result || !['created', 'updated', 'unchanged'].includes(result.status) ||
      result.readbackVerified !== true || result.sourceAssociationVerified !== false ||
      result.sourceAttributionVerified !== true ||
      typeof result.identity !== 'string' || !/^producteev\.overview\.v1\.[0-9a-f]{64}$/.test(result.identity) ||
      typeof result.fileId !== 'string' || !result.fileId ||
      typeof result.pageId !== 'string' || !result.pageId ||
      typeof result.sourcePath !== 'string' || !result.sourcePath.startsWith('/') ||
      result.sourceType !== 2 || result.sourcePage !== '1' ||
      !result.row || typeof result.row.id !== 'string' || !/^[1-9]\d*$/.test(result.row.id) ||
      result.row.content !== text || result.row.nativeDigestIdentifier !== result.identity ||
      result.row.fileId !== result.fileId || result.row.pageId !== null ||
      result.row.nativeSourceClickable !== false ||
      result.row.owner !== 'com.boxtodo.nativeDigests.v1' ||
      typeof result.row.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(result.row.fingerprint) ||
      result.row.sourcePath !== result.sourcePath || result.row.sourceType !== 2 || result.row.sourcePage !== '1' ||
      result.row.rowUri !== `content://com.ratta.supernote.knowledge.provider/knowledge/${result.row.id}` ||
      result.sourceLinkStatus !== 'disabled-no-embedded-anchor' ||
      result.nativeSourceClickable !== false ||
      typeof result.recoveredOwnership !== 'boolean' ||
      result.openabilityVerified !== false) {
    throw Object.assign(
      new Error('Native Digest returned an incomplete or inconsistent readback. Inspect ownership before retrying.'),
      {code: 'E_NATIVE_DIGEST_READBACK', userInfo: {stage: 'js-readback', mayHaveWritten: true}},
    );
  }
  return result;
}
