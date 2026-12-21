/**
 * Pure logic for BoxTodo: no React Native or SDK imports, so Jest covers it directly.
 * All coordinates are page pixels (Nomad page = 1404 x 1872, ~118 px per cm).
 */

export const PX_PER_CM = 118;
// A tick-box is at most ~1 x 1 cm. Allow a little slack for hand drawing.
export const BOX_MIN = 18;
export const BOX_MAX = Math.round(PX_PER_CM * 1.15);
const MAX_ASPECT = 1.6;

export const LINK_HOST = 'boxtodo.local';
export const DAY_MS = 24 * 60 * 60 * 1000;
export const DUE_DAYS = 7;

/** Bounding box of a raw pen-up element's recognizeResult, or null. */
export function bboxFromRecognize(rr) {
  if (!rr) return null;
  const x1 = Math.min(rr.up_left_point_x, rr.down_right_point_x);
  const x2 = Math.max(rr.up_left_point_x, rr.down_right_point_x);
  const y1 = Math.min(rr.up_left_point_y, rr.down_right_point_y);
  const y2 = Math.max(rr.up_left_point_y, rr.down_right_point_y);
  if (![x1, x2, y1, y2].every(Number.isFinite)) return null;
  return {x1, y1, x2, y2};
}

export function bboxOfPoints(pts) {
  if (!pts || !pts.length) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const p of pts) {
    if (!p) continue;
    x1 = Math.min(x1, p.x);
    y1 = Math.min(y1, p.y);
    x2 = Math.max(x2, p.x);
    y2 = Math.max(y2, p.y);
  }
  return Number.isFinite(x1) ? {x1, y1, x2, y2} : null;
}

/** Cheap pre-filter on the bbox alone: small and roughly square. */
export function isBoxSized(b) {
  if (!b) return false;
  const w = b.x2 - b.x1;
  const h = b.y2 - b.y1;
  if (w < BOX_MIN || h < BOX_MIN || w > BOX_MAX || h > BOX_MAX) return false;
  return Math.max(w, h) / Math.min(w, h) <= MAX_ASPECT;
}

/** EMR stroke point → page pixel (EMR is rotated 90° with the horizontal axis flipped). */
export function emrToPixel(p, maxX, maxY, W, H) {
  return {x: W - (p.y / maxY) * W, y: (p.x / maxX) * H};
}

export async function readStrokePoints(element, size, onUnavailable = message => { throw new Error(message); }, cache) {
  if (cache?.has(element)) return cache.get(element);
  const accessor = element.stroke.points;
  const count = await accessor.size();
  if (!Number.isSafeInteger(count) || count < 0) {
    onUnavailable(`stroke ${element.numInPage}: sample points unavailable (count ${count})`);
    cache?.set(element, []);
    return [];
  }
  if (count === 0) {
    cache?.set(element, []);
    return [];
  }
  const raw = await accessor.getRange(0, count);
  if (!Array.isArray(raw) || raw.length !== count ||
      !raw.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))) {
    onUnavailable(`stroke ${element.numInPage}: incomplete sample points (expected ${count}, received ${Array.isArray(raw) ? raw.length : typeof raw})`);
    cache?.set(element, []);
    return [];
  }
  const points = raw.map(point => emrToPixel(point, element.maxX, element.maxY, size.width, size.height));
  cache?.set(element, points);
  return points;
}

/**
 * Is this hand-drawn point path a square outline? A square keeps almost every point
 * on its bbox edges and visits all four corners; round letters (o, a, 0, D) leave
 * the corners empty and wander off the edges.
 */
export function isSquarePath(pts, cornerFraction = 0.17) {
  const b = bboxOfPoints(pts);
  if (!isBoxSized(b) || pts.length < 4) return false;
  const side = Math.max(b.x2 - b.x1, b.y2 - b.y1);
  const edgeTol = 0.13 * side;
  const cornerTol = cornerFraction * side;
  let onEdge = 0;
  for (const p of pts) {
    const d = Math.min(p.x - b.x1, b.x2 - p.x, p.y - b.y1, b.y2 - p.y);
    if (d <= edgeTol) onEdge++;
  }
  if (onEdge / pts.length < 0.8) return false;
  const corners = [
    [b.x1, b.y1],
    [b.x2, b.y1],
    [b.x2, b.y2],
    [b.x1, b.y2],
  ];
  for (const [cx, cy] of corners) {
    let best = Infinity;
    for (const p of pts) best = Math.min(best, Math.hypot(p.x - cx, p.y - cy));
    if (best > cornerTol) return false;
  }
  // The pen must come back near where it started (closed outline).
  const a = pts[0];
  const z = pts[pts.length - 1];
  return Math.hypot(a.x - z.x, a.y - z.y) <= 0.35 * side;
}

