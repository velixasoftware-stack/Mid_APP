/**
 * Bridge to the Velixa LIMS mobile app (Flutter, InAppWebView). Inside the app
 * window.flutter_inappwebview exists and the website hands phone-only jobs to
 * it: saving/sharing a downloaded file, printing (Android print service) and
 * scanning a barcode with the camera. In a normal browser none of this is
 * used and everything works as before.
 */

export function isMobileApp() {
  return typeof window !== 'undefined' && !!window.flutter_inappwebview?.callHandler;
}

function call(name, ...args) {
  return window.flutter_inappwebview.callHandler(name, ...args);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Saves a file on the phone and opens the Share sheet (WhatsApp, email, Files ...). */
export async function saveFileInApp(blob, filename) {
  const data = await blobToBase64(blob);
  return call('saveFile', { filename, mime: blob.type || 'application/octet-stream', data });
}

/** Opens the camera scanner; resolves to the scanned text, or '' if cancelled. */
export async function scanBarcodeInApp() {
  if (!isMobileApp()) return '';
  return (await call('scanBarcode')) || '';
}

/**
 * Called once at start-up: inside the app, window.print() goes to the phone's
 * print service (printer or "Save as PDF"), and a class lets CSS adapt.
 */
export function installMobileAppBridge() {
  const setup = () => {
    if (!isMobileApp()) return false;
    document.documentElement.classList.add('in-mobile-app');
    window.print = () => { call('print').catch(() => {}); };
    return true;
  };
  if (setup()) return;
  // The app's bridge becomes available a moment after the page starts.
  window.addEventListener('flutterInAppWebViewPlatformReady', setup, { once: true });
}
