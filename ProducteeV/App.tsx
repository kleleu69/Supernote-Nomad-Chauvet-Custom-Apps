import React, {useCallback, useEffect, useState} from 'react';
import {Alert, DeviceEventEmitter, NativeModules, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View} from 'react-native';
import {PluginCommAPI, PluginManager} from 'sn-plugin-lib';
import {loadState, updateState} from './src/store';
import {counts, noteName, openTasks} from './src/geometry';
import {completeTrackedTask, formatTasksForShare} from './src/tasks';
import {confirmPossibleDate, loadDigests, removeDateConfirmation, saveOcrCorrection} from './src/digestStore';
import {openNotePage} from './src/navigation';

const {BoxTodoNative} = NativeModules;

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
  updated: number;
  references: {value: string; count: number; pages: {page: number; count: number}[]}[];
  headings: {page: number; text: string}[];
  extracts: {page: number; text: string}[];
  pages?: {page: number; text: string; recognitionUnavailable?: boolean}[];
  warnings?: {page: number; parts: string[]}[];
  corrections?: {page: number; source: string; text: string}[];
  summary?: {sentences: {page: number; text: string}[]; limited: boolean};
  recentDates?: {date: string; text: string; page: number; title: string}[];
  possibleDates?: {date: string; text: string; source: string; page: number; y: number}[];
  confirmedDates?: {date: string; text: string; source: string; page: number; y: number}[];
};

type OcrEdit = {
  path: string;
  page: number;
  source: string;
  previous: string | null;
  text: string;
};

