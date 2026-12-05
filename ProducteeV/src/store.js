/** Keep the original state path so existing BoxTodo tasks remain available. */
import {NativeModules} from 'react-native';

const {BoxTodoNative} = NativeModules;
export const STATE_PATH = '/storage/emulated/0/MyStyle/boxtodo-state.json';

let cache = null;
let chain = Promise.resolve();

export async function loadState() {
  if (cache) return cache;
  const txt = await BoxTodoNative.readText(STATE_PATH);
  const s = txt ? JSON.parse(txt) : {tasks: []};
  if (!s || !Array.isArray(s.tasks)) throw new Error('Invalid ProducteeV task data.');
  cache = s;
  return cache;
}

/** Run `fn(state)` serialized; persist when it returns true. */
export function updateState(fn) {
  const run = chain.then(async () => {
    const s = JSON.parse(JSON.stringify(await loadState()));
    const changed = await fn(s);
    if (changed) {
      // Keep finished tasks for a while (history in the panel), then drop them.
      const cutoff = Date.now() - 60 * 24 * 60 * 60 * 1000;
      s.tasks = s.tasks.filter(t => t.status === 'open' || (t.created || 0) > cutoff);
      await BoxTodoNative.writeText(STATE_PATH, JSON.stringify(s, null, 1));
      cache = s;
    }
    return s;
  });
  chain = run.catch(() => {});
  return run;
}
