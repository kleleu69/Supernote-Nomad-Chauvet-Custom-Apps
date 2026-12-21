const mockReadText = jest.fn();
const mockWriteText = jest.fn();

jest.mock('react-native', () => ({
  NativeModules: {BoxTodoNative: {readDigestText: (...args) => mockReadText(...args), writeDigestTextAtomic: (...args) => mockWriteText(...args)}},
}));

beforeEach(() => {
  jest.resetModules();
  mockReadText.mockReset();
  mockWriteText.mockReset();
});

test('stores the note index separately without overwriting existing indexes', async () => {
  mockReadText.mockResolvedValue(JSON.stringify({'/other.note': {updated: 1}}));
  mockWriteText.mockResolvedValue(true);
  const {saveDigest} = require('../src/digestStore');
  await saveDigest('/new.note', {updated: 2});
  expect(mockWriteText).toHaveBeenCalledWith(
    JSON.stringify({'/other.note': {updated: 1}}),
    JSON.stringify({'/other.note': {updated: 1}, '/new.note': {updated: 2}}),
  );
});

test.each(['not JSON', ''])('does not overwrite invalid index data: %p', async text => {
  mockReadText.mockResolvedValue(text);
  const {saveDigest} = require('../src/digestStore');
  await expect(saveDigest('/new.note', {})).rejects.toThrow();
  expect(mockWriteText).not.toHaveBeenCalled();
});

test('creates a new index when the file is absent', async () => {
  mockReadText.mockResolvedValue(null);
  mockWriteText.mockResolvedValue(true);
  const {saveDigest} = require('../src/digestStore');
  await saveDigest('/new.note', {updated: 2});
  expect(mockWriteText).toHaveBeenCalledWith(
    null,
    JSON.stringify({'/new.note': {updated: 2}}),
  );
});

test('loads the active index, checkpoint and Summary consistently with one file read', async () => {
  const digest = {updated: 2};
  const checkpoint = {pages: [{page: 0, text: 'Completed'}]};
  const savedSummary = {summary: {lines: [{page: 0, text: 'Body'}]}, revision: 'revision'};
  mockReadText.mockResolvedValue(JSON.stringify({
    '/note.note': digest, __scanCheckpoints: {'/note.note': checkpoint},
    __savedOcrSummaries: {'/note.note': savedSummary},
  }));
  expect(await require('../src/digestStore').loadNoteData('/note.note')).toEqual({digest, checkpoint, savedSummary});
  expect(mockReadText).toHaveBeenCalledTimes(1);
});

test('serializes concurrent index updates so neither note is lost', async () => {
  let contents = null;
  mockReadText.mockImplementation(async () => contents);
  mockWriteText.mockImplementation(async (_expected, text) => {
    await Promise.resolve();
    contents = text;
    return true;
  });
  const {saveDigest} = require('../src/digestStore');
  await Promise.all([
    saveDigest('/first.note', {updated: 1}),
    saveDigest('/second.note', {updated: 2}),
  ]);
  expect(JSON.parse(contents)).toEqual({
    '/first.note': {updated: 1},
    '/second.note': {updated: 2},
  });
});

test('persists isolated scan checkpoints without exposing them as completed note indexes', async () => {
  let contents = JSON.stringify({'/old.note': {updated: 1}});
  mockReadText.mockImplementation(async () => contents);
  mockWriteText.mockImplementation(async (expected, text) => {
    expect(expected).toBe(contents);
    contents = text;
    return true;
  });
  const {saveScanCheckpoint, loadScanCheckpoint, loadDigests, saveDigest} = require('../src/digestStore');
  const first = {pages: [{page: 0, text: 'Saved recognition'}], revision: 'first'};
  const second = {pages: [{page: 0, text: 'Other note recognition'}], revision: 'second'};
  await Promise.all([saveScanCheckpoint('/first.note', first), saveScanCheckpoint('/second.note', second)]);
  expect(await loadScanCheckpoint('/first.note')).toEqual(first);
  expect(await loadScanCheckpoint('/second.note')).toEqual(second);
  expect(await loadDigests()).toEqual({'/old.note': {updated: 1}});
  await saveDigest('/first.note', {updated: 2});
  expect(await loadScanCheckpoint('/first.note')).toBeNull();
  expect(await loadScanCheckpoint('/second.note')).toEqual(second);
  expect(await loadDigests()).toEqual({'/old.note': {updated: 1}, '/first.note': {updated: 2}});
});

