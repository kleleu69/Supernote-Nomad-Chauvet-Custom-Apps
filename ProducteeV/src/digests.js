import {bounds, dateFromLine, dateRectangles, possibleDateFromLine, recentDates, straightenDateRectangles} from './dates';
import {bboxFromRecognize, replaceGeometries} from './geometry';
import {pageSymbols} from './symbols';

function result(response, operation) {
  if (!response || response.success !== true) {
    throw new Error(`${operation}: ${response?.error?.message || 'Supernote API failed'}`);
  }
  return response.result;
}

export function createIdleScheduler(callback, delay) {
  let timer;
  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      callback();
    }, delay);
  };
  schedule.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return schedule;
}

export function referenceIndex(pages) {
  const found = new Map();
  for (const {page, text} of pages) {
    for (const line of String(text).split(/\r?\n/)) {
      let start = 0;
      for (const match of line.matchAll(/#\s*(\d{1,20})(?![\d\w])|#(?=\s*$)/g)) {
        const label = line.slice(start, match.index).trim();
        start = match.index + match[0].length;
        if (!label || label.includes('#') || !/[a-zÀ-ÿ0-9]/i.test(label)) continue;
        const markerOnly = !match[1];
        const value = match[1] || label;
        if (!found.has(value)) found.set(value, new Map());
        const occurrences = found.get(value);
        const key = JSON.stringify([page, label, markerOnly]);
        const existing = occurrences.get(key);
        occurrences.set(key, {page, text: label, count: (existing?.count || 0) + 1,
          ...(markerOnly ? {markerOnly: true} : {})});
      }
    }
  }
  return Array.from(found, ([value, pagesForValue]) => ({
    value,
    count: Array.from(pagesForValue.values()).reduce((sum, item) => sum + item.count, 0),
    pages: Array.from(pagesForValue.values()),
  }));
}

const COMMON_WORDS = new Set((
  'a an and are as at be by for from in is it of on or that the this to was with ' +
  'au aux avec ce ces dans de des du en et la le les ou par pour que qui sur un une ' +
  'est sont être il elle nous vous ils elles ne pas se son sa ses the have has will'
).split(' '));

function words(text) {
  return text.toLocaleLowerCase().split(/[\s.,!?;:()[\]{}"'’“”«»…、。！？/\\-]+/)
    .filter(word => word.length > 1 && !/^\d+$/.test(word) && !COMMON_WORDS.has(word));
}

export function summarizePages(pages) {
  const candidates = [];
  const seen = new Set();
  let limited = false;
  for (const {page, text} of pages) {
    const lines = String(text).replace(/([.!?。！？])(?=\s|$)/g, '$1\n').split(/\r?\n/);
    for (const line of lines) {
      const sentence = line.replace(/\s+/g, ' ').trim();
      if (!sentence) continue;
      const terms = [...new Set(words(sentence))];
      if (!terms.length) continue;
      const key = sentence.toLocaleLowerCase();
      if (seen.has(key)) continue;
      if (candidates.length === 2000) {
        limited = true;
        break;
      }
      seen.add(key);
      candidates.push({page, text: sentence, terms});
    }
    if (limited) break;
  }
  const counts = new Map();
  for (const candidate of candidates) {
    for (const word of candidate.terms) counts.set(word, (counts.get(word) || 0) + 1);
  }
  const ranked = candidates.map((candidate, index) => ({
    ...candidate,
    index,
    score: candidate.terms.reduce((sum, word) => sum + (counts.get(word) || 0), 0) /
      Math.max(1, candidate.terms.length) + 1 / (index + 2),
  }));
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  let budget = 30;
  const selected = [];
  for (const candidate of ranked) {
    const needed = summaryLines([candidate]).length;
    if (needed > budget && selected.length) continue;
    selected.push(candidate);
    budget -= Math.min(needed, budget);
    if (!budget) break;
  }
  const sentences = selected.sort((a, b) => a.index - b.index)
    .map(({page, text}) => ({page, text: text.length > 600 ? `${text.slice(0, 600).trimEnd()}…` : text}));
  return {sentences, lines: summaryLines(sentences), limited};
}

export function summaryLines(sentences, width = 64) {
  if (!Number.isInteger(width) || width < 1) throw new Error('Invalid summary line width');
  const lines = [];
  for (const sentence of sentences) {
    let remaining = sentence.text.trim();
    while (remaining && lines.length < 30) {
      let end = remaining.length <= width ? remaining.length : remaining.lastIndexOf(' ', width);
      if (end < 1) end = Math.min(width, remaining.length);
      lines.push({page: sentence.page, text: remaining.slice(0, end)});
      remaining = remaining.slice(end).trimStart();
    }
    if (lines.length === 30) break;
  }
  return lines;
}

export function deriveDigest(digest, corrections = [], dateCorrections = []) {
  if (!Array.isArray(digest.pages) || !Array.isArray(corrections) || !Array.isArray(dateCorrections)) {
    throw new Error('Invalid OCR review data.');
  }
  const byPage = new Map();
  for (const correction of corrections) {
    if (!correction || !Number.isInteger(correction.page) || correction.page < 0 ||
        typeof correction.source !== 'string' || typeof correction.text !== 'string' ||
        byPage.has(correction.page)) {
      throw new Error('Invalid OCR corrections.');
    }
    byPage.set(correction.page, correction);
  }
  const pages = digest.pages.map(page => {
    if (!page || !Number.isInteger(page.page) || page.page < 0 || typeof page.text !== 'string') {
      throw new Error('Invalid recognized page.');
    }
    const correction = byPage.get(page.page);
    return {page: page.page, text: correction && correction.source === page.text ? correction.text : page.text};
  });
  const dateData = {};
  if (Array.isArray(digest.dateLines) && Array.isArray(digest.dateTitles)) {
    const confirmed = new Map();
    for (const correction of dateCorrections) {
      if (!correction || !Number.isInteger(correction.page) || !Number.isFinite(correction.y) ||
          typeof correction.source !== 'string' || typeof correction.text !== 'string') {
        throw new Error('Invalid date correction.');
      }
      const key = JSON.stringify([correction.page, correction.y, correction.source]);
      if (confirmed.has(key)) throw new Error('Duplicate date correction.');
      confirmed.set(key, correction.text);
    }
    const possibleDates = [];
    const confirmedDates = [];
    const lines = digest.dateLines.map(line => {
      const proposal = possibleDateFromLine(line.text);
      const corrected = confirmed.get(JSON.stringify([line.page, line.y, line.text]));
      if (proposal && corrected === proposal.text) {
        confirmedDates.push({page: line.page, y: line.y, source: line.text, ...proposal});
        return {...line, text: corrected};
      }
      if (proposal) possibleDates.push({page: line.page, y: line.y, source: line.text, ...proposal});
      return line;
    });
    dateData.recentDates = recentDates(digest.indexVersion >= 3
      ? lines.filter(line => line.boxed && dateFromLine(line.text, true)) : lines, digest.dateTitles);
    dateData.possibleDates = possibleDates;
    dateData.confirmedDates = confirmedDates;
  }
  return {
    ...digest,
    corrections,
    dateCorrections,
    ...dateData,
    references: referenceIndex([...pages, ...(digest.referenceLines || [])]),
    extracts: pages.filter(page => page.text).map(page => ({
      page: page.page,
      text: page.text.replace(/\s+/g, ' ').slice(0, 240),
    })),
    summary: summarizePages(digest.summaryPages || pages),
  };
}

function validateCheckpoint(checkpoint) {
  const records = ['headings', 'dateLines', 'dateTitles', 'referenceLines'];
  if (!checkpoint || checkpoint.checkpointVersion !== 1 || checkpoint.indexVersion !== 4 ||
      !Number.isInteger(checkpoint.totalPages) || checkpoint.totalPages < 1 ||
      !Array.isArray(checkpoint.pages) || checkpoint.pages.length > checkpoint.totalPages ||
      !checkpoint.pages.every((item, page) => item?.page === page && typeof item.text === 'string') ||
      !records.every(key => Array.isArray(checkpoint[key]) && checkpoint[key].every(item =>
        Number.isInteger(item?.page) && item.page >= 0 && item.page < checkpoint.pages.length &&
        typeof item.text === 'string')) ||
      !['dateLines', 'dateTitles'].every(key => checkpoint[key].every(item => Number.isFinite(item.y))) ||
      !Array.isArray(checkpoint.warnings) || !checkpoint.warnings.every(item =>
        Number.isInteger(item?.page) && item.page >= 0 && item.page < checkpoint.pages.length &&
        Array.isArray(item.parts) && item.parts.every(part => typeof part === 'string'))) {
    throw new Error('Invalid ProducteeV scan checkpoint; use Refresh index to restart.');
  }
}

export async function scanNote(path, fileApi, commApi, onProgress, shouldContinue = () => true, onDateRectangles, onSymbols, onWarning, {checkpoint, onCheckpoint} = {}) {
  const count = result(await fileApi.getNoteTotalPageNum(path), 'Page count');
  if (!Number.isInteger(count) || count < 1) throw new Error('Invalid note page count');
  if (checkpoint) validateCheckpoint(checkpoint);
  const saved = checkpoint?.totalPages === count ? checkpoint : null;
  const pages = saved?.pages.slice() || [];
  const headings = saved?.headings.slice() || [];
  const titlesForDates = saved?.dateTitles.slice() || [];
  const linesForDates = saved?.dateLines.slice() || [];
  const referenceLines = saved?.referenceLines.slice() || [];
  const issues = new Map((saved?.warnings || []).map(item => [item.page, new Set(item.parts)]));
  const state = () => ({
    headings: headings.slice(), pages: pages.slice(), dateLines: linesForDates.slice(),
    dateTitles: titlesForDates.slice(), referenceLines: referenceLines.slice(),
    warnings: Array.from(issues, ([page, parts]) => ({page, parts: [...parts]})),
  });
  const saveCheckpoint = async () => {
    if (onCheckpoint) await onCheckpoint({checkpointVersion: 1, indexVersion: 4, totalPages: count, ...state()});
  };
  await saveCheckpoint();
  if (onProgress) onProgress(pages.length, count);
  for (let page = pages.length; page < count; page++) {
    if (!shouldContinue()) throw new Error('The note changed while indexing; try again');
    const elements = result(await fileApi.getElements(page, path), `Page ${page + 1}`);
    if (!Array.isArray(elements)) throw new Error(`Invalid elements on page ${page + 1}`);
    try {
      const titles = result(await fileApi.getTitles(path, [page]), `Titles on page ${page + 1}`);
      if (!Array.isArray(titles)) throw new Error(`Invalid titles on page ${page + 1}`);
      let strokes = elements.filter(element => element && element.type === 0);
      const textBoxes = elements
        .filter(element => element && element.type === 500 && typeof element.textBox?.textContentFull === 'string')
        .map(element => element.textBox.textContentFull);
      let size;
      if (strokes.length || textBoxes.length || elements.some(element => element?.type === 700)) {
        size = result(await fileApi.getPageSize(path, page), `Page size ${page + 1}`);
        if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
          throw new Error(`Invalid page size on page ${page + 1}`);
        }
      }
      const warn = part => {
        if (!issues.has(page)) issues.set(page, new Set());
        if (!issues.get(page).has(part) && onWarning) onWarning(page, part);
        issues.get(page).add(part);
      };
      const recognitionCache = new Map();
      const recognise = async (selected, part) => {
        if (!selected.length) return '';
        if (!shouldContinue()) throw new Error('The note changed while indexing; try again');
        const key = selected.map(element => elements.indexOf(element)).join(',');
        let response = recognitionCache.get(key);
        if (!response) {
          response = await commApi.recognizeElements(selected, size);
          recognitionCache.set(key, response);
        }
        if (response?.success === false && response.error?.code === 117) {
          warn(part);
          return null;
        }
        const text = result(response, `Recognition on page ${page + 1}`);
        if (text === null) {
          warn(part);
          return null;
        }
        if (typeof text !== 'string') throw new Error(`Invalid recognition result on page ${page + 1}`);
        return text;
      };
      const rectangles = size ? await dateRectangles(elements, size, message => warn(`date borders: ${message}`)) : [];
      const protectedNums = new Set(titles.flatMap(title => title?.controlTrailNums || []));
      const symbols = size ? await pageSymbols(elements, size, protectedNums, message => warn(`symbols: ${message}`)) : {hashes: [], squares: []};
      const outlines = new Set(rectangles.map(rectangle => rectangle.element));
      const hashParts = new Set(symbols.hashes.flatMap(hash => hash.elements));
      const symbolParts = new Set([...hashParts, ...symbols.squares.flatMap(square =>
        [square.element, ...square.changes.map(change => change.element)])]);
      strokes = strokes.filter(stroke => !outlines.has(stroke) && !symbolParts.has(stroke));
      pages.push({page, text: textBoxes.join('\n').trim()});
      const datesToStraighten = [];
      const positioned = elements.filter(element => element && !outlines.has(element) && !symbolParts.has(element))
        .map(element => ({element, box: bounds(element)})).filter(item => item.box);
      const readEntries = async (entries, part) => {
        const ordered = entries.slice().sort((a, b) => a.box.x1 - b.box.x1);
        const parts = [];
        let ink = [];
        const flush = async () => {
          if (ink.length) parts.push((await recognise(ink, part)) || '');
          ink = [];
        };
        for (const {element} of ordered) {
          if (element.type === 0) ink.push(element);
          else if (element.type === 500) {
            await flush();
            parts.push(element.textBox.textContentFull || '');
          }
        }
        await flush();
        return parts.join(' ').trim();
      };
      if ((symbols.hashes.length || symbols.squares.length) && onSymbols) await onSymbols(page, symbols);
      for (const title of titles.filter(item => item && item.style >= 1 && item.style <= 4)) {
        const nums = new Set(title.controlTrailNums || []);
        let titleStrokes = strokes.filter(stroke => nums.has(stroke.numInPage));
        if (!nums.size && [title.X, title.Y, title.width, title.height].every(Number.isFinite) &&
            title.width > 0 && title.height > 0) {
          titleStrokes = strokes.filter(stroke => {
            const box = bboxFromRecognize(stroke.recognizeResult);
            return box && box.x1 >= title.X - 1 && box.y1 >= title.Y - 1 &&
              box.x2 <= title.X + title.width + 1 && box.y2 <= title.Y + title.height + 1;
          });
        }
        if (!titleStrokes.length) {
          warn('titles');
          if (Number.isFinite(title.Y)) titlesForDates.push({page, y: title.Y, text: ''});
          continue;
        }
        const recognizedTitle = await recognise(titleStrokes, 'titles');
        const titleText = (recognizedTitle || '').replace(/\s+/g, ' ').trim();
        if (!titleText) {
          warn('titles');
          if (Number.isFinite(title.Y)) titlesForDates.push({page, y: title.Y, text: ''});
          continue;
        }
        if (title.style === 1) headings.push({page, text: titleText});
        if (Number.isFinite(title.Y)) titlesForDates.push({page, y: title.Y, text: titleText});
      }
      for (const rectangle of rectangles) {
        const {box} = rectangle;
        const inside = positioned.filter(item =>
          item.box.x1 >= box.x1 && item.box.x2 <= box.x2 &&
          item.box.y1 >= box.y1 && item.box.y2 <= box.y2);
        const dateText = await readEntries(inside, 'boxed dates');
        if (dateText) {
          linesForDates.push({page, y: box.y1, text: dateText, boxed: true});
          if (dateFromLine(dateText, true) && rectangle.element.type === 0 &&
              !rectangle.element.title && !rectangle.element.link) datesToStraighten.push(rectangle);
        }
      }
      if (datesToStraighten.length && onDateRectangles) await onDateRectangles(page, datesToStraighten);
      for (const hash of symbols.hashes) {
        const inline = positioned.filter(item => {
          const cy = (item.box.y1 + item.box.y2) / 2;
          return cy >= hash.box.y1 - 15 && cy <= hash.box.y2 + 15;
        });
        const label = await readEntries(inline.filter(item => item.box.x2 < hash.box.x1 - 3), 'references');
        if (!label) continue;
        const right = inline.filter(item => item.box.x1 > hash.box.x2);
        const nearby = right.length && Math.min(...right.map(item => item.box.x1)) - hash.box.x2 < 100;
        const recognizedRight = nearby ? await readEntries(right, 'references') : '';
        const number = /^(\d{1,20})(?![\d\w])/.exec(recognizedRight);
        if (nearby && !number) continue;
        const suffix = number?.[1] || '';
        referenceLines.push({page, text: `${label} #${suffix}`});
      }
    } finally {
      for (const element of elements) {
        if (element?.uuid) commApi.recycleElement(element.uuid);
      }
    }
    if (!shouldContinue()) throw new Error('The note changed while indexing; try again');
    await saveCheckpoint();
    if (onProgress) onProgress(page + 1, count);
  }
  return deriveDigest({
    updated: Date.now(),
    indexVersion: 4,
    summaryPages: [],
    ...state(),
  });
}

export async function refreshSavedSummary(path, savedOcr, native, assertCurrent, storeSummary, onSummary) {
  await assertCurrent();
  const revision = await native.noteRevision(path);
  const pages = await savedOcr.readPages(path);
  if (!Array.isArray(pages) || !pages.every((page, i) => page?.page === i && typeof page.text === 'string')) {
    throw new Error('Invalid saved Supernote OCR pages');
  }
  await assertCurrent();
  if (revision !== await native.noteRevision(path)) throw new Error('The note changed while reading saved OCR');
  const summary = summarizePages(pages);
  await storeSummary(path, summary, revision);
  await assertCurrent();
  await onSummary(summary);
  return summary;
}

export async function scanCurrentNote(path, fileApi, commApi, noteApi, native, activityVersion, onProgress, previous, force = false, onTaskSquares, assertScope = async () => {}, onWarning, {checkpoint, onCheckpoint, contentVersion = () => 0} = {}) {
  const version = activityVersion();
  const inkVersion = contentVersion();
  const currentPath = async () => {
    await assertScope();
    return result(await commApi.getCurrentFilePath(), 'Current note');
  };
  if (await currentPath() !== path) throw new Error('The active note changed before indexing');
  if (result(await noteApi.saveCurrentNote(), 'Save current note') !== true) {
    throw new Error('Could not save the current note before indexing');
  }
  if (version !== activityVersion()) throw new Error('The note changed while indexing; try again');
  let revision = await native.noteRevision(path);
  if (checkpoint && !force) {
    validateCheckpoint(checkpoint);
    if (typeof checkpoint.revision !== 'string') throw new Error('Invalid checkpoint note revision.');
  }
  let savedCheckpoint = !force && checkpoint?.revision === revision ? checkpoint : null;
  const checkCurrent = async () => {
    if (version !== activityVersion() || await currentPath() !== path ||
        revision !== await native.noteRevision(path) || version !== activityVersion()) {
      throw new Error('The note changed while indexing; try again');
    }
  };
  const reusable = !force && previous?.indexVersion === 4 && previous.revision === revision &&
    Array.isArray(previous.pages);
  const updateCheckpointRevision = async () => {
    // A concurrent pen edit must not make earlier page recognition look current.
    if (inkVersion !== contentVersion()) throw new Error('The note changed while saving geometry; try again');
    if (savedCheckpoint && onCheckpoint) {
      savedCheckpoint = {...savedCheckpoint, revision};
      await onCheckpoint(savedCheckpoint);
    }
  };
  const digest = reusable ? previous :
    await scanNote(path, fileApi, commApi, onProgress, () => version === activityVersion(), async (page, rectangles) => {
      // Save each targeted shape edit before continuing to read the note file.
      for (const rectangle of rectangles) {
        await straightenDateRectangles([rectangle], page, commApi, checkCurrent);
        if (version !== activityVersion() || await currentPath() !== path) {
          throw new Error('The note changed while straightening a date rectangle');
        }
        if (result(await noteApi.saveCurrentNote(), 'Save straightened rectangle') !== true) {
          throw new Error('Could not save the straightened date rectangle');
        }
        revision = await native.noteRevision(path);
        await updateCheckpointRevision();
        if (version !== activityVersion()) throw new Error('The note changed while straightening a date rectangle');
      }
    }, async (page, symbols) => {
      const changes = [...symbols.hashes, ...symbols.squares].flatMap(symbol => symbol.changes);
      if (changes.length) {
        await replaceGeometries(changes, page, commApi, checkCurrent);
        if (version !== activityVersion() || await currentPath() !== path) {
          throw new Error('The note changed while straightening note symbols');
        }
        if (result(await noteApi.saveCurrentNote(), 'Save straightened symbols') !== true) {
          throw new Error('Could not save the straightened note symbols');
        }
        revision = await native.noteRevision(path);
        await updateCheckpointRevision();
      }
      if (onTaskSquares && symbols.squares.length) {
        await checkCurrent();
        await onTaskSquares(page, symbols.squares);
      }
    }, onWarning, {
      checkpoint: savedCheckpoint,
      onCheckpoint: async snapshot => {
        await checkCurrent();
        savedCheckpoint = {...snapshot, revision};
        if (onCheckpoint) await onCheckpoint(savedCheckpoint);
      },
    });
  if (version !== activityVersion() || await currentPath() !== path ||
      revision !== await native.noteRevision(path) || version !== activityVersion()) {
    throw new Error('The note changed while indexing; try again');
  }
  return {...digest, revision};
}
