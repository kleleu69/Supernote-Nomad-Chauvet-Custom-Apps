import {bboxFromRecognize, bboxOfPoints, isSquarePath, readStrokePoints, replaceGeometries} from './geometry';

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

export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY', 'DD-MM-YYYY'];

export function formatDate(date, format = 'DD/MM/YYYY') {
  if (!DATE_FORMATS.includes(format)) throw new Error('Invalid ProducteeV date format.');
  const [year, month, day] = date.split('-');
  if (!dateFromLine(date, true)) throw new Error('Invalid indexed date.');
  return format.replace('YYYY', year).replace('MM', month).replace('DD', day);
}

export function dateFromLine(text, exact = false, format = 'DD/MM/YYYY') {
  if (!DATE_FORMATS.includes(format)) throw new Error('Invalid ProducteeV date format.');
  const source = normalized(text).replace(/\s*([/.-])\s*/g, '$1').trim();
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
      if (format === 'MM/DD/YYYY') [day, month] = [month, day];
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
  if (exact && (match.index !== 0 || !/^\d/.test(source) || match[0] !== source)) return null;
  if (!month || year < 1900 || year > 2100) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return {
    date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    text: text.trim(),
  };
}

export function possibleDateFromLine(text, format = 'DD/MM/YYYY') {
  if (dateFromLine(text, false, format)) return null;
  const match = /(^|[^\d])(\d{2})1(\d{2})1(\d{4})(?!\d)/.exec(text);
  if (!match) return null;
  const corrected = text.slice(0, match.index) + match[1] +
    `${match[2]}/${match[3]}/${match[4]}` + text.slice(match.index + match[0].length);
  return dateFromLine(corrected, false, format);
}

export function bounds(element) {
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

export function headerLines(elements, height, fraction = 1) {
  const entries = elements.map(element => ({element, box: bounds(element)}))
    .filter(({box}) => box && box.y1 >= 0 && box.y1 < height * fraction)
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

export function recentDates(lines, titles, format = 'DD/MM/YYYY') {
  const found = lines.flatMap(line => {
    const matches = String(line.text).matchAll(
      /\d{1,4}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}(?!\d)|\d{1,2}(?:st|nd|rd|th|er)?\s+[a-zÀ-ÿ]+\.?\s+\d{4}(?!\d)/gi,
    );
    const readable = titles.filter(title => title.text.trim());
    const distance = title => {
      const width = Number.isFinite(title.width) && title.width > 0 ? title.width : 0;
      const height = Number.isFinite(title.height) && title.height > 0 ? title.height : 0;
      const dx = Number.isFinite(title.x) && Number.isFinite(line.x)
        ? Math.max(title.x - line.x, 0, line.x - title.x - width) : 0;
      return Math.hypot(dx, Math.max(title.y - line.y, 0, line.y - title.y - height));
    };
    const previous = readable.filter(title => title.page === line.page)
      .sort((a, b) => distance(a) - distance(b) || a.y - b.y)[0] ||
      readable.filter(title => title.page !== line.page).sort((a, b) =>
        Math.abs(a.page - line.page) - Math.abs(b.page - line.page) ||
        Number(a.page > line.page) - Number(b.page > line.page) ||
        (a.page < line.page ? b.y - a.y : a.y - b.y))[0];
    const entries = [];
    let start = 0;
    for (const match of matches) {
      if (match.index > 0 && /\d/.test(line.text[match.index - 1])) continue;
      const date = dateFromLine(match[0], false, format);
      if (!date) continue;
      const text = line.text.slice(start, match.index).replace(/[\s|[\]{}():;-]+$/g, '').trim();
      entries.push({...date, text, page: line.page, title: previous?.text || '',
        ...(previous ? {titlePage: previous.page} : {}), boxed: !!line.boxed});
      start = match.index + match[0].length;
    }
    return entries;
  });
  // Avoid the full-page duplicate without discarding distinct events on the same day.
  const boxed = new Set(found.filter(item => item.boxed).map(item => `${item.page}:${item.date}`));
  const boxedLabels = new Set(found.filter(item => item.boxed)
    .map(item => JSON.stringify([item.page, item.date, item.text])));
  const seen = new Set();
  return found.filter(item => {
    const key = JSON.stringify([item.page, item.date, item.text]);
    if (!item.boxed && (boxedLabels.has(key) || (!item.text && boxed.has(`${item.page}:${item.date}`)))) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(({boxed: _boxed, ...item}) => item)
    .sort((a, b) => b.date.localeCompare(a.date) || b.page - a.page).slice(0, 15);
}

export async function dateRectangles(elements, size, onUnavailable, pointsCache) {
  const rectangles = [];
  for (const element of elements) {
    let points;
    if (element?.type === 700 && element.geometry?.type === 'GEO_polygon') {
      const vertices = element.geometry.points;
      points = Array.isArray(vertices) && vertices.length === 4 ? [...vertices, vertices[0]] : vertices;
    } else if (element?.type === 0 && element.stroke?.points) {
      const box = bounds(element);
      if (!box || box.x2 - box.x1 < 1.4 * (box.y2 - box.y1) ||
          box.y2 - box.y1 < 12 || box.y2 - box.y1 > size.height / 5) continue;
      points = await readStrokePoints(element, size, onUnavailable, pointsCache);
    }
    if (!Array.isArray(points) || points.length < 4) continue;
    const box = bboxOfPoints(points);
    if (!box || box.x2 - box.x1 < 1.4 * (box.y2 - box.y1) ||
        box.y2 - box.y1 < 12 || box.y2 - box.y1 > size.height / 5) continue;
    const normalizedPoints = points.map(point => ({
      x: 40 * (point.x - box.x1) / (box.x2 - box.x1),
      y: 40 * (point.y - box.y1) / (box.y2 - box.y1),
    }));
    if (isSquarePath(normalizedPoints)) rectangles.push({element, box});
  }
  return rectangles;
}

export async function straightenDateRectangles(rectangles, page, commApi, checkCurrent) {
  await replaceGeometries(rectangles.filter(({element}) => element.type === 0).map(({element, box}) => ({
    element,
    geometry: {
        type: 'GEO_polygon', penColor: 0, penType: 10, penWidth: 100,
        points: [
          {x: box.x1, y: box.y1}, {x: box.x2, y: box.y1},
          {x: box.x2, y: box.y2}, {x: box.x1, y: box.y2}, {x: box.x1, y: box.y1},
        ],
    },
  })), page, commApi, checkCurrent);
}
