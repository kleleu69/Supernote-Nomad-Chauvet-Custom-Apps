import {
  applyProviderRows,
  bboxFromRecognize,
  checkMarkInBox,
  emrToPixel,
  findTickedTask,
  isBoxSized,
  isCheckMark,
  isSquareGeometry,
  isSquarePath,
  isTickInBox,
  linkInfo,
  readStrokePoints,
  remindersFor,
  taskUrl,
  textBandRect,
} from '../src/geometry';

test('unavailable stroke samples are requested and warned about only once per page scan', async () => {
  const points = {size: jest.fn(async () => -1), getRange: jest.fn()};
  const element = {numInPage: 3, stroke: {points}};
  const warn = jest.fn();
  const cache = new Map();
  await expect(readStrokePoints(element, {width: 100, height: 100}, warn, cache)).resolves.toEqual([]);
  await expect(readStrokePoints(element, {width: 100, height: 100}, warn, cache)).resolves.toEqual([]);
  expect(points.size).toHaveBeenCalledTimes(1);
  expect(points.getRange).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(1);
});

/** Points along a polyline, `n` per segment. */
function trace(vertices, n = 12) {
  const out = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    const [a, b] = [vertices[i], vertices[i + 1]];
    for (let k = 0; k < n; k++) {
      out.push({x: a[0] + ((b[0] - a[0]) * k) / n, y: a[1] + ((b[1] - a[1]) * k) / n});
    }
  }
  const last = vertices[vertices.length - 1];
  out.push({x: last[0], y: last[1]});
  return out;
}

function circle(cx, cy, r, n = 48) {
  return Array.from({length: n + 1}, (_, i) => ({
    x: cx + r * Math.cos((2 * Math.PI * i) / n),
    y: cy + r * Math.sin((2 * Math.PI * i) / n),
  }));
}

describe('box detection', () => {
  const square = s => trace([[500, 300], [500 + s, 300], [500 + s, 300 + s], [500, 300 + s], [500, 302]]);

  test('a hand-drawn 0.6 cm square is a box', () => {
    expect(isSquarePath(square(70))).toBe(true);
  });

  test('a slightly wobbly square is still a box', () => {
    const pts = square(80).map((p, i) => ({x: p.x + ((i % 3) - 1) * 2, y: p.y + ((i % 2) - 0.5) * 3}));
    expect(isSquarePath(pts)).toBe(true);
  });

  test('round letters (o / 0) are not boxes', () => {
    expect(isSquarePath(circle(600, 400, 35))).toBe(false);
  });

  test('a square larger than ~1 cm is ignored', () => {
    expect(isSquarePath(square(180))).toBe(false);
  });

  test('a tiny dot-sized square is ignored', () => {
    expect(isSquarePath(square(10))).toBe(false);
  });

  test('an open "U" shape is not a box', () => {
    expect(isSquarePath(trace([[500, 300], [500, 370], [570, 370], [570, 300]]))).toBe(false);
  });

  test('a flat rectangle is not a box', () => {
    expect(isBoxSized({x1: 0, y1: 0, x2: 120, y2: 30})).toBe(false);
  });

  test('shape-snapped square geometry is a box, closed or not', () => {
    const pts = [
      {x: 100, y: 100},
      {x: 170, y: 100},
      {x: 170, y: 170},
      {x: 100, y: 170},
    ];
    expect(isSquareGeometry({type: 'GEO_polygon', points: pts})).toBe(true);
    expect(isSquareGeometry({type: 'GEO_polygon', points: [...pts, pts[0]]})).toBe(true);
    expect(isSquareGeometry({type: 'straightLine', points: pts.slice(0, 2)})).toBe(false);
    expect(isSquareGeometry({type: 'GEO_polygon', points: pts.map(p => ({x: p.x * 3, y: p.y * 3}))})).toBe(false);
  });

  test('recognizeResult corners are normalised', () => {
    expect(
      bboxFromRecognize({up_left_point_x: 50, up_left_point_y: 80, down_right_point_x: 10, down_right_point_y: 20}),
    ).toEqual({x1: 10, y1: 20, x2: 50, y2: 80});
  });

  test('EMR points convert to page pixels (rotated, x flipped)', () => {
    expect(emrToPixel({x: 0, y: 0}, 100, 200, 1404, 1872)).toEqual({x: 1404, y: 0});
    expect(emrToPixel({x: 100, y: 200}, 100, 200, 1404, 1872)).toEqual({x: 0, y: 1872});
  });
});

describe('text band', () => {
  test('covers the line to the left and stops before the box', () => {
    const r = textBandRect({x1: 900, y1: 400, x2: 960, y2: 460});
    expect(r.left).toBe(0);
    expect(r.right).toBeLessThan(900);
    expect(r.top).toBeLessThan(400);
    expect(r.bottom).toBeGreaterThan(460);
    expect(r.bottom - r.top).toBeLessThan(200);
  });
});

