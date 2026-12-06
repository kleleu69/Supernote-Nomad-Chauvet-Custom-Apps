import {headerLines, possibleDateFromLine, recentDates} from './dates';
import {bboxFromRecognize} from './geometry';

function result(response, operation) {
  if (!response || response.success !== true) {
    throw new Error(`${operation}: ${response?.error?.message || 'Supernote API failed'}`);
  }
  return response.result;
}

export function createIdleScheduler(callback, delay) {
  let timer;
  return () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      callback();
    }, delay);
  };
}

export function referenceIndex(pages) {
  const found = new Map();
  for (const {page, text} of pages) {
    for (const match of String(text).matchAll(/\d+/g)) {
      const value = match[0];
      if (value.length > 20) continue;
      if (!found.has(value)) found.set(value, new Map());
      const occurrences = found.get(value);
      occurrences.set(page, (occurrences.get(page) || 0) + 1);
    }
  }
  return Array.from(found, ([value, pagesForValue]) => ({
    value,
    count: Array.from(pagesForValue.values()).reduce((a, b) => a + b, 0),
    pages: Array.from(pagesForValue, ([page, count]) => ({page, count})),
  }));
}

const COMMON_WORDS = new Set((
  'a an and are as at be by for from in is it of on or that the this to was with ' +
  'au aux avec ce ces dans de des du en et la le les ou par pour que qui sur un une'
).split(' '));

function words(text) {
  return text.toLocaleLowerCase().split(/[\s.,!?;:()[\]{}"“”«»…、。！？/\\-]+/)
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
  const sentences = ranked.slice(0, 5).sort((a, b) => a.index - b.index)
    .map(({page, text}) => ({page, text: text.length > 600 ? `${text.slice(0, 600).trimEnd()}…` : text}));
  return {sentences, limited};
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
    dateData.recentDates = recentDates(lines, digest.dateTitles);
    dateData.possibleDates = possibleDates;
    dateData.confirmedDates = confirmedDates;
  }
  return {
    ...digest,
    corrections,
    dateCorrections,
    ...dateData,
    references: referenceIndex(pages),
    extracts: pages.filter(page => page.text).map(page => ({
      page: page.page,
      text: page.text.replace(/\s+/g, ' ').slice(0, 240),
    })),
    summary: summarizePages(pages),
  };
}

export async function scanNote(path, fileApi, commApi, onProgress) {
  const count = result(await fileApi.getNoteTotalPageNum(path), 'Page count');
  if (!Number.isInteger(count) || count < 1) throw new Error('Invalid note page count');
  if (onProgress) onProgress(0, count);
  const pages = [];
  const headings = [];
  const titlesForDates = [];
  const linesForDates = [];
  const issues = new Map();
  for (let page = 0; page < count; page++) {
    const elements = result(await fileApi.getElements(page, path), `Page ${page + 1}`);
    if (!Array.isArray(elements)) throw new Error(`Invalid elements on page ${page + 1}`);
    try {
      const titles = result(await fileApi.getTitles(path, [page]), `Titles on page ${page + 1}`);
      if (!Array.isArray(titles)) throw new Error(`Invalid titles on page ${page + 1}`);
      const strokes = elements.filter(element => element && element.type === 0);
      const textBoxes = elements
        .filter(element => element && element.type === 500 && typeof element.textBox?.textContentFull === 'string')
        .map(element => element.textBox.textContentFull);
      let size;
      if (strokes.length || textBoxes.length) {
        size = result(await fileApi.getPageSize(path, page), `Page size ${page + 1}`);
        if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
          throw new Error(`Invalid page size on page ${page + 1}`);
        }
      }
      const warn = part => {
        if (!issues.has(page)) issues.set(page, new Set());
        issues.get(page).add(part);
      };
      const recognise = async (selected, part) => {
        if (!selected.length) return '';
        const response = await commApi.recognizeElements(selected, size);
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
      const handwriting = await recognise(strokes, 'handwriting');
      const text = [...textBoxes, handwriting || ''].join('\n').trim();
      pages.push({page, text, ...(handwriting === null ? {recognitionUnavailable: true} : {})});
      if (size) {
        for (const line of headerLines(elements, size.height)) {
          const parts = [];
          let ink = [];
          for (const {element} of line.entries.sort((a, b) => a.box.x1 - b.box.x1)) {
            if (element.type === 0) {
              ink.push(element);
            } else {
              if (ink.length) parts.push((await recognise(ink, 'dated headers')) || '');
              ink = [];
              parts.push(element.textBox.textContentFull || '');
            }
          }
          if (ink.length) parts.push((await recognise(ink, 'dated headers')) || '');
          const lineText = parts.join(' ').trim();
          if (lineText) linesForDates.push({page, y: line.top, text: lineText});
        }
      }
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
          continue;
        }
        const recognizedTitle = await recognise(titleStrokes, 'titles');
        const titleText = (recognizedTitle || '').replace(/\s+/g, ' ').trim();
        if (!titleText) {
          warn('titles');
          continue;
        }
        if (title.style === 1) headings.push({page, text: titleText});
        if (Number.isFinite(title.Y)) titlesForDates.push({page, y: title.Y, text: titleText});
      }
    } finally {
      for (const element of elements) {
        if (element?.uuid) commApi.recycleElement(element.uuid);
      }
    }
    if (onProgress && ((page + 1) % 10 === 0 || page + 1 === count)) onProgress(page + 1, count);
  }
  return deriveDigest({
    updated: Date.now(),
    headings,
    pages,
    dateLines: linesForDates,
    dateTitles: titlesForDates,
    warnings: Array.from(issues, ([page, parts]) => ({page, parts: [...parts]})),
  });
}

export async function scanCurrentNote(path, fileApi, commApi, noteApi, native, activityVersion, onProgress) {
  const version = activityVersion();
  const currentPath = () => commApi.getCurrentFilePath().then(response => result(response, 'Current note'));
  if (await currentPath() !== path) throw new Error('The active note changed before indexing');
  if (result(await noteApi.saveCurrentNote(), 'Save current note') !== true) {
    throw new Error('Could not save the current note before indexing');
  }
  if (version !== activityVersion()) throw new Error('The note changed while indexing; try again');
  const revision = await native.noteRevision(path);
  const digest = await scanNote(path, fileApi, commApi, onProgress);
  if (version !== activityVersion() || await currentPath() !== path ||
      revision !== await native.noteRevision(path) || version !== activityVersion()) {
    throw new Error('The note changed while indexing; try again');
  }
  return digest;
}
