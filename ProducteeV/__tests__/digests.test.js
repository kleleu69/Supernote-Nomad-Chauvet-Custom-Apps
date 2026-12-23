import {createIdleScheduler, mergeIndexCheckpoint, NoteRevisionChangedError, referenceIndex, refreshSavedSummary, scanCurrentNote, scanNote, summarizePages, summaryExclusions, summaryLines} from '../src/digests';
import {hashGeometry, taskSquareGeometry} from '../src/symbols';

const ok = result => ({success: true, result});

test('references remain indexed after their handwritten hash has become native geometry', async () => {
  const elements = [
    {type: 500, layerNum: 0, textBox: {textContentFull: 'AA7892-5',
      textRect: {left: 100, top: 400, right: 550, bottom: 480}}},
    {type: 500, layerNum: 0, textBox: {textContentFull: 'ordinary comments',
      textRect: {left: 730, top: 400, right: 1200, bottom: 480}}},
    ...hashGeometry({x1: 600, y1: 400, x2: 680, y2: 480})
      .map((geometry, i) => ({type: 700, numInPage: i + 1, layerNum: 0, geometry})),
  ];
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok(elements),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1404, height: 1872}),
  };
  const digest = await scanNote('/test.note', fileApi, {recycleElement: jest.fn()});
  expect(digest.pages[0].text).toBe('AA7892-5\nordinary comments');
  expect(digest.references).toEqual([{value: 'AA7892-5', count: 1,
    pages: [{page: 0, text: 'AA7892-5', count: 1, markerOnly: true}]}]);
  expect(digest.referenceLines).toEqual([{page: 0, text: 'AA7892-5 #'}]);
});

test('detects task squares, dates and labeled hashes in order before publishing the page', async () => {
  const task = taskSquareGeometry({x1: 600, y1: 100, x2: 648, y2: 148}, {width: 1404, height: 1872});
  const text = (value, left, top, right, bottom) => ({type: 500, layerNum: 0,
    textBox: {textContentFull: value, textRect: {left, top, right, bottom}}});
  const borderPoints = [{x: 400, y: 200}, {x: 600, y: 200}, {x: 600, y: 240}, {x: 400, y: 240}, {x: 400, y: 210}];
  const elements = [
    text('Task', 100, 100, 500, 148), {type: 700, numInPage: 1, layerNum: 0, geometry: task.outline},
    text('02/12/2026', 397, 203, 603, 237),
    {type: 0, numInPage: 2, layerNum: 0, maxX: 1872, maxY: 1404,
      recognizeResult: {up_left_point_x: 400, up_left_point_y: 200, down_right_point_x: 600, down_right_point_y: 240},
      stroke: {points: {size: async () => borderPoints.length,
        getRange: async () => borderPoints.map(p => ({x: p.y, y: 1404 - p.x}))}}},
    text('Reference', 100, 400, 500, 480),
    ...hashGeometry({x1: 600, y1: 400, x2: 680, y2: 480})
      .map((geometry, i) => ({type: 700, numInPage: i + 3, layerNum: 0, geometry})),
    ...hashGeometry({x1: 600, y1: 600, x2: 680, y2: 680})
      .map((geometry, i) => ({type: 700, numInPage: i + 7, layerNum: 0, geometry})),
  ];
  const order = [];
  const digest = await scanNote('/test.note', {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok(elements),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1404, height: 1872}),
  }, {recycleElement: jest.fn()}, undefined, undefined,
  async (_page, rectangles) => { expect(rectangles).toHaveLength(1); order.push('dates'); },
  async (_page, symbols) => {
    if (symbols.squares.length) order.push('tasks');
    if (symbols.hashes.length) { expect(symbols.hashes).toHaveLength(1); order.push('references'); }
  }, undefined, {onCheckpoint: async snapshot => { if (snapshot.pages.length) order.push('published'); }});
  expect(order).toEqual(['tasks', 'dates', 'references', 'published']);
  expect(digest.recentDates[0].date).toBe('2026-12-02');
  expect(digest.references.map(reference => reference.value)).toEqual(['Reference']);
});

test('a rough native polygon around an exact date is offered for straightening', async () => {
  const border = {type: 700, numInPage: 1, layerNum: 0, geometry: {type: 'GEO_polygon', points: [
    {x: 400, y: 200}, {x: 600, y: 201}, {x: 602, y: 240},
    {x: 401, y: 242}, {x: 400, y: 212},
  ]}};
  const elements = [border, {type: 500, layerNum: 0, textBox: {
    textContentFull: '18/12/2026', textRect: {left: 410, top: 210, right: 590, bottom: 230},
  }}];
  const straighten = jest.fn(async () => {});
  const digest = await scanNote('/test.note', {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok(elements),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1000, height: 1000}),
  }, {recycleElement: jest.fn()}, undefined, undefined, straighten);
  expect(straighten).toHaveBeenCalledWith(0, [expect.objectContaining({element: border})]);
  expect(digest.recentDates).toMatchObject([{date: '2026-12-18'}]);
});

test('already rendered ticked squares still reconcile task completion on a fresh scan', async () => {
  const target = taskSquareGeometry({x1: 600, y1: 400, x2: 648, y2: 448}, {width: 1404, height: 1872});
  const elements = [
    {type: 500, layerNum: 0, textBox: {textContentFull: 'Task',
      textRect: {left: 100, top: 390, right: 500, bottom: 450}}},
    {type: 700, numInPage: 1, layerNum: 0, geometry: target.outline},
    {type: 700, numInPage: 2, layerNum: 0, geometry: target.tick},
  ];
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok(elements),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1404, height: 1872}),
  };
  const callback = jest.fn();
  await scanCurrentNote('/test.note', fileApi, {getCurrentFilePath: async () => ok('/test.note')},
    {saveCurrentNote: async () => ok(true)}, {noteRevision: async () => 'revision'}, () => 1,
    undefined, undefined, false, callback);
  expect(callback).toHaveBeenCalledWith(0, [expect.objectContaining({box: target.box, checked: true, changes: []})]);
});

test('indexes a trailing standalone hash without treating orphan hashes as references', () => {
  expect(referenceIndex([{page: 9, text: 'AA7892-5 #\n10122008 #\n# ## ###\nSpecification #007'}]))
    .toEqual([
      {value: 'AA7892-5', count: 1, pages: [{page: 9, text: 'AA7892-5', count: 1, markerOnly: true}]},
      {value: '10122008', count: 1, pages: [{page: 9, text: '10122008', count: 1, markerOnly: true}]},
      {value: '007', count: 1, pages: [{page: 9, text: 'Specification', count: 1}]},
    ]);
});

test('offline summary selects relevant passages without inventing text and keeps page provenance', () => {
  const summary = summarizePages([
    {page: 0, text: 'Opening remark. Battery power saves energy. Battery power lasts longer.'},
    {page: 2, text: 'Battery power reduces charging. An unrelated detail. Another detail. Final note.'},
  ]);
  expect(summary.sentences.length).toBe(3);
  expect(summary.sentences).toContainEqual({page: 0, text: 'Battery power saves energy.'});
  expect(summary.sentences).toContainEqual({page: 2, text: 'Battery power reduces charging.'});
  expect(summary.sentences.map(item => item.page)).toEqual([...summary.sentences.map(item => item.page)].sort());
});

test('offline summary deduplicates passages and preserves numeric punctuation', () => {
  const summary = summarizePages([
    {page: 0, text: 'Reference 12.5 is important.\nReference 12.5 is important.'},
    {page: 1, text: 'Cette référence 002 est importante.'},
  ]);
  expect(summary.sentences).toEqual([
    {page: 0, text: 'Reference 12.5 is important.'},
    {page: 1, text: 'Cette référence 002 est importante.'},
  ]);
});

test('offline summary excludes standalone numeric references as well as bare numbers', () => {
  const summary = summarizePages([{page: 0, text: '24680\nReference 24680\n123'}]);
  expect(summary.sentences).toEqual([]);
});

