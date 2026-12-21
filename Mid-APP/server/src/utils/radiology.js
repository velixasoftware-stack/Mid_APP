/**
 * Radiology module helpers: modality setup, slots and the day's token numbers.
 * A radiology test is a Test Master test with "Is Radiology" ticked; its
 * modality is the test's group (CT, MRI, USG, X-Ray ...).
 */
const { Op } = require('sequelize');
const { sequelize, RadiologyModality, RadiologyOrder } = require('../models');

const IST_OFFSET_MS = 330 * 60 * 1000;
const DEFAULTS = { startTime: '09:00', endTime: '18:00', slotMinutes: 15, perSlot: 1, prepItems: [], room: null };

/** Today in India as YYYY-MM-DD. */
function istToday() {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}
/** Now in India as minutes after midnight. */
function istMinutesNow() {
  const d = new Date(Date.now() + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** A test's modality name: its group, else "Radiology". */
function modalityOf(test) {
  return String(test?.category || '').trim() || 'Radiology';
}

/** The setup for a modality (saved, else the defaults). */
async function modalitySetup(clientId, name, transaction) {
  const row = await RadiologyModality.findOne({
    where: { clientId, name: { [Op.iLike]: name } }, transaction,
  });
  return row ? row.toJSON() : { ...DEFAULTS, name, clientId, active: true, saved: false };
}

/** Every slot of a modality's day: [{ time, capacity }]. */
function daySlots(setup) {
  const start = toMin(setup.startTime);
  const end = toMin(setup.endTime);
  const step = Math.max(5, Number(setup.slotMinutes) || 15);
  const out = [];
  if (start == null || end == null) return out;
  for (let t = start; t + step <= end; t += step) out.push({ time: toHHMM(t), capacity: Math.max(1, Number(setup.perSlot) || 1) });
  return out;
}

/** Booked count per slot time for a modality's day at a location. */
async function bookedCounts(clientId, locationId, modality, date, transaction) {
  const rows = await RadiologyOrder.findAll({
    where: {
      clientId, slotDate: date, modality, status: { [Op.ne]: 'CANCELLED' },
      ...(locationId ? { locationId } : {}),
    },
    attributes: ['slotTime'],
    raw: true,
    transaction,
  });
  const map = new Map();
  rows.forEach((r) => { if (r.slotTime) map.set(r.slotTime, (map.get(r.slotTime) || 0) + 1); });
  return map;
}

/** The slots of a day with what is still free (past slots of today are closed). */
async function slotsFor(clientId, locationId, modality, date, transaction) {
  const setup = await modalitySetup(clientId, modality, transaction);
  const booked = await bookedCounts(clientId, locationId, modality, date, transaction);
  const today = istToday();
  const nowMin = istMinutesNow();
  return daySlots(setup).map((s) => {
    const used = booked.get(s.time) || 0;
    const past = date < today || (date === today && toMin(s.time) + Number(setup.slotMinutes || 15) <= nowMin);
    return { ...s, booked: used, free: past ? 0 : Math.max(0, s.capacity - used), past };
  });
}

/**
 * Checks a booking { date, time } for a modality. Returns an error message or null.
 * `extra` = slots this same bill already takes in that slot.
 */
async function slotProblem(clientId, locationId, modality, slot, transaction, extra = 0) {
  if (!slot || !/^\d{4}-\d{2}-\d{2}$/.test(String(slot.date || ''))) return 'Select the date and slot';
  if (slot.date < istToday()) return 'The slot date is in the past';
  const slots = await slotsFor(clientId, locationId, modality, slot.date, transaction);
  const s = slots.find((x) => x.time === slot.time);
  if (!s) return `${slot.time || 'That time'} is not a ${modality} slot`;
  if (s.past) return `The ${s.time} slot has already passed`;
  if (s.free - extra <= 0) return `The ${s.time} ${modality} slot on ${slot.date} is full - pick another`;
  return null;
}

/**
 * The day's token for a bill: the same token for every radiology test of the
 * bill on that day, else the next running number of the day (per location).
 * Runs inside the billing transaction; a lock keeps two bills from taking the
 * same number.
 */
async function tokenFor(clientId, locationId, billId, date, transaction) {
  await sequelize.query('SELECT pg_advisory_xact_lock(:k)', { replacements: { k: 77000000 + Number(clientId) }, transaction });
  const same = await RadiologyOrder.findOne({ where: { clientId, billId, slotDate: date }, attributes: ['tokenNo'], transaction });
  if (same) return same.tokenNo;
  const max = await RadiologyOrder.max('tokenNo', {
    where: { clientId, slotDate: date, ...(locationId ? { locationId } : {}) }, transaction,
  });
  return (Number(max) || 0) + 1;
}

/** The Chief Admin switched the Radiology module on for this lab. */
async function radiologyOn(clientId) {
  const { Client } = require('../models'); // eslint-disable-line global-require
  const c = await Client.findByPk(clientId, { attributes: ['radiologyEnabled'] });
  return !!c?.radiologyEnabled;
}

/** The Chief Admin switched the Microbiology (culture) / Histopathology module on for this lab. */
async function moduleOn(clientId, field) {
  const { Client } = require('../models'); // eslint-disable-line global-require
  const c = await Client.findByPk(clientId, { attributes: [field] });
  return !!c?.[field];
}
const cultureOn = (clientId) => moduleOn(clientId, 'cultureEnabled');
const histoOn = (clientId) => moduleOn(clientId, 'histoEnabled');

module.exports = {
  radiologyOn,
  DEFAULTS, istToday, modalityOf, modalitySetup, daySlots, slotsFor, slotProblem, tokenFor, toMin, cultureOn, histoOn,
};

// ---------------- Report text (rich text from the report editor) ----------------

const ALLOWED_TAGS = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span', 'div', 'img', 'sup', 'sub', 'hr', 'blockquote', 'font']);
const escAttr = (v) => String(v).replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));

