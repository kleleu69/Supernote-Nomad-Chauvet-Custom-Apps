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
import {createIdleScheduler, NoteRevisionChangedError, refreshSavedSummary, scanCurrentNote, summaryExclusions} from './src/digests';
import {loadNoteData, saveDigest, saveScanCheckpoint, saveNoteSummary} from './src/digestStore';
import {loadSummaryIntoDigest, loadDateFormat} from './src/preferences';
import {syncNativeDigest} from './src/nativeDigests';
import {assertActiveNote, assertNoteScope, getActiveNote, NoteContextChangedError} from './src/noteContext';
import {
  BOX_MAX,
  applyProviderRows,
  bboxFromRecognize,
  bboxOfPoints,
  checkMarkInBox,
  cleanTitle,
  counts,
  dueFrom,
  emrToPixel,
  findTickedTask,
  isBoxSized,
  isSquarePath,
  linkInfo,
  noteName,
  openTasks,
  remindersFor,
  textBandRect,
} from './src/geometry';

const {BoxTodoNative, FloatingLauncher} = NativeModules;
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

function reportFloatingError(error) {
  blog(`[floating] ${error && error.message ? error.message : String(error)}`);
  toast(`ProducteeV floating icon: ${error && error.message ? error.message : String(error)}`);
}

async function restoreFloatingLauncher(path) {
  if (!FloatingLauncher) return;
  if (typeof path === 'string' && /\.note$/i.test(path)) {
    if (await FloatingLauncher.canShow()) await FloatingLauncher.resume();
  } else {
    await FloatingLauncher.suspend();
  }
}

async function restoreCurrentNoteLauncher() {
  const note = await readActiveNote();
  await restoreFloatingLauncher(note?.path);
  if (note) {
    digestFailures.delete(note.path);
    digestRevisionRetries.delete(note.path);
    digestUpdatedAt.delete(note.path);
    scheduleNoteDigest();
  }
}

let activeNotePath = '';
function setActiveNote(path) {
  if (activeNotePath === path) return;
  activeNotePath = path;
  if (path) digestUpdatedAt.delete(path);
  noteActivityVersion++;
  pageSize = null;
  scheduleNoteDigest.cancel();
  digestRescanPending = false;
  DeviceEventEmitter.emit('producteev_active_note_changed', path);
}

async function readActiveNote() {
  const note = await getActiveNote();
  setActiveNote(note?.path || '');
  return note;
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
  const note = await readActiveNote();
  if (!note) return;
  return updateState(async s => {
    const ids = s.tasks.filter(t => t.path === note.path).map(t => t.taskId).filter(Boolean);
    if (!ids.length) return false;
    const rows = await BoxTodoNative.getTasks(ids);
    await assertActiveNote(note);
    return applyProviderRows({...s, tasks: s.tasks.filter(task => task.path === note.path)}, rows);
  });
}

// One idle timer after pen activity; no periodic background polling.
let digestBusy = false;
let digestRescanPending = false;
const digestUpdatedAt = new Map();
const digestFailures = new Map();
const digestRevisionRetries = new Map();
const exportedSummaries = new Map();
let noteActivityVersion = 0;
let noteContentVersion = 0;
const scheduleNoteDigest = createIdleScheduler(() => {
  readActiveNote()
    .then(note => note && updateNoteDigests(note.path))
    .catch(e => {
      blog(`[digest] ${e && e.message}`);
      toast('ProducteeV could not identify the current note.');
    });
}, 15000);