test('English and French synopses fit fifteen real lines and retain internal source provenance', () => {
  const pages = Array.from({length: 40}, (_, page) => ({
    page, text: `Projet batterie ${page}: énergie durable et suivi des décisions. Battery planning improves delivery ${page}.`,
  }));
  const summary = summarizePages(pages);
  expect(summary.lines.length).toBeLessThanOrEqual(15);
  expect(summary.lines.length).toBeGreaterThan(0);
  for (const line of summary.lines) {
    expect(line.text.length).toBeLessThanOrEqual(64);
  }
  expect(summary.synopsis).not.toContain('\n');
  expect(summary.sentences.every(item => pages[item.page].text.includes(item.text))).toBe(true);
  const wrapped = summaryLines([{page: 3, text: 'abcdefghijklmno un projet'}], 5);
  expect(wrapped).toEqual([
    {page: 3, text: 'abcde'}, {page: 3, text: 'fghij'}, {page: 3, text: 'klmno'},
    {page: 3, text: 'un'}, {page: 3, text: 'proje'}, {page: 3, text: 't'},
  ]);
});

test('Summary excludes headlines, completed/open tasks and references without removing body discussion', () => {
  const text = 'Energy planning\nBuy insulation.\nSpecification #007\n[ ] Call supplier\n' +
    'Energy planning reduces costs because insulation lowers heat loss.\n' +
    'La rénovation améliore le confort et réduit la consommation.';
  const summary = summarizePages([{page: 0, text}], [
    {page: 0, text: 'Energy planning'}, {page: 0, text: 'Buy insulation'},
    {page: 0, text: 'Specification'},
  ]);
  expect(summary.sentences).toEqual([
    {page: 0, text: 'Energy planning reduces costs because insulation lowers heat loss.'},
    {page: 0, text: 'La rénovation améliore le confort et réduit la consommation.'},
  ]);
});

test('a substantial note produces 10–15 prose lines with early, middle and late page coverage', () => {
  const subjects = ['insulation', 'ventilation', 'financing', 'construction', 'delivery',
    'durability', 'training', 'manufacturing', 'maintenance', 'monitoring'];
  const pages = Array.from({length: 30}, (_, page) => ({
    page, text: `The ${subjects[page % subjects.length]} programme improves project performance at site${page}. ` +
      `Les équipes évaluent les résultats ${subjects[page % subjects.length]} pour réduire les coûts du site${page}.`,
  }));
  const summary = summarizePages(pages);
  expect(summary.lines.length).toBeGreaterThanOrEqual(10);
  expect(summary.lines.length).toBeLessThanOrEqual(15);
  expect(summary.sentences.some(item => item.page < 6)).toBe(true);
  expect(summary.sentences.some(item => item.page >= 12 && item.page < 18)).toBe(true);
  expect(summary.sentences.some(item => item.page >= 24)).toBe(true);
  expect(summary.sentences.every(item => /[.!?]$/.test(item.text))).toBe(true);
});

test('Summary turns substantive English/French fragments into prose and excludes whole multi-sentence features', () => {
  const task = 'Buy insulation. The supplier must deliver tomorrow.';
  const reference = 'The supplier specification remains confidential. Materials specification';
  const headline = 'Planning for the coming construction season';
  const summary = summarizePages([{page: 0, text: `${headline}\n${task}\n${reference} #007\n` +
    'Battery insulation delivery planning\nIsolation durable des bâtiments anciens\nEnergy planning reduces costs'}],
  summaryExclusions([{headings: [{page: 0, text: headline}],
    referenceLines: [{page: 0, text: `${reference} #007`}]}],
  [{page0: 0, title: task, status: 'completed'}]));
  expect(summary.sentences).toEqual([
    {page: 0, text: 'The note discusses battery insulation delivery planning.'},
    {page: 0, text: 'La note aborde le thème « isolation durable des bâtiments anciens ».'},
    {page: 0, text: 'Energy planning reduces costs.'},
  ]);
});

test('representative sampling includes the ending instead of truncating a large note at passage 2000', () => {
  const first = Array.from({length: 2200}, (_, i) => `Battery planning technical detail ${i}.`).join('\n');
  const summary = summarizePages([
    {page: 0, text: first},
    {page: 1, text: 'The final decision cancels procurement because financing is unavailable.'},
  ]);
  expect(summary.sentences).toContainEqual({
    page: 1, text: 'The final decision cancels procurement because financing is unavailable.',
  });
});

test('unchanged saved OCR and exclusions reuse Summary without rereading OCR or rewriting the index', async () => {
  const savedOcr = {readPages: jest.fn(async () => [{page: 0, text: 'Battery planning improves delivery.'}])};
  const native = {noteRevision: jest.fn(async () => 'revision')};
  const save = jest.fn();
  const summary = await refreshSavedSummary('/note.note', savedOcr, native, jest.fn(), save, jest.fn());
  savedOcr.readPages.mockClear();
  save.mockClear();
  const publish = jest.fn();
  expect(await refreshSavedSummary('/note.note', savedOcr, native, jest.fn(), save, publish,
    {cached: {revision: 'revision', summary}})).toBe(summary);
  expect(savedOcr.readPages).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  await refreshSavedSummary('/note.note', savedOcr, native, jest.fn(), save, publish,
    {cached: {revision: 'revision', summary}, exclusions: [{page: 0, text: 'Battery planning improves delivery.'}]});
  expect(savedOcr.readPages).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({lines: []}));
});

test('Summary reconstructs wrapped English/French clauses without joining across excluded headlines', () => {
  const summary = summarizePages([{page: 0, text:
    'A new NCR workflow has been created to\ntrack disagreement between entities on\na ticket.\n' +
    'La rénovation améliore le confort et\nréduit la consommation.\n' +
    'The team will rely on the\nProcurement decisions\nThe final decision cancels obsolete procurement.'}],
  [{page: 0, text: 'Procurement decisions'}]);
  expect(summary.sentences).toEqual([
    {page: 0, text: 'A new NCR workflow has been created to track disagreement between entities on a ticket.'},
    {page: 0, text: 'La rénovation améliore le confort et réduit la consommation.'},
    {page: 0, text: 'The final decision cancels obsolete procurement.'},
  ]);
});

test('Summary does not disguise an over-budget sentence as a complete fifteen-line summary', () => {
  const summary = summarizePages([
    {page: 0, text: 'The planning committee discusses ' + 'extensive technical details '.repeat(80) + 'and remains undecided.'},
    {page: 1, text: 'The final committee approved independent technical review.'},
  ]);
  expect(summary.sentences).toEqual([
    {page: 1, text: 'The final committee approved independent technical review.'},
  ]);
});

test('parallel page metadata failures recycle every successfully read SDK element', async () => {
  const recycleElement = jest.fn();
  const fileApi = {getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ok([{type: 500, uuid: 'body'}]),
    getTitles: async () => { throw new Error('title API unavailable'); }};
  await expect(scanNote('/note.note', fileApi, {recycleElement})).rejects.toThrow('title API unavailable');
  expect(recycleElement).toHaveBeenCalledWith('body');
});

test('date and symbol detection share each successful stroke sample read', async () => {
  const points = [{x: 400, y: 500}, {x: 448, y: 500}, {x: 448, y: 532}, {x: 400, y: 532}, {x: 400, y: 500}];
  const getRange = jest.fn(async () => points.map(p => ({x: p.y, y: 1000 - p.x})));
  const stroke = {type: 0, uuid: 'border', numInPage: 1, layerNum: 0, maxX: 1000, maxY: 1000,
    recognizeResult: {up_left_point_x: 400, up_left_point_y: 500, down_right_point_x: 448, down_right_point_y: 532},
    stroke: {points: {size: async () => points.length, getRange}}};
  const fileApi = {getNoteTotalPageNum: async () => ok(1), getElements: async () => ok([stroke]),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1000, height: 1000})};
  await scanNote('/note.note', fileApi, {recycleElement: jest.fn()});
  expect(getRange).toHaveBeenCalledTimes(1);
});

