let mockText;
const mockReadText = jest.fn(async () => mockText);
const mockWriteText = jest.fn(async (_path, text) => { mockText = text; return true; });

jest.mock('react-native', () => ({
  NativeModules: {
    BoxTodoNative: {
      readText: (...args) => mockReadText(...args),
      writeText: (...args) => mockWriteText(...args),
    },
  },
}));

beforeEach(() => {
  jest.resetModules();
  mockText = null;
  mockReadText.mockClear();
  mockWriteText.mockClear();
});

test('last feature survives a plugin restart without changing tasks or indexes', async () => {
  const preferences = require('../src/preferences');
  expect(await preferences.loadLastFeature()).toBe('tasks');
  await preferences.saveLastFeature('references');
  jest.resetModules();
  expect(await require('../src/preferences').loadLastFeature()).toBe('references');
  expect(mockWriteText).toHaveBeenCalledWith(
    '/storage/emulated/0/MyStyle/producteev-preferences.json',
    JSON.stringify({lastFeature: 'references'}),
  );
  expect(mockWriteText).toHaveBeenCalledTimes(1);
});

test('rapid feature selections are saved in order', async () => {
  let finish;
  mockWriteText.mockImplementationOnce(async (_path, text) => {
    await new Promise(resolve => { finish = resolve; });
    mockText = text;
    return true;
  });
  const {loadLastFeature, saveLastFeature} = require('../src/preferences');
  const first = saveLastFeature('tasks');
  const last = saveLastFeature('dates');
  await Promise.resolve();
  expect(mockWriteText).toHaveBeenCalledTimes(1);
  finish();
  await Promise.all([first, last]);
  expect(await loadLastFeature()).toBe('dates');
});

test('failed preference writes are reported and do not prevent later selections being saved', async () => {
  mockWriteText.mockRejectedValueOnce(new Error('disk full'));
  const {loadLastFeature, saveLastFeature} = require('../src/preferences');
  await expect(saveLastFeature('tasks')).rejects.toThrow('disk full');
  await saveLastFeature('summary');
  expect(await loadLastFeature()).toBe('summary');
});

test.each(['{broken', '[]', '{"lastFeature":"unknown"}'])('invalid saved preference is reported, not overwritten: %s', async text => {
  mockText = text;
  await expect(require('../src/preferences').loadLastFeature()).rejects.toThrow();
  expect(mockWriteText).not.toHaveBeenCalled();
});