function fmt(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function Btn({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={styles.btn}>
      <Text style={styles.btnText}>{label}</Text>
    </Pressable>
  );
}

export default function App(): React.JSX.Element {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [summary, setSummary] = useState({open: 0, overdue: 0});
  const [view, setView] = useState<'tasks' | 'references' | 'summary' | 'ocr' | 'dates'>('tasks');
  const [currentPath, setCurrentPath] = useState('');
  const [digest, setDigest] = useState<Digest | null>(null);
  const [ocrEdit, setOcrEdit] = useState<OcrEdit | null>(null);
  const [indexProgress, setIndexProgress] = useState<{path: string; page: number; total: number} | null>(null);
  const [showIndexWarnings, setShowIndexWarnings] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await loadState();
      const now = Date.now();
      setTasks((openTasks(s) as Task[]).slice().sort((a, b) => a.due - b.due));
      const c = counts(s, now);
      setSummary({open: c.open, overdue: c.overdue});
      const current: unknown = await PluginCommAPI.getCurrentFilePath();
      if (!current || typeof current !== 'object' || !('success' in current) || current.success !== true ||
          !('result' in current)) throw new Error('Cannot identify the current note');
      const path = typeof current.result === 'string' ? current.result : '';
      setCurrentPath(path);
      const digests = await loadDigests();
      setDigest(path ? digests[path] || null : null);
    } catch (error) {
      Alert.alert('ProducteeV', `Could not load tasks: ${String(error)}`);
    }
  }, []);

  useEffect(() => {
    refresh();
    const sub = DeviceEventEmitter.addListener('boxtodo_changed', refresh);
    const progressSub = DeviceEventEmitter.addListener('producteev_index_progress', setIndexProgress);
    return () => { sub.remove(); progressSub.remove(); };
  }, [refresh]);

  const close = () => PluginManager.closePluginView();
  const navigateToNotePage = async (path: string, page0: number) => {
    try {
      await openNotePage(path, page0);
      close();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not open note: ${String(error)}`);
    }
  };
  const openNote = (t: Task) => navigateToNotePage(t.path, t.page0);
  const openTodo = async (t: Task) => {
    try {
      await BoxTodoNative.openTodo(t.taskId);
      close();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not open To-Do: ${String(error)}`);
    }
  };
  const done = async (t: Task) => {
    try {
      await completeTrackedTask(t.taskId, BoxTodoNative.completeTask, updateState);
      await refresh();
    } catch (error) {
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
  const saveOcr = async () => {
    if (!ocrEdit) return;
    try {
      if (currentPath !== ocrEdit.path) throw new Error('The active note changed.');
      await saveOcrCorrection(ocrEdit.path, ocrEdit.page, ocrEdit.source, ocrEdit.previous, ocrEdit.text);
      setOcrEdit(null);
      await refresh();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not save OCR correction: ${String(error)}`);
    }
  };
  const confirmDate = async (item: {page: number; y: number; source: string; text: string}) => {
    try {
      await confirmPossibleDate(currentPath, item.page, item.y, item.source, item.text);
      await refresh();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not confirm date: ${String(error)}`);
    }
  };
  const undoDate = async (item: {page: number; y: number; source: string; text: string}) => {
    try {
      await removeDateConfirmation(currentPath, item.page, item.y, item.source, item.text);
      await refresh();
    } catch (error) {
      Alert.alert('ProducteeV', `Could not remove confirmation: ${String(error)}`);
    }
  };

  const now = Date.now();
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>☐ ProducteeV</Text>
        <Btn label="Close" onPress={close} />
      </View>
      <Text style={styles.sub}>
        {summary.open} task(s) ongoing{summary.overdue ? ` · ${summary.overdue} overdue` : ''}
      </Text>
      <Text style={styles.hint}>
        Draw a small empty square (≤ 1 cm) to the right of a line of handwriting to turn it into a To-Do due in 7 days.
        Tick the square to complete it.
      </Text>
      <View style={styles.actions}>
        <Btn label="Share tasks" onPress={share} />
        <Btn label="Export tasks" onPress={exportTasks} />
      </View>
      <View style={styles.actions}>
        <Btn label="Tasks" onPress={() => setView('tasks')} />
        <Btn label="References" onPress={() => setView('references')} />
        <Btn label="Note overview" onPress={() => setView('summary')} />
        <Btn label="Review OCR" onPress={() => setView('ocr')} />
        <Btn label="Recent dates" onPress={() => setView('dates')} />
      </View>
      <ScrollView style={styles.list}>
        {view !== 'tasks' ? (
          <View>
            <Text style={styles.rowTitle}>{currentPath ? noteName(currentPath) : 'No current note'}</Text>
            <Text style={styles.hint}>
              {digest ? `Indexed ${new Date(digest.updated).toLocaleString()}` : 'Indexing has not completed.'}
              {' '}OCR may miss text. Open ProducteeV from the note to return here.
            </Text>
            {indexProgress?.path === currentPath ? (
              <Text style={styles.hint}>Indexing: {indexProgress.page} / {indexProgress.total} pages.</Text>
            ) : null}
            {digest?.warnings?.length ? (
              <View>
                <Text style={styles.hint}>
                  Incomplete index: Supernote could not read some content on {digest.warnings.length} page(s). Results may be missing.
                </Text>
                <Btn label={showIndexWarnings ? 'Hide incomplete pages' : 'Show incomplete pages'}
                  onPress={() => setShowIndexWarnings(!showIndexWarnings)} />
                {showIndexWarnings && digest.warnings.map(warning => (
                  <Text key={warning.page} style={styles.hint}>
                    Page {warning.page + 1}: {warning.parts.join(', ')}.
                  </Text>
                ))}
              </View>
            ) : null}
            {currentPath ? (
              <Btn label="Refresh index" onPress={() => DeviceEventEmitter.emit('producteev_refresh_digest', currentPath)} />
            ) : null}
            {view === 'references' && digest ? digest.references.map(reference => (
              <View key={reference.value} style={styles.row}>
                <Text style={styles.rowTitle}>{reference.value} · {reference.count} occurrence(s)</Text>
                <View style={styles.actions}>
                  {reference.pages.map(item => (
                    <Btn key={item.page} label={`Page ${item.page + 1} (${item.count})`}
                      onPress={() => navigateToNotePage(currentPath, item.page)} />
                  ))}
                </View>
              </View>
            )) : null}
            {view === 'summary' && digest ? (
              <View>
                <Text style={styles.hint}>Offline extractive summary: selected OCR passages, not AI-written or grouped by title.</Text>
                {!digest.summary ? <Text style={styles.hint}>Refresh the index to create a summary.</Text> : null}
                {digest.summary?.limited ? <Text style={styles.hint}>Summary limited to the first 2,000 passages.</Text> : null}
                {digest.summary?.sentences.map((sentence, i) => (
                  <View key={`summary-${i}`} style={styles.row}>
                    <Text style={styles.rowMeta}>{sentence.text}</Text>
                    <Btn label={`Page ${sentence.page + 1}`} onPress={() => navigateToNotePage(currentPath, sentence.page)} />
                  </View>
                ))}
                <Text style={styles.hint}>First-style titles and page excerpts:</Text>
                {digest.headings.map((heading, i) => (
                  <View key={`heading-${i}`} style={styles.row}>
                    <Text style={styles.rowTitle}>{heading.text}</Text>
                    <Btn label={`Page ${heading.page + 1}`} onPress={() => navigateToNotePage(currentPath, heading.page)} />
                  </View>
                ))}
                {digest.extracts.map(extract => (
                  <View key={`extract-${extract.page}`} style={styles.row}>
                    <Text style={styles.rowMeta}>{extract.text}</Text>
                    <Btn label={`Page ${extract.page + 1}`} onPress={() => navigateToNotePage(currentPath, extract.page)} />
                  </View>
                ))}
              </View>
            ) : null}
            {view === 'dates' && digest ? (
              <View>
                <Text style={styles.hint}>Dates with a year in the top 20% of pages, newest first. Check OCR results.</Text>
                {!digest.recentDates ? <Text style={styles.hint}>Refresh the index to find dates.</Text> : null}
                {digest.recentDates?.length === 0 ? <Text style={styles.hint}>No dated page headers found.</Text> : null}
                {digest.recentDates?.map((item, i) => (
                  <View key={`date-${item.page}-${i}`} style={styles.row}>
                    <Text style={styles.rowTitle}>{item.date}{item.title ? ` · ${item.title}` : ''}</Text>
                    <Text style={styles.rowMeta}>{item.text}</Text>
                    <Btn label={`Page ${item.page + 1}`} onPress={() => navigateToNotePage(currentPath, item.page)} />
                  </View>
                ))}
                {digest.possibleDates?.length ? (
                  <Text style={styles.hint}>Possible dates: check the page before confirming. Numbers may not be dates.</Text>
                ) : null}
                {digest.possibleDates?.map((item, i) => (
                  <View key={`possible-date-${item.page}-${i}`} style={styles.row}>
                    <Text style={styles.rowTitle}>Possible {item.date} · Page {item.page + 1}</Text>
                    <Text style={styles.rowMeta}>OCR: {item.source}{'\n'}Suggestion: {item.text}</Text>
                    <Btn label={`View page ${item.page + 1}`} onPress={() => navigateToNotePage(currentPath, item.page)} />
                    <Btn label="Confirm this date" onPress={() => confirmDate(item)} />
                  </View>
                ))}
                {digest.confirmedDates?.map((item, i) => (
                  <View key={`confirmed-date-${item.page}-${i}`} style={styles.row}>
                    <Text style={styles.rowMeta}>Confirmed {item.date} · Page {item.page + 1} · OCR: {item.source}</Text>
                    <Btn label="Undo date confirmation" onPress={() => undoDate(item)} />
                  </View>
                ))}
              </View>
            ) : null}
            {view === 'ocr' && digest ? (
              <View>
                <Text style={styles.hint}>Corrections affect ProducteeV references and overview only, not dates, the original note or Supernote OCR. OCR text is stored on the device.</Text>
                {!digest.pages ? <Text style={styles.hint}>Refresh the index to review OCR.</Text> : null}
                {digest.corrections?.filter(correction => !digest.pages?.some(page => page.page === correction.page)).map(correction => (
                  <Text key={`missing-${correction.page}`} style={styles.hint}>
                    A saved correction for page {correction.page + 1} is retained but its page is missing.
                  </Text>
                ))}
                {digest.pages?.map(page => {
                  const correction = digest.corrections?.find(item => item.page === page.page);
                  const conflict = correction && correction.source !== page.text;
                  const editing = ocrEdit && ocrEdit.path === currentPath && ocrEdit.page === page.page;
                  return (
                    <View key={`ocr-${page.page}`} style={styles.row}>
                      <Text style={styles.rowTitle}>Page {page.page + 1}</Text>
                      {page.recognitionUnavailable ? <Text style={styles.hint}>Handwriting recognition failed on this page; you can add its text manually.</Text> : null}
                      {conflict ? <Text style={styles.hint}>OCR changed; the saved correction is retained but not applied. Review before saving.</Text> : null}
                      {editing && ocrEdit ? (
                        <>
                          <Text style={styles.hint}>Current recognized text: {page.text || '(empty)'}</Text>
                          <TextInput
                            multiline
                            value={ocrEdit.text}
                            onChangeText={text => setOcrEdit({...ocrEdit, text})}
                            style={styles.ocrInput}
                            accessibilityLabel={`OCR correction page ${page.page + 1}`}
                          />
                          <View style={styles.actions}>
                            <Btn label="Save correction" onPress={saveOcr} />
                            <Btn label="Cancel" onPress={() => setOcrEdit(null)} />
                          </View>
                        </>
                      ) : (
                        <>
                          <Text style={styles.rowMeta}>{correction && !conflict ? correction.text : page.text || '(empty)'}</Text>
                          <Btn label="Review page" onPress={() => setOcrEdit({
                            path: currentPath, page: page.page, source: page.text,
                            previous: correction ? JSON.stringify(correction) : null,
                            text: correction ? correction.text : page.text,
                          })} />
                        </>
                      )}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}
        {view === 'tasks' ? (
          <>
        {tasks.length === 0 ? <Text style={styles.empty}>No open box tasks.</Text> : null}
        {tasks.map(t => (
          <View key={t.taskId} style={styles.row}>
            <Text style={styles.rowTitle}>
              {t.due < now ? '⚠ ' : '☐ '}
              {t.title}
            </Text>
            <Text style={styles.rowMeta}>
              {noteName(t.path)} · page {t.page0 + 1} · due {fmt(t.due)}
            </Text>
            <View style={styles.actions}>
              <Btn label="Open note" onPress={() => openNote(t)} />
              <Btn label="Open To-Do" onPress={() => openTodo(t)} />
              <Btn label="Mark done" onPress={() => done(t)} />
            </View>
          </View>
        ))}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#fff', padding: 16},
  header: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  title: {fontSize: 28, fontWeight: 'bold', color: '#000'},
  sub: {fontSize: 20, color: '#000', marginTop: 6},
  hint: {fontSize: 16, color: '#000', marginTop: 6, marginBottom: 6},
  list: {flex: 1},
  empty: {fontSize: 18, color: '#000', marginTop: 16},
  row: {borderTopWidth: 2, borderColor: '#000', paddingVertical: 8},
  rowTitle: {fontSize: 20, color: '#000'},
  rowMeta: {fontSize: 16, color: '#000', marginTop: 3},
  ocrInput: {borderWidth: 2, borderColor: '#000', color: '#000', fontSize: 16, minHeight: 120, textAlignVertical: 'top'},
  actions: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 6, marginBottom: 6},
  btn: {borderWidth: 2, borderColor: '#000', borderRadius: 6, paddingHorizontal: 12, paddingVertical: 7, marginRight: 8, marginBottom: 4},
  btnText: {fontSize: 17, color: '#000'},
});
