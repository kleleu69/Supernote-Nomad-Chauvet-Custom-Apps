import {NativeModules} from 'react-native';
import {PluginCommAPI} from 'sn-plugin-lib';
import {assertActiveNote, getActiveNote, NoteContextChangedError} from '../src/noteContext';

jest.mock('react-native', () => ({
  NativeModules: {FloatingLauncher: {getNoteContext: jest.fn()}},
}));
jest.mock('sn-plugin-lib', () => ({
  PluginCommAPI: {getCurrentFilePath: jest.fn()},
}));

beforeEach(() => {
  jest.resetAllMocks();
  NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: true, revision: 1});
  PluginCommAPI.getCurrentFilePath.mockResolvedValue({success: true, result: '/Note/a.note'});
});

test('a cached note path cannot activate ProducteeV outside the foreground note editor', async () => {
  NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: false, revision: 2});
  expect(await getActiveNote()).toBeNull();
  expect(PluginCommAPI.getCurrentFilePath).not.toHaveBeenCalled();
});

test('leaving Notes during the SDK lookup discards its stale path', async () => {
  NativeModules.FloatingLauncher.getNoteContext
    .mockResolvedValueOnce({active: true, revision: 1})
    .mockResolvedValueOnce({active: false, revision: 2});
  expect(await getActiveNote()).toBeNull();
});

test('switching notes or leaving and returning to the same note invalidates pending work', async () => {
  const captured = await getActiveNote();
  PluginCommAPI.getCurrentFilePath.mockResolvedValue({success: true, result: '/Note/b.note'});
  await expect(assertActiveNote(captured)).rejects.toBeInstanceOf(NoteContextChangedError);
  PluginCommAPI.getCurrentFilePath.mockResolvedValue({success: true, result: '/Note/a.note'});
  NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: true, revision: 3});
  await expect(assertActiveNote(captured)).rejects.toBeInstanceOf(NoteContextChangedError);
});
