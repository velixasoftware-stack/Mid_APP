/**
 * Barcode labels at sample collection - raw printing to a label printer
 * through QZ Tray (https://qz.io, free; must be installed and running on the
 * collection PC). Sends printer commands directly - ZPL (Zebra and most
 * clones) or TSPL (TSC) - so labels print silently, without the print dialog.
 * Settings come per lab from Chief Admin > Lab Integration (GET /lab/label-config).
 */
import api from '../api/client';

const QZ_SRC = 'https://cdn.jsdelivr.net/npm/qz-tray@2.2.4/qz-tray.js';
let qzLoading = null;

function loadQz() {
  if (window.qz) return Promise.resolve(window.qz);
  if (!qzLoading) {
    qzLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = QZ_SRC;
      s.async = true;
      s.onload = () => (window.qz ? resolve(window.qz) : reject(new Error('QZ Tray script did not load')));
      s.onerror = () => { qzLoading = null; reject(new Error('Could not load the QZ Tray script (internet?)')); };
      document.head.appendChild(s);
    });
  }
  return qzLoading;
}

async function connectQz() {
  const qz = await loadQz();
  if (!qz.websocket.isActive()) {
    // No signing certificate set up: QZ Tray asks once to allow this site.
    qz.security.setCertificatePromise((resolve) => resolve());
    qz.security.setSignaturePromise(() => (resolve) => resolve());
    try {
      await qz.websocket.connect({ retries: 1, delay: 1 });
    } catch {
      throw new Error('QZ Tray is not running on this PC - start QZ Tray (or install it from qz.io) and try again.');
    }
  }
  return qz;
}

/** Printer names on this PC (for the settings screen). */
export async function listPrinters() {
  const qz = await connectQz();
  return qz.printers.find();
}

