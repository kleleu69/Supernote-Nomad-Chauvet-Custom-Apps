const mockReadText = jest.fn();
const mockWriteText = jest.fn();

jest.mock('react-native', () => ({
  NativeModules: {BoxTodoNative: {readText: (...args) => mockReadText(...args), writeDigestTextAtomic: (...args) => mockWriteText(...args)}},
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
    expect(digest.summary.sentences[0].text).toBe('Reference #123.');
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