test('a failed checkpoint write is reported and preserves the prior saved progress', async () => {
  const saved = {pages: [{page: 0, text: 'Saved'}]};
  const contents = JSON.stringify({__scanCheckpoints: {'/note': saved}});
  mockReadText.mockResolvedValue(contents);
  mockWriteText.mockRejectedValue(new Error('storage unavailable'));
  const {saveScanCheckpoint, loadScanCheckpoint} = require('../src/digestStore');
  await expect(saveScanCheckpoint('/note', {pages: []})).rejects.toThrow('storage unavailable');
  expect(await loadScanCheckpoint('/note')).toEqual(saved);
});

test('Summary updates preserve completed indexes and partial progress for every note', async () => {
  let contents = JSON.stringify({'/note': {updated: 1}, __scanCheckpoints: {'/note': {pages: [{page: 0, text: 'done'}]}}});
  mockReadText.mockImplementation(async () => contents);
  mockWriteText.mockImplementation(async (expected, text) => { expect(expected).toBe(contents); contents = text; });
  const {saveNoteSummary, loadNoteSummary, loadDigests, loadScanCheckpoint} = require('../src/digestStore');
  await saveNoteSummary('/note', {lines: [{page: 3, text: 'Saved OCR'}]}, 'revision');
  await saveNoteSummary('/other', {lines: []}, 'other revision');
  expect(await loadDigests()).toEqual({'/note': {updated: 1}});
  expect(await loadScanCheckpoint('/note')).toEqual({pages: [{page: 0, text: 'done'}]});
  expect(await loadNoteSummary('/note')).toMatchObject({revision: 'revision', summary: {lines: [{page: 3, text: 'Saved OCR'}]}});
});

test('corrections update references and summaries and survive identical rescans', async () => {
    let contents = JSON.stringify({'/note': {
      updated: 1, pages: [{page: 0, text: 'Reference #12.'}], headings: [], corrections: [],
    }});
    mockReadText.mockImplementation(async () => contents);
    mockWriteText.mockImplementation(async (_expected, text) => { contents = text; return true; });
    const {saveDigest, saveOcrCorrection} = require('../src/digestStore');
    await saveOcrCorrection('/note', 0, 'Reference #12.', null, 'Reference #123.');
    let digest = JSON.parse(contents)['/note'];
    expect(digest.references[0].value).toBe('123');
    expect(digest.summary.sentences).toEqual([]);
    await saveDigest('/note', {updated: 2, pages: [{page: 0, text: 'Reference #12.'}], headings: []});
    digest = JSON.parse(contents)['/note'];
    expect(digest.corrections[0].text).toBe('Reference #123.');
    expect(digest.references[0].value).toBe('123');
});

test('retains but does not apply a correction if source OCR changes', async () => {
    let contents = JSON.stringify({'/note': {
      updated: 1, pages: [{page: 0, text: 'Old #12'}], headings: [],
      corrections: [{page: 0, source: 'Old #12', text: 'Corrected #123'}],
    }});
    mockReadText.mockImplementation(async () => contents);
    mockWriteText.mockImplementation(async (_expected, text) => { contents = text; return true; });
    const {saveDigest, saveOcrCorrection} = require('../src/digestStore');
    await saveDigest('/note', {updated: 2, pages: [{page: 0, text: 'New #456'}], headings: []});
    const digest = JSON.parse(contents)['/note'];
    expect(digest.corrections[0].text).toBe('Corrected #123');
    expect(digest.references[0].value).toBe('456');
    await expect(saveOcrCorrection('/note', 0, 'Old #12', null, 'Stale'))
      .rejects.toThrow('changed while editing');
    expect(mockWriteText).toHaveBeenCalledTimes(1);
});

