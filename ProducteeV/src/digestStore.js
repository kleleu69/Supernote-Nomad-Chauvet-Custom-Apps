import {NativeModules} from 'react-native';
import {deriveDigest} from './digests';
import {possibleDateFromLine} from './dates';

const {BoxTodoNative} = NativeModules;
const DIGEST_PATH = '/storage/emulated/0/MyStyle/producteev-digests.json';
const CHECKPOINTS_KEY = '__scanCheckpoints';
const SUMMARIES_KEY = '__savedOcrSummaries';

let chain = Promise.resolve();

async function loadDigestSnapshot() {
  const text = await BoxTodoNative.readText(DIGEST_PATH);
  if (text === null) return {text, data: {}};
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid ProducteeV index data.');
  }
  return {text, data};
}

export async function loadDigests() {
  const {data} = await loadDigestSnapshot();
  delete data[CHECKPOINTS_KEY];
  delete data[SUMMARIES_KEY];
  return data;
}

function checkpoints(data) {
  const saved = data[CHECKPOINTS_KEY];
  if (saved === undefined) return {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    throw new Error('Invalid ProducteeV scan checkpoints.');
  }
  return saved;
}

export async function loadScanCheckpoint(path) {
  return checkpoints((await loadDigestSnapshot()).data)[path] ?? null;
}

export function saveScanCheckpoint(path, checkpoint) {
  const run = chain.then(async () => {
    const {text, data} = await loadDigestSnapshot();
    data[CHECKPOINTS_KEY] = {...checkpoints(data), [path]: checkpoint};
    await BoxTodoNative.writeDigestTextAtomic(text, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}

function summaries(data) {
  const saved = data[SUMMARIES_KEY];
  if (saved === undefined) return {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid saved OCR summaries.');
  return saved;
}

export async function loadNoteSummary(path) {
  return summaries((await loadDigestSnapshot()).data)[path] ?? null;
}

export async function loadNoteData(path) {
  const {data} = await loadDigestSnapshot();
  return {
    digest: data[path] ?? null,
    checkpoint: checkpoints(data)[path] ?? null,
    savedSummary: summaries(data)[path] ?? null,
  };
}

export function saveNoteSummary(path, summary, revision) {
  const run = chain.then(async () => {
    const {text, data} = await loadDigestSnapshot();
    data[SUMMARIES_KEY] = {...summaries(data), [path]: {summary, revision, updated: Date.now()}};
    await BoxTodoNative.writeDigestTextAtomic(text, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}

export function saveDigest(path, digest) {
  const run = chain.then(async () => {
    const {text, data} = await loadDigestSnapshot();
    const corrections = data[path] && 'corrections' in data[path] ? data[path].corrections : [];
    const dateCorrections = data[path] && 'dateCorrections' in data[path] ? data[path].dateCorrections : [];
    data[path] = Array.isArray(digest.pages) ? deriveDigest(digest, corrections, dateCorrections) : digest;
    if (data[CHECKPOINTS_KEY] !== undefined) {
      const saved = checkpoints(data);
      delete saved[path];
      if (!Object.keys(saved).length) delete data[CHECKPOINTS_KEY];
    }
    await BoxTodoNative.writeDigestTextAtomic(text, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}

export function saveOcrCorrection(path, page, expectedSource, expectedCorrection, text) {
  const run = chain.then(async () => {
    const {text: previousData, data} = await loadDigestSnapshot();
    const digest = data[path];
    if (!digest || !Array.isArray(digest.pages) || !Array.isArray(digest.corrections)) {
      throw new Error('Refresh the note index before reviewing OCR.');
    }
    const currentPage = digest.pages.find(item => item.page === page);
    const existing = digest.corrections.find(item => item.page === page);
    if (!currentPage || currentPage.text !== expectedSource ||
        (existing ? JSON.stringify(existing) : null) !== expectedCorrection) {
      throw new Error('The OCR changed while editing; reopen the page to review it.');
    }
    const corrections = digest.corrections.filter(item => item.page !== page);
    if (text !== expectedSource) corrections.push({page, source: expectedSource, text});
    data[path] = deriveDigest(digest, corrections, digest.dateCorrections || []);
    await BoxTodoNative.writeDigestTextAtomic(previousData, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}

export function confirmPossibleDate(path, page, y, source, text) {
  const run = chain.then(async () => {
    const {text: previousData, data} = await loadDigestSnapshot();
    const digest = data[path];
    if (!digest || !Array.isArray(digest.dateLines) || !Array.isArray(digest.dateTitles) ||
        !Array.isArray(digest.corrections) || !Array.isArray(digest.dateCorrections)) {
      throw new Error('Refresh the note index before confirming dates.');
    }

    const line = digest.dateLines.find(item => item.page === page && item.y === y && item.text === source);
    const proposal = line && possibleDateFromLine(line.text);
    if (!proposal || proposal.text !== text) throw new Error('The date suggestion changed; refresh and review it.');
    const dateCorrections = digest.dateCorrections.filter(item => item.page !== page || item.y !== y);
    dateCorrections.push({page, y, source, text});
    data[path] = deriveDigest(digest, digest.corrections, dateCorrections);
    await BoxTodoNative.writeDigestTextAtomic(previousData, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}

export function removeDateConfirmation(path, page, y, source, text) {
  const run = chain.then(async () => {
    const {text: previousData, data} = await loadDigestSnapshot();
    const digest = data[path];
    if (!digest || !Array.isArray(digest.corrections) || !Array.isArray(digest.dateCorrections)) {
      throw new Error('Refresh the note index before reviewing dates.');
    }
    const found = digest.dateCorrections.some(item =>
      item.page === page && item.y === y && item.source === source && item.text === text);
    if (!found) throw new Error('The date confirmation changed; refresh and review it.');
    const dateCorrections = digest.dateCorrections.filter(item =>
      !(item.page === page && item.y === y && item.source === source && item.text === text));
    data[path] = deriveDigest(digest, digest.corrections, dateCorrections);
    await BoxTodoNative.writeDigestTextAtomic(previousData, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}