test('multiple date rectangles on one page require only one geometry save', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  commApi.recycleElement = jest.fn();
  const elements = Array.from({length: 3}, (_, i) => {
    const y = 200 + i * 200;
    const points = [{x: 400, y}, {x: 600, y}, {x: 600, y: y + 40}, {x: 400, y: y + 40}, {x: 400, y}];
    return [{type: 0, uuid: `border-${i}`, numInPage: i + 1, layerNum: 0, maxX: 1000, maxY: 1000,
      recognizeResult: {up_left_point_x: 400, up_left_point_y: y, down_right_point_x: 600, down_right_point_y: y + 40},
      stroke: {points: {size: async () => points.length, getRange: async () => points.map(p => ({x: p.y, y: 1000 - p.x}))}}},
      {type: 500, textBox: {textContentFull: `0${i + 7}/12/2026`,
        textRect: {left: 410, top: y + 10, right: 590, bottom: y + 30}}}];
  }).flat();
  fileApi.getElements.mockResolvedValue(ok(elements));
  fileApi.getPageSize.mockResolvedValue(ok({width: 1000, height: 1000}));
  commApi.createElement = jest.fn(async () => ok({type: 700, uuid: 'rectangle'}));
  commApi.modifyPageElements = jest.fn(async () => ok(true));
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  expect(digest.recentDates).toHaveLength(3);
  expect(noteApi.saveCurrentNote).toHaveBeenCalledTimes(2);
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
    schedule();
    schedule.cancel();
    jest.advanceTimersByTime(15000);
    expect(scan).toHaveBeenCalledTimes(1);
    schedule();
    jest.advanceTimersByTime(15000);
    expect(scan).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test('references require #digits and retain only their left text, zeros, counts and pages', () => {
  expect(referenceIndex([
    {page: 0, text: 'Alpha #001\nAlpha #001\nLarge #12345678901234567890\nIgnore #123456789012345678901\nNo marker 007'},
    {page: 3, text: 'Autre référence #001 right text\n#123'},
  ])).toEqual([
    {value: '001', count: 3, pages: [{page: 0, text: 'Alpha', count: 2}, {page: 3, text: 'Autre référence', count: 1}]},
    {value: '12345678901234567890', count: 1, pages: [{page: 0, text: 'Large', count: 1}]},
  ]);
});

test('scan reads all pages and recognizes first-style titles from their strokes', async () => {
  const stroke = {type: 0, uuid: 'stroke', numInPage: 3};
  const fileApi = {
    getNoteTotalPageNum: jest.fn(async () => ok(2)),
    getElements: jest.fn(async page => ok(page === 0 ? [stroke] : [
      {type: 500, uuid: 'text', textBox: {textContentFull: 'Reference #007'}},
    ])),
    getTitles: jest.fn(async (path, pages) => ok(pages[0] === 0 ? [
      {style: 1, controlTrailNums: [3]}, {style: 2, controlTrailNums: [3]},
    ] : [])),
    getPageSize: jest.fn(async () => ok({width: 100, height: 100})),
  };
  const commApi = {
    recognizeElements: jest.fn(async () => ok('Title #42')),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.headings).toEqual([{page: 0, text: 'Title #42'}]);
  expect(digest.references.map(r => r.value)).toEqual(['007']);
  expect(digest.extracts.map(p => p.page)).toEqual([1]);
  expect(commApi.recycleElement).toHaveBeenCalledTimes(2);
  expect(commApi.recognizeElements).toHaveBeenCalledTimes(1);
});

test.each(['symbols', 'date borders'])('an unavailable %s stroke on page 5 warns but indexes all later pages', async part => {
  const unreadable = {
    type: 0, uuid: 'unreadable', numInPage: 175, maxX: 1872, maxY: 1404,
    recognizeResult: {up_left_point_x: 700, up_left_point_y: 700,
      down_right_point_x: part === 'symbols' ? 740 : 900, down_right_point_y: 740},
    stroke: {points: {size: async () => -1, getRange: jest.fn()}},
  };
  const fileApi = {
    getNoteTotalPageNum: async () => ok(7),
    getElements: async page => ok([
      {type: 500, textBox: {textContentFull: page === 6 ? 'Final reference #007' : `Content page ${page + 1}`,
        textRect: {left: 100, top: 700, right: 650, bottom: 740}}},
      ...(page === 4 ? [unreadable] : []),
    ]),
    getTitles: async () => ok([]),
    getPageSize: async () => ok({width: 1404, height: 1872}),
  };
  const progress = jest.fn();
  const warning = jest.fn();
  const digest = await scanNote('/test.note', fileApi,
    {recognizeElements: async () => ok('Handwriting'), recycleElement: jest.fn()},
    progress, undefined, undefined, undefined, warning);
  expect(digest.pages).toHaveLength(7);
  expect(digest.references[0]).toMatchObject({value: '007', pages: [{page: 6, text: 'Final reference', count: 1}]});
  expect(progress).toHaveBeenLastCalledWith(7, 7);
  expect(digest.warnings).toEqual([{page: 4, parts: [expect.stringContaining(`${part}: stroke 175`)]}]);
  expect(warning).toHaveBeenCalledWith(4, expect.stringContaining('stroke 175'));
  expect(unreadable.stroke.points.getRange).not.toHaveBeenCalled();
  expect(unreadable.type).toBe(0);
});

test('unboxed dates are not included in the boxed-date index', async () => {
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
  expect(digest.recentDates).toEqual([]);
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
    ] : [{type: 700, geometry: {type: 'GEO_polygon', points: [
      {x: 10, y: 10}, {x: 210, y: 10}, {x: 210, y: 50}, {x: 10, y: 50},
    ]}}, {type: 500, textBox: {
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
    date: '2026-12-09', text: '', page: 1, title: 'second', titlePage: 0,
  }]);
});

test('whole-note synopsis has a thematic opening and continuous neutral prose, not a list of excerpts', () => {
  const summary = summarizePages([
    {page: 0, text: 'Battery planning improves delivery. I have compared insulation and charging.'},
    {page: 5, text: 'Battery planning reduces energy demand. We will confirm the training programme.'},
    {page: 9, text: 'The final review approved independent monitoring.'},
  ]);
  expect(summary.synopsis).toMatch(/^This note explores battery planning\./);
  expect(summary.synopsis).toContain('The author has compared');
  expect(summary.synopsis).toContain('The team will confirm');
  expect(summary.synopsis).toContain('independent monitoring');
  expect(summary.synopsis).not.toContain('\n');
  expect(summary.lines.length).toBeLessThanOrEqual(15);
});

test('synopsis topics come from recurring body phrases, never malformed OCR or task-like fragments', () => {
  const summary = summarizePages([
    {page: 0, text: 'The engineering team has completed independent technical review.\n' +
      'See if Jeff is available.\nWe should train our own.\nhe dmf knew est di an aitiu uh d- fallen a unique.'},
    {page: 1, text: 'The engineering team has confirmed the design.\n' +
      'TAE still monitored and also in need of workforce.\n- other people could provide training.\n' +
      'If men put you fell your bsm-tm.cat 8,6m.'},
  ]);
  expect(summary.synopsis).toMatch(/^This note explores engineering team\./);
  expect(summary.synopsis).toContain('independent technical review');
  expect(summary.synopsis).toContain('confirmed the design');
  for (const fragment of ['see if', 'train our own', 'dmf', 'also in', 'other people', 'bsm-tm']) {
    expect(summary.synopsis.toLowerCase()).not.toContain(fragment);
  }
});

test('a bare reference marker is retained when ordinary prose follows it', () => {
  expect(referenceIndex([{page: 0, text: 'Specification # ordinary comments'}]))
    .toEqual([{value: 'Specification', count: 1, pages: [{page: 0, text: 'Specification', count: 1, markerOnly: true}]}]);
});

test('synopsis rejects missing subjects, arrow-led actions and trivial modals without using auxiliary verb topics', () => {
  const summary = summarizePages([
    {page: 0, text: 'The engineering team has been moved to the main office.\n' +
      'In er a été me rotate your identifier for continued monitoring.\n' +
      'Could be.\n↳ The team could obtain extra equipment.'},
    {page: 1, text: 'The engineering team has been moved following the design review.\n' +
      'The final report approved independent technical monitoring.'},
  ]);
  expect(summary.synopsis).toMatch(/^This note explores engineering team\./);
  expect(summary.synopsis).toContain('independent technical monitoring');
  for (const fragment of ['explores been moved', 'In er', 'Could be', '↳', 'extra equipment']) {
    expect(summary.synopsis).not.toContain(fragment);
  }
});

test('synopsis omits imperatives and secondary-clause OCR verbs while retaining the whole-note cable theme', () => {
  const summary = summarizePages([
    {page: 0, text: 'Go over the organisation about what are the contents of a meeting.\n' +
      'Les tuya vont etre le siege de courant intuits entrainent fear participation are plan Messes.\n' +
      'Plusieurs systems emplient to VFD he plus critique est le DEL.\n' +
      'Even if they it was not there we would be fine.\n' +
      'Money wise, we must learn how to spend less.\n' +
      'The first question tested whether PVC cables fit the conduit.'},
    {page: 9, text: 'Copper cables can be tested following the design review.\n' +
      'Life safety functions will fire resistant cables, but other functions potentially.'},
  ]);
  expect(summary.synopsis).toMatch(/^This note explores cables\./);
  expect(summary.synopsis).toContain('PVC cables fit the conduit');
  expect(summary.synopsis).toContain('Copper cables can be tested');
  for (const fragment of ['Go over', 'Les tuya', 'Plusieurs systems', 'Even if', 'Money wise', 'potentially']) {
    expect(summary.synopsis).not.toContain(fragment);
  }
  expect(summary.lines.length).toBeLessThanOrEqual(15);
});

