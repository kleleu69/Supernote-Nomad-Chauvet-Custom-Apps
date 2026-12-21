const mockState = {tasks: []};
const mockPenListeners = {};
const mockSetLassoStrokeLink = jest.fn();
const mockDigestScheduler = {};
const mockScanDigest = jest.fn().mockResolvedValue({});
const mockSaveDigest = jest.fn().mockResolvedValue();
const mockSyncNativeDigest = jest.fn().mockResolvedValue({status: 'created', row: {id: '12'}});
const mockEvents = {};
const mockLife = {};
const mockFloating = {
  getNoteContext: jest.fn().mockResolvedValue({active: true, revision: 1}),
  canShow: jest.fn().mockResolvedValue(true),
  resume: jest.fn().mockResolvedValue(true),
  suspend: jest.fn().mockResolvedValue(),
  setPanelVisible: jest.fn().mockResolvedValue(),
};
const mockNative = {
  noteRevision: jest.fn().mockResolvedValue('revision'),
  appendLog: jest.fn().mockResolvedValue(true),
  noteIds: jest.fn().mockResolvedValue({fileId: 'file', pageId: 'page'}),
  createTask: jest.fn().mockResolvedValue('test-task'),
  completeTask: jest.fn().mockResolvedValue(true),
  getTasks: jest.fn().mockResolvedValue([]),
  startTaskObserver: jest.fn().mockResolvedValue(true),
};

jest.mock('react-native', () => ({
  AppRegistry: {registerComponent: jest.fn()},
  DeviceEventEmitter: {
    addListener: jest.fn((name, listener) => { mockEvents[name] = listener; return {remove: jest.fn()}; }),
    emit: jest.fn(),
  },
  Image: {resolveAssetSource: () => ({uri: 'icon'})},
  NativeModules: {BoxTodoNative: mockNative, FloatingLauncher: mockFloating,
    SavedOcr: {readPages: jest.fn(async () => [{page: 0, text: 'Saved OCR summary explains this note.'}])}},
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
    const schedule = jest.fn();
    schedule.cancel = jest.fn();
    mockDigestScheduler.schedule = schedule;
    return schedule;
  },
  scanCurrentNote: mockScanDigest,
  NoteRevisionChangedError: jest.requireActual('../src/digests').NoteRevisionChangedError,
  summaryExclusions: jest.requireActual('../src/digests').summaryExclusions,
  refreshSavedSummary: jest.requireActual('../src/digests').refreshSavedSummary,
}));
jest.mock('../src/digestStore', () => ({
  saveDigest: mockSaveDigest, loadDigests: async () => ({}),
  loadScanCheckpoint: async () => null, saveScanCheckpoint: jest.fn(),
  saveNoteSummary: jest.fn(async () => {}),
  loadNoteData: jest.fn(async () => ({digest: null, checkpoint: null, savedSummary: null})),
}));
jest.mock('../src/nativeDigests', () => ({syncNativeDigest: mockSyncNativeDigest}));
jest.mock('../src/preferences', () => ({loadSummaryIntoDigest: jest.fn(async () => true),
  loadDateFormat: jest.fn(async () => 'DD/MM/YYYY')}));

beforeEach(() => {
  require('../src/preferences').loadSummaryIntoDigest.mockResolvedValue(true);
  if (mockEvents.producteev_digest_option_changed) {
    mockEvents.producteev_digest_option_changed({path: '/Note/test.note', enabled: false});
  }
});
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
    registerPluginLifeListener: listener => { mockLife.listener = listener; },
    showPluginView: jest.fn().mockResolvedValue(true),
    closePluginView: jest.fn().mockResolvedValue(true),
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

test('a failed index retries after its note revision changes, while successful indexing remains throttled', async () => {
  mockScanDigest.mockRejectedValueOnce(new Error('unreadable page'));
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(1);
  expect(mockSaveDigest).not.toHaveBeenCalled();

  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(1);
  mockNative.noteRevision.mockResolvedValue('changed revision');
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(2);
  expect(mockSaveDigest).toHaveBeenCalledTimes(1);

  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(mockScanDigest).toHaveBeenCalledTimes(2);
});

test('revision conflicts receive one idle retry and then stop without looping', async () => {
  const {NoteRevisionChangedError} = require('../src/digests');
  const {ToastAndroid} = require('react-native');
  const before = mockScanDigest.mock.calls.length;
  mockDigestScheduler.schedule.mockClear();
  mockScanDigest.mockRejectedValueOnce(new NoteRevisionChangedError())
    .mockRejectedValueOnce(new NoteRevisionChangedError());
  mockEvents.producteev_refresh_digest('/Note/test.note');
  for (let i = 0; i < 30 && !mockDigestScheduler.schedule.mock.calls.length; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 1);
  expect(mockDigestScheduler.schedule).toHaveBeenCalledTimes(1);

  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 2);
  expect(mockDigestScheduler.schedule).toHaveBeenCalledTimes(1);
  expect(ToastAndroid.show).toHaveBeenCalledWith(
    'ProducteeV index failed: The note changed while indexing; try again', ToastAndroid.LONG,
  );
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 2);

  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 3);
});

