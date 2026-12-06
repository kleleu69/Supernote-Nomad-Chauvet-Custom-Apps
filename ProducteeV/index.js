/**
 * ProducteeV: draw a small empty square (≤ 1 x 1 cm) to the right of a handwritten line
 * and that line becomes a native To-Do (due in 7 days), linked back to the note.
 * Tick the box and the To-Do is completed. Reminders: open-task counts on note open,
 * a "chasing" summary every Monday, overdue alerts on other days.
 * @format
 */

import {AppRegistry, DeviceEventEmitter, Image, NativeModules, ToastAndroid, TurboModuleRegistry} from 'react-native';
import App from './App';
import {name as appName} from './app.json';
import {
  PluginManager,
  PluginCommAPI,
  PluginFileAPI,
  PluginNoteAPI,
  NativeUIUtils,
  ElementDataAccessor,
  ElementPointDataType,
} from 'sn-plugin-lib';
import {loadState, updateState} from './src/store';
import {completeTrackedTask} from './src/tasks';
import {PenTiming, SNAP_HOLD_MS} from './src/penTiming';
import {GESTURE_TIMING_ENABLED} from './src/features';
import {createIdleScheduler, scanCurrentNote} from './src/digests';
import {saveDigest} from './src/digestStore';
import {
  BOX_MAX,
  applyProviderRows,
  bboxFromRecognize,
  bboxOfPoints,
  cleanTitle,
  counts,
  dueFrom,
  emrToPixel,
  findTickedTask,
  isBoxSized,
  isCheckMark,
  isSquarePath,
  isTickInBox,
  linkInfo,
  noteName,
  openTasks,
  remindersFor,
  textBandRect,
} from './src/geometry';

const {BoxTodoNative} = NativeModules;
const NativePluginAPI = TurboModuleRegistry.get('NativePluginAPI');

function blog(msg) {
  const t = new Date();
  const p = n => String(n).padStart(2, '0');
  BoxTodoNative?.appendLog?.(
    `${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())} ${msg}`,
  ).catch(() => {});
}

function unwrapR(r) {
  return r && r.success ? r.result : undefined;
}

function toast(msg) {
  ToastAndroid.show(msg, ToastAndroid.LONG);
}

