import {dateFromLine, dateRectangles, formatDate, headerLines, possibleDateFromLine, recentDates, straightenDateRectangles} from '../src/dates';

test.each([
  ['Réunion 05/12/2026 équipe', '2026-12-05'],
  ['5 décembre 2026 meeting', '2026-12-05'],
  ['05 Dec 2026', '2026-12-05'],
  ['2026-12-05', '2026-12-05'],
  ['29/02/2024', '2024-02-29'],
])('reads UK and French page dates in %s', (text, date) => {
  expect(dateFromLine(text)).toEqual({date, text});
});

test.each(['31/02/2026', '29/02/2025', '20/12', '12/5/123'])('rejects invalid or incomplete date %s', text => {
  expect(dateFromLine(text)).toBeNull();
});

test('only date-only contents qualify for automatic rectangle straightening', () => {
  expect(dateFromLine('05 / 12 / 2026', true)?.date).toBe('2026-12-05');
  expect(dateFromLine('5 décembre 2026', true)?.date).toBe('2026-12-05');
  for (const text of ['Réunion 05/12/2026', '05/12/2026 budget', 'x05/12/2026', '0211212026']) {
    expect(dateFromLine(text, true)).toBeNull();
  }
});

test.each([
  ['0211212026', '02/12/2026', '2026-12-02'],
  ['Réunion 0711212026 équipe', 'Réunion 07/12/2026 équipe', '2026-12-07'],
])('suggests but does not automatically accept an ambiguous OCR number %s', (source, text, date) => {
  expect(dateFromLine(source)).toBeNull();
  expect(possibleDateFromLine(source)).toEqual({text, date});
});

test.each(['9911212026', '02112120267', '02/12/2026', '0201222026'])(
  'does not suggest an invalid or already recognized date %s',
  source => expect(possibleDateFromLine(source)).toBeNull(),
);

test('groups positioned elements throughout the page, including dates below the header', () => {
  const stroke = (id, x, y) => ({
    type: 0, id, recognizeResult: {
      up_left_point_x: x, up_left_point_y: y, down_right_point_x: x + 10, down_right_point_y: y + 20,
    },
  });
  const lines = headerLines([stroke('a', 10, 10), stroke('b', 30, 12), stroke('c', 10, 300)], 1000);
  expect(lines).toHaveLength(2);
  expect(lines[0].entries.map(entry => entry.element.id)).toEqual(['a', 'b']);
});

test('returns fifteen most recent dates with left text, preceding headline and page', () => {
  const lines = Array.from({length: 19}, (_, page) => ({
    page, y: 30, text: `Meeting ${String(page + 1).padStart(2, '0')}/12/2026`,
  }));
  const titles = [
    {page: 1, y: 20, text: 'First'},
    {page: 5, y: 10, text: 'Second'},
    {page: 8, y: 50, text: 'Below the date'},
  ];
  const result = recentDates(lines, titles);
  expect(result).toHaveLength(15);
  expect(result[0]).toEqual({page: 18, date: '2026-12-19', text: 'Meeting', title: 'Below the date', titlePage: 8});
  expect(result[14].title).toBe('First');
});

test('day-first dates sort by year/month/day, not their displayed day or month', () => {
  const dates = recentDates([
    {page: 0, y: 10, text: '31/01/2026'},
    {page: 1, y: 10, text: '02/12/2026'},
    {page: 2, y: 10, text: '01/02/2027'},
  ], []);
  expect(dates.map(item => formatDate(item.date))).toEqual(['01/02/2027', '02/12/2026', '31/01/2026']);
  expect(dateFromLine('02/12/2026', true, 'MM/DD/YYYY').date).toBe('2026-02-12');
  expect(dateFromLine('2026-12-02', true, 'MM/DD/YYYY').date).toBe('2026-12-02');
});

test('a date links to the last readable headline before it, not one below it', () => {
  const result = recentDates([{page: 2, x: 600, y: 500, text: '02/12/2026'}], [
    {page: 1, y: 900, text: 'Previous page'},
    {page: 2, x: 600, y: 20, text: 'Far above'},
    {page: 2, x: 580, y: 510, text: 'Closest'},
    {page: 2, x: 600, y: 500, text: ''},
  ]);
  expect(result[0]).toMatchObject({title: 'Far above', titlePage: 2});
});

