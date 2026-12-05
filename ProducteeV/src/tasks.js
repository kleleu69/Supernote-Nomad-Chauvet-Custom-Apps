import {noteName} from './geometry';

export async function completeTrackedTask(taskId, completeTask, updateState, now = Date.now) {
  const completed = await completeTask(taskId);
  if (!completed) {
    throw new Error('The To-Do app did not confirm completion. Refresh and try again.');
  }
  await updateState(state => {
    const task = state.tasks.find(item => item.taskId === taskId);
    if (!task) throw new Error('The completed task is missing from ProducteeV.');
    task.status = 'done';
    task.doneAt = now();
    return true;
  });
}

export function formatTasksForShare(tasks) {
  const lines = tasks.map(task => {
    const due = new Date(task.due);
    const date = Number.isFinite(due.getTime()) ? due.toLocaleDateString() : 'unknown';
    return `- ${task.title}\n  ${noteName(task.path)}, page ${task.page0 + 1}; due ${date}`;
  });
  return ['ProducteeV - open tasks', '', ...(lines.length ? lines : ['No open tasks.'])].join('\n');
}
