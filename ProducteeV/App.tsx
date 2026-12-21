import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {Alert, DeviceEventEmitter, Image, NativeModules, PixelRatio, Pressable, ScrollView, Share, StyleSheet, Text, View} from 'react-native';
import {PluginManager} from 'sn-plugin-lib';
import {loadState, updateState} from './src/store';
import {counts, noteName, openTasks} from './src/geometry';
import {completeTrackedTask, formatTasksForShare} from './src/tasks';
import {loadNoteData, saveNoteSummary} from './src/digestStore';
import {deriveDigest, mergeIndexCheckpoint, refreshSavedSummary, summaryExclusions, SUMMARY_MAX_LINES} from './src/digests';
import {openNotePage} from './src/navigation';
import {DateFormat, PanelView, saveLastFeature, loadSummaryIntoDigest, saveSummaryIntoDigest, loadDateFormat, saveDateFormat, isDateFormat} from './src/preferences';
import {DATE_FORMATS, formatDate} from './src/dates';
import {openNativeDigestApp, syncNativeDigest} from './src/nativeDigests';
import {assertActiveNote, getActiveNote, NoteContextChangedError} from './src/noteContext';

const {BoxTodoNative} = NativeModules;

type FloatingLauncherModule = {
  canShow: () => boolean | Promise<boolean>;
  requestPermission: () => void | Promise<void>;
  show: () => void | boolean | Promise<void | boolean>;
  hide: () => void | boolean | Promise<void | boolean>;
  isEnabled?: () => boolean | Promise<boolean>;
};

const floatingLauncher: FloatingLauncherModule | undefined = NativeModules.FloatingLauncher;
const physicalPixel = 1 / PixelRatio.get();
type ActionIcons = {page: string; todo: string};
const ActionIconsContext = createContext<ActionIcons | null>(null);
const actionIconsModule: {getIcons: () => Promise<ActionIcons>} | undefined = NativeModules.ActionIcons;

type Feature = Exclude<PanelView, 'home'>;
const features: {key: Feature; title: string; description: string}[] = [
  {
    key: 'tasks', title: 'Tasks',
    description: 'Draw a small square to the right of handwriting to create a To-Do due in seven days. Indexing tidies empty and ticked boxes into matching 48-pixel squares. Tick a tracked box to complete it. Use the page icon for its note, the To-Do app icon for To-Do, and ✓ to mark it done.',
  },
  {
    key: 'dates', title: 'Recent',
    description: 'Draw a rectangle around a date. Choose its format here (DD/MM/YYYY by default). Browse up to 15 dates, newest first, with a readable headline from the same page when available. Tap the headline or the date’s page icon.',
  },
  {
    key: 'references', title: 'References',
    description: 'Write reference text followed by #, such as AA7892-5 #. Numbered markers such as Project specification #007 also work. Handwritten hash marks are straightened. Tap the page icon to open the source page.',
  },
  {
    key: 'summary', title: 'Summary',
    description: 'Understand the whole note in about 10–15 lines of English or French prose, using only saved Supernote OCR. Headlines, tasks and references are excluded. Create a native Digest manually, or enable automatic Summary into digest in this menu.',
  },
];

type Task = {
  taskId: string;
  title: string;
  path: string;
  page0: number;
  due: number;
  status: string;
  doneAt?: number;
};

type Digest = {
  indexVersion?: number;
  updated: number;
  references: {value: string; count: number; pages: {page: number; count: number; text?: string; markerOnly?: boolean}[]}[];
  warnings?: {page: number; parts: string[]}[];
  summary?: {lines?: {page: number; text: string}[]; limited: boolean};
  partial?: boolean;
  cachedPages?: boolean;
  recentDates?: {date: string; title: string; titlePage?: number; page: number}[];
};

function fmt(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function Btn({label, onPress, disabled = false}: {label: string; onPress: () => void; disabled?: boolean}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      accessibilityState={{disabled}} style={styles.btn}>
      <Text style={styles.btnText}>{label}</Text>
    </Pressable>
  );
}

