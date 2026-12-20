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

module.exports = {
  radiologyOn,
  DEFAULTS, istToday, modalityOf, modalitySetup, daySlots, slotsFor, slotProblem, tokenFor, toMin,
};
