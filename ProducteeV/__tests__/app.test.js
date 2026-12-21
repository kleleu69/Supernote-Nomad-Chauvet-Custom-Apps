import React from 'react';
import {act, create} from 'react-test-renderer';
import App from '../App';
import {openNotePage} from '../src/navigation';
import {loadDigests, loadScanCheckpoint} from '../src/digestStore';
import {Alert, DeviceEventEmitter, NativeModules} from 'react-native';
import {PluginCommAPI, PluginManager} from 'sn-plugin-lib';
import {loadState, updateState} from '../src/store';
import {loadLastFeature, saveLastFeature, loadSummaryIntoDigest, saveSummaryIntoDigest, loadDateFormat, saveDateFormat} from '../src/preferences';
import {syncNativeDigest, openNativeDigestApp} from '../src/nativeDigests';

jest.mock('react-native', () => ({
  Alert: {alert: jest.fn()},
  DeviceEventEmitter: {addListener: jest.fn(() => ({remove: jest.fn()})), emit: jest.fn()},
  NativeModules: {
    BoxTodoNative: {completeTask: jest.fn(async () => true), openTodo: jest.fn(async () => true),
      noteRevision: jest.fn(async () => 'revision')},
    SavedOcr: {readPages: jest.fn(async () => [{page: 0, text: 'The project improves delivery and reduces operating costs.'}])},
    ActionIcons: {getIcons: jest.fn(async () => ({
      page: 'data:image/png;base64,page-icon',
      todo: 'data:image/png;base64,todo-icon',
    }))},
    FloatingLauncher: {
      getNoteContext: jest.fn(async () => ({active: true, revision: 1})),
      canShow: jest.fn(async () => true),
      requestPermission: jest.fn(),
      show: jest.fn(async () => true),
      hide: jest.fn(async () => true),
      isEnabled: jest.fn(async () => false),
    },
  },
  PixelRatio: {get: () => 2},
  Image: 'Image',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  Share: {share: jest.fn()},
  StyleSheet: {create: styles => styles},
  Text: 'Text',
  View: 'View',
}));
jest.mock('sn-plugin-lib', () => ({
  PluginCommAPI: {getCurrentFilePath: jest.fn(async () => ({success: true, result: '/note.note'}))},
  PluginManager: {closePluginView: jest.fn(async () => true)},
}));
jest.mock('../src/store', () => ({
  loadState: jest.fn(async () => ({tasks: []})),
  updateState: jest.fn(),
}));
jest.mock('../src/digestStore', () => ({
  loadDigests: jest.fn(),
  loadScanCheckpoint: jest.fn(async () => null),
  loadNoteSummary: jest.fn(async path => ({summary: (await require('../src/digestStore').loadDigests())[path]?.summary})),
  loadNoteData: jest.fn(async path => {
    const store = require('../src/digestStore');
    const digest = (await store.loadDigests())[path];
    return {digest, checkpoint: await store.loadScanCheckpoint(path),
      savedSummary: digest?.summary ? {summary: digest.summary, revision: 'revision'} : null};
  }),
  saveNoteSummary: jest.fn(async () => {}),
  confirmPossibleDate: jest.fn(),
  removeDateConfirmation: jest.fn(),
}));
jest.mock('../src/navigation', () => ({openNotePage: jest.fn(async () => true)}));
jest.mock('../src/preferences', () => ({
  loadLastFeature: jest.fn(async () => 'home'),
  saveLastFeature: jest.fn(async () => {}),
  loadSummaryIntoDigest: jest.fn(async () => true),
  saveSummaryIntoDigest: jest.fn(async () => {}),
  loadDateFormat: jest.fn(async () => 'DD/MM/YYYY'),
  saveDateFormat: jest.fn(async () => {}),
  isDateFormat: value => ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY', 'DD-MM-YYYY'].includes(value),
}));
jest.mock('../src/nativeDigests', () => ({
  syncNativeDigest: jest.fn(async () => ({row: {id: '13'}})),
  openNativeDigestApp: jest.fn(async () => {}),
}));