function IconButton({icon, label, onPress, compact = false, nativeIcon}: {
  icon: string; label: string; onPress: () => void; compact?: boolean; nativeIcon?: keyof ActionIcons;
}) {
  const icons = useContext(ActionIconsContext);
  const uri = nativeIcon && icons?.[nativeIcon];
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={compact ? styles.compactPageLink : [styles.iconAction, label !== 'Main menu' && label !== 'Fold ProducteeV' && styles.rowIcon]}>
      {uri ? <Image source={{uri}} resizeMode="contain" accessible={false}
        style={compact ? styles.compactActionImage : styles.actionImage} /> : (
        <Text allowFontScaling={!compact} style={compact ? styles.compactPageText : styles.pageText}>
          {icon}
        </Text>
      )}
    </Pressable>
  );
}

function PageLink({page, onPress, compact = false}: {page: number; onPress: () => void; compact?: boolean}) {
  return <IconButton icon="▯" nativeIcon="page" label={`Open page ${page + 1}`} onPress={onPress} compact={compact} />;
}

type SummaryLine = {page: number; text: string};

function SummaryRows({lines}: {lines: SummaryLine[]}) {
  const [width, setWidth] = useState(0);
  const [measured, setMeasured] = useState<Record<string, string[]>>({});
  const textWidth = Math.max(0, width);
  const candidates = lines.slice(0, SUMMARY_MAX_LINES);
  const keys = candidates.map((line, i) => JSON.stringify([textWidth, i, line.page, line.text]));
  const physicalLines = candidates.flatMap((line, i) =>
    (measured[keys[i]] || []).map(text => ({page: line.page, text}))).slice(0, SUMMARY_MAX_LINES);

  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {textWidth > 0 ? (
        <View style={[styles.measurement, {width: textWidth}]} accessible={false}
          importantForAccessibility="no-hide-descendants">
          {candidates.map((line, i) => (
            <Text key={keys[i]} allowFontScaling={false} style={styles.summaryText}
              onTextLayout={event => {
                const parts = event.nativeEvent.lines.map(part => part.text);
                setMeasured(previous => {
                  const old = previous[keys[i]];
                  if (old && old.length === parts.length && old.every((part, j) => part === parts[j])) {
                    return previous;
                  }
                  return {...previous, [keys[i]]: parts};
                });
              }}>
              {line.text}
            </Text>
          ))}
        </View>
      ) : null}
      {physicalLines.map((line, i) => (
        <View key={`summary-${i}`} style={styles.summaryRow}>
          <Text allowFontScaling={false} numberOfLines={1} style={[styles.summaryText, styles.summaryVisibleText]}>{line.text}</Text>
        </View>
      ))}
    </View>
  );
}

function RecentDateRows({digest, onOpen, dateFormat}: {digest: Digest; onOpen: (page: number) => void; dateFormat: DateFormat}) {
  const [height, setHeight] = useState(0);
  const dates = digest.indexVersion !== undefined && digest.indexVersion >= 3 ? digest.recentDates?.slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.page - a.page).slice(0, 15) : undefined;
  const rowHeight = Math.max(40, Math.min(48, Math.floor(height * PixelRatio.get() / 15) * physicalPixel));
  return (
    <View style={styles.dateContent}>
      <Text style={styles.hint} numberOfLines={1}>Boxed dates · newest first · page headline · {dateFormat}</Text>
      {!dates ? <Text style={styles.hint}>Refresh the index for boxed dates and headlines.</Text> : null}
      {dates?.length === 0 ? <Text style={styles.hint}>No boxed dates found.</Text> : null}
      <View style={styles.dateContent} onLayout={event => setHeight(event.nativeEvent.layout.height)}>
        <ScrollView testID="recent-date-list" nestedScrollEnabled
          scrollEnabled={height > 0 && height < rowHeight * (dates?.length || 0)}>
        {rowHeight > 0 && dates?.map((item, i) => (
          <View key={`date-${item.page}-${i}`} testID={`recent-date-${i}`} style={[styles.dateRow, {height: rowHeight}]}>
            <Text style={styles.dateValue} numberOfLines={1}>{formatDate(item.date, dateFormat)}</Text>
            <Pressable style={styles.dateHeadlineLink} accessibilityRole="button"
              accessibilityLabel={`Open headline: ${item.title || 'Unavailable'}`}
              disabled={!item.title} onPress={() => onOpen(item.titlePage ?? item.page)}>
              <Text style={styles.dateHeadline} numberOfLines={1} ellipsizeMode="tail">
                {item.title || 'No readable headline'}
              </Text>
            </Pressable>
            <PageLink page={item.page} onPress={() => onOpen(item.page)} />
          </View>
        ))}
        </ScrollView>
      </View>
    </View>
  );
}