/** Keeps only plain formatting from the report editor (no scripts, events or outside links). */
function cleanHtml(html) {
  let s = String(html || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|iframe|object|embed|svg|math|template|noscript|textarea|select|button|form|input|link|meta|base)\b[\s\S]*?(<\/\1\s*>|$)/gi, '');
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (m, tagIn, attrs) => {
    const tag = tagIn.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (m.startsWith('</')) return tag === 'br' || tag === 'img' || tag === 'hr' ? '' : `</${tag}>`;
    const out = [];
    const re = /([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let a;
    while ((a = re.exec(attrs))) { // eslint-disable-line no-cond-assign
      const name = a[1].toLowerCase();
      const val = (a[3] ?? a[4] ?? a[5] ?? '').trim();
      if (name === 'src' && tag === 'img') {
        if (/^\/uploads\/[\w./?=&-]+$/.test(val) || /^https:\/\/[\w.-]+\/[\w./?=&%-]*$/.test(val)) out.push(`src="${escAttr(val)}"`);
      } else if (name === 'style') {
        const keep = val.split(';').map((d) => d.trim()).filter((d) => /^(text-align\s*:\s*(left|right|center|justify)|font-weight\s*:\s*(bold|normal|[1-9]00)|text-decoration(-line)?\s*:\s*(underline|line-through|none)|font-style\s*:\s*(italic|normal)|width\s*:\s*\d{1,4}(\.\d+)?(px|%)|height\s*:\s*\d{1,4}(\.\d+)?px|max-width\s*:\s*100%|font-size\s*:\s*\d{1,2}(\.\d+)?(px|pt))$/i.test(d));
        if (keep.length) out.push(`style="${escAttr(keep.join('; '))}"`);
      } else if (['colspan', 'rowspan'].includes(name) && /^\d{1,2}$/.test(val)) out.push(`${name}="${val}"`);
      else if (['width', 'height'].includes(name) && tag === 'img' && /^\d{1,4}$/.test(val)) out.push(`${name}="${val}"`);
      else if (name === 'alt' && tag === 'img') out.push(`alt="${escAttr(val.slice(0, 120))}"`);
      else if (name === 'align' && /^(left|right|center|justify)$/i.test(val)) out.push(`style="text-align: ${val.toLowerCase()}"`);
      else if (name === 'size' && tag === 'font' && /^[1-7]$/.test(val)) out.push(`size="${val}"`);
      else if (name === 'border' && tag === 'table' && /^\d$/.test(val)) out.push(`border="${val}"`);
    }
    if (tag === 'img' && !out.some((x) => x.startsWith('src='))) return '';
    return `<${tag}${out.length ? ` ${out.join(' ')}` : ''}>`;
  });
  // Any other "<" left (a broken or unfinished tag) is shown as text.
  s = s.replace(new RegExp(`<(?!/?(${[...ALLOWED_TAGS].join('|')})\\b[^<>]*>)`, 'g'), '&lt;');
  return s.trim();
}

/** Older plain-text reports: shown as HTML with their line breaks. */
function asHtml(text) {
  const s = String(text || '');
  if (/<[a-z][^>]*>/i.test(s)) return s;
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\n/g, '<br>');
}

/** The report text without formatting (WhatsApp, PDF). */
function htmlToText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr|li|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The images inside the report text, in order. */
function htmlImages(html) {
  return [...String(html || '').matchAll(/<img[^>]*\bsrc="([^"]+)"/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
}

/** Is there any text or image in it? */
const htmlHasContent = (html) => htmlToText(html).length > 0 || htmlImages(html).length > 0;

module.exports.cleanHtml = cleanHtml;
module.exports.asHtml = asHtml;
module.exports.htmlToText = htmlToText;
module.exports.htmlImages = htmlImages;
module.exports.htmlHasContent = htmlHasContent;
