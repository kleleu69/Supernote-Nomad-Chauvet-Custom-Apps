const mockCapabilities = jest.fn();
const mockInspect = jest.fn();
const mockSync = jest.fn();
const mockOpen = jest.fn();
const mockNativeModules = {
  NativeDigests: {
    getNativeDigestCapabilities: mockCapabilities,
    inspectNativeDigest: mockInspect,
    syncNativeDigest: mockSync,
    openDigestApp: mockOpen,
  },
};

jest.mock('react-native', () => ({NativeModules: mockNativeModules}));

const path = '/storage/emulated/0/Note/synthetic.note';
const identity = 'producteev.overview.v1.' + 'c'.repeat(64);
const api = () => require('../src/nativeDigests');
const result = (status = 'created', content = 'Overview') => ({
  status,
  readbackVerified: true,
  sourceAssociationVerified: false,
  sourceAttributionVerified: true,
  recoveredOwnership: false,
  identity,
  sourcePath: path,
  sourceType: 2,
  sourcePage: '1',
  fileId: 'synthetic-file',
  pageId: 'synthetic-page',
  openabilityVerified: false,
  sourceLinkStatus: 'disabled-no-embedded-anchor',
  nativeSourceClickable: false,
  row: {
    id: '42',
    rowUri: 'content://com.ratta.supernote.knowledge.provider/knowledge/42',
    content,
    fingerprint: 'a'.repeat(64),
    sourcePath: path,
    sourceType: 2,
    sourcePage: '1',
    fileId: 'synthetic-file',
    pageId: null,
    nativeSourceClickable: false,
    nativeDigestIdentifier: identity,
    owner: 'com.boxtodo.nativeDigests.v1',
    lastModifiedTime: 123,
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSync.mockReset().mockResolvedValue(result());
});

test.each(['created', 'updated', 'unchanged'])('passes through verified native %s readback', async status => {
  const nativeResult = result(status);
  mockSync.mockResolvedValueOnce(nativeResult);
  expect(await api().syncNativeDigest(path, ['Overview'])).toBe(nativeResult);
  expect(mockSync).toHaveBeenCalledWith(path, 'Overview');
  // CRUD status must never be treated as a UI/backlink verification.
  expect(nativeResult.openabilityVerified).toBe(false);
  expect(nativeResult.sourceLinkStatus).toBe('disabled-no-embedded-anchor');
  expect(nativeResult.nativeSourceClickable).toBe(false);
  expect(nativeResult.row.pageId).toBeNull();
  expect(nativeResult.pageId).toBe('synthetic-page'); // Still valid note evidence.
});

test('opens the installed native Digest app and surfaces failed launches', async () => {
  mockOpen.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(api().openNativeDigestApp()).resolves.toBeUndefined();
  await expect(api().openNativeDigestApp()).rejects.toThrow('did not open');
  const error = new Error('activity unavailable');
  mockOpen.mockRejectedValueOnce(error);
  await expect(api().openNativeDigestApp()).rejects.toBe(error);
});

test('joins lines while preserving whitespace and literal markup', async () => {
  const text = '  Overview\n[ref]  ';
  mockSync.mockResolvedValueOnce(result('updated', text));
  await api().syncNativeDigest(path, ['  Overview', '[ref]  ']);
  expect(mockSync).toHaveBeenCalledWith(path, text);
});

test('accepts recovered first-insert ownership with canonical source and the same existing row', async () => {
  const recovered = result('unchanged', 'Réunion');
  recovered.recoveredOwnership = true;
  recovered.row.id = '12';
  recovered.row.rowUri = 'content://com.ratta.supernote.knowledge.provider/knowledge/12';
  mockSync.mockResolvedValueOnce(recovered);
  expect(await api().syncNativeDigest(path, 'Réunion')).toBe(recovered);
  expect(mockSync).toHaveBeenCalledTimes(1); // No JS reinsert/retry after native recovery.
});

test.each([null, {}, 7, ['ok', null], '', [], ['  '], Array(2)])(
  'rejects invalid summaries before native code: %p',
  async summary => {
    await expect(api().syncNativeDigest(path, summary)).rejects.toThrow();
    expect(mockSync).not.toHaveBeenCalled();
  },
);

test('rejects oversized text without truncating, including UTF-16 surrogate pairs', async () => {
  await expect(api().syncNativeDigest(path, 'x'.repeat(15001))).rejects.toThrow('15000');
  await expect(api().syncNativeDigest(path, '\u{1F4DD}'.repeat(7501))).rejects.toThrow('15000');
  expect(mockSync).not.toHaveBeenCalled();
});

test('allows the exact provider text limit', async () => {
  const text = 'x'.repeat(15000);
  mockSync.mockResolvedValueOnce(result('created', text));
  expect((await api().syncNativeDigest(path, text)).row.content).toBe(text);
});

test.each(['relative.note', '/Note/document.pdf', '', '/Note/bad\0.note', null])(
  'rejects invalid note paths: %s',
  async invalidPath => {
    await expect(api().syncNativeDigest(invalidPath, 'Overview')).rejects.toThrow();
    await expect(api().inspectNativeDigest(invalidPath)).rejects.toThrow();
    expect(mockSync).not.toHaveBeenCalled();
    expect(mockInspect).not.toHaveBeenCalled();
  },
);

test.each([
  'E_NATIVE_DIGEST_PERMISSION', 'E_NATIVE_DIGEST_SCHEMA',
  'E_NATIVE_DIGEST_OWNERSHIP_CONFLICT', 'E_NATIVE_DIGEST_DUPLICATES',
  'E_NATIVE_DIGEST_READBACK', 'E_NATIVE_DIGEST_PERSISTENCE',
])('surfaces %s and exact write/recovery diagnostics without local fallbacks', async code => {
  const failure = Object.assign(new Error('Native operation failed'), {
    code, userInfo: {stage: 'readback', mayHaveWritten: true},
  });
  mockSync.mockRejectedValueOnce(failure);
  await expect(api().syncNativeDigest(path, 'Overview')).rejects.toBe(failure);
  expect(mockSync).toHaveBeenCalledTimes(1); // No unsafe automatic retry.
});

test.each([
  null, {}, {status: 'created'}, {...result(), status: 'failed'},
  {...result(), readbackVerified: false},
  {...result(), sourceAssociationVerified: true},
  {...result(), sourceAttributionVerified: false},
  {...result(), sourceAttributionVerified: undefined},
  {...result(), openabilityVerified: true},
  {...result(), sourceLinkStatus: 'verified'},
  {...result(), sourceLinkStatus: 'requires-embedded-digest-anchor'},
  {...result(), nativeSourceClickable: true},
  {...result(), nativeSourceClickable: undefined},
  {...result(), row: {...result().row, id: 42}},
  {...result(), row: {...result().row, content: 'Different text'}},
  {...result(), row: {...result().row, fileId: 'other-note'}},
  {...result(), row: {...result().row, pageId: 'other-page'}},
  {...result(), row: {...result().row, pageId: 'synthetic-page'}},
  {...result(), row: {...result().row, pageId: undefined}},
  {...result(), row: {...result().row, nativeSourceClickable: true}},
  {...result(), row: {...result().row, nativeSourceClickable: undefined}},
  {...result(), row: {...result().row, nativeDigestIdentifier: 'other-owner'}},
  {...result(), row: {...result().row, owner: 'manual'}},
  {...result(), row: {...result().row, sourceType: 1}},
  {...result(), row: {...result().row, sourcePath: '/Note/other.note'}},
  {...result(), row: {...result().row, sourcePath: 'Note/synthetic.note'}},
  {...result(), row: {...result().row, rowUri: 'content://other/42'}},
  {...result(), row: {...result().row, fingerprint: ''}},
  {...result(), identity: undefined, row: {...result().row, nativeDigestIdentifier: undefined}},
])('rejects incomplete or inconsistent native success readback %#', async nativeResult => {
  mockSync.mockResolvedValueOnce(nativeResult);
  await expect(api().syncNativeDigest(path, 'Overview')).rejects.toThrow('inconsistent readback');
});

test('read-only diagnostics expose audit fingerprints without manual contents', async () => {
  const audit = {
    algorithm: 'SHA-256', scope: 'active provider-visible rows', capturedAt: 123,
    columns: ['id', 'content', 'metadata'],
    rows: [{id: '7', contentFingerprint: 'a'.repeat(64), rowFingerprint: 'b'.repeat(64)}],
  };
  const capabilities = {crudImplemented: true, openabilityVerified: false, audit};
  const inspection = {ownedDigestCount: 0, row: null, audit};
  mockCapabilities.mockResolvedValueOnce(capabilities);
  mockInspect.mockResolvedValueOnce(inspection);
  expect(await api().getNativeDigestCapabilities()).toBe(capabilities);
  expect(await api().inspectNativeDigest(path)).toBe(inspection);
  expect(mockInspect).toHaveBeenCalledWith(path);
  expect(Object.keys(audit.rows[0])).toEqual(['id', 'contentFingerprint', 'rowFingerprint']);
  expect(mockSync).not.toHaveBeenCalled();
});

test.each([
  ['not-synced', null, null],
  ['requires-embedded-digest-anchor', true, 'synthetic-page'],
  ['disabled-no-embedded-anchor', false, null],
])('inspection preserves actual %s state rather than claiming migration happened', async (status, clickable, pageId) => {
  const inspection = {
    sourceLinkStatus: status,
    nativeSourceClickable: clickable,
    row: clickable === null ? null : {...result().row, pageId, nativeSourceClickable: clickable},
  };
  mockInspect.mockResolvedValueOnce(inspection);
  expect(await api().inspectNativeDigest(path)).toBe(inspection);
  expect(mockSync).not.toHaveBeenCalled();
});

test('migration and subsequent refresh reuse owned row12 without enabling its source control', async () => {
  const updated = result('updated');
  updated.recoveredOwnership = true;
  updated.row.id = '12';
  updated.row.rowUri = 'content://com.ratta.supernote.knowledge.provider/knowledge/12';
  const unchanged = {...updated, status: 'unchanged', recoveredOwnership: false};
  mockSync.mockResolvedValueOnce(updated).mockResolvedValueOnce(unchanged);
  const first = await api().syncNativeDigest(path, 'Overview');
  const second = await api().syncNativeDigest(path, 'Overview');
  expect(first.row.id).toBe('12');
  expect(second.row.id).toBe(first.row.id);
  expect(first.sourceAssociationVerified).toBe(false);
  expect(second.sourceAttributionVerified).toBe(true);
  expect(second.row.pageId).toBeNull();
  expect(second.row.nativeDigestIdentifier).toBe(identity);
  expect(second.row.nativeSourceClickable).toBe(false);
});

test('native read-only query failures are propagated, not replaced with empty results', async () => {
  const failure = new Error('Permission denied');
  mockCapabilities.mockRejectedValueOnce(failure);
  mockInspect.mockRejectedValueOnce(failure);
  await expect(api().getNativeDigestCapabilities()).rejects.toBe(failure);
  await expect(api().inspectNativeDigest(path)).rejects.toBe(failure);
});

test('a JS reload/reset does not cache, delete or reassign native ownership', async () => {
  mockSync.mockResolvedValueOnce(result('created')).mockResolvedValueOnce(result('unchanged'));
  const first = await api().syncNativeDigest(path, 'Overview');
  jest.resetModules();
  const second = await api().syncNativeDigest(path, 'Overview');
  expect(second.row.id).toBe(first.row.id);
  expect(second.status).toBe('unchanged');
  expect(mockSync).toHaveBeenCalledTimes(2);
});

test('an absent native module is an explicit error on every public API', async () => {
  const saved = mockNativeModules.NativeDigests;
  delete mockNativeModules.NativeDigests;
  try {
    await expect(api().getNativeDigestCapabilities()).rejects.toThrow('bridge is unavailable');
    await expect(api().inspectNativeDigest(path)).rejects.toThrow('bridge is unavailable');
    await expect(api().syncNativeDigest(path, 'Overview')).rejects.toThrow('bridge is unavailable');
  } finally {
    mockNativeModules.NativeDigests = saved;
  }
});
