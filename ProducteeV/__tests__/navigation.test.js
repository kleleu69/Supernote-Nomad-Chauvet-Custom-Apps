const mockOpenFile = jest.fn();

jest.mock('sn-plugin-lib', () => ({
  PluginFileAPI: {openFile: (...args) => mockOpenFile(...args)},
}));

import {openNotePage} from '../src/navigation';

beforeEach(() => mockOpenFile.mockReset());

test('opens the zero-based page through the Supernote file API', async () => {
  mockOpenFile.mockResolvedValue({success: true, result: true});
  await openNotePage('/example.note', 2);
  expect(mockOpenFile).toHaveBeenCalledWith('/example.note', 2);
});

test.each([
  {success: true, result: false},
  {success: false, error: {message: 'Note unavailable'}},
])('reports failure when the note was not opened', async response => {
  mockOpenFile.mockResolvedValue(response);
  await expect(openNotePage('/example.note', 2)).rejects.toThrow();
});