/** A shape-snapped geometry (polygon / rectangle) that is a small square. */
export function isSquareGeometry(geo) {
  if (!geo || !Array.isArray(geo.points)) return false;
  if (/line|circle|ellipse/i.test(String(geo.type || ''))) return false;
  let pts = geo.points.filter(Boolean);
  if (pts.length >= 2) {
    const a = pts[0];
    const z = pts[pts.length - 1];
    if (a.x === z.x && a.y === z.y) pts = pts.slice(0, -1);
  }
  if (pts.length !== 4) return false;
  const b = bboxOfPoints(pts);
  if (!isBoxSized(b)) return false;
  const side = Math.max(b.x2 - b.x1, b.y2 - b.y1);
  // Axis-aligned-ish: every vertex sits near a bbox corner.
  return pts.every(p => {
    const dx = Math.min(Math.abs(p.x - b.x1), Math.abs(p.x - b.x2));
    const dy = Math.min(Math.abs(p.y - b.y1), Math.abs(p.y - b.y2));
    return Math.hypot(dx, dy) <= 0.2 * side;
  });
}

/**
 * Lasso rect for the handwriting line to the LEFT of a box. lassoElements only takes
 * strokes fully inside the rect, so the band is padded vertically; the right edge
 * stops short of the box so it is excluded from text recognition.
 */
export function textBandRect(box) {
  const half = Math.max(box.y2 - box.y1, 50) * 0.5 + 45;
  const cy = (box.y1 + box.y2) / 2;
  return {
    left: 0,
    top: Math.max(0, Math.round(cy - half)),
    right: Math.max(1, Math.round(box.x1 - 3)),
    bottom: Math.round(cy + half),
  };
}

/** Is a fresh stroke (bbox) a tick/cross inside a tracked box? */
export function isTickInBox(stroke, box) {
  if (!stroke || !box) return false;
  const cx = (stroke.x1 + stroke.x2) / 2;
  const cy = (stroke.y1 + stroke.y2) / 2;
  if (cx < box.x1 || cx > box.x2 || cy < box.y1 || cy > box.y2) return false;
  const side = Math.max(box.x2 - box.x1, box.y2 - box.y1);
  const size = Math.max(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1);
  // Ticks may overshoot the box a little; a long stroke merely passing through is not a tick.
  return size <= side * 2 && size >= side * 0.25;
}

/** A check mark descends to an interior point and then rises towards the right. */
export function isCheckMark(points) {
  if (!points || points.length < 3) return false;
  const b = bboxOfPoints(points);
  if (!b) return false;
  const width = b.x2 - b.x1;
  const height = b.y2 - b.y1;
  if (width <= 0 || height <= 0) return false;
  let bottom = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].y > points[bottom].y) bottom = i;
  }
  const first = points[0];
  const last = points[points.length - 1];
  return bottom > 0 && bottom < points.length - 1 &&
    last.x > first.x &&
    points[bottom].x > first.x &&
    points[bottom].x < last.x &&
    points[bottom].y - first.y >= height * 0.2 &&
    points[bottom].y - last.y >= height * 0.2;
}

export function checkMarkInBox(points, box) {
  if (!box || !isCheckMark(points)) return false;
  const stroke = bboxOfPoints(points);
  const side = Math.max(box.x2 - box.x1, box.y2 - box.y1);
  if (Math.max(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) > side * 2.4) return false;
  const bottom = points.reduce((a, b) => a.y > b.y ? a : b);
  const pad = side * 0.1;
  return bottom.x >= box.x1 - pad && bottom.x <= box.x2 + pad &&
    bottom.y >= box.y1 - pad && bottom.y <= box.y2 + pad;
}

