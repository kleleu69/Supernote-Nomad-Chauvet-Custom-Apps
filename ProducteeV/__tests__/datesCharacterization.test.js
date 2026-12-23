import {bounds, dateFromLine, formatDate, headerLines} from '../src/dates';

// Characterization tests: they pin current parsing behavior so refactors
// (JS -> TS, module splits) can be checked for unintended changes.
// Expectations verified against src/dates.js from ProducteeV 1.4.20.

describe('two-digit year pivot (year < 70 -> 2000, otherwise 1900)', () => {
  test.each([
    ['01/01/69', '2069-01-01'],
    ['01/01/70', '1970-01-01'],
    ['15/08/68', '2068-08-15'],
    ['31/12/99', '1999-12-31'],
    ['01/01/00', '2000-01-01'],
    ['05/12/26', '2026-12-05'],
  ])('reads %s as %s', (text, date) => {
    expect(dateFromLine(text)).toEqual({date, text});
  });
});

describe('supported year range is 1900-2100 inclusive', () => {
  test.each([
    ['01/01/1900', '1900-01-01'],
    ['01/01/2100', '2100-01-01'],
  ])('accepts boundary date %s', (text, date) => {
    expect(dateFromLine(text)?.date).toBe(date);
  });

  test.each(['31/12/1899', '01/01/2101'])('rejects out-of-range date %s', text => {
    expect(dateFromLine(text)).toBeNull();
  });
});

describe('MM/DD/YYYY interpretation', () => {
  test('swaps day and month', () => {
    expect(dateFromLine('12/05/2026', false, 'MM/DD/YYYY')?.date).toBe('2026-12-05');
    expect(dateFromLine('12/25/2026', false, 'MM/DD/YYYY')?.date).toBe('2026-12-25');
  });

  test('rejects a month above 12 instead of swapping back', () => {
    expect(dateFromLine('25/12/2026', false, 'MM/DD/YYYY')).toBeNull();
  });
});

describe('format validation', () => {
  test('rejects an unknown format', () => {
    expect(() => dateFromLine('05/12/2026', false, 'DD/MM/YY')).toThrow('Invalid ProducteeV date format.');
    expect(() => formatDate('2026-12-05', 'DD/MM/YY')).toThrow('Invalid ProducteeV date format.');
  });

  test('formatDate rejects an invalid indexed date', () => {
    expect(() => formatDate('2026-02-30')).toThrow('Invalid indexed date.');
    expect(() => formatDate('not-a-date')).toThrow('Invalid indexed date.');
  });
});

describe('formatDate renders every supported format', () => {
  test.each([
    [undefined, '05/12/2026'],
    ['DD/MM/YYYY', '05/12/2026'],
    ['MM/DD/YYYY', '12/05/2026'],
    ['YYYY-MM-DD', '2026-12-05'],
    ['DD.MM.YYYY', '05.12.2026'],
    ['DD-MM-YYYY', '05-12-2026'],
  ])('format %s gives %s', (format, expected) => {
    expect(formatDate('2026-12-05', format)).toBe(expected);
  });
});

describe('month names, ordinals, accents and case', () => {
  test.each([
    ['1er janvier 2026', '2026-01-01'],
    ['1st May 2026', '2026-05-01'],
    ['5 février 2026', '2026-02-05'],
    ['5 FÉVRIER 2026', '2026-02-05'],
  ])('reads %s', (text, date) => {
    expect(dateFromLine(text)?.date).toBe(date);
  });

  test('a trailing period is accepted in text but breaks exact matching', () => {
    expect(dateFromLine('05 Dec 2026.')?.date).toBe('2026-12-05');
    expect(dateFromLine('05 Dec 2026.', true)).toBeNull();
  });
});

describe('numeric separators are interchangeable', () => {
  test.each(['05.12.2026', '05-12-2026', '05/12/2026', '2026/12/05'])('reads %s', text => {
    expect(dateFromLine(text)?.date).toBe('2026-12-05');
  });
});

describe('bounds reads handwriting and text boxes only', () => {
  test('maps a text box textRect to page pixels', () => {
    const textRect = {left: 10, top: 20, right: 110, bottom: 60};
    expect(bounds({type: 500, textBox: {textRect}})).toEqual({x1: 10, y1: 20, x2: 110, y2: 60});
  });

  test('rejects inverted or missing text rectangles and other element types', () => {
    expect(bounds({type: 500, textBox: {textRect: {left: 110, top: 20, right: 10, bottom: 60}}})).toBeNull();
    expect(bounds({type: 500})).toBeNull();
    expect(bounds({type: 700})).toBeNull();
  });

  test('normalizes handwriting recognizeResult corners', () => {
    const recognizeResult = {
      up_left_point_x: 30, up_left_point_y: 40, down_right_point_x: 10, down_right_point_y: 5,
    };
    expect(bounds({type: 0, recognizeResult})).toEqual({x1: 10, y1: 5, x2: 30, y2: 40});
    expect(bounds({type: 0})).toBeNull();
  });
});

describe('headerLines fraction', () => {
  const stroke = (id, x, y) => ({
    type: 0, id, recognizeResult: {
      up_left_point_x: x, up_left_point_y: y, down_right_point_x: x + 10, down_right_point_y: y + 20,
    },
  });

  test('excludes elements below height * fraction', () => {
    const lines = headerLines([stroke('a', 10, 10), stroke('b', 10, 900)], 1000, 0.5);
    expect(lines).toHaveLength(1);
    expect(lines[0].entries.map(entry => entry.element.id)).toEqual(['a']);
  });
});