test('a later revision conflict retries again only after completing another page', async () => {
  const {NoteRevisionChangedError} = require('../src/digests');
  const before = mockScanDigest.mock.calls.length;
  const failAfter = page => async (...args) => {
    args[6](page, 3);
    throw new NoteRevisionChangedError();
  };
  mockDigestScheduler.schedule.mockClear();
  mockScanDigest.mockImplementationOnce(failAfter(1))
    .mockImplementationOnce(failAfter(2))
    .mockImplementationOnce(failAfter(2));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  for (let i = 0; i < 30 && mockDigestScheduler.schedule.mock.calls.length < 1; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  mockDigestScheduler.run();
  for (let i = 0; i < 30 && mockDigestScheduler.schedule.mock.calls.length < 2; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 3);
  expect(mockDigestScheduler.schedule).toHaveBeenCalledTimes(2);
});

test('pen activity during a scan schedules another idle attempt even without stroke data', async () => {
  let fail;
  const before = mockScanDigest.mock.calls.length;
  mockScanDigest.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  for (let i = 0; i < 30 && !fail; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(fail).toBeDefined();
  mockDigestScheduler.schedule.mockClear();
  mockPenListeners.event_pen_up.onMsg([]);
  expect(mockDigestScheduler.schedule).toHaveBeenCalled();
  fail(new Error('The note changed while indexing; try again'));
  await new Promise(resolve => setTimeout(resolve, 30));
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 2);
});

test('indexing reconciles the resized tracked square and completes its existing checked task', async () => {
  const previous = mockState.tasks;
  const box = {x1: 500, y1: 700, x2: 540, y2: 740};
  const normalized = {x1: 496, y1: 696, x2: 544, y2: 744};
  mockState.tasks = [{taskId: 'checked-task', title: 'Task', path: '/Note/test.note', page0: 0, box, status: 'open'}];
  mockNative.completeTask.mockClear();
  mockNative.getTasks.mockResolvedValueOnce([{taskId: 'checked-task', status: 'needsAction'}]);
  mockScanDigest.mockImplementationOnce(async (...args) => {
    await args[9](0, [{originalBox: box, box: normalized, checked: true}]);
    return {};
  });

  try {
    mockEvents.producteev_refresh_digest('/Note/test.note');
    for (let i = 0; i < 30 && mockState.tasks[0].status !== 'done'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(mockNative.completeTask).toHaveBeenCalledWith('checked-task');
    expect(mockState.tasks[0]).toMatchObject({box: normalized, status: 'done'});
    await new Promise(resolve => setTimeout(resolve, 20));
  } finally {
    mockState.tasks = previous;
  }
});

test('a native Digest failure is explicit without losing the successfully saved plugin index', async () => {
  const {ToastAndroid} = require('react-native');
  const digest = {summary: {lines: [{page: 0, text: 'Note overview'}]}};
  mockSyncNativeDigest.mockRejectedValueOnce(new Error('Digest permission denied'));
  mockScanDigest.mockResolvedValueOnce(digest);
  const savedBefore = mockSaveDigest.mock.calls.length;
  const exportedBefore = mockSyncNativeDigest.mock.calls.length;
  mockEvents.producteev_refresh_digest('/Note/test.note');
  for (let i = 0; i < 30 && mockSyncNativeDigest.mock.calls.length === exportedBefore; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(mockSaveDigest.mock.calls.length).toBe(savedBefore + 1);
  expect(mockSyncNativeDigest).toHaveBeenCalledWith('/Note/test.note', expect.stringContaining('Saved OCR summary explains this note.'));
  expect(ToastAndroid.show).toHaveBeenCalledWith(
    'Summary update failed: Digest permission denied', ToastAndroid.LONG,
  );
  expect(mockSaveDigest.mock.invocationCallOrder[savedBefore])
    .toBeLessThan(mockSyncNativeDigest.mock.invocationCallOrder[exportedBefore]);
});

test('floating taps unfold and fold the panel without hiding the launcher', async () => {
  const {PluginManager} = require('sn-plugin-lib');
  mockFloating.suspend.mockClear();
  mockFloating.setPanelVisible.mockClear();
  await mockEvents.producteev_floating_open();
  expect(PluginManager.showPluginView).toHaveBeenCalledTimes(1);
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(true);
  await mockEvents.producteev_floating_open();
  expect(PluginManager.closePluginView).toHaveBeenCalledTimes(1);
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(false);
  mockEvents.producteev_panel_visibility(true);
  await mockEvents.producteev_floating_open();
  expect(PluginManager.closePluginView).toHaveBeenCalledTimes(2);
  mockLife.listener.onMsg({state: 3});
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(false);
  expect(mockFloating.suspend).not.toHaveBeenCalled();
  await mockEvents.producteev_floating_open();
  expect(PluginManager.showPluginView).toHaveBeenCalledTimes(2);
  mockLife.listener.onMsg({state: 4});
  expect(mockFloating.suspend).toHaveBeenCalledTimes(1);
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(false);
});

test('failed folding is reported and leaves the panel available for a retry', async () => {
  const {PluginManager} = require('sn-plugin-lib');
  const {ToastAndroid} = require('react-native');
  PluginManager.closePluginView.mockClear().mockResolvedValueOnce(false);
  mockEvents.producteev_panel_visibility(true);
  await mockEvents.producteev_floating_open();
  expect(ToastAndroid.show).toHaveBeenCalledWith(expect.stringContaining('Could not fold'), ToastAndroid.LONG);
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(true);
  await mockEvents.producteev_floating_open();
  expect(PluginManager.closePluginView).toHaveBeenCalledTimes(2);
});

test('outside Notes, cached paths cannot trigger pen processing or forced/idle indexing', async () => {
  const {PluginCommAPI} = require('sn-plugin-lib');
  const scans = mockScanDigest.mock.calls.length;
  const tasks = mockNative.createTask.mock.calls.length;
  PluginCommAPI.lassoElements.mockClear();
  mockFloating.getNoteContext.mockResolvedValue({active: false, revision: 2});
  mockEvents.producteev_note_scope({active: false, revision: 2});
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(false);
  expect(mockDigestScheduler.schedule.cancel).toHaveBeenCalled();
  mockPenListeners.event_pen_up.onMsg([{type: 0}]);
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockScanDigest).toHaveBeenCalledTimes(scans);
  expect(mockNative.createTask).toHaveBeenCalledTimes(tasks);
  expect(PluginCommAPI.lassoElements).not.toHaveBeenCalled();
  mockFloating.getNoteContext.mockResolvedValue({active: true, revision: 3});
});

test('leaving Notes discards an in-flight overview before saving or native Digest export', async () => {
  let finish;
  const started = mockScanDigest.mock.calls.length;
  const saved = mockSaveDigest.mock.calls.length;
  const exported = mockSyncNativeDigest.mock.calls.length;
  mockScanDigest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  for (let i = 0; i < 30 && mockScanDigest.mock.calls.length === started; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(finish).toBeDefined();
  mockFloating.getNoteContext.mockResolvedValue({active: false, revision: 4});
  mockEvents.producteev_note_scope({active: false, revision: 4});
  finish({summary: {lines: [{page: 0, text: 'Old note overview'}]}});
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockSaveDigest).toHaveBeenCalledTimes(saved);
  expect(mockSyncNativeDigest).toHaveBeenCalledTimes(exported);
  mockFloating.getNoteContext.mockResolvedValue({active: true, revision: 5});
});

test('active-note To-Do synchronization does not complete tasks from other notes', async () => {
  const foreign = {taskId: 'foreign', title: 'Other note', path: '/Note/other.note', status: 'open'};
  mockState.tasks.push(foreign);
  mockEvents.boxtodo_tasks_changed();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(foreign.status).toBe('open');
  expect(mockNative.getTasks.mock.calls.at(-1)[0]).not.toContain('foreign');
  mockState.tasks.splice(mockState.tasks.indexOf(foreign), 1);
});

test('a fatal scan failure does not restart queued indexing of the same revision; explicit refresh can retry', async () => {
  let fail;
  const before = mockScanDigest.mock.calls.length;
  mockScanDigest.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(fail).toBeDefined();
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 20));
  const scheduled = mockDigestScheduler.schedule.mock.calls.length;
  fail(new Error('Unreadable native page'));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockDigestScheduler.schedule).toHaveBeenCalledTimes(scheduled);
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 1);
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 2);
});

