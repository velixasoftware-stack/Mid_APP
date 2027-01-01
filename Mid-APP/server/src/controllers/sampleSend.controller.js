const { Op } = require('sequelize');
const {
  sequelize, Sample, SampleBatch, BillItem, TestMaster, Bill, Patient, ClientLocation,
} = require('../models');
const { isSentOut } = require('../utils/sentOut');
const { needsSend } = require('../utils/workflow');
const { getCurrentActor } = require('../utils/auditContext');
const { workLocationId } = require('../utils/location');

/**
 * Sample Send: samples billed/collected at one location but processed at
 * another go out in bunches. The collection center selects the collected
 * samples (e.g. 10 for processing center B) and sends them together under
 * one Send No; the processing center's Sample Receiving finds the bunch by
 * that number (or by order number / barcode) and receives it.
 * Billed and processed at the same location: no send - straight to receiving.
 */

const sampleInclude = [{
  model: BillItem,
  attributes: ['id', 'status', 'outsourceLabId', 'outsourceReportId'],
  include: [
    { model: TestMaster, attributes: ['id', 'testName', 'category', 'sampleType'] },
    { model: Bill, attributes: ['id', 'billNo', 'createdAt'], include: [{ model: Patient, attributes: ['id', 'name', 'umr', 'age', 'ageUnit', 'gender'] }] },
  ],
}];

async function locationNames(clientId) {
  const rows = await ClientLocation.findAll({ where: { clientId }, attributes: ['id', 'name'] });
  return new Map(rows.map((l) => [l.id, l.name]));
}

function sampleRow(s, names) {
  const bill = s.BillItem?.Bill;
  return {
    id: s.id,
    barcode: s.barcode,
    status: s.status,
    testName: s.BillItem?.TestMaster?.testName,
    sampleType: s.BillItem?.TestMaster?.sampleType || null,
    department: s.BillItem?.TestMaster?.category || null,
    billId: bill?.id,
    billNo: bill?.billNo,
    billDate: bill?.createdAt || null,
    patient: bill?.Patient?.name,
    umr: bill?.Patient?.umr,
    ageGender: [bill?.Patient?.age != null ? `${bill.Patient.age} ${String(bill.Patient.ageUnit || 'Years').charAt(0)}` : null, bill?.Patient?.gender?.charAt(0)].filter(Boolean).join(' / '),
    collectedAt: s.collectedAt,
    collectedBy: s.collectedBy,
    fromLocationId: s.locationId,
    fromLocation: names.get(s.locationId) || null,
    toLocationId: s.processingLocationId,
    toLocation: names.get(s.processingLocationId) || null,
    sentAt: s.sentAt,
    sentBy: s.sentBy,
    receivedAt: s.receivedAt,
    receivedBy: s.receivedBy,
  };
}

// GET /api/lab/send/pending - collected here, processed elsewhere, not sent yet.
async function pendingSend(req, res) {
  const { clientId } = req.user;
  const L = workLocationId(req);
  const samples = await Sample.findAll({
    where: {
      clientId,
      isRadiology: false,
      status: { [Op.notIn]: ['PENDING_COLLECTION', 'CANCELLED', 'RELEASED'] },
      sentAt: null,
      receivedAt: null,
      processingLocationId: { [Op.ne]: null },
      ...(L ? { locationId: L } : {}),
    },
    include: sampleInclude,
    order: [['collectedAt', 'ASC'], ['id', 'ASC']],
  });
  const names = await locationNames(clientId);
  return res.json(samples.filter((s) => needsSend(s) && s.BillItem?.status !== 'CANCELLED' && !isSentOut(s.BillItem)).map((s) => sampleRow(s, names)));
}

/** The next free Send No for the lab: SS000001, SS000002 ... */
async function nextSendNo(clientId, transaction) {
  const last = await SampleBatch.findOne({ where: { clientId }, order: [['id', 'DESC']], attributes: ['sendNo'], transaction });
  const n = Number(String(last?.sendNo || '').replace(/\D/g, '')) || 0;
  return `SS${String(n + 1).padStart(6, '0')}`;
}

// POST /api/lab/send  { sampleIds: [..], remarks? }
// Sends the selected samples. One bunch (Send No) per processing location -
// samples for two different centers go as two bunches.
async function sendSamples(req, res) {
  const { clientId } = req.user;
  const L = workLocationId(req);
  const ids = [...new Set((req.body.sampleIds || []).map(Number).filter(Boolean))];
  if (ids.length === 0) return res.status(400).json({ message: 'Select the samples to send' });
  const remarks = String(req.body.remarks || '').trim().slice(0, 255) || null;

  const samples = await Sample.findAll({ where: { id: ids, clientId, ...(L ? { locationId: L } : {}) }, include: sampleInclude });
  if (samples.length !== ids.length) return res.status(400).json({ message: 'Some selected samples were not found at this location' });
  const bad = samples.find((s) => !needsSend(s) || s.BillItem?.status === 'CANCELLED' || isSentOut(s.BillItem));
  if (bad) {
    const what = `${bad.barcode || ''} ${bad.BillItem?.TestMaster?.testName || ''}`.trim();
    const why = isSentOut(bad.BillItem) ? 'sent to an outside lab (Orders > Send Out)' : bad.sentAt ? 'already sent' : bad.status === 'PENDING_COLLECTION' ? 'not collected yet' : 'not waiting to be sent';
    return res.status(400).json({ message: `${what}: ${why}` });
  }

  const groups = new Map();
  for (const s of samples) {
    if (!groups.has(s.processingLocationId)) groups.set(s.processingLocationId, []);
    groups.get(s.processingLocationId).push(s);
  }
  const names = await locationNames(clientId);
  const now = new Date();
  const actor = getCurrentActor();
  const made = [];
  for (const [toLocationId, list] of groups) {
    // A unique Send No per lab; two people sending at the same moment retry once with the next number.
    for (let attempt = 0; ; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const batch = await sequelize.transaction(async (t) => {
          const b = await SampleBatch.create({
            clientId,
            sendNo: await nextSendNo(clientId, t),
            fromLocationId: list[0].locationId,
            toLocationId,
            sampleCount: list.length,
            status: 'SENT',
            sentAt: now,
            sentBy: actor,
            remarks,
          }, { transaction: t });
          await Sample.update({ sampleBatchId: b.id, sentAt: now, sentBy: actor }, { where: { id: list.map((s) => s.id), clientId, sentAt: null }, transaction: t });
          return b;
        });
        made.push({ id: batch.id, sendNo: batch.sendNo, count: list.length, from: names.get(batch.fromLocationId) || null, to: names.get(toLocationId) || null });
        break;
      } catch (err) {
        if (attempt < 2 && err.name === 'SequelizeUniqueConstraintError') continue; // eslint-disable-line no-continue
        throw err;
      }
    }
  }
  const text = made.map((b) => `${b.sendNo} (${b.count} to ${b.to || 'processing'})`).join(', ');
  return res.json({ message: `Sent: ${text}`, batches: made });
}