test('synopsis removes inline handwriting arrows and stray bullet punctuation, not source content', () => {
  const summary = summarizePages([{page: 0,
    text: 'The report has confirmed the design ↗ and the contractor has approved it ◦ .'}]);
  expect(summary.synopsis).toContain('The report has confirmed the design and the contractor has approved it.');
  expect(summary.synopsis).not.toMatch(/[↗◦]/);
});

test('synopsis topics exclude negation and task-like primary needs', () => {
  const summary = summarizePages([
    {page: 0, text: 'The site cables have not moved.\nVFD need an update from the manufacturer.'},
    {page: 9, text: 'Copper cables have not been tested following the design review.'},
  ]);
  expect(summary.synopsis).toMatch(/^This note explores cables\./);
  expect(summary.synopsis).not.toContain('and not');
  expect(summary.synopsis).not.toContain('VFD need');
  expect(summary.synopsis).toContain('have not been tested');
});

test('typed Supernote headlines label boxed dates without requesting handwriting OCR', async () => {
  const textBox = (text, left, top, right, bottom) => ({type: 500,
    textBox: {textContentFull: text, textRect: {left, top, right, bottom}}});
  const elements = [textBox('Delivery planning', 100, 100, 500, 140),
    textBox('02/12/2026', 620, 110, 820, 140),
    {type: 700, geometry: {type: 'GEO_polygon', points: [
      {x: 600, y: 100}, {x: 900, y: 100}, {x: 900, y: 150}, {x: 600, y: 150},
    ]}}];
  const recognizeElements = jest.fn();
  const digest = await scanNote('/test.note', {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok(elements),
    getPageSize: async () => ok({width: 1000, height: 1000}),
    getTitles: async () => ok([{style: 2, X: 100, Y: 100, width: 400, height: 40}]),
  }, {recognizeElements, recycleElement: jest.fn()});
  expect(digest.recentDates).toEqual([{date: '2026-12-02', text: '', page: 0,
    title: 'Delivery planning', titlePage: 0}]);
  expect(recognizeElements).not.toHaveBeenCalled();
});

test('partial refresh keeps unscanned saved entries but replaces completed pages and excludes deleted pages', () => {
  const old = {pages: [{page: 0, text: 'Old'}, {page: 1, text: 'Still saved'}, {page: 2, text: 'Deleted'}],
    referenceLines: [{page: 0, text: 'Removed #'}, {page: 1, text: 'Retained #'}, {page: 2, text: 'Deleted #'}]};
  const checkpoint = {totalPages: 2, pages: [{page: 0, text: 'New'}], referenceLines: []};
  const visible = mergeIndexCheckpoint(old, checkpoint);
  expect(visible.pages).toEqual([{page: 0, text: 'New'}, {page: 1, text: 'Still saved'}]);
  expect(visible.referenceLines).toEqual([{page: 1, text: 'Retained #'}]);
  expect(checkpoint.pages).toHaveLength(1);
  expect(checkpoint.referenceLines).toEqual([]);
});

test('a failed page read aborts rather than returning an incomplete digest', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ({success: false, error: {message: 'locked'}}),
    getTitles: async () => ok([]),
  };
  await expect(scanNote('/test.note', fileApi, {})).rejects.toThrow('locked');
});

test('elements are recycled even when recognition fails', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ok([{type: 0, uuid: 'stroke', numInPage: 1}]),
    getTitles: async () => ok([{style: 1, controlTrailNums: [1]}]),
    getPageSize: async () => ok({width: 100, height: 100}),
  };
  const commApi = {recognizeElements: async () => ({success: false}), recycleElement: jest.fn()};
  await expect(scanNote('/test.note', fileApi, commApi)).rejects.toThrow('Recognition');
  expect(commApi.recycleElement).toHaveBeenCalledWith('stroke');
});

test('continues indexing later pages when targeted headline recognition is unavailable', async () => {
  const drawing = {type: 0, uuid: 'drawing', numInPage: 1};
  const writing = {type: 0, uuid: 'writing', numInPage: 1};
  const fileApi = {
    getNoteTotalPageNum: async () => ok(2),
    getElements: async page => ok(page === 0 ? [drawing] : [writing]),
    getTitles: async () => ok([{style: 1, controlTrailNums: [1]}]),
    getPageSize: async () => ok({width: 100, height: 100}),
  };
  const commApi = {
    recognizeElements: async ([element]) => element === drawing
      ? {success: false, error: {code: 117, message: 'Recognition failed'}}
      : ok('Meeting #123'),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.pages).toEqual([
    {page: 0, text: ''},
    {page: 1, text: ''},
  ]);
  expect(digest.headings).toEqual([{page: 1, text: 'Meeting #123'}]);
  expect(digest.summary.lines).toEqual([]);
  expect(digest.warnings).toEqual([{page: 0, parts: ['titles']}]);
  expect(commApi.recycleElement).toHaveBeenCalledTimes(2);
});

test('marks a null recognition result incomplete and continues to later pages', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(2),
    getElements: async page => ok([{type: 0, uuid: String(page), numInPage: 1}]),
    getTitles: async () => ok([{style: 1, controlTrailNums: [1]}]),
    getPageSize: async () => ok({width: 100, height: 100}),
  };
  const commApi = {
    recognizeElements: async ([element]) => ok(element.uuid === '0' ? null : 'Reference #123'),
    recycleElement: jest.fn(),
  };
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.pages[0]).toEqual({page: 0, text: ''});
  expect(digest.warnings).toEqual([{page: 0, parts: ['titles']}]);
  expect(digest.headings).toEqual([{page: 1, text: 'Reference #123'}]);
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
  expect(digest.recentDates).toEqual([]);
  expect(digest.warnings).toEqual([{page: 0, parts: ['titles']}]);
});

test('body handwriting never launches OCR or contributes to Summary during index detection', async () => {
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok([{type: 0, uuid: 'body'}]),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1404, height: 1872}),
  };
  const commApi = {recognizeElements: jest.fn(async () => { throw new Error('OCR must not run'); }), recycleElement: jest.fn()};
  const index = await scanNote('/note.note', fileApi, commApi);
  expect(commApi.recognizeElements).not.toHaveBeenCalled();
  expect(index.summary.lines).toEqual([]);
});

test('Summary uses only saved Supernote OCR and preserves English, French and page provenance', async () => {
  const savedOcr = {readPages: jest.fn(async () => [
    {page: 0, text: 'Project delivery requires careful planning.'},
    {page: 1, text: 'La réunion présente les décisions du projet.'},
    {page: 2, text: ''},
  ])};
  const native = {noteRevision: jest.fn(async () => 'same')};
  const save = jest.fn();
  const publish = jest.fn();
  const summary = await refreshSavedSummary('/note.note', savedOcr, native, jest.fn(), save, publish);
  expect(summary.sentences).toEqual([
    {page: 0, text: 'Project delivery requires careful planning.'},
    {page: 1, text: 'La réunion présente les décisions du projet.'},
  ]);
  expect(save).toHaveBeenCalledWith('/note.note', summary, 'same');
  expect(publish).toHaveBeenCalledWith(summary);
});