test('rejects a stale correction when another edit wins', async () => {
    let contents = JSON.stringify({'/note': {
      updated: 1, pages: [{page: 0, text: 'Original'}], headings: [], corrections: [],
    }});
    mockReadText.mockImplementation(async () => contents);
    mockWriteText.mockImplementation(async (_expected, text) => { contents = text; return true; });
    const {saveOcrCorrection} = require('../src/digestStore');
    await saveOcrCorrection('/note', 0, 'Original', null, 'First');
    await expect(saveOcrCorrection('/note', 0, 'Original', null, 'Second')).rejects.toThrow('changed while editing');
    expect(JSON.parse(contents)['/note'].corrections[0].text).toBe('First');
});

test('a failed write is reported and does not block a later update', async () => {
  mockReadText.mockResolvedValue(null);
  mockWriteText.mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValueOnce(true);
  const {saveDigest} = require('../src/digestStore');
  await expect(saveDigest('/first.note', {})).rejects.toThrow('storage unavailable');
  await expect(saveDigest('/second.note', {})).resolves.toBeUndefined();
});

test('requires confirmation of ambiguous dates, preserves it on rescan and allows undo', async () => {
  let contents = null;
  mockReadText.mockImplementation(async () => contents);
  mockWriteText.mockImplementation(async (_expected, text) => { contents = text; return true; });
  const {saveDigest, confirmPossibleDate, removeDateConfirmation} = require('../src/digestStore');
  const scan = {
    pages: [{page: 0, text: '0711212026'}], dateLines: [{page: 0, y: 30, text: '0711212026'}],
    dateTitles: [],
  };
  await saveDigest('/note', scan);
  let digest = JSON.parse(contents)['/note'];
  expect(digest.recentDates).toEqual([]);
  expect(digest.possibleDates[0].date).toBe('2026-12-07');
  await expect(confirmPossibleDate('/note', 0, 30, '0711212026', '07/11/2026')).rejects.toThrow('changed');
  await confirmPossibleDate('/note', 0, 30, '0711212026', '07/12/2026');
  await saveDigest('/note', scan);
  digest = JSON.parse(contents)['/note'];
  expect(digest.recentDates[0].date).toBe('2026-12-07');
  expect(digest.possibleDates).toEqual([]);
  await removeDateConfirmation('/note', 0, 30, '0711212026', '07/12/2026');
  digest = JSON.parse(contents)['/note'];
  expect(digest.recentDates).toEqual([]);
  expect(digest.possibleDates).toHaveLength(1);
});

test('does not apply a date confirmation to changed OCR', async () => {
  let contents = null;
  mockReadText.mockImplementation(async () => contents);
  mockWriteText.mockImplementation(async (_expected, text) => { contents = text; return true; });
  const {saveDigest, confirmPossibleDate} = require('../src/digestStore');
  const scan = text => ({pages: [{page: 0, text}], dateLines: [{page: 0, y: 30, text}], dateTitles: []});
  await saveDigest('/note', scan('0711212026'));
  await confirmPossibleDate('/note', 0, 30, '0711212026', '07/12/2026');
  await saveDigest('/note', scan('0811212026'));
  const digest = JSON.parse(contents)['/note'];
  expect(digest.recentDates).toEqual([]);
  expect(digest.possibleDates[0].date).toBe('2026-12-08');
  await expect(confirmPossibleDate('/note', 0, 30, '0711212026', '07/12/2026')).rejects.toThrow('changed');
});