let renderer;
beforeEach(() => {
  jest.clearAllMocks();
  loadLastFeature.mockResolvedValue('home');
  loadSummaryIntoDigest.mockResolvedValue(true);
  loadDateFormat.mockResolvedValue('DD/MM/YYYY');
  NativeModules.FloatingLauncher.isEnabled.mockResolvedValue(false);
  NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: true, revision: 1});
  PluginCommAPI.getCurrentFilePath.mockResolvedValue({success: true, result: '/note.note'});
  loadState.mockResolvedValue({tasks: []});
  loadScanCheckpoint.mockResolvedValue(null);
  loadDigests.mockResolvedValue({
    '/note.note': {
      updated: 1,
      references: [{value: '007', count: 1, pages: [{page: 2, count: 1, text: 'Specification'}]}],
      summary: {limited: false, lines: [{page: 4, text: 'Résumé du projet.'}]},
      recentDates: [],
    },
  });

});

test('tasks and totals follow the active note and clear when Notes loses foreground', async () => {
    loadState.mockResolvedValue({tasks: [
      {taskId: 'a', title: 'Active note task', status: 'open', due: Date.now() + 100000, path: '/note.note', page0: 0},
      {taskId: 'b', title: 'Other note task', status: 'open', due: Date.now() + 100000, path: '/other.note', page0: 0},
    ]});
    await mount();
    await press('Tasks');
    const text = () => renderer.root.findAllByType('Text')
      .map(item => React.Children.toArray(item.props.children).join('')).join(' ');
    expect(text()).toContain('Active note task');
    expect(text()).not.toContain('Other note task');
    expect(text()).toContain('1 task(s) ongoing');
    const changed = DeviceEventEmitter.addListener.mock.calls.find(call =>
      call[0] === 'producteev_active_note_changed')[1];
    PluginCommAPI.getCurrentFilePath.mockResolvedValue({success: true, result: '/other.note'});
    await act(async () => changed('/other.note'));
    expect(text()).toContain('Other note task');
    expect(text()).not.toContain('Active note task');
    NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: false, revision: 2});
    await act(async () => changed(''));
    expect(text()).not.toContain('Other note task');
    expect(text()).toContain('0 task(s) ongoing');
});

test('a stale task action cannot complete a task after leaving Notes', async () => {
  loadState.mockResolvedValue({tasks: [
    {taskId: 'a', title: 'Active note task', status: 'open', due: Date.now() + 100000, path: '/note.note', page0: 0},
  ]});
  await mount();
  await press('Tasks');
  const action = renderer.root.findAllByType('Pressable').find(item =>
    item.props.accessibilityLabel === 'Mark done: Active note task');
  NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: false, revision: 2});
  await act(async () => action.props.onPress());
  expect(NativeModules.BoxTodoNative.completeTask).not.toHaveBeenCalled();
  expect(updateState).not.toHaveBeenCalled();
});
afterEach(async () => {
  if (renderer) {
    await act(async () => renderer.unmount());
    renderer = undefined;
  }
});

async function mount() {
  await act(async () => { renderer = create(<App />); });
}

async function press(label) {
  if (label === 'Main menu') {
    await act(async () => renderer.root.findByProps({accessibilityLabel: label}).props.onPress());
    return;
  }

  const text = renderer.root.findAllByType('Text').find(item => item.props.children === label);
  expect(text).toBeDefined();
  await act(async () => text.parent.props.onPress());
}

test('Main menu persists Summary into digest ON/OFF and notifies the active-note refresh', async () => {
  loadSummaryIntoDigest.mockResolvedValue(false);
  await mount();
  await press('Main menu');
  await press('Summary into digest: OFF');
  expect(saveSummaryIntoDigest).toHaveBeenCalledWith(true);
  expect(DeviceEventEmitter.emit).toHaveBeenCalledWith('producteev_digest_option_changed', {path: '/note.note', enabled: true});
  await press('Summary into digest: ON');
  expect(saveSummaryIntoDigest).toHaveBeenLastCalledWith(false);
});

test('Main menu offers common date formats and persists the chosen format', async () => {
  await mount();
  await press('Main menu');
  await press('Date format: DD/MM/YYYY');
  for (const format of ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY', 'DD-MM-YYYY']) {
    expect(renderer.root.findAllByType('Text').some(item => item.props.children === `Use ${format}`)).toBe(true);
  }
  await press('Use MM/DD/YYYY');
  expect(saveDateFormat).toHaveBeenCalledWith('MM/DD/YYYY');
  expect(renderer.root.findAllByType('Text').some(item => item.props.children === 'Date format: MM/DD/YYYY')).toBe(true);
});