test('a page with no headline uses the last preceding page, never a later page', () => {
  const titles = [{page: 0, y: 900, text: 'Distant'}, {page: 4, y: 10, text: 'Next'},
    {page: 2, y: 900, text: 'Previous'}];
  expect(recentDates([{page: 3, y: 10, text: '02/12/2026'}], titles)[0])
    .toMatchObject({title: 'Previous', titlePage: 2});
  expect(recentDates([{page: 3, y: 10, text: '02/12/2026'}], titles.filter(title => title.page !== 2))[0])
    .toMatchObject({title: 'Distant', titlePage: 0});
  expect(recentDates([{page: 0, y: 1, text: '02/12/2026'}], titles)[0].title).toBe('Distant');
});

test('a date above all page headlines uses the first readable headline on that page', () => {
  const result = recentDates([{page: 188, x: 700, y: 37, text: '02/12/2026'}], [
    {page: 187, x: 300, y: 30, text: 'Previous page'},
    {page: 188, x: 100, y: 500, text: 'Later section'},
    {page: 188, x: 100, y: 237, text: 'Page heading'},
    {page: 188, x: 100, y: 100, text: ''},
  ]);
  expect(result[0]).toMatchObject({title: 'Page heading', titlePage: 188});
});

test('a headline beside the date may precede it when its top is above the date', () => {
  expect(recentDates([{page: 0, x: 820, y: 500, text: '02/12/2026'}], [
    {page: 0, x: 100, y: 480, width: 700, height: 40, text: 'Beside the date'},
    {page: 0, x: 800, y: 550, width: 100, height: 20, text: 'Further below'},
  ])[0].title).toBe('Beside the date');
  expect(recentDates([{page: 0, x: 200, y: 500, text: '02/12/2026'}], [
    {page: 0, x: 20, y: 100, text: 'Earlier'},
    {page: 0, x: 500, y: 480, height: 40, text: 'To the right'},
  ])[0].title).toBe('Earlier');
});

test('recognizes a short, loosely closed handwritten rectangle but not an ellipse', async () => {
  const poly = points => ({type: 700, geometry: {type: 'GEO_polygon', points: points.map(([x, y]) => ({x, y}))}});
  const rough = poly([[100, 100], [160, 101], [162, 140], [101, 142], [100, 112]]);
  const oval = poly([[100, 120], [104, 108], [130, 100], [156, 108], [160, 120],
    [156, 132], [130, 140], [104, 132], [100, 120]]);
  expect((await dateRectangles([rough, oval], {width: 1000, height: 1000})).map(item => item.element)).toEqual([rough]);
});

test('prefers isolated boxed dates and does not index text to the right of dates', () => {
  expect(recentDates([
    {page: 0, y: 1, text: 'Réunion équipe 05/12/2026 ignored'},
    {page: 0, y: 600, text: 'Réunion équipe [05 / 12 / 2026]', boxed: true},
    {page: 1, y: 800, text: 'Delivery 06/12/2026 notes'},
  ], [])).toEqual([
    {page: 1, date: '2026-12-06', text: 'Delivery', title: ''},
    {page: 0, date: '2026-12-05', text: 'Réunion équipe', title: ''},
  ]);
});

test('keeps distinct same-day events when only one date is boxed', () => {
  expect(recentDates([
    {page: 0, y: 1, text: 'Planning 05/12/2026'},
    {page: 0, y: 500, text: 'Livraison 05/12/2026', boxed: true},
  ], []).map(item => item.text)).toEqual(['Planning', 'Livraison']);
});

test('recognizes rectangular geometry but excludes open lines and ellipses', async () => {
  const rectangle = {type: 700, geometry: {type: 'GEO_polygon', points: [
    {x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540}, {x: 400, y: 500},
  ]}};
  const open = {...rectangle, geometry: {...rectangle.geometry, points: rectangle.geometry.points.slice(0, 3)}};
  expect(await dateRectangles([rectangle, open], {width: 1000, height: 1000}))
    .toEqual([{element: rectangle, box: {x1: 400, x2: 600, y1: 500, y2: 540}}]);
});

test('recognizes a closed handwritten date rectangle in native pen coordinates', async () => {
  const pagePoints = [
    {x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540}, {x: 400, y: 500},
  ];
  const stroke = {
    type: 0, maxX: 1000, maxY: 1000,
    recognizeResult: {
      up_left_point_x: 400, up_left_point_y: 500, down_right_point_x: 600, down_right_point_y: 540,
    },
    stroke: {points: {
      size: async () => pagePoints.length,
      getRange: async () => pagePoints.map(point => ({x: point.y, y: 1000 - point.x})),
    }},
  };
  expect(await dateRectangles([stroke], {width: 1000, height: 1000}))
    .toEqual([{element: stroke, box: {x1: 400, x2: 600, y1: 500, y2: 540}}]);
});

