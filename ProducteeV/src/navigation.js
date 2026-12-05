import {PluginFileAPI} from 'sn-plugin-lib';

export async function openNotePage(path, page) {
  const response = await PluginFileAPI.openFile(path, page);
  if (!response || response.success !== true || response.result !== true) {
    throw new Error(response?.error?.message || 'Supernote could not open the note page');
  }
}
