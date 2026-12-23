import {bounds, dateFromLine, dateRectangles, possibleDateFromLine, recentDates, straightenDateRectangles} from './dates';
import {replaceGeometries} from './geometry';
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
      for (const match of line.matchAll(/#\s*(\d{1,20})(?![\d\w])|#(?=\s|$)/g)) {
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
  'est sont être il elle nous vous ils elles ne pas se son sa ses the have has will ' +
  'i we you he she they them my our your its own been being had were could would should can must ' +
  'do does did done how why when where which than rather there here ' +
  'not no yes may might already just really very only any some such each both every ' +
  'this that these those also still all other tous toutes tout chaque encore aussi'
).split(' '));

function words(text) {
  const terms = new Set();
  for (const word of text.toLowerCase().split(/[\s.,!?;:()[\]{}"'’“”«»…、。！？/\\-]+/)) {
    if (word.length < 2 || COMMON_WORDS.has(word)) continue;
    if (word[0] >= '0' && word[0] <= '9' && /^\d+$/.test(word)) continue;
    terms.add(word);
  }
  return [...terms];
}

export const SUMMARY_MODEL_VERSION = 9;
export const SUMMARY_MAX_LINES = 15;
const SUMMARY_VERBS = /(?:^|[^a-zà-ÿ])(?:is|are|was|were|has|have|had|will|must|should|can|could|would|cannot|improves?|reduces?|increases?|requires?|supports?|provides?|explains?|saves?|lasts?|includes?|means?|gives?|creates?|uses?|needs?|helps?|shows?|remains?|cancels?|completed|confirmed|rejected|accepted|released|failed|closed|cancelled|approved|created|changed|moved|tested|displayed|explained|stated|fell|rose|est|sont|était|étaient|été|sera|seront|doit|doivent|peut|peuvent|améliore|améliorent|réduit|réduisent|permet|permettent|comprend|comprennent|présente|présentent|concerne|concernent|validé|évalue|évaluent|prévoit|vise|reste)(?=$|[^a-zà-ÿ])/i;
const SUMMARY_INCOMPLETE_WORDS = new Set(
  'to of for with and or on because the a an our my your own another pour de du des avec et ou le la les un une à'.split(' '));

function incompleteSummaryEnding(text) {
  return SUMMARY_INCOMPLETE_WORDS.has(text.slice(text.lastIndexOf(' ') + 1).toLowerCase());
}

function summaryKey(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\wÀ-ÿ]+/g, ' ').trim();
}

