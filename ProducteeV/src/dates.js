import {bboxFromRecognize, bboxOfPoints, readStrokePoints, replaceGeometries} from './geometry';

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
    const samePage = readable.filter(title => title.page === line.page);
    const previous = samePage.filter(title => title.y <= line.y &&
      !(Number.isFinite(title.x) && Number.isFinite(line.x) && title.x > line.x &&
        title.y + (Number.isFinite(title.height) ? title.height : 0) >= line.y))
      .sort((a, b) => b.y - a.y || (b.x || 0) - (a.x || 0))[0] ||
      samePage.sort((a, b) => a.y - b.y || (a.x || 0) - (b.x || 0))[0] ||
      readable.filter(title => title.page < line.page)
        .sort((a, b) => b.page - a.page || b.y - a.y || (b.x || 0) - (a.x || 0))[0];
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

async function joinedDateRectangles(elements, size, excluded, onUnavailable, pointsCache) {
  const entries = [];
  for (const element of elements) {
    if (excluded.has(element) || element?.title || element?.link ||
        !Number.isInteger(element?.numInPage) || !Number.isInteger(element?.layerNum)) continue;
    const geometry = element.geometry;
    const retraced = geometry?.type === 'GEO_polygon' && geometry.points?.length === 7 &&
      [0, 1, 2].every(i => Math.hypot(geometry.points[i].x - geometry.points[6 - i].x,
        geometry.points[i].y - geometry.points[6 - i].y) <= 1.1);
    const box = element.type === 0 ? bboxFromRecognize(element.recognizeResult) :
      element.type === 700 && (geometry?.type === 'straightLine' || retraced) ? bboxOfPoints(geometry.points) : null;
    if (!box || (box.x2 - box.x1 < 60 && box.y2 - box.y1 < 12)) continue;
    if (element.type === 0 && !element.stroke?.points) continue;
    entries.push({element, box});
  }
  const cached = new Map();
  const pointsFor = async entry => {
    if (!cached.has(entry.element)) {
      cached.set(entry.element, entry.element.type === 0 ?
        await readStrokePoints(entry.element, size, onUnavailable, pointsCache) : entry.element.geometry.points);
    }
    return cached.get(entry.element);
  };
  const horizontal = [];
  for (const entry of entries) {
    const width = entry.box.x2 - entry.box.x1;
    const height = entry.box.y2 - entry.box.y1;
    if (width < 60) continue;
    if (width >= 6 * Math.max(height, 1)) {
      horizontal.push({entry, x1: entry.box.x1, x2: entry.box.x2, y: (entry.box.y1 + entry.box.y2) / 2});
    } else if (width >= 1.15 * height) {
      const tolerance = Math.max(6, Math.min(30, height * 0.25));
      const points = await pointsFor(entry);
      for (const y of [entry.box.y1, entry.box.y2]) {
        const near = points.filter(point => Math.abs(point.y - y) <= tolerance);
        const box = bboxOfPoints(near);
        let length = 0;
        for (let i = 1; i < points.length; i++) {
          if (Math.abs(points[i - 1].y - y) <= tolerance && Math.abs(points[i].y - y) <= tolerance) {
            length += Math.abs(points[i].x - points[i - 1].x);
          }
        }
        if (box && box.x2 - box.x1 >= width * 0.65 && length >= width * 0.65) {
          horizontal.push({entry, x1: box.x1, x2: box.x2, y});
        }
      }
    }
  }
  horizontal.sort((a, b) => a.y - b.y);
  const rectangles = [];
  const used = new Set(excluded);
  for (let i = 0; i < horizontal.length; i++) {
    const top = horizontal[i];
    if (used.has(top.entry.element)) continue;
    for (let j = i + 1; j < horizontal.length; j++) {
      const bottom = horizontal[j];
      const height = bottom.y - top.y;
      if (height > size.height / 5) break;
      if (height < 12 || bottom.entry === top.entry || used.has(bottom.entry.element) ||
          top.entry.box.y1 < top.y - height * 0.35 || bottom.entry.box.y2 > bottom.y + height * 0.35 ||
          bottom.entry.element.layerNum !== top.entry.element.layerNum) continue;
      const width = Math.max(top.x2, bottom.x2) - Math.min(top.x1, bottom.x1);
      const tolerance = Math.max(15, width * 0.06);
      if (width < 1.15 * height || Math.abs(top.x1 - bottom.x1) > tolerance ||
          Math.abs(top.x2 - bottom.x2) > tolerance) continue;
      const x1 = Math.min(top.x1, bottom.x1);
      const x2 = Math.max(top.x2, bottom.x2);
      const side = async x => {
        const candidates = entries.filter(entry => {
          if (used.has(entry.element) || entry.element.layerNum !== top.entry.element.layerNum ||
              (entry !== top.entry && entry !== bottom.entry &&
                entry.box.x2 - entry.box.x1 > Math.max(15, height * 0.35))) return false;
          if (entry.box.x1 > x + tolerance || entry.box.x2 < x - tolerance) return false;
          if (entry.box.y1 > top.y + height * 0.35 || entry.box.y2 < bottom.y - height * 0.35) return false;
          return true;
        }).sort((a, b) => {
          const distance = entry => Math.min(Math.abs(entry.box.x1 - x), Math.abs(entry.box.x2 - x));
          return distance(a) - distance(b);
        });
        for (const entry of candidates) {
          const near = (await pointsFor(entry)).filter(point => Math.abs(point.x - x) <= tolerance);
          const box = bboxOfPoints(near);
          const minimumCoverage = entry === top.entry || entry === bottom.entry ? 0.45 : 0.65;
          if (box && box.y2 - box.y1 >= height * minimumCoverage &&
              box.y1 <= top.y + height * 0.35 && box.y2 >= bottom.y - height * 0.35) return entry;
        }
        return null;
      };
      const left = await side(x1);
      const right = await side(x2);
      if (!left || !right || (left === right && left !== top.entry && left !== bottom.entry)) continue;
      const sides = {top: top.entry.element, right: right.element, bottom: bottom.entry.element, left: left.element};
      const parts = [...new Set(Object.values(sides))];
      const box = {x1: Math.min(x1, left.box.x1), y1: top.y,
        x2: Math.max(x2, right.box.x2), y2: bottom.y};
      rectangles.push({element: top.entry.element, elements: parts, sides, box});
      parts.forEach(element => used.add(element));
      break;
    }
  }
  return rectangles;
}