function borderStroke(num, vertices, layerNum = 0) {
  const points = vertices.map(([x, y]) => ({x, y}));
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  return {type: 0, numInPage: num, layerNum, maxX: 1000, maxY: 1000,
    recognizeResult: {up_left_point_x: Math.min(...xs), up_left_point_y: Math.min(...ys),
      down_right_point_x: Math.max(...xs), down_right_point_y: Math.max(...ys)},
    stroke: {points: {size: async () => points.length,
      getRange: async () => points.map(point => ({x: point.y, y: 1000 - point.x}))}}};
}

test('reads candidate rectangle strokes in bounded batches while preserving their order', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let active = 0;
  let maximum = 0;
  const elements = Array.from({length: 10}, (_, i) => {
    const y = 30 + i * 70;
    const element = borderStroke(i + 1, [[100, y], [400, y], [400, y + 40], [100, y + 40], [100, y]]);
    element.stroke.points.size = jest.fn(async () => {
      active++;
      maximum = Math.max(maximum, active);
      await gate;
      active--;
      return 5;
    });
    return element;
  });
  const pending = dateRectangles(elements, {width: 1000, height: 1000});
  await Promise.resolve();
  expect(elements.filter(element => element.stroke.points.size.mock.calls.length)).toHaveLength(8);
  release();
  const rectangles = await pending;
  expect(maximum).toBe(8);
  expect(rectangles.map(rectangle => rectangle.element)).toEqual(elements);
});

test('waits for other candidate reads to finish before reporting a read error', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const bad = borderStroke(1, [[100, 100], [400, 100], [400, 140], [100, 140], [100, 100]]);
  const slow = borderStroke(2, [[100, 200], [400, 200], [400, 240], [100, 240], [100, 200]]);
  bad.stroke.points.size = async () => { throw new Error('point read failed'); };
  let finished = false;
  slow.stroke.points.size = async () => {
    await gate;
    finished = true;
    return 5;
  };
  const pending = dateRectangles([bad, slow], {width: 1000, height: 1000});
  const rejected = pending.then(() => null, error => error);
  await Promise.resolve();
  expect(finished).toBe(false);
  release();
  expect(await rejected).toEqual(new Error('point read failed'));
  expect(finished).toBe(true);
});