async function updateNoteDigests(path, force = false) {
  if (!path || !/\.note$/i.test(path)) return;
  const note = await readActiveNote();
  if (!note || note.path !== path) return;
  if (force) digestRevisionRetries.delete(path);
  if (!force && digestFailures.has(path) &&
      digestFailures.get(path) === await BoxTodoNative.noteRevision(path)) return;
  if (digestBusy) {
    if (force) toast('ProducteeV is already indexing a note.');
    else digestRescanPending = true;
    return;
  }
  const now = Date.now();
  if (!force && now - (digestUpdatedAt.get(path) || 0) < 5 * 60 * 1000) return;
  digestBusy = true;
  const startedAt = Date.now();
  const version = noteActivityVersion;
  let completedPages = 0;
  let summaryAttempted = false;
  let previousIndex;
  let cachedSummary;
  let nativeDigestFailed = false;
  const refreshSummary = async (index, final = false) => {
    if ((summaryAttempted && !final) || version !== noteActivityVersion) return;
    summaryAttempted = true;
    try {
      blog('[refresh] Summary');
      if (!NativeModules.SavedOcr) throw new Error('Saved Supernote OCR reader is unavailable in this build');
      const state = await loadState();
      const exclusions = summaryExclusions(final ? [index] : [previousIndex, index],
        state.tasks.filter(task => task.path === path));
      const started = Date.now();
      await refreshSavedSummary(path, NativeModules.SavedOcr, BoxTodoNative, () => assertActiveNote(note),
        async (summaryPath, summary, revision) => {
          await saveNoteSummary(summaryPath, summary, revision);
          cachedSummary = {summary, revision};
        }, async summary => {
          DeviceEventEmitter.emit('boxtodo_changed');
          blog(`[summary] ${summary.lines.length} lines from saved Supernote OCR in ${Date.now() - started} ms`);
          const text = summary.lines.map(line => line.text).join('\n');
          if (text && !nativeDigestFailed && await loadSummaryIntoDigest() && exportedSummaries.get(path) !== text) {
            await assertActiveNote(note);
            let exported;
            try {
              exported = await syncNativeDigest(path, text);
            } catch (error) {
              nativeDigestFailed = true;
              throw error;
            }
            exportedSummaries.set(path, text);
            blog(`[native-digest] ${exported.status} #${exported.row.id}; readback verified`);
          }
        }, {cached: cachedSummary, exclusions});
    } catch (error) {
      if (!(error instanceof NoteContextChangedError)) {
        blog(`[summary] ${error && error.message}`);
        toast(`Summary update failed: ${error && error.message ? error.message : 'unknown error'}`);
      }
    }
  };
  try {
    if (!(await ensurePerms())) throw new Error('File permission is required');
    blog('[refresh] Tasks');
    await syncWithTodoApp();
    await assertActiveNote(note);
    DeviceEventEmitter.emit('boxtodo_changed');
    const data = await loadNoteData(path);
    previousIndex = data.digest;
    cachedSummary = data.savedSummary;
    const checkpoint = force ? null : data.checkpoint;
    blog('[refresh] Recent dates, then References on each page');
    let progressStarted = false;
    const digest = await scanCurrentNote(
      path, PluginFileAPI, PluginCommAPI, PluginNoteAPI, BoxTodoNative, () => noteActivityVersion,
      (page, total) => {
        if (!progressStarted && page > 0) blog(`[digest] Resuming after ${page}/${total} completed pages`);
        progressStarted = true;
        completedPages = page;
        if (page > 0 && (page % 10 === 0 || page === total)) {
          blog(`[digest] Progress ${page}/${total} in ${Date.now() - startedAt} ms`);
        }
        DeviceEventEmitter.emit('producteev_index_progress', {path, page, total});
      },
      previousIndex, force, (page, squares) => reconcileTaskSquares(path, page, squares, note),
      () => assertNoteScope(note),
      (page, warning) => blog(`[digest warning] page ${page + 1}: ${warning}`),
      // Unchanged pages are reused only after native verification that the earlier note bytes are intact.
      {checkpoint, checkpointProof: NativeModules.SavedOcr,
        onIncremental: message => blog(`[digest] ${message}`),
        onCheckpoint: async snapshot => {
        await saveScanCheckpoint(path, snapshot);
        if (snapshot.pages.length === 1 || snapshot.pages.length % 10 === 0 ||
            snapshot.pages.length === snapshot.totalPages) {
          DeviceEventEmitter.emit('boxtodo_changed');
        }
        if (snapshot.pages.length) await refreshSummary(snapshot);
      },
        contentVersion: () => noteContentVersion, dateFormat: await loadDateFormat(),
        onTiming: (page, timing) => blog(`[digest timing] ${page} pages: fetch=${timing.fetch}ms size=${timing.size}ms detection=${timing.detection}ms OCR=${timing.ocr}ms checkpoint=${timing.checkpoint}ms reusedPages=${timing.reused}`)},
    );
    await assertActiveNote(note);
    await saveDigest(path, digest);
    await refreshSummary(digest, true);
    blog(`[digest] Completed index in ${Date.now() - startedAt} ms`);
    digestFailures.delete(path);
    digestRevisionRetries.delete(path);
    digestUpdatedAt.set(path, Date.now());
    DeviceEventEmitter.emit('boxtodo_changed');
  } catch (e) {
    blog(`[digest] ${e && e.message}`);
    if (!(e instanceof NoteContextChangedError) && activeNotePath === path && version === noteActivityVersion) {
      try {
        await assertNoteScope(note);
      } catch (error) {
        if (error instanceof NoteContextChangedError) return;
        throw error;
      }
      const lastRetryPage = digestRevisionRetries.get(path);
      if (e instanceof NoteRevisionChangedError && (lastRetryPage === undefined || completedPages > lastRetryPage)) {
        digestRevisionRetries.set(path, completedPages);
        digestFailures.delete(path);
        digestUpdatedAt.delete(path);
        digestRescanPending = true;
        blog(`[digest] Revision changed while ${e.stage}; retrying after the note is idle`);
      } else {
        digestRescanPending = false;
        try {
          digestFailures.set(path, await BoxTodoNative.noteRevision(path));
        } catch (error) {
          blog(`[digest] Could not record failed note revision: ${String(error)}`);
        }
        toast(`ProducteeV index failed: ${e && e.message ? e.message : 'unknown error'}`);
      }
    } else if (activeNotePath === path && version !== noteActivityVersion) {
      digestRescanPending = true;
      blog('[digest] Note activity interrupted indexing; retrying after idle');
    }
  } finally {
    await refreshSummary();
    digestBusy = false;
    DeviceEventEmitter.emit('producteev_index_progress', null);
    if (digestRescanPending && activeNotePath) {
      digestRescanPending = false;
      scheduleNoteDigest();
    }
  }
}