test('Create digest explicitly exports a fresh Summary even with automatic export OFF and opens the native app', async () => {
  loadSummaryIntoDigest.mockResolvedValue(false);
  await mount();
  await press('Summary');
  await press('Create digest');
  expect(require('../src/digestStore').saveNoteSummary).toHaveBeenCalledWith(
    '/note.note', expect.objectContaining({lines: expect.any(Array)}), 'revision');
  expect(syncNativeDigest).toHaveBeenCalledWith('/note.note', expect.arrayContaining([
    expect.stringContaining('project improves'),
  ]));
  expect(PluginManager.closePluginView).toHaveBeenCalled();
  expect(openNativeDigestApp).toHaveBeenCalledTimes(1);
  expect(syncNativeDigest.mock.invocationCallOrder[0]).toBeLessThan(openNativeDigestApp.mock.invocationCallOrder[0]);
});

test('Create digest does not launch the native app after a failed write or a stale note scope', async () => {
  await mount();
  await press('Summary');
  syncNativeDigest.mockRejectedValueOnce(new Error('provider denied'));
  await press('Create digest');
  expect(openNativeDigestApp).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('ProducteeV', expect.stringContaining('provider denied'));
  syncNativeDigest.mockClear();
  NativeModules.FloatingLauncher.getNoteContext.mockResolvedValue({active: false, revision: 2});
  await press('Create digest');
  expect(syncNativeDigest).not.toHaveBeenCalled();
  expect(openNativeDigestApp).not.toHaveBeenCalled();
});

test('right-side navigation stays available and reference links open the original page', async () => {
  await mount();
  await press('References');
  expect(renderer.root.findAllByType('Text').some(item =>
    JSON.stringify(item.props.children).includes('Specification'))).toBe(true);
  const pageLink = renderer.root.findByProps({accessibilityLabel: 'Open page 3'});
  const rows = renderer.root.findAllByType('View').filter(item => item.props.style?.borderTopWidth && item.props.style?.flexDirection === 'row');
  expect(rows).toHaveLength(1);
  expect(rows[0].props.style.paddingVertical).toBe(8);
  expect(rows[0].findAllByType('Text')[0].props.style.fontSize).toBe(20);
  expect(pageLink.findByType('Image').props.source.uri).toBe('data:image/png;base64,page-icon');
  await act(async () => pageLink.props.onPress());
  expect(openNotePage).toHaveBeenCalledWith('/note.note', 2);
  await press('Recent');
  await press('Tasks');
  expect(renderer.root.findAllByType('Text').some(item => item.props.children === 'Review OCR')).toBe(false);
});

test('completed pages self-refresh References while scanning without waiting for the whole note', async () => {
  await mount();
  await press('References');
  loadScanCheckpoint.mockResolvedValue({
    checkpointVersion: 1, indexVersion: 4, totalPages: 2,
    pages: [{page: 0, text: 'New reference #009'}], headings: [], dateLines: [], dateTitles: [], referenceLines: [], warnings: [],
  });
  const refresh = DeviceEventEmitter.addListener.mock.calls.find(call => call[0] === 'boxtodo_changed')[1];
  await act(async () => refresh());
  expect(renderer.root.findByProps({accessibilityLabel: 'Open page 1'})).toBeDefined();
  expect(renderer.root.findAllByType('Text').map(item => React.Children.toArray(item.props.children).join('')).join(' '))
    .toContain('Indexing in progress; showing completed pages.');
});

test('Summary wraps at most fifteen rows using the Tasks title font without any page links', async () => {
  loadDigests.mockResolvedValue({
    '/note.note': {
      updated: 1, references: [],
      summary: {limited: false, lines: Array.from({length: 35}, (_, page) => ({page, text: `Passage ${page}`}))},
    },
  });
  await mount();
  await press('Summary');
  const container = renderer.root.findAllByType('View').find(item => item.props.onLayout);
  await act(async () => container.props.onLayout({nativeEvent: {layout: {width: 200}}}));
  const measured = renderer.root.findAllByType('Text').filter(item => item.props.onTextLayout);
  await act(async () => {
    for (const text of measured) {
      text.props.onTextLayout({nativeEvent: {lines: [{text: text.props.children}]}});
    }
  });
  const links = renderer.root.findAllByType('Pressable').filter(item =>
    String(item.props.accessibilityLabel).startsWith('Open page'));
  expect(links).toHaveLength(0);
  const rows = renderer.root.findAllByType('View').filter(item => item.props.style?.minHeight === 32);
  expect(rows).toHaveLength(15);
  for (const row of rows) {
    const text = row.findAllByType('Text')[0];
    expect(text.props.style[0].fontSize).toBe(20);
    expect(text.props.style[0].lineHeight).toBe(26);
  }
  expect(openNotePage).not.toHaveBeenCalled();
});