export async function dateRectangles(elements, size, onUnavailable, pointsCache) {
  const cache = pointsCache || new Map();
  const candidates = [...new Set(elements.filter(element => {
    if (element?.title || element?.link || element?.type !== 0 || !element.stroke?.points) {
      return false;
    }
    const box = bounds(element);
    return box && box.x2 - box.x1 >= 1.15 * (box.y2 - box.y1) &&
      box.y2 - box.y1 >= 12 && box.y2 - box.y1 <= size.height / 5 && !cache.has(element);
  }))];
  for (let i = 0; i < candidates.length; i += 8) {
    const results = await Promise.allSettled(candidates.slice(i, i + 8)
      .map(element => readStrokePoints(element, size, onUnavailable, cache)));
    const failure = results.find(item => item.status === 'rejected');
    if (failure) {
      throw failure.reason;
    }
  }
  const rectangles = [];
  for (const element of elements) {
    let points;
    if (element?.title || element?.link) continue;
    if (element?.type === 700 && element.geometry?.type === 'GEO_polygon') {
      const vertices = element.geometry.points;
      points = Array.isArray(vertices) && vertices.length === 4 ? [...vertices, vertices[0]] : vertices;
    } else if (element?.type === 0 && element.stroke?.points) {
      const box = bounds(element);
      if (!box || box.x2 - box.x1 < 1.15 * (box.y2 - box.y1) ||
          box.y2 - box.y1 < 12 || box.y2 - box.y1 > size.height / 5) continue;
      points = await readStrokePoints(element, size, onUnavailable, cache);
    }
    if (!Array.isArray(points) || points.length < 4) continue;
    const box = bboxOfPoints(points);
    if (!box || box.x2 - box.x1 < 1.15 * (box.y2 - box.y1) ||
        box.y2 - box.y1 < 12 || box.y2 - box.y1 > size.height / 5) continue;
    const normalizedPoints = points.map(point => ({
      x: 40 * (point.x - box.x1) / (box.x2 - box.x1),
      y: 40 * (point.y - box.y1) / (box.y2 - box.y1),
    }));
    const first = normalizedPoints[0];
    const last = normalizedPoints[normalizedPoints.length - 1];
    const edges = normalizedPoints.filter(p => Math.min(p.x, 40 - p.x, p.y, 40 - p.y) <= 8).length;
    const corners = [[0, 0], [40, 0], [40, 40], [0, 40]];
    const edgeLengths = [0, 0, 0, 0];
    for (let i = 1; i < normalizedPoints.length; i++) {
      const a = normalizedPoints[i - 1];
      const b = normalizedPoints[i];
      if (a.y <= 8 && b.y <= 8) edgeLengths[0] += Math.abs(b.x - a.x);
      if (a.x >= 32 && b.x >= 32) edgeLengths[1] += Math.abs(b.y - a.y);
      if (a.y >= 32 && b.y >= 32) edgeLengths[2] += Math.abs(b.x - a.x);
      if (a.x <= 8 && b.x <= 8) edgeLengths[3] += Math.abs(b.y - a.y);
    }
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 20 &&
        edges / normalizedPoints.length >= 0.75 && edgeLengths.every(length => length >= 24) &&
        corners.every(([x, y]) => normalizedPoints.some(p => Math.hypot(p.x - x, p.y - y) <= 7.5))) {
      rectangles.push({element, box});
    }
  }
  const excluded = new Set(rectangles.map(rectangle => rectangle.element));
  return rectangles.concat(await joinedDateRectangles(elements, size, excluded, onUnavailable, cache));
}

