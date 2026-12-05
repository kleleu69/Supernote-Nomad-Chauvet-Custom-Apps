import {dateFromLine, headerLines, possibleDateFromLine, recentDates} from '../src/dates';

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

test('only groups positioned elements at the top of the page', () => {
  const stroke = (id, x, y) => ({
    type: 0, id, recognizeResult: {
      up_left_point_x: x, up_left_point_y: y, down_right_point_x: x + 10, down_right_point_y: y + 20,
    },
  });
  const lines = headerLines([stroke('a', 10, 10), stroke('b', 30, 12), stroke('c', 10, 300)], 1000);
  expect(lines).toHaveLength(1);
  expect(lines[0].entries.map(entry => entry.element.id)).toEqual(['a', 'b']);
});

test('returns seven most recent dates with the nearest preceding title and page', () => {
  const lines = Array.from({length: 9}, (_, page) => ({
    page, y: 30, text: `Meeting ${String(page + 1).padStart(2, '0')}/12/2026`,
  }));
  const titles = [
    {page: 1, y: 20, text: 'First'},
    {page: 5, y: 10, text: 'Second'},
    {page: 8, y: 50, text: 'Below the date'},
  ];
  const result = recentDates(lines, titles);
  expect(result).toHaveLength(7);
  expect(result[0]).toEqual({page: 8, date: '2026-12-09', text: 'Meeting 09/12/2026', title: 'Second'});
  expect(result[6].title).toBe('First');
});