test('main menu explains features without a release label or Close button, with a fallback only when the shortcut is hidden', async () => {
  await mount();
  await press('Main menu');
  const text = renderer.root.findAllByType('Text').map(item => item.props.children).join(' ');
  expect(text).toContain('Project specification #007');
  expect(text).toContain('10–15 lines');
  expect(text).toContain('15 dates');
  expect(text).toContain('unfold or fold');
  expect(text).not.toMatch(/ProducteeV \d+\.\d|Close/);
  await press('Tasks');
  await press('Main menu');
  expect(renderer.root.findByProps({accessibilityLabel: 'Open References'})).toBeDefined();
  await act(async () => renderer.root.findByProps({accessibilityLabel: 'Fold ProducteeV'}).props.onPress());
  expect(PluginManager.closePluginView).toHaveBeenCalledTimes(1);
  await press('Floating icon: Off');
  expect(renderer.root.findAllByProps({accessibilityLabel: 'Fold ProducteeV'})).toHaveLength(0);
});

test('indexed task actions use accessible inline icons and still complete the task', async () => {
  const task = {taskId: 'task', title: 'Follow up', status: 'open', due: Date.now() + 100000, path: '/note.note', page0: 2};
  loadState.mockResolvedValue({tasks: [task]});
  updateState.mockImplementation(async change => {
    const state = {tasks: [{...task}]};
    await change(state);
    expect(state.tasks[0].status).toBe('done');
    return state;
  });
  await mount();
  await press('Tasks');
  for (const label of ['Open page 3', 'Open To-Do: Follow up', 'Mark done: Follow up']) {
    const button = renderer.root.findByProps({accessibilityLabel: label});
    expect(button.props.style.borderWidth).toBeUndefined();
  }
  const todo = renderer.root.findByProps({accessibilityLabel: 'Open To-Do: Follow up'});
  expect(todo.findByType('Image').props.source.uri).toBe('data:image/png;base64,todo-icon');
  await act(async () => todo.props.onPress());
  expect(NativeModules.BoxTodoNative.openTodo).toHaveBeenCalledWith('task');
  await act(async () => renderer.root.findByProps({accessibilityLabel: 'Mark done: Follow up'}).props.onPress());
  expect(updateState).toHaveBeenCalledTimes(1);
});

test('floating icon can be switched on and off and reads saved state when the panel reopens', async () => {
  await mount();
  await press('Main menu');
  await press('Floating icon: Off');
  expect(NativeModules.FloatingLauncher.show).toHaveBeenCalledTimes(1);
  await press('Floating icon: On');
  expect(NativeModules.FloatingLauncher.hide).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
  renderer = undefined;
  NativeModules.FloatingLauncher.isEnabled.mockResolvedValue(true);
  await mount();
  await act(async () => {
    DeviceEventEmitter.addListener.mock.calls.filter(call => call[0] === 'producteev_main_menu').at(-1)[1]();
  });
  await press('Floating icon: On');
  expect(NativeModules.FloatingLauncher.hide).toHaveBeenCalledTimes(2);
});