describe('ticks', () => {
  const box = {x1: 900, y1: 400, x2: 960, y2: 460};

  test('an overshooting check matches by its interior valley rather than its outside midpoint', () => {
    const points = trace([[905, 410], [925, 445], [985, 340]]);
    expect(isTickInBox({x1: 905, y1: 340, x2: 985, y2: 445}, box)).toBe(false);
    expect(checkMarkInBox(points, box)).toBe(true);
    expect(checkMarkInBox(trace([[905, 410], [925, 485], [985, 360]]), box)).toBe(false);
  });

  test('a check mark inside the box ticks it', () => {
    expect(isTickInBox({x1: 905, y1: 410, x2: 965, y2: 455}, box)).toBe(true);
  });

  test('a tick has a descending and rising stroke, unlike a straight line', () => {
    expect(isCheckMark(trace([[910, 430], [925, 450], [955, 410]]))).toBe(true);
    expect(isCheckMark(trace([[910, 430], [955, 430]]))).toBe(false);
    expect(isCheckMark(trace([[910, 410], [955, 450]]))).toBe(false);
  });

  test('a long line crossing the box does not', () => {
    expect(isTickInBox({x1: 100, y1: 420, x2: 1300, y2: 440}, box)).toBe(false);
  });

  test('a stroke beside the box does not', () => {
    expect(isTickInBox({x1: 700, y1: 410, x2: 740, y2: 450}, box)).toBe(false);
  });

  test('ticks only match the open task on the same note page', () => {
    const state = {
      tasks: [
        {taskId: 'a', path: '/n/A.note', page0: 0, box, status: 'open'},
        {taskId: 'b', path: '/n/A.note', page0: 1, box, status: 'open'},
        {taskId: 'c', path: '/n/A.note', page0: 2, box, status: 'done'},
      ],
    };
    const tick = {x1: 910, y1: 410, x2: 950, y2: 450};
    expect(findTickedTask(state, '/n/A.note', 1, tick).taskId).toBe('b');
    expect(findTickedTask(state, '/n/A.note', 2, tick)).toBeNull();
    expect(findTickedTask(state, '/n/B.note', 0, tick)).toBeNull();
  });
});

describe('links', () => {
  test('note → To-Do link is an intent:// URL the note app accepts', () => {
    const url = taskUrl('0123456789abcdef0123456789abcdef');
    expect(url).toBe('intent://boxtodo.local/t/0123456789abcdef0123456789abcdef');
    expect(/^(ftp|http|https|intent):\/\/[^\s]+$/.test(url)).toBe(true);
  });

  test('To-Do → note link has the To-Do app LinkInfo fields', () => {
    const info = JSON.parse(linkInfo({path: '/n/A.note', fileId: 'F1', page1: 3, pageId: 'P9', title: 'Call Bob'}));
    expect(info).toEqual({appName: 'note', filePath: '/n/A.note', fileId: 'F1', page: 3, pageId: 'P9', taskTitle: 'Call Bob'});
  });
});

describe('reminders and sync', () => {
  const monday = new Date(2026, 10, 2, 9, 0).getTime();
  const tuesday = new Date(2026, 10, 3, 9, 0).getTime();
  const mk = (due, status = 'open') => ({taskId: String(due), due, status, path: '/n/A.note'});

  test('Monday chase fires once per day when tasks are open', () => {
    const s = {tasks: [mk(monday + 1e9)]};
    expect(remindersFor(s, monday).monday).toBe(true);
    s.lastMonday = remindersFor(s, monday).key;
    expect(remindersFor(s, monday + 3600e3).monday).toBe(false);
    expect(remindersFor({tasks: []}, monday).monday).toBe(false);
  });

  test('overdue alert on other days, once per day', () => {
    const s = {tasks: [mk(tuesday - 1000)]};
    const r = remindersFor(s, tuesday);
    expect(r.monday).toBe(false);
    expect(r.overdue).toBe(true);
    s.lastOverdue = r.key;
    expect(remindersFor(s, tuesday + 1000).overdue).toBe(false);
  });

  test('tasks completed or deleted in the To-Do app are closed', () => {
    const s = {tasks: [mk(1), mk(2), mk(3), mk(4)]};
    const changed = applyProviderRows(s, [
      {taskId: '1', status: 'completed', deleted: false, dueTime: 1},
      {taskId: '2', status: 'needsAction', deleted: true, dueTime: 2},
      {taskId: '3', status: 'needsAction', deleted: false, dueTime: 99},
    ]);
    expect(changed).toBe(true);
    expect(s.tasks.map(t => t.status)).toEqual(['done', 'done', 'open', 'done']);
    expect(s.tasks[2].due).toBe(99);
  });

  test('provider title edits and reopened tasks are reflected locally', () => {
    const s = {tasks: [{taskId: '1', status: 'done', doneAt: 12, title: 'Old', due: 4}]};
    expect(applyProviderRows(s, [{taskId: '1', status: 'needsAction', title: 'New', dueTime: 9}])).toBe(true);
    expect(s.tasks[0]).toEqual({taskId: '1', status: 'open', title: 'New', due: 9});
  });
});
