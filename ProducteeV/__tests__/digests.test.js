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

test('scan indexes dated headers with preceding titles and retains their page', async () => {
  const box = (text, top) => ({type: 500, textBox: {
    textContentFull: text, textRect: {left: 20, top, right: 400, bottom: top + 20},
  }});
  const titleStroke = {type: 0, uuid: 'title', numInPage: 3};
  const fileApi = {
    getNoteTotalPageNum: async () => ok(2),
    getElements: async page => ok(page === 0 ? [titleStroke] : [box('Réunion 05/12/2026 équipe', 30), box('06/12/2026', 500)]),
    getTitles: async (path, pages) => ok(pages[0] === 0 ? [{style: 2, Y: 40, controlTrailNums: [3]}] : []),
    getPageSize: async () => ok({width: 1000, height: 1000}),
  };
  const commApi = {recognizeElements: async () => ok('Project'), recycleElement: jest.fn()};
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.recentDates).toEqual([{
    date: '2026-12-05', text: 'Réunion 05/12/2026 équipe', page: 1, title: 'Project',
  }]);
});

test('matches title strokes by their bounds when the device omits stroke references', async () => {
  const stroke = (uuid, left, top, right, bottom) => ({
    type: 0, uuid, recognizeResult: {
      up_left_point_x: left, up_left_point_y: top,
      down_right_point_x: right, down_right_point_y: bottom,
    },
  });
  const fileApi = {
    getNoteTotalPageNum: async () => ok(2),
    getElements: async page => ok(page === 0 ? [
      stroke('first', 10, 100, 100, 150), stroke('second', 10, 200, 100, 250),
      stroke('outside', 200, 200, 220, 250),
    ] : [{type: 500, textBox: {
      textContentFull: '09/12/2026', textRect: {left: 20, top: 20, right: 200, bottom: 40},
    }}]),
    getTitles: async (path, pages) => ok(pages[0] === 0 ? [
      {style: 1, X: 10, Y: 100, width: 90, height: 50},
      {style: 2, X: 10, Y: 200, width: 90, height: 50},
    ] : []),
    getPageSize: async () => ok({width: 1000, height: 1000}),
  };
  const commApi = {
    recognizeElements: async elements => ok(elements.map(element => element.uuid).join(' ')),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.headings).toEqual([{page: 0, text: 'first'}]);
  expect(digest.recentDates).toEqual([{
    date: '2026-12-09', text: '09/12/2026', page: 1, title: 'second',
  }]);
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

test('continues indexing later pages when Supernote cannot recognize a drawing', async () => {
  const drawing = {type: 0, uuid: 'drawing'};
  const writing = {type: 0, uuid: 'writing'};
  const fileApi = {
    getNoteTotalPageNum: async () => ok(2),
    getElements: async page => ok(page === 0 ? [drawing] : [writing]),
    getTitles: async () => ok([]),
    getPageSize: async () => ok({width: 100, height: 100}),
  };
  const commApi = {
    recognizeElements: async ([element]) => element === drawing
      ? {success: false, error: {code: 117, message: 'Recognition failed'}}
      : ok('Meeting 123'),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.pages).toEqual([
    {page: 0, text: '', recognitionUnavailable: true},
    {page: 1, text: 'Meeting 123'},
  ]);
  expect(digest.references).toMatchObject([{value: '123', count: 1}]);
  expect(digest.summary.sentences).toContainEqual({page: 1, text: 'Meeting 123'});
  expect(digest.warnings).toEqual([{page: 0, parts: ['handwriting']}]);
  expect(commApi.recycleElement).toHaveBeenCalledTimes(2);
});

test('marks a null recognition result incomplete and continues to later pages', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(2),
    getElements: async page => ok([{type: 0, uuid: String(page)}]),
    getTitles: async () => ok([]),
    getPageSize: async () => ok({width: 100, height: 100}),
  };
  const commApi = {
    recognizeElements: async ([element]) => ok(element.uuid === '0' ? null : 'Reference 123'),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.pages[0]).toEqual({page: 0, text: '', recognitionUnavailable: true});
  expect(digest.warnings).toEqual([{page: 0, parts: ['handwriting']}]);
  expect(digest.references).toMatchObject([{value: '123'}]);
  expect(commApi.recycleElement).toHaveBeenCalledTimes(2);
});

test('reports unreadable titles and continues to index dates', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ok([{type: 500, textBox: {
      textContentFull: '05/12/2026', textRect: {left: 20, top: 20, right: 200, bottom: 40},
    }}]),
    getTitles: async () => ok([{style: 1, controlTrailNums: [2]}]),
    getPageSize: async () => ok({width: 1000, height: 1000}),
  };
  const digest = await scanNote('/test.note', fileApi, {recycleElement: jest.fn()});
  expect(digest.recentDates).toMatchObject([{date: '2026-12-05', page: 0}]);
  expect(digest.warnings).toEqual([{page: 0, parts: ['titles']}]);
});

function currentNoteFixture() {
  const fileApi = {
    getNoteTotalPageNum: jest.fn(async () => ok(1)),
    getElements: jest.fn(async () => ok([
      {type: 500, textBox: {textContentFull: 'Reference 007'}},
    ])),
    getTitles: jest.fn(async () => ok([])),
    getPageSize: jest.fn(async () => ok({width: 100, height: 100})),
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
