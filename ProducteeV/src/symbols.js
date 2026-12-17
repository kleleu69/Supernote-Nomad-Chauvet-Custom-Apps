import {bboxFromRecognize, bboxOfPoints, checkMarkInBox, emrToPixel, isBoxSized, isSquareGeometry, isSquarePath} from './geometry';

export const TASK_SQUARE_SIZE = 48;

export function symbolBounds(element) {
  if (element.type === 0) return bboxFromRecognize(element.recognizeResult);
  if (element.type === 700) return bboxOfPoints(element.geometry?.points);
  if (element.type === 500) {
    const rect = element.textBox?.textRect;
    if (rect) return {x1: rect.left, y1: rect.top, x2: rect.right, y2: rect.bottom};
  }
  return null;
}

function intersects(a, b) {
  const dx = a[1].x - a[0].x;
  const dy = a[1].y - a[0].y;
  const ex = b[1].x - b[0].x;
  const ey = b[1].y - b[0].y;
  const determinant = dx * ey - dy * ex;
  if (Math.abs(determinant) < 1) return false;
  const x = b[0].x - a[0].x;
  const y = b[0].y - a[0].y;
  const t = (x * ey - y * ex) / determinant;
  const u = (x * dy - y * dx) / determinant;
  return t > 0.08 && t < 0.92 && u > 0.08 && u < 0.92;
}

function straight(points) {
  if (!points || points.length < 2) return null;
  const a = points[0];
  const b = points[points.length - 1];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 18 || length > 190) return null;
  return points.every(p => Math.abs((b.x - a.x) * (p.y - a.y) -
    (b.y - a.y) * (p.x - a.x)) <= Math.max(4, length * 0.14) * length) ? [a, b] : null;
}

function geometry(type, points) {
  return {type, penColor: 0, penType: 10, penWidth: 200,
    points: points.map(point => ({x: Math.round(point.x), y: Math.round(point.y)}))};
}

function different(element, target, tolerance = 0.25) {
  const existing = element.type === 700 ? element.geometry : null;
  return !existing || existing.type !== target.type || existing.penColor !== target.penColor ||
    existing.penWidth !== target.penWidth || existing.penType !== target.penType ||
    existing.points.length !== target.points.length ||
    existing.points.some((point, i) => Math.hypot(point.x - target.points[i].x, point.y - target.points[i].y) > tolerance);
}

export function hashGeometry(box) {
  const at = (x, y) => ({x: box.x1 + x * (box.x2 - box.x1), y: box.y1 + y * (box.y2 - box.y1)});
  return [
    geometry('straightLine', [at(0.4, 0), at(0.2, 1)]),
    geometry('straightLine', [at(0.8, 0), at(0.6, 1)]),
    geometry('straightLine', [at(0, 0.35), at(1, 0.35)]),
    geometry('straightLine', [at(0, 0.65), at(1, 0.65)]),
  ];
}

export function taskSquareGeometry(box, size) {
  const side = TASK_SQUARE_SIZE;
  const x = Math.round(Math.max(0, Math.min(size.width - side, (box.x1 + box.x2 - side) / 2)));
  const y = Math.round(Math.max(0, Math.min(size.height - side, (box.y1 + box.y2 - side) / 2)));
  const square = {x1: x, y1: y, x2: x + side, y2: y + side};
  const outline = geometry('GEO_polygon', [
    {x, y}, {x: x + side, y}, {x: x + side, y: y + side}, {x, y: y + side}, {x, y},
  ]);
  const a = {x: x + side * 0.2, y: y + side * 0.52};
  const b = {x: x + side * 0.43, y: y + side * 0.75};
  const c = {x: x + side * 0.82, y: y + side * 0.25};
  // Retracing prevents a polygon renderer from closing the tick into a triangle.
  return {box: square, outline, tick: geometry('GEO_polygon', [a, b, c, b, a])};
}

function tickPoints(element, points) {
  if (element.type === 0) return points;
  if (element.geometry?.type === 'GEO_polygon' && points?.length === 5 &&
      Math.hypot(points[0].x - points[4].x, points[0].y - points[4].y) < 0.25 &&
      Math.hypot(points[1].x - points[3].x, points[1].y - points[3].y) < 0.25) return points.slice(0, 3);
  return [];
}