test('fifteen recent dates fit the measured screen with one-line preceding headlines and source icons', async () => {
  loadDigests.mockResolvedValue({
    '/note.note': {
      updated: 1, indexVersion: 3, references: [],
      recentDates: Array.from({length: 20}, (_, page) => ({
        date: `2030-01-${String(page + 1).padStart(2, '0')}`,
        title: `A very long preceding headline from earlier pages ${'continued '.repeat(30)}`, page,
        titlePage: 0,
      })),
      possibleDates: [{date: '2030-01-03', text: 'Review', source: '03/01/30', page: 1, y: 120}],
      confirmedDates: [{date: '2030-01-04', text: 'Deliver', source: '04/01/30', page: 2, y: 180}],
    },
  });
  await mount();
  await press('Recent');
  const viewport = renderer.root.findAllByType('View').find(item => item.props.onLayout);
  await act(async () => viewport.props.onLayout({nativeEvent: {layout: {height: 610}}}));
  const rows = renderer.root.findAllByType('View').filter(item => item.props.testID?.startsWith('recent-date-'));
  expect(rows).toHaveLength(15);
  expect(rows.reduce((total, row) => total + row.props.style[1].height, 0)).toBeLessThanOrEqual(610);
  expect(rows[0].findAllByType('Text')[0].props.children).toBe('20/01/2030');
  expect(rows[14].findAllByType('Text')[0].props.children).toBe('06/01/2030');
  for (const row of rows) {
    expect(row.findAllByType('Text')[1].props.numberOfLines).toBe(1);
  }
  expect(renderer.root.findByProps({testID: 'recent-date-list'}).props.scrollEnabled).toBe(false);
  const link = renderer.root.findByProps({accessibilityLabel: 'Open page 20'});
  expect(link.props.style[1]).toMatchObject({width: 40, height: 40, borderWidth: 1, borderRadius: 20});
  await act(async () => viewport.props.onLayout({nativeEvent: {layout: {height: 400}}}));
  expect(renderer.root.findByProps({testID: 'recent-date-list'}).props.scrollEnabled).toBe(true);
  const compactRows = renderer.root.findAllByType('View').filter(item => item.props.testID?.startsWith('recent-date-') &&
    item.props.testID !== 'recent-date-list');
  expect(compactRows.every(row => row.props.style[1].height >= 40)).toBe(true);
  expect(link.findByType('Image').props.source.uri).toBe('data:image/png;base64,page-icon');
  await act(async () => link.props.onPress());
  expect(openNotePage).toHaveBeenCalledWith('/note.note', 19);
  const headline = rows[0].findAllByType('Pressable').find(item =>
    item.props.accessibilityLabel?.startsWith('Open headline'));
  await act(async () => headline.props.onPress());
  expect(openNotePage).toHaveBeenLastCalledWith('/note.note', 0);
});

test('Tasks opens first regardless of the previous feature, with ordered navigation and gear menu', async () => {
  loadLastFeature.mockResolvedValue('references');
  await mount();
  expect(loadLastFeature).not.toHaveBeenCalled();
  expect(renderer.root.findAllByProps({accessibilityLabel: 'Open page 3'})).toHaveLength(0);
  const labels = renderer.root.findAllByType('Text').map(item => item.props.children);
  expect(labels.filter(label => ['Tasks', 'Recent', 'References', 'Summary'].includes(label)))
    .toEqual(['Tasks', 'Recent', 'References', 'Summary']);
  expect(renderer.root.findAllByType('Text').some(item => String(item.props.children).startsWith('Floating icon:'))).toBe(false);
  await press('Recent');
  expect(saveLastFeature).toHaveBeenLastCalledWith('dates');
  await press('Main menu');
  expect(saveLastFeature).toHaveBeenLastCalledWith('home');
  await press('Tasks');
  expect(saveLastFeature).toHaveBeenLastCalledWith('tasks');
});

test('a late preference load does not override a feature the user just selected', async () => {
  let resolve;
  loadLastFeature.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await mount();
  await press('References');
  await act(async () => resolve('tasks'));
  expect(renderer.root.findByProps({accessibilityLabel: 'Open page 3'})).toBeDefined();
});

test('preference write failures are visible while the selected feature remains usable', async () => {
  saveLastFeature.mockRejectedValueOnce(new Error('disk full'));
  await mount();
  await press('References');
  expect(Alert.alert).toHaveBeenCalledWith('ProducteeV', expect.stringContaining('Could not remember feature: Error: disk full'));
  expect(renderer.root.findByProps({accessibilityLabel: 'Open page 3'})).toBeDefined();
});

test('floating icon requests permission before showing and reports native failures', async () => {
  NativeModules.FloatingLauncher.canShow.mockResolvedValueOnce(false);
  await mount();
  await press('Main menu');
  await press('Floating icon: Off');
  expect(NativeModules.FloatingLauncher.requestPermission).toHaveBeenCalledTimes(1);
  expect(NativeModules.FloatingLauncher.show).not.toHaveBeenCalled();
  NativeModules.FloatingLauncher.show.mockRejectedValueOnce(new Error('Permission revoked'));
  await press('Floating icon: Off');
  expect(Alert.alert).toHaveBeenCalledWith('ProducteeV', expect.stringContaining('Permission revoked'));
});
