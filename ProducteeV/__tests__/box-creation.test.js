const mockState = {tasks: []};
const mockPenListeners = {};
const mockSetLassoStrokeLink = jest.fn();
const mockDigestScheduler = {};
const mockScanDigest = jest.fn().mockResolvedValue({});
const mockSaveDigest = jest.fn().mockResolvedValue();
const mockNative = {
  appendLog: jest.fn().mockResolvedValue(true),
  noteIds: jest.fn().mockResolvedValue({fileId: 'file', pageId: 'page'}),
  createTask: jest.fn().mockResolvedValue('test-task'),
  getTasks: jest.fn().mockResolvedValue([]),
  startTaskObserver: jest.fn().mockResolvedValue(true),
};

jest.mock('react-native', () => ({
  AppRegistry: {registerComponent: jest.fn()},
  DeviceEventEmitter: {addListener: jest.fn(), emit: jest.fn()},
  Image: {resolveAssetSource: () => ({uri: 'icon'})},
  NativeModules: {BoxTodoNative: mockNative},
  ToastAndroid: {LONG: 1, show: jest.fn()},
  TurboModuleRegistry: {get: () => ({recycleElement: jest.fn()})},
}));
jest.mock('../App', () => () => null);
jest.mock('../src/store', () => ({
  loadState: async () => mockState,
  updateState: async fn => {
    await fn(mockState);
    return mockState;
  },
}));
jest.mock('../src/digests', () => ({
  createIdleScheduler: callback => {
    mockDigestScheduler.run = callback;
    return jest.fn();
  },
  scanCurrentNote: mockScanDigest,
}));
jest.mock('../src/digestStore', () => ({saveDigest: mockSaveDigest}));
jest.mock('sn-plugin-lib', () => ({
  PluginManager: {
    init: jest.fn(),
    hasPermission: jest.fn().mockResolvedValue(1),
    registerEventListener: (event, type, listener) => { mockPenListeners[event] = listener; },
    registerButton: jest.fn(),
    registerButtonListener: jest.fn(),
  },
  PluginCommAPI: {
    getCurrentFilePath: jest.fn().mockResolvedValue({success: true, result: '/Note/test.note'}),
    getCurrentPageNum: jest.fn().mockResolvedValue({success: true, result: 0}),
    getPageDisplaySize: jest.fn().mockResolvedValue({success: true, result: {width: 1404, height: 1872}}),
    lassoElements: jest.fn().mockResolvedValue({success: true, result: true}),
    getLassoElements: jest.fn().mockResolvedValue({success: true, result: [{type: 0}]}),
    recognizeElements: jest.fn().mockResolvedValue({success: true, result: 'PEN TEST'}),
    setLassoBoxState: jest.fn().mockResolvedValue({success: true, result: true}),
  },
  PluginFileAPI: {},
  PluginNoteAPI: {setLassoStrokeLink: mockSetLassoStrokeLink},
  NativeUIUtils: {},
}));

test('creating a box task leaves the square unlinked and retains its note backlink', async () => {
  require('../index');
  mockPenListeners.event_pen_up.onMsg([{
    type: 700,
    geometry: {
      type: 'GEO_polygon',
      points: [{x: 550, y: 700}, {x: 590, y: 700}, {x: 590, y: 740}, {x: 550, y: 740}],
    },
  }]);

  for (let i = 0; i < 30 && mockState.tasks.length === 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(mockState.tasks).toHaveLength(1);
  expect(mockState.tasks[0]).toMatchObject({
    taskId: 'test-task', title: 'PEN TEST', path: '/Note/test.note', page0: 0, linked: false,
  });
  expect(JSON.parse(mockNative.createTask.mock.calls[0][2])).toMatchObject({
    filePath: '/Note/test.note', page: 1,
  });
  expect(mockSetLassoStrokeLink).not.toHaveBeenCalled();
});

test('a failed index can retry immediately, but a successful index is throttled', async () => {
  mockScanDigest.mockRejectedValueOnce(new Error('note changed'));
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(1);
  expect(mockSaveDigest).not.toHaveBeenCalled();

  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(2);
  expect(mockSaveDigest).toHaveBeenCalledTimes(1);

  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(2);
});