test('joins separated lines and an open three-sided stroke without joining adjacent boxes', async () => {
  const elements = [
    borderStroke(1, [[100, 100], [400, 100]]), borderStroke(2, [[400, 100], [400, 160]]),
    borderStroke(3, [[100, 160], [400, 160]]), borderStroke(4, [[100, 100], [100, 160]]),
    borderStroke(5, [[100, 200], [400, 200]]),
    borderStroke(6, [[100, 204], [100, 260], [400, 260], [400, 220]]),
    borderStroke(7, [[100, 300], [400, 300]]), borderStroke(8, [[400, 300], [400, 360]]),
    borderStroke(9, [[100, 360], [400, 360]]), borderStroke(10, [[100, 300], [100, 360]]),
  ];
  const rectangles = await dateRectangles(elements, {width: 1000, height: 1000});
  expect(rectangles.map(item => item.elements.map(element => element.numInPage).sort((a, b) => a - b)))
    .toEqual([[1, 2, 3, 4], [5, 6], [7, 8, 9, 10]]);

  const changes = [];
  const api = {
    createElement: async () => ({success: true, result: {type: 700, uuid: 'shape'}}),
    modifyPageElements: async shapes => {
      for (const shape of shapes) {
        const element = elements.find(item => item.numInPage === shape.numInPage);
        element.type = 700;
        element.geometry = shape.geometry;
        changes.push(shape.numInPage);
      }
      return {success: true, result: shapes.map(shape => shape.numInPage)};
    },
    recycleElement: jest.fn(),
  };
  expect(await straightenDateRectangles(rectangles, 0, api, async () => {})).toBe(true);
  expect(changes.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const normalized = await dateRectangles(elements, {width: 1000, height: 1000});
  expect(normalized.map(item => item.elements.map(element => element.numInPage).sort((a, b) => a - b)))
    .toEqual([[1, 2, 3, 4], [5, 6], [7, 8, 9, 10]]);
  expect(await straightenDateRectangles(normalized, 0, api, async () => {})).toBe(false);
  expect(changes).toHaveLength(10);
});

test('does not join a missing, linked, or different-layer border', async () => {
  const lines = [
    borderStroke(1, [[100, 100], [400, 100]]), borderStroke(2, [[400, 100], [400, 160]]),
    borderStroke(3, [[100, 160], [400, 160]]), borderStroke(4, [[100, 100], [100, 160]]),
  ];
  expect(await dateRectangles(lines.slice(0, 3), {width: 1000, height: 1000})).toEqual([]);
  lines[3].layerNum = 1;
  expect(await dateRectangles(lines, {width: 1000, height: 1000})).toEqual([]);
  lines[3].layerNum = 0;
  lines[3].link = {id: 'preserve'};
  expect(await dateRectangles(lines, {width: 1000, height: 1000})).toEqual([]);
});

function straighteningFixture() {
  const rectangle = {element: {type: 0, numInPage: 7, layerNum: 2}, box: {x1: 400, x2: 600, y1: 500, y2: 540}};
  const commApi = {
    createElement: jest.fn(async () => ({success: true, result: {type: 700, uuid: 'geometry'}})),
    modifyPageElements: jest.fn(async () => ({success: true, result: [7]})),
    recycleElement: jest.fn(),
  };
  return {rectangle, commApi};
}

test('straightens only the existing border into native geometry on its original page and layer', async () => {
  const {rectangle, commApi} = straighteningFixture();
  await straightenDateRectangles([rectangle], 3, commApi, async () => {});
  expect(commApi.modifyPageElements).toHaveBeenCalledWith([expect.objectContaining({
    type: 700, numInPage: 7, layerNum: 2, pageNum: 3,
    geometry: {
      type: 'GEO_polygon', penColor: 0, penType: 10, penWidth: 100,
      points: [{x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540}, {x: 400, y: 540}, {x: 400, y: 500}],
    },
  })], 3, 2);
  expect(rectangle.element.type).toBe(0);
  expect(commApi.recycleElement).toHaveBeenCalledWith('geometry');
  await straightenDateRectangles([{...rectangle, element: {type: 700, geometry: {
    type: 'GEO_polygon', points: [{x: 400, y: 500}, {x: 600, y: 500}, {x: 600, y: 540},
      {x: 400, y: 540}, {x: 400, y: 500}],
  }}}], 3, commApi, async () => {});
  expect(commApi.createElement).toHaveBeenCalledTimes(1);
});

test('straightens a detected rough polygon and leaves the resulting rectangle unchanged on rescan', async () => {
  const element = {type: 700, numInPage: 7, layerNum: 2, geometry: {type: 'GEO_polygon', points: [
    {x: 400, y: 500}, {x: 600, y: 501}, {x: 602, y: 540},
    {x: 401, y: 542}, {x: 400, y: 512},
  ]}};
  const api = {
    createElement: jest.fn(async () => ({success: true, result: {type: 700, uuid: 'geometry'}})),
    modifyPageElements: jest.fn(async shapes => {
      element.geometry = shapes[0].geometry;
      return {success: true, result: [7]};
    }),
    recycleElement: jest.fn(),
  };
  const first = await dateRectangles([element], {width: 1000, height: 1000});
  expect(first).toHaveLength(1);
  expect(await straightenDateRectangles(first, 3, api, async () => {})).toBe(true);
  const second = await dateRectangles([element], {width: 1000, height: 1000});
  expect(await straightenDateRectangles(second, 3, api, async () => {})).toBe(false);
  expect(api.modifyPageElements).toHaveBeenCalledTimes(1);
});

test('failed or cancelled straightening is reported and always releases the temporary geometry', async () => {
  const {rectangle, commApi} = straighteningFixture();
  commApi.modifyPageElements.mockResolvedValueOnce({success: true, result: []});
  await expect(straightenDateRectangles([rectangle], 3, commApi, async () => {}))
    .rejects.toThrow('did not confirm');
  commApi.modifyPageElements.mockClear();
  const checkCurrent = jest.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('note changed'));
  await expect(straightenDateRectangles([rectangle], 3, commApi, checkCurrent)).rejects.toThrow('note changed');
  expect(commApi.modifyPageElements).not.toHaveBeenCalled();
  expect(commApi.recycleElement).toHaveBeenCalledTimes(2);
});
