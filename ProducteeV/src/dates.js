import {bboxFromRecognize} from './geometry';

const MONTHS = {
  january: 1, jan: 1, janvier: 1, fevrier: 2, february: 2, feb: 2, fevr: 2,
  march: 3, mar: 3, mars: 3, april: 4, apr: 4, avril: 4, avr: 4,
  may: 5, mai: 5, june: 6, jun: 6, juin: 6, july: 7, jul: 7, juillet: 7,
  august: 8, aug: 8, aout: 8, september: 9, sep: 9, sept: 9, septembre: 9,
  october: 10, oct: 10, octobre: 10, november: 11, nov: 11, novembre: 11,
  december: 12, dec: 12, decembre: 12,
};

function normalized(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function dateFromLine(text) {
  const source = normalized(text);
  const numeric = /(?:^|[^\d])(\d{1,4})[\/.-](\d{1,2})[\/.-](\d{2,4})(?!\d)/.exec(source);
  let day;
  let month;
  let year;
  let match = numeric;
  if (numeric) {
    if (numeric[1].length === 4) {
      year = Number(numeric[1]);
      month = Number(numeric[2]);
      day = Number(numeric[3]);
    } else {
      day = Number(numeric[1]);
      month = Number(numeric[2]);
      year = Number(numeric[3]);
      if (numeric[3].length === 2) year += year < 70 ? 2000 : 1900;
      else if (numeric[3].length !== 4) return null;
    }
  } else {
    match = /(?:^|[^\d])(\d{1,2})(?:st|nd|rd|th|er)?\s+([a-z]+)\.?\s+(\d{4})(?!\d)/.exec(source);
    if (!match) return null;
    day = Number(match[1]);
    month = MONTHS[match[2]];
    year = Number(match[3]);
  }
  if (!month || year < 1900 || year > 2100) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return {
    date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    text: text.trim(),
  };
}

export function possibleDateFromLine(text) {
  if (dateFromLine(text)) return null;
  const match = /(^|[^\d])(\d{2})1(\d{2})1(\d{4})(?!\d)/.exec(text);
  if (!match) return null;
  const corrected = text.slice(0, match.index) + match[1] +
    `${match[2]}/${match[3]}/${match[4]}` + text.slice(match.index + match[0].length);
  return dateFromLine(corrected);
}

function bounds(element) {
  if (element.type === 0) {
    const b = bboxFromRecognize(element.recognizeResult);
    if (b && b.x2 > b.x1 && b.y2 > b.y1) return b;
  }
  if (element.type === 500 && element.textBox?.textRect) {
    const r = element.textBox.textRect;
    if ([r.left, r.top, r.right, r.bottom].every(Number.isFinite) && r.right > r.left && r.bottom > r.top) {
      return {x1: r.left, y1: r.top, x2: r.right, y2: r.bottom};
    }
  }
  return null;
}

export function headerLines(elements, height) {
  const entries = elements.map(element => ({element, box: bounds(element)}))
    .filter(({box}) => box && box.y1 >= 0 && box.y1 < height * 0.2)
    .sort((a, b) => a.box.y1 - b.box.y1 || a.box.x1 - b.box.x1);
  const lines = [];
  for (const entry of entries) {
    const mid = (entry.box.y1 + entry.box.y2) / 2;
    const line = lines.find(item => mid >= item.top - 10 && mid <= item.bottom + 10);
    if (line) {
      line.entries.push(entry);
      line.top = Math.min(line.top, entry.box.y1);
      line.bottom = Math.max(line.bottom, entry.box.y2);
    } else {
      lines.push({top: entry.box.y1, bottom: entry.box.y2, entries: [entry]});
    }
  }
  return lines;
}

export function recentDates(lines, titles) {
  return lines.flatMap(line => {
    const date = dateFromLine(line.text);
    if (!date) return [];
    const previous = titles.filter(title => title.page < line.page ||
      (title.page === line.page && title.y <= line.y))
      .sort((a, b) => b.page - a.page || b.y - a.y)[0];
    return [{...date, page: line.page, title: previous?.text || ''}];
  }).sort((a, b) => b.date.localeCompare(a.date) || b.page - a.page).slice(0, 7);
}