test('an SDK failure during foreground loss does not block resuming the same revision when JS scope events arrive late', async () => {
  let fail;
  const before = mockScanDigest.mock.calls.length;
  mockScanDigest.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(fail).toBeDefined();
  mockFloating.getNoteContext.mockResolvedValue({active: false, revision: 6});
  fail(new Error('This app is not allowed to use this API'));
  await new Promise(resolve => setTimeout(resolve, 20));
  mockEvents.producteev_note_scope({active: false, revision: 6});
  mockFloating.getNoteContext.mockResolvedValue({active: true, revision: 7});
  mockEvents.producteev_note_scope({active: true, revision: 7});
  await new Promise(resolve => setTimeout(resolve, 20));
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 2);
});

test('returning to Notes retries a saved checkpoint when the SDK failure preceded every foreground notification', async () => {
  const before = mockScanDigest.mock.calls.length;
  mockScanDigest.mockRejectedValueOnce(new Error('This app is not allowed to use this API'));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 30));
  mockFloating.getNoteContext.mockResolvedValue({active: true, revision: 8});
  mockEvents.producteev_note_scope({active: true, revision: 8});
  await new Promise(resolve => setTimeout(resolve, 20));
  mockDigestScheduler.run();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockScanDigest).toHaveBeenCalledTimes(before + 2);
});

