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

export function deriveDigest(digest, corrections = []) {
  if (!Array.isArray(digest.pages) || !Array.isArray(corrections)) {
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
  return {
    ...digest,
    corrections,
    references: referenceIndex(pages),
    extracts: pages.filter(page => page.text).map(page => ({
      page: page.page,
      text: page.text.replace(/\s+/g, ' ').slice(0, 240),
    })),
    summary: summarizePages(pages),
  };
}

export async function scanNote(path, fileApi, commApi) {
  const count = result(await fileApi.getNoteTotalPageNum(path), 'Page count');
  if (!Number.isInteger(count) || count < 1) throw new Error('Invalid note page count');
  const pages = [];
  const headings = [];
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
      if (strokes.length) {
        size = result(await fileApi.getPageSize(path, page), `Page size ${page + 1}`);
        if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
          throw new Error(`Invalid page size on page ${page + 1}`);
        }
      }
      const recognise = async selected => {
        if (!selected.length) return '';
        const text = result(await commApi.recognizeElements(selected, size), `Recognition on page ${page + 1}`);
        if (typeof text !== 'string') throw new Error(`Invalid recognition result on page ${page + 1}`);
        return text;
      };
      const text = [...textBoxes, await recognise(strokes)].join('\n').trim();
      pages.push({page, text});
      for (const title of titles.filter(item => item && item.style === 1)) {
        const nums = new Set(title.controlTrailNums || []);
        const titleStrokes = strokes.filter(stroke => nums.has(stroke.numInPage));
        if (!titleStrokes.length) throw new Error(`Could not read a title on page ${page + 1}`);
        const titleText = (await recognise(titleStrokes)).replace(/\s+/g, ' ').trim();
        if (!titleText) throw new Error(`Could not recognize a title on page ${page + 1}`);
        headings.push({page, text: titleText});
      }
    } finally {
      for (const element of elements) {
        if (element?.uuid) commApi.recycleElement(element.uuid);
      }
    }
  }
  return deriveDigest({
    updated: Date.now(),
    headings,
    pages,
  });
}

export async function scanCurrentNote(path, fileApi, commApi, noteApi, native, activityVersion) {
  const version = activityVersion();
  const currentPath = () => commApi.getCurrentFilePath().then(response => result(response, 'Current note'));
  if (await currentPath() !== path) throw new Error('The active note changed before indexing');
  if (result(await noteApi.saveCurrentNote(), 'Save current note') !== true) {
    throw new Error('Could not save the current note before indexing');
  }
  if (version !== activityVersion()) throw new Error('The note changed while indexing; try again');
  const revision = await native.noteRevision(path);
  const digest = await scanNote(path, fileApi, commApi);
  if (version !== activityVersion() || await currentPath() !== path ||
      revision !== await native.noteRevision(path) || version !== activityVersion()) {
    throw new Error('The note changed while indexing; try again');
  }
  return digest;
}