const clean = (v) => String(v ?? '').replace(/[\^~\\"]/g, ' ').replace(/\s+/g, ' ').trim();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d) => { const x = d ? new Date(d) : new Date(); return `${String(x.getDate()).padStart(2, '0')}-${MONTHS[x.getMonth()]}-${String(x.getFullYear()).slice(2)} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };

/** The text lines printed on a label, from a lab sample (as listed on the Laboratory screen). */
function labelLines(sample, cfg) {
  const bill = sample.BillItem?.Bill || {};
  const p = bill.Patient || {};
  const f = cfg.fields || {};
  const ageGender = [p.age ? `${p.age}${p.ageUnit === 'Months' ? 'M' : p.ageUnit === 'Days' ? 'D' : 'Y'}` : '', p.gender ? p.gender[0].toUpperCase() : ''].filter(Boolean).join('/');
  const top = [f.patientName && clean(p.name), f.ageGender && ageGender].filter(Boolean).join('  ');
  const mid = [f.testName && clean(sample.BillItem?.TestMaster?.testName)].filter(Boolean).join('');
  const bottom = [f.billNo && bill.billNo ? `Bill ${bill.billNo}` : '', f.umr && p.umr, f.date && shortDate(sample.collectedAt)].filter(Boolean).join('  ');
  return { top, mid, bottom, lab: f.labName ? clean(cfg.labName) : '' };
}

/** Code 128 module width (dots) so the barcode fits the label: ~11 modules per character + 35. */
function moduleFor(code, widthDots) {
  const modules = 11 * String(code).length + 35;
  return Math.max(1, Math.min(3, Math.floor((widthDots - 16) / modules)));
}

export function buildZpl(sample, cfg) {
  const dpmm = (cfg.dpi || 203) / 25.4;
  const W = Math.round(cfg.widthMm * dpmm);
  const H = Math.round(cfg.heightMm * dpmm);
  const L = labelLines(sample, cfg);
  const font = Math.max(16, Math.round(2.4 * dpmm)); // ~2.4 mm text
  const lineH = Math.round(font * 1.15);
  let y = Math.round(1.2 * dpmm);
  const out = ['^XA', '^CI28', `^PW${W}`, `^LL${H}`, '^LH0,0'];
  const text = (t) => { if (!t) return; out.push(`^FO${Math.round(1.5 * dpmm)},${y}^A0N,${font},${font}^FB${W - Math.round(3 * dpmm)},1,0,L^FD${t}^FS`); y += lineH; };
  if (L.lab) text(L.lab);
  text(L.top);
  const reserveBottom = (L.mid ? lineH : 0) + (L.bottom ? lineH : 0) + Math.round(1 * dpmm);
  const textUnder = font; // human-readable barcode text
  const barH = Math.max(Math.round(5 * dpmm), H - y - reserveBottom - textUnder - Math.round(2 * dpmm));
  const mod = moduleFor(sample.barcode, W);
  const barW = (11 * String(sample.barcode).length + 35) * mod;
  out.push(`^FO${Math.max(8, Math.round((W - barW) / 2))},${y}^BY${mod},2,${barH}^BCN,${barH},Y,N,N^FD${clean(sample.barcode)}^FS`);
  y += barH + textUnder + Math.round(1 * dpmm);
  text(L.mid);
  text(L.bottom);
  out.push(`^PQ${cfg.copies || 1},0,1,N`, '^XZ');
  return `${out.join('\n')}\n`;
}

export function buildTspl(sample, cfg) {
  const dpmm = (cfg.dpi || 203) / 25.4;
  const W = Math.round(cfg.widthMm * dpmm);
  const H = Math.round(cfg.heightMm * dpmm);
  const L = labelLines(sample, cfg);
  const lineH = Math.round(3 * dpmm);
  const x0 = Math.round(1.5 * dpmm);
  let y = Math.round(1 * dpmm);
  const out = [`SIZE ${cfg.widthMm} mm,${cfg.heightMm} mm`, 'GAP 2 mm,0 mm', 'DIRECTION 1', 'CLS'];
  const text = (t) => { if (!t) return; out.push(`TEXT ${x0},${y},"2",0,1,1,"${t}"`); y += lineH; };
  if (L.lab) text(L.lab);
  text(L.top);
  const reserveBottom = (L.mid ? lineH : 0) + (L.bottom ? lineH : 0);
  const barH = Math.max(Math.round(5 * dpmm), H - y - reserveBottom - Math.round(5 * dpmm));
  const mod = moduleFor(sample.barcode, W);
  const barW = (11 * String(sample.barcode).length + 35) * mod;
  out.push(`BARCODE ${Math.max(8, Math.round((W - barW) / 2))},${y},"128",${barH},1,0,${mod},${mod},"${clean(sample.barcode)}"`);
  y += barH + Math.round(3.5 * dpmm);
  text(L.mid);
  text(L.bottom);
  out.push(`PRINT ${cfg.copies || 1}`);
  return `${out.join('\r\n')}\r\n`;
}

let cachedConfig = null;
/** This lab's label settings (cached for the session). */
export async function getLabelConfig(force = false) {
  if (!cachedConfig || force) cachedConfig = (await api.get('/lab/label-config')).data;
  return cachedConfig;
}

/**
 * Prints one label per sample (copies as configured). cfg optional (fetched).
 * Throws with a readable message when QZ Tray / the printer isn't available.
 */
export async function printLabels(samples, cfg = null) {
  const config = cfg || await getLabelConfig();
  if (!config.enabled) throw new Error('Barcode label printing is not set up for this lab (Chief Admin > Lab Integration).');
  if (!config.printerName) throw new Error('No label printer chosen yet (Chief Admin > Lab Integration > Barcode Labels).');
  const list = samples.filter((s) => s?.barcode);
  if (list.length === 0) return 0;
  const qz = await connectQz();
  const printer = await qz.printers.find(config.printerName).catch(() => null);
  if (!printer) throw new Error(`Label printer "${config.printerName}" was not found on this PC.`);
  const qzConfig = qz.configs.create(printer, { encoding: 'UTF-8' });
  const data = list.map((s) => (config.language === 'TSPL' ? buildTspl(s, config) : buildZpl(s, config)));
  await qz.print(qzConfig, data.map((d) => ({ type: 'raw', format: 'command', flavor: 'plain', data: d })));
  return list.length;
}
