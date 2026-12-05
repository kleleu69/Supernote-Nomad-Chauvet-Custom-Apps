import {createIdleScheduler, referenceIndex, scanCurrentNote, scanNote, summarizePages} from '../src/digests';

const ok = result => ({success: true, result});

test('offline summary selects relevant passages without inventing text and keeps page provenance', () => {
  const summary = summarizePages([
    {page: 0, text: 'Opening remark. Battery power saves energy. Battery power lasts longer.'},
    {page: 2, text: 'Battery power reduces charging. An unrelated detail. Another detail. Final note.'},
  ]);
  expect(summary.sentences.length).toBe(5);
  expect(summary.sentences).toContainEqual({page: 0, text: 'Battery power saves energy.'});
  expect(summary.sentences).toContainEqual({page: 2, text: 'Battery power reduces charging.'});
  expect(summary.sentences.map(item => item.page)).toEqual([...summary.sentences.map(item => item.page)].sort());
});

test('offline summary deduplicates passages and preserves numeric punctuation', () => {
  const summary = summarizePages([
    {page: 0, text: 'Reference 12.5 is important.\nReference 12.5 is important.'},
    {page: 1, text: 'Autre référence 002.'},
  ]);
  expect(summary.sentences).toEqual([
    {page: 0, text: 'Reference 12.5 is important.'},
    {page: 1, text: 'Autre référence 002.'},
  ]);
});

test('offline summary does not choose standalone numeric references as passages', () => {
  const summary = summarizePages([{page: 0, text: '24680\nReference 24680\n123'}]);
  expect(summary.sentences).toEqual([{page: 0, text: 'Reference 24680'}]);
});

test('pen activity postpones indexing until the entire idle period has passed', () => {
  jest.useFakeTimers();
  try {
    const scan = jest.fn();
    const schedule = createIdleScheduler(scan, 15000);
    schedule();
    jest.advanceTimersByTime(14000);
    schedule();
    jest.advanceTimersByTime(14000);
    expect(scan).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(scan).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(60000);
    expect(scan).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('references retain leading zeros, counts, pages and the 20 digit limit', () => {
  expect(referenceIndex([
    {page: 0, text: '001 001 12345678901234567890 123456789012345678901'},
    {page: 3, text: '001'},
  ])).toEqual([
    {value: '001', count: 3, pages: [{page: 0, count: 2}, {page: 3, count: 1}]},
    {value: '12345678901234567890', count: 1, pages: [{page: 0, count: 1}]},
  ]);
});

test('scan reads all pages and recognizes first-style titles from their strokes', async () => {
  const stroke = {type: 0, uuid: 'stroke', numInPage: 3};
  const fileApi = {
    getNoteTotalPageNum: jest.fn(async () => ok(2)),
    getElements: jest.fn(async page => ok(page === 0 ? [stroke] : [
      {type: 500, uuid: 'text', textBox: {textContentFull: 'Reference 007'}},
    ])),
    getTitles: jest.fn(async (path, pages) => ok(pages[0] === 0 ? [
      {style: 1, controlTrailNums: [3]}, {style: 2, controlTrailNums: [3]},
    ] : [])),
    getPageSize: jest.fn(async () => ok({width: 100, height: 100})),
  };
  const commApi = {
    recognizeElements: jest.fn(async () => ok('Title 42')),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.headings).toEqual([{page: 0, text: 'Title 42'}]);
  expect(digest.references.map(r => r.value)).toEqual(['42', '007']);
  expect(digest.extracts.map(p => p.page)).toEqual([0, 1]);
  expect(commApi.recycleElement).toHaveBeenCalledTimes(2);
});

test('a failed page read aborts rather than returning an incomplete digest', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ({success: false, error: {message: 'locked'}}),
  };
  await expect(scanNote('/test.note', fileApi, {})).rejects.toThrow('locked');
});

test('elements are recycled even when recognition fails', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ok([{type: 0, uuid: 'stroke'}]),
    getTitles: async () => ok([]),
    getPageSize: async () => ok({width: 100, height: 100}),
  };
  const commApi = {recognizeElements: async () => ({success: false}), recycleElement: jest.fn()};
  await expect(scanNote('/test.note', fileApi, commApi)).rejects.toThrow('Recognition');
  expect(commApi.recycleElement).toHaveBeenCalledWith('stroke');
});

function currentNoteFixture() {
  const fileApi = {
    getNoteTotalPageNum: jest.fn(async () => ok(1)),
    getElements: jest.fn(async () => ok([
      {type: 500, textBox: {textContentFull: 'Reference 007'}},
    ])),
    getTitles: jest.fn(async () => ok([])),
  };
  const commApi = {getCurrentFilePath: jest.fn(async () => ok('/test.note'))};
  const noteApi = {saveCurrentNote: jest.fn(async () => ok(true))};
  const native = {noteRevision: jest.fn(async () => 'revision')};
  return {fileApi, commApi, noteApi, native};
}

test('saves the active note before reading its index', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  expect(noteApi.saveCurrentNote.mock.invocationCallOrder[0])
    .toBeLessThan(fileApi.getElements.mock.invocationCallOrder[0]);
  expect(digest.references[0].value).toBe('007');
});

test('does not scan if saving the current note fails', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  noteApi.saveCurrentNote.mockResolvedValue(ok(false));
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1))
    .rejects.toThrow('Could not save');
  expect(fileApi.getElements).not.toHaveBeenCalled();
});

test('rejects a scan if pen activity occurs during it', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  let version = 0;
  fileApi.getTitles.mockImplementation(async () => {
    version++;
    return ok([]);
  });
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => version))
    .rejects.toThrow('changed while indexing');
});

test('rejects a scan if the active note changes', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  commApi.getCurrentFilePath.mockResolvedValueOnce(ok('/test.note')).mockResolvedValueOnce(ok('/other.note'));
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1))
    .rejects.toThrow('changed while indexing');
});