test('a changed note or failed saved-OCR read never publishes a stale Summary', async () => {
  const save = jest.fn();
  const publish = jest.fn();
  const savedOcr = {readPages: async () => [{page: 0, text: 'Old OCR'}]};
  const native = {noteRevision: jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new')};
  await expect(refreshSavedSummary('/note.note', savedOcr, native, jest.fn(), save, publish)).rejects.toThrow('changed');
  expect(save).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
function currentNoteFixture() {
  const fileApi = {
    getNoteTotalPageNum: jest.fn(async () => ok(1)),
    getElements: jest.fn(async () => ok([
      {type: 500, textBox: {textContentFull: 'Reference #007'}},
    ])),
    getTitles: jest.fn(async () => ok([])),
    getPageSize: jest.fn(async () => ok({width: 100, height: 100})),
  };
  const commApi = {getCurrentFilePath: jest.fn(async () => ok('/test.note'))};
  const noteApi = {saveCurrentNote: jest.fn(async () => ok(true))};
  const native = {noteRevision: jest.fn(async () => 'revision')};
  return {fileApi, commApi, noteApi, native};
}

function resumableNoteFixture() {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  fileApi.getNoteTotalPageNum.mockResolvedValue(ok(3));
  fileApi.getPageSize.mockResolvedValue(ok({width: 1404, height: 1872}));
  const text = (value, left, top, right, bottom) => ({type: 500, layerNum: 0,
    textBox: {textContentFull: value, textRect: {left, top, right, bottom}}});
  fileApi.getElements.mockImplementation(async page => ok(page === 0 ? [
    {type: 0, uuid: 'title', numInPage: 3},
    text('Hash reference', 100, 390, 550, 480),
    ...hashGeometry({x1: 600, y1: 400, x2: 680, y2: 480})
      .map((geometry, i) => ({type: 700, layerNum: 0, numInPage: i + 10, geometry})),
    text('Specification #007', 100, 500, 450, 540),
    {type: 0, numInPage: 175, layerNum: 0,
      recognizeResult: {up_left_point_x: 500, up_left_point_y: 500, down_right_point_x: 540, down_right_point_y: 540},
      stroke: {points: {size: async () => -1}}},
  ] : page === 1 ? [text('Middle body', 100, 200, 400, 240)] : [
    text('05/12/2026', 420, 110, 680, 140),
    {type: 700, geometry: {type: 'GEO_polygon', points: [
      {x: 400, y: 100}, {x: 700, y: 100}, {x: 700, y: 150}, {x: 400, y: 150},
    ]}},
  ]));
  fileApi.getTitles.mockImplementation(async (_path, [page]) =>
    ok(page === 0 ? [{style: 1, Y: 60, controlTrailNums: [3]}] : []));
  commApi.recognizeElements = jest.fn(async () => ok('Project'));
  commApi.recycleElement = jest.fn();
  return {fileApi, commApi, noteApi, native};
}

test('serialized checkpoints resume at the next page and retain earlier OCR, references, headlines and warnings', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  let version = 0;
  let checkpoint;
  const save = async snapshot => { checkpoint = JSON.parse(JSON.stringify(snapshot)); };
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => version,
    page => { if (page === 1) version++; }, undefined, false, undefined, undefined, undefined,
    {onCheckpoint: save})).rejects.toThrow('changed while indexing');
  expect(checkpoint.pages).toHaveLength(1);
  expect(checkpoint.revision).toBe('revision');
  fileApi.getElements.mockClear();
  commApi.recognizeElements.mockClear();
  version = 0;
  const progress = jest.fn();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => version,
    progress, undefined, false, undefined, undefined, undefined, {checkpoint, onCheckpoint: save});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([1, 2]);
  expect(commApi.recognizeElements).not.toHaveBeenCalled();
  expect(progress).toHaveBeenNthCalledWith(1, 1, 3);
  expect(progress).toHaveBeenLastCalledWith(3, 3);
  expect(digest.pages).toHaveLength(3);
  expect(digest.headings).toEqual([{page: 0, text: 'Project'}]);
  expect(digest.references).toEqual(expect.arrayContaining([
    expect.objectContaining({value: 'Hash reference'}),
    expect.objectContaining({value: '007'}),
  ]));
  expect(digest.recentDates).toMatchObject([{date: '2026-12-05', page: 2, title: 'Project'}]);
  expect(digest.warnings).toEqual([{page: 0, parts: [expect.stringContaining('stroke 175')]}]);
});

test('an anchorless checkpoint from the previous version resumes when the note is unchanged', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpoint = {
    checkpointVersion: 1, indexVersion: 4, detectionVersion: 4, revision: 'revision', totalPages: 3,
    pages: [{page: 0, text: 'Previously indexed'}], headings: [], dateLines: [],
    dateTitles: [], referenceLines: [], warnings: [],
  };
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined, {checkpoint});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([1, 2]);
  expect(digest.pages[0].text).toBe('Previously indexed');
});

test('an anchorless checkpoint is not reused after the note revision changes', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpoint = {
    checkpointVersion: 1, indexVersion: 4, detectionVersion: 4, revision: 'old revision', totalPages: 3,
    pages: [{page: 0, text: 'Previously indexed'}], headings: [], dateLines: [],
    dateTitles: [], referenceLines: [], warnings: [],
  };
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined, {checkpoint});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([0, 1, 2]);
  expect(digest.pages[0].text).not.toContain('Previously indexed');
});

test.each(['revision', 'page count', 'forced refresh'])('does not reuse checkpoints after a changed %s', async change => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpoint = {
    checkpointVersion: 1, indexVersion: 4, revision: change === 'revision' ? 'old revision' : 'revision',
    totalPages: change === 'page count' ? 4 : 3,
    pages: [{page: 0, text: 'Stale recognition'}], headings: [], dateLines: [],
    dateTitles: [], referenceLines: [], warnings: [],
  };
  const progress = jest.fn();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    progress, undefined, change === 'forced refresh', undefined, undefined, undefined, {checkpoint});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([0, 1, 2]);
  expect(progress).toHaveBeenNthCalledWith(1, 0, 3);
  expect(digest.pages[0].text).not.toContain('Stale recognition');
});

const oldAnchor = {length: '100', digest: 'a'.repeat(64)};
const newAnchor = {length: '200', digest: 'b'.repeat(64)};

function anchoredCheckpoint() {
  return {
    checkpointVersion: 1, indexVersion: 4, detectionVersion: 4, revision: 'old revision',
    noteAnchor: oldAnchor, totalPages: 3,
    pages: [{page: 0, text: 'Verified page'}, {page: 1, text: 'Changed page'}],
    headings: [{page: 0, text: 'Heading'}, {page: 1, text: 'Old heading'}],
    dateLines: [{page: 1, y: 1, text: 'Old date'}],
    dateTitles: [{page: 0, y: 1, text: 'Heading'}],
    referenceLines: [{page: 1, text: 'Old reference'}],
    warnings: [{page: 1, parts: ['Old warning']}],
  };
}

const proofOf = (unchangedPages, pageCount = 3, anchor = newAnchor, reason = 'verified') =>
  ({anchor, pageCount, results: [{reason, unchangedPages}]});

test('verified unchanged pages are reused without reading them while changed pages and their stale records are rescanned', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => proofOf([0])),
    captureCheckpointAnchor: jest.fn(async () => newAnchor),
  };
  const saved = [];
  const onIncremental = jest.fn();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: anchoredCheckpoint(), checkpointProof, onIncremental,
      onCheckpoint: async snapshot => saved.push(snapshot)});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([1, 2]);
  expect(checkpointProof.compareCheckpointAnchors).toHaveBeenCalledWith('/test.note', [oldAnchor]);
  expect(checkpointProof.captureCheckpointAnchor).not.toHaveBeenCalled();
  expect(saved[1]).toMatchObject({revision: 'revision', noteAnchor: newAnchor,
    pages: [{page: 0, text: 'Verified page'}], headings: [{page: 0, text: 'Heading'}],
    dateLines: [], referenceLines: [], warnings: []});
  expect(digest.noteAnchor).toEqual(newAnchor);
  expect(digest.pages[1].text).not.toBe('Changed page');
  expect(onIncremental).toHaveBeenCalledWith('verified; reusing 1 of 3 pages');
});

test('unchanged pages after a changed page are reused with their warnings and renumbered records intact', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const previous = {
    ...anchoredCheckpoint(), pages: [...anchoredCheckpoint().pages, {page: 2, text: 'Later page'}],
    headings: [...anchoredCheckpoint().headings, {page: 2, text: 'Later heading'}],
    dateTitles: [{page: 2, x: 5, y: 9, width: 40, height: 12, text: 'Later heading'}],
    referenceLines: [{page: 2, text: 'Later reference #9'}],
    warnings: [{page: 2, parts: ['symbols: kept warning']}],
  };
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => proofOf([0, 2])),
    captureCheckpointAnchor: jest.fn(),
  };
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, previous, false, undefined, undefined, undefined, {checkpointProof});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([1]);
  expect(digest.pages.map(page => page.text)).toEqual(['Verified page', 'Middle body', 'Later page']);
  expect(digest.headings).toEqual([{page: 0, text: 'Heading'}, {page: 2, text: 'Later heading'}]);
  expect(digest.dateTitles).toEqual([{page: 2, x: 5, y: 9, width: 40, height: 12, text: 'Later heading'}]);
  expect(digest.referenceLines).toEqual([{page: 2, text: 'Later reference #9'}]);
  expect(digest.warnings).toEqual([{page: 2, parts: ['symbols: kept warning']}]);
});

