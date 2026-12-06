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
jest.mock('../src/features', () => ({GESTURE_TIMING_ENABLED: true}));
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
  ElementDataAccessor: class {
    async size() { return 5; }
    async getRange() {
      return [
        {x: 700, y: 854}, {x: 700, y: 814}, {x: 740, y: 814},
        {x: 740, y: 854}, {x: 700, y: 854},
      ];
    }
  },
  ElementPointDataType: {STROKE_SAMPLE_POINT: 2},
  PluginManager: {
    init: jest.fn(),
    hasPermission: jest.fn().mockResolvedValue(1),
    registerEventListener: (event, type, listener) => { mockPenListeners[event] = listener; },
    registerMotionListener: (type, listener) => { mockPenListeners.motion = listener; },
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
  mockPenListeners.motion.onMsg({toolType: 2, action: 0, x: 550, y: 700, downTime: 100, eventTime: 100});
  mockPenListeners.motion.onMsg({toolType: 2, action: 2, x: 590, y: 740, downTime: 100, eventTime: 200});
  mockPenListeners.motion.onMsg({toolType: 2, action: 1, x: 590, y: 740, downTime: 100, eventTime: 250});
  mockPenListeners.event_pen_up.onMsg([{
    type: 0,
    maxX: 1872,
    maxY: 1404,
    recognizeResult: {
      up_left_point_x: 550, up_left_point_y: 700, down_right_point_x: 590, down_right_point_y: 740,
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

test('leaves a held square for Snap without creating a task', async () => {
  const before = mockState.tasks.length;
  mockPenListeners.motion.onMsg({toolType: 2, action: 0, x: 550, y: 700, downTime: 500, eventTime: 500});
  mockPenListeners.motion.onMsg({toolType: 2, action: 2, x: 590, y: 740, downTime: 500, eventTime: 600});
  mockPenListeners.motion.onMsg({toolType: 2, action: 1, x: 590, y: 740, downTime: 500, eventTime: 900});
  mockPenListeners.event_pen_up.onMsg([{
    type: 0, maxX: 1872, maxY: 1404,
    recognizeResult: {
      up_left_point_x: 550, up_left_point_y: 700, down_right_point_x: 590, down_right_point_y: 740,
    },
  }]);
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockState.tasks).toHaveLength(before);
});

test('waits for the motion-up event when pen-up arrives first', async () => {
  const before = mockState.tasks.length;
  mockPenListeners.motion.onMsg({toolType: 2, action: 0, x: 550, y: 700, downTime: 950, eventTime: 950});
  mockPenListeners.motion.onMsg({toolType: 2, action: 2, x: 590, y: 740, downTime: 950, eventTime: 1000});
  mockPenListeners.event_pen_up.onMsg([{
    type: 0, maxX: 1872, maxY: 1404,
    recognizeResult: {
      up_left_point_x: 550, up_left_point_y: 700, down_right_point_x: 590, down_right_point_y: 740,
    },
  }]);
  await new Promise(resolve => setTimeout(resolve, 20));
  mockPenListeners.motion.onMsg({toolType: 2, action: 1, x: 590, y: 740, downTime: 950, eventTime: 1350});
  await new Promise(resolve => setTimeout(resolve, 150));
  expect(mockState.tasks).toHaveLength(before);
});

test('does not create a task when stroke timing is unavailable', async () => {
  const {ToastAndroid} = require('react-native');
  const before = mockState.tasks.length;
  mockPenListeners.motion.onMsg({toolType: 2, action: 0, x: 550, y: 700, downTime: 1000, eventTime: 1000});
  mockPenListeners.motion.onMsg({toolType: 2, action: 3, x: 550, y: 700, downTime: 1000, eventTime: 1050});
  mockPenListeners.event_pen_up.onMsg([{
    type: 0, maxX: 1872, maxY: 1404,
    recognizeResult: {
      up_left_point_x: 550, up_left_point_y: 700, down_right_point_x: 590, down_right_point_y: 740,
    },
  }]);
  await new Promise(resolve => setTimeout(resolve, 180));
  expect(mockState.tasks).toHaveLength(before);
  expect(ToastAndroid.show).toHaveBeenCalledWith(
    'ProducteeV could not check pen timing; task not created.', ToastAndroid.LONG,
  );
});

test('ignores a small square geometry produced by another plugin', async () => {
  const before = mockState.tasks.length;
  mockPenListeners.event_pen_up.onMsg([{
    type: 700,
    geometry: {type: 'GEO_polygon', points: [
      {x: 550, y: 700}, {x: 590, y: 700}, {x: 590, y: 740}, {x: 550, y: 740},
    ]},
  }]);
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockState.tasks).toHaveLength(before);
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