test('a detection failure still updates Summary from saved OCR, and an OCR read failure cannot lose a completed index', async () => {
  const {NativeModules, ToastAndroid} = require('react-native');
  const exported = mockSyncNativeDigest.mock.calls.length;
  mockScanDigest.mockRejectedValueOnce(new Error('Page detection failed'));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockSyncNativeDigest).toHaveBeenCalledTimes(exported + 1);
  const saved = mockSaveDigest.mock.calls.length;
  NativeModules.SavedOcr.readPages.mockRejectedValueOnce(new Error('Invalid saved OCR'));
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockSaveDigest).toHaveBeenCalledTimes(saved + 1);
  expect(ToastAndroid.show).toHaveBeenCalledWith('Summary update failed: Invalid saved OCR', ToastAndroid.LONG);
});

test('the floating gear opens Main menu without folding, and the plugin shortcut opens Tasks', async () => {
  const {DeviceEventEmitter} = require('react-native');
  mockEvents.producteev_panel_visibility(true);
  await mockEvents.producteev_floating_menu();
  expect(DeviceEventEmitter.emit).toHaveBeenCalledWith('producteev_main_menu');
  mockEvents.producteev_panel_visibility(false);
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(false);
  await mockEvents.producteev_floating_open();
  expect(DeviceEventEmitter.emit).toHaveBeenCalledWith('producteev_panel_open');
  expect(mockFloating.setPanelVisible).toHaveBeenLastCalledWith(true);
});

test('Summary refreshes after the first durable dates/references checkpoint without waiting for the entire scan', async () => {
  await new Promise(resolve => setTimeout(resolve, 20));
  const exported = mockSyncNativeDigest.mock.calls.length;
  const saved = mockSaveDigest.mock.calls.length;
  let finish;
  mockScanDigest.mockImplementationOnce(async (...args) => {
    await args[12].onCheckpoint({pages: [{page: 0, text: ''}]});
    return new Promise(resolve => { finish = resolve; });
  });

  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockSyncNativeDigest).toHaveBeenCalledTimes(exported + 1);
  expect(mockSaveDigest).toHaveBeenCalledTimes(saved);
  finish({});
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(mockSaveDigest).toHaveBeenCalledTimes(saved + 1);
  expect(mockSyncNativeDigest).toHaveBeenCalledTimes(exported + 1);
});

test('checkpoints remain durable on every page while list refreshes are batched', async () => {
  const {DeviceEventEmitter} = require('react-native');
  const {saveScanCheckpoint} = require('../src/digestStore');
  let emitted;
  let saved;
  mockScanDigest.mockImplementationOnce(async (...args) => {
    const checkpoint = args[12].onCheckpoint;
    await checkpoint({pages: [{page: 0, text: ''}], totalPages: 21});
    DeviceEventEmitter.emit.mockClear();
    saveScanCheckpoint.mockClear();
    for (let count = 2; count <= 21; count++) {
      await checkpoint({pages: Array.from({length: count}, (_, page) => ({page, text: ''})), totalPages: 21});
    }
    emitted = DeviceEventEmitter.emit.mock.calls.filter(call => call[0] === 'boxtodo_changed').length;
    saved = saveScanCheckpoint.mock.calls.length;
    return {};
  });
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(saved).toBe(20);
  expect(emitted).toBe(3);
});

test('automatic Digest OFF still generates local Summary without writing to the native provider', async () => {
  require('../src/preferences').loadSummaryIntoDigest.mockResolvedValue(false);
  const saved = require('../src/digestStore').saveNoteSummary.mock.calls.length;
  const exported = mockSyncNativeDigest.mock.calls.length;
  mockEvents.producteev_refresh_digest('/Note/test.note');
  await new Promise(resolve => setTimeout(resolve, 40));
  expect(require('../src/digestStore').saveNoteSummary.mock.calls.length).toBeGreaterThan(saved);
  expect(require('../src/digestStore').saveNoteSummary).toHaveBeenLastCalledWith(
    '/Note/test.note', expect.objectContaining({lines: expect.any(Array)}), expect.any(String));
  expect(mockSyncNativeDigest).toHaveBeenCalledTimes(exported);
});