export function summaryExclusions(indexes, tasks) {
  const excluded = indexes.filter(Boolean).flatMap(item => [
    ...(item.headings || []), ...(item.dateTitles || []),
    ...(item.referenceLines || []).map(reference => ({
      page: reference.page, text: reference.text.replace(/\s*#.*$/, ''),
    })),
  ]).concat(tasks.map(task => ({page: task.page0, text: task.title})));
  return [...new Map(excluded.map(item => [JSON.stringify([item.page, summaryKey(item.text)]), item])).values()];
}

export function summarizePages(pages, exclusions = []) {
  const candidates = [];
  const seen = new Set();
  const excluded = new Map();
  for (const item of exclusions) {
    if (!excluded.has(item.page)) excluded.set(item.page, new Set());
    excluded.get(item.page).add(summaryKey(item.text));
    for (const part of item.text.replace(/([.!?。！？])(?=\s|$)/g, '$1\n').split(/\r?\n/)) {
      excluded.get(item.page).add(summaryKey(part));
    }
  }
  let limited = false;
  for (let p = 0; p < pages.length; p++) {
    const {page, text} = pages[p];
    const passages = [];
    const band = Math.min(4, Math.floor(p * 5 / Math.max(1, pages.length)));
    const excludedPage = excluded.get(page);
    const paragraphs = [];
    let pending = '';
    let previousLine = '';
    for (const line of String(text).replace(/[^\S\n]+/g, ' ').split('\n')) {
      const clean = line.trim();
      if (!clean || excludedPage?.has(summaryKey(clean)) ||
          /#(?:\s*\d+|\s*$)|^\s*(?:[-*]\s*)?(?:\[[ xX✓]\]|[☐☑☒✓✔])/u.test(clean) ||
          /^(?:ref(?:erence)?|référence)\s+[\w.-]*\d[\w.-]*[.!]?$/i.test(clean)) {
        if (pending) paragraphs.push(pending);
        pending = '';
        previousLine = '';
        continue;
      }
      if (pending && !/[.!?。！？]$/.test(previousLine) &&
          (/^[a-zà-ÿ]/u.test(clean) || incompleteSummaryEnding(previousLine)) &&
          !/^[-*•→]/u.test(clean)) pending += ` ${clean}`;
      else {
        if (pending) paragraphs.push(pending);
        pending = clean;
      }
      previousLine = clean;
    }
    if (pending) paragraphs.push(pending);
    const normalized = paragraphs.join('\n').replace(/([.!?。！？])(?=\s|$)/g, '$1\n');
    for (const sentence of normalized.split('\n')) {
      const passage = sentence.trim();
      if (!passage || passage.length > 56 * SUMMARY_MAX_LINES || excludedPage?.has(summaryKey(passage))) continue;
      const punctuated = /[.!?。！？]$/.test(passage);
      if (!punctuated && incompleteSummaryEnding(passage)) continue;
      let space = passage.indexOf(' ');
      let wordCount = 1;
      while (space !== -1 && wordCount < 4) {
        wordCount++;
        space = passage.indexOf(' ', space + 1);
      }
      const substantive = wordCount === 4;
      const hasVerb = !substantive && SUMMARY_VERBS.test(passage);
      if (!substantive && !hasVerb) continue;
      const key = passage.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      passages.push({passage, punctuated, hasVerb, key});
    }
    // Spread the bounded budget across the whole note, not just its first pages.
    const quota = Math.floor(600 * (p + 1) / pages.length) - Math.floor(600 * p / pages.length);
    if (passages.length > quota) limited = true;
    const take = Math.min(quota, passages.length);
    for (let i = 0; i < take; i++) {
      const index = passages.length <= quota ? i :
        Math.floor((quota === 1 ? 0.5 : i / (quota - 1)) * (passages.length - 1));
      const {passage, punctuated, hasVerb, key} = passages[index];
      const terms = words(key);
      if (!terms.length) continue;
      const verbal = hasVerb || SUMMARY_VERBS.test(passage);
      let rendered = passage;
      if (!punctuated) {
        if (verbal) rendered = `${passage}.`;
        else {
          const french = /\b(?:le|la|les|des|du|pour|avec|et|une|dans)\b|[éèêàçù]/i.test(passage);
          const fragment = passage.replace(/^[A-ZÀ-Þ](?=[a-zà-ÿ])/, letter => letter.toLowerCase());
          rendered = french ? `La note aborde le thème « ${fragment} ».` : `The note discusses ${fragment}.`;
        }
      }
      candidates.push({page, text: rendered, terms, band, confidence: verbal ? 1 : 0.2});
    }
  }
  const counts = new Map();
  for (const candidate of candidates) {
    for (const word of candidate.terms) counts.set(word, (counts.get(word) || 0) + 1);
  }
  const weights = counts;
  for (const [term, count] of counts) weights.set(term, Math.log1p(count));
  const ranked = candidates;
  for (let index = 0; index < ranked.length; index++) {
    const candidate = ranked[index];
    const minNeeded = Math.ceil(candidate.text.length / 56);
    candidate.index = index;
    candidate.selected = false;
    candidate.needed = 0;
    candidate.cost = 0;
    candidate.minNeeded = minNeeded;
    candidate.minCost = Math.sqrt(minNeeded);
    candidate.novel = candidate.terms.length;
    candidate.score = candidate.terms.reduce((sum, word) => sum + weights.get(word), 0) /
      Math.sqrt(candidate.terms.length);
  }
  const postings = new Map();
  for (const candidate of ranked) {
    for (const term of candidate.terms) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term).push(candidate);
    }
  }
  const covered = new Set();
  const bands = new Set();
  let budget = SUMMARY_MAX_LINES;
  const selected = [];
  while (budget > 0) {
    let best;
    let bestScore = -Infinity;
    for (const candidate of ranked) {
      if (candidate.selected || candidate.minNeeded > budget || candidate.needed > budget) continue;
      const novelty = candidate.novel / candidate.terms.length;
      if (!novelty && bands.has(candidate.band)) continue;
      const weighted = (candidate.score * (0.3 + novelty) + (bands.has(candidate.band) ? 0 : 3)) *
        candidate.confidence;
      // Character count is a lower bound; only contenders need exact wrapping.
      if (weighted / candidate.minCost <= bestScore) continue;
      if (!candidate.needed) {
        candidate.needed = wrapSummary([candidate], 56, SUMMARY_MAX_LINES + 1).length;
        candidate.cost = Math.sqrt(candidate.needed);
      }
      if (candidate.needed > budget) continue;
      const score = weighted / candidate.cost;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best) break;
    best.selected = true;
    selected.push(best);
    for (const term of best.terms) {
      if (!covered.has(term)) {
        covered.add(term);
        for (const candidate of postings.get(term)) candidate.novel--;
      }
    }
    bands.add(best.band);
    budget -= best.needed;
  }
  const sentences = selected.sort((a, b) => a.index - b.index)
    .map(({page, text}) => ({page, text}));
  const synopsis = wholeNoteSynopsis(ranked, weights);
  return {modelVersion: SUMMARY_MODEL_VERSION, sentences, synopsis,
    lines: summaryLines(synopsis ? [{page: sentences[0]?.page || 0, text: synopsis}] : []), limited};
}

