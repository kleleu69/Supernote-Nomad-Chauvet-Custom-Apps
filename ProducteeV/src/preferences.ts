import {NativeModules} from 'react-native';
import {DATE_FORMATS} from './dates';

export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD-MM-YYYY';

export function isDateFormat(value: string): value is DateFormat {
  return DATE_FORMATS.includes(value);
}

export type PanelView = 'home' | 'tasks' | 'dates' | 'references' | 'summary';

const path = '/storage/emulated/0/MyStyle/producteev-preferences.json';
const storage: {
  readText: (file: string) => Promise<string | null>;
  writeText: (file: string, text: string) => Promise<boolean>;
} = NativeModules.BoxTodoNative;
let writes = Promise.resolve();

type Preferences = {lastFeature?: PanelView; summaryIntoDigest?: boolean; dateFormat?: DateFormat; [key: string]: unknown};

async function readPreferences(): Promise<Preferences> {
  const text = await storage.readText(path);
  if (text === null) return {};
  const saved: unknown = JSON.parse(text);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    throw new Error('Invalid saved ProducteeV preferences.');
  }
  if ('lastFeature' in saved && (typeof saved.lastFeature !== 'string' ||
      !['home', 'tasks', 'references', 'summary', 'dates'].includes(saved.lastFeature))) {
    throw new Error('Invalid saved ProducteeV feature.');
  }
  if ('summaryIntoDigest' in saved && typeof saved.summaryIntoDigest !== 'boolean') {
    throw new Error('Invalid saved Summary into digest option.');
  }
  if ('dateFormat' in saved && (typeof saved.dateFormat !== 'string' || !DATE_FORMATS.includes(saved.dateFormat))) {
    throw new Error('Invalid saved ProducteeV date format.');
  }
  return saved as Preferences;
}

export async function loadLastFeature(): Promise<PanelView> {
  await writes;
  return (await readPreferences()).lastFeature ?? 'tasks';
}

export async function loadSummaryIntoDigest(): Promise<boolean> {
  await writes;
  return (await readPreferences()).summaryIntoDigest ?? true;
}

export async function loadDateFormat(): Promise<DateFormat> {
  await writes;
  return (await readPreferences()).dateFormat ?? 'DD/MM/YYYY';
}

export function saveDateFormat(dateFormat: DateFormat): Promise<void> {
  if (!DATE_FORMATS.includes(dateFormat)) return Promise.reject(new Error('Invalid ProducteeV date format.'));
  return savePreferences({dateFormat});
}

function savePreferences(update: Partial<Pick<Preferences, 'lastFeature' | 'summaryIntoDigest' | 'dateFormat'>>): Promise<void> {
  const write = writes.then(async () => {
    const saved = await readPreferences();
    if (await storage.writeText(path, JSON.stringify({...saved, ...update})) !== true) {
      throw new Error('Storage did not confirm the ProducteeV preference was saved.');
    }
  });
  writes = write.catch(() => {});
  return write;
}

export function saveLastFeature(view: PanelView): Promise<void> {
  return savePreferences({lastFeature: view});
}

export function saveSummaryIntoDigest(enabled: boolean): Promise<void> {
  return savePreferences({summaryIntoDigest: enabled});
}