export async function replaceGeometries(changes, page, commApi, checkCurrent) {
  const layers = new Map();
  for (const change of changes) {
    const source = change.element;
    if (![0, 700].includes(source.type) || source.title || source.link ||
        !Number.isInteger(source.numInPage) || source.numInPage < 1 ||
        !Number.isInteger(source.layerNum) || source.layerNum < 0) {
      throw new Error('Cannot safely identify the note symbol to straighten');
    }
    if (!layers.has(source.layerNum)) layers.set(source.layerNum, []);
    if (layers.get(source.layerNum).some(item => item.element.numInPage === source.numInPage)) {
      throw new Error('Overlapping note symbols cannot be safely straightened');
    }
    layers.get(source.layerNum).push(change);
  }
  for (const [layer, group] of layers) {
    await checkCurrent();
    const created = [];
    try {
      for (const {element, geometry} of group) {
        const response = await commApi.createElement(700);
        if (!response?.success || !response.result?.uuid) {
          throw new Error(response?.error?.message || 'Could not create a note geometry');
        }
        const shape = response.result;
        created.push(shape);
        shape.pageNum = page;
        shape.layerNum = layer;
        shape.numInPage = element.numInPage;
        shape.geometry = geometry;
      }
      await checkCurrent();
      const response = await commApi.modifyPageElements(created, page, layer);
      if (!response?.success || !(response.result === true ||
          (Array.isArray(response.result) && created.every(shape => response.result.includes(shape.numInPage))))) {
        throw new Error(response?.error?.message || 'Supernote did not confirm the note symbols were straightened');
      }
    } finally {
      for (const shape of created) commApi.recycleElement(shape.uuid);
    }
  }
}

export function taskUrl(taskId) {
  return `intent://${LINK_HOST}/t/${taskId}`;
}

/** The To-Do app's LinkInfo JSON (the provider stores it Base64-encoded). */
export function linkInfo({path, fileId, page1, pageId, title}) {
  return JSON.stringify({
    appName: 'note',
    filePath: path,
    fileId: fileId || '',
    page: page1,
    pageId: pageId || '',
    taskTitle: title,
  });
}

export function cleanTitle(text, fallback) {
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  return (t || fallback).slice(0, 199);
}

export function noteName(path) {
  const base = String(path || '').split('/').pop() || '';
  return base.replace(/\.note$/i, '');
}

export function dueFrom(now) {
  return now + DUE_DAYS * DAY_MS;
}

/** Local calendar day key, e.g. "2026-11-02". */
export function dayKey(ms) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isMonday(ms) {
  return new Date(ms).getDay() === 1;
}

export function openTasks(state) {
  return (state.tasks || []).filter(t => t.status === 'open');
}

export function counts(state, now, path) {
  const open = openTasks(state);
  return {
    open: open.length,
    overdue: open.filter(t => t.due < now).length,
    inNote: path ? open.filter(t => t.path === path).length : 0,
  };
}

/** Which once-a-day reminders a note open should trigger. */
export function remindersFor(state, now) {
  const key = dayKey(now);
  const c = counts(state, now);
  const monday = isMonday(now) && c.open > 0 && state.lastMonday !== key;
  return {
    monday,
    overdue: !monday && c.overdue > 0 && state.lastOverdue !== key && state.lastMonday !== key,
    key,
  };
}

/** The open task whose box a stroke ticks, on the same note page. */
export function findTickedTask(state, path, page0, strokeBox, points) {
  return openTasks(state).find(t => t.path === path && t.page0 === page0 &&
    (points ? checkMarkInBox(points, t.box) : isTickInBox(strokeBox, t.box))) || null;
}

/** Apply current To-Do provider fields to tracked tasks. */
export function applyProviderRows(state, rows) {
  const byId = new Map((rows || []).map(r => [r.taskId, r]));
  let changed = false;
  for (const t of state.tasks || []) {
    const r = byId.get(t.taskId);
    const status = !r || r.deleted || r.status === 'completed' ? 'done' : 'open';
    if (t.status !== status) {
      t.status = status;
      if (status === 'done') t.doneAt = Date.now();
      else delete t.doneAt;
      changed = true;
    }
    if (r && typeof r.title === 'string' && r.title !== t.title) {
      t.title = r.title;
      changed = true;
    }
    if (r && r.dueTime && r.dueTime !== t.due) {
      t.due = r.dueTime;
      changed = true;
    }
  }
  return changed;
}