export async function pageSymbols(elements, size, protectedNums = new Set()) {
  const writing = elements.filter(element => element && [0, 500].includes(element.type))
    .map(element => ({element, box: symbolBounds(element)})).filter(entry => entry.box);
  const entries = elements.filter(element => element && !element.title && !element.link &&
    !protectedNums.has(element.numInPage) && [0, 700].includes(element.type))
    .map(element => ({element, box: symbolBounds(element)}))
    .filter(({box}) => box && Object.values(box).every(Number.isFinite));
  const cache = new Map();
  const points = async entry => {
    if (!cache.has(entry.element)) {
      const element = entry.element;
      if (element.type === 700) cache.set(element, element.geometry.points);
      else {
        const count = await element.stroke.points.size();
        const raw = await element.stroke.points.getRange(0, count);
        if (!Array.isArray(raw) || raw.length !== count) throw new Error('Could not read note symbol points');
        cache.set(element, raw.map(point => emrToPixel(point, element.maxX, element.maxY, size.width, size.height)));
      }
    }
    return cache.get(entry.element);
  };
  const horizontals = entries.filter(({element, box}) =>
    (element.type === 0 || element.geometry.type === 'straightLine') &&
    box.x2 - box.x1 >= 18 && box.x2 - box.x1 <= 190 &&
    box.x2 - box.x1 >= 1.8 * (box.y2 - box.y1));
  const verticals = entries.filter(({element, box}) =>
    (element.type === 0 || element.geometry.type === 'straightLine') &&
    box.y2 - box.y1 >= 18 && box.y2 - box.y1 <= 190 &&
    box.y2 - box.y1 >= 1.8 * (box.x2 - box.x1));
  const hashes = [];
  const used = new Set();
  for (let i = 0; i < horizontals.length; i++) {
    const top = horizontals[i];
    if (used.has(top.element)) continue;
    for (let j = i + 1; j < horizontals.length; j++) {
      const bottom = horizontals[j];
      if (used.has(bottom.element) || top.element.layerNum !== bottom.element.layerNum) continue;
      const gap = Math.abs((top.box.y1 + top.box.y2 - bottom.box.y1 - bottom.box.y2) / 2);
      if (gap < 8 || gap > 100) continue;
      const candidates = verticals.filter(v => !used.has(v.element) &&
        v.element.layerNum === top.element.layerNum &&
        [top, bottom].every(h => v.box.x2 > h.box.x1 && v.box.x1 < h.box.x2 &&
          v.box.y1 < h.box.y2 && v.box.y2 > h.box.y1));
      for (let a = 0; a < candidates.length; a++) {
        for (let b = a + 1; b < candidates.length; b++) {
          const group = [candidates[a], candidates[b], top, bottom];
          const lines = await Promise.all(group.map(async entry => straight(await points(entry))));
          if (lines.some(line => !line) || !lines.slice(0, 2).every(v =>
            lines.slice(2).every(h => intersects(v, h)))) continue;
          group.splice(0, 2, ...group.slice(0, 2).sort((l, r) => l.box.x1 - r.box.x1));
          group.splice(2, 2, ...group.slice(2).sort((l, r) => l.box.y1 - r.box.y1));
          const box = bboxOfPoints(group.flatMap(entry =>
            [{x: entry.box.x1, y: entry.box.y1}, {x: entry.box.x2, y: entry.box.y2}]));
          const target = hashGeometry(box);
          hashes.push({box, elements: group.map(entry => entry.element),
            // The native serializer quantizes some line endpoints by one page pixel.
            changes: group.flatMap((entry, k) => different(entry.element, target[k], 1.1)
              ? [{element: entry.element, geometry: target[k]}] : [])});
          group.forEach(entry => used.add(entry.element));
          break;
        }
        if (used.has(top.element)) break;
      }
      if (used.has(top.element)) break;
    }
  }
  const squares = [];
  for (const entry of entries) {
    if (used.has(entry.element) || !isBoxSized(entry.box)) continue;
    if (entry.element.type === 700 ? !isSquareGeometry(entry.element.geometry) : !isSquarePath(await points(entry), 0.28)) continue;
    const cy = (entry.box.y1 + entry.box.y2) / 2;
    const inline = writing.filter(other => other.element !== entry.element && !used.has(other.element) &&
      other.element.layerNum === entry.element.layerNum && other.box.y1 <= cy && other.box.y2 >= cy);
    const left = inline.filter(other => other.box.x2 < entry.box.x1);
    // A separated, end-of-line outline is a checkbox; a square-looking letter is not.
    if (!left.length || entry.box.x1 - Math.max(...left.map(other => other.box.x2)) < 24 ||
        inline.some(other => other.box.x1 >= entry.box.x2 && other.box.x1 - entry.box.x2 < 100)) continue;
    const target = taskSquareGeometry(entry.box, size);
    const checks = [];
    for (const other of entries) {
      if (other === entry || used.has(other.element) || other.element.layerNum !== entry.element.layerNum) continue;
      const box = other.box;
      if (box.x2 < entry.box.x1 - 5 || box.x1 > entry.box.x2 + 5 ||
          box.y2 < entry.box.y1 - 5 || box.y1 > entry.box.y2 + 5 ||
          Math.max(box.x2 - box.x1, box.y2 - box.y1) > 2.4 * Math.max(entry.box.x2 - entry.box.x1, entry.box.y2 - entry.box.y1)) continue;
      if (checkMarkInBox(tickPoints(other.element, await points(other)), entry.box)) checks.push(other.element);
    }
    squares.push({element: entry.element, originalBox: entry.box, box: target.box, checked: checks.length > 0,
      changes: [
        ...(different(entry.element, target.outline) ? [{element: entry.element, geometry: target.outline}] : []),
        ...checks.flatMap(element => different(element, target.tick) ? [{element, geometry: target.tick}] : []),
      ]});
  }
  return {hashes, squares};
}