function wholeNoteSynopsis(candidates, weights) {
  const prose = candidates.filter(item => {
    if (item.confidence !== 1 ||
        /^[^a-zÀ-ÿ0-9]|^(?:if|need|see|go|check|ask|send|find|try|remember|ensure|never|he|she|they|it)\b|^(?:i(?:['’]ll|\s+(?:will|must|need))\b|we\s+(?:should|must|need)\b)/i.test(item.text) ||
        /\b(?:potentially|possibly|probably)\.$/i.test(item.text)) return false;
    const clause = item.text.replace(/\bin need of\b/gi, '');
    const predicate = SUMMARY_VERBS.exec(clause);
    if (!predicate || /^\s*needs?\b/i.test(predicate[0])) return false;
    const subject = clause.slice(0, predicate.index).trim();
    if (subject.split(/\s+/).length > 8 || /\b(?:if|what|who|how|whether|why)\b/i.test(subject) ||
        (/\b(?:i|we|you|he|she|they|it)\b/i.test(subject) && !/^(?:i|we)$/i.test(subject))) return false;
    return /^(?:i|we|je|nous)$/i.test(subject) || /^[A-Z]{2,}$/.test(subject) ||
      words(subject).some(word => word.length >= 3);
  });
  if (!prose.length) return '';
  const french = prose.filter(item => /\b(?:le|la|les|des|du|pour|avec|et|une|dans|est|sont)\b|[éèêàçù]/i.test(item.text))
    .length > prose.length / 2;
  const connectors = new Set(('i we you he she they them my our your its own if then also still all ' +
    'these those about between through into after before other people most more less ' +
    'particular current final first last following normal only new existing ' +
    'je tu mon ma mes notre nos leur leurs aussi encore tous tout plus moins autre autres').split(' '));
  const topics = new Map();
  for (const sentence of prose) {
    const tokens = sentence.text.toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ0-9'-]*/g) || [];
    for (let i = 1; i < tokens.length; i++) {
      const pair = tokens.slice(i - 1, i + 1);
      if (pair.some(word => word.length < 2 || COMMON_WORDS.has(word) || connectors.has(word) || SUMMARY_VERBS.test(word))) continue;
      const topic = pair.join(' ');
      if (!topics.has(topic)) topics.set(topic, {pages: new Set(), terms: pair});
      topics.get(topic).pages.add(sentence.page);
    }
  }
  const themes = [];
  const themeTerms = new Set();
  const recurring = [...topics].filter(([, topic]) => topic.pages.size >= 2)
    .sort((a, b) => b[1].pages.size - a[1].pages.size ||
      b[1].terms.reduce((sum, term) => sum + (weights.get(term) || 0), 0) -
      a[1].terms.reduce((sum, term) => sum + (weights.get(term) || 0), 0));
  for (const [topic, data] of recurring) {
    if (data.terms.some(term => themeTerms.has(term))) continue;
    themes.push(topic);
    data.terms.forEach(term => themeTerms.add(term));
    if (themes.length === 3) break;
  }
  if (!themes.length) {
    const terms = new Map();
    for (const sentence of prose) {
      for (const term of sentence.terms) {
        if (term.length < 3 || /^\d/.test(term) || connectors.has(term) || SUMMARY_VERBS.test(term)) continue;
        if (!terms.has(term)) terms.set(term, new Set());
        terms.get(term).add(sentence.page);
      }
    }
    themes.push(...[...terms].filter(([, pages]) => pages.size >= 2)
      .sort((a, b) => b[1].size - a[1].size || (weights.get(b[0]) || 0) - (weights.get(a[0]) || 0))
      .slice(0, 3).map(([term]) => term));
  }
  const joined = themes.length < 2 ? themes[0] : `${themes.slice(0, -1).join(', ')} ${french ? 'et' : 'and'} ${themes[themes.length - 1]}`;
  const introduction = themes.length
    ? `${french ? 'Cette note explore' : 'This note explores'} ${joined}.`
    : french ? 'Cette note rassemble les enjeux et les observations de son auteur.' :
      'This note brings together its author’s observations and concerns.';
  const eligible = prose.slice().sort((a, b) => b.score / Math.sqrt(a.minNeeded) - a.score / Math.sqrt(b.minNeeded));
  const selected = [];
  const bands = new Set();
  const covered = new Set();
  for (const candidate of eligible) {
    if (bands.has(candidate.band)) continue;
    if (wrapSummary([{page: 0, text: [introduction, ...selected.map(item => item.text), candidate.text].join(' ')}], 56, 16).length > 15) continue;
    selected.push(candidate);
    bands.add(candidate.band);
    candidate.terms.forEach(term => covered.add(term));
  }
  for (const candidate of eligible) {
    if (selected.length >= 9) break;
    if (selected.includes(candidate) || !candidate.terms.some(term => !covered.has(term))) continue;
    if (wrapSummary([{page: 0, text: [introduction, ...selected.map(item => item.text), candidate.text].join(' ')}], 56, 16).length > 15) continue;
    selected.push(candidate);
    candidate.terms.forEach(term => covered.add(term));
  }
  if (!selected.length) return eligible[0].text;
  const chosen = [];
  for (const item of selected.sort((a, b) => a.index - b.index)) {
    const text = item.text
      .replace(/[←→↗↘↳⇒◦]/g, ' ')
      .replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1')
      .replace(/^I(?:['’]ll| will)\b/i, 'The author will')
      .replace(/^I am\b/i, 'The author is')
      .replace(/^I have\b/i, 'The author has')
      .replace(/^I (?=(?:can|could|must|should|would|was)\b)/i, 'The author ')
      .replace(/^We are\b/i, 'The team is')
      .replace(/^We were\b/i, 'The team was')
      .replace(/^We have\b/i, 'The team has')
      .replace(/^We (?=(?:will|can|could|must|should|would)\b)/i, 'The team ')
      .replace(/^My\b/i, 'The author’s')
      .replace(/\bour\b/gi, 'the team’s')
      .replace(/^Je suis\b/i, "L'auteur est")
      .replace(/^J['’]ai\b/i, "L'auteur a")
      .replace(/^Nous avons\b/i, "L'équipe a")
      .replace(/^Nous sommes\b/i, "L'équipe est")
      .replace(/^Nous devons\b/i, "L'équipe doit")
      .replace(/^Nous pouvons\b/i, "L'équipe peut");
    chosen.push(text);
  }
  // Keep complete sentences and coverage of both ends, rather than clipping a paragraph.
  while (chosen.length > 1 && wrapSummary([{page: 0, text: [introduction, ...chosen].join(' ')}], 56, 16).length > 15) {
    chosen.splice(Math.floor(chosen.length / 2), 1);
  }
  if (chosen.length === 1 && wrapSummary([{page: 0, text: `${introduction} ${chosen[0]}`}], 56, 16).length > 15) {
    return chosen[0];
  }
  return chosen.length ? [introduction, ...chosen].join(' ') : '';
}

export function summaryLines(sentences, width = 56) {
  if (!Number.isInteger(width) || width < 1) throw new Error('Invalid summary line width');
  return wrapSummary(sentences, width, SUMMARY_MAX_LINES);
}

function wrapSummary(sentences, width, maxLines) {
  const lines = [];
  for (const sentence of sentences) {
    let remaining = sentence.text.trim();
    while (remaining && lines.length < maxLines) {
      let end = remaining.length <= width ? remaining.length : remaining.lastIndexOf(' ', width);
      if (end < 1) end = Math.min(width, remaining.length);
      lines.push({page: sentence.page, text: remaining.slice(0, end)});
      remaining = remaining.slice(end).trimStart();
    }
    if (lines.length === maxLines) break;
  }
  return lines;
}

export function deriveDigest(digest, corrections = [], dateCorrections = [], dateFormat = 'DD/MM/YYYY') {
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
      const proposal = possibleDateFromLine(line.text, dateFormat);
      const corrected = confirmed.get(JSON.stringify([line.page, line.y, line.text]));
      if (proposal && corrected === proposal.text) {
        confirmedDates.push({page: line.page, y: line.y, source: line.text, ...proposal});
        return {...line, text: corrected};
      }
      if (proposal) possibleDates.push({page: line.page, y: line.y, source: line.text, ...proposal});
      return line;
    });
    dateData.recentDates = recentDates(digest.indexVersion >= 3
      ? lines.filter(line => line.boxed && dateFromLine(line.text, true, dateFormat)) : lines, digest.dateTitles, dateFormat);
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

export function mergeIndexCheckpoint(indexed, checkpoint) {
  if (!checkpoint) return indexed;
  if (!indexed) return checkpoint;
  const merged = {...indexed, ...checkpoint};
  for (const key of ['pages', 'headings', 'dateLines', 'dateTitles', 'referenceLines', 'warnings']) {
    merged[key] = [...(checkpoint[key] || []), ...(indexed[key] || []).filter(item =>
      item.page >= checkpoint.pages.length && item.page < checkpoint.totalPages)];
  }
  return merged;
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
        Array.isArray(item.parts) && item.parts.every(part => typeof part === 'string')) ||
      (checkpoint.noteAnchor != null && !validNoteAnchor(checkpoint.noteAnchor))) {
    throw new Error('Invalid ProducteeV scan checkpoint; use Refresh index to restart.');
  }
}

function validNoteAnchor(anchor) {
  return anchor && typeof anchor.length === 'string' && /^[1-9]\d{0,9}$/.test(anchor.length) &&
    Number(anchor.length) <= 4294967295 && typeof anchor.digest === 'string' && /^[0-9a-f]{64}$/.test(anchor.digest);
}

function validSnapshotProof(proof, anchors) {
  return !!proof && Number.isInteger(proof.pageCount) && proof.pageCount >= 0 && Array.isArray(proof.results) &&
    proof.results.length === anchors && (proof.anchor == null || validNoteAnchor(proof.anchor)) &&
    proof.results.every(item => typeof item?.reason === 'string' && Array.isArray(item.unchangedPages) &&
      item.unchangedPages.every(page => Number.isInteger(page) && page >= 0 && page < proof.pageCount));
}

function pageRecord(source, page) {
  const select = key => source[key].filter(item => item.page === page).map(({page: _page, ...item}) => item);
  return {
    text: source.pages[page].text,
    headings: select('headings'), dateLines: select('dateLines'), dateTitles: select('dateTitles'),
    referenceLines: select('referenceLines'),
    warnings: source.warnings.filter(item => item.page === page).flatMap(item => item.parts),
  };
}

export async function scanNote(path, fileApi, commApi, onProgress, shouldContinue = () => true, onDateRectangles, onSymbols, onWarning, {checkpoint, onCheckpoint, onPageComplete, dateFormat = 'DD/MM/YYYY', onTiming, reusePages} = {}) {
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
  const timing = {fetch: 0, size: 0, detection: 0, ocr: 0, checkpoint: 0, reused: 0};
  const state = () => ({
    headings: headings.slice(), pages: pages.slice(), dateLines: linesForDates.slice(),
    dateTitles: titlesForDates.slice(), referenceLines: referenceLines.slice(),
    warnings: Array.from(issues, ([page, parts]) => ({page, parts: [...parts]})),
  });
  const saveCheckpoint = async () => {
    if (onCheckpoint) {
      const start = Date.now();
      await onCheckpoint({checkpointVersion: 1, indexVersion: 4, detectionVersion: 4, totalPages: count, ...state()});
      timing.checkpoint += Date.now() - start;
    }
  };
  await saveCheckpoint();
  if (onProgress) onProgress(pages.length, count);
  for (let page = pages.length; page < count; page++) {
    if (!shouldContinue()) throw new Error('The note changed while indexing; try again');
    const reused = reusePages?.get(page);
    if (reused) {
      // A verified-unchanged page keeps its earlier results; no fetch or recognition is needed.
      pages.push({page, text: reused.text});
      for (const [target, key] of [[headings, 'headings'], [linesForDates, 'dateLines'],
        [titlesForDates, 'dateTitles'], [referenceLines, 'referenceLines']]) {
        target.push(...reused[key].map(item => ({...item, page})));
      }
      if (reused.warnings.length) issues.set(page, new Set(reused.warnings));
      timing.reused++;
      if (onProgress) onProgress(page + 1, count);
      if (!reusePages.has(page + 1) || (page + 1) % 25 === 0) await saveCheckpoint();
      if (onTiming && page + 1 === count) onTiming(page + 1, {...timing});
      continue;
    }
    let start = Date.now();
    const [elementResponse, titleResponse] = await Promise.allSettled([
      fileApi.getElements(page, path), fileApi.getTitles(path, [page]),
    ]);
    timing.fetch += Date.now() - start;
    if (elementResponse.status === 'rejected') throw elementResponse.reason;
    const elements = result(elementResponse.value, `Page ${page + 1}`);
    if (!Array.isArray(elements)) throw new Error(`Invalid elements on page ${page + 1}`);
    try {
      if (titleResponse.status === 'rejected') throw titleResponse.reason;
      const titles = result(titleResponse.value, `Titles on page ${page + 1}`);
      if (!Array.isArray(titles)) throw new Error(`Invalid titles on page ${page + 1}`);
      let strokes = elements.filter(element => element && element.type === 0);
      const textBoxes = elements
        .filter(element => element && element.type === 500 && typeof element.textBox?.textContentFull === 'string')
        .map(element => element.textBox.textContentFull);
      let size;
      if (strokes.length || textBoxes.length || elements.some(element => element?.type === 700)) {
        start = Date.now();
        size = result(await fileApi.getPageSize(path, page), `Page size ${page + 1}`);
        timing.size += Date.now() - start;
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
          const ocrStart = Date.now();
          response = await commApi.recognizeElements(selected, size);
          timing.ocr += Date.now() - ocrStart;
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
      const pointsCache = new Map();
      const protectedNums = new Set(titles.flatMap(title => title?.controlTrailNums || []));
      start = Date.now();
      const rectangles = size ? await dateRectangles(elements.filter(element => !protectedNums.has(element?.numInPage)),
        size, message => warn(`date borders: ${message}`), pointsCache) : [];
      const symbols = size ? await pageSymbols(elements, size, protectedNums, message => warn(`symbols: ${message}`), pointsCache) : {hashes: [], squares: []};
      timing.detection += Date.now() - start;
      const outlines = new Set(rectangles.flatMap(rectangle => rectangle.elements || [rectangle.element]));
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
      if (symbols.squares.length && onSymbols) await onSymbols(page, {squares: symbols.squares, hashes: []});
      for (const title of titles.filter(item => item && item.style >= 1 && item.style <= 4)) {
        const nums = new Set(title.controlTrailNums || []);
        const titleStrokes = strokes.filter(stroke => nums.has(stroke.numInPage));
        let titleEntries = positioned.filter(item => nums.has(item.element.numInPage));
        if (!nums.size && [title.X, title.Y, title.width, title.height].every(Number.isFinite) &&
            title.width > 0 && title.height > 0) {
          titleEntries = positioned.filter(({box}) => {
            return box && box.x1 >= title.X - 1 && box.y1 >= title.Y - 1 &&
              box.x2 <= title.X + title.width + 1 && box.y2 <= title.Y + title.height + 1;
          });
        }
        if (!titleEntries.length && !titleStrokes.length) {
          warn('titles');
          if (Number.isFinite(title.Y)) titlesForDates.push({page, y: title.Y, text: ''});
          continue;
        }
        const recognizedTitle = titleEntries.length ? await readEntries(titleEntries, 'titles') :
          await recognise(titleStrokes, 'titles');
        const titleText = (recognizedTitle || '').replace(/\s+/g, ' ').trim();
        if (!titleText) {
          warn('titles');
          if (Number.isFinite(title.Y)) titlesForDates.push({page, y: title.Y, text: ''});
          continue;
        }
        if (title.style === 1) headings.push({page, text: titleText});
        if (Number.isFinite(title.Y)) titlesForDates.push({page, x: title.X, y: title.Y,
          width: title.width, height: title.height, text: titleText});
      }
      for (const rectangle of rectangles) {
        const {box} = rectangle;
        const inside = positioned.filter(item =>
          item.box.x1 >= box.x1 - 5 && item.box.x2 <= box.x2 + 5 &&
          item.box.y1 >= box.y1 - 5 && item.box.y2 <= box.y2 + 5);
        const dateText = await readEntries(inside, 'boxed dates');
        if (dateText) {
          linesForDates.push({page, x: (box.x1 + box.x2) / 2, y: box.y1, text: dateText, boxed: true});
          if (dateFromLine(dateText, true, dateFormat) &&
              (rectangle.elements || [rectangle.element]).every(element => !protectedNums.has(element.numInPage))) {
            datesToStraighten.push(rectangle);
          }
        }
      }
      if (datesToStraighten.length && onDateRectangles) await onDateRectangles(page, datesToStraighten);
      const confirmedHashes = [];
      for (const hash of symbols.hashes) {
        const inline = positioned.filter(item => {
          return item.box.y2 >= hash.box.y1 - 15 && item.box.y1 <= hash.box.y2 + 15;
        });
        const previousHash = symbols.hashes.filter(other => other !== hash && other.box.x2 < hash.box.x1 &&
          other.box.y1 <= hash.box.y2 + 15 && other.box.y2 >= hash.box.y1 - 15)
          .reduce((left, other) => Math.max(left, other.box.x2), -Infinity);
        const label = await readEntries(inline.filter(item => item.box.x2 < hash.box.x1 - 3 &&
          item.box.x1 > previousHash), 'references');
        if (!label) continue;
        const right = inline.filter(item => item.box.x1 > hash.box.x2);
        const nearby = right.length && Math.min(...right.map(item => item.box.x1)) - hash.box.x2 < 100;
        const recognizedRight = nearby ? await readEntries(right, 'references') : '';
        const number = /^(\d{1,20})(?![\d\w])/.exec(recognizedRight);
        const suffix = number?.[1] || '';
        referenceLines.push({page, text: `${label} #${suffix}`});
        confirmedHashes.push(hash);
      }
      if (confirmedHashes.length && onSymbols) await onSymbols(page, {squares: [], hashes: confirmedHashes});
    } finally {
      for (const element of elements) {
        if (element?.uuid) commApi.recycleElement(element.uuid);
      }
    }
    if (!shouldContinue()) throw new Error('The note changed while indexing; try again');
    if (onPageComplete) await onPageComplete(page);
    await saveCheckpoint();
    if (onProgress) onProgress(page + 1, count);
    if (onTiming && ((page + 1) % 20 === 0 || page + 1 === count)) onTiming(page + 1, {...timing});
  }
  return deriveDigest({
    updated: Date.now(),
    indexVersion: 4,
    detectionVersion: 4,
    summaryPages: [],
    ...state(),
  }, [], [], dateFormat);
}

export async function refreshSavedSummary(path, savedOcr, native, assertCurrent, storeSummary, onSummary, {cached, exclusions = []} = {}) {
  await assertCurrent();
  const revision = await native.noteRevision(path);
  const exclusionKey = JSON.stringify(exclusions.map(item => [item.page, summaryKey(item.text)]).sort());
  if (cached?.revision === revision && cached.summary?.modelVersion === SUMMARY_MODEL_VERSION &&
      cached.summary.exclusionKey === exclusionKey) {
    if (!Array.isArray(cached.summary.lines) || cached.summary.lines.length > SUMMARY_MAX_LINES ||
        !cached.summary.lines.every(line => Number.isInteger(line.page) && line.page >= 0 && typeof line.text === 'string')) {
      throw new Error('Invalid cached ProducteeV Summary.');
    }
    await assertCurrent();
    if (revision !== await native.noteRevision(path)) throw new Error('The note changed while reading saved OCR');
    await onSummary(cached.summary);
    return cached.summary;
  }
  const pages = await savedOcr.readPages(path);
  if (!Array.isArray(pages) || !pages.every((page, i) => page?.page === i && typeof page.text === 'string')) {
    throw new Error('Invalid saved Supernote OCR pages');
  }
  await assertCurrent();
  if (revision !== await native.noteRevision(path)) throw new Error('The note changed while reading saved OCR');
  const summary = {...summarizePages(pages, exclusions), exclusionKey};
  await storeSummary(path, summary, revision);
  await assertCurrent();
  await onSummary(summary);
  return summary;
}

export class NoteRevisionChangedError extends Error {
  constructor(stage = 'checking the note') {
    super('The note changed while indexing; try again');
    this.name = 'NoteRevisionChangedError';
    this.stage = stage;
  }
}

export async function scanCurrentNote(path, fileApi, commApi, noteApi, native, activityVersion, onProgress, previous, force = false, onTaskSquares, assertScope = async () => {}, onWarning, {checkpoint, onCheckpoint, contentVersion = () => 0, dateFormat = 'DD/MM/YYYY', checkpointProof, onIncremental = () => {}, onTiming} = {}) {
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
  const proofAvailable = checkpointProof && typeof checkpointProof.captureCheckpointAnchor === 'function' &&
    typeof checkpointProof.compareCheckpointAnchors === 'function';
  let noteAnchor = null;
  const writtenPages = new Set();
  const writingPages = new Set();
  let activePage = -1;
  // Our own geometry writes move the note revision. They are accepted only when the native page
  // comparison proves that, among the pages already processed, only pages we wrote have changed.
  const adoptOwnWrites = async observedRevision => {
    if (!proofAvailable || !noteAnchor || !(writtenPages.size || writingPages.size)) return false;
    let proof;
    try {
      proof = await checkpointProof.compareCheckpointAnchors(path, [noteAnchor]);
    } catch (error) {
      return false;
    }
    // The host may still be persisting the write; only a settled revision can be adopted.
    if (version !== activityVersion() || await native.noteRevision(path) !== observedRevision) return false;
    if (!validSnapshotProof(proof, 1) || !proof.anchor || activePage >= proof.pageCount) return false;
    const unchanged = new Set(proof.results[0].unchangedPages);
    for (let page = 0; page <= activePage; page++) {
      if (!unchanged.has(page) && !writtenPages.has(page) && !writingPages.has(page)) return false;
    }
    noteAnchor = proof.anchor;
    revision = observedRevision;
    return true;
  };
  const checkCurrent = async (stage = 'checking the note') => {
    if (version !== activityVersion() || await currentPath() !== path) {
      throw new Error('The note changed while indexing; try again');
    }
    const currentRevision = await native.noteRevision(path);
    if (version !== activityVersion()) throw new Error('The note changed while indexing; try again');
    if (revision === currentRevision || await adoptOwnWrites(currentRevision)) return;
    throw new NoteRevisionChangedError(stage);
  };
  const reusable = !force && previous?.indexVersion === 4 && previous.detectionVersion === 4 && previous.revision === revision &&
    Array.isArray(previous.pages);
  let savedCheckpoint = !force && checkpoint?.revision === revision && checkpoint.detectionVersion === 4 ? checkpoint : null;
  noteAnchor = savedCheckpoint?.noteAnchor || (reusable && previous.noteAnchor) || null;
  if (noteAnchor && !validNoteAnchor(noteAnchor)) throw new Error('Invalid ProducteeV note checkpoint anchor.');
  let reusePages;
  if (!force && !reusable && !savedCheckpoint && proofAvailable) {
    // Newest results first: a partial checkpoint is fresher than the last complete index.
    const candidates = [];
    if (checkpoint?.detectionVersion === 4 && checkpoint.noteAnchor) candidates.push(checkpoint);
    if (previous?.indexVersion === 4 && previous.detectionVersion === 4 && previous.noteAnchor &&
        Array.isArray(previous.pages)) {
      candidates.push({...previous, checkpointVersion: 1, totalPages: previous.pages.length});
    }
    for (const candidate of candidates) {
      validateCheckpoint(candidate);
    }
    if (candidates.length) {
      let proof;
      try {
        // One snapshot supplies both the reuse decision and the next baseline anchor.
        proof = await checkpointProof.compareCheckpointAnchors(path, candidates.map(candidate => candidate.noteAnchor));
      } catch (error) {
        onIncremental(`Incremental reuse unavailable: ${error && error.message}`);
      }
      await checkCurrent('checking incremental progress');
      if (proof) {
        if (!validSnapshotProof(proof, candidates.length)) throw new Error('Invalid ProducteeV note checkpoint proof.');
        if (!proof.anchor) onIncremental('Note format does not support incremental checkpoint proof');
        else {
          noteAnchor = proof.anchor;
          const unchanged = new Map();
          candidates.forEach((candidate, i) => {
            for (const page of proof.results[i].unchangedPages) {
              if (page < candidate.pages.length && !unchanged.has(page)) unchanged.set(page, pageRecord(candidate, page));
            }
          });
          onIncremental(`${proof.results.map(item => item.reason).join('; ')}; reusing ${unchanged.size} of ${proof.pageCount} pages`);
          if (unchanged.size) reusePages = unchanged;
        }
      }
    }
  }
  if (proofAvailable && !noteAnchor) {
    noteAnchor = await checkpointProof.captureCheckpointAnchor(path);
    await checkCurrent('capturing incremental progress');
    if (noteAnchor && !validNoteAnchor(noteAnchor)) throw new Error('Invalid ProducteeV note checkpoint anchor.');
    if (!noteAnchor) onIncremental('Note format does not support incremental checkpoint proof');
  }
  let geometryChanged = false;
  const updateCheckpointRevision = async () => {
    // A concurrent pen edit must not make earlier page recognition look current.
    if (inkVersion !== contentVersion()) throw new Error('The note changed while saving geometry; try again');
    if (savedCheckpoint && onCheckpoint) {
      savedCheckpoint = {...savedCheckpoint, revision, ...(noteAnchor ? {noteAnchor} : {})};
      await onCheckpoint(savedCheckpoint);
    }
  };
  const digest = reusable ? deriveDigest(previous, previous.corrections || [], previous.dateCorrections || [], dateFormat) :
    await scanNote(path, fileApi, commApi, onProgress, () => version === activityVersion(), async (page, rectangles) => {
      activePage = page;
      writingPages.add(page);
      try {
        if (await straightenDateRectangles(rectangles, page, commApi,
          () => checkCurrent('processing date geometry'))) {
          geometryChanged = true;
          writtenPages.add(page);
        }
      } finally {
        writingPages.delete(page);
      }
    }, async (page, symbols) => {
      activePage = page;
      const changes = [...symbols.hashes, ...symbols.squares].flatMap(symbol => symbol.changes);
      if (changes.length) {
        writingPages.add(page);
        try {
          await replaceGeometries(changes, page, commApi, () => checkCurrent('processing symbol geometry'));
          if (version !== activityVersion() || await currentPath() !== path) {
            throw new Error('The note changed while straightening note symbols');
          }
          geometryChanged = true;
          writtenPages.add(page);
        } finally {
          writingPages.delete(page);
        }
      }
      if (onTaskSquares && symbols.squares.length) {
        await checkCurrent('reconciling task squares');
        await onTaskSquares(page, symbols.squares);
      }
    }, onWarning, {
      checkpoint: savedCheckpoint,
      dateFormat,
      onTiming,
      reusePages,
      onPageComplete: async page => {
        activePage = Math.max(activePage, page);
        if (!geometryChanged) return;
        await checkCurrent('saving page geometry');
        if (result(await noteApi.saveCurrentNote(), 'Save page geometry') !== true) {
          throw new Error('Could not save the straightened page geometry');
        }
        const saved = await native.noteRevision(path);
        if (noteAnchor) {
          if (saved !== revision && !(await adoptOwnWrites(saved))) throw new NoteRevisionChangedError('saving page geometry');
        } else revision = saved;
        await updateCheckpointRevision();
        geometryChanged = false;
      },
      onCheckpoint: async snapshot => {
        activePage = Math.max(activePage, snapshot.pages.length - 1);
        await checkCurrent('saving a scan checkpoint');
        savedCheckpoint = {...snapshot, revision, ...(noteAnchor ? {noteAnchor} : {})};
        if (onCheckpoint) await onCheckpoint(savedCheckpoint);
      },
    });
  await checkCurrent('completing the index');
  return {...digest, revision, ...(noteAnchor ? {noteAnchor} : {})};
}