test('a complete older index can supply verified pages after a note changes', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const old = anchoredCheckpoint();
  const previous = {...old, pages: [...old.pages, {page: 2, text: 'Later page'}]};
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => proofOf([0, 1])),
    captureCheckpointAnchor: jest.fn(async () => newAnchor),
  };
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, previous, false, undefined, undefined, undefined, {checkpointProof});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([2]);
});

test('a newer partial checkpoint and an older complete index are both verified against one snapshot', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const partial = {...anchoredCheckpoint(), pages: [{page: 0, text: 'Fresh page'}],
    headings: [], dateLines: [], dateTitles: [], referenceLines: [], warnings: []};
  const completeAnchor = {length: '150', digest: 'c'.repeat(64)};
  const previous = {...anchoredCheckpoint(), noteAnchor: completeAnchor,
    pages: [{page: 0, text: 'Stale page'}, {page: 1, text: 'Older middle'}, {page: 2, text: 'Older end'}],
    headings: [], dateLines: [], dateTitles: [], referenceLines: [], warnings: []};
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => ({anchor: newAnchor, pageCount: 3, results: [
      {reason: 'verified', unchangedPages: [0]}, {reason: 'verified', unchangedPages: [0, 2]},
    ]})),
    captureCheckpointAnchor: jest.fn(),
  };
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, previous, false, undefined, undefined, undefined, {checkpoint: partial, checkpointProof});
  expect(checkpointProof.compareCheckpointAnchors).toHaveBeenCalledWith('/test.note', [oldAnchor, completeAnchor]);
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([1]);
  expect(digest.pages.map(page => page.text)).toEqual(['Fresh page', 'Middle body', 'Older end']);
});

test('a proved page can resume when a page was added', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  fileApi.getNoteTotalPageNum.mockResolvedValue(ok(4));
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => proofOf([0, 1, 2], 4)),
    captureCheckpointAnchor: jest.fn(async () => newAnchor),
  };
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: anchoredCheckpoint(), checkpointProof});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([2, 3]);
});

test.each(['changed bytes', 'forced refresh'])('%s does not reuse old pages', async reason => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => proofOf([], 3, newAnchor, 'changed bytes')),
    captureCheckpointAnchor: jest.fn(async () => newAnchor),
  };
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, reason === 'forced refresh', undefined, undefined, undefined,
    {checkpoint: anchoredCheckpoint(), checkpointProof});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([0, 1, 2]);
  if (reason === 'forced refresh') expect(checkpointProof.compareCheckpointAnchors).not.toHaveBeenCalled();
});

test('unsupported note formats fall back to a full scan without a checkpoint anchor', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => ({anchor: null, pageCount: 0,
      results: [{reason: 'unsupported note format', unchangedPages: []}]})),
    captureCheckpointAnchor: jest.fn(async () => null),
  };
  const onIncremental = jest.fn();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: anchoredCheckpoint(), checkpointProof, onIncremental});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([0, 1, 2]);
  expect(digest.noteAnchor).toBeUndefined();
  expect(onIncremental).toHaveBeenCalledWith('Note format does not support incremental checkpoint proof');
});

test('a failed incremental proof falls back to a complete scan instead of failing the index', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(async () => { throw new Error('Note changed while reading checkpoint proof'); }),
    captureCheckpointAnchor: jest.fn(async () => newAnchor),
  };
  const onIncremental = jest.fn();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: anchoredCheckpoint(), checkpointProof, onIncremental});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([0, 1, 2]);
  expect(onIncremental).toHaveBeenCalledWith('Incremental reuse unavailable: Note changed while reading checkpoint proof');
  expect(digest.noteAnchor).toEqual(newAnchor);
});

test.each([
  ['out-of-range page', proofOf([3])],
  ['missing results', {anchor: newAnchor, pageCount: 3, results: []}],
  ['malformed anchor', proofOf([0], 3, {length: 'x', digest: 'y'})],
])('a malformed incremental proof (%s) is rejected before any page is reused', async (_name, proof) => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpointProof = {compareCheckpointAnchors: jest.fn(async () => proof), captureCheckpointAnchor: jest.fn()};
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: anchoredCheckpoint(), checkpointProof})).rejects.toThrow('Invalid ProducteeV note checkpoint proof');
  expect(fileApi.getElements).not.toHaveBeenCalled();
});

test('an unchanged checkpoint with an anchor resumes without hashing the note again', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const checkpointProof = {compareCheckpointAnchors: jest.fn(), captureCheckpointAnchor: jest.fn()};
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: {...anchoredCheckpoint(), revision: 'revision'}, checkpointProof});
  expect(fileApi.getElements.mock.calls.map(([page]) => page)).toEqual([2]);
  expect(checkpointProof.compareCheckpointAnchors).not.toHaveBeenCalled();
  expect(checkpointProof.captureCheckpointAnchor).not.toHaveBeenCalled();
});

test('a note revision change during proof capture is not published as a checkpoint', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const checkpointProof = {
    compareCheckpointAnchors: jest.fn(),
    captureCheckpointAnchor: jest.fn(async () => {
      native.noteRevision.mockResolvedValue('new revision');
      return newAnchor;
    }),
  };
  const save = jest.fn();
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpointProof, onCheckpoint: save})).rejects.toBeInstanceOf(NoteRevisionChangedError);
  expect(save).not.toHaveBeenCalled();
  expect(fileApi.getElements).not.toHaveBeenCalled();
});

test('a checkpoint save failure never advertises the unsaved page as completed', async () => {
  const {fileApi, commApi, noteApi, native} = resumableNoteFixture();
  const progress = jest.fn();
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    progress, undefined, false, undefined, undefined, undefined,
    {onCheckpoint: async snapshot => {
      if (snapshot.pages.length === 2) throw new Error('checkpoint storage unavailable');
    }})).rejects.toThrow('checkpoint storage unavailable');
  expect(progress).toHaveBeenLastCalledWith(1, 3);
});

test('invalid checkpoints fail explicitly instead of silently losing saved recognition', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 0,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpoint: {checkpointVersion: 1, pages: [{page: 2, text: 'Noncontiguous'}]}}))
    .rejects.toThrow('Invalid ProducteeV scan checkpoint');
  expect(fileApi.getElements).not.toHaveBeenCalled();
});

test.each(['app switch', 'pen edit'])('an interrupted geometry save retains safe completed progress after an %s', async interruption => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const points = [{x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540}, {x: 400, y: 500}];
  fileApi.getNoteTotalPageNum.mockResolvedValue(ok(2));
  fileApi.getPageSize.mockResolvedValue(ok({width: 1000, height: 1000}));
  fileApi.getElements.mockImplementation(async page => ok(page === 0 ? [
    {type: 500, textBox: {textContentFull: 'Completed page'}},
  ] : [
    {
      type: 0, uuid: 'border', numInPage: 9, layerNum: 0, maxX: 1000, maxY: 1000,
      recognizeResult: {up_left_point_x: 400, up_left_point_y: 500, down_right_point_x: 600, down_right_point_y: 540},
      stroke: {points: {size: async () => points.length, getRange: async () => points.map(p => ({x: p.y, y: 1000 - p.x}))}},
    },
    {type: 500, textBox: {textContentFull: '07/12/2026', textRect: {left: 410, top: 510, right: 590, bottom: 530}}},
  ]));
  commApi.createElement = jest.fn(async () => ok({type: 700, uuid: 'rectangle'}));
  commApi.modifyPageElements = jest.fn(async () => ok([9]));
  commApi.recycleElement = jest.fn();
  let revision = 'original';
  let version = 0;
  let inkVersion = 0;
  let checkpoint;
  native.noteRevision.mockImplementation(async () => revision);
  noteApi.saveCurrentNote.mockResolvedValueOnce(ok(true)).mockImplementation(async () => {
    revision = 'straightened';
    version++;
    if (interruption === 'pen edit') inkVersion++;
    return ok(true);
  });
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => version,
    undefined, undefined, false, undefined, undefined, undefined,
    {onCheckpoint: async snapshot => { checkpoint = JSON.parse(JSON.stringify(snapshot)); },
      contentVersion: () => inkVersion}))
    .rejects.toThrow('changed while');
  expect(checkpoint.revision).toBe(interruption === 'pen edit' ? 'original' : 'straightened');
  expect(checkpoint.pages).toEqual([{page: 0, text: 'Completed page'}]);
  expect(checkpoint.dateLines).toEqual([]);
});

