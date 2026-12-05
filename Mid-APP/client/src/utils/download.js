import api from '../api/client';
import { isMobileApp, saveFileInApp } from './nativeApp';

export async function downloadFile(url, filename) {
  const { data } = await api.get(url, { responseType: 'blob' });
  // In the mobile app the phone saves the file and offers Share instead.
  if (isMobileApp()) {
    await saveFileInApp(data, filename);
    return;
  }
  const blobUrl = window.URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(blobUrl);
}
