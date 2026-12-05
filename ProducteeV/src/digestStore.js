import {NativeModules} from 'react-native';
import {deriveDigest} from './digests';

const {BoxTodoNative} = NativeModules;
const DIGEST_PATH = '/storage/emulated/0/MyStyle/producteev-digests.json';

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
  return (await loadDigestSnapshot()).data;
}

export function saveDigest(path, digest) {
  const run = chain.then(async () => {
    const {text, data} = await loadDigestSnapshot();
    const corrections = data[path] && 'corrections' in data[path] ? data[path].corrections : [];
    data[path] = Array.isArray(digest.pages) ? deriveDigest(digest, corrections) : digest;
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
    data[path] = deriveDigest(digest, corrections);
    await BoxTodoNative.writeDigestTextAtomic(previousData, JSON.stringify(data));
  });
  chain = run.catch(() => {});
  return run;
}