test('saves the active note before reading its index', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  expect(noteApi.saveCurrentNote.mock.invocationCallOrder[0])
    .toBeLessThan(fileApi.getElements.mock.invocationCallOrder[0]);
  expect(digest.references[0].value).toBe('007');
});

test('unchanged notes reuse their persisted index without page reads or OCR; forced refresh bypasses cache', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const previous = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  fileApi.getElements.mockClear();
  const cached = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null, previous);
  expect(cached).toEqual(previous);
  expect(fileApi.getElements).not.toHaveBeenCalled();
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null, previous, true);
  expect(fileApi.getElements).toHaveBeenCalledTimes(1);
});

test('recomputes same-page headline links from a saved index without rescanning', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const previous = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  previous.dateLines = [{page: 0, y: 37, text: '02/12/2026', boxed: true}];
  previous.dateTitles = [{page: 0, y: 237, text: 'Page heading'}];
  fileApi.getElements.mockClear();
  const cached = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null, previous);
  expect(cached.recentDates).toMatchObject([{title: 'Page heading', titlePage: 0}]);
  expect(fileApi.getElements).not.toHaveBeenCalled();
});

test('completed indexes with detection warnings are cached until the note changes or refresh is forced', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const previous = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  previous.warnings = [{page: 0, parts: ['symbols: stroke 175: sample points unavailable (count -1)']}];
  fileApi.getElements.mockClear();
  const cached = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null, previous);
  expect(cached.warnings).toEqual(previous.warnings);
  expect(fileApi.getElements).not.toHaveBeenCalled();
  const refreshed = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null, previous, true);
  expect(refreshed.warnings).toEqual([]);
  expect(fileApi.getElements).toHaveBeenCalledTimes(1);
});

test.each([
  {indexVersion: 1, revision: 'revision', warnings: []},
  {indexVersion: 2, revision: 'revision', warnings: []},
  {indexVersion: 3, revision: 'revision', warnings: []},
  {indexVersion: 2, revision: 'old', warnings: []},
  {indexVersion: 2, revision: 'revision', warnings: [{page: 0, parts: ['handwriting']}]},
])('does not reuse outdated, changed or incomplete indexes: %p', async metadata => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null,
    {...metadata, pages: [{page: 0, text: 'Old reference #12'}]});
  expect(fileApi.getElements).toHaveBeenCalledTimes(1);
});

test('isolates dates inside a rectangle without adding neighboring body text to the index label', async () => {
  const textBox = (text, left, right) => ({type: 500, textBox: {
    textContentFull: text, textRect: {left, top: 510, right, bottom: 530},
  }});
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1),
    getElements: async () => ok([
      textBox('Livraison', 20, 300), textBox('07 / 12 / 2026', 410, 590),
      textBox('Do not index this right label', 650, 950),
      {type: 700, geometry: {type: 'GEO_polygon', points: [
        {x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540},
      ]}},
    ]),
    getTitles: async () => ok([]),
    getPageSize: async () => ok({width: 1000, height: 1000}),
  };
  const commApi = {recognizeElements: jest.fn(), recycleElement: jest.fn()};
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.recentDates).toEqual([{page: 0, date: '2026-12-07', text: '', title: ''}]);
  expect(commApi.recognizeElements).not.toHaveBeenCalled();
});

test.each([
  ['07/12/2026', true],
  ['not a date', false],
])('only straightens a multi-part border after an exact date is recognized: %s', async (value, confirmed) => {
  const line = (num, a, b) => ({type: 700, numInPage: num, layerNum: 0,
    geometry: {type: 'straightLine', points: [a, b]}});
  const elements = [
    {type: 500, layerNum: 0, textBox: {textContentFull: value,
      textRect: {left: 120, top: 110, right: 380, bottom: 150}}},
    line(1, {x: 100, y: 100}, {x: 400, y: 100}),
    line(2, {x: 400, y: 100}, {x: 400, y: 160}),
    line(3, {x: 100, y: 160}, {x: 400, y: 160}),
    line(4, {x: 100, y: 100}, {x: 100, y: 160}),
  ];
  const fileApi = {
    getNoteTotalPageNum: async () => ok(1), getElements: async () => ok(elements),
    getTitles: async () => ok([]), getPageSize: async () => ok({width: 1000, height: 1000}),
  };
  const straighten = jest.fn();
  const digest = await scanNote('/test.note', fileApi, {recycleElement: jest.fn()},
    undefined, undefined, straighten);
  expect(straighten).toHaveBeenCalledTimes(confirmed ? 1 : 0);
  if (confirmed) {
    expect(straighten.mock.calls[0][1][0].elements).toHaveLength(4);
    expect(digest.recentDates).toMatchObject([{date: '2026-12-07'}]);
  } else {
    expect(digest.recentDates).toEqual([]);
  }
});

test('does not save the note again when a multi-part date border is already straight', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const line = (num, a, b) => ({type: 700, numInPage: num, layerNum: 0,
    geometry: {type: 'straightLine', penColor: 0, penType: 10, penWidth: 100, points: [a, b]}});
  fileApi.getPageSize.mockResolvedValue(ok({width: 1000, height: 1000}));
  fileApi.getElements.mockResolvedValue(ok([
    {type: 500, layerNum: 0, textBox: {textContentFull: '07/12/2026',
      textRect: {left: 120, top: 110, right: 380, bottom: 150}}},
    line(1, {x: 100, y: 100}, {x: 400, y: 100}),
    line(2, {x: 400, y: 100}, {x: 400, y: 160}),
    line(3, {x: 400, y: 160}, {x: 100, y: 160}),
    line(4, {x: 100, y: 160}, {x: 100, y: 100}),
  ]));
  commApi.recycleElement = jest.fn();
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  expect(noteApi.saveCurrentNote).toHaveBeenCalledTimes(1);
});

test('boxed dates prefer a same-page headline even when it follows the date', async () => {
  const shape = {type: 700, geometry: {type: 'GEO_polygon', points: [
    {x: 400, y: 100}, {x: 700, y: 100}, {x: 700, y: 150}, {x: 400, y: 150},
  ]}};
  const textBox = text => ({type: 500, textBox: {
    textContentFull: text, textRect: {left: 420, top: 110, right: 680, bottom: 140},
  }});
  const titleStroke = page => ({type: 0, uuid: `title-${page}`, numInPage: 3});
  const fileApi = {
    getNoteTotalPageNum: async () => ok(4),
    getElements: async page => ok(page === 1 ? [] : [
      titleStroke(page), ...(page >= 2 ? [shape, textBox(page === 2 ? '05/12/2026' : '06/12/2026')] : []),
    ]),
    getTitles: async (_path, [page]) => ok(page === 1 ? [] : [{style: 2, Y: 500, controlTrailNums: [3]}]),
    getPageSize: async () => ok({width: 1000, height: 1000}),
  };
  const commApi = {recognizeElements: async ([stroke]) => ok(stroke.uuid), recycleElement: jest.fn()};
  const digest = await scanNote('/test.note', fileApi, commApi);
  expect(digest.recentDates).toEqual([
    {page: 3, date: '2026-12-06', text: '', title: 'title-3', titlePage: 3},
    {page: 2, date: '2026-12-05', text: '', title: 'title-2', titlePage: 2},
  ]);
});