/** Received counts per batch id. */
async function receivedCounts(batchIds) {
  if (batchIds.length === 0) return new Map();
  const rows = await Sample.findAll({
    where: { sampleBatchId: batchIds },
    attributes: ['sampleBatchId', 'receivedAt', 'status'],
    raw: true,
  });
  const out = new Map();
  for (const r of rows) {
    const c = out.get(r.sampleBatchId) || { received: 0, cancelled: 0 };
    if (r.receivedAt) c.received += 1;
    else if (r.status === 'CANCELLED') c.cancelled += 1;
    out.set(r.sampleBatchId, c);
  }
  return out;
}

// GET /api/lab/send/batches?from=YYYY-MM-DD&to=YYYY-MM-DD&q=SS0001
// Bunches sent from, or coming to, this location.
async function listBatches(req, res) {
  const { clientId } = req.user;
  const L = workLocationId(req);
  const where = { clientId };
  const q = String(req.query.q || '').trim();
  if (q) where.sendNo = { [Op.iLike]: `%${q}%` };
  const dayStart = (d) => new Date(new Date(`${d}T00:00:00+05:30`).getTime());
  if (!q && req.query.from) where.sentAt = { [Op.gte]: dayStart(req.query.from) };
  if (!q && req.query.to) where.sentAt = { ...(where.sentAt || {}), [Op.lt]: new Date(dayStart(req.query.to).getTime() + 86400000) };
  if (L) where[Op.or] = [{ fromLocationId: L }, { toLocationId: L }];
  const batches = await SampleBatch.findAll({ where, order: [['id', 'DESC']], limit: 300 });
  const names = await locationNames(clientId);
  const counts = await receivedCounts(batches.map((b) => b.id));
  return res.json(batches.map((b) => ({
    id: b.id,
    sendNo: b.sendNo,
    from: names.get(b.fromLocationId) || null,
    to: names.get(b.toLocationId) || null,
    incoming: L ? b.toLocationId === L : null, // null: an all-locations user (sees every send)
    count: b.sampleCount,
    received: counts.get(b.id)?.received || 0,
    status: b.status,
    sentAt: b.sentAt,
    sentBy: b.sentBy,
    receivedAt: b.receivedAt,
    remarks: b.remarks,
  })));
}

// GET /api/lab/send/batches/:id - one bunch with its samples (the send slip).
async function getBatch(req, res) {
  const { clientId } = req.user;
  const b = await SampleBatch.findOne({ where: { id: req.params.id, clientId } });
  if (!b) return res.status(404).json({ message: 'Send not found' });
  const L = workLocationId(req);
  if (L && b.fromLocationId !== L && b.toLocationId !== L) return res.status(404).json({ message: 'Send not found' });
  const samples = await Sample.findAll({ where: { sampleBatchId: b.id, clientId }, include: sampleInclude, order: [['id', 'ASC']] });
  const names = await locationNames(clientId);
  return res.json({
    id: b.id,
    sendNo: b.sendNo,
    from: names.get(b.fromLocationId) || null,
    to: names.get(b.toLocationId) || null,
    status: b.status,
    sentAt: b.sentAt,
    sentBy: b.sentBy,
    receivedAt: b.receivedAt,
    remarks: b.remarks,
    samples: samples.map((s) => sampleRow(s, names)),
  });
}

/**
 * After samples are received: each touched bunch becomes RECEIVED (all its
 * live samples in) or PARTIAL (some still to come).
 */
async function refreshBatches(batchIds) {
  const ids = [...new Set(batchIds.filter(Boolean))];
  if (ids.length === 0) return;
  const counts = await receivedCounts(ids);
  for (const id of ids) {
    const b = await SampleBatch.findByPk(id); // eslint-disable-line no-await-in-loop
    if (!b) continue; // eslint-disable-line no-continue
    const c = counts.get(id) || { received: 0, cancelled: 0 };
    const all = c.received + c.cancelled >= b.sampleCount;
    const status = all ? 'RECEIVED' : c.received > 0 ? 'PARTIAL' : 'SENT';
    // eslint-disable-next-line no-await-in-loop
    if (status !== b.status) await b.update({ status, ...(all ? { receivedAt: new Date() } : {}) });
  }
}

module.exports = {
  pendingSend, sendSamples, listBatches, getBatch, refreshBatches,
};
