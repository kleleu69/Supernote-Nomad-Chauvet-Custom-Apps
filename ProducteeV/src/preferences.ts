import {NativeModules} from 'react-native';

export type PanelView = 'home' | 'tasks' | 'dates' | 'references' | 'summary';

const path = '/storage/emulated/0/MyStyle/producteev-preferences.json';
const storage: {
  readText: (file: string) => Promise<string | null>;
  writeText: (file: string, text: string) => Promise<boolean>;
} = NativeModules.BoxTodoNative;
let writes = Promise.resolve();

export async function loadLastFeature(): Promise<PanelView> {
  await writes;
  const text = await storage.readText(path);
  if (text === null) {
    return 'tasks';
  }
  const saved: unknown = JSON.parse(text);
  if (saved && typeof saved === 'object' && 'lastFeature' in saved) {
    const view = saved.lastFeature;
    if (view === 'home' || view === 'tasks' || view === 'references' || view === 'summary' || view === 'dates') {
      return view;
    }
  }
  throw new Error('Invalid saved ProducteeV feature. Select a feature to save a new preference.');
}

export function saveLastFeature(view: PanelView): Promise<void> {
  const write = writes.then(async () => {
    if (await storage.writeText(path, JSON.stringify({lastFeature: view})) !== true) {
      throw new Error('Storage did not confirm the ProducteeV preference was saved.');
    }
  });
  writes = write.catch(() => {});
  return write;
}