export default function App(): React.JSX.Element {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [summary, setSummary] = useState({open: 0, overdue: 0});
  const [view, setView] = useState<PanelView>('tasks');
  const refreshVersion = useRef(0);
  const pathRef = useRef('');
  const [currentPath, setCurrentPath] = useState('');
  const [digest, setDigest] = useState<Digest | null>(null);
  const [indexProgress, setIndexProgress] = useState<{path: string; page: number; total: number} | null>(null);
  const [showIndexWarnings, setShowIndexWarnings] = useState(false);
  const [floatingEnabled, setFloatingEnabled] = useState<boolean | null>(null);
  const [floatingBusy, setFloatingBusy] = useState(false);
  const [floatingStateLoading, setFloatingStateLoading] = useState(!!floatingLauncher?.isEnabled);
  const [actionIcons, setActionIcons] = useState<ActionIcons | null>(null);
  const [summaryIntoDigest, setSummaryIntoDigest] = useState<boolean | null>(null);
  const [digestOptionBusy, setDigestOptionBusy] = useState(false);
  const [dateFormat, setDateFormat] = useState<DateFormat>('DD/MM/YYYY');
  const [dateFormatsOpen, setDateFormatsOpen] = useState(false);
  const [dateFormatBusy, setDateFormatBusy] = useState(false);
  const creatingDigest = useRef(false);
  const [digestBusy, setDigestBusy] = useState(false);
  const close = useCallback(async () => {
    if (await PluginManager.closePluginView() !== true) {
      throw new Error('Could not fold the ProducteeV panel');
    }
    DeviceEventEmitter.emit('producteev_panel_visibility', false);
  }, []);
  const selectView = (next: PanelView) => {
    setView(next);
    saveLastFeature(next).catch(error => Alert.alert('ProducteeV', `Could not remember feature: ${String(error)}`));
  };

  useEffect(() => {
    let active = true;
    const loadIcons = async () => {
      try {
        if (!actionIconsModule) throw new Error('Native action icons are unavailable in this build.');
        const icons = await actionIconsModule.getIcons();
        if (!icons.page.startsWith('data:image/png;base64,') || !icons.todo.startsWith('data:image/png;base64,')) {
          throw new Error('Supernote returned invalid action icons.');
        }
        if (active) setActionIcons(icons);
      } catch (error) {
        if (active) Alert.alert('ProducteeV', String(error));
      }
    };
    loadIcons();
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    try {
      const note = await getActiveNote();
      if (version !== refreshVersion.current) return;
      setCurrentPath(note?.path || '');
      if (pathRef.current !== (note?.path || '')) {
        pathRef.current = note?.path || '';
        setDigest(null);
        setTasks([]);
        setSummary({open: 0, overdue: 0});
      }
      if (!note) return;
      const s = await loadState();
      const now = Date.now();
      const scoped = {...s, tasks: s.tasks.filter((task: Task) => task.path === note.path)};
      const {digest: indexed, checkpoint, savedSummary} = await loadNoteData(note.path);
      const visibleIndex = mergeIndexCheckpoint(indexed, checkpoint);
      await assertActiveNote(note);
      if (version !== refreshVersion.current) return;
      setTasks((openTasks(scoped) as Task[]).slice().sort((a, b) => a.due - b.due));
      const c = counts(scoped, now);
      setSummary({open: c.open, overdue: c.overdue});
      setDigest(indexed || checkpoint || savedSummary ? {
        ...(checkpoint || Array.isArray(indexed?.pages) ? deriveDigest({...visibleIndex, updated: indexed?.updated || 0,
          summaryPages: []}, [], [], dateFormat) : indexed || {updated: 0, references: []}),
        partial: !!checkpoint,
        cachedPages: !!checkpoint && !!indexed?.pages?.length,
        summary: savedSummary?.summary,
      } : null);
    } catch (error) {
      if (version !== refreshVersion.current) return;
      setCurrentPath('');
      setTasks([]);
      setDigest(null);
      setSummary({open: 0, overdue: 0});
      if (!(error instanceof NoteContextChangedError)) {
        Alert.alert('ProducteeV', `Could not load tasks: ${String(error)}`);
      }
    }
  }, [dateFormat]);

  useEffect(() => {
    let active = true;
    loadSummaryIntoDigest()
      .then(enabled => { if (active) setSummaryIntoDigest(enabled); })
      .catch(error => { if (active) Alert.alert('ProducteeV', `Could not read Summary into digest: ${String(error)}`); });
    loadDateFormat()
      .then(format => { if (active) setDateFormat(format); })
      .catch(error => { if (active) Alert.alert('ProducteeV', `Could not read date format: ${String(error)}`); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    DeviceEventEmitter.emit('producteev_panel_visibility', true);
    refresh();
    const sub = DeviceEventEmitter.addListener('boxtodo_changed', refresh);
    const contextSub = DeviceEventEmitter.addListener('producteev_active_note_changed', refresh);
    const progressSub = DeviceEventEmitter.addListener('producteev_index_progress', setIndexProgress);
    const menuSub = DeviceEventEmitter.addListener('producteev_main_menu', () => setView('home'));
    const openSub = DeviceEventEmitter.addListener('producteev_panel_open', () => setView('tasks'));
    return () => {
      sub.remove();
      contextSub.remove();
      refreshVersion.current += 1;
      progressSub.remove();
      menuSub.remove();
      openSub.remove();
      DeviceEventEmitter.emit('producteev_panel_visibility', false);
    };
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const readEnabled = async () => {
      try {
        if (floatingLauncher?.isEnabled) {
          const enabled = await floatingLauncher.isEnabled();
          if (active) {
            setFloatingEnabled(enabled);
          }
        }
      } catch (error) {
        if (active) {
          Alert.alert('ProducteeV', `Could not read floating icon state: ${String(error)}`);
        }
      } finally {
        if (active) {
          setFloatingStateLoading(false);
        }
      }
    };
    readEnabled();
    return () => { active = false; };
  }, []);

  const navigateToNotePage = async (path: string, page0: number) => {
    try {
      await openNotePage(path, page0);
      await close();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not open note: ${String(error)}`);
    }
  };
  const openNote = (t: Task) => navigateToNotePage(t.path, t.page0);
  const openTodo = async (t: Task) => {
    try {
      await BoxTodoNative.openTodo(t.taskId);
      await close();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not open To-Do: ${String(error)}`);
    }
  };
  const done = async (t: Task) => {
    try {
      const note = await getActiveNote();
      if (!note || note.path !== t.path) throw new NoteContextChangedError();
      await completeTrackedTask(t.taskId, BoxTodoNative.completeTask, updateState);
      await refresh();
    } catch (error) {
      if (error instanceof NoteContextChangedError) {
        await refresh();
        return;
      }
      Alert.alert('ProducteeV', `Could not complete task: ${String(error)}`);
    }
  };
  const share = async () => {
    try {
      await Share.share({title: 'ProducteeV tasks', message: formatTasksForShare(tasks)});
    } catch (error) {
      try {
        const path = await BoxTodoNative.exportTasks(formatTasksForShare(tasks));
        Alert.alert('Sharing unavailable', `The share dialog could not open. Tasks were exported to ${path}`);
      } catch (exportError) {
        Alert.alert('ProducteeV', `Sharing failed: ${String(error)}. Export failed: ${String(exportError)}`);
      }
    }
  };
  const exportTasks = async () => {
    try {
      const path = await BoxTodoNative.exportTasks(formatTasksForShare(tasks));
      Alert.alert('Tasks exported', `Saved to ${path}`);
    } catch (error) {
      Alert.alert('ProducteeV', `Could not export tasks: ${String(error)}`);
    }
  };
  const setFloating = async (enabled: boolean) => {
    if (!floatingLauncher || typeof floatingLauncher.canShow !== 'function' ||
        typeof floatingLauncher.requestPermission !== 'function' ||
        typeof floatingLauncher.show !== 'function' || typeof floatingLauncher.hide !== 'function') {
      Alert.alert('Floating icon unavailable', 'The floating launcher is not available in this build.');
      return;
    }
    if (floatingBusy) {
      return;
    }
    setFloatingBusy(true);
    try {
      if (enabled && !await floatingLauncher.canShow()) {
        await floatingLauncher.requestPermission();
        Alert.alert('Overlay permission', 'Allow the host app to display over other apps. Then return to the note, open the ProducteeV toolbar, and select Floating icon again.');
        return;
      }
      const result = await (enabled ? floatingLauncher.show() : floatingLauncher.hide());
      if (result === false) {
        throw new Error('The launcher could not change its state.');
      }
      setFloatingEnabled(enabled);
    } catch (error) {
      Alert.alert('ProducteeV', `Could not change floating icon: ${String(error)}`);
    } finally {
      setFloatingBusy(false);
    }
  };
  const toggleFloating = () => {
    if (floatingBusy || floatingStateLoading) {
      return;
    }
    if (floatingEnabled === null) {
      Alert.alert('Floating icon', 'Choose whether to show the floating icon.', [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Hide', onPress: () => setFloating(false)},
        {text: 'Show', onPress: () => setFloating(true)},
      ]);
    } else {
      setFloating(!floatingEnabled);
    }
  };

  const toggleSummaryIntoDigest = async () => {
    if (summaryIntoDigest === null || digestOptionBusy) return;
    setDigestOptionBusy(true);
    const enabled = !summaryIntoDigest;
    try {
      await saveSummaryIntoDigest(enabled);
      setSummaryIntoDigest(enabled);
      DeviceEventEmitter.emit('producteev_digest_option_changed', {path: currentPath, enabled});
    } catch (error) {
      Alert.alert('ProducteeV', `Could not save Summary into digest: ${String(error)}`);
    } finally {
      setDigestOptionBusy(false);
    }
  };
  const chooseDateFormat = async (format: string) => {
    if (dateFormatBusy) return;
    if (!isDateFormat(format)) {
      Alert.alert('ProducteeV', 'Invalid date format.');
      return;
    }
    setDateFormatBusy(true);
    try {
      await saveDateFormat(format);
      setDateFormat(format);
      setDateFormatsOpen(false);
    } catch (error) {
      Alert.alert('ProducteeV', `Could not save date format: ${String(error)}`);
    } finally {
      setDateFormatBusy(false);
    }
  };
  const createDigest = async () => {
    if (creatingDigest.current) return;
    creatingDigest.current = true;
    setDigestBusy(true);
    let written = false;
    try {
      const note = await getActiveNote();
      if (!note || note.path !== currentPath) throw new NoteContextChangedError();
      const data = await loadNoteData(note.path);
      const state = await loadState();
      if (!NativeModules.SavedOcr) throw new Error('Saved Supernote OCR reader is unavailable in this build.');
      const generated = await refreshSavedSummary(note.path, NativeModules.SavedOcr, BoxTodoNative,
        () => assertActiveNote(note), saveNoteSummary, () => DeviceEventEmitter.emit('boxtodo_changed'), {
          cached: data.savedSummary,
          exclusions: summaryExclusions([data.digest, data.checkpoint], state.tasks.filter((task: Task) => task.path === note.path)),
        });
      await syncNativeDigest(note.path, generated.lines.map((line: SummaryLine) => line.text));
      written = true;
      await close();
      await openNativeDigestApp();
    } catch (error) {
      Alert.alert('ProducteeV', `${written ? 'Digest saved, but could not open the native Digest app' : 'Could not create digest'}: ${String(error)}`);
    } finally {
      creatingDigest.current = false;
      setDigestBusy(false);
    }
  };

  const now = Date.now();
  return (
    <ActionIconsContext.Provider value={actionIcons}>
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>ProducteeV</Text>
        {floatingEnabled !== true ? (
          <IconButton icon="−" label="Fold ProducteeV"
            onPress={() => { close().catch(error => Alert.alert('ProducteeV', String(error))); }} />
        ) : null}
      </View>
      <Text style={styles.sub}>
        {summary.open} task(s) ongoing{summary.overdue ? ` · ${summary.overdue} overdue` : ''}
      </Text>
      {indexProgress?.path === currentPath ? (
        <Text style={styles.hint}>Refreshing: {indexProgress.page} / {indexProgress.total} pages · Summary last</Text>
      ) : null}
      <View style={styles.body}>
        <ScrollView style={styles.list} scrollEnabled={view !== 'dates'}
          contentContainerStyle={view === 'dates' ? styles.dateContent : undefined}>
          {view === 'home' ? (
            <View>
              <Text style={styles.rowTitle}>Main menu</Text>
              <Text style={styles.hint}>Detection runs in order: Tasks, Recent, References. Summary follows. ProducteeV opens on Tasks.</Text>
              <Btn label={`Floating icon${floatingEnabled === null ? '' : floatingEnabled ? ': On' : ': Off'}`}
                onPress={toggleFloating} />
              <Btn label={`Summary into digest: ${summaryIntoDigest === null ? 'Loading' : summaryIntoDigest ? 'ON' : 'OFF'}`}
                disabled={summaryIntoDigest === null || digestOptionBusy} onPress={toggleSummaryIntoDigest} />
              <Text style={styles.hint}>ON updates the native Digest automatically. OFF keeps Summary only here; Create digest still lets you export it manually. Existing Digests are never deleted.</Text>
              <Btn label={`Date format: ${dateFormat}`} onPress={() => setDateFormatsOpen(!dateFormatsOpen)} />
              {dateFormatsOpen ? DATE_FORMATS.map(format => (
                <Btn key={format} label={`Use ${format}`} disabled={dateFormatBusy}
                  onPress={() => chooseDateFormat(format)} />
              )) : null}
              <Text style={styles.hint}>DD/MM/YYYY is day/month/year (DD/MM/AAAA). The choice controls numeric date recognition and display. Newest dates always come first.</Text>
              {features.map(feature => (
                <Pressable key={feature.key} accessibilityRole="button" accessibilityLabel={`Open ${feature.title}`}
                  style={styles.featureCard} onPress={() => selectView(feature.key)}>
                  <Text style={styles.rowTitle}>{feature.title}</Text>
                  <Text style={styles.hint}>{feature.description}</Text>
                </Pressable>
              ))}
              <View style={styles.featureCard}>
                <Text style={styles.rowTitle}>Floating icon</Text>
                <Text style={styles.hint}>
                  Use the Floating icon option above to show or hide the shortcuts at the bottom-right of Notes.
                  Tap the shortcut to unfold or fold ProducteeV. Your choice is saved.
                  Tap the gear to its left to open this menu.
                  When hidden, open ProducteeV from the Notes toolbar and use the − icon to fold it.
                </Text>
              </View>
            </View>
          ) : view === 'tasks' ? (
            <>
              <Text style={styles.hint}>
                Draw a small empty square (≤ 1 cm) to the right of a line of handwriting to turn it into a To-Do due in 7 days.
                Tick the square to complete it.
              </Text>
              <View style={styles.actions}>
                <Btn label="Share tasks" onPress={share} />
                <Btn label="Export tasks" onPress={exportTasks} />
              </View>
              {tasks.length === 0 ? <Text style={styles.empty}>No open box tasks.</Text> : null}
              {tasks.map(t => (
                <View key={t.taskId} style={styles.row}>
                  <View style={styles.rowContent}>
                    <Text style={styles.rowTitle}>{t.due < now ? 'Overdue: ' : ''}{t.title}</Text>
                    <Text style={styles.rowMeta}>{noteName(t.path)} · page {t.page0 + 1} · due {fmt(t.due)}</Text>
                  </View>
                  <View style={styles.rowActions}>
                    <PageLink page={t.page0} onPress={() => openNote(t)} />
                    <IconButton icon="☑" nativeIcon="todo" label={`Open To-Do: ${t.title}`} onPress={() => openTodo(t)} />
                    <IconButton icon="✓" label={`Mark done: ${t.title}`} onPress={() => done(t)} />
                  </View>
                </View>
              ))}
            </>
          ) : (
            <View style={view === 'dates' ? styles.dateContent : undefined}>
              <Text style={styles.rowTitle} numberOfLines={view === 'dates' ? 1 : undefined}>
                {currentPath ? noteName(currentPath) : 'No current note'}
              </Text>
              <Text style={styles.hint} numberOfLines={view === 'dates' ? 2 : undefined}>
                {view === 'summary' ? 'Summary uses saved OCR across the whole note.' :
                  digest?.cachedPages ? 'Partial index; unscanned pages use the last saved index.' :
                    digest?.partial ? 'Indexing in progress; showing completed pages.' : digest?.updated ? `Indexed ${new Date(digest.updated).toLocaleString()}` : 'Indexing has not completed.'}
                {view === 'dates' ? ' OCR may miss dates.' : ' OCR may miss text. Open ProducteeV from the note to return here.'}
              </Text>
              {indexProgress?.path === currentPath ? (
                <Text style={styles.hint}>Indexing: {indexProgress.page} / {indexProgress.total} pages.</Text>
              ) : null}
              {digest?.warnings?.length ? (
                <View>
                  <Text style={styles.hint} numberOfLines={view === 'dates' ? 2 : undefined}>
                    Incomplete index: Supernote could not read some content on {digest.warnings.length} page(s). Results may be missing.
                  </Text>
                  {view !== 'dates' && view !== 'summary' ? <Btn label={showIndexWarnings ? 'Hide incomplete pages' : 'Show incomplete pages'}
                    onPress={() => setShowIndexWarnings(!showIndexWarnings)} /> : null}
                  {view !== 'dates' && view !== 'summary' && showIndexWarnings && digest.warnings.map(warning => (
                    <View key={warning.page} style={styles.row}>
                      <Text style={[styles.hint, styles.rowContent]}>Page {warning.page + 1}: {warning.parts.join(', ')}.</Text>
                      <PageLink page={warning.page} onPress={() => navigateToNotePage(currentPath, warning.page)} />
                    </View>
                  ))}
                </View>
              ) : null}
              {currentPath ? (
                <Btn label="Refresh index" onPress={() => DeviceEventEmitter.emit('producteev_refresh_digest', currentPath)} />
              ) : null}
              {view === 'references' ? (
                <Text style={styles.hint}>
                  Write text followed by #, for example: AA7892-5 #. Numbered markers such as #007 also work.
                  {digest?.references.length === 0 ? ' No references found yet.' : ''}
                </Text>
              ) : null}
              {view === 'references' && digest ? digest.references.flatMap(reference =>
                  reference.pages.map((item, i) => (
                    <View key={`${reference.value}-${item.page}-${i}`} style={styles.row}>
                      <View style={styles.rowContent}>
                        <Text style={styles.rowTitle} numberOfLines={1}>{item.markerOnly
                          ? `${item.text} #` : `${item.text ? `${item.text} ` : ''}#${reference.value}`}</Text>
                        <Text style={styles.rowMeta}>Page {item.page + 1} · {item.count} occurrence(s)</Text>
                      </View>
                      <PageLink page={item.page} onPress={() => navigateToNotePage(currentPath, item.page)} />
                    </View>
                  ))) : null}
              {view === 'summary' ? (
                <View>
                  <Btn label={digestBusy ? 'Creating digest…' : 'Create digest'}
                    disabled={digestBusy || !digest?.summary?.lines?.length || !currentPath}
                    onPress={createDigest} />
                  <Text style={styles.hint}>
                    A back-cover-style synopsis of the whole note, using saved English/French OCR.
                    Headlines, tasks and references are excluded. Short notes may need fewer lines.
                  </Text>
                  {!digest?.summary?.lines ? <Text style={styles.hint}>Refresh the index to create a summary.</Text> : null}
                  {digest?.summary?.lines?.length === 0 ? <Text style={styles.hint}>No eligible saved OCR body text. Run Supernote recognition in Notes, then reopen ProducteeV.</Text> : null}
                  {digest?.summary?.lines ? (
                    <SummaryRows lines={digest.summary.lines} />
                  ) : null}
                </View>
              ) : null}
              {view === 'dates' && digest ? (
                <RecentDateRows digest={digest} dateFormat={dateFormat} onOpen={page => navigateToNotePage(currentPath, page)} />
              ) : null}
            </View>
          )}
        </ScrollView>
        <View style={styles.sidebar}>
          <Btn label="Tasks" onPress={() => selectView('tasks')} />
          <Btn label="Recent" onPress={() => selectView('dates')} />
          <Btn label="References" onPress={() => selectView('references')} />
          <Btn label="Summary" onPress={() => selectView('summary')} />
          {floatingEnabled !== true ? <View style={styles.menuDock}>
            <IconButton icon="⚙" label="Main menu" onPress={() => selectView('home')} />
          </View> : null}
        </View>
      </View>
    </View>
    </ActionIconsContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#fff', padding: 12},
  header: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  title: {fontSize: 24, fontWeight: 'bold', color: '#000'},
  sub: {fontSize: 18, color: '#000', marginBottom: 8},
  body: {flex: 1, flexDirection: 'row'},
  list: {flex: 1},
  dateContent: {flex: 1, minHeight: 0},
  dateRow: {flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: '#000', overflow: 'hidden'},
  dateValue: {fontSize: 16, color: '#000', width: 102},
  dateHeadlineLink: {flex: 1, minWidth: 0, marginHorizontal: 8},
  dateHeadline: {fontSize: 18, color: '#000'},
  sidebar: {width: 130, borderLeftWidth: 1, borderColor: '#000', paddingLeft: 8, paddingBottom: 55},
  menuDock: {position: 'absolute', bottom: 0, right: 55},
  hint: {fontSize: 16, color: '#000', marginVertical: 6},
  featureCard: {borderTopWidth: 1, borderColor: '#000', paddingVertical: 10, paddingRight: 8},
  empty: {fontSize: 18, color: '#000', marginTop: 16},
  row: {borderTopWidth: 1, borderColor: '#000', paddingVertical: 8, flexDirection: 'row', alignItems: 'center'},
  rowContent: {flex: 1, minWidth: 0},
  rowActions: {flexDirection: 'row', alignItems: 'center', marginLeft: 4},
  rowTitle: {fontSize: 20, color: '#000'},
  rowMeta: {fontSize: 16, color: '#000', marginTop: 3},
  actions: {flexDirection: 'row', flexWrap: 'wrap', marginVertical: 6},
  btn: {borderWidth: 1, borderColor: '#000', paddingHorizontal: 8, paddingVertical: 6, marginRight: 4, marginBottom: 4, backgroundColor: '#fff'},
  btnText: {fontSize: 16, color: '#000'},
  iconAction: {width: 32, minHeight: 32, justifyContent: 'center', alignItems: 'center', marginLeft: 4},
  rowIcon: {width: 40, height: 40, minHeight: 40, borderWidth: 1, borderColor: '#000', borderRadius: 20},
  pageText: {fontSize: 21, color: '#000', includeFontPadding: false},
  actionImage: {width: 22, height: 22},
  compactActionImage: {width: 22, height: 22},
  measurement: {position: 'absolute', left: -10000, top: 0},
  summaryRow: {minHeight: 32, flexDirection: 'row', alignItems: 'center'},
  summaryText: {fontSize: 20, lineHeight: 26, includeFontPadding: false, color: '#000'},
  summaryVisibleText: {flex: 1},
  compactPageLink: {width: 32, alignItems: 'center', justifyContent: 'center', height: 32},
  compactPageText: {fontSize: 21, includeFontPadding: false, color: '#000'},
});
