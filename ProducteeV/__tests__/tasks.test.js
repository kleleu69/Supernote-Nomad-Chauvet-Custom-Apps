import {completeTrackedTask, formatTasksForShare} from '../src/tasks';

describe('task completion', () => {
  test('only marks the local task done after the provider confirms', async () => {
    const state = {tasks: [{taskId: '1', status: 'open'}]};
    const update = jest.fn(async fn => fn(state));
    await completeTrackedTask('1', async () => true, update, () => 123);
    expect(state.tasks[0]).toEqual({taskId: '1', status: 'done', doneAt: 123});
  });

  test('leaves the local task open when provider completion fails', async () => {
    const update = jest.fn();
    await expect(completeTrackedTask('1', async () => false, update)).rejects.toThrow('did not confirm');
    expect(update).not.toHaveBeenCalled();
    await expect(completeTrackedTask('1', async () => { throw new Error('provider unavailable'); }, update))
      .rejects.toThrow('provider unavailable');
    expect(update).not.toHaveBeenCalled();
  });
});

test('share text includes task, note and page or an empty-list message', () => {
  const text = formatTasksForShare([{title: 'Call', path: '/Note/Work.note', page0: 2, due: 0}]);
  expect(text).toContain('Call');
  expect(text).toContain('Work, page 3');
  expect(formatTasksForShare([])).toContain('No open tasks.');
});
