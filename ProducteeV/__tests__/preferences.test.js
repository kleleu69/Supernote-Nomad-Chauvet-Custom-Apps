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
  for (let i = 0; i < 10 && !finish; i++) await Promise.resolve();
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

test('Summary into digest defaults to ON for upgrades and OFF survives restart and feature changes', async () => {
  const preferences = require('../src/preferences');
  expect(await preferences.loadSummaryIntoDigest()).toBe(true);
  await preferences.saveSummaryIntoDigest(false);
  await preferences.saveLastFeature('summary');
  jest.resetModules();
  const restarted = require('../src/preferences');
  expect(await restarted.loadSummaryIntoDigest()).toBe(false);
  expect(await restarted.loadLastFeature()).toBe('summary');
  expect(JSON.parse(mockText)).toEqual({summaryIntoDigest: false, lastFeature: 'summary'});
});

test('concurrent preference changes preserve each other and unknown settings', async () => {
  mockText = JSON.stringify({lastFeature: 'tasks', futureOption: 7});
  const {saveSummaryIntoDigest, saveLastFeature} = require('../src/preferences');
  await Promise.all([saveSummaryIntoDigest(false), saveLastFeature('dates')]);
  expect(JSON.parse(mockText)).toEqual({lastFeature: 'dates', futureOption: 7, summaryIntoDigest: false});
});

test('invalid digest preferences cannot be overwritten as a successful toggle', async () => {
  mockText = '{"summaryIntoDigest":"off"}';
  const {loadSummaryIntoDigest, saveSummaryIntoDigest} = require('../src/preferences');
  await expect(loadSummaryIntoDigest()).rejects.toThrow('Invalid saved Summary');
  await expect(saveSummaryIntoDigest(false)).rejects.toThrow('Invalid saved Summary');
  expect(mockWriteText).not.toHaveBeenCalled();
});

test('date format defaults to day-first and persists across restart without changing other preferences', async () => {
  mockText = '{"summaryIntoDigest":false,"lastFeature":"references"}';
  const preferences = require('../src/preferences');
  expect(await preferences.loadDateFormat()).toBe('DD/MM/YYYY');
  await preferences.saveDateFormat('MM/DD/YYYY');
  jest.resetModules();
  expect(await require('../src/preferences').loadDateFormat()).toBe('MM/DD/YYYY');
  expect(JSON.parse(mockText)).toEqual({summaryIntoDigest: false, lastFeature: 'references', dateFormat: 'MM/DD/YYYY'});
});

test('invalid saved date formats fail explicitly and are not overwritten', async () => {
  mockText = '{"dateFormat":"unknown"}';
  await expect(require('../src/preferences').loadDateFormat()).rejects.toThrow('Invalid saved ProducteeV date format');
  expect(mockWriteText).not.toHaveBeenCalled();
});