function joinedRectangleChanges(rectangle) {
  const {box, sides, elements} = rectangle;
  const corners = [
    {x: box.x1, y: box.y1}, {x: box.x2, y: box.y1},
    {x: box.x2, y: box.y2}, {x: box.x1, y: box.y2},
  ];
  const orderedSides = [sides.top, sides.right, sides.bottom, sides.left];
  const changes = [];
  for (const element of elements) {
    const selected = orderedSides.map(side => side === element);
    const count = selected.filter(Boolean).length;
    const start = count === 4 ? 0 : selected.findIndex((value, i) => value && !selected[(i + 3) % 4]);
    if (start < 0) throw new Error('Cannot safely straighten disconnected border segments');
    const path = [corners[start]];
    for (let i = 0; i < count; i++) {
      const edge = (start + i) % 4;
      if (!selected[edge]) throw new Error('Cannot safely straighten disconnected border segments');
      path.push(corners[(edge + 1) % 4]);
    }
    const points = count === 1 || count === 4 ? path : [...path, ...path.slice(0, -1).reverse()];
    const geometry = {type: count === 1 ? 'straightLine' : 'GEO_polygon',
      penColor: 0, penType: 10, penWidth: 100, points};
    const existing = element.type === 700 && element.geometry;
    if (!existing || existing.type !== geometry.type || existing.penColor !== geometry.penColor ||
        existing.penType !== geometry.penType || existing.penWidth !== geometry.penWidth ||
        existing.points?.length !== points.length ||
        existing.points.some((point, i) => Math.hypot(point.x - points[i].x, point.y - points[i].y) > 1.1)) {
      changes.push({element, geometry});
    }
  }
  return changes;
}

export async function straightenDateRectangles(rectangles, page, commApi, checkCurrent) {
  const changes = rectangles.flatMap(rectangle => rectangle.sides ? joinedRectangleChanges(rectangle) :
    needsRectangleStraightening(rectangle) ? [{element: rectangle.element, box: rectangle.box}] : []);
  if (!changes.length) return false;
  await replaceGeometries(changes.map(change => change.geometry ? change : ({
    ...change,
    geometry: {
        type: 'GEO_polygon', penColor: 0, penType: 10, penWidth: 100,
        points: [
          {x: change.box.x1, y: change.box.y1}, {x: change.box.x2, y: change.box.y1},
          {x: change.box.x2, y: change.box.y2}, {x: change.box.x1, y: change.box.y2},
          {x: change.box.x1, y: change.box.y1},
        ],
    },
  })), page, commApi, checkCurrent);
  return true;
}

function needsRectangleStraightening({element, box}) {
  if (element.type === 0) return true;
  if (element.type !== 700 || element.geometry?.type !== 'GEO_polygon') return false;
  const points = element.geometry.points;
  if (!Array.isArray(points) || (points.length !== 4 && points.length !== 5)) return true;
  if (points.length === 5 && Math.hypot(points[0].x - points[4].x, points[0].y - points[4].y) > 1.1) return true;
  const corners = [
    {x: box.x1, y: box.y1}, {x: box.x2, y: box.y1},
    {x: box.x2, y: box.y2}, {x: box.x1, y: box.y2},
  ];
  return !corners.every(corner => points.slice(0, 4).some(point =>
    Math.hypot(point.x - corner.x, point.y - corner.y) <= 1.1));
}
