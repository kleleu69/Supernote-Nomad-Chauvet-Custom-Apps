import {
  BOX_MAX,
  BOX_MIN,
  DAY_MS,
  bboxFromRecognize,
  bboxOfPoints,
  cleanTitle,
  counts,
  dayKey,
  dueFrom,
  isBoxSized,
  isMonday,
  noteName,
  openTasks,
} from '../src/geometry';

// Characterization tests: they pin current helper behavior so refactors
// (JS -> TS, module splits) can be checked for unintended changes.
// Expectations verified against src/geometry.js from ProducteeV 1.4.20.
// Dates are built with local-time constructors so the tests are timezone-independent.

describe('bboxOfPoints', () => {
  test('returns null for missing, empty or null-only point lists', () => {
    expect(bboxOfPoints(null)).toBeNull();
    expect(bboxOfPoints([])).toBeNull();
    expect(bboxOfPoints([null])).toBeNull();
  });

  test('computes the envelope and skips null points', () => {
    expect(bboxOfPoints([{x: 5, y: 7}, {x: 2, y: 9}])).toEqual({x1: 2, y1: 7, x2: 5, y2: 9});
    expect(bboxOfPoints([null, {x: 1, y: 2}])).toEqual({x1: 1, y1: 2, x2: 1, y2: 2});
  });
});

describe('bboxFromRecognize', () => {
  test('rejects non-finite coordinates', () => {
    expect(bboxFromRecognize({
      up_left_point_x: NaN, up_left_point_y: 1, down_right_point_x: 2, down_right_point_y: 3,
    })).toBeNull();
  });
});

describe('isBoxSized limits', () => {
  const box = (w, h) => ({x1: 0, y1: 0, x2: w, y2: h});

  test('rejects a missing box', () => {
    expect(isBoxSized(null)).toBe(false);
  });

  test('accepts the exact size limits and rejects one pixel beyond', () => {
    expect(isBoxSized(box(BOX_MIN, BOX_MIN))).toBe(true);
    expect(isBoxSized(box(BOX_MIN - 1, BOX_MIN))).toBe(false);
    expect(isBoxSized(box(BOX_MAX, BOX_MAX))).toBe(true);
    expect(isBoxSized(box(BOX_MAX + 1, BOX_MAX))).toBe(false);
  });

  test('accepts aspect ratio exactly 1.6 and rejects anything wider', () => {
    expect(isBoxSized(box(136, 85))).toBe(true); // 136 / 85 = 1.6
    expect(isBoxSized(box(136, 84))).toBe(false); // 136 / 84 > 1.6
  });
});

describe('cleanTitle', () => {
  test('collapses whitespace and trims', () => {
    expect(cleanTitle('  Hello   world  ', 'fb')).toBe('Hello world');
  });

  test('falls back when the text is empty or missing', () => {
    expect(cleanTitle('', 'Fall back')).toBe('Fall back');
    expect(cleanTitle(null, 'fb')).toBe('fb');
  });

  test('truncates to 199 characters', () => {
    expect(cleanTitle('x'.repeat(250), 'fb')).toBe('x'.repeat(199));
  });
});

describe('noteName', () => {
  test('strips the .note extension case-insensitively', () => {
    expect(noteName('/notes/Meeting.note')).toBe('Meeting');
    expect(noteName('/notes/Meeting.NOTE')).toBe('Meeting');
  });

  test('keeps plain names and handles empty input', () => {
    expect(noteName('plain')).toBe('plain');
    expect(noteName('/a/b/')).toBe('');
    expect(noteName(null)).toBe('');
  });
});

describe('dueFrom', () => {
  test('adds seven days', () => {
    expect(dueFrom(1000)).toBe(1000 + 7 * DAY_MS);
  });
});

describe('dayKey and isMonday use local calendar days', () => {
  test('dayKey zero-pads month and day', () => {
    expect(dayKey(new Date(2026, 10, 2, 9, 0).getTime())).toBe('2026-11-02');
    expect(dayKey(new Date(2026, 0, 5, 9, 0).getTime())).toBe('2026-01-05');
  });

  test('isMonday only matches Mondays', () => {
    expect(isMonday(new Date(2026, 10, 2, 9, 0).getTime())).toBe(true);
    expect(isMonday(new Date(2026, 10, 3, 9, 0).getTime())).toBe(false);
  });
});

describe('openTasks and counts', () => {
  const now = new Date(2026, 10, 2, 9, 0).getTime();
  const state = {
    tasks: [
      {taskId: '1', status: 'open', due: now - 1, path: '/n/A.note'},
      {taskId: '2', status: 'open', due: now, path: '/n/A.note'},
      {taskId: '3', status: 'open', due: now + 1000, path: '/n/B.note'},
      {taskId: '4', status: 'done', due: now - 1000, path: '/n/A.note'},
    ],
  };

  test('openTasks keeps only open tasks and tolerates a missing list', () => {
    expect(openTasks(state).map(t => t.taskId)).toEqual(['1', '2', '3']);
    expect(openTasks({})).toEqual([]);
  });

  test('counts separates open, overdue and in-note tasks', () => {
    expect(counts(state, now, '/n/A.note')).toEqual({open: 3, overdue: 1, inNote: 2});
    expect(counts(state, now)).toEqual({open: 3, overdue: 1, inNote: 0});
  });

  test('a task due exactly now is not yet overdue', () => {
    expect(counts(state, now).overdue).toBe(1);
  });
});
