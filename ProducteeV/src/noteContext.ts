import {NativeModules} from 'react-native';
import {PluginCommAPI} from 'sn-plugin-lib';

type NativeNoteScope = {active: boolean; revision: number};
type NoteContextModule = {getNoteContext(): Promise<NativeNoteScope>};
export type ActiveNote = {path: string; revision: number};

export class NoteContextChangedError extends Error {
  constructor() {
    super('The active note changed; ProducteeV stopped the previous operation.');
    this.name = 'NoteContextChangedError';
  }
}

async function scope(): Promise<NativeNoteScope> {
  const native: NoteContextModule | undefined = NativeModules.FloatingLauncher;
  if (!native?.getNoteContext) throw new Error('Foreground Notes verification is unavailable in this build.');
  const value = await native.getNoteContext();
  if (!value || typeof value.active !== 'boolean' || !Number.isSafeInteger(value.revision)) {
    throw new Error('Invalid foreground Notes context.');
  }
  return value;
}

export async function getActiveNote(): Promise<ActiveNote | null> {
  const before = await scope();
  if (!before.active) return null;
  const response: unknown = await PluginCommAPI.getCurrentFilePath();
  const after = await scope();
  if (!after.active || before.revision !== after.revision) return null;
  if (!response || typeof response !== 'object' || !('success' in response) ||
      response.success !== true || !('result' in response)) {
    throw new Error('Could not identify the active note.');
  }
  return typeof response.result === 'string' && /\.note$/i.test(response.result)
    ? {path: response.result, revision: after.revision} : null;
}

export async function assertNoteScope(note: ActiveNote): Promise<void> {
  const current = await scope();
  if (!current.active || current.revision !== note.revision) throw new NoteContextChangedError();
}

export async function assertActiveNote(note: ActiveNote): Promise<void> {
  const current = await getActiveNote();
  if (!current || current.path !== note.path || current.revision !== note.revision) {
    throw new NoteContextChangedError();
  }
}