test('saving straightened rectangles advances the expected revision without cancelling its own index', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const points = [{x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540}, {x: 400, y: 500}];
  fileApi.getPageSize.mockResolvedValue(ok({width: 1000, height: 1000}));
  fileApi.getElements.mockResolvedValue(ok([
    {
      type: 0, uuid: 'border', numInPage: 9, layerNum: 0, maxX: 1000, maxY: 1000,
      recognizeResult: {up_left_point_x: 400, up_left_point_y: 500, down_right_point_x: 600, down_right_point_y: 540},
      stroke: {points: {size: async () => points.length, getRange: async () => points.map(p => ({x: p.y, y: 1000 - p.x}))}},
    },
    {type: 500, textBox: {textContentFull: '07/12/2026', textRect: {left: 410, top: 510, right: 590, bottom: 530}}},
  ]));
  commApi.createElement = jest.fn(async () => ok({type: 700, uuid: 'rectangle'}));
  commApi.modifyPageElements = jest.fn(async () => ok([9]));
  commApi.recycleElement = jest.fn();
  let revision = 'original';
  native.noteRevision.mockImplementation(async () => revision);
  noteApi.saveCurrentNote.mockResolvedValueOnce(ok(true)).mockImplementation(async () => {
    revision = 'straightened';
    return ok(true);
  });
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1);
  expect(digest.revision).toBe('straightened');
  expect(digest.recentDates).toMatchObject([{date: '2026-12-07', page: 0}]);
  expect(noteApi.saveCurrentNote).toHaveBeenCalledTimes(2);
  fileApi.getElements.mockClear();
  await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1, null, digest);
  expect(fileApi.getElements).not.toHaveBeenCalled();
  expect(commApi.modifyPageElements).toHaveBeenCalledTimes(1);
});

function geometryWriteFixture() {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const points = [{x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540}, {x: 400, y: 500}];
  fileApi.getNoteTotalPageNum.mockResolvedValue(ok(2));
  fileApi.getPageSize.mockResolvedValue(ok({width: 1000, height: 1000}));
  fileApi.getElements.mockImplementation(async page => ok(page === 0 ? [
    {type: 500, textBox: {textContentFull: 'Plain page'}},
  ] : [
    {
      type: 0, uuid: 'border', numInPage: 9, layerNum: 0, maxX: 1000, maxY: 1000,
      recognizeResult: {up_left_point_x: 400, up_left_point_y: 500, down_right_point_x: 600, down_right_point_y: 540},
      stroke: {points: {size: async () => points.length, getRange: async () => points.map(p => ({x: p.y, y: 1000 - p.x}))}},
    },
    {type: 500, textBox: {textContent: '', textContentFull: '07/12/2026', textRect: {left: 410, top: 510, right: 590, bottom: 530}}},
  ]));
  commApi.createElement = jest.fn(async () => ok({type: 700, uuid: 'rectangle'}));
  commApi.recycleElement = jest.fn();
  let revision = 'original';
  // The host persists a modification immediately, before the scanner's next check.
  commApi.modifyPageElements = jest.fn(async () => {
    revision = 'persisted';
    return ok([9]);
  });
  native.noteRevision.mockImplementation(async () => revision);
  return {fileApi, commApi, noteApi, native};
}

const writeAnchor = {length: '300', digest: 'd'.repeat(64)};
const startAnchor = {length: '250', digest: 'e'.repeat(64)};

test('a geometry write that the host persists immediately is adopted when only the written page changed', async () => {
  const {fileApi, commApi, noteApi, native} = geometryWriteFixture();
  const checkpointProof = {
    captureCheckpointAnchor: jest.fn(async () => startAnchor),
    compareCheckpointAnchors: jest.fn(async () => ({anchor: writeAnchor, pageCount: 2,
      results: [{reason: 'verified', unchangedPages: [0]}]})),
  };
  const saved = [];
  const digest = await scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1,
    undefined, undefined, false, undefined, undefined, undefined,
    {checkpointProof, onCheckpoint: async snapshot => saved.push(snapshot)});
  expect(commApi.modifyPageElements).toHaveBeenCalledTimes(1);
  expect(checkpointProof.compareCheckpointAnchors).toHaveBeenCalledWith('/test.note', [startAnchor]);
  expect(digest.revision).toBe('persisted');
  expect(digest.noteAnchor).toEqual(writeAnchor);
  expect(digest.recentDates).toMatchObject([{date: '2026-12-07', page: 1}]);
  expect(saved[saved.length - 1]).toMatchObject({revision: 'persisted', noteAnchor: writeAnchor});
});

test.each([
  ['an earlier page that we did not write changed', {anchor: writeAnchor, pageCount: 2,
    results: [{reason: 'verified', unchangedPages: []}]}, 'persisted'],
  ['the note is not a verified append-only continuation', {anchor: writeAnchor, pageCount: 2,
    results: [{reason: 'existing note bytes changed', unchangedPages: []}]}, 'persisted'],
  ['the host is still writing', {anchor: writeAnchor, pageCount: 2,
    results: [{reason: 'verified', unchangedPages: [0]}]}, 'still changing'],
])('a persisted revision is still a conflict when %s', async (_name, proof, settled) => {
  const {fileApi, commApi, noteApi, native} = geometryWriteFixture();
  const checkpointProof = {
    captureCheckpointAnchor: jest.fn(async () => startAnchor),
    compareCheckpointAnchors: jest.fn(async () => {
      if (settled !== 'persisted') native.noteRevision.mockResolvedValue(settled);
      return proof;
    }),
  };
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1,
    undefined, undefined, false, undefined, undefined, undefined, {checkpointProof}))
    .rejects.toBeInstanceOf(NoteRevisionChangedError);
});

test('a failed ownership proof leaves the original conflict behavior for geometry writes', async () => {
  const {fileApi, commApi, noteApi, native} = geometryWriteFixture();
  const checkpointProof = {
    captureCheckpointAnchor: jest.fn(async () => startAnchor),
    compareCheckpointAnchors: jest.fn(async () => { throw new Error('Note changed while reading checkpoint proof'); }),
  };
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1,
    undefined, undefined, false, undefined, undefined, undefined, {checkpointProof}))
    .rejects.toBeInstanceOf(NoteRevisionChangedError);
});

test('a revision change during square rectification stops before reconciling tasks or checkpointing the page', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  const target = taskSquareGeometry({x1: 600, y1: 400, x2: 648, y2: 448}, {width: 1000, height: 1000});
  const outline = {...target.outline, penWidth: 100};
  fileApi.getPageSize.mockResolvedValue(ok({width: 1000, height: 1000}));
  fileApi.getElements.mockResolvedValue(ok([
    {type: 500, layerNum: 0, textBox: {textContentFull: 'Task',
      textRect: {left: 100, top: 390, right: 500, bottom: 450}}},
    {type: 700, uuid: 'square', numInPage: 1, layerNum: 0, geometry: outline},
  ]));
  commApi.createElement = jest.fn(async () => ok({type: 700, uuid: 'replacement'}));
  commApi.recycleElement = jest.fn();
  let revision = 'original';
  native.noteRevision.mockImplementation(async () => revision);
  commApi.modifyPageElements = jest.fn(async () => {
    revision = 'changed';
    return ok([1]);
  });
  const reconcile = jest.fn();
  const checkpoints = [];
  const scan = scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1,
    undefined, undefined, false, reconcile, undefined, undefined,
    {onCheckpoint: async snapshot => checkpoints.push(snapshot)});
  await expect(scan).rejects.toMatchObject({name: 'NoteRevisionChangedError', stage: 'reconciling task squares'});
  expect(commApi.modifyPageElements).toHaveBeenCalledTimes(1);
  expect(reconcile).not.toHaveBeenCalled();
  expect(checkpoints.map(snapshot => snapshot.pages.length)).toEqual([0]);
  expect(noteApi.saveCurrentNote).toHaveBeenCalledTimes(1);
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

test('distinguishes a note revision change without publishing a stale checkpoint', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  native.noteRevision.mockResolvedValueOnce('original').mockResolvedValue('changed');
  const save = jest.fn();
  const scan = scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1,
    undefined, undefined, false, undefined, undefined, undefined, {onCheckpoint: save});
  await expect(scan).rejects.toBeInstanceOf(NoteRevisionChangedError);
  await expect(scan).rejects.toMatchObject({stage: 'saving a scan checkpoint'});
  expect(save).not.toHaveBeenCalled();
});

test('pen activity during a revision check is not treated as an external revision conflict', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  let version = 0;
  native.noteRevision.mockResolvedValueOnce('original').mockImplementation(async () => {
    version++;
    return 'changed';
  });
  const scan = scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => version);
  await expect(scan).rejects.toThrow('changed while indexing');
  await expect(scan).rejects.not.toBeInstanceOf(NoteRevisionChangedError);
});

test('rejects a scan if the active note changes', async () => {
  const {fileApi, commApi, noteApi, native} = currentNoteFixture();
  commApi.getCurrentFilePath.mockResolvedValueOnce(ok('/test.note')).mockResolvedValueOnce(ok('/other.note'));
  await expect(scanCurrentNote('/test.note', fileApi, commApi, noteApi, native, () => 1))
    .rejects.toThrow('changed while indexing');
});