function fmtDate(ms) {
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

AppRegistry.registerComponent(appName, () => App);
PluginManager.init();

// ---- Permissions -----------------------------------------------------------------
// The host enforces FILE:READ/WRITE on raw java.io too (state file, log, .note ids).
let permsGranted = false;
async function ensurePerms() {
  if (permsGranted) return true;
  const one = async (perm, desc) => {
    if ((await PluginManager.hasPermission(perm)) === 1) return true;
    const r = await PluginManager.requestPermission(perm, desc);
    return r === 1 || r === 2;
  };
  try {
    const read = await one('plugin.permission.FILE:READ', 'ProducteeV reads your notes to link each To-Do to its page.');
    const write = await one('plugin.permission.FILE:WRITE', 'ProducteeV saves its task list in the MyStyle folder.');
    permsGranted = read && write;
  } catch (e) {
    blog(`[permissions] ${e && e.message}`);
    toast('ProducteeV could not check file permissions.');
  }
  return permsGranted;
}

// ---- Page size (EMR → pixel conversion) ----------------------------------------------
let pageSize = null;
async function getPageSize() {
  if (pageSize && pageSize.width) return pageSize;
  try {
    const ps = unwrapR(await PluginCommAPI.getPageDisplaySize());
    if (ps && ps.width) pageSize = ps;
  } catch {}
  return pageSize || {width: 1404, height: 1872};
}

/** Pixel points of a pen-up stroke, read through the SDK's lazy accessor. */
async function strokePixels(el) {
  const acc = new ElementDataAccessor(el.uuid, ElementPointDataType.STROKE_SAMPLE_POINT, 'point');
  const n = await acc.size();
  if (!n || n < 4) return [];
  const step = Math.max(1, Math.floor(n / 160));
  const raw = (await acc.getRange(0, n)) || [];
  const {width: W, height: H} = await getPageSize();
  const pts = [];
  for (let i = 0; i < raw.length; i += step) {
    if (raw[i]) pts.push(emrToPixel(raw[i], el.maxX, el.maxY, W, H));
  }
  if (raw[raw.length - 1]) pts.push(emrToPixel(raw[raw.length - 1], el.maxX, el.maxY, W, H));
  return pts;
}

function recycleRaw(els) {
  for (const e of els || []) {
    try {
      if (e && e.uuid) NativePluginAPI?.recycleElement?.(e.uuid);
    } catch {}
  }
}

// ---- Sync with the To-Do app ------------------------------------------------------------
async function syncWithTodoApp() {
  return updateState(async s => {
    const ids = s.tasks.map(t => t.taskId).filter(Boolean);
    if (!ids.length) return false;
    const rows = await BoxTodoNative.getTasks(ids);
    return applyProviderRows(s, rows);
  });
}

// One idle timer after pen activity; no periodic background polling.
let digestBusy = false;
let digestRescanPending = false;
const digestUpdatedAt = new Map();
let noteActivityVersion = 0;
const scheduleNoteDigest = createIdleScheduler(() => {
  PluginCommAPI.getCurrentFilePath()
    .then(response => {
      if (!response || !response.success) throw new Error('Current note lookup failed');
      return updateNoteDigests(response.result);
    })
    .catch(e => {
      blog(`[digest] ${e && e.message}`);
      toast('ProducteeV could not identify the current note.');
    });
}, 15000);

async function updateNoteDigests(path, force = false) {
  if (!path || !/\.note$/i.test(path)) return;
  if (digestBusy) {
    if (force) toast('ProducteeV is already indexing a note.');
    else digestRescanPending = true;
    return;
  }
  const now = Date.now();
  if (!force && now - (digestUpdatedAt.get(path) || 0) < 5 * 60 * 1000) return;
  digestBusy = true;
  try {
    if (!(await ensurePerms())) throw new Error('File permission is required');
    const digest = await scanCurrentNote(
      path, PluginFileAPI, PluginCommAPI, PluginNoteAPI, BoxTodoNative, () => noteActivityVersion,
      (page, total) => DeviceEventEmitter.emit('producteev_index_progress', {path, page, total}),
    );
    await saveDigest(path, digest);
    digestUpdatedAt.set(path, Date.now());
    DeviceEventEmitter.emit('boxtodo_changed');
  } catch (e) {
    blog(`[digest] ${e && e.message}`);
    toast(`ProducteeV index failed: ${e && e.message ? e.message : 'unknown error'}`);
  } finally {
    digestBusy = false;
    DeviceEventEmitter.emit('producteev_index_progress', null);
    if (digestRescanPending) {
      digestRescanPending = false;
      scheduleNoteDigest();
    }
  }
}

// ---- Reminders ------------------------------------------------------------------------------
function summaryLines(s, now, max = 6) {
  const open = openTasks(s).sort((a, b) => a.due - b.due);
  const lines = open.slice(0, max).map(t => `${t.due < now ? '⚠ ' : '• '}${t.title} (${noteName(t.path)}, ${fmtDate(t.due)})`);
  if (open.length > max) lines.push(`… +${open.length - max} more`);
  return lines.join('\n');
}

async function showDialog(text) {
  try {
    await NativeUIUtils.showRattaDialog(text, 'OK', 'Open To-Do', true).then(right => {
      if (right) BoxTodoNative.openTodo('').catch(() => {});
    });
  } catch (e) {
    blog(`[remind] dialog failed: ${e && e.message}`);
    toast(text.split('\n')[0]);
  }
}

let remindBusy = false;
async function remindOnNoteOpen(path) {
  if (remindBusy) return;
  remindBusy = true;
  try {
    await syncWithTodoApp();
    const now = Date.now();
    const s = await loadState();
    const c = counts(s, now, path);
    const r = remindersFor(s, now);
    blog(`[open] ${path} open=${c.open} overdue=${c.overdue} inNote=${c.inNote} monday=${r.monday} overdueAlert=${r.overdue}`);
    if (r.monday) {
      await updateState(st => {
        st.lastMonday = r.key;
        return true;
      });
      await showDialog(
        `ProducteeV – Monday chase\n${c.open} task(s) ongoing${c.overdue ? `, ${c.overdue} overdue` : ''}:\n\n${summaryLines(s, now)}`,
      );
    } else if (r.overdue) {
      await updateState(st => {
        st.lastOverdue = r.key;
        return true;
      });
      await showDialog(`ProducteeV – ${c.overdue} overdue task(s)\n\n${summaryLines(s, now)}`);
    } else if (c.open > 0) {
      toast(
        c.inNote
          ? `☐ ${c.inNote} open box task(s) in this note · ${c.open} ongoing in total`
          : `☐ ${c.open} box task(s) ongoing${c.overdue ? ` · ${c.overdue} overdue` : ''}`,
      );
    }
  } catch (e) {
    blog(`[open] err ${e && e.message}`);
  } finally {
    remindBusy = false;
  }
}

// ---- Box → To-Do -----------------------------------------------------------------------------
async function createFromBox(path, page0, box) {
  let lassoEls = [];
  let lassoed = false;
  try {
    const rect = textBandRect(box);
    if (rect.right - rect.left < 20) return false;
    lassoed = !!unwrapR(await PluginCommAPI.lassoElements(rect));
    if (!lassoed) {
      blog(`[box] no text left of box ${JSON.stringify(box)}`);
      return false;
    }
    lassoEls = unwrapR(await PluginCommAPI.getLassoElements()) || [];
    const textEls = lassoEls.filter(e => e && ![700, 800].includes(e.type));
    if (!textEls.length) {
      blog('[box] lasso had no handwriting');
      return false;
    }
    let text = '';
    try {
      text = unwrapR(await PluginCommAPI.recognizeElements(textEls, await getPageSize())) || '';
    } catch (e) {
      blog(`[box] ocr err ${e && e.message}`);
    }
    const page1 = page0 + 1;
    const ids = await BoxTodoNative.noteIds(path, page1).catch(() => ({fileId: '', pageId: ''}));
    const title = cleanTitle(text, `${noteName(path)} p.${page1}`);
    const now = Date.now();
    const due = dueFrom(now);
    const taskId = await BoxTodoNative.createTask(
      title,
      due,
      linkInfo({path, fileId: ids.fileId, page1, pageId: ids.pageId, title}),
      true,
    );
    // The host can attach a lasso link to the box instead of the selected text.
    // Keep the box writable; the panel provides the note-to-task navigation.
    blog(`[box] task ${taskId} "${title}" (open from ProducteeV)`);
    const s = await updateState(st => {
      st.tasks.push({
        taskId,
        title,
        path,
        page0,
        fileId: ids.fileId,
        pageId: ids.pageId,
        box,
        created: now,
        due,
        status: 'open',
        linked: false,
      });
      return true;
    });
    toast(`☐ To-Do added: “${title}” · due ${fmtDate(due)} · ${openTasks(s).length} ongoing`);
    DeviceEventEmitter.emit('boxtodo_changed');
    return true;
  } finally {
    if (lassoed) {
      try {
        await PluginCommAPI.setLassoBoxState(2);
      } catch {}
    }
    for (const e of lassoEls) {
      try {
        e && e.recycle && e.recycle();
      } catch {}
    }
  }
}

async function completeFromTick(task) {
  await completeTrackedTask(task.taskId, BoxTodoNative.completeTask, updateState);
  const s = await loadState();
  blog(`[tick] ${task.taskId} completed`);
  toast(`☑ Done: “${task.title}” · ${openTasks(s).length} still ongoing`);
  DeviceEventEmitter.emit('boxtodo_changed');
}

/** Classify one pen-up element → {bbox, tick, box} or null. Cheap checks first. */
async function classify(el, s) {
  let b = null;
  let box = false;
  let pts = null;
  if (el.type === 0) {
    b = bboxFromRecognize(el.recognizeResult);
    if (!b) {
      pts = await strokePixels(el);
      b = bboxOfPoints(pts);
    }
  } else {
    return null;
  }
  if (!b) return null;
  // A stroke landing inside an open tracked box (any note; the caller checks note + page).
  let tick = false;
  if (el.type === 0 && openTasks(s).some(t => isTickInBox(b, t.box))) {
    pts = pts || (await strokePixels(el));
    tick = isCheckMark(pts);
  }
  if (el.type === 0 && isBoxSized(b)) {
    pts = pts || (await strokePixels(el));
    if (isSquarePath(pts)) {
      box = true;
      b = bboxOfPoints(pts) || b;
    }
  }
  return tick || box ? {bbox: b, tick, box} : null;
}

let busy = false;
let lastDailyCheck = '';
let lastContextCheck = 0;
let lastNotePath = '';
const penTiming = new PenTiming();
async function handlePenUp(els, timingTicket) {
  if (busy || !Array.isArray(els) || !els.length) {
    recycleRaw(els);
    return;
  }
  busy = true;
  try {
    const s = await loadState();
    let hit = null;
    for (const el of els) {
      if (!el) continue;
      const bb = el.type === 0 ? bboxFromRecognize(el.recognizeResult) : null;
      // Skip ordinary handwriting fast: anything bigger than a box can be neither box nor tick.
      if (bb && Math.max(bb.x2 - bb.x1, bb.y2 - bb.y1) > BOX_MAX * 2.4) continue;
      hit = await classify(el, s);
      if (hit) break;
    }
    // Check note context only while writing, at most once per 30 seconds.
    const today = new Date().toDateString();
    const dailyDue = lastDailyCheck !== today;
    const contextDue = Date.now() - lastContextCheck >= 30000;
    if (!hit && !dailyDue && !contextDue) return;

    const path = unwrapR(await PluginCommAPI.getCurrentFilePath());
    if (!path || !/\.note$/i.test(path)) return;
    lastContextCheck = Date.now();
    if (dailyDue || path !== lastNotePath) {
      lastDailyCheck = today;
      lastNotePath = path;
      remindOnNoteOpen(path);
    }
    if (!hit) return;
    const page0 = unwrapR(await PluginCommAPI.getCurrentPageNum());
    if (typeof page0 !== 'number') return;
    if (!(await ensurePerms())) {
      toast('ProducteeV needs file permission');
      return;
    }

    if (hit.tick) {
      const t = findTickedTask(s, path, page0, hit.bbox);
      if (t) {
        await completeFromTick(t);
        return;
      }
    }
    if (!hit.box) return;
    if (GESTURE_TIMING_ENABLED) {
      let holdMs = penTiming.duration(timingTicket, Date.now());
      if (holdMs === null) {
        await new Promise(resolve => setTimeout(resolve, 100));
        holdMs = penTiming.duration(timingTicket, Date.now());
      }
      if (holdMs === null) {
        blog('[box] pen timing unavailable; task not created');
        toast('ProducteeV could not check pen timing; task not created.');
        return;
      }
      if (holdMs >= SNAP_HOLD_MS) {
        blog(`[box] held ${holdMs} ms; left for Snap`);
        return;
      }
    }
    blog(`[box] candidate p${page0} ${JSON.stringify(hit.bbox)}`);
    await createFromBox(path, page0, hit.bbox);
  } catch (e) {
    blog(`[pen] err ${e && e.message}`);
    toast(`ProducteeV: ${e && e.message ? e.message : 'could not process pen stroke'}`);
  } finally {
    recycleRaw(els);
    busy = false;
  }
}

if (GESTURE_TIMING_ENABLED) {
  PluginManager.registerMotionListener(1, {
    onMsg(event) {
      penTiming.record(event, Date.now());
    },
  });
}

PluginManager.registerEventListener('event_pen_up', 1, {
  onMsg(els) {
    noteActivityVersion++;
    scheduleNoteDigest();
    handlePenUp(els, penTiming.ticket());
  },
});

// ---- To-Do provider changes ------------------------------------------------------------------
DeviceEventEmitter.addListener('boxtodo_tasks_changed', () => {
  syncWithTodoApp()
    .then(() => DeviceEventEmitter.emit('boxtodo_changed'))
    .catch(e => {
      blog(`[sync] ${e && e.message}`);
      toast('ProducteeV could not sync with To-Do.');
    });
});

DeviceEventEmitter.addListener('producteev_refresh_digest', path => {
  updateNoteDigests(path, true);
});

(async () => {
  blog('[boot] ProducteeV loaded');
  try {
    await BoxTodoNative.startTaskObserver();
  } catch (e) {
    blog(`[boot] observer err ${e && e.message}`);
    toast('ProducteeV could not observe To-Do changes; refresh using the toolbar.');
  }
  await ensurePerms();
})();

// ---- Toolbar button: task panel ------------------------------------------------------------------
PluginManager.registerButton(1, ['NOTE'], {
  id: 101,
  name: 'ProducteeV',
  icon: Image.resolveAssetSource(require('./assets/icon.png')).uri,
  showType: 1,
});
PluginManager.registerButtonListener({
  onButtonPress() {
    PluginCommAPI.getCurrentFilePath()
      .then(response => updateNoteDigests(unwrapR(response)))
      .catch(e => {
        blog(`[digest] ${e && e.message}`);
        toast('ProducteeV could not identify the current note.');
      });
    syncWithTodoApp()
      .catch(e => {
        blog(`[sync] ${e && e.message}`);
        toast('ProducteeV could not sync with To-Do.');
      })
      .then(() => DeviceEventEmitter.emit('boxtodo_changed'));
  },
});
