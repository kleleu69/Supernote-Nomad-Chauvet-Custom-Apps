const mockReadText = jest.fn();
const mockWriteText = jest.fn();

jest.mock('react-native', () => ({
  NativeModules: {BoxTodoNative: {readText: (...args) => mockReadText(...args), writeText: (...args) => mockWriteText(...args)}},
}));

beforeEach(() => {
  jest.resetModules();
  mockReadText.mockReset();
  mockWriteText.mockReset();
});

test('a failed write does not mark a task done in the cached state', async () => {
  mockReadText.mockResolvedValue(JSON.stringify({tasks: [{taskId: '1', status: 'open'}]}));
  mockWriteText.mockRejectedValue(new Error('disk full'));
  const {loadState, updateState} = require('../src/store');
  await expect(updateState(s => {
    s.tasks[0].status = 'done';
    return true;
  })).rejects.toThrow('disk full');
  expect((await loadState()).tasks[0].status).toBe('open');
});

test('invalid saved state is reported instead of replaced with an empty list', async () => {
  mockReadText.mockResolvedValue('{broken');
  const {loadState} = require('../src/store');
  await expect(loadState()).rejects.toThrow();
});