async function reconcileTaskSquares(path, page, squares, note) {
  const completed = [];
  await updateState(state => {
    let changed = false;
    for (const square of squares) {
      const task = state.tasks.find(item => item.path === path && item.page0 === page && item.box &&
        Math.abs((item.box.x1 + item.box.x2 - square.originalBox.x1 - square.originalBox.x2) / 2) < 12 &&
        Math.abs((item.box.y1 + item.box.y2 - square.originalBox.y1 - square.originalBox.y2) / 2) < 12);
      if (!task) continue;
      if (JSON.stringify(task.box) !== JSON.stringify(square.box)) {
        task.box = square.box;
        changed = true;
      }
      if (square.checked && task.status === 'open') completed.push(task);
    }
    return changed;
  });
  for (const task of completed) {
    await assertActiveNote(note);
    await completeFromTick(task, note);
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
    const stored = await loadState();
    const s = {...stored, tasks: stored.tasks.filter(task => task.path === path)};
    const note = await readActiveNote();
    if (!note || note.path !== path) return;
    const c = counts(s, now, path);
    const r = remindersFor(s, now);
    blog(`[open] ${path} open=${c.open} overdue=${c.overdue} inNote=${c.inNote} monday=${r.monday} overdueAlert=${r.overdue}`);
    if (r.monday) {
      await updateState(st => {
        st.lastMonday = r.key;
        return true;
      });
      await assertActiveNote(note);
      await showDialog(
        `ProducteeV – Monday chase\n${c.open} task(s) ongoing${c.overdue ? `, ${c.overdue} overdue` : ''}:\n\n${summaryLines(s, now)}`,
      );
    } else if (r.overdue) {
      await updateState(st => {
        st.lastOverdue = r.key;
        return true;
      });
      await assertActiveNote(note);
      await showDialog(`ProducteeV – ${c.overdue} overdue task(s)\n\n${summaryLines(s, now)}`);
    } else if (c.open > 0) {
      toast(
        `☐ ${c.open} open box task(s) in this note${c.overdue ? ` · ${c.overdue} overdue` : ''}`,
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
  const note = await readActiveNote();
  if (!note || note.path !== path) throw new NoteContextChangedError();
  const check = async () => {
    await assertActiveNote(note);
    if (unwrapR(await PluginCommAPI.getCurrentPageNum()) !== page0) throw new NoteContextChangedError();
  };
  let lassoEls = [];
  let lassoed = false;
  try {
    const rect = textBandRect(box);
    if (rect.right - rect.left < 20) return false;
    await check();
    lassoed = !!unwrapR(await PluginCommAPI.lassoElements(rect));
    if (!lassoed) {
      blog(`[box] no text left of box ${JSON.stringify(box)}`);
      return false;
    }
    await check();
    lassoEls = unwrapR(await PluginCommAPI.getLassoElements()) || [];
    const textEls = lassoEls.filter(e => e && ![700, 800].includes(e.type));
    if (!textEls.length) {
      blog('[box] lasso had no handwriting');
      return false;
    }
    let text = '';
    try {
      await check();
      text = unwrapR(await PluginCommAPI.recognizeElements(textEls, await getPageSize())) || '';
    } catch (e) {
      if (e instanceof NoteContextChangedError) throw e;
      blog(`[box] ocr err ${e && e.message}`);
    }
    const page1 = page0 + 1;
    const ids = await BoxTodoNative.noteIds(path, page1).catch(() => ({fileId: '', pageId: ''}));
    const title = cleanTitle(text, `${noteName(path)} p.${page1}`);
    const now = Date.now();
    const due = dueFrom(now);
    await check();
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
    await check();
    toast(`☐ To-Do added: “${title}” · due ${fmtDate(due)} · ${openTasks(s).filter(task => task.path === path).length} ongoing`);
    DeviceEventEmitter.emit('boxtodo_changed');
    return true;
  } finally {
    if (lassoed) {
      try {
        await check();
        await PluginCommAPI.setLassoBoxState(2);
      } catch (error) {
        if (!(error instanceof NoteContextChangedError)) blog(`[box] lasso cleanup failed: ${String(error)}`);
      }
    }
    for (const e of lassoEls) {
      try {
        e && e.recycle && e.recycle();
      } catch {}
    }
  }
}

async function completeFromTick(task, note) {
  await assertActiveNote(note);
  await completeTrackedTask(task.taskId, BoxTodoNative.completeTask, updateState);
  const s = await loadState();
  blog(`[tick] ${task.taskId} completed`);
  await assertActiveNote(note);
  toast(`☑ Done: “${task.title}” · ${openTasks(s).filter(item => item.path === note.path).length} still ongoing`);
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
  if (el.type === 0 && openTasks(s).some(t => t.box &&
      b.x2 >= t.box.x1 && b.x1 <= t.box.x2 && b.y2 >= t.box.y1 && b.y1 <= t.box.y2)) {
    pts = pts || (await strokePixels(el));
    tick = openTasks(s).some(t => checkMarkInBox(pts, t.box));
  }
  if (el.type === 0 && isBoxSized(b)) {
    pts = pts || (await strokePixels(el));
    if (isSquarePath(pts)) {
      box = true;
      b = bboxOfPoints(pts) || b;
    }
  }
  return tick || box ? {bbox: b, tick, box, points: pts} : null;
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
    const note = await readActiveNote();
    if (!note) return;
    const path = note.path;
    digestFailures.delete(path);
    digestRevisionRetries.delete(path);
    digestUpdatedAt.delete(path);
    const page0 = unwrapR(await PluginCommAPI.getCurrentPageNum());
    if (typeof page0 !== 'number') return;
    scheduleNoteDigest();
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

    await assertActiveNote(note);
    restoreFloatingLauncher(path).catch(reportFloatingError);
    if (!path || !/\.note$/i.test(path)) return;
    lastContextCheck = Date.now();
    if (dailyDue || path !== lastNotePath) {
      lastDailyCheck = today;
      lastNotePath = path;
      remindOnNoteOpen(path);
    }
    if (!hit) return;
    if (!(await ensurePerms())) {
      toast('ProducteeV needs file permission');
      return;
    }

    if (hit.tick) {
      const t = findTickedTask(s, path, page0, hit.bbox, hit.points);
      if (t) {
        await completeFromTick(t, note);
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
    if (!(e instanceof NoteContextChangedError)) {
      toast(`ProducteeV: ${e && e.message ? e.message : 'could not process pen stroke'}`);
    }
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
    noteContentVersion++;
    noteActivityVersion++;
    if (activeNotePath) {
      digestFailures.delete(activeNotePath);
      digestRevisionRetries.delete(activeNotePath);
      digestUpdatedAt.delete(activeNotePath);
      scheduleNoteDigest();
    }
    handlePenUp(els, penTiming.ticket());
  },
});

// ---- To-Do provider changes ------------------------------------------------------------------
DeviceEventEmitter.addListener('boxtodo_tasks_changed', () => {
  syncWithTodoApp()
    .then(() => {
      DeviceEventEmitter.emit('boxtodo_changed');
      scheduleNoteDigest();
    })
    .catch(e => {
      blog(`[sync] ${e && e.message}`);
      toast('ProducteeV could not sync with To-Do.');
    });
});

DeviceEventEmitter.addListener('producteev_refresh_digest', path => {
  updateNoteDigests(path, true).catch(reportFloatingError);
});

DeviceEventEmitter.addListener('producteev_digest_option_changed', ({path, enabled}) => {
  exportedSummaries.delete(path);
  if (enabled) {
    digestUpdatedAt.delete(path);
    updateNoteDigests(path).catch(reportFloatingError);
  }
});

DeviceEventEmitter.addListener('producteev_note_scope', event => {
  noteActivityVersion++;
  if (!event.active) {
    setActiveNote('');
    scheduleNoteDigest.cancel();
    digestRescanPending = false;
    if (panelVisible) {
      setPanelVisibility(false);
      PluginManager.closePluginView().catch(error => blog(`[context] ${error && error.message}`));
    }
  } else {
    readActiveNote()
      .then(note => {
        if (note) {
          digestFailures.delete(note.path);
          digestRevisionRetries.delete(note.path);
          digestUpdatedAt.delete(note.path);
          scheduleNoteDigest();
          DeviceEventEmitter.emit('boxtodo_changed');
        }
      })
      .catch(reportFloatingError);
  }
});

DeviceEventEmitter.addListener('producteev_floating_error', reportFloatingError);
let panelVisible = false;
let floatingToggleBusy = false;
function setPanelVisibility(visible) {
  panelVisible = visible;
  if (FloatingLauncher) FloatingLauncher.setPanelVisible(visible).catch(reportFloatingError);
}
DeviceEventEmitter.addListener('producteev_panel_visibility', visible => {
  setPanelVisibility(visible === true);
});
async function openFloatingPanel(menu = false) {
  if (floatingToggleBusy) return;
  floatingToggleBusy = true;
  try {
    if (panelVisible && !menu) {
      if (await PluginManager.closePluginView() !== true) throw new Error('Could not fold the ProducteeV panel');
      setPanelVisibility(false);
      return;
    }
    const note = await readActiveNote();
    if (!note) {
      throw new Error('Open a note before using ProducteeV');
    }
    if (await PluginManager.showPluginView() !== true) throw new Error('Could not open the ProducteeV panel');
    setPanelVisibility(true);
    DeviceEventEmitter.emit(menu ? 'producteev_main_menu' : 'producteev_panel_open');
    updateNoteDigests(note.path).catch(reportFloatingError);
  } catch (error) {
    reportFloatingError(error);
  } finally {
    floatingToggleBusy = false;
  }
}
DeviceEventEmitter.addListener('producteev_floating_open', () => openFloatingPanel());
DeviceEventEmitter.addListener('producteev_floating_menu', () => openFloatingPanel(true));

PluginManager.registerPluginLifeListener({
  onMsg(event) {
    if (event.state === 3 || event.state === 4 || event.state === 5) setPanelVisibility(false);
    if (!FloatingLauncher) return;
    if (event.state === 4 || event.state === 5) {
      noteActivityVersion++;
      setActiveNote('');
      scheduleNoteDigest.cancel();
      FloatingLauncher.suspend().catch(reportFloatingError);
    } else if (event.state === 1 || event.state === 2) {
      restoreCurrentNoteLauncher().catch(reportFloatingError);
    }
  },
});

(async () => {
  blog('[boot] ProducteeV loaded');
  try {
    await BoxTodoNative.startTaskObserver();
  } catch (e) {
    blog(`[boot] observer err ${e && e.message}`);
    toast('ProducteeV could not observe To-Do changes; refresh using the toolbar.');
  }
  if (FloatingLauncher) restoreCurrentNoteLauncher().catch(reportFloatingError);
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
    setPanelVisibility(true);
    DeviceEventEmitter.emit('producteev_panel_open');
    readActiveNote()
      .then(note => {
        const path = note?.path;
        restoreFloatingLauncher(path).catch(reportFloatingError);
        return updateNoteDigests(path);
      })
      .catch(e => {
        blog(`[digest] ${e && e.message}`);
        toast('ProducteeV could not identify the current note.');
      });
  },
});
